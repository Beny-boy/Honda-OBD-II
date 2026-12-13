'use strict';
// Brücke zwischen Oberfläche und Hauptprozess. Kein direkter Zugriff auf Node oder Dateisystem.
const { contextBridge, ipcRenderer } = require('electron');

const onData = new Map();
const onClose = new Map();
ipcRenderer.on('tcp-data', (e, id, bytes) => { const f = onData.get(id); if (f) f(bytes); });
ipcRenderer.on('tcp-close', (e, id) => { const f = onClose.get(id); onData.delete(id); onClose.delete(id); if (f) f(); });

contextBridge.exposeInMainWorld('ctDesktop', {
  platform: process.platform,
  electron: process.versions.electron,
  // WLAN-OBD-Adapter (ELM327 WiFi): TCP-Verbindung nur zu privaten Adressen, Prüfung im Hauptprozess
  tcp: {
    connect: (host, port) => ipcRenderer.invoke('tcp-connect', String(host), Number(port)),
    write: (id, bytes) => ipcRenderer.invoke('tcp-write', id, bytes),
    close: id => ipcRenderer.send('tcp-close', id),
    onData: (id, fn) => { onData.set(id, fn); },
    onClose: (id, fn) => { onClose.set(id, fn); }
  }
});
