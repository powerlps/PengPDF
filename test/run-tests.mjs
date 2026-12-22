// pdfops 단위 테스트: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, degrees } from 'pdf-lib';
import * as ops from '../src/renderer/pdfops.mjs';
import { placement, filterPages } from '../src/renderer/layout.mjs';
import * as present from '../src/renderer/present.mjs';
import * as sk from '../src/renderer/shortcuts.mjs';
import * as ink from '../src/renderer/ink.mjs';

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
  async '발표 영역: 저장 → 읽기, 설정 함께'() {
    const regions = [[[10, 20, 110, 220], [300, 400, 200, 500]], [], [[0, 0, 50, 50]], [], []];
    const b = await ops.setPresentation(fx('labeled-a.pdf'), { regions, options: { show: 'context', mask: 'white', emptyPages: 'skip' } });
    const got = await ops.getPresentation(b);
    assert.deepEqual(got.regions, [[[10, 20, 110, 220], [200, 400, 300, 500]], [], [[0, 0, 50, 50]], [], []]);
    assert.deepEqual(got.options, { show: 'context', mask: 'white', emptyPages: 'skip' });
    // 영역 없는 PDF 는 빈 목록·기본 설정
    const none = await ops.getPresentation(fx('labeled-b.pdf'));
    assert.deepEqual(none, { regions: [[], [], []], answers: [[], [], []], options: { ...present.PRESENT_DEFAULTS } });
    // 지우면 키도 없어짐
    const cleared = await ops.getPresentation(await ops.setPresentation(b, { regions: [[], [], [], [], []], options: {} }));
    assert.deepEqual(cleared.regions, [[], [], [], [], []]);
  },
  async '발표 영역: 쪽 이동·복사·추출·회전·삭제해도 그 쪽을 따라감'() {
    const regions = [[[1, 1, 2, 2]], [], [[3, 3, 4, 4], [5, 5, 6, 6]], [], []];
    const b = await ops.setPresentation(fx('labeled-a.pdf'), { regions, options: {} });
    const count = async (bytes) => (await ops.getPresentation(bytes)).regions.map((r) => r.length);
    assert.deepEqual(await count(await ops.movePages(b, [2], 0)), [2, 1, 0, 0, 0]);
    assert.deepEqual(await count(await ops.extractPages(b, [2, 0])), [2, 1]);
    assert.deepEqual(await count(await ops.copyPagesInto(b, [2], fx('labeled-b.pdf'), 1)), [0, 2, 0, 0]);
    assert.deepEqual(await count(await ops.rotatePages(b, { 2: 90 })), [1, 0, 2, 0, 0]);
    assert.deepEqual(await count(await ops.deletePages(b, [0])), [0, 2, 0, 0]);
  },
  async '정답 효과: 저장 → 읽기 (한글 글자·순서·종류), 틀린 값은 버림, 쪽을 따라감'() {
    const answers = [
      [{ t: 'text', r: [100, 200, 10, 180], s: '주어 ①' }, { t: 'mark', r: [1, 2, 3, 4] }],
      [],
      [{ t: 'cover', r: [5, 5, 50, 20] }, { t: 'circle', r: [0, 0, 9, 9] }, { t: 'nope', r: [0, 0, 1, 1] }, { t: 'mark', r: [1, 2] }],
      [], [],
    ];
    const b = await ops.setPresentation(fx('labeled-a.pdf'), { regions: [[], [], [], [], []], answers, options: {} });
    const got = await ops.getPresentation(b);
    assert.deepEqual(got.answers, [
      [{ t: 'text', r: [10, 180, 100, 200], s: '주어 ①' }, { t: 'mark', r: [1, 2, 3, 4] }],
      [],
      [{ t: 'cover', r: [5, 5, 50, 20] }, { t: 'circle', r: [0, 0, 9, 9] }],
      [], [],
    ]);
    assert.equal(await ops.answerCountInfo(b), 2);
    // answers 를 빼고 쓰면 그대로, 빈 목록이면 지움
    const kept = await ops.setPresentation(b, { regions: [[[1, 1, 2, 2]], [], [], [], []], options: {} });
    assert.equal((await ops.getPresentation(kept)).answers[2].length, 2);
    const cleared = await ops.setPresentation(b, { regions: [[], [], [], [], []], answers: [[], [], [], [], []], options: {} });
    assert.equal(await ops.answerCountInfo(cleared), 0);
    const count = async (bytes) => (await ops.getPresentation(bytes)).answers.map((r) => r.length);
    assert.deepEqual(await count(await ops.movePages(b, [2], 0)), [2, 2, 0, 0, 0]);
    assert.deepEqual(await count(await ops.deletePages(b, [0])), [0, 2, 0, 0]);
  },
  '정답 효과: 단계마다 보일 것 (영역 안 가운데만, 쪽 전체는 모두)'() {
    const answers = [[{ t: 'mark', r: [10, 10, 20, 20] }, { t: 'text', r: [100, 100, 120, 110], s: 'a' }, { t: 'cover', r: [15, 90, 25, 130] }]];
    const regions = [[[0, 0, 50, 50], [0, 80, 200, 200]]];
    assert.deepEqual(present.stepAnswers(answers, regions, { page: 0, region: 0 }), [0]);
    assert.deepEqual(present.stepAnswers(answers, regions, { page: 0, region: 1 }), [1, 2]);
    assert.deepEqual(present.stepAnswers(answers, [[]], { page: 0, region: null }), [0, 1, 2]);
    assert.deepEqual(present.stepAnswers([], regions, { page: 0, region: 0 }), []);
    assert.equal(present.normalizeAnswer({ t: 'text', r: [0, 0, 1, 1] }).s, '');
    assert.equal(present.normalizeAnswer({ t: 'mark', r: [0, 0, 1, NaN] }), null);
  },
  async '발표 영역 개수 표시(문서 정보): 저장할 때마다 실제와 같음'() {
    const b = await ops.setPresentation(fx('labeled-a.pdf'), { regions: [[[1, 1, 2, 2]], [], [[3, 3, 4, 4], [5, 5, 6, 6]], [], []], options: {} });
    assert.equal(await ops.regionCountInfo(b), 3);
    assert.equal(await ops.regionCountInfo(await ops.deletePages(b, [2])), 1);
    assert.equal(await ops.regionCountInfo(await ops.deletePages(b, [0, 2])), 0);
    assert.equal(await ops.regionCountInfo(await ops.copyPagesInto(b, [2], fx('labeled-b.pdf'), 0)), 2);
    assert.equal(await ops.regionCountInfo(fx('labeled-b.pdf')), 0);
  },
  async '세대 번호 1 인 문서 뿌리: 저장 뒤에도 pdf.js 가 발표 영역 개수를 읽음'() {
    // 고쳐 쓴(증분 저장) PDF 처럼 문서 뿌리가 '1 1 R' 인 문서를 손으로 만든다
    const objs = ['1 1 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n'];
    let s = '%PDF-1.5\n';
    const at = objs.map((o) => { const n = s.length; s += o; return n; });
    const xref = s.length;
    s += `xref\n0 4\n0000000000 65535 f \n${String(at[0]).padStart(10, '0')} 00001 n \n`
      + at.slice(1).map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')
      + `trailer\n<< /Size 4 /Root 1 1 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const b = await ops.setPresentation(new TextEncoder().encode(s), { regions: [[[10, 10, 100, 100]]], options: {} });
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: b.slice(), verbosity: 0 }).promise;
    const custom = (await doc.getMetadata()).info.Custom;
    assert.equal(custom && custom.get(ops.REGION_COUNT_INFO), 1);
    assert.deepEqual((await ops.getPresentation(b)).regions, [[[10, 10, 100, 100]]]);
  },
  async '발표 순서: 영역마다 한 단계, 영역 없는 쪽은 전체(또는 건너뛰기)'() {
    const regions = [[[0, 0, 1, 1], [1, 1, 2, 2]], [], [[0, 0, 1, 1]]];
    assert.deepEqual(present.buildSteps(regions, 3, { emptyPages: 'show' }),
      [{ page: 0, region: 0 }, { page: 0, region: 1 }, { page: 1, region: null }, { page: 2, region: 0 }]);
    const skip = present.buildSteps(regions, 3, { emptyPages: 'skip' });
    assert.deepEqual(skip, [{ page: 0, region: 0 }, { page: 0, region: 1 }, { page: 2, region: 0 }]);
    assert.equal(present.startStep(skip, 1), 2); // 1쪽(영역 없음, 건너뜀)에서 시작 → 그다음 쪽
    assert.equal(present.startStep(skip, 9), 2);
  },
  async '발표 화면 맞춤·확대: 가운데 맞춤, 붙잡은 점은 그대로, Ctrl 은 미세'() {
    const v = present.fitView([100, 100, 300, 200], { w: 1000, h: 1000 }, 0);
    assert.deepEqual([v.z, v.ox + 100 * v.z, v.oy + 100 * v.z], [5, 0, 250]); // 폭에 맞춤, 세로 가운데
    const z = present.zoomAt(v, 2, 400, 300);
    assert.deepEqual([z.z, (400 - z.ox) / z.z, (300 - z.oy) / z.z], [10, (400 - v.ox) / v.z, (300 - v.oy) / v.z]);
    assert.equal(present.wheelFactor(-100, false), 1.2);
    assert.equal(present.wheelFactor(-100, true), 1.05);
    assert.ok(Math.abs(present.wheelFactor(100, false) - 1 / 1.2) < 1e-12);
    assert.equal(present.wheelFactor(0, false), 1);
  },
  async '단축키 이름: 글자는 코드로(한글 입력 중에도 같음), 기호는 Shift 빼고'() {
    const ev = (key, code, m = {}) => ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });
    assert.equal(sk.comboFromEvent(ev('s', 'KeyS', { ctrlKey: true })), 'Ctrl+S');
    assert.equal(sk.comboFromEvent(ev('ㄴ', 'KeyS', { ctrlKey: true, shiftKey: true })), 'Ctrl+Shift+S');
    assert.equal(sk.comboFromEvent(ev('Process', 'KeyL')), '');
    assert.equal(sk.comboFromEvent(ev('Control', 'ControlLeft', { ctrlKey: true })), '');
    assert.equal(sk.comboFromEvent(ev('+', 'Equal', { shiftKey: true })), '+');
    assert.equal(sk.comboFromEvent(ev('+', 'Equal', { shiftKey: true, ctrlKey: true })), 'Ctrl++');
    assert.equal(sk.comboFromEvent(ev(' ', 'Space')), 'Space');
    assert.equal(sk.comboFromEvent(ev('PageDown', 'PageDown')), 'PageDown');
    assert.equal(sk.comboFromEvent(ev('ArrowRight', '')), 'ArrowRight'); // 코드 없는 가짜 키(자체 점검)
    assert.equal(sk.comboFromEvent(ev('r', '')), 'R');
    assert.equal(sk.prettyCombo('Ctrl+ArrowRight'), 'Ctrl+→');
    assert.equal(sk.prettyCombo('Ctrl++'), 'Ctrl++');
    assert.equal(sk.prettyCombo('+'), '+');
    assert.equal(sk.prettyCombo('Escape'), 'Esc');
  },
  async '단축키 설정: 바꾼 것만 저장, 옮기기·지우기, 틀린 값 버림'() {
    const d = sk.defaultBindings();
    assert.deepEqual(sk.diffBindings(d), {});
    // 같은 화면에서 쓰던 키는 옮겨 온다
    const r = sk.assignKey(d, 'regions', 'Ctrl+L');
    assert.equal(r.movedFrom, 'present');
    assert.deepEqual([r.bindings.present, r.bindings.regions], [['F5'], ['Ctrl+L']]);
    assert.deepEqual(d.present, ['F5', 'Ctrl+L']); // 원래 것은 그대로
    // 발표 화면과 평소 화면은 따로
    const r2 = sk.assignKey(d, 'pNext', 'Delete');
    assert.equal(r2.movedFrom, null);
    assert.ok(r2.bindings.delete.includes('Delete'));
    const saved = JSON.stringify(sk.diffBindings(r.bindings));
    assert.deepEqual(JSON.parse(saved), { present: ['F5'], regions: ['Ctrl+L'] });
    const back = sk.loadBindings(saved);
    assert.deepEqual([back.present, back.regions, back.open], [['F5'], ['Ctrl+L'], ['Ctrl+O']]);
    assert.equal(sk.buildKeymap(back).main.get('Ctrl+L'), 'regions');
    assert.equal(sk.buildKeymap(back).present.get('Escape'), 'pEnd');
    assert.deepEqual(sk.removeKey(back, 'present', 'F5').present, []);
    // 틀린 값·모르는 기능·쓸 수 없는 키·겹친 키
    const bad = sk.loadBindings({ nope: ['F2'], open: 'x', save: ['Tab', 'F2', 5], print: ['F2'] });
    assert.deepEqual([bad.open, bad.save, bad.print], [['Ctrl+O'], ['F2'], []]);
    assert.deepEqual(sk.loadBindings('{깨진 JSON'), d);
    assert.equal(sk.assignKey(d, 'open', 'Tab').bindings.open.length, 1);
    assert.equal(sk.keysLabel(d, 'nextPage'), 'PgDn · →');
    assert.ok(sk.isDefault(d, 'open') && !sk.isDefault(r.bindings, 'present'));
  },
  async '단축키 기본값: 같은 화면 안에서 겹치는 키 없음'() {
    for (const scope of ['main', 'present', 'ink']) {
      const all = sk.ACTIONS.filter((a) => a.scope === scope).flatMap((a) => a.keys);
      assert.equal(new Set(all).size, all.length, scope);
    }
  },
  async '판서: 넣기·지우기·되돌리기·다시 하기, 지웠다 되살려도 겹침 순서 그대로'() {
    const p = ink.newPageInk();
    const a = ink.makeItem({ type: 'stroke', tool: 'pen', color: '#f00', w: 2, pts: [0, 0, 10, 0] });
    const b = ink.makeItem({ type: 'line', tool: 'pen', color: '#f00', w: 2, a: [0, 20], b: [10, 20] });
    const c = ink.makeItem({ type: 'text', color: '#000', size: 10, x: 50, y: 50, text: 'Hi', wd: 12, ht: 12.5 });
    for (const it of [a, b, c]) ink.commit(p, { add: [it] });
    assert.equal(ink.commit(p, { remove: [] }), false); // 빈 바꾸기는 기록 안 함
    ink.commit(p, { remove: [a, c] });
    assert.deepEqual(p.items, [b]);
    ink.undo(p);
    assert.deepEqual(p.items.map((x) => x.id), [a.id, b.id, c.id]);
    ink.commit(p, { remove: [...p.items] }); // 모두 지우기
    assert.equal(p.items.length, 0);
    ink.undo(p);
    assert.equal(p.items.length, 3);
    ink.redo(p);
    assert.equal(p.items.length, 0);
    ink.undo(p); ink.undo(p); // 모두 지우기 → c 넣기 순서로 되돌림
    assert.deepEqual(p.items, [a, b]);
    ink.commit(p, { add: [c] });
    assert.equal(ink.redo(p), false); // 새로 그리면 다시 하기 기록은 없어짐
  },
  async '판서 저장 글: 좌표 바꿔 적고 읽기, 틀린 것은 버림, 글자 고치기·찾기'() {
    const toPdf = (x, y) => [x, 800 - y]; // 쪽 좌표 → PDF (세로 뒤집기)
    const toView = (x, y) => [x, 800 - y];
    const items = [
      ink.makeItem({ type: 'stroke', tool: 'marker', color: '#fff200', w: 10, pts: [1.234, 2, 3, 4] }),
      ink.makeItem({ type: 'rect', tool: 'pen', color: '#ff5a5a', w: 2, a: [10, 20], b: [30, 40] }),
      ink.makeItem({ type: 'text', color: '#111111', size: 12, x: 50, y: 60, text: '한글\nok', wd: 20, ht: 30 }),
    ];
    const str = ink.serializeInk(items, toPdf);
    assert.equal(ink.serializeInk([], toPdf), null);
    const back = ink.parseInk(str, toView).items;
    assert.deepEqual(back.map((it) => it.type), ['stroke', 'rect', 'text']);
    assert.deepEqual(back[0].pts, [1.23, 2, 3, 4]);
    assert.equal(back[0].tool, 'marker');
    assert.deepEqual([back[1].a, back[1].b], [[10, 20], [30, 40]]);
    assert.deepEqual([back[2].x, back[2].y, back[2].text], [50, 60, '한글\nok']);
    const styled = ink.parseInk(ink.serializeInk([{ ...items[2], font: 3, lh: 2 }], toPdf), toView).items[0];
    assert.deepEqual([styled.font, styled.lh], [3, 2]); // 글꼴·줄 간격도 저장
    assert.equal(ink.parseInk(ink.serializeInk([{ ...items[2], font: 99 }], toPdf), toView).items.length, 0); // 없는 글꼴은 버림
    assert.equal(ink.textBox('a\nb', 10, () => 5, 0, 2).ht, 40); // 줄 간격 2배 → 높이 2줄 × 10 × 2
    assert.ok(back[0].id !== items[0].id); // 새 번호
    const bad = JSON.stringify({ v: 1, items: [{ type: 'stroke', color: 'red', w: 1, pts: [0, 0] }, { type: 'zz', color: '#000000' }, { type: 'line', color: '#000000', w: 1, a: [0, 0], b: [1] }] });
    assert.equal(ink.parseInk(bad, toView).items.length, 0);
    assert.equal(ink.parseInk('{깨짐', toView).items.length, 0);
    const t = items[2];
    const m = (font, s) => s.length * 6;
    const big = ink.withText(t, { size: 20, text: 'abc' }, m);
    assert.deepEqual([big.id, big.size, big.wd, big.ht], [t.id, 20, 18, 25]);
    assert.equal(ink.textAt(items, 55, 65, 0), t);
    assert.equal(ink.textAt(items, 15, 25, 0), null); // 글자가 아닌 것은 안 고름
  },
  async '판서 PDF 저장: 쪽마다 넣기·지우기, 쪽 수 표시, 쪽을 옮기면 따라감'() {
    const b = await ops.setInk(fx('labeled-a.pdf'), ['{"v":1,"items":[]}', undefined, '{"한":1}']);
    assert.deepEqual(await ops.getInk(b), ['{"v":1,"items":[]}', null, '{"한":1}', null, null]);
    assert.equal(await ops.inkCountInfo(b), 2);
    assert.deepEqual((await ops.getInk(await ops.movePages(b, [2], 0))).slice(0, 2), ['{"한":1}', '{"v":1,"items":[]}']);
    const c = await ops.setInk(b, [null]);
    assert.deepEqual(await ops.getInk(c), [null, null, '{"한":1}', null, null]);
    assert.equal(await ops.inkCountInfo(await ops.setInk(c, [undefined, undefined, null])), 0);
    assert.equal(await ops.inkCountInfo(await ops.deletePages(b, [0])), 1);
  },
  async '판서: 지우개 닿음 판정·Shift 직선 맞춤·좌표 변환'() {
    const s = { type: 'stroke', w: 2, pts: [0, 0, 100, 0] };
    assert.ok(ink.hitItem(s, 50, 5, 4)); // 반지름 4 + 굵기 반 1 = 5
    assert.ok(!ink.hitItem(s, 50, 6, 4));
    assert.ok(ink.hitItem({ type: 'stroke', w: 2, pts: [10, 10] }, 12, 10, 1)); // 점 하나
    const r = { type: 'rect', w: 1, a: [0, 0], b: [100, 50] };
    assert.ok(ink.hitItem(r, 100, 25, 1) && !ink.hitItem(r, 50, 25, 1)); // 사각형은 테두리만
    const e = { type: 'ellipse', w: 1, a: [0, 0], b: [100, 100] };
    assert.ok(ink.hitItem(e, 50, 0, 1) && !ink.hitItem(e, 50, 50, 1));
    assert.ok(ink.hitItem({ type: 'text', x: 10, y: 10, wd: 30, ht: 12 }, 25, 15, 0));
    const near = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
    assert.ok(near(ink.snapLine([0, 0], [100, 3]), [Math.hypot(100, 3), 0])); // 거의 수평 → 수평
    const d = ink.snapLine([0, 0], [100, 98]);
    assert.ok(Math.abs(d[0] - d[1]) < 1e-9); // 거의 45° → 45°
    assert.deepEqual(ink.snapLine([0, 0], [100, 60]), [100, 60]); // 그 밖은 그대로
    const view = { z: 2, ox: 10, oy: 20 };
    assert.deepEqual(ink.toWorld(view, ...ink.toScreen(view, 7, 9)), [7, 9]);
    assert.deepEqual(ink.textBox('ab\nc', 10, (font, t) => t.length * 5), { wd: 10, ht: 25 });
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
