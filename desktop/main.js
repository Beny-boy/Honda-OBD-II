// CT Werkstatt – Windows-App (Electron)
// Zeigt die CT-Werkstatt-Oberfläche in einem eigenen Fenster und stellt
// Web Serial (USB/COM, Bluetooth-Classic-COM) und Web Bluetooth (BLE) mit eigener Geräteauswahl bereit.
'use strict';
const { app, BrowserWindow, Menu, ipcMain, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const VERSION = app.getVersion();
let win = null;
let picker = null;          // Fenster der Geräteauswahl
let pick = null;            // { kind, items: Map, callback, done }

if (!app.requestSingleInstanceLock()) { app.quit(); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

function stateFile() { return path.join(app.getPath('userData'), 'fenster.json'); }
function loadBounds() {
  try { const b = JSON.parse(fs.readFileSync(stateFile(), 'utf8')); if (b && b.width > 600 && b.height > 400) return b; } catch (e) {}
  return { width: 1280, height: 860 };
}

// ---------------- Geräteauswahl ----------------
function finishPick(id) {
  if (!pick || pick.done) return;
  pick.done = true;
  try { pick.callback(id || ''); } catch (e) {}
  const p = picker; picker = null; pick = null;
  if (p && !p.isDestroyed()) p.close();
}
function pushPickList() {
  if (picker && !picker.isDestroyed() && pick) {
    picker.webContents.send('picker-list', { kind: pick.kind, items: Array.from(pick.items.values()) });
  }
}
function openPicker(kind, items, callback) {
  if (pick && !pick.done) finishPick('');
  pick = { kind, items: new Map(items.map(i => [i.id, i])), callback, done: false };
  picker = new BrowserWindow({
    parent: win, modal: true, width: 520, height: 460, resizable: false, minimizable: false, maximizable: false,
    title: kind === 'bt' ? 'Bluetooth-Gerät wählen' : 'Anschluss wählen', icon: path.join(__dirname, 'icon.png'),
    backgroundColor: '#ffffff', show: false, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  picker.setMenu(null);
  picker.loadFile(path.join(__dirname, 'picker.html'));
  picker.once('ready-to-show', () => { picker && picker.show(); pushPickList(); });
  picker.webContents.on('did-finish-load', pushPickList);
  picker.on('closed', () => { if (pick && !pick.done) { pick.done = true; try { pick.callback(''); } catch (e) {} pick = null; } picker = null; });
}
ipcMain.on('picker-choose', (e, id) => finishPick(String(id || '')));
ipcMain.on('picker-cancel', () => finishPick(''));

function serialItem(p) {
  const bits = [p.portName];
  if (p.vendorId) bits.push('VID ' + Number(p.vendorId).toString(16).toUpperCase().padStart(4, '0'));
  if (p.productId) bits.push('PID ' + Number(p.productId).toString(16).toUpperCase().padStart(4, '0'));
  const name = p.displayName || p.portName || 'Serieller Anschluss';
  const lower = (name + ' ' + (p.portName || '')).toLowerCase();
  const hint = /bluetooth/.test(lower) ? 'Bluetooth (COM)' : (p.vendorId == 0x0403 || /ftdi|ft232/.test(lower)) ? 'USB · FTDI' : 'USB/COM';
  return { id: p.portId, name, detail: bits.filter(Boolean).join(' · '), hint };
}

// ---------------- WLAN-Adapter (ELM327 WiFi) ----------------
const net = require('net');
const sockets = new Map();
let sockSeq = 0;
// Nur private bzw. lokale IPv4-Adressen: WLAN-OBD-Adapter bauen ein eigenes Funknetz auf
function allowedHost(h) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h || '');
  if (!m) return false;
  const a = m.slice(1).map(Number);
  if (a.some(x => x > 255)) return false;
  return a[0] === 10 || a[0] === 127 || (a[0] === 192 && a[1] === 168) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31);
}
ipcMain.handle('tcp-connect', (e, host, port) => new Promise((ok, no) => {
  if (!allowedHost(host)) { no(new Error('Nur private IP-Adressen erlaubt (z. B. 192.168.0.10).')); return; }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { no(new Error('Ungültiger Port.')); return; }
  const id = ++sockSeq;
  const s = net.createConnection({ host, port });
  let open = false;
  s.setTimeout(5000);
  s.once('connect', () => { open = true; s.setTimeout(0); s.setNoDelay(true); sockets.set(id, s); ok(id); });
  s.once('timeout', () => { if (!open) { s.destroy(); no(new Error('Adapter nicht erreichbar. Ist der PC mit dem WLAN des Adapters verbunden?')); } });
  s.on('error', err => { if (!open) no(new Error('Verbindung fehlgeschlagen: ' + err.message)); });
  s.on('data', d => { if (!e.sender.isDestroyed()) e.sender.send('tcp-data', id, new Uint8Array(d)); });
  s.on('close', () => { sockets.delete(id); if (open && !e.sender.isDestroyed()) e.sender.send('tcp-close', id); });
}));
ipcMain.handle('tcp-write', (e, id, bytes) => {
  const s = sockets.get(id);
  if (!s) throw new Error('Nicht verbunden');
  s.write(Buffer.from(bytes));
});
ipcMain.on('tcp-close', (e, id) => { const s = sockets.get(id); if (s) s.destroy(); });

// ---------------- Hauptfenster ----------------
function createWindow() {
  const b = loadBounds();
  win = new BrowserWindow({
    ...b, minWidth: 900, minHeight: 600, title: 'CT Werkstatt', show: false,
    icon: path.join(__dirname, 'icon.png'), backgroundColor: '#e8edf1',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', () => {
    try { fs.writeFileSync(stateFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch (e) {}
  });
  win.on('page-title-updated', e => e.preventDefault());

  const ses = win.webContents.session;
  // Nur die Geräterechte, die die App braucht
  ses.setPermissionCheckHandler((wc, permission) => permission === 'serial' || permission === 'bluetooth');
  ses.setDevicePermissionHandler(d => d.deviceType === 'serial' || d.deviceType === 'bluetooth');
  ses.setPermissionRequestHandler((wc, permission, cb) => cb(false));   // keine Kamera, Mikrofon usw.

  // USB / COM (auch gekoppelte Bluetooth-Classic-Adapter, die Windows als COM-Port anlegt)
  ses.on('select-serial-port', (event, portList, wc, callback) => {
    event.preventDefault();
    openPicker('serial', portList.map(serialItem), callback);
  });
  ses.on('serial-port-added', (e, p) => { if (pick && pick.kind === 'serial') { const i = serialItem(p); pick.items.set(i.id, i); pushPickList(); } });
  ses.on('serial-port-removed', (e, p) => { if (pick && pick.kind === 'serial') { pick.items.delete(p.portId); pushPickList(); } });

  // Bluetooth LE: Electron meldet die Liste fortlaufend, gültig ist jeweils der neueste Callback
  win.webContents.on('select-bluetooth-device', (event, list, callback) => {
    event.preventDefault();
    const items = list.map(d => ({ id: d.deviceId, name: d.deviceName || 'Unbenanntes Gerät', detail: d.deviceId, hint: /ct-bridge/i.test(d.deviceName || '') ? 'CT-Bridge' : 'Bluetooth LE' }));
    if (pick && pick.kind === 'bt' && !pick.done) {
      pick.callback = callback;
      for (const i of items) pick.items.set(i.id, i);
      pushPickList();
    } else {
      openPicker('bt', items, callback);
    }
  });

  // Externe Links (Quellen) im normalen Browser öffnen, nie im App-Fenster
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:\/\//.test(url)) shell.openExternal(url); } });

  // Downloads (Berichte, Scans, Logs): immer mit Speichern-Dialog
  ses.on('will-download', (e, item) => {
    item.setSaveDialogOptions({ title: 'Datei speichern', defaultPath: path.join(app.getPath('documents'), item.getFilename()) });
  });

  win.loadFile(path.join(__dirname, 'app', 'index.html'));
}

// ---------------- Menü ----------------
function run(js) { if (win) win.webContents.executeJavaScript(js).catch(() => {}); }
function buildMenu() {
  const t = [
    { label: 'Datei', submenu: [
      { label: 'Verbinden …', accelerator: 'Ctrl+K', click: () => run("navTo('Verbindung / Log')") },
      { label: 'Trennen', accelerator: 'Ctrl+D', click: () => run('reset()') },
      { type: 'separator' },
      { label: 'Diagnosebericht', accelerator: 'Ctrl+B', click: () => run("navTo('Diagnosebericht')") },
      { label: 'Log exportieren', click: () => run("save('CT_Log.txt',logs.join('\\n'))") },
      { label: 'Drucken …', accelerator: 'Ctrl+P', click: () => win && win.webContents.print() },
      { type: 'separator' },
      { label: 'Beenden', accelerator: 'Alt+F4', role: 'quit' }
    ]},
    { label: 'Diagnose', submenu: [
      { label: 'Quick Doctor', click: () => run("navTo('Quick Doctor')") },
      { label: 'Fehlercodes (Standard-OBD)', click: () => run("navTo('Fehlercodes / DTC')") },
      { label: 'Datenliste', click: () => run("navTo('Datenliste')") },
      { label: 'Honda K-Line', accelerator: 'Ctrl+L', click: () => run("navTo('Honda K-Line')") },
      { type: 'separator' },
      { label: 'Demo starten', click: () => run('demo()') }
    ]},
    { label: 'Ansicht', submenu: [
      { label: 'Neu laden', accelerator: 'F5', role: 'reload' },
      { label: 'Vollbild', accelerator: 'F11', role: 'togglefullscreen' },
      { type: 'separator' },
      { label: 'Größer', accelerator: 'Ctrl+Plus', role: 'zoomIn' },
      { label: 'Kleiner', accelerator: 'Ctrl+-', role: 'zoomOut' },
      { label: 'Originalgröße', accelerator: 'Ctrl+0', role: 'resetZoom' },
      { type: 'separator' },
      { label: 'Entwicklerwerkzeuge', accelerator: 'Ctrl+Shift+I', role: 'toggleDevTools' }
    ]},
    { label: 'Hilfe', submenu: [
      { label: 'Quellen & Freigaben', click: () => run("navTo('Quellen & Freigaben')") },
      { label: 'Datenordner öffnen', click: () => shell.openPath(app.getPath('userData')) },
      { type: 'separator' },
      { label: 'Über CT Werkstatt', click: () => dialog.showMessageBox(win, {
          type: 'info', title: 'Über CT Werkstatt', icon: path.join(__dirname, 'icon.png'),
          message: 'CT Werkstatt ' + VERSION,
          detail: 'Diagnose-Prototyp für Honda VFR1200X Crosstourer.\nNur lesend: kein Flashen, kein Honda-Löschen, keine Stellgliedtests.\nKein Honda-Produkt, keine Fahrzeugfreigabe. Nur im Stand verwenden.\n\nElectron ' + process.versions.electron + ' · Chromium ' + process.versions.chrome
        }) }
    ]}
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(t));
}

app.whenReady().then(() => { buildMenu(); createWindow(); });
app.on('window-all-closed', () => app.quit());
