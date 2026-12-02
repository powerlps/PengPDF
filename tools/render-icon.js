// assets/icon.svg → assets/icon-<크기>.png (Electron 으로 그린다)
// 실행: node_modules/electron/dist/electron.exe tools/render-icon.js
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const assets = path.join(__dirname, '..', 'assets');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: false } });
  const svg = fs.readFileSync(path.join(assets, 'icon.svg'), 'utf8');
  await win.loadURL('data:text/html,<html><body></body></html>');
  for (const size of SIZES) {
    const dataUrl = await win.webContents.executeJavaScript(`(async () => {
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = ${size};
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, ${size}, ${size});
      return c.toDataURL('image/png');
    })()`);
    fs.writeFileSync(path.join(assets, `icon-${size}.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
  }
  app.exit(0);
});
