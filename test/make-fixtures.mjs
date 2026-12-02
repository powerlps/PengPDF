// 테스트용 PDF 생성: node test/make-fixtures.mjs
// - rotated-scan.pdf : 내용이 0/90/180/270도(반시계) 돌아간 4쪽. /Rotate 는 모두 0 → "비뚤게 스캔된" 상태 흉내
// - labeled-a.pdf, labeled-b.pdf : 쪽마다 폭이 달라 테스트에서 어느 쪽인지 식별 가능
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

const PARA = `The quick brown fox jumps over the lazy dog. Scanned documents are often rotated
when they are fed into a scanner in the wrong direction. This page contains enough ordinary
English text so that orientation detection can find many lines and characters to analyse.
Meeting notes, invoices, contracts and school handouts all look similar to this sample.
Please keep reading: the text continues for several more lines to fill the page area.`.split('\n');

async function rotatedScan() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const W = 595, H = 842; // A4
  for (const ccw of [0, 90, 180, 270]) {
    const page = doc.addPage([W, H]);
    // 회전 전 좌표계(가로 w, 세로 h)에서 글을 쓴 뒤 페이지 중심 기준으로 돌린다.
    const sideways = ccw % 180 !== 0;
    const w = sideways ? H : W, h = sideways ? W : H;
    const lines = [`Page rotated ${ccw} degrees counter-clockwise`, ''];
    while (lines.length < (h - 100) / 16) lines.push(...PARA);
    const rad = (ccw * Math.PI) / 180;
    const cx = W / 2, cy = H / 2;
    lines.slice(0, Math.floor((h - 100) / 16)).forEach((text, i) => {
      // 회전 전 좌표 (x0, y0) — 중심 원점
      const x0 = -w / 2 + 50, y0 = h / 2 - 60 - i * 16;
      const x = cx + x0 * Math.cos(rad) - y0 * Math.sin(rad);
      const y = cy + x0 * Math.sin(rad) + y0 * Math.cos(rad);
      page.drawText(text, { x, y, size: i === 0 ? 14 : 11, font, rotate: degrees(ccw), color: rgb(0, 0, 0) });
    });
  }
  return doc.save();
}

async function labeled(prefix, count) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) {
    const page = doc.addPage([400 + i * 10 + (prefix === 'B' ? 5 : 0), 560]);
    page.drawText(`${prefix}${i + 1}`, { x: 120, y: 260, size: 96, font });
  }
  return doc.save();
}

writeFileSync(join(dir, 'rotated-scan.pdf'), await rotatedScan());
writeFileSync(join(dir, 'labeled-a.pdf'), await labeled('A', 5));
writeFileSync(join(dir, 'labeled-b.pdf'), await labeled('B', 3));
console.log('fixtures written to', dir);
