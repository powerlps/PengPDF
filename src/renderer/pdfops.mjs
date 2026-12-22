// PDF 페이지 조작 (pdf-lib). 모든 함수는 바이트를 받아 새 바이트를 돌려준다.
// 렌더러와 Node 테스트가 같은 파일을 쓰도록 상대 경로로 pdf-lib 를 가져온다.
import { PDFDocument, PDFName, PDFArray, PDFNumber, PDFDict, PDFPageLeaf, PDFRawStream, PDFStream, decodePDFRawStream, degrees } from '../../node_modules/pdf-lib/dist/pdf-lib.esm.js';
import { normalizeOptions, normRect, normalizeAnswer } from './present.mjs';

const load = (bytes) => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });

// 0쪽 문서를 저장할 때 pdf-lib 가 빈 쪽을 붙이지 않도록 한다.
// 저장할 때마다 문서 정보의 발표 영역 개수를 실제와 맞춘다 (쪽을 지우거나 다른 문서로 복사해도 맞게)
const save = (doc) => {
  syncRegionCount(doc);
  syncInkCount(doc);
  syncAnswerCount(doc);
  renumberGenerations(doc);
  return doc.save({ addDefaultPage: false });
};

// 세대 번호가 0 이 아닌 객체(예: 고쳐 쓴 문서의 '3298 1 R' 인 문서 뿌리)를 pdf-lib 가 저장하면
// 객체 스트림·상호 참조에 세대가 맞지 않게 들어가 pdf.js 가 상호 참조를 못 읽는다.
// 그러면 문서 정보(발표 영역·정답 효과·판서 개수)가 사라져 영역이 없는 문서로 보인다.
// 저장 전에 그런 객체를 세대 0 인 새 번호로 옮기고, 가리키는 곳을 모두 바꾼다.
function renumberGenerations(doc) {
  const ctx = doc.context;
  const map = new Map();
  for (const [ref] of ctx.enumerateIndirectObjects()) if (ref.generationNumber !== 0) map.set(ref, null);
  if (!map.size) return;
  for (const old of map.keys()) {
    const ref = ctx.nextRef();
    map.set(old, ref);
    ctx.assign(ref, ctx.lookup(old));
    ctx.delete(old);
  }
  const fix = (obj) => {
    if (obj instanceof PDFStream) obj = obj.dict;
    if (obj instanceof PDFDict) {
      for (const [k, v] of obj.entries()) if (map.has(v)) obj.set(k, map.get(v)); else if (v instanceof PDFDict || v instanceof PDFArray) fix(v);
    } else if (obj instanceof PDFArray) {
      for (let i = 0; i < obj.size(); i++) {
        const v = obj.get(i);
        if (map.has(v)) obj.set(i, map.get(v)); else if (v instanceof PDFDict || v instanceof PDFArray) fix(v);
      }
    }
  };
  for (const [, obj] of ctx.enumerateIndirectObjects()) fix(obj);
  for (const key of ['Root', 'Info', 'Encrypt']) if (map.has(ctx.trailerInfo[key])) ctx.trailerInfo[key] = map.get(ctx.trailerInfo[key]);
}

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

// ---------- 쪽 방향 판별 결과 해석 ----------
export const OSD_SURE = 5; // 한 번의 판별이 이 신뢰도 이상이면 바로 확정
export const OSD_VOTE_MIN = 6; // 4방향 투표에서 이긴 쪽의 신뢰도 합 최소값
export const OSD_VOTE_SHARE = 0.6; // 이긴 쪽이 전체 신뢰도 합에서 차지해야 하는 비율

/**
 * tries: [{ turned, orientation, confidence }]
 *   turned      = 판별 전에 그림을 시계 방향으로 돌린 각도
 *   orientation = OSD 가 말한 "이 그림을 시계 방향으로 몇 도 돌려야 바로 서는가" (null = 판단 못함)
 * 원본 기준 보정 각도 = orientation + turned. 신뢰도를 각도별로 합산해 고른다.
 * 돌려주는 값: 보정 각도(0/90/180/270) 또는 null(판단 불가)
 */
export function decideRotation(tries) {
  const valid = tries.filter((t) => t.orientation !== null && t.confidence > 0);
  if (tries.length === 1) {
    return valid.length && valid[0].confidence >= OSD_SURE ? norm(valid[0].orientation + valid[0].turned) : null;
  }
  const score = {};
  const votes = {};
  for (const t of valid) {
    const k = norm(t.orientation + t.turned);
    score[k] = (score[k] || 0) + t.confidence;
    votes[k] = (votes[k] || 0) + 1;
  }
  const ranked = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return null;
  const total = ranked.reduce((sum, [, v]) => sum + v, 0);
  const [best, bestScore] = ranked[0];
  if (bestScore < OSD_VOTE_MIN || bestScore / total < OSD_VOTE_SHARE) return null;
  // 4방향을 다 보기 전에는 같은 답이 두 번 이상 나와야 확정
  if (tries.length < 4 && votes[best] < 2) return null;
  return Number(best);
}

// ---------- 인쇄할 쪽 지정 ----------
/**
 * "1-3, 5, 8-" 같은 쪽 지정 → 0부터 시작하는 쪽 번호 목록 (적은 순서대로, 중복 제거 안 함)
 * "8-" 는 8쪽부터 끝까지, "-3" 은 처음부터 3쪽까지. 범위를 벗어나거나 형식이 틀리면 Error.
 */
export function parsePageRanges(text, count) {
  const parts = String(text).replace(/\s*([-~])\s*/g, '$1').split(/[,，\s]+/).filter(Boolean);
  if (!parts.length) throw new Error('인쇄할 쪽을 입력하세요');
  const out = [];
  for (const part of parts) {
    const m = /^(\d*)\s*[-~]\s*(\d*)$/.exec(part) || /^(\d+)$/.exec(part);
    if (!m) throw new Error(`쪽 지정을 알 수 없습니다: "${part}"`);
    let a;
    let b;
    if (m.length === 2) { a = Number(m[1]); b = a; } else {
      if (!m[1] && !m[2]) throw new Error(`쪽 지정을 알 수 없습니다: "${part}"`);
      a = m[1] ? Number(m[1]) : 1;
      b = m[2] ? Number(m[2]) : count;
    }
    if (a < 1 || b > count || a > b) throw new Error(`쪽 범위가 맞지 않습니다: "${part}" (1~${count}쪽)`);
    for (let i = a; i <= b; i++) out.push(i - 1);
  }
  return out;
}

// ---------- 자르기 (CropBox) ----------
// 여백은 늘 "화면에 보이는 방향"(쪽 회전 반영) 기준 { top, right, bottom, left } (pt), 미디어 상자에서 잰 값이다.
export const MIN_CROP_PT = 7.2; // 자른 뒤 최소 폭·높이 (약 2.5mm)
const SIDES = ['top', 'right', 'bottom', 'left'];

/** PDF 좌표(회전 전) 여백 → 화면 방향 여백. 시계 방향 90° 회전이면 원래 왼쪽이 위가 된다 */
export function userToVisual(m, rotation) {
  const k = (norm(rotation) / 90) % 4; // 화면 변 i 에는 원래 변 (i - k) 이 온다
  return Object.fromEntries(SIDES.map((s, i) => [s, m[SIDES[(i - k + 4) % 4]]]));
}

export function visualToUser(m, rotation) {
  const k = (norm(rotation) / 90) % 4;
  return Object.fromEntries(SIDES.map((s, i) => [s, m[SIDES[(i + k) % 4]]]));
}

function boxesOf(page) {
  const media = page.getMediaBox();
  const crop = page.getCropBox();
  // 자르기 상자가 미디어 상자 밖으로 나간 부분은 보이지 않으므로 잘라서 본다
  const x0 = Math.max(media.x, crop.x);
  const y0 = Math.max(media.y, crop.y);
  const x1 = Math.min(media.x + media.width, crop.x + crop.width);
  const y1 = Math.min(media.y + media.height, crop.y + crop.height);
  const user = {
    left: x0 - media.x,
    bottom: y0 - media.y,
    right: media.x + media.width - x1,
    top: media.y + media.height - y1,
  };
  return { media, user };
}

/** 쪽마다 { rotation, media: {w,h}(화면 방향), crop: 화면 방향 여백 } */
export async function getPageBoxes(bytes) {
  const doc = await load(bytes);
  return doc.getPages().map((page) => {
    const rotation = norm(page.getRotation().angle);
    const { media, user } = boxesOf(page);
    const side = rotation % 180 !== 0;
    return {
      rotation,
      media: { w: side ? media.height : media.width, h: side ? media.width : media.height },
      crop: userToVisual(user, rotation),
    };
  });
}

/** indices 쪽의 자르기 상자를 화면 방향 여백 margins(미디어 상자 기준, pt)로 정한다. 0 이면 자르기 없앰 */
export async function cropPages(bytes, indices, margins) {
  const doc = await load(bytes);
  const pages = doc.getPages();
  for (const s of SIDES) if (!(margins[s] >= 0)) throw new Error('여백은 0 이상이어야 합니다');
  for (const i of indices) {
    const page = pages[i];
    if (!page) continue;
    const u = visualToUser(margins, norm(page.getRotation().angle));
    const media = page.getMediaBox();
    const w = media.width - u.left - u.right;
    const h = media.height - u.top - u.bottom;
    if (w < MIN_CROP_PT || h < MIN_CROP_PT) throw new Error(`${i + 1}쪽: 여백이 쪽보다 커서 남는 부분이 없습니다`);
    page.setCropBox(media.x + u.left, media.y + u.bottom, w, h);
  }
  return save(doc);
}

/** 미리 보기용: index 쪽 하나를 자르기 상자 없이(미디어 상자 전체) 담은 PDF */
export async function uncroppedPage(bytes, index) {
  const out = await load(await extractPages(bytes, [index]));
  const page = out.getPage(0);
  const m = page.getMediaBox();
  page.setCropBox(m.x, m.y, m.width, m.height);
  return save(out);
}

/**
 * 흰 여백 찾기: RGBA 그림에서 내용(어두운 점)이 있는 범위를 0..1 비율로 돌려준다. 내용이 없으면 null.
 * 스캔 잡티에 흔들리지 않도록 한 줄에 어두운 점이 일정 개수 이상일 때만 내용으로 본다.
 */
export function inkBounds({ data, width, height }, { threshold = 200, minShare = 0.002 } = {}) {
  const rows = new Uint32Array(height);
  const cols = new Uint32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4;
      const a = data[k + 3] / 255;
      const lum = (0.299 * data[k] + 0.587 * data[k + 1] + 0.114 * data[k + 2]) * a + 255 * (1 - a);
      if (lum < threshold) { rows[y]++; cols[x]++; }
    }
  }
  const rowMin = Math.max(1, Math.round(width * minShare));
  const colMin = Math.max(1, Math.round(height * minShare));
  const first = (arr, min) => arr.findIndex((v) => v >= min);
  const last = (arr, min) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] >= min) return i; return -1; };
  const y0 = first(rows, rowMin);
  const x0 = first(cols, colMin);
  if (y0 < 0 || x0 < 0) return null;
  return { x0: x0 / width, y0: y0 / height, x1: (last(cols, colMin) + 1) / width, y1: (last(rows, rowMin) + 1) / height };
}

// ---------- 발표 영역 ----------
// 쪽마다 /PengPDFRegions [[x0 y0 x1 y1] ...] (PDF 기본 좌표, 회전·자르기와 상관없음) → 쪽을 옮기거나 복사해도 따라간다.
// 문서 설정은 카탈로그의 /PengPDFPresentation << /Show /region|/context /Mask /black|/white /EmptyPages /show|/skip >>
const REGIONS_KEY = PDFName.of('PengPDFRegions');
const PRESENT_KEY = PDFName.of('PengPDFPresentation');
// 문서 정보(Info)에 영역 개수 표시: 파일 전체를 읽지 않고(pdf.js 메타데이터로) 영역이 있는지 알 수 있게
export const REGION_COUNT_INFO = 'PengPDFRegionCount';

const nameOf = (dict, key) => {
  const v = dict && dict.get(PDFName.of(key));
  return v instanceof PDFName ? v.decodeText() : undefined;
};

function syncRegionCount(doc) {
  let n = 0;
  // doc.getPages() 는 removePage 뒤에도 지운 쪽을 들고 있어(pdf-lib) 쪽 트리를 직접 훑는다
  doc.catalog.Pages().traverse((node) => {
    if (node instanceof PDFPageLeaf) n += node.lookupMaybe(REGIONS_KEY, PDFArray)?.size() || 0;
  });
  const key = PDFName.of(REGION_COUNT_INFO);
  if (n) { doc.getInfoDict().set(key, PDFNumber.of(n)); return; }
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  if (info instanceof PDFDict && info.has(key)) info.delete(key);
}

/** 문서 정보의 발표 영역 개수 (테스트·점검용) */
export async function regionCountInfo(bytes) {
  const doc = await load(bytes);
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  return (info instanceof PDFDict && info.lookupMaybe(PDFName.of(REGION_COUNT_INFO), PDFNumber)?.asNumber()) || 0;
}

/** 발표 영역·정답 효과·설정 읽기: { regions: 쪽마다 [[x0,y0,x1,y1], ...], answers: 쪽마다 [{ t, r, s }], options } */
export async function getPresentation(bytes) {
  const doc = await load(bytes);
  const regions = doc.getPages().map((page) => {
    const arr = page.node.lookupMaybe(REGIONS_KEY, PDFArray);
    if (!arr) return [];
    const out = [];
    for (let i = 0; i < arr.size(); i++) {
      const r = arr.lookupMaybe(i, PDFArray);
      if (!r || r.size() !== 4) continue;
      const nums = [0, 1, 2, 3].map((k) => r.lookupMaybe(k, PDFNumber)?.asNumber());
      if (nums.every(Number.isFinite)) out.push(normRect(nums));
    }
    return out;
  });
  const answers = doc.getPages().map(readAnswers);
  const d = doc.catalog.lookupMaybe(PRESENT_KEY, PDFDict);
  const options = normalizeOptions({ show: nameOf(d, 'Show'), mask: nameOf(d, 'Mask'), emptyPages: nameOf(d, 'EmptyPages') });
  return { regions, answers, options };
}

/** 발표 영역·정답 효과·설정 쓰기. regions·answers 의 길이는 쪽 수와 같아야 한다 (빈 쪽은 []). answers 를 빼면 그대로 둔다 */
export async function setPresentation(bytes, { regions, answers, options }) {
  const doc = await load(bytes);
  const ctx = doc.context;
  doc.getPages().forEach((page, i) => {
    const list = (regions[i] || []).map(normRect);
    if (!list.length) { page.node.delete(REGIONS_KEY); return; }
    page.node.set(REGIONS_KEY, ctx.obj(list.map((r) => r.map((v) => Math.round(v * 100) / 100))));
  });
  if (answers) doc.getPages().forEach((page, i) => writeAnswers(doc, page, answers[i]));
  const o = normalizeOptions(options);
  doc.catalog.set(PRESENT_KEY, ctx.obj({ Show: PDFName.of(o.show), Mask: PDFName.of(o.mask), EmptyPages: PDFName.of(o.emptyPages) }));
  return save(doc);
}

// ---------- 정답 효과 ----------
// 쪽마다 /PengPDFAnswers = 압축한 스트림(UTF-8 JSON [{ t, r, s }], present.mjs 의 normalizeAnswer). 좌표는 PDF 기본 좌표.
// 문서 정보에 정답 효과가 있는 쪽 수(PengPDFAnswerPages)를 적어, 파일 전체를 읽지 않고 있는지 알 수 있게 한다.
const ANSWERS_KEY = PDFName.of('PengPDFAnswers');
export const ANSWER_COUNT_INFO = 'PengPDFAnswerPages';

function syncAnswerCount(doc) {
  let n = 0;
  doc.catalog.Pages().traverse((node) => {
    if (node instanceof PDFPageLeaf && node.get(ANSWERS_KEY)) n++;
  });
  const key = PDFName.of(ANSWER_COUNT_INFO);
  if (n) { doc.getInfoDict().set(key, PDFNumber.of(n)); return; }
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  if (info instanceof PDFDict && info.has(key)) info.delete(key);
}

function readAnswers(page) {
  try {
    const st = page.node.lookupMaybe(ANSWERS_KEY, PDFRawStream);
    if (!st) return [];
    const list = JSON.parse(new TextDecoder().decode(decodePDFRawStream(st).decode()));
    return Array.isArray(list) ? list.map(normalizeAnswer).filter(Boolean) : [];
  } catch { return []; }
}

function writeAnswers(doc, page, list) {
  const clean = (list || []).map(normalizeAnswer).filter(Boolean)
    .map((a) => ({ ...a, r: a.r.map((v) => Math.round(v * 100) / 100) }));
  if (!clean.length) { page.node.delete(ANSWERS_KEY); return; }
  page.node.set(ANSWERS_KEY, doc.context.register(doc.context.flateStream(new TextEncoder().encode(JSON.stringify(clean)))));
}

/** 문서 정보의 정답 효과 쪽 수 (테스트·점검용) */
export async function answerCountInfo(bytes) {
  const doc = await load(bytes);
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  return (info instanceof PDFDict && info.lookupMaybe(PDFName.of(ANSWER_COUNT_INFO), PDFNumber)?.asNumber()) || 0;
}

// ---------- 판서 ----------
// 쪽마다 /PengPDFInk = 압축한 스트림(UTF-8 JSON, ink.mjs 의 serializeInk). 다른 PDF 보기 프로그램에는 보이지 않는다.
// 문서 정보에 판서가 있는 쪽 수(PengPDFInkPages)를 적어, 파일 전체를 읽지 않고 판서가 있는지 알 수 있게 한다.
const INK_KEY = PDFName.of('PengPDFInk');
export const INK_COUNT_INFO = 'PengPDFInkPages';

function syncInkCount(doc) {
  let n = 0;
  doc.catalog.Pages().traverse((node) => {
    if (node instanceof PDFPageLeaf && node.get(INK_KEY)) n++;
  });
  const key = PDFName.of(INK_COUNT_INFO);
  if (n) { doc.getInfoDict().set(key, PDFNumber.of(n)); return; }
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  if (info instanceof PDFDict && info.has(key)) info.delete(key);
}

/** 쪽마다 판서 글 (없으면 null) */
export async function getInk(bytes) {
  const doc = await load(bytes);
  return doc.getPages().map((page) => {
    try {
      const st = page.node.lookupMaybe(INK_KEY, PDFRawStream);
      return st ? new TextDecoder().decode(decodePDFRawStream(st).decode()) : null;
    } catch { return null; }
  });
}

/** 판서 쓰기. list[i]: 글 = 넣기, null = 지우기, undefined = 그대로 */
export async function setInk(bytes, list) {
  const doc = await load(bytes);
  doc.getPages().forEach((page, i) => {
    const v = list[i];
    if (v === undefined) return;
    if (v === null) { page.node.delete(INK_KEY); return; }
    page.node.set(INK_KEY, doc.context.register(doc.context.flateStream(new TextEncoder().encode(v))));
  });
  return save(doc);
}

/** 문서 정보의 판서 쪽 수 (테스트·점검용) */
export async function inkCountInfo(bytes) {
  const doc = await load(bytes);
  const ref = doc.context.trailerInfo.Info;
  const info = ref && doc.context.lookup(ref);
  return (info instanceof PDFDict && info.lookupMaybe(PDFName.of(INK_COUNT_INFO), PDFNumber)?.asNumber()) || 0;
}
