// Electron 메인 프로세스: 창, 파일 입출력, 쪽 방향 판별(Tesseract OSD)
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const SELFTEST_OUT = process.env.PDFV_SELFTEST || '';
const selftestLog = [];
let win = null;
let dirty = false;
let pendingFiles = [];

// ---------- 시작 인자로 받은 PDF (탐색기 더블클릭 / "연결 프로그램") ----------
function pdfArgs(argv) {
  return argv.slice(1).filter((a) => !a.startsWith('-') && /\.pdf$/i.test(a)).map((a) => path.resolve(a));
}

if (!SELFTEST_OUT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const files = pdfArgs(argv);
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    if (files.length) win.webContents.send('app:open-files', files);
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: 'PDF 뷰어',
    backgroundColor: '#2b2d31',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), { query: SELFTEST_OUT ? { selftest: '1' } : {} });

  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  // 링크는 외부 브라우저로
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('close', (e) => {
    if (!dirty || SELFTEST_OUT) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['저장하지 않고 닫기', '취소'],
      defaultId: 1,
      cancelId: 1,
      title: '저장하지 않은 변경',
      message: '저장하지 않은 변경 사항이 있습니다. 그래도 닫을까요?',
    });
    if (r !== 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; });

  if (SELFTEST_OUT) {
    win.webContents.on('console-message', (e) => selftestLog.push(`[${e.level}] ${e.message}`));
    win.webContents.once('did-finish-load', runSelftest);
  }
}

// ---------- 파일 ----------
const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }];

async function readPdf(filePath) {
  const data = await fs.readFile(filePath);
  return { path: filePath, name: path.basename(filePath), bytes: new Uint8Array(data) };
}

ipcMain.handle('file:open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: PDF_FILTER });
  if (r.canceled || !r.filePaths.length) return null;
  return readPdf(r.filePaths[0]);
});

ipcMain.handle('file:read', (_e, filePath) => readPdf(filePath));

ipcMain.handle('file:save', async (_e, { filePath, bytes }) => {
  // 임시 파일에 쓰고 바꿔치기 → 쓰는 도중 실패해도 원본이 깨지지 않음
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, filePath);
  return { path: filePath, name: path.basename(filePath) };
});

ipcMain.handle('file:save-as', async (_e, { defaultPath, bytes }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath, filters: PDF_FILTER });
  if (r.canceled || !r.filePath) return null;
  await fs.writeFile(r.filePath, bytes);
  return { path: r.filePath, name: path.basename(r.filePath) };
});

ipcMain.handle('app:initial-files', () => {
  const files = pendingFiles;
  pendingFiles = [];
  return files;
});

ipcMain.on('app:set-dirty', (_e, value) => { dirty = !!value; });
ipcMain.on('app:set-title', (_e, title) => { if (win) win.setTitle(title); });

ipcMain.handle('app:confirm', async (_e, { message, buttons }) => {
  const r = await dialog.showMessageBox(win, { type: 'question', message, buttons, defaultId: 0, cancelId: buttons.length - 1 });
  return r.response;
});

// ---------- 쪽 방향 판별: Tesseract OSD (글자 인식 없이 방향만) ----------
let osdWorker = null;
async function getOsdWorker() {
  if (!osdWorker) {
    const { createWorker, OEM } = require('tesseract.js');
    const langPath = path.join(__dirname, '..', 'node_modules', '@tesseract.js-data', 'osd', '4.0.0');
    osdWorker = createWorker('osd', OEM.TESSERACT_ONLY, {
      legacyCore: true,
      legacyLang: true,
      langPath,
      cacheMethod: 'none',
      gzip: true,
    }).then(async (w) => {
      // 렌더러가 보내는 그림은 대략 A4 기준 200dpi (긴 변 2400px)
      await w.setParameters({ user_defined_dpi: '200' });
      return w;
    }).catch((err) => { osdWorker = null; throw err; });
  }
  return osdWorker;
}

ipcMain.handle('osd:detect', async (_e, png) => {
  const worker = await getOsdWorker();
  const { data } = await worker.detect(Buffer.from(png));
  return { orientation: data.orientation_degrees, confidence: data.orientation_confidence };
});

// ---------- 자체 점검 (PDFV_SELFTEST=출력폴더) ----------
async function runSelftest() {
  const out = SELFTEST_OUT;
  const fixtures = path.join(__dirname, '..', 'test', 'fixtures');
  let result;
  try {
    const diag = process.env.PDFV_DIAG;
    result = await win.webContents.executeJavaScript(diag
      ? `window.__diag(${JSON.stringify(diag)})`
      : `window.__selftest(${JSON.stringify(fixtures)})`);
    if (result && result.images) {
      await fs.mkdir(out, { recursive: true });
      for (const [i, url] of result.images.entries()) {
        await fs.writeFile(path.join(out, `osd-${i + 1}.png`), Buffer.from(url.split(',')[1], 'base64'));
      }
      delete result.images;
    }
  } catch (err) {
    result = { ok: false, error: String(err && err.stack || err) };
  }
  try {
    await fs.mkdir(out, { recursive: true });
    const img = await win.webContents.capturePage();
    await fs.writeFile(path.join(out, 'selftest.png'), img.toPNG());
    // 두 번째 장면(1단 보기·메뉴 등)이 있으면 한 장 더
    const more = await win.webContents.executeJavaScript('window.__scene2 ? window.__scene2() : false').catch(() => false);
    if (more) await fs.writeFile(path.join(out, 'selftest-2.png'), (await win.webContents.capturePage()).toPNG());
    await fs.writeFile(path.join(out, 'selftest.json'), JSON.stringify({ ...result, console: selftestLog }, null, 2));
  } finally {
    app.exit(result && result.ok ? 0 : 1);
  }
}

app.whenReady().then(() => {
  pendingFiles = pdfArgs(process.argv);
  createWindow();
});

app.on('window-all-closed', async () => {
  if (osdWorker) { try { (await osdWorker).terminate(); } catch { /* 무시 */ } }
  app.quit();
});
