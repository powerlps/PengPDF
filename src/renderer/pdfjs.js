// pdf.js 공통 설정: 본문·축소판·대화상자 미리 보기가 함께 쓴다
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';

const lib = (p) => new URL(`../../node_modules/pdfjs-dist/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = lib('build/pdf.worker.mjs');

export const LOAD_OPTS = {
  cMapUrl: lib('cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: lib('standard_fonts/'),
  wasmUrl: lib('wasm/'),
  iccUrl: lib('iccs/'),
};

/** 바이트로 pdf.js 문서 열기 (원본 바이트는 건드리지 않도록 복사본을 넘긴다) */
export const openPdf = (bytes) => pdfjs.getDocument({ data: bytes.slice(), ...LOAD_OPTS }).promise;

export { pdfjs };
