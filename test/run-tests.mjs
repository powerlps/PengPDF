// pdfops 단위 테스트: npm test
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import * as ops from '../src/renderer/pdfops.mjs';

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
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
