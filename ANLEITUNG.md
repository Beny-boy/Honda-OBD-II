# CT Werkstatt 0.9.2 – Anleitung

Diagnose-App für die Honda VFR1200X Crosstourer. Sie läuft als eigene **Windows-App** und als **iPhone-App**, außerdem weiterhin im Browser. Die App **liest nur**. Löschen über die Honda-K-Line, Flashen, Reset und Stellgliedtests sind gesperrt.

Nichts davon ist an einem echten Motorrad getestet. Alle Tests liefen mit simulierten Adaptern.

---

## Inhalt des Pakets

| Ordner / Datei | Wofür |
|---|---|
| `desktop/` | Windows-App (Electron): eigenes Fenster, Menü, Geräteauswahl, WLAN-Adapter |
| `index.html` | Die Oberfläche als einzelne Datei (für Browser über Start.cmd) |
| `ios/` | iPhone-App: Swift-Quellcode und `project.yml` (wird in der Cloud zum Xcode-Projekt) |
| `CTBridge_ESP32/` | Firmware für die CT-Bridge (ESP32 + L9637D) |
| `.github/workflows/build.yml` | Bauablauf auf GitHub: erzeugt Windows-Installer, iPhone-App (IPA) und ESP32-Firmware |

---

## Teil 0: Windows-App

### Bauen (einmalig, auf GitHub)

Das Hochladen auf GitHub ist in Teil 1, Schritte 1–4, beschrieben. Ein einziger Lauf baut alles auf einmal. Danach findest du unter **Artifacts**:

- **CT-Werkstatt-Windows** mit zwei Dateien:
  - `CT-Werkstatt-Setup-0.9.2.exe`: Installer mit Startmenü- und Desktop-Verknüpfung
  - `CT-Werkstatt-Portable-0.9.2.exe`: läuft ohne Installation, z. B. vom USB-Stick

### Installieren

1. `CT-Werkstatt-Setup-0.9.2.exe` starten.
2. Die App ist nicht digital signiert. Windows zeigt deshalb vermutlich „Der Computer wurde durch Windows geschützt“. Klicke auf **Weitere Informationen** und dann auf **Trotzdem ausführen**.
3. Installationsordner bestätigen. Fertig: „CT Werkstatt“ erscheint im Startmenü und auf dem Desktop.

### Was die Windows-App kann

| Verbindung | Wie |
|---|---|
| ELM327 über **Bluetooth LE** | Verbinden → Auswahlfenster zeigt gefundene Geräte |
| ELM327 über **Bluetooth Classic** | Adapter vorher in Windows koppeln (Einstellungen > Bluetooth), danach erscheint er als COM-Anschluss |
| ELM327 über **USB-Kabel** | COM-Anschluss im Auswahlfenster wählen, Baudrate meist 38400 |
| ELM327 über **WLAN** | PC mit dem WLAN des Adapters verbinden, Adresse/Port eintragen (oft 192.168.0.10 : 35000) |
| **Honda K-Line über USB** | dein KKL/FTDI-Adapter mit L9637D |
| **Honda K-Line über CT-Bridge** | ESP32-Brücke per Bluetooth LE (Teil 3) |

Menü: **Datei** (Verbinden Strg+K, Trennen Strg+D, Bericht Strg+B, Log exportieren, Drucken), **Diagnose** (Quick Doctor, Fehlercodes, Datenliste, Honda K-Line Strg+L, Demo), **Ansicht** (Vollbild F11, Zoom), **Hilfe**. Exportierte Dateien fragt die App immer mit einem Speichern-Dialog ab. Fenstergröße und -position merkt sie sich.

---

## Welche Bluetooth-Adapter gehen?

| Adaptertyp | Beispiele | Windows-App | iPhone-App |
|---|---|---|---|
| ELM327 **Bluetooth Classic** (ältere Modelle, oft „für Android“, PIN 1234/0000) | ELM327 v1.5/v2.1-Klone, OBDLink LX/MX+, Vgate iCar 2 BT | ja: in Windows koppeln, dann als COM-Anschluss | **nein**: Apple lässt Bluetooth Classic ohne MFi-Zertifizierung nicht zu |
| ELM327 **Bluetooth LE** (neuere Modelle, oft „für iPhone/Android“) | vLinker MC+/FS BLE, OBDLink CX, Vgate iCar Pro BLE, Veepeak BLE, viele „BLE 4.0“-Klone | ja | ja |
| ELM327 **WLAN** | „ELM327 WiFi“ | ja (Adresse/Port eintragen) | nein |
| ELM327 **USB** | ELM327-USB-Kabel | ja, Baudrate wird automatisch gesucht | nein |
| **CT-Bridge** (Eigenbau, Honda K-Line) | ESP32 + L9637D | ja | ja |

Erkannte Bluetooth-LE-Profile: FFF0, FFE0, 18F0, Nordic UART, E7810A71 (Vgate), ISSC/Microchip, dazu eine allgemeine Suche nach weiteren Diensten. Bei älteren Klonen setzt die App den Adapter zuerst mit ATZ zurück.

**Wichtig:** Alle ELM327-Adapter sprechen nur **Standard-OBD**. Ob der Crosstourer darauf antwortet, ist nicht belegt. Für das Honda-eigene K-Line-Protokoll brauchst du den USB-K-Line-Adapter oder die CT-Bridge.

---

## Teil 1: Auf GitHub hochladen und iPhone-App bauen (ohne Mac)

1. Melde dich bei github.com an und lege ein neues Repository an: oben rechts **+** > **New repository**. Gib ihm einen Namen, z. B. `ct-werkstatt`, wähle **Private** und klicke auf **Create repository**.
2. Klicke auf der neuen Seite auf **uploading an existing file**. Zieh den **gesamten Inhalt** des entpackten Pakets hinein, also nicht den Ordner selbst, sondern alles darin. Wichtig: Der versteckte Ordner `.github` muss mit hochgeladen werden.
   - Windows zeigt Ordner mit Punkt am Anfang manchmal nicht an. Im Explorer unter **Ansicht > Einblenden** „Ausgeblendete Elemente“ aktivieren.
   - Falls GitHub den Ordner `.github` beim Hochladen auslässt: Lege die Datei direkt auf GitHub an (**Add file > Create new file**), gib als Namen `.github/workflows/build.yml` ein und kopiere den Inhalt aus der Datei hinein.
3. Klicke auf **Commit changes**.
4. Öffne oben den Reiter **Actions**. Der Ablauf „CT Werkstatt bauen“ startet automatisch. Falls nicht: links „CT Werkstatt bauen“ wählen, dann **Run workflow**.
5. Nach etwa 5–15 Minuten erscheint ein grüner Haken. Klick auf den Lauf. Unten bei **Artifacts** liegen **CT-Werkstatt-Windows**, **CTWerkstatt-IPA** und **CTBridge-Firmware**. Herunterladen und entpacken.
   - Bei einem roten Kreuz: Klick auf den fehlgeschlagenen Schritt und schick mir den Text der Fehlermeldung. Ich korrigiere das.

## Teil 2: App auf das iPhone bringen (Sideloadly, Windows)

1. Installiere **iTunes von apple.com**, nicht aus dem Microsoft Store, sowie **Sideloadly** von sideloadly.io.
2. Schließe das iPhone per USB an und tippe am iPhone auf „Vertrauen“.
3. Sideloadly starten, die Datei `CTWerkstatt-unsigned.ipa` hineinziehen, deine Apple-ID eingeben und auf **Start** klicken.
4. Am iPhone: **Einstellungen > Allgemein > VPN & Geräteverwaltung**, deine Apple-ID antippen und **Vertrauen** wählen.
5. Ab iOS 16 muss der Entwicklermodus an sein: **Einstellungen > Datenschutz & Sicherheit > Entwicklermodus**, einschalten und das iPhone neu starten.
6. Beim ersten Start fragt die App nach Bluetooth. Bitte erlauben.

**Wichtig:** Mit einer kostenlosen Apple-ID läuft die App nur 7 Tage. Danach installierst du sie mit Sideloadly erneut, deine Daten bleiben erhalten. Mit einem bezahlten Apple-Entwicklerkonto hält sie 1 Jahr.

---

## Teil 3: CT-Bridge bauen (Honda K-Line per Bluetooth)

Am iPhone gibt es keinen USB-Adapter. Die Brücke übernimmt deshalb das Honda-Protokoll und funkt die Daten per Bluetooth LE weiter. Unter Windows kannst du sie genauso nutzen.

### Teile

- ESP32 DevKit (z. B. ESP32-WROOM-32 DevKit V1)
- L9637D (K-Line-Treiber, SO8) mit SO8-Adapterplatine
- Widerstand 510 Ω (Pull-up K-Line auf 12 V)
- Kondensator 100 nF (zwischen 5 V und Masse am L9637D)
- Diode 1N4007 (Verpolschutz in der 12-V-Leitung)
- Spannungsregler 12 V → 5 V, z. B. ein fertiges DC/DC-Step-Down-Modul (für ESP32 und L9637D)
- Pegelwandler-Modul 3,3 V ↔ 5 V (BSS138, mindestens 2 Kanäle)
- Gegenstecker zum Honda-Diagnosestecker bzw. ein Adapterkabel, das du zuschneidest
- Gehäuse, Lochraster, Kabel

### Verdrahtung

| Von | Nach |
|---|---|
| Motorrad +12 V (Diagnosestecker) | Diode 1N4007 → Eingang Step-Down und L9637D **VS** (Pin 7) |
| Step-Down 5 V | ESP32 **5V/VIN** und L9637D **VCC** (Pin 3) |
| Masse Motorrad | ESP32 GND, L9637D **GND** (Pin 5), Step-Down GND |
| L9637D **K** (Pin 6) | K-Line des Motorrads (bei Honda typischerweise der Draht Orange mit weißem Streifen) |
| 510 Ω | zwischen L9637D **K** (Pin 6) und **VS** (Pin 7) |
| ESP32 **GPIO17** (TX2) | L9637D **TX** (Pin 4) |
| ESP32 **GPIO16** (RX2) | L9637D **RX** (Pin 1) |
| 100 nF | zwischen L9637D VCC (Pin 3) und GND |

**Prüfe vor dem Anschließen:** Pinbelegung des L9637D im Datenblatt (ST) nachschauen. Welche Drähte am Diagnosestecker +12 V und Masse sind, misst du mit dem Multimeter bei eingeschalteter Zündung oder liest es im Werkstatthandbuch nach. Für den Crosstourer konnte ich das nicht belegen.

**Pegel:** Der L9637D läuft mit 5 V, der ESP32 mit 3,3 V. Seine Eingänge sind laut Hersteller nicht für 5 V ausgelegt. Setz deshalb zwischen beide ein **Pegelwandler-Modul (BSS138, bidirektional)**: 3,3-V-Seite an den ESP32, 5-V-Seite an den L9637D, und zwar für **beide** Leitungen TX und RX. In der Tabelle oben läuft GPIO17/GPIO16 also jeweils über einen Kanal des Pegelwandlers.

### Firmware aufspielen

- **Variante A (einfach):** Lade nach dem GitHub-Lauf das Artifact **CTBridge-Firmware** herunter und spiel es mit einem Web-Flasher (z. B. „ESP Tool“ von Espressif im Chrome-Browser) auf.
- **Variante B:** Installiere die Arduino IDE und darin das Paket **esp32** von Espressif. Wähle im Boardverwalter ausdrücklich die **Version 3.1.1**: Mit Version 4.0 lässt sich die Firmware nicht übersetzen, weil dort die Bluetooth-Bibliothek fehlt. Öffne `CTBridge_ESP32/CTBridge_ESP32.ino`, wähle das Board **ESP32 Dev Module** und klicke auf **Hochladen**.

Die blaue LED am ESP32 leuchtet, solange eine Bluetooth-Verbindung besteht.

### Benutzen

1. Brücke anstecken, Zündung an, Notaus auf RUN, Motor aus.
2. App öffnen: **Steuergeräte-Info > Verbindung / Log**, dann **Honda K-Line über CT-Bridge > Verbinden**.
3. iPhone: In der Liste erscheint „CT-Bridge (CT-Bridge)“, antippen. Windows: im Auswahlfenster „CT-Bridge“ wählen.
4. Seite **Honda K-Line**: **Alle Tabellen scannen**, danach **Letzten Scan exportieren** und mir die Datei schicken.

---

## Was die Sicherheitssperren tun

- **Brücken-Firmware:** lässt nur das Anmelden und Leseanfragen der Form `72 05 71 TT CS` durch. Alles andere lehnt sie ab.
- **iPhone-Hülle:** prüft dieselbe Regel noch einmal. Für ELM-Adapter lässt sie nur AT-Befehle und Standard-OBD-Abfragen durch.
- **Web-Oberfläche:** Auch dort steht eine feste Liste erlaubter Befehle. Standard-OBD-Löschen (Mode 04) gibt es nur mit Bestätigung, wie in Version 0.6.

## Grenzen

- **Windows-App:** Ich habe sie unter Linux getestet: Fenster, Menü, Geräteauswahl für USB/COM einschließlich Abbrechen, WLAN-Verbindung mit simuliertem ELM327, Standard-OBD lesen, Fehlercodes und Trennen. Bluetooth konnte ich dort nicht testen, weil der Testrechner keinen Bluetooth-Adapter hat. Den Windows-Installer baut erst GitHub.

- Am iPhone gibt es **kein USB und kein Bluetooth Classic**, nur Bluetooth LE.
- Die Swift-Dateien konnte ich ohne Mac nicht übersetzen. Fehler zeigt erst der GitHub-Build.
- Die ESP32-Firmware übersetzt der GitHub-Ablauf. Lokal konnte ich sie nicht prüfen.
- Die Zuordnung der Live-Werte (Tabelle 11) stammt von einer CRF250L und ist für den Crosstourer nicht geprüft.
