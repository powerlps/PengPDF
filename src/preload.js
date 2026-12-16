// 렌더러에 노출하는 최소 API (Node 기능은 직접 노출하지 않는다)
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('file:open-dialog'),
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  fileInfo: (filePath) => ipcRenderer.invoke('file:info', filePath),
  readRange: (filePath, begin, end, stamp) => ipcRenderer.invoke('file:read-range', { filePath, begin, end, stamp }),
  save: (filePath, bytes) => ipcRenderer.invoke('file:save', { filePath, bytes }),
  saveAs: (defaultPath, bytes) => ipcRenderer.invoke('file:save-as', { defaultPath, bytes }),
  initial: () => ipcRenderer.invoke('app:initial'),
  openDocWindow: (name, bytes) => ipcRenderer.invoke('app:open-doc-window', { name, bytes }),
  onOpenFiles: (cb) => ipcRenderer.on('app:open-files', (_e, files) => cb(files)),
  setDirty: (v) => ipcRenderer.send('app:set-dirty', v),
  setTitle: (t) => ipcRenderer.send('app:set-title', t),
  setFullScreen: (on) => ipcRenderer.send('app:set-fullscreen', on),
  confirm: (message, buttons) => ipcRenderer.invoke('app:confirm', { message, buttons }),
  detectOrientation: (png) => ipcRenderer.invoke('osd:detect', png),
  printers: () => ipcRenderer.invoke('print:printers'),
  print: (job) => ipcRenderer.invoke('print:run', job),
  printerProps: (name) => ipcRenderer.invoke('print:printer-props', name),
  printerPaper: (name) => ipcRenderer.invoke('print:printer-paper', name),
  onPrintProgress: (cb) => ipcRenderer.on('print:progress', (_e, done, total) => cb(done, total)),
  // 탐색기에서 끌어온 파일의 실제 경로
  pathForFile: (file) => webUtils.getPathForFile(file),
});
