// PengPDF 설치 파일(NSIS) 설정. 실행: bash tools/build.sh
const ELECTRON_VERSION = require('./node_modules/electron/package.json').version;

module.exports = {
  appId: 'kr.pengpdf.app',
  productName: 'PengPDF',
  copyright: 'PengPDF',
  directories: { output: 'dist', buildResources: 'assets' },
  electronVersion: ELECTRON_VERSION,
  electronDist: 'node_modules/electron/dist', // 이미 받은 Windows 용 Electron 을 그대로 쓴다
  npmRebuild: false,
  // asar 로 묶으면 tesseract 작업 스레드·wasm 경로가 깨질 수 있어 풀어 둔다
  asar: false,
  files: [
    'package.json',
    'src/**/*',
    'assets/icon.ico',
    'assets/icon-*.png',
    '!node_modules/@napi-rs/**', // pdf.js 의 Node 전용 캔버스(앱에서는 안 씀)
    '!node_modules/pdfjs-dist/legacy/**',
    '!node_modules/pdfjs-dist/types/**',
    '!**/*.map',
    '!**/*.d.ts',
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'assets/icon.ico',
    // wine 이 없어 exe 아이콘·버전 정보는 afterPack 에서 rcedit(Windows 실행 파일)로 직접 넣는다
    signAndEditExecutable: false,
  },
  afterPack: './tools/after-pack.js',
  nsis: {
    oneClick: false,
    perMachine: false, // 관리자 권한 없이 내 계정에 설치
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'PengPDF',
    installerIcon: 'icon.ico',
    uninstallerIcon: 'icon.ico',
    include: 'tools/installer.nsh',
    artifactName: 'PengPDF-Setup-${version}.${ext}',
  },
  fileAssociations: [
    { ext: 'pdf', name: 'PengPDF.Document', description: 'PDF 문서', icon: 'icon.ico', role: 'Viewer' },
  ],
};
