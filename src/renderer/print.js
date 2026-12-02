// 숨은 인쇄 창: 받은 PDF 의 쪽들을 용지 한 장에 한 쪽씩 그림으로 배치한다
import * as pdfjs from '../../node_modules/pdfjs-dist/build/pdf.mjs';

const lib = (p) => new URL(`../../node_modules/pdfjs-dist/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = lib('build/pdf.worker.mjs');

const MM_PER_PT = 25.4 / 72;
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

/**
 * 쪽 하나를 용지에 놓는 방법 계산 (단위 mm)
 * page: [폭, 높이] mm (쪽 회전 반영), paper: { w, h } mm
 */
export function placement([pw, ph], paper, { fit, autoRotate }) {
  const rotate = autoRotate && pw !== ph && (pw > ph) !== (paper.w > paper.h);
  const w = rotate ? ph : pw;
  const h = rotate ? pw : ph;
  const s = fit ? Math.min(paper.w / w, paper.h / h) : 1;
  return { rotate, scale: s, w: w * s, h: h * s };
}

async function build(job) {
  const { paper, fit, autoRotate } = job;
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
    const place = placement([vp1.width * MM_PER_PT, vp1.height * MM_PER_PT], paper, { fit, autoRotate });
    // 용지 위 실제 크기 기준 DPI 로 그린다
    const viewport = page.getViewport({ scale: (place.scale * DPI) / 72 });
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
    img.style.width = `${place.w}mm`;
    img.style.height = `${place.h}mm`;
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
