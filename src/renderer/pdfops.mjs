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
