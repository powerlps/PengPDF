// pdfops 단위 테스트: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, degrees } from 'pdf-lib';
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
  async '자르기: 화면 방향 ↔ PDF 좌표 여백 변환 (회전 4방향, 왕복)'() {
    const m = { top: 1, right: 2, bottom: 3, left: 4 };
    assert.deepEqual(ops.userToVisual(m, 0), m);
    assert.deepEqual(ops.userToVisual(m, 90), { top: 4, right: 1, bottom: 2, left: 3 }); // 원래 왼쪽이 위로
    assert.deepEqual(ops.userToVisual(m, 180), { top: 3, right: 4, bottom: 1, left: 2 });
    assert.deepEqual(ops.userToVisual(m, 270), { top: 2, right: 3, bottom: 4, left: 1 });
    for (const r of [0, 90, 180, 270]) assert.deepEqual(ops.visualToUser(ops.userToVisual(m, r), r), m);
  },
  async '자르기: 화면 기준 여백으로 CropBox 설정 → 크기·여백 확인, 0 이면 원래대로'() {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]);
    doc.addPage([400, 600]).setRotation(degrees(90));
    const bytes = await doc.save();
    const m = { top: 10, right: 20, bottom: 30, left: 40 };
    const cut = await ops.cropPages(bytes, [0, 1], m);
    const boxes = await ops.getPageBoxes(cut);
    assert.deepEqual(boxes[0].crop, m);
    assert.deepEqual(boxes[1].crop, m); // 돌아간 쪽도 화면에서 본 여백이 같다
    assert.deepEqual(boxes[1].media, { w: 600, h: 400 });
    const d = await PDFDocument.load(cut);
    const c0 = d.getPage(0).getCropBox();
    assert.deepEqual([c0.x, c0.y, c0.width, c0.height], [40, 30, 340, 560]);
    const c1 = d.getPage(1).getCropBox(); // 90°: 화면 위=원래 왼쪽, 화면 오른쪽=원래 위 …
    assert.deepEqual([c1.x, c1.y, c1.width, c1.height], [10, 40, 400 - 10 - 30, 600 - 20 - 40]);
    const back = await ops.getPageBoxes(await ops.cropPages(cut, [0], { top: 0, right: 0, bottom: 0, left: 0 }));
    assert.deepEqual(back[0].crop, { top: 0, right: 0, bottom: 0, left: 0 });
    await assert.rejects(ops.cropPages(bytes, [0], { top: 300, right: 0, bottom: 300, left: 0 }), /남는 부분이 없습니다/);
  },
  async '자르기: 미리 보기용 쪽은 자르기 상자 없이'() {
    const doc = await PDFDocument.create();
    doc.addPage([400, 600]).setCropBox(50, 50, 100, 100);
    const one = await PDFDocument.load(await ops.uncroppedPage(await doc.save(), 0));
    const c = one.getPage(0).getCropBox();
    assert.deepEqual([one.getPageCount(), c.x, c.y, c.width, c.height], [1, 0, 0, 400, 600]);
  },
  async '흰 여백 찾기: 내용 범위, 잡티 한 점은 무시, 빈 그림은 null'() {
    const W = 100, H = 50;
    const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(255) };
    const dot = (x, y) => { const k = (y * W + x) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 0; };
    assert.equal(ops.inkBounds(img), null);
    for (let y = 10; y < 40; y++) for (let x = 20; x < 70; x++) dot(x, y);
    dot(95, 2); // 잡티
    assert.deepEqual(ops.inkBounds(img, { minShare: 0.03 }), { x0: 0.2, y0: 0.2, x1: 0.7, y1: 0.8 });
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
