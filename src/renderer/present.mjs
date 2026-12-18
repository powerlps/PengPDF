// 발표(프레젠테이션) 계산: 순서, 화면 맞춤, 확대·이동. 화면·PDF 없이 계산만 하므로 Node 테스트에서도 쓴다.

/**
 * 발표 설정 (PDF 에 함께 저장)
 * show: 'region' 영역만 보이기 | 'context' 영역 주변도 보이기
 * mask: 영역만 보일 때 나머지 색 'black' | 'white'
 * emptyPages: 영역 없는 쪽 'show' 쪽 전체 보이기 | 'skip' 건너뛰기
 */
export const PRESENT_DEFAULTS = Object.freeze({ show: 'region', mask: 'black', emptyPages: 'show' });

export function normalizeOptions(o = {}) {
  return {
    show: o.show === 'context' ? 'context' : 'region',
    mask: o.mask === 'white' ? 'white' : 'black',
    emptyPages: o.emptyPages === 'skip' ? 'skip' : 'show',
  };
}

/** PDF 좌표 사각형 → 보이는 쪽 좌표(pdf.js viewport 의 두 모서리를 바꿔서) */
export function toViewportRect(vp, [x0, y0, x1, y1]) {
  const [ax, ay] = vp.convertToViewportPoint(x0, y0);
  const [bx, by] = vp.convertToViewportPoint(x1, y1);
  return normRect([ax, ay, bx, by]);
}

/** 사각형 [x0, y0, x1, y1] 을 작은 값이 앞에 오게 */
export function normRect([a, b, c, d]) {
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/**
 * 발표 순서. regions: 쪽마다 영역 목록 (없으면 빈 배열)
 * 영역이 있는 쪽은 영역마다 한 단계(지정한 순서), 없는 쪽은 쪽 전체 한 단계(건너뛰기 설정이면 빼기).
 * 돌려주는 값: [{ page, region }] (region: 그 쪽 영역 번호, 쪽 전체면 null)
 */
export function buildSteps(regions, count, options = PRESENT_DEFAULTS) {
  const steps = [];
  for (let page = 0; page < count; page++) {
    const list = regions[page] || [];
    if (list.length) list.forEach((_, region) => steps.push({ page, region }));
    else if (options.emptyPages !== 'skip') steps.push({ page, region: null });
  }
  return steps;
}

/** 지금 보던 쪽에서 시작할 단계: 그 쪽(또는 그 뒤) 첫 단계, 없으면 마지막 단계 */
export function startStep(steps, page) {
  const i = steps.findIndex((s) => s.page >= page);
  return i >= 0 ? i : Math.max(0, steps.length - 1);
}

/**
 * 화면 맞춤: 사각형(쪽 위 좌표)을 화면 가운데에 꼭 맞게.
 * 돌려주는 값 { z, ox, oy }: 화면 좌표 = 쪽 좌표 × z + (ox, oy)
 * margin: 화면 가장자리 여백(비율)
 */
export function fitView([x0, y0, x1, y1], screen, margin = 0.02) {
  const w = Math.max(1e-6, x1 - x0);
  const h = Math.max(1e-6, y1 - y0);
  const z = Math.min((screen.w * (1 - 2 * margin)) / w, (screen.h * (1 - 2 * margin)) / h);
  return { z, ox: (screen.w - w * z) / 2 - x0 * z, oy: (screen.h - h * z) / 2 - y0 * z };
}

/** (sx, sy) 화면 점을 붙잡고 factor 배 확대/축소. z 는 [min, max] 안으로 */
export function zoomAt(v, factor, sx, sy, { min = 0.01, max = 1e4 } = {}) {
  const z = Math.min(max, Math.max(min, v.z * factor));
  const k = z / v.z;
  return { z, ox: sx - (sx - v.ox) * k, oy: sy - (sy - v.oy) * k };
}

/** 휠 한 번의 확대 배율: 보통은 크게, Ctrl 은 미세하게. deltaY < 0 이 확대 */
export function wheelFactor(deltaY, fine) {
  if (!deltaY) return 1;
  const notches = Math.max(-5, Math.min(5, -deltaY / 100));
  return (fine ? 1.05 : 1.2) ** notches;
}

// ---------- 정답 효과 ----------
// 쪽마다 목록 [{ t, r, s }]: t 종류, r PDF 좌표 [x0, y0, x1, y1], s 글자(글자 효과만). 목록 순서대로 하나씩 보인다.
//   cover  가리기: 정답 위를 가려 두었다가 걷어 냄
//   mark   형광펜: 정답 위에 형광펜을 왼쪽부터 긋기 (객관식·선택형)
//   circle 동그라미: 정답에 동그라미 그리기
//   text   글자: 빈칸에 정답 글자를 써 넣기 (주관식)
export const ANSWER_TYPES = Object.freeze(['cover', 'mark', 'circle', 'text']);

/** 읽은 값 하나를 바로잡기 (틀리면 null) */
export function normalizeAnswer(a) {
  if (!a || !ANSWER_TYPES.includes(a.t) || !Array.isArray(a.r) || a.r.length !== 4) return null;
  const r = a.r.map(Number);
  if (!r.every(Number.isFinite)) return null;
  const out = { t: a.t, r: normRect(r) };
  if (a.t === 'text') out.s = String(a.s == null ? '' : a.s);
  return out;
}

/**
 * 한 단계에서 차례로 보일 정답 효과 (그 쪽 목록의 번호, 목록 순서).
 * 영역 단계면 가운데가 그 영역 안에 있는 것만, 쪽 전체 단계면 그 쪽 전부.
 */
export function stepAnswers(answers, regions, step) {
  const list = (answers && answers[step.page]) || [];
  const reg = step.region === null ? null : normRect(regions[step.page][step.region]);
  const out = [];
  list.forEach((a, i) => {
    if (reg) {
      const cx = (a.r[0] + a.r[2]) / 2;
      const cy = (a.r[1] + a.r[3]) / 2;
      if (cx < reg[0] || cx > reg[2] || cy < reg[1] || cy > reg[3]) return;
    }
    out.push(i);
  });
  return out;
}
