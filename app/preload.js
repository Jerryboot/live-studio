'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const EVENTS = ['sink', 'need-key', 'congested', 'line-silent', 'net-error', 'web-frame', 'remote-cmd', 'displays', 'screen-closed'];
contextBridge.exposeInMainWorld('studio', {
  mac: process.platform === 'darwin',
  call: (name, arg) => ipcRenderer.invoke('api', name, arg),
  header: (feed, info) => ipcRenderer.send('feed-header', feed, info),
  chunk: (feed, track, ts, key, data, cap) => ipcRenderer.send('chunk', feed, track, ts, key, data, cap),
  remoteState: (s) => ipcRenderer.send('remote-state', s),
  on: (ev, fn) => { if (EVENTS.includes(ev)) ipcRenderer.on(ev, (_e, v) => fn(v)); },
});
