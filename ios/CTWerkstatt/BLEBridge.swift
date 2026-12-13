import Foundation
import CoreBluetooth
import WebKit
import UIKit

/// Verbindet die Web-Oberfläche mit Bluetooth-LE-Adaptern.
/// Unterstützt: ELM327/STN-BLE-Adapter (Text, Standard-OBD) und die CT-Bridge (ESP32, Honda K-Line, binär).
/// Sicherheitsregel: Es werden nur Lesebefehle weitergegeben. Die Prüfung erfolgt hier UND in der HTML-Datei
/// UND (für die K-Line) in der Brücken-Firmware.
final class BLEBridge: NSObject, WKScriptMessageHandler, CBCentralManagerDelegate, CBPeripheralDelegate {

    weak var webView: WKWebView?

    private var central: CBCentralManager!
    private var found: [UUID: (peripheral: CBPeripheral, name: String, kind: String)] = [:]
    private var peripheral: CBPeripheral?
    private var writeChar: CBCharacteristic?
    private var notifyChar: CBCharacteristic?
    private var isBridge = false
    private var pendingScan = false

    // CT-Bridge (ESP32)
    private let ctbService = CBUUID(string: "C7B10001-5F2E-4E6A-9C1B-6A7D3B2C1A01")
    private let ctbRX = CBUUID(string: "C7B10002-5F2E-4E6A-9C1B-6A7D3B2C1A01")
    private let ctbTX = CBUUID(string: "C7B10003-5F2E-4E6A-9C1B-6A7D3B2C1A01")

    // Bekannte serielle BLE-Profile von ELM327/STN-Adaptern: (Service, Notify, Write)
    private let elmProfiles: [(CBUUID, CBUUID?, CBUUID?)] = [
        (CBUUID(string: "FFF0"), CBUUID(string: "FFF1"), CBUUID(string: "FFF2")),
        (CBUUID(string: "FFE0"), CBUUID(string: "FFE1"), CBUUID(string: "FFE1")),
        (CBUUID(string: "18F0"), CBUUID(string: "2AF0"), CBUUID(string: "2AF1")),
        (CBUUID(string: "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"), CBUUID(string: "6E400003-B5A3-F393-E0A9-E50E24DCCA9E"), CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")),
        (CBUUID(string: "E7810A71-73AE-499D-8C15-FAA9AEF0C3F2"), nil, nil),
        (CBUUID(string: "49535343-FE7D-4AE5-8FA9-9FAFD205E455"), CBUUID(string: "49535343-1E4D-4BD9-BA61-23C647249616"), CBUUID(string: "49535343-8841-43F4-A8D4-ECBE34729BB3"))
    ]

    // Erlaubte ELM-Befehle: AT-Befehle und reine Hex-Abfragen (Standard-OBD). Die genaue Liste prüft die HTML-Datei.
    private let elmAllowed = try! NSRegularExpression(pattern: "^(AT[A-Z0-9]{1,6}|[0-9A-F]{2,8})$")

    override init() {
        super.init()
        central = CBCentralManager(delegate: self, queue: .main)
    }

    // MARK: - Nachrichten aus der Web-Oberfläche

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "scan":
            startScan()
        case "select":
            if let idStr = body["id"] as? String, let id = UUID(uuidString: idStr) { connect(id) }
        case "write":
            if let cmd = body["cmd"] as? String { writeELM(cmd) }
        case "kwrite":
            if let hex = body["hex"] as? String { writeBridge(hex) }
        case "disconnect":
            disconnect(notify: false)
        case "share":
            if let name = body["name"] as? String, let data = body["data"] as? String {
                share(name: name, data: Data(data.utf8))
            }
        case "shareBinary":
            if let name = body["name"] as? String, let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) {
                share(name: name, data: data)
            }
        default:
            break
        }
    }

    private func send(_ type: String, _ data: Any) {
        guard let json = try? JSONSerialization.data(withJSONObject: [type, data], options: []),
              let args = String(data: json, encoding: .utf8) else { return }
        let js = "window.ctNative && window.ctNative.apply(null, \(args));"
        DispatchQueue.main.async { self.webView?.evaluateJavaScript(js, completionHandler: nil) }
    }

    // MARK: - Suchen und Verbinden

    private func startScan() {
        guard central.state == .poweredOn else {
            pendingScan = true
            if central.state == .unauthorized { send("error", "Bluetooth-Zugriff nicht erlaubt (Einstellungen > CT Werkstatt).") }
            else if central.state == .poweredOff { send("error", "Bluetooth ist ausgeschaltet.") }
            return
        }
        found.removeAll()
        send("devices", [])
        central.scanForPeripherals(withServices: nil, options: [CBCentralManagerScanOptionAllowDuplicatesKey: false])
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak self] in self?.central.stopScan() }
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        if central.state == .poweredOn && pendingScan { pendingScan = false; startScan() }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        let advName = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        guard let name = advName ?? peripheral.name, !name.isEmpty else { return }   // namenlose Geräte ausblenden
        let services = advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []
        let kind = services.contains(ctbService) || name.hasPrefix("CT-Bridge") ? "kline" : "elm"
        if found[peripheral.identifier] != nil { return }
        found[peripheral.identifier] = (peripheral, name, kind)
        let list = found.map { ["id": $0.key.uuidString, "name": $0.value.name, "kind": $0.value.kind] }
            .sorted { ($0["kind"] ?? "") > ($1["kind"] ?? "") }
        send("devices", list)
    }

    private func connect(_ id: UUID) {
        guard let entry = found[id] else { send("error", "Gerät nicht mehr gefunden."); return }
        central.stopScan()
        disconnect(notify: false)
        peripheral = entry.peripheral
        peripheral?.delegate = self
        central.connect(entry.peripheral, options: nil)
    }

    private func disconnect(notify: Bool) {
        if let p = peripheral { central.cancelPeripheralConnection(p) }
        peripheral = nil; writeChar = nil; notifyChar = nil; isBridge = false
        if notify { send("disconnected", "Verbindung beendet") }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices(nil)
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        send("error", "Verbindung fehlgeschlagen: \(error?.localizedDescription ?? "unbekannt")")
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        guard peripheral == self.peripheral else { return }
        self.peripheral = nil; writeChar = nil; notifyChar = nil; isBridge = false
        send("disconnected", error == nil ? "Bluetooth getrennt" : "Bluetooth-Verbindung verloren")
    }

    // MARK: - Dienste finden

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let services = peripheral.services, error == nil else {
            send("error", "Dienstsuche fehlgeschlagen"); return
        }
        if let s = services.first(where: { $0.uuid == ctbService }) {
            isBridge = true
            peripheral.discoverCharacteristics([ctbRX, ctbTX], for: s)
            return
        }
        // ELM: zuerst bekannte Profile, sonst alle Dienste durchsuchen
        let known = services.filter { s in elmProfiles.contains { $0.0 == s.uuid } }
        for s in (known.isEmpty ? services : known) { peripheral.discoverCharacteristics(nil, for: s) }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard writeChar == nil, let chars = service.characteristics else { return }
        var r: CBCharacteristic?
        var w: CBCharacteristic?
        if isBridge {
            r = chars.first { $0.uuid == ctbTX }
            w = chars.first { $0.uuid == ctbRX }
        } else if let prof = elmProfiles.first(where: { $0.0 == service.uuid }), let n = prof.1, let t = prof.2 {
            r = chars.first { $0.uuid == n }
            w = chars.first { $0.uuid == t }
        }
        if r == nil { r = chars.first { $0.properties.contains(.notify) || $0.properties.contains(.indicate) } }
        if w == nil { w = chars.first { $0.properties.contains(.write) || $0.properties.contains(.writeWithoutResponse) } }
        guard let rc = r, let wc = w else { return }
        notifyChar = rc; writeChar = wc
        peripheral.setNotifyValue(true, for: rc)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == notifyChar else { return }
        if let error = error { send("error", "Benachrichtigung nicht möglich: \(error.localizedDescription)"); return }
        let name = found[peripheral.identifier]?.name ?? peripheral.name ?? "BLE-Gerät"
        send(isBridge ? "kready" : "ready", name)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard characteristic == notifyChar, let value = characteristic.value else { return }
        if isBridge {
            send("kdata", value.map { String(format: "%02X", $0) }.joined(separator: " "))
        } else {
            send("data", String(decoding: value, as: UTF8.self))
        }
    }

    // MARK: - Schreiben (nur Lesebefehle)

    private func writeELM(_ cmd: String) {
        guard !isBridge else { return }
        let range = NSRange(cmd.startIndex..., in: cmd)
        guard elmAllowed.firstMatch(in: cmd, range: range) != nil else {
            send("error", "Befehl abgelehnt: \(cmd)"); return
        }
        write(Data((cmd + "\r").utf8))
    }

    private func writeBridge(_ hex: String) {
        guard isBridge else { return }
        let bytes = hex.split(separator: " ").compactMap { UInt8($0, radix: 16) }
        guard bridgeAllowed(bytes) else { send("kdata", "84"); return }
        write(Data(bytes))
    }

    /// Erlaubt: 01 (Anmelden), 03 (Status), 02 72 05 71 TT CS (Tabelle lesen)
    private func bridgeAllowed(_ b: [UInt8]) -> Bool {
        if b == [0x01] || b == [0x03] { return true }
        guard b.count == 6, b[0] == 0x02, b[1] == 0x72, b[2] == 0x05, b[3] == 0x71 else { return false }
        let sum = b[1...4].reduce(UInt8(0)) { $0 &+ $1 }
        return UInt8(0) &- sum == b[5]
    }

    private func write(_ data: Data) {
        guard let p = peripheral, let c = writeChar else { send("error", "Nicht verbunden"); return }
        let type: CBCharacteristicWriteType = c.properties.contains(.write) ? .withResponse : .withoutResponse
        let chunk = max(20, p.maximumWriteValueLength(for: type))
        var i = 0
        while i < data.count {
            let end = min(i + chunk, data.count)
            p.writeValue(data.subdata(in: i..<end), for: c, type: type)
            i = end
        }
    }

    // MARK: - Teilen / Export

    private func share(name: String, data: Data) {
        let safe = name.replacingOccurrences(of: "/", with: "_")
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(safe)
        do { try data.write(to: url) } catch { send("error", "Export fehlgeschlagen"); return }
        DispatchQueue.main.async {
            guard let root = self.webView?.window?.rootViewController else { return }
            var top = root
            while let p = top.presentedViewController { top = p }
            let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            vc.popoverPresentationController?.sourceView = top.view
            vc.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
            top.present(vc, animated: true)
        }
    }
}
