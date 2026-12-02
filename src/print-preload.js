// 숨은 인쇄 창 전용 API
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('printApi', {
  getJob: () => ipcRenderer.invoke('print:get-job'),
  progress: (done, total) => ipcRenderer.send('print:progress', done, total),
  ready: (result) => ipcRenderer.send('print:ready', result),
});
