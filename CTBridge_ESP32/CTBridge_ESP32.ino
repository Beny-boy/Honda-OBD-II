/*
  CT Bridge – Honda K-Line zu Bluetooth LE (nur lesend)
  Hardware: ESP32 DevKit + L9637D (K-Line-Treiber), siehe ANLEITUNG.md
  Arduino IDE: Board "ESP32 Dev Module" (Paket "esp32" von Espressif)

  Protokoll über BLE (Service CTB1):
    App -> Brücke (Merkmal RX, write):
      0x01                 Aufwecken + Anmelden (70 ms LOW, 120 ms HIGH, FE 04 FF FF, 72 05 00 F0 99)
      0x02 <Rahmen...>     Rahmen senden, Antwort lesen. Erlaubt sind NUR Leseanfragen:
                           72 05 71 TT CS  (Tabelle TT lesen)
      0x03                 Status (Firmware-Version)
    Brücke -> App (Merkmal TX, notify):
      0x81 <ok>            Ergebnis Anmeldung (1 = 02 04 00 FA empfangen, 0 = keine gültige Antwort)
      0x82 <Antwort...>    Antwortrahmen des Steuergeräts (ohne Echo, Prüfsumme geprüft)
      0x83                 keine oder unvollständige Antwort
      0x84                 Befehl abgelehnt (nicht erlaubt oder Format falsch)
      0x85 <Prüfsumme>     Antwort mit falscher Prüfsumme (Rohdaten folgen)
      0x86 <Text>          Status/Version

  Es gibt bewusst keinen Befehl zum Schreiben, Löschen oder Flashen.
*/
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>

#define KLINE_TX 17   // ESP32 TX2 -> L9637D Pin TX
#define KLINE_RX 16   // ESP32 RX2 <- L9637D Pin RX
#define LED_PIN 2
#define FW_VERSION "CTBridge 1.0"

static const char* SVC_UUID = "c7b10001-5f2e-4e6a-9c1b-6a7d3b2c1a01";
static const char* RX_UUID  = "c7b10002-5f2e-4e6a-9c1b-6a7d3b2c1a01"; // App schreibt
static const char* TX_UUID  = "c7b10003-5f2e-4e6a-9c1b-6a7d3b2c1a01"; // Brücke meldet

HardwareSerial& kline = Serial2;
BLECharacteristic* txChar = nullptr;
volatile bool connected = false;

// Auftrag aus dem BLE-Callback in loop() abarbeiten (K-Line-Timing nicht im BLE-Task)
volatile bool jobPending = false;
uint8_t job[64];
size_t jobLen = 0;

uint8_t checksum(const uint8_t* d, size_t n) {
  uint8_t s = 0;
  for (size_t i = 0; i < n; i++) s += d[i];
  return (uint8_t)(0x100 - s);
}

void notify(const uint8_t* d, size_t n) {
  if (!txChar || !connected) return;
  txChar->setValue((uint8_t*)d, n);
  txChar->notify();
}

void notify1(uint8_t code) { notify(&code, 1); }

// Liest genau n Bytes oder bis Zeitüberschreitung
size_t readBytes(uint8_t* buf, size_t n, uint32_t timeoutMs) {
  size_t got = 0;
  uint32_t end = millis() + timeoutMs;
  while (got < n && (int32_t)(end - millis()) > 0) {
    if (kline.available()) buf[got++] = kline.read();
    else delay(1);
  }
  return got;
}

void drain() { while (kline.available()) kline.read(); }

// Sendet Rahmen, entfernt Echo, liest Antwort. Rückgabe: Länge der Antwort (0 = keine)
size_t transact(const uint8_t* msg, size_t n, uint8_t* resp, size_t maxResp, bool* sumOk) {
  drain();
  kline.write(msg, n);
  kline.flush();
  uint8_t echo[64];
  readBytes(echo, n, 300);                     // Echo der eigenen Sendung
  uint8_t head[2];
  if (readBytes(head, 2, 300) < 2) return 0;
  size_t len = head[1];
  if (len < 3 || len > maxResp) { drain(); return 0; }
  resp[0] = head[0]; resp[1] = head[1];
  if (readBytes(resp + 2, len - 2, 300) < len - 2) return 0;
  *sumOk = checksum(resp, len - 1) == resp[len - 1];
  return len;
}

bool wakeAndInit() {
  kline.end();
  pinMode(KLINE_TX, OUTPUT);
  digitalWrite(KLINE_TX, LOW);  delay(70);
  digitalWrite(KLINE_TX, HIGH); delay(120);
  kline.begin(10400, SERIAL_8N1, KLINE_RX, KLINE_TX);
  const uint8_t wake[] = {0xFE, 0x04, 0xFF, 0xFF};
  drain();
  kline.write(wake, sizeof(wake));
  kline.flush();
  delay(200);
  const uint8_t init[] = {0x72, 0x05, 0x00, 0xF0, 0x99};
  uint8_t resp[16]; bool ok = false;
  size_t n = transact(init, sizeof(init), resp, sizeof(resp), &ok);
  return n == 4 && ok && resp[0] == 0x02 && resp[1] == 0x04 && resp[2] == 0x00 && resp[3] == 0xFA;
}

// Nur Leseanfragen zulassen: 72 05 71 TT CS
bool allowedFrame(const uint8_t* f, size_t n) {
  if (n != 5) return false;
  if (f[0] != 0x72 || f[1] != 0x05 || f[2] != 0x71) return false;
  return checksum(f, 4) == f[4];
}

void runJob() {
  if (jobLen == 0) return;
  uint8_t cmd = job[0];
  if (cmd == 0x01) {
    bool ok = wakeAndInit();
    uint8_t out[2] = {0x81, (uint8_t)(ok ? 1 : 0)};
    notify(out, 2);
  } else if (cmd == 0x02) {
    if (!allowedFrame(job + 1, jobLen - 1)) { notify1(0x84); return; }
    uint8_t resp[200]; bool ok = false;
    size_t n = transact(job + 1, jobLen - 1, resp, sizeof(resp) - 1, &ok);
    if (n == 0) { notify1(0x83); return; }
    uint8_t out[201];
    out[0] = ok ? 0x82 : 0x85;
    memcpy(out + 1, resp, n);
    notify(out, n + 1);   // Antworten bis ca. 180 Byte; MTU wird von der App ausgehandelt
  } else if (cmd == 0x03) {
    uint8_t out[32]; out[0] = 0x86;
    size_t l = strlen(FW_VERSION);
    memcpy(out + 1, FW_VERSION, l);
    notify(out, l + 1);
  } else {
    notify1(0x84);
  }
}

class ServerCB : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { connected = true; digitalWrite(LED_PIN, HIGH); }
  void onDisconnect(BLEServer* s) override {
    connected = false; digitalWrite(LED_PIN, LOW);
    s->getAdvertising()->start();
  }
};

class RxCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* c) override {
    if (jobPending) return;                    // ein Auftrag nach dem anderen
    auto v = c->getValue();   // String (Core 3.x) oder std::string (Core 2.x)
    size_t n = v.length();
    if (n == 0 || n > sizeof(job)) return;
    memcpy(job, v.c_str(), n);
    jobLen = n;
    jobPending = true;
  }
};

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(KLINE_TX, OUTPUT);
  digitalWrite(KLINE_TX, HIGH);               // Ruhepegel HIGH
  kline.begin(10400, SERIAL_8N1, KLINE_RX, KLINE_TX);

  BLEDevice::init("CT-Bridge");
  BLEDevice::setMTU(247);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new ServerCB());
  BLEService* svc = server->createService(SVC_UUID);
  BLECharacteristic* rx = svc->createCharacteristic(RX_UUID, BLECharacteristic::PROPERTY_WRITE);
  rx->setCallbacks(new RxCB());
  txChar = svc->createCharacteristic(TX_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  txChar->addDescriptor(new BLE2902());
  svc->start();
  BLEAdvertising* adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SVC_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
}

void loop() {
  if (jobPending) {
    runJob();
    jobPending = false;
  }
  delay(2);
}
