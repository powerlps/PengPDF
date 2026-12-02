// PDF 페이지 조작 (pdf-lib). 모든 함수는 바이트를 받아 새 바이트를 돌려준다.
// 렌더러와 Node 테스트가 같은 파일을 쓰도록 상대 경로로 pdf-lib 를 가져온다.
import { PDFDocument, degrees } from '../../node_modules/pdf-lib/dist/pdf-lib.esm.js';

const load = (bytes) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

// 0쪽 문서를 저장할 때 pdf-lib 가 빈 쪽을 붙이지 않도록 한다
const save = (doc) => doc.save({ addDefaultPage: false });

const norm = (deg) => ((deg % 360) + 360) % 360;

export async function createEmpty() {
  const doc = await PDFDocument.create();
  return save(doc);
}

export async function pageCount(bytes) {
  return (await load(bytes)).getPageCount();
}

export async function getRotations(bytes) {
  const doc = await load(bytes);
  return doc.getPages().map((p) => norm(p.getRotation().angle));
}

/** deltas: { [pageIndex]: 회전량(시계 방향, 90 단위) } */
export async function rotatePages(bytes, deltas) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  for (const [idx, delta] of Object.entries(deltas)) {
    const page = pages[Number(idx)];
    if (!page || !delta) continue;
    page.setRotation(degrees(norm(page.getRotation().angle + delta)));
  }
  return save(doc);
}

export async function deletePages(bytes, indices) {
  const doc = await load(bytes);
  [...new Set(indices)].sort((a, b) => b - a).forEach((i) => doc.removePage(i));
  return save(doc);
}

/** 원본의 indices 페이지를 순서대로 담은 새 PDF */
export async function extractPages(bytes, indices) {
  const src = await load(bytes);
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, indices);
  copied.forEach((p) => out.addPage(p));
  return save(out);
}

/** src 의 indices 페이지를 dst 의 insertAt 위치에 복사해 넣는다 */
export async function copyPagesInto(srcBytes, indices, dstBytes, insertAt) {
  const src = await load(srcBytes);
  const dst = await load(dstBytes);
  const copied = await dst.copyPages(src, indices);
  let at = Math.max(0, Math.min(insertAt ?? dst.getPageCount(), dst.getPageCount()));
  for (const p of copied) dst.insertPage(at++, p);
  return save(dst);
}

/** 같은 문서 안에서 indices 페이지를 insertAt(원래 문서 기준 위치) 앞으로 옮긴다 */
export async function movePages(bytes, indices, insertAt) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const n = pages.length;
  const moving = [...new Set(indices)].filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
  const rest = [...Array(n).keys()].filter((i) => !moving.includes(i));
  const before = moving.filter((i) => i < insertAt).length;
  const pos = Math.max(0, Math.min(insertAt - before, rest.length));
  const order = [...rest.slice(0, pos), ...moving, ...rest.slice(pos)];
  if (order.every((v, i) => v === i)) return bytes;
  // 같은 문서 안에서 쪽 객체만 재배치 → 책갈피·메타데이터 등 문서 정보 유지
  for (let i = n - 1; i >= 0; i--) doc.removePage(i);
  order.forEach((src, i) => doc.insertPage(i, pages[src]));
  return save(doc);
}

/** OSD 결과(text 가 시계 방향으로 몇 도 돌아가 있는가) → 바로 세우는 데 필요한 회전량 */
export function correctionFromOsd(orientationDegrees) {
  return norm(orientationDegrees);
}
