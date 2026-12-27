const fs = require('fs'),
  es = require('./.work/node_modules/esbuild');
for (const part of ['pdf', 'pdf.worker']) {
  const code = es.buildSync({
    entryPoints: ['.work/node_modules/pdfjs-dist/build/' + part + '.mjs'],
    bundle: true,
    format: 'iife',
    globalName: part === 'pdf' ? 'pdfjsLib' : 'pdfjsWorker',
    define: { 'import.meta.url': 'location.href' },
    minify: true,
    write: false,
    legalComments: 'inline',
  }).outputFiles[0].text;
  fs.writeFileSync(
    'vendor/' + part + '.js',
    part === 'pdf'
      ? code
      : 'pdfjsLib.GlobalWorkerOptions.workerSrc=URL.createObjectURL(new Blob([' +
          JSON.stringify(
            code +
              ';globalThis.pdfjsWorker=pdfjsWorker;export const WorkerMessageHandler=pdfjsWorker.WorkerMessageHandler;',
          ) +
          '],{type:"text/javascript"}))',
  );
}

const base = '.work/node_modules/pdfjs-dist/';
const cmaps = {};
for (const file of fs.readdirSync(base + 'cmaps'))
  if (file.endsWith('.bcmap'))
    cmaps[file.slice(0, -6)] = fs.readFileSync(base + 'cmaps/' + file).toString('base64');
fs.writeFileSync('vendor/cmaps.js', 'const cmaps=' + JSON.stringify(cmaps));
fs.copyFileSync(base + 'cmaps/LICENSE', 'vendor/CMAPS-LICENSE');
fs.copyFileSync(base + 'LICENSE', 'vendor/LICENSE');
// Bundle the worker, WASM and compressed models for offline file:// use.
const modules = '.work/node_modules/';
const tess = modules + 'tesseract.js/dist/';
const assets = {
  worker:
    fs.readFileSync(modules + 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'utf8') +
    '\n;\n' +
    fs.readFileSync(tess + 'worker.min.js', 'utf8'),
};
for (const code of ['eng', 'chi_sim'])
  assets[code] = fs
    .readFileSync(modules + '@tesseract.js-data/' + code + '/4.0.0_best_int/' + code + '.traineddata.gz')
    .toString('base64');
fs.writeFileSync('vendor/ocr-data.js', 'const ocrAssets=' + JSON.stringify(assets));
for (const file of ['tesseract.min.js', 'tesseract.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt'])
  fs.copyFileSync(tess + file, 'vendor/' + file);
fs.copyFileSync(modules + 'tesseract.js-core/LICENSE', 'vendor/TESSERACT-LICENSE');
fs.copyFileSync(modules + 'exceljs/dist/exceljs.min.js', 'vendor/exceljs.min.js');
fs.copyFileSync(modules + 'exceljs/LICENSE', 'vendor/EXCELJS-LICENSE');
fs.copyFileSync(modules + 'jszip/dist/jszip.min.js', 'vendor/jszip.min.js');
fs.copyFileSync(modules + 'jszip/LICENSE.markdown', 'vendor/JSZIP-LICENSE');
const fontRoot = modules + '@fontsource/noto-sans-sc/';
fs.copyFileSync(modules + 'pdfmake/build/pdfmake.min.js', 'vendor/pdfmake.min.js');
fs.copyFileSync(modules + 'pdfmake/LICENSE', 'vendor/PDFMAKE-LICENSE');
fs.copyFileSync(fontRoot + 'LICENSE', 'vendor/NOTO-LICENSE');
// Convert the packaged WOFFs to TrueType before embedding them in PDFs.
require('node:child_process').execFileSync('python', ['build_fonts.py']);
