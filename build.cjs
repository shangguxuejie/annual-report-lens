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
