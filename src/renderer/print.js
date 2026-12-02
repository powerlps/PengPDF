// 숨은 인쇄 창: 받은 PDF 의 쪽들을 용지 한 장에 한 쪽씩 그림으로 배치한다
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';
import { placement, MM_PER_PT } from './layout.mjs';

const lib = (p) => new URL(`../../node_modules/pdfjs-dist/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = lib('build/pdf.worker.mjs');

const DPI = 200; // 인쇄용 그림 해상도

/** 캔버스를 반시계 방향 90도로 돌린 새 캔버스 (가로 쪽을 세로 용지에: 쪽의 위가 용지 왼쪽) */
function rotateCcw(src) {
  const c = document.createElement('canvas');
  c.width = src.height;
  c.height = src.width;
  const g = c.getContext('2d');
  g.translate(0, c.height);
  g.rotate(-Math.PI / 2);
  g.drawImage(src, 0, 0);
  return c;
}

async function build(job) {
  // 실제 용지는 늘 세로로 넣고, 가로 용지로 쓰는 쪽은 그림을 돌려 넣는다
  const paper = { w: Math.min(job.paper.w, job.paper.h), h: Math.max(job.paper.w, job.paper.h) };
  document.getElementById('page-style').textContent = `@page { size: ${paper.w}mm ${paper.h}mm; margin: 0; }
    .sheet { width: ${paper.w}mm; height: ${paper.h}mm; }`;
  const pdf = await pdfjs.getDocument({
    data: job.bytes,
    cMapUrl: lib('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: lib('standard_fonts/'),
    wasmUrl: lib('wasm/'),
    iccUrl: lib('iccs/'),
  }).promise;
  const layout = [];
  for (const [k, i] of job.pages.entries()) {
    const page = await pdf.getPage(i + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const place = placement([vp1.width * MM_PER_PT, vp1.height * MM_PER_PT], paper, job);
    // 용지 위 실제 크기 기준 DPI 로 그린다 (아주 크게 키우면 그림 한 변을 7000px 로 제한)
    const longPx = (Math.max(vp1.width, vp1.height) * place.scale * DPI) / 72;
    const dpi = longPx > 7000 ? (DPI * 7000) / longPx : DPI;
    const viewport = page.getViewport({ scale: (place.scale * dpi) / 72 });
    let canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: g, viewport, intent: 'print' }).promise;
    if (place.rotate) canvas = rotateCcw(canvas);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    img.style.width = `${place.rotate ? place.h : place.w}mm`;
    img.style.height = `${place.rotate ? place.w : place.h}mm`;
    sheet.append(img);
    document.body.append(sheet);
    await img.decode();
    layout.push({ page: i + 1, ...place });
    window.printApi.progress(k + 1, job.pages.length);
  }
  await pdf.loadingTask.destroy();
  return layout;
}

window.printApi.getJob().then(async (job) => {
  try {
    const layout = await build(job);
    window.printApi.ready({ ok: true, layout });
  } catch (err) {
    window.printApi.ready({ ok: false, error: String(err && err.message || err) });
  }
});
