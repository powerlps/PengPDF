// pdfops 단위 테스트: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import * as ops from '../src/renderer/pdfops.mjs';
import { placement, filterPages } from '../src/renderer/layout.mjs';

const fx = (n) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
// labeled-a: 폭 400,410,...  labeled-b: 폭 405,415,...  → 폭으로 쪽 이름을 되찾는다
const names = async (bytes) => (await PDFDocument.load(bytes)).getPages().map((p) => {
  const w = Math.round(p.getSize().width);
  return (w % 10 === 5 ? 'B' : 'A') + (Math.floor((w - 400) / 10) + 1);
});

const tests = {
  async 'createEmpty → 0쪽'() {
    assert.equal(await ops.pageCount(await ops.createEmpty()), 0);
  },
  async 'rotatePages: 누적 회전·정규화'() {
    let b = await ops.rotatePages(fx('labeled-a.pdf'), { 0: 90, 2: -90 });
    b = await ops.rotatePages(b, { 0: 270, 1: 180 });
    assert.deepEqual(await ops.getRotations(b), [0, 180, 270, 0, 0]);
  },
  async 'deletePages'() {
    const b = await ops.deletePages(fx('labeled-a.pdf'), [3, 0, 3]);
    assert.deepEqual(await names(b), ['A2', 'A3', 'A5']);
  },
  async 'deletePages: 전부 지우면 0쪽'() {
    assert.equal(await ops.pageCount(await ops.deletePages(fx('labeled-b.pdf'), [0, 1, 2])), 0);
  },
  async 'extractPages: 지정 순서 유지'() {
    assert.deepEqual(await names(await ops.extractPages(fx('labeled-a.pdf'), [4, 1])), ['A5', 'A2']);
  },
  async 'copyPagesInto: 중간 삽입'() {
    const b = await ops.copyPagesInto(fx('labeled-a.pdf'), [1, 3], fx('labeled-b.pdf'), 1);
    assert.deepEqual(await names(b), ['B1', 'A2', 'A4', 'B2', 'B3']);
  },
  async 'copyPagesInto: 빈 PDF 로, 회전 유지'() {
    const src = await ops.rotatePages(fx('labeled-a.pdf'), { 2: 90 });
    const b = await ops.copyPagesInto(src, [2, 0], await ops.createEmpty(), 0);
    assert.deepEqual(await names(b), ['A3', 'A1']);
    assert.deepEqual(await ops.getRotations(b), [90, 0]);
  },
  async 'copyPagesInto: 범위 밖 위치는 끝에 붙임'() {
    const b = await ops.copyPagesInto(fx('labeled-a.pdf'), [0], fx('labeled-b.pdf'), 99);
    assert.deepEqual(await names(b), ['B1', 'B2', 'B3', 'A1']);
  },
  async 'movePages: 앞으로/뒤로/제자리'() {
    const a = fx('labeled-a.pdf');
    assert.deepEqual(await names(await ops.movePages(a, [3], 0)), ['A4', 'A1', 'A2', 'A3', 'A5']);
    assert.deepEqual(await names(await ops.movePages(a, [0, 1], 4)), ['A3', 'A4', 'A1', 'A2', 'A5']);
    assert.deepEqual(await names(await ops.movePages(a, [0, 1], 5)), ['A3', 'A4', 'A5', 'A1', 'A2']);
    assert.equal(await ops.movePages(a, [2], 2), a);
  },
  // 아래 수치는 실제 한글 시험지 스캔(2단, 손글씨 많음)에서 측정한 OSD 결과. 정답 보정은 모두 270
  async 'decideRotation: 한 번에 확실하면 바로 확정'() {
    assert.equal(ops.decideRotation([{ turned: 0, orientation: 270, confidence: 10.7 }]), 270);
  },
  async 'decideRotation: 애매하면 더 시도(null)'() {
    assert.equal(ops.decideRotation([{ turned: 0, orientation: 270, confidence: 3.04 }]), null);
    assert.equal(ops.decideRotation([{ turned: 0, orientation: null, confidence: null }]), null);
  },
  async 'decideRotation: 첫 판정이 틀려도 투표로 바로잡음(1600px 1쪽)'() {
    const tries = [
      { turned: 0, orientation: 180, confidence: 0.30 },
      { turned: 90, orientation: 180, confidence: 7.82 },
    ];
    assert.equal(ops.decideRotation(tries), null); // 한 표뿐이면 아직 확정하지 않음
    tries.push({ turned: 180, orientation: 0, confidence: 1.68 });
    tries.push({ turned: 270, orientation: 0, confidence: 7.94 });
    assert.equal(ops.decideRotation(tries), 270);
  },
  async 'decideRotation: 두 표가 일치하면 일찍 확정'() {
    assert.equal(ops.decideRotation([
      { turned: 0, orientation: 270, confidence: 3.04 },
      { turned: 90, orientation: 180, confidence: 9.11 },
    ]), 270);
  },
  async 'decideRotation: 의견이 갈리면 판단 불가'() {
    assert.equal(ops.decideRotation([
      { turned: 0, orientation: 0, confidence: 4 },
      { turned: 90, orientation: 0, confidence: 4 },
      { turned: 180, orientation: 0, confidence: 4 },
      { turned: 270, orientation: 0, confidence: 4 },
    ]), null);
  },
  async 'parsePageRanges: 단일·범위·열린 범위'() {
    assert.deepEqual(ops.parsePageRanges('1-3, 5', 10), [0, 1, 2, 4]);
    assert.deepEqual(ops.parsePageRanges('8-', 10), [7, 8, 9]);
    assert.deepEqual(ops.parsePageRanges('-2', 10), [0, 1]);
    assert.deepEqual(ops.parsePageRanges(' 4 ~ 4 ,2', 10), [3, 1]);
    assert.deepEqual(ops.parsePageRanges('3 5', 10), [2, 4]);
  },
  async 'parsePageRanges: 잘못된 입력은 오류'() {
    for (const bad of ['', '0', '11', '5-3', 'a', '1-2-3', '-']) {
      assert.throws(() => ops.parsePageRanges(bad, 10), Error, bad);
    }
  },
  async 'placement: 가로/세로 자동 → 가로 쪽은 가로 용지, 맞추기'() {
    const A4 = { w: 210, h: 297 };
    const land = placement([297, 210], A4, { sizing: 'fit', orientation: 'auto' });
    assert.deepEqual([land.rotate, land.paperW, land.paperH, land.scale], [true, 297, 210, 1]);
    const port = placement([105, 148.5], A4, { sizing: 'fit', orientation: 'auto' });
    assert.deepEqual([port.rotate, port.scale], [false, 2]);
  },
  async 'placement: 세로 방향 고정이면 가로 쪽은 줄여서 세로 용지에'() {
    const r = placement([297, 210], { w: 210, h: 297 }, { sizing: 'fit', orientation: 'portrait' });
    assert.equal(r.rotate, false);
    assert.ok(Math.abs(r.scale - 210 / 297) < 1e-9);
  },
  async 'placement: 큰 페이지 축소 / 실제 크기 / 사용자 비율'() {
    const A4 = { w: 210, h: 297 };
    assert.ok(Math.abs(placement([257, 364], A4, { sizing: 'shrink' }).scale - Math.min(210 / 257, 297 / 364)) < 1e-9); // B4 → A4 축소
    assert.equal(placement([100, 100], A4, { sizing: 'shrink' }).scale, 1); // 작은 쪽은 그대로
    assert.equal(placement([257, 364], A4, { sizing: 'actual' }).scale, 1);
    assert.equal(placement([210, 297], A4, { sizing: 'custom', custom: 79 }).scale, 0.79);
  },
  async 'filterPages: 홀수/짝수/역순 (쪽 번호 기준)'() {
    const all = [0, 1, 2, 3, 4];
    assert.deepEqual(filterPages(all, { subset: 'odd' }), [0, 2, 4]);
    assert.deepEqual(filterPages(all, { subset: 'even', reverse: true }), [3, 1]);
    assert.deepEqual(filterPages([4, 1], {}), [4, 1]);
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
