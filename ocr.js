let engine,
  stopped = false,
  scanCount = 0;
async function startOCR() {
  if (typeof ocrAssets === 'undefined')
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.onload = resolve;
      script.onerror = () => reject(Error('缺少本地 OCR 资源，请检查 vendor 目录。'));
      script.src = 'vendor/ocr-data.js';
      document.head.append(script);
    });
  const localModels = `const models=${JSON.stringify({ eng: ocrAssets.eng, chi_sim: ocrAssets.chi_sim })};
self.fetch=async url=>{
const code=String(url).split('/').pop().split('.')[0];
if(!Object.hasOwn(models,code))throw Error('Missing local OCR model');
return new Response(Uint8Array.from(atob(models[code]),ch=>ch.charCodeAt(0)));
};`;
  const workerPath = URL.createObjectURL(
    new Blob([localModels, ocrAssets.worker], { type: 'text/javascript' }),
  );
  try {
    engine = await Tesseract.createWorker('eng+chi_sim', 1, {
      langPath: 'https://offline.invalid/models',
      workerPath,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: console.warn,
    });
    await engine.setParameters({
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
      user_defined_dpi: '250',
    });
  } finally {
    URL.revokeObjectURL(workerPath);
  }
}
async function recognizePage(page) {
  if (!engine) await startOCR();
  const base = page.getViewport({ scale: 1 });
  const v = page.getViewport({ scale: Math.min(4, 3200 / Math.max(base.width, base.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(v.width);
  canvas.height = Math.ceil(v.height);
  try {
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: v }).promise;
    const { data } = await engine.recognize(canvas, {}, { tsv: true, text: false });
    scanCount++;
    const words = [];
    for (const row of data.tsv.split('\n')) {
      const [level, , , , , , left, top, w, h, conf, str] = row.split('\t');
      if (level !== '5' || !str?.trim() || +conf < 0) continue;
      words.push({ x: +left, y: +top + +h / 2, w: +w, h: +h, t: str.trim() });
    }
    // OCR baselines vary within a row. Group on visual centres before reconstructing columns.
    const lines = [];
    for (const word of words.sort((a, b) => a.y - b.y)) {
      let line = lines.at(-1);
      if (!line || word.y - line.y > Math.max(4, Math.min(word.h, line.h) * 0.65))
        lines.push((line = { y: word.y, h: word.h, words: [] }));
      line.words.push(word);
    }
    const items = [];
    for (const line of lines) {
      let cell;
      const cells = [];
      for (const word of line.words.sort((a, b) => a.x - b.x)) {
        if (cell && word.x - cell.r < Math.max(8, word.h * 0.85)) {
          cell.t +=
            (/[\u3400-\u9fff，、：]$/.test(cell.t) || /^[\u3400-\u9fff，、：]/.test(word.t) ? '' : ' ') +
            word.t;
          cell.r = word.x + word.w;
        } else cells.push((cell = { x: word.x, r: word.x + word.w, t: word.t }));
      }
      for (const c of cells)
        items.push({
          str: c.t,
          width: (c.r - c.x) / v.scale,
          height: line.h / v.scale,
          transform: [1, 0, 0, 1, c.x / v.scale, (v.height - line.y - line.h / 2) / v.scale],
        });
    }
    return { items, frame: [base.width, base.height] };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
async function needsOCR(page, items, mode) {
  if (mode === 'always') return true;
  if (
    mode === 'never' ||
    items
      .map((t) => t.str)
      .join('')
      .replace(/\s/g, '').length > 65
  )
    return false;
  const ops = await page.getOperatorList();
  return ops.fnArray.some((op) =>
    [
      pdfjsLib.OPS.paintImageXObject,
      pdfjsLib.OPS.paintInlineImageXObject,
      pdfjsLib.OPS.paintImageXObjectRepeat,
    ].includes(op),
  );
}
