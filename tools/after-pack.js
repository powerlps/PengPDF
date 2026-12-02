// 패키징 직후: PengPDF.exe 에 아이콘·버전 정보를 넣는다 (WSL 에서 Windows 용 rcedit 을 직접 실행)
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const winPath = (p) => execFileSync('wslpath', ['-w', p]).toString().trim();

exports.default = async function afterPack(ctx) {
  const name = ctx.packager.appInfo.productFilename;
  const version = ctx.packager.appInfo.version;
  const exe = path.join(ctx.appOutDir, `${name}.exe`);
  const icon = path.join(ctx.packager.projectDir, 'assets', 'icon.ico');
  const rcedit = path.join(__dirname, 'builder', 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe');
  const isWin = process.platform === 'win32';
  execFileSync(rcedit, [
    isWin ? exe : winPath(exe),
    '--set-icon', isWin ? icon : winPath(icon),
    '--set-file-version', version,
    '--set-product-version', version,
    '--set-version-string', 'ProductName', 'PengPDF',
    '--set-version-string', 'FileDescription', 'PengPDF',
    '--set-version-string', 'CompanyName', 'PengPDF',
    '--set-version-string', 'LegalCopyright', 'PengPDF',
    '--set-version-string', 'OriginalFilename', `${name}.exe`,
    '--set-version-string', 'InternalName', name,
  ], { stdio: 'inherit' });
  console.log(`  • 아이콘·버전 정보 넣음: ${name}.exe`);
};
