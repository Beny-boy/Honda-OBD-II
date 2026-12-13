import SwiftUI
import WebKit

/// Zeigt die gebündelte CT-Werkstatt-Oberfläche (Web/index.html) und verbindet sie mit der Bluetooth-Brücke.
struct WebContainer: UIViewRepresentable {
    func makeCoordinator() -> BLEBridge { BLEBridge() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // Name "ble" muss zu window.webkit.messageHandlers.ble in der HTML-Datei passen
        config.userContentController.add(context.coordinator, name: "ble")
        let web = WKWebView(frame: .zero, configuration: config)
        web.allowsBackForwardNavigationGestures = false
        context.coordinator.webView = web
        if let url = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Web") {
            web.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            web.loadHTMLString("<h2>index.html fehlt im App-Paket</h2>", baseURL: nil)
        }
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
