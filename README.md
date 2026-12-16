# PengPDF

수업 자료를 다루는 선생님을 위해 만든 **Windows 용 PDF 뷰어·편집기**입니다.
두 문서를 나란히 놓고 쪽을 옮기고, 비뚤게 스캔된 쪽을 바로잡고, 수업 시간에는 원하는 부분만 크게 발표합니다.

![두 문서를 나란히 보기](docs/screenshot-dual.png)

## 내려받기

[Releases](../../releases/latest) 에서 `PengPDF-Setup-<버전>.exe` 를 받아 실행하세요.

- 관리자 권한 없이 내 계정에만 설치됩니다.
- 코드 서명이 없어 "Windows의 PC 보호" 창이 뜰 수 있습니다. **[추가 정보] → [실행]** 을 누르면 설치됩니다.

## 기능

**보기**
- 2단 보기: 두 문서를 나란히, 좌우 바꾸기
- 한 페이지씩 / 연속 스크롤, 폭 맞춤 / 쪽 맞춤 / 배율, 마지막 보기 설정 기억
- 큰 PDF 도 파일 전체를 읽지 않고 필요한 부분만 읽어 빨리 열기
- 본문 글자 끌어서 고르기·복사

**쪽 편집**
- 축소판에서 끌어서 순서 바꾸기, 반대쪽 문서로 끌어다 놓아 복사
- 회전, **자동 회전** (OCR 로 쪽 방향을 알아내 바로잡기), 삭제, 되돌리기
- 자르기 (끌어서 고르기, 여백 mm 지정, 흰 여백 자동 제거)
- 고른 쪽만 새 문서로 추출, 반대쪽 문서로 보내기

**인쇄**
- 프린터 설정 용지 따르기, 맞추기 / 실제 크기, 가로·세로 쪽 섞인 문서 자동 방향, 양면, 미리 보기

**발표 (프레젠테이션)**
- F5 로 전체 화면 발표. 휠 확대·축소, Ctrl+휠 미세 조절, 끌어서 이동
- 키보드·리모컨(PgDn/PgUp)·마우스 클릭으로 넘기기
- **발표 영역**: 쪽마다 크게 보여 줄 부분을 미리 지정하면 번호 순서대로 발표. 영역은 PDF 안에 저장되어 파일과 함께 다닙니다
- 영역만 보이기 / 주변도 보이기, 영역 밖 색(검정·흰색), 영역 없는 쪽 건너뛰기

![발표 영역 지정](docs/screenshot-regions.png)

**단축키 설정**
- 도구 모음의 키보드 버튼이나 F1 로 모든 단축키를 보고 바꿀 수 있습니다 (발표 화면 키 포함)

## 개발

[Electron](https://www.electronjs.org/) + [PDF.js](https://mozilla.github.io/pdf.js/) + [pdf-lib](https://pdf-lib.js.org/) + [Tesseract.js](https://tesseract.projectnaptha.com/) (쪽 방향 인식)

```bash
npm install
npm start          # 실행
npm test           # 단위 테스트
npm run dist       # 설치 파일 만들기 (WSL bash) → dist/PengPDF-Setup-<버전>.exe
bash test/selftest.sh /tmp/out   # 앱을 띄워 실제 화면으로 점검 (WSL)
```

## 라이선스

[MIT](LICENSE)
