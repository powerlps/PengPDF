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

const CHUNK = 512 * 1024; // 한 번에 읽는 조각 (쪽마다 큰 그림이 든 스캔 PDF 기준)

/**
 * 파일에서 필요한 부분만 읽어 열기 (Acrobat 처럼): 파일 전체를 읽지 않으므로 큰 파일도 바로 뜬다.
 * src: { path, size, stamp } (window.api.fileInfo 결과)
 */
export async function openPdfFile(src) {
  const read = (begin, end) => window.api.readRange(src.path, begin, end, src.stamp);
  const head = await read(0, Math.min(src.size, CHUNK));
  const transport = new pdfjs.PDFDataRangeTransport(src.size, head);
  transport.requestDataRange = (begin, end) => {
    read(begin, end)
      .then((chunk) => transport.onDataRange(begin, chunk))
      .catch((err) => {
        console.error(err);
        transport.onError?.(err);
        window.dispatchEvent(new CustomEvent('pdf-read-error', { detail: String(err && err.message || err) }));
      });
  };
  return pdfjs.getDocument({
    range: transport,
    length: src.size,
    rangeChunkSize: CHUNK,
    disableAutoFetch: true, // 보이는 쪽에 필요한 부분만
    disableStream: true,
    ...LOAD_OPTS,
  }).promise;
}

export { pdfjs };
