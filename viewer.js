let documents = [],
  parsed = [],
  automatic = false,
  sessionNotes = {};
function switchMode(on) {
  automatic = on;
  showEntries();
  current = 0;
  $('search').value = '';
  $('switch').hidden = !parsed.length;
  $('switch').textContent = on ? '返回示例与手动记录' : '返回解析结果';
  $('hint').textContent = on
    ? '自动提取候选值。标有 OCR 的数据请重点核对小数点、负号和年份。'
    : '示例来自荷兰两家机构的合并年报，数据不代表全球网络。';
  render();
}
$('switch').onclick = () => switchMode(!automatic);
$('parse').onclick = async () => {
  const files = [$('fileA').files[0], $('fileB').files[0]];
  if (!files.every(Boolean)) {
    $('progress').textContent = '请分别选择报告 A 和报告 B。';
    return;
  }
  const fresh = [];
  stopped = false;
  scanCount = 0;
  setBusy(true);
  $('stop').hidden = false;
  $('stop').onclick = () => {
    stopped = true;
    $('stop').textContent = '正在停止…';
  };
  try {
    for (const file of files) {
      if (stopped) break;
      fresh.push(await extract(file, fresh.length));
    }
    if (stopped) throw Error('解析已停止。');
    const result = compare(fresh);
    const counts = fresh.map((f) => Object.keys(f.hits).length);
    if (!result.length)
      throw Error(
        '报告 A / B 分别识别 ' +
          counts.join(' / ') +
          ' 项，没有共同指标。请检查扫描清晰度，或尝试全部页面 OCR。',
      );
    documents.forEach((f) => f.doc.destroy());
    documents = fresh;
    parsed = result;
    sessionNotes = {};
    activeId = null;
    switchMode(true);
    await storePair(files);
    $('progress').textContent =
      '报告 A / B 分别识别 ' +
      counts.join(' / ') +
      ' 项，共匹配 ' +
      parsed.length +
      ' 项。OCR 处理 ' +
      scanCount +
      ' 页。';
  } catch (e) {
    fresh.forEach((f) => f.doc.destroy());
    $('progress').textContent =
      '本次未生成结果，原记录保留。' + (e.name === 'PasswordException' ? '请先解锁 PDF。' : e.message);
  } finally {
    engine?.terminate();
    engine = null;
    setBusy(false);
    $('stop').hidden = true;
    $('stop').textContent = '停止解析';
  }
};
let source,
  renderTask,
  version = 0;
async function view(pageNo) {
  const id = ++version;
  renderTask?.cancel();
  const { doc, hit } = source;
  $('pageinfo').textContent = pageNo + ' / ' + doc.numPages;
  $('prev').disabled = pageNo <= 1;
  $('next').disabled = pageNo >= doc.numPages;
  source.n = pageNo;
  $('paper').textContent = '正在渲染…';
  try {
    const page = source.pages[pageNo];
    if (id !== version) return;
    const v = page.getViewport({ scale: Math.min(3, 2100 / page.getViewport({ scale: 1 }).width) });
    const canvas = document.createElement('canvas');
    canvas.width = v.width;
    canvas.height = v.height;
    const ctx = canvas.getContext('2d');
    renderTask = page.render({ canvasContext: ctx, viewport: v });
    await renderTask.promise;
    if (id !== version) return;
    let center = 0,
      horizontal = 0;
    if (pageNo === hit.page && !source.manualPage) {
      const [x, y, r, b] = hit.frame
        ? hit.box.map((z, k) => (k % 2 ? v.height * (1 - z / hit.frame[1]) : (v.width * z) / hit.frame[0]))
        : v.convertToViewportRectangle(hit.box);
      ctx.fillStyle = 'rgba(255,201,0,.32)';
      ctx.strokeStyle = '#e07c00';
      ctx.lineWidth = 2;
      ctx.fillRect(x - 4, y, r - x + 8, b - y);
      ctx.strokeRect(x - 4, y, r - x + 8, b - y);
      center = (y + b) / 2 / v.height;
      horizontal = (x + r) / 2 / v.width;
    }
    $('paper').replaceChildren(canvas);
    $('paper').scrollLeft = canvas.clientWidth * horizontal - $('paper').clientWidth / 2;
    $('paper').scrollTop = canvas.clientHeight * center - $('paper').clientHeight / 2;
  } catch (e) {
    if (id === version) $('paper').textContent = '无法显示此页。' + e.message;
  }
}
$('prev').onclick = () => view(source.n - 1);
$('next').onclick = () => view(source.n + 1);
$('locate').onclick = () => view(source.hit.page);
$('detail').addEventListener('click', (e) => {
  const button = e.target.closest('[data-source]');
  if (!button) return;
  const i = +button.dataset.source,
    metric = parsed[current],
    hit = button.hasAttribute('data-original') ? metric.original.s[i] : metric.s[i];
  openEvidence(metric.name, i, hit, metric.original?.s[i] || hit);
});
function openEvidence(name, i, hit, original) {
  const manualPage = hit.page !== original.page;
  source = { doc: documents[i].doc, pages: documents[i].pages, manualPage, hit };
  $('filename').textContent =
    hit.org + ' · ' + name + '　' + hit.value.toLocaleString() + (manualPage ? ' · 人工页码，无行高亮' : '');
  $('locate').textContent = manualPage ? '回到修订页' : '回到高亮行';
  $('viewer').showModal();
  view(hit.page);
}
