// Electron 메인 프로세스: 창, 파일 입출력, 쪽 방향 판별(Tesseract OSD)
const { app, BrowserWindow, ipcMain, dialog, Menu, shell, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');

const SELFTEST_OUT = process.env.PDFV_SELFTEST || '';
const selftestLog = [];
const APP_NAME = 'PengPDF';
const APP_ICON = path.join(__dirname, '..', 'assets', 'icon.ico');
app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId(APP_NAME); // 작업표시줄 묶음·아이콘

/**
 * 이름을 바꾸기 전(pdfviewer) 설정 폴더에서 최근 폴더·프린터·보기 방식 등을 옮겨 온다.
 * 새 폴더에 설정이 이미 있으면 아무것도 하지 않는다. 돌려주는 값: 옮긴 항목 이름들
 */
function migrateUserData(oldDir, newDir) {
  const fsSync = require('node:fs');
  if (!fsSync.existsSync(oldDir) || fsSync.existsSync(path.join(newDir, 'settings.json'))) return [];
  const moved = [];
  fsSync.mkdirSync(newDir, { recursive: true });
  for (const name of ['settings.json', 'Local Storage']) {
    const src = path.join(oldDir, name);
    if (!fsSync.existsSync(src)) continue;
    fsSync.cpSync(src, path.join(newDir, name), { recursive: true, force: false, errorOnExist: false });
    moved.push(name);
  }
  // 다음 실행 때 다시 옮기지 않도록 설정 파일을 남겨 둔다
  if (!moved.includes('settings.json')) fsSync.writeFileSync(path.join(newDir, 'settings.json'), '{}');
  return moved;
}

// 자체 점검은 사용자 설정(최근 폴더·화면 배치)을 건드리지 않도록 따로 저장
// (WSL 경로처럼 네트워크 경로는 Chromium 프로필로 쓸 수 없어 Windows 임시 폴더를 쓴다)
if (SELFTEST_OUT) {
  const dir = path.join(app.getPath('temp'), 'pengpdf-selftest');
  require('node:fs').rmSync(dir, { recursive: true, force: true });
  app.setPath('userData', dir);
} else {
  app.setPath('userData', path.join(app.getPath('appData'), APP_NAME));
  try { migrateUserData(path.join(app.getPath('appData'), 'pdfviewer'), app.getPath('userData')); } catch { /* 옮기지 못해도 앱은 뜬다 */ }
}
let firstWin = null; // 자체 점검을 돌리는 첫 창
// webContents.id → { win, dirty, pending: { files, docs, single } }
const windows = new Map();
let startupFiles = [];

const stateOf = (e) => windows.get(e.sender.id);
const winOf = (e) => BrowserWindow.fromWebContents(e.sender);

// ---------- 시작 인자로 받은 PDF (탐색기 더블클릭 / "연결 프로그램") ----------
function pdfArgs(argv) {
  return argv.slice(1).filter((a) => !a.startsWith('-') && /\.pdf$/i.test(a)).map((a) => path.resolve(a));
}

if (!SELFTEST_OUT && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const files = pdfArgs(argv);
    const win = BrowserWindow.getFocusedWindow() || firstWin || [...windows.values()].map((s) => s.win)[0];
    if (!win) { createWindow({ files }); return; }
    if (win.isMinimized()) win.restore();
    win.focus();
    if (files.length) win.webContents.send('app:open-files', files);
  });
}

/**
 * 창 만들기. files: 열 PDF 경로, docs: 저장 안 된 새 문서 [{ name, bytes }], single: 1단 보기로 시작
 */
/** 마지막 창 크기·위치: 지금 연결된 화면 안에 보일 때만 (모니터를 뺐을 수 있다) */
function savedBounds() {
  const b = settings.window;
  if (SELFTEST_OUT || !b || !(b.width >= 800) || !(b.height >= 500)) return null;
  const visible = screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100
    && b.y >= a.y - 10 && b.y < a.y + a.height - 100);
  return visible ? b : { width: b.width, height: b.height, maximized: b.maximized };
}

function createWindow({ files = [], docs = [], single = false } = {}) {
  const parent = BrowserWindow.getFocusedWindow();
  // 첫 창은 지난번 크기·위치로, 추출 창 등은 지금 창보다 조금 비켜서
  const last = parent ? null : savedBounds();
  const win = new BrowserWindow({
    width: parent ? parent.getBounds().width : (last ? last.width : 1400),
    height: parent ? parent.getBounds().height : (last ? last.height : 900),
    ...(parent ? { x: parent.getBounds().x + 32, y: parent.getBounds().y + 32 } : {}),
    ...(last && last.x !== undefined ? { x: last.x, y: last.y } : {}),
    minWidth: 800,
    minHeight: 500,
    title: APP_NAME,
    icon: APP_ICON,
    backgroundColor: '#d4d4d4',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // 점검 중에는 추출 창이 앞으로 와도 첫 창이 느려지지 않게
      backgroundThrottling: !SELFTEST_OUT,
    },
  });
  if (last && last.maximized) win.maximize();
  const id = win.webContents.id;
  const state = { win, dirty: false, pending: { files, docs, single } };
  windows.set(id, state);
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
    if (!state.dirty || SELFTEST_OUT) return;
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
  // 닫을 때 창 크기·위치를 기억 (추출 창처럼 따로 띄운 창은 제외). 최대화했으면 그 전 크기도 함께
  if (!single) {
    win.on('close', () => {
      if (SELFTEST_OUT || win.isMinimized()) return;
      settings.window = { ...win.getNormalBounds(), maximized: win.isMaximized() };
      // 마지막 창이면 곧 앱이 끝나므로 바로 쓴다
      try {
        const fsSync = require('node:fs');
        fsSync.mkdirSync(path.dirname(settingsFile()), { recursive: true });
        fsSync.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2));
      } catch { /* 설정 저장 실패는 무시 */ }
    });
  }
  win.on('closed', () => {
    windows.delete(id);
    if (win === firstWin) firstWin = null;
  });

  if (SELFTEST_OUT && !firstWin) {
    win.webContents.on('console-message', (e) => selftestLog.push(`[${e.level}] ${e.message}`));
    win.webContents.once('did-finish-load', runSelftest);
  }
  if (!firstWin) firstWin = win;
  return win;
}

// ---------- 설정 (최근 연 폴더) ----------
let settings = {};
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');

async function loadSettings() {
  try { settings = JSON.parse(await fs.readFile(settingsFile(), 'utf8')); } catch { settings = {}; }
}

function saveSettings() {
  fs.mkdir(path.dirname(settingsFile()), { recursive: true })
    .then(() => fs.writeFile(settingsFile(), JSON.stringify(settings, null, 2)))
    .catch(() => { /* 설정 저장 실패는 무시 */ });
}

function rememberOpenDir(filePath) {
  const dir = path.dirname(filePath);
  if (settings.lastOpenDir === dir) return;
  settings.lastOpenDir = dir;
  saveSettings();
}

/** 열기 창의 시작 폴더: 최근 연 폴더가 아직 있으면 그곳 */
async function openDialogDir() {
  const dir = settings.lastOpenDir;
  if (!dir) return undefined;
  try { return (await fs.stat(dir)).isDirectory() ? dir : undefined; } catch { return undefined; }
}

// ---------- 파일 ----------
const PDF_FILTER = [{ name: 'PDF', extensions: ['pdf'] }];

async function readPdf(filePath) {
  const data = await fs.readFile(filePath);
  rememberOpenDir(filePath);
  return { path: filePath, name: path.basename(filePath), bytes: new Uint8Array(data) };
}

/** 파일 정보만 (내용은 필요한 부분만 file:read-range 로 읽는다). stamp 는 파일이 바뀌었는지 확인용 */
async function pdfInfo(filePath) {
  const st = await fs.stat(filePath);
  if (!st.isFile()) throw new Error('파일이 아닙니다');
  rememberOpenDir(filePath);
  return { path: filePath, name: path.basename(filePath), size: st.size, stamp: `${st.size}:${st.mtimeMs}` };
}

/** 파일의 [begin, end) 부분. 연 뒤에 파일이 바뀌었으면 거절 (다른 내용이 섞이지 않도록) */
async function readRange(filePath, begin, end, stamp) {
  const fh = await fs.open(filePath, 'r');
  try {
    const st = await fh.stat();
    if (`${st.size}:${st.mtimeMs}` !== stamp) throw new Error('파일이 연 뒤에 바뀌었습니다. 다시 열어 주세요');
    const len = Math.max(0, Math.min(end, st.size) - begin);
    const buf = Buffer.alloc(len);
    let off = 0;
    while (off < len) {
      const { bytesRead } = await fh.read(buf, off, len - off, begin + off);
      if (!bytesRead) break;
      off += bytesRead;
    }
    return new Uint8Array(buf.buffer, buf.byteOffset, off);
  } finally {
    await fh.close();
  }
}

ipcMain.handle('file:open-dialog', async (e) => {
  const r = await dialog.showOpenDialog(winOf(e), {
    defaultPath: await openDialogDir(),
    properties: ['openFile'],
    filters: PDF_FILTER,
  });
  if (r.canceled || !r.filePaths.length) return null;
  return pdfInfo(r.filePaths[0]);
});

ipcMain.handle('file:read', (_e, filePath) => readPdf(filePath));
ipcMain.handle('file:info', (_e, filePath) => pdfInfo(filePath));
ipcMain.handle('file:read-range', (_e, { filePath, begin, end, stamp }) => readRange(filePath, begin, end, stamp));

ipcMain.handle('file:save', async (_e, { filePath, bytes }) => {
  // 임시 파일에 쓰고 바꿔치기 → 쓰는 도중 실패해도 원본이 깨지지 않음
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(tmp, bytes);
  await fs.rename(tmp, filePath);
  return { path: filePath, name: path.basename(filePath) };
});

ipcMain.handle('file:save-as', async (e, { defaultPath, bytes }) => {
  const r = await dialog.showSaveDialog(winOf(e), { defaultPath, filters: PDF_FILTER });
  if (r.canceled || !r.filePath) return null;
  await fs.writeFile(r.filePath, bytes);
  return { path: r.filePath, name: path.basename(r.filePath) };
});

// 창이 처음 뜰 때 열어야 할 것: 첫 창은 시작 인자 파일, 새 창은 넘겨받은 문서
ipcMain.handle('app:initial', (e) => {
  const st = stateOf(e);
  if (!st) return { files: [], docs: [], single: false };
  const init = st.pending;
  st.pending = { files: [], docs: [], single: false };
  if (st.win === firstWin && startupFiles.length) {
    init.files = [...startupFiles, ...init.files];
    startupFiles = [];
  }
  return init;
});

// 추출한 쪽 등 저장 안 된 문서를 새 창으로 (Acrobat 의 "페이지 추출" 동작)
ipcMain.handle('app:open-doc-window', (_e, { name, bytes }) => {
  createWindow({ docs: [{ name, bytes }], single: true });
});

ipcMain.on('app:set-dirty', (e, value) => { const st = stateOf(e); if (st) st.dirty = !!value; });
ipcMain.on('app:set-title', (e, title) => { const w = winOf(e); if (w) w.setTitle(title); });
// 발표: 창을 전체 화면으로 (끝나면 원래대로)
ipcMain.on('app:set-fullscreen', (e, on) => { const w = winOf(e); if (w) w.setFullScreen(!!on); });

ipcMain.handle('app:confirm', async (e, { message, buttons }) => {
  const r = await dialog.showMessageBox(winOf(e), { type: 'question', message, buttons, defaultId: 0, cancelId: buttons.length - 1 });
  return r.response;
});

// ---------- 인쇄 ----------
// 숨은 인쇄 창(webContents.id) → { job, requester, onReady }
const printJobs = new Map();

/** Windows PowerShell 짧은 명령 실행 → 표준 출력 (실패하면 '') */
function runPowerShell(script, env = {}) {
  const { execFile } = require('node:child_process');
  const full = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; ${script}`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', full], {
      env: { ...process.env, ...env }, windowsHide: true, timeout: 15000,
    }, (err, stdout) => resolve(err ? '' : stdout.trim()));
  });
}

ipcMain.handle('print:printers', async (e) => {
  const list = await e.sender.getPrintersAsync();
  let def = list.find((p) => p.isDefault)?.name;
  // Electron 이 Windows 기본 프린터를 알려 주지 않을 때가 있다 → Windows 에 직접 묻는다
  if (!def && process.platform === 'win32') def = await runPowerShell('(New-Object System.Drawing.Printing.PrinterSettings).PrinterName');
  return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: p.name === def }));
});

/**
 * 인쇄: 숨은 창에서 쪽을 그림으로 배치한 뒤 프린터로 보낸다.
 * job: { bytes, pages, paper:{w,h}(mm), sizing, custom, orientation, printer, copies, duplex, color, showDialog }
 * (자체 점검에서만 toPdf 로 PDF 파일로 출력해 배치를 확인한다)
 */
ipcMain.handle('print:run', async (e, job) => {
  const requester = e.sender;
  const pw = new BrowserWindow({
    show: false,
    width: 800,
    height: 1000,
    webPreferences: {
      preload: path.join(__dirname, 'print-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  const id = pw.webContents.id;
  const ready = new Promise((resolve) => {
    printJobs.set(id, {
      job: { bytes: job.bytes, pages: job.pages, paper: job.paper, sizing: job.sizing, custom: job.custom, orientation: job.orientation },
      requester,
      onReady: resolve,
    });
  });
  try {
    await pw.loadFile(path.join(__dirname, 'renderer', 'print.html'));
    const built = await ready;
    if (!built.ok) throw new Error(built.error);

    if (job.toPdf && SELFTEST_OUT) {
      const target = path.join(SELFTEST_OUT, path.basename(job.toPdf));
      const data = await pw.webContents.printToPDF({
        preferCSSPageSize: true,
        printBackground: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      await fs.mkdir(SELFTEST_OUT, { recursive: true });
      await fs.writeFile(target, data);
      const { PDFDocument } = require('pdf-lib');
      const doc = await PDFDocument.load(data);
      const sizes = doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
      return { ok: true, layout: built.layout, saved: target, sizes };
    }

    const options = {
      silent: !job.showDialog,
      printBackground: true,
      deviceName: job.printer || undefined,
      copies: Math.max(1, Math.min(99, job.copies || 1)),
      color: job.color !== false,
      duplexMode: job.duplex || 'simplex',
      margins: { marginType: 'none' },
      // 마이크론, 늘 세로 (가로로 쓰는 쪽은 그림을 돌려 넣었다)
      pageSize: {
        width: Math.round(Math.min(job.paper.w, job.paper.h) * 1000),
        height: Math.round(Math.max(job.paper.w, job.paper.h) * 1000),
      },
    };
    const res = await new Promise((resolve) => {
      pw.webContents.print(options, (success, failureReason) => resolve({ ok: success, reason: failureReason }));
    });
    return { ...res, layout: built.layout };
  } finally {
    printJobs.delete(id);
    if (!pw.isDestroyed()) pw.destroy();
  }
});

/** [속성]: Windows 프린터 기본 설정 창 (여기서 바꾼 설정이 이후 인쇄에 쓰인다). 창을 닫으면 끝난다 */
ipcMain.handle('print:printer-props', async (e, name) => {
  if (process.platform !== 'win32') return false;
  const known = (await e.sender.getPrintersAsync()).some((p) => p.name === name);
  if (!known) return false; // 목록에 있는 프린터 이름만 넘긴다
  const { spawn, execFile } = require('node:child_process');
  const child = spawn('rundll32.exe', ['printui.dll,PrintUIEntry', '/e', '/n', name], { detached: true, stdio: 'ignore' });
  child.unref();
  let exited = false;
  const closed = new Promise((resolve) => {
    const end = () => { exited = true; resolve(); };
    child.on('exit', end);
    child.on('error', end);
  });
  // 설정 창은 다른 프로그램이라 PengPDF 창 뒤에 뜰 수 있다 → PengPDF 창을 "주인"으로 삼아 늘 그 앞에 두고,
  // 닫을 때까지 PengPDF 창은 누를 수 없게 한다 (Acrobat 의 [속성]처럼)
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && child.pid) {
    const owner = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
    const script = path.join(__dirname, 'front-window.ps1');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      env: { ...process.env, PENGPDF_PID: String(child.pid), PENGPDF_TITLE: name, PENGPDF_OWNER: owner },
      windowsHide: true, timeout: 20000,
    }, (err, stdout) => {
      if (err || !/ok/.test(stdout) || win.isDestroyed() || exited) return;
      win.setEnabled(false);
      closed.then(() => {
        if (win.isDestroyed()) return;
        win.setEnabled(true);
        win.focus();
      });
    });
  }
  // 설정 창을 닫으면(바뀐 용지를 다시 읽도록) 알린다
  await closed;
  return true;
});

/**
 * 프린터에 지금 설정된 용지 (Acrobat 처럼 [속성]에서 고른 사용자 설정 기준).
 * 돌려주는 값: { name, w, h } mm (세로 기준), 읽지 못하면 null
 */
ipcMain.handle('print:printer-paper', async (e, name) => {
  if (process.platform !== 'win32') return null;
  const known = (await e.sender.getPrintersAsync()).some((p) => p.name === name);
  if (!known) return null;
  // 프린터 이름은 명령에 넣지 않고 환경 변수로 넘긴다
  const out = await runPowerShell([
    '$s = New-Object System.Drawing.Printing.PrinterSettings',
    '$s.PrinterName = $env:PENGPDF_PRINTER',
    '$p = $s.DefaultPageSettings.PaperSize',
    '@{ name = $p.PaperName; w = $p.Width; h = $p.Height; valid = $s.IsValid } | ConvertTo-Json -Compress',
  ].join('; '), { PENGPDF_PRINTER: name });
  try {
    const r = JSON.parse(out);
    if (!r.valid || !(r.w > 0) || !(r.h > 0)) return null;
    const mm = (v) => Math.round(v * 0.254 * 10) / 10; // 1/100 인치 → mm
    return { name: r.name, w: Math.min(mm(r.w), mm(r.h)), h: Math.max(mm(r.w), mm(r.h)) };
  } catch {
    return null;
  }
});

ipcMain.handle('print:get-job', (e) => {
  const j = printJobs.get(e.sender.id);
  return j ? j.job : null;
});
ipcMain.on('print:progress', (e, done, total) => {
  const j = printJobs.get(e.sender.id);
  if (j && !j.requester.isDestroyed()) j.requester.send('print:progress', done, total);
});
ipcMain.on('print:ready', (e, result) => {
  const j = printJobs.get(e.sender.id);
  if (j) j.onReady(result);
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
/** 첫 창이 아닌 창들의 상태 (추출 창 확인용) */
async function otherWindowStates() {
  const others = [...windows.values()].map((s) => s.win).filter((w) => w !== firstWin);
  const states = [];
  for (const w of others) {
    let st = null;
    for (let k = 0; k < 50 && !(st && st.count); k++) {
      await new Promise((r) => setTimeout(r, 200));
      st = await w.webContents.executeJavaScript('window.__state ? window.__state() : null').catch(() => null);
    }
    states.push({ ...st, title: w.getTitle() });
  }
  return { others, states };
}

const SELFTEST_LIMIT_S = Number(process.env.PDFV_SELFTEST_LIMIT) || 90;
async function runSelftest() {
  const win = firstWin;
  const out = SELFTEST_OUT;
  const fixtures = path.join(__dirname, '..', 'test', 'fixtures');
  let result;
  try {
    const diag = process.env.PDFV_DIAG;
    const perf = process.env.PDFV_PERF;
    // 렌더러 쪽에서 멈추면 90초 뒤 실패로 끝낸다 (화면·로그는 남김)
    const limit = new Promise((_, reject) => setTimeout(() => reject(new Error(`자체 점검 시간 초과(${SELFTEST_LIMIT_S}초)`)), SELFTEST_LIMIT_S * 1000));
    result = await Promise.race([limit, win.webContents.executeJavaScript(perf
      ? `window.__perf(${JSON.stringify(perf)})`
      : diag
        ? `window.__diag(${JSON.stringify(diag)})`
        : `window.__selftest(${JSON.stringify(fixtures)})`)]);
    if (!diag && !perf && result && result.checks) {
      // 앱 이름·아이콘
      const named = { name: app.getName(), title: win.getTitle().endsWith(APP_NAME), icon: require('node:fs').existsSync(APP_ICON) };
      const namedOk = named.name === APP_NAME && named.title && named.icon;
      result.checks.push({ label: '앱 이름 PengPDF·창 제목·아이콘 파일', ok: namedOk, actual: named });
      // 옛 설정 옮기기 (임시 폴더로 흉내)
      {
        const fsSync = require('node:fs');
        const base = path.join(app.getPath('temp'), 'pengpdf-migrate-test');
        fsSync.rmSync(base, { recursive: true, force: true });
        const oldDir = path.join(base, 'pdfviewer');
        const newDir = path.join(base, APP_NAME);
        fsSync.mkdirSync(path.join(oldDir, 'Local Storage', 'leveldb'), { recursive: true });
        fsSync.writeFileSync(path.join(oldDir, 'settings.json'), JSON.stringify({ lastOpenDir: 'C:\\옛폴더' }));
        fsSync.writeFileSync(path.join(oldDir, 'Local Storage', 'leveldb', '000003.log'), 'x');
        const first = migrateUserData(oldDir, newDir);
        const copied = [JSON.parse(fsSync.readFileSync(path.join(newDir, 'settings.json'), 'utf8')).lastOpenDir,
          fsSync.existsSync(path.join(newDir, 'Local Storage', 'leveldb', '000003.log'))];
        fsSync.writeFileSync(path.join(newDir, 'settings.json'), JSON.stringify({ lastOpenDir: 'C:\\새폴더' }));
        const second = migrateUserData(oldDir, newDir);
        const kept = JSON.parse(fsSync.readFileSync(path.join(newDir, 'settings.json'), 'utf8')).lastOpenDir;
        const act = { first, copied, second, kept };
        const exp = { first: ['settings.json', 'Local Storage'], copied: ['C:\\옛폴더', true], second: [], kept: 'C:\\새폴더' };
        const ok = JSON.stringify(act) === JSON.stringify(exp);
        result.checks.push({ label: '옛 설정(pdfviewer) 옮기기 — 한 번만, 새 설정은 덮지 않음', ok, actual: act, expected: exp });
        fsSync.rmSync(base, { recursive: true, force: true });
        result.ok = result.ok && namedOk && ok;
      }
      await new Promise((r) => setTimeout(r, 300));
      const saved = await fs.readFile(settingsFile(), 'utf8').then(JSON.parse).catch(() => ({}));
      const dirs = [settings.lastOpenDir, saved.lastOpenDir, await openDialogDir()];
      // 점검 마지막에 연 파일은 인쇄 결과 PDF(점검 출력 폴더)
      const lastDir = path.resolve(SELFTEST_OUT);
      const dirOk = dirs.every((d) => d === lastDir);
      result.checks.push({ label: '최근 연 폴더 기억 → 열기 창 시작 폴더', ok: dirOk, actual: dirs, expected: lastDir });
      result.ok = result.ok && dirOk;

      const { others, states } = await otherWindowStates();
      const ex = states[0] || {};
      const exp = { windows: 1, name: 'labeled-a_p1,3.pdf', count: 2, dirty: true, path: null, dual: false,
        suggested: path.join(__dirname, '..', 'test', 'fixtures', 'labeled-a_p1,3.pdf') };
      const act = { windows: states.length, name: ex.name, count: ex.count, dirty: ex.dirty, path: ex.path, dual: ex.dual, suggested: ex.suggested };
      result.checks.push({ label: '추출 → 새 창에 저장 안 된 문서로 열림', ok: JSON.stringify(act) === JSON.stringify(exp), actual: act, expected: exp });
      result.ok = result.ok && result.checks[result.checks.length - 1].ok;
      if (others[0]) {
        await fs.mkdir(out, { recursive: true });
        await fs.writeFile(path.join(out, 'selftest-extract.png'), (await others[0].webContents.capturePage()).toPNG());
      }
    }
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
  // Ctrl+휠: 실제 마우스 입력 경로(Chromium 입력 이벤트)로 확대/축소 확인
  if (result && result.checks && !process.env.PDFV_DIAG && !process.env.PDFV_PERF) {
    try {
      const info = () => win.webContents.executeJavaScript('window.__zoomInfo()');
      const wheel = async (dy, modifiers) => {
        const z = await info();
        win.webContents.sendInputEvent({ type: 'mouseWheel', x: z.x, y: z.y, deltaX: 0, deltaY: dy, wheelTicksY: dy / 120, canScroll: true, modifiers });
        await new Promise((r) => setTimeout(r, 400));
        return (await info()).zoom;
      };
      win.focus();
      const z0 = (await info()).zoom;
      const up = await wheel(120, ['control']);
      const down = await wheel(-120, ['control']);
      const pageZoom = win.webContents.getZoomFactor();
      const act = { zoomIn: up > z0, zoomOut: down < up, pageZoom };
      const ok = act.zoomIn && act.zoomOut && pageZoom === 1;
      result.checks.push({ label: 'Ctrl+휠(실제 입력) → 확대·축소, 화면 전체 배율은 그대로', ok, actual: { z0, up, down, pageZoom } });
      result.ok = result.ok && ok;
    } catch (err) {
      result.checks.push({ label: 'Ctrl+휠(실제 입력)', ok: false, actual: String(err) });
      result.ok = false;
    }
    // 프린터 [속성] 창: PengPDF 창 앞에 뜨고(주인 = PengPDF 창), 열려 있는 동안 PengPDF 창은 잠김, 닫으면 풀림
    const PROPS_PRINTER = 'Microsoft Print to PDF';
    const hasPdfPrinter = (await win.webContents.getPrintersAsync()).some((p) => p.name === PROPS_PRINTER);
    // PDFV_NO_PROPS=1: 건너뜀 (다른 창이 많이 떠 있으면 맨 앞 창 판정이 흔들리고, 남은 창 때문에 점검이 안 끝남)
    if (process.platform === 'win32' && hasPdfPrinter && !process.env.PDFV_NO_PROPS) {
      try {
        const { execFile } = require('node:child_process');
        const ps = (script, env = {}) => new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, timeout: 20000, env: { ...process.env, ...env } }, (err, so) => resolve(String(so || '').trim())));
        const probe = `Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class PengProbe {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint c);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
'@
$h = [PengProbe]::GetForegroundWindow(); $sb = New-Object Text.StringBuilder 512; [void][PengProbe]::GetWindowText($h, $sb, 512)
$owner = [PengProbe]::GetWindow($h, 4)
@{ title = $sb.ToString(); owner = $owner.ToInt64().ToString() } | ConvertTo-Json -Compress
if ($env:PENG_CLOSE -and $sb.ToString() -like '*${PROPS_PRINTER}*') { [void][PengProbe]::PostMessage($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }`;
        win.focus();
        const done = win.webContents.executeJavaScript(`window.api.printerProps(${JSON.stringify(PROPS_PRINTER)})`);
        let front = null;
        let locked = null;
        for (let k = 0; k < 40 && !(front && front.title.includes(PROPS_PRINTER)); k++) {
          await new Promise((r) => setTimeout(r, 500));
          try { front = JSON.parse(await ps(probe)); } catch { front = null; }
        }
        await new Promise((r) => setTimeout(r, 500));
        locked = !win.isEnabled();
        await ps(probe, { PENG_CLOSE: '1' }); // 확인했으면 닫는다
        await Promise.race([done, new Promise((r) => setTimeout(r, 10000))]);
        await new Promise((r) => setTimeout(r, 300));
        const me = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
        const act = { front: front && front.title, ownerIsPengPDF: !!front && front.owner === me, lockedWhileOpen: locked, unlockedAfter: win.isEnabled() };
        const ok = !!front && front.title.includes(PROPS_PRINTER) && act.ownerIsPengPDF && locked === true && act.unlockedAfter;
        result.checks.push({ label: '프린터 [속성] 창이 PengPDF 앞에 뜨고, 닫을 때까지 PengPDF 잠김', ok, actual: act });
        result.ok = result.ok && ok;
      } catch (err) {
        result.checks.push({ label: '프린터 [속성] 창', ok: false, actual: String(err) });
        result.ok = false;
      }
    }
  }
  try {
    await fs.mkdir(out, { recursive: true });
    const img = await win.webContents.capturePage();
    await fs.writeFile(path.join(out, 'selftest.png'), img.toPNG());
    // 추가 장면(메뉴·대화상자 등)이 있으면 한 장씩 더
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const more = await win.webContents.executeJavaScript(`window.__scene${n} ? window.__scene${n}() : false`).catch(() => false);
      if (more) await fs.writeFile(path.join(out, `selftest-${n}.png`), (await win.webContents.capturePage()).toPNG());
    }
    await fs.writeFile(path.join(out, 'selftest.json'), JSON.stringify({ ...result, console: selftestLog }, null, 2));
  } finally {
    app.exit(result && result.ok ? 0 : 1);
  }
}

app.whenReady().then(async () => {
  await loadSettings();
  startupFiles = pdfArgs(process.argv);
  createWindow();
});

app.on('window-all-closed', async () => {
  if (osdWorker) { try { (await osdWorker).terminate(); } catch { /* 무시 */ } }
  app.quit();
});
