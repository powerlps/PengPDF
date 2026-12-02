// 인쇄 배치 계산 (미리 보기와 실제 인쇄가 함께 쓴다). 단위 mm
export const MM_PER_PT = 25.4 / 72;

/**
 * 쪽 하나를 용지 한 장에 놓는 방법
 * page: [폭, 높이] mm (쪽 회전 반영), paper: { w, h } mm (세로 기준)
 * sizing: 'fit' 맞추기 | 'actual' 실제 크기 | 'shrink' 큰 페이지 축소 | 'custom' 사용자 정의 비율(custom %)
 * orientation: 'auto' 가로/세로 자동 | 'portrait' 세로 | 'landscape' 가로
 * 돌려주는 값: 이 쪽에 쓰는 용지 방향(paperW×paperH), 배율, 용지 위 쪽 크기(w×h),
 *   rotate = 가로 용지로 쓰는 경우(실제 인쇄는 세로 용지에 그림을 반시계 90° 돌려 넣는다)
 */
export function placement([pw, ph], paper, { sizing = 'fit', custom = 100, orientation = 'auto' } = {}) {
  const long = Math.max(paper.w, paper.h);
  const short = Math.min(paper.w, paper.h);
  const landscape = orientation === 'landscape' || (orientation === 'auto' && pw > ph);
  const paperW = landscape ? long : short;
  const paperH = landscape ? short : long;
  const fit = Math.min(paperW / pw, paperH / ph);
  const scale = sizing === 'fit' ? fit
    : sizing === 'actual' ? 1
      : sizing === 'shrink' ? Math.min(1, fit)
        : Math.max(1, Math.min(1000, Number(custom) || 100)) / 100;
  return { rotate: landscape, scale, paperW, paperH, w: pw * scale, h: ph * scale };
}

/** 인쇄할 쪽 목록에 홀수/짝수, 역순 적용 (쪽 번호 기준) */
export function filterPages(pages, { subset = 'all', reverse = false } = {}) {
  let out = pages;
  if (subset === 'odd') out = out.filter((i) => (i + 1) % 2 === 1);
  else if (subset === 'even') out = out.filter((i) => (i + 1) % 2 === 0);
  return reverse ? [...out].reverse() : out;
}
