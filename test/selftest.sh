#!/usr/bin/env bash
# Electron 자체 점검 (WSL 에서 Windows Electron 실행). 결과: $1/selftest.json, selftest.png
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:?출력 폴더를 지정하세요}"
# 메인 프로세스 문법 오류는 Windows 오류 창을 띄우고 멈추므로 먼저 확인
node --check src/main.js
node --check src/preload.js
PDFV_SELFTEST="$OUT" PDFV_NO_PROPS="${PDFV_NO_PROPS:-}" PDFV_SELFTEST_LIMIT="${PDFV_SELFTEST_LIMIT:-}" WSLENV=PDFV_SELFTEST/p:PDFV_NO_PROPS:PDFV_SELFTEST_LIMIT node_modules/electron/dist/electron.exe . >/dev/null 2>&1
python3 -c "import json,sys;d=json.load(open('$OUT/selftest.json'));[print('ok  ' if c['ok'] else 'FAIL',c['label']) for c in d['checks']];sys.exit(0 if d['ok'] else 1)"
