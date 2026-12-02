#!/usr/bin/env bash
# PengPDF 설치 파일 만들기 (WSL). 결과: dist/PengPDF-Setup-<버전>.exe
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -d tools/builder/node_modules ]; then (cd tools/builder && npm install); fi
node --check src/main.js
node --check src/preload.js
npm test
rm -rf dist
mkdir -p dist
# wine 이 없으므로 제거 프로그램 생성 단계는 Windows 에서 직접 실행 (tools/fakewine, tools/installer.nsh)
VERSION=$(node -p "require('./package.json').version")
export ELECTRON_BUILDER_WINE_TOOLSET_DIR="$PWD/tools/fakewine"
export PENGPDF_UNINSTALLER_OUT="$(wslpath -w dist)\\PengPDF-Setup-${VERSION}.__uninstaller.exe"
tools/builder/node_modules/.bin/electron-builder --projectDir . --config electron-builder.config.js --win nsis --x64
