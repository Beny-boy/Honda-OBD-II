'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('picker', {
  onList: fn => ipcRenderer.on('picker-list', (e, data) => fn(data)),
  choose: id => ipcRenderer.send('picker-choose', id),
  cancel: () => ipcRenderer.send('picker-cancel')
});
