// 쪽 그리기 순서 관리 (창 하나에 하나): pdf.js 작업 스레드는 한 번에 한 쪽씩 처리하므로
// 지금 보는 쪽을 먼저, 화면 밖으로 나간 쪽은 취소, 풀어 둔 그림은 최근 쪽만 남긴다.
const MAX_RUNNING = 2; // 하나가 화면에 칠하는 동안 다음 쪽을 작업 스레드가 준비
const KEEP_PAGES = 12; // 풀어 둔 그림(쪽 객체)을 남겨 둘 최근 쪽 수

export class RenderQueue {
  constructor(pane) {
    this.pane = pane;
    this.pending = new Map(); // key → { strip, i }
    this.running = new Map(); // key → { strip, i }
    this.recent = []; // 최근 그린 쪽 번호 (오래된 것부터)
  }

  key(strip, i) { return `${strip.kind}:${i}`; }

  /** 우선순위(작을수록 먼저): 본문 현재 쪽 → 보이는 본문 → 보이는 축소판 → 미리 그리기(본문, 축소판) */
  rank(strip, i) {
    const cur = this.pane.current;
    const seen = strip.seen.has(i);
    let level;
    if (strip.kind === 'main') level = i === cur ? 0 : (seen ? 1 : 3);
    else level = seen ? 2 : 4;
    return level * 1e6 + Math.abs(i - cur);
  }

  want(strip, i) {
    const k = this.key(strip, i);
    if (this.running.has(k)) return;
    this.pending.set(k, { strip, i });
    this.pump();
  }

  /** 화면 근처에서 벗어남: 기다리는 중이면 빼고, 그리는 중이면 취소 */
  drop(strip, i) {
    const k = this.key(strip, i);
    this.pending.delete(k);
    if (this.running.has(k)) strip.cancel(i);
  }

  /** 문서가 바뀜: 이 목록의 일을 모두 버린다 */
  clear(strip) {
    for (const [k, job] of [...this.pending]) if (job.strip === strip) this.pending.delete(k);
    for (const job of this.running.values()) if (job.strip === strip) strip.cancel(job.i);
  }

  reset() {
    this.pending.clear();
    this.recent = [];
  }

  pump() {
    while (this.running.size < MAX_RUNNING && this.pending.size) {
      let best = null;
      let bestRank = Infinity;
      for (const [k, job] of this.pending) {
        const r = this.rank(job.strip, job.i);
        if (r < bestRank) { best = k; bestRank = r; }
      }
      const job = this.pending.get(best);
      this.pending.delete(best);
      this.running.set(best, job);
      const pdf = this.pane.pdf;
      let failed = false;
      job.strip.draw(job.i)
        .catch((err) => { failed = true; console.error(err); })
        .finally(() => {
          this.running.delete(best);
          if (pdf === this.pane.pdf) {
            this.touch(job.i);
            // 그리는 사이 배율이 바뀌었으면 그 그림은 버려졌다. 그 동안 온 다시 그리기 요청은
            // (그리는 중이라) 무시됐으므로 여기서 다시 청한다 → 빈 쪽으로 남지 않음.
            // 그리기 자체가 실패한 쪽은 되풀이하지 않는다
            if (!failed && job.strip.near.has(job.i)) job.strip.request(job.i);
          }
          this.pump();
        });
    }
  }

  /** 최근 쪽 기록, 오래된 쪽의 풀어 둔 그림은 놓아 준다 (쪽당 수십 MB 일 수 있음) */
  touch(i) {
    this.recent = this.recent.filter((x) => x !== i);
    this.recent.push(i);
    const pdf = this.pane.pdf;
    while (this.recent.length > KEEP_PAGES && pdf) {
      const old = this.recent.shift();
      const busy = [...this.running.values()].some((j) => j.i === old);
      if (busy) continue;
      pdf.getPage(old + 1).then((p) => p.cleanup()).catch(() => {});
    }
  }
}
