const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('qaDashboard', {
  getState: () => ipcRenderer.invoke('service:get-state'),
  getAppVersion: () => ipcRenderer.invoke('service:app-version'),
  start: config => ipcRenderer.invoke('service:start', config),
  stop: () => ipcRenderer.invoke('service:stop'),
  openUrl: url => ipcRenderer.invoke('service:open-url', url),
  browseDirectory: current => ipcRenderer.invoke('service:browse-directory', current),
  downloadLog: options => ipcRenderer.invoke('service:download-log', options),
  downloadPdf: options => ipcRenderer.invoke('service:download-pdf', options),
  roomQr: index => ipcRenderer.invoke('service:room-qr', index),
  onState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('service:state', listener);
    return () => ipcRenderer.removeListener('service:state', listener);
  }
});
