let reviewerName = '';
const reportTime = (value) =>
  value ? new Date(value).toISOString().replace('T', ' ').slice(0, 19) : '未记录';
const fmtValue = (x) => (x === undefined ? '无此指标' : x === '' ? '（空）' : x);
const reportVersions = ['起始版', '目标版'];
const reportHelp =
  '按所选顺序对照。星号表示有变化。修改明细按记录所属版本列示，保留原修改方向。缺失信息标为未记录。页码按 PDF 文件计，时间均为 UTC。';
function changeLog(sides) {
  const events = [];
  sides.forEach(({ metric, note }, i) => {
    const other = sides[1 - i];
    for (const h of metric?.history || []) {
      if ((other.metric?.history || []).some((prev) => sameData(prev, h))) continue;
      for (const c of h.changes)
        events.push([
          reportVersions[i],
          c.side,
          c.label,
          c.before,
          c.after,
          h.author || '未署名',
          reportTime(h.at),
          h.source || '人工修订',
          h.why,
        ]);
    }
  });
  for (const [key, label] of [
    ['text', '复核笔记'],
    ['done', '复核状态'],
  ]) {
    if (sides[0].fields[label] === sides[1].fields[label]) continue;
    const logged = events.some((e) => e[2].includes(label));
    let stamped = false;
    for (const [i, side] of sides.entries()) {
      const stamp = side.note.edits?.[key];
      if (!stamp || sameData(stamp, sides[1 - i].note.edits?.[key])) continue;
      stamped = true;
      events.push([
        reportVersions[i],
        '两侧',
        label,
        fmtValue(sides[0].fields[label]),
        fmtValue(sides[1].fields[label]),
        stamp.author,
        reportTime(stamp.at),
        '页面复核',
        '该版本的最近一次编辑',
      ]);
    }
    if (!logged && !stamped)
      events.push([
        '版本对比',
        '两侧',
        label,
        fmtValue(sides[0].fields[label]),
        fmtValue(sides[1].fields[label]),
        '未记录',
        '未记录',
        '版本快照',
        '无独立修改记录',
      ]);
  }
  return events;
}
function reportData(from, to) {
  const diff = versionDifferences(from, to, reportTime);
  const meta = [
    ['起始版', versionTitle(from)],
    ['目标版', versionTitle(to)],
  ];
  for (const [i, k] of [from, to].entries()) {
    meta.push([
      reportVersions[i] + '保存时间',
      k === workingKey ? '当前工作区' : reportTime(historyEntry().timeline[k].at),
    ]);
  }
  meta.push(
    ['报告 A', historyEntry().names[0]],
    ['报告 B', historyEntry().names[1]],
    ['差异统计', diff.summary],
    ['生成时间', reportTime(Date.now())],
    ['报告说明', reportHelp],
  );
  if (diff.controls.length) meta.push(['项目变化', diff.controls.join('，')]);
  if (!diff.comparisons.length) meta.push(['结果', '两个版本的指标和复核内容一致。']);
  const groups = diff.comparisons.map(({ name, sides, changed }) => {
    const kind = !sides[0].metric ? '新增' : !sides[1].metric ? '移除' : '变更';
    const fieldNames = ['数值', '单位', '截止日', '统计范围', '原文短摘或行名', 'PDF 页码', '原始识别'];
    const keys = ['A', 'B'].flatMap((side) => fieldNames.map((k) => side + ' · ' + k));
    keys.push('范围判断', '范围结论', '判断依据', '复核状态', '复核笔记');
    for (const [k] of changed) if (k.includes('高亮坐标') || k.startsWith('合并前版本')) keys.push(k);
    const fields = keys.map((key) => {
      const delta = changed.find(([k]) => k === key);
      return [key, ...(delta ? delta.slice(1) : sides.map((s) => s.fields[key])).map(fmtValue), !!delta];
    });
    return { name, sides, kind, fields, events: changeLog(sides) };
  });
  return { meta, groups };
}
function excelDiff({ meta, groups }) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Report Lens';
  const values = [],
    details = [],
    log = [];
  for (const { name, sides, kind, fields, events } of groups) {
    for (const i of [0, 1]) {
      const pair = sides.map((s) => s.metric?.s[i]);
      const columns = (key) => pair.map((x) => fmtValue(x?.[key]));
      values.push([
        name,
        sideName(i),
        kind,
        ...columns('value'),
        ...columns('unit'),
        ...columns('date'),
        ...columns('page'),
        ...columns('scope'),
        ...sides.map((s) => fmtValue(s.fields['复核笔记'])),
        ...sides.map((s) => fmtValue(s.fields['复核状态'])),
      ]);
    }
    for (const [key, a, b, changed] of fields) details.push([name, key, changed ? '有变化' : '相同', a, b]);
    for (const row of events) log.push([name, ...row]);
  }
  makeSheet(book, '报告概览', ['版本差异报告', '内容'], [24, 90], meta, 'FF12374C', 1);
  makeSheet(
    book,
    '指标对照',
    [
      '指标',
      '报告',
      '类型',
      '起始值',
      '目标值',
      '起始单位',
      '目标单位',
      '起始截止日',
      '目标截止日',
      '起始 PDF 页',
      '目标 PDF 页',
      '起始范围',
      '目标范围',
      '起始复核笔记',
      '目标复核笔记',
      '起始状态',
      '目标状态',
    ],
    [24, 10, 10, 18, 18, 14, 14, 17, 17, 16, 16, 39, 39, 45, 45, 14, 14],
    values,
    'FF096F64',
  );
  makeSheet(
    book,
    '口径与字段',
    ['指标', '字段', '是否变化', '起始版', '目标版'],
    [24, 26, 14, 62, 62],
    details,
    'FF12374C',
  );
  makeSheet(
    book,
    '修改明细',
    [
      '指标',
      '记录所属',
      '报告',
      '修改字段',
      '修改前',
      '修改后',
      '修改人',
      '修改时间（UTC）',
      '来源',
      '修改原因',
    ],
    [24, 16, 11, 26, 40, 40, 20, 25, 32, 46],
    log,
    'FF365685',
  );
  return book.xlsx.writeBuffer();
}
function loadReportScript(path) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = path;
    el.onload = resolve;
    el.onerror = () => reject(Error('缺少 PDF 导出组件，请解压完整工具包。'));
    document.head.append(el);
  });
}
const ink = '#15374c',
  teal = '#087568',
  muted = '#526b79';
function pdfTable(headers, rows, widths) {
  // Keep ordinary rows together, splitting very long notes into continuation
  // rows so the table can repeat its headings without clipping text.
  const parts = rows.flatMap((row) => {
    const chunks = row.map((v, j) => {
      const budget =
        widths[j] === '*'
          ? (527 - widths.filter(Number.isFinite).reduce((a, b) => a + b, 0) - widths.length * 12) /
            widths.filter((w) => w === '*').length
          : widths[j];
      const out = [''];
      let lines = 0,
        used = 0;
      for (const c of String(v)) {
        if (c === '\n' || used + 10 > budget) {
          lines++;
          used = 0;
        }
        if (lines >= 20) {
          out.push('');
          lines = 0;
        }
        out[out.length - 1] += c;
        if (c !== '\n') used += 10;
      }
      return out;
    });
    return Array.from({ length: Math.max(...chunks.map((c) => c.length)) }, (_, n) =>
      chunks.map((c, j) => c[n] ?? (j === 0 ? '（续）' : '')),
    );
  });
  const body = [
    headers.map((text) => ({ text, color: 'white', bold: true, fillColor: ink })),
    ...parts.map((row, i) =>
      row.map((v, j) => ({
        text: String(v)
          .replaceAll('→', ' 至 ')
          .replace(/[^\s\u3000-\u9fff]{14}/gu, '$&\u200b'),
        fillColor: i % 2 ? '#f0f5f7' : '#ffffff',
        color: j ? ink : teal,
        bold: j === 0,
      })),
    ),
  ];
  return {
    table: { headerRows: 1, dontBreakRows: true, keepWithHeaderRows: 1, widths, body },
    layout: {
      hLineWidth: () => 0.5,
      hLineColor: () => '#d6e2e8',
      vLineWidth: () => 0,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 3,
      paddingBottom: () => 3,
    },
  };
}
async function pdfDiff({ meta, groups }) {
  if (!window.pdfMake) await loadReportScript('vendor/pdfmake.min.js');
  if (typeof reportFonts === 'undefined') await loadReportScript('vendor/report-fonts.js');
  const content = [
    { text: '版本差异报告', fontSize: 21, bold: true, color: ink, margin: [0, 0, 0, 10] },
    pdfTable(['对比信息', '项目记录'], meta, [92, '*']),
  ];
  for (const [index, { name, kind, fields, events }] of groups.entries()) {
    const matrix = [];
    for (const side of ['A', 'B']) {
      const entry = (key) => fields.find((f) => f[0] === side + ' · ' + key);
      for (const [label, keys] of [
        ['数值 / 单位', ['数值', '单位']],
        ['截止日 / PDF 页', ['截止日', 'PDF 页码']],
        ['统计范围', ['统计范围']],
      ]) {
        const rows = keys.map(entry);
        const cell = (n) =>
          rows.map((r) => (r[0].endsWith('PDF 页码') ? '第 ' + r[n] + ' 页' : r[n])).join('   ');
        matrix.push([(rows.some((r) => r[3]) ? '* ' : '') + side + ' · ' + label, cell(1), cell(2)]);
      }
    }
    for (const [key, before, after, changed] of fields) {
      if (key.match(/^[AB] · /) && (!changed || !/短摘|原始识别|坐标/.test(key))) continue;
      if (!changed && ['范围判断', '判断依据'].includes(key)) continue;
      matrix.push([(changed ? '* ' : '') + key, before, after]);
    }
    const title = String(index + 1).padStart(2, '0') + '  ' + name;
    content.push({
      ...pdfTable([title, '起始版', '目标版'], matrix, [114, '*', '*']),
      margin: [0, 14, 0, 0],
    });
    if (events.length) {
      const rows = events.map(([where, side, label, before, after, author, at, source, why]) => [
        where + ' · ' + author + '\n' + at + '\n' + side + ' · ' + label,
        fmtValue(before),
        fmtValue(after),
        source + '\n' + why,
      ]);
      content.push({
        ...pdfTable([name + ' · 修改人 / 时间', '修改前', '修改后', '来源与原因'], rows, [
          140,
          '*',
          '*',
          126,
        ]),
        margin: [0, 8, 0, 0],
      });
    }
  }
  const doc = {
    pageSize: 'A4',
    pageMargins: [34, 48, 34, 42],
    info: { title: '年报对读 · 版本差异报告', author: 'Report Lens' },
    defaultStyle: { font: 'Noto', fontSize: 9, color: ink, lineHeight: 1.12 },
    header: {
      columns: [
        { text: 'REPORT LENS  /  年报对读', bold: true, color: teal },
        { text: '版本差异报告', alignment: 'right', color: muted },
      ],
      margin: [34, 18, 34, 0],
      fontSize: 9,
    },
    footer: (page, count) => ({
      columns: [
        {
          text: 'Report Lens    /    ' + meta[0][1].split(' · ')[0] + '   -   ' + meta[1][1].split(' · ')[0],
        },
        { text: page + '  /  ' + count, alignment: 'right' },
      ],
      fontSize: 8,
      color: muted,
      margin: [34, 12, 34, 0],
    }),
    content,
  };
  const fonts = { Noto: { normal: '400.ttf', bold: '700.ttf', italics: '400.ttf', bolditalics: '700.ttf' } };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('PDF 生成超时，请检查字体文件。')), 60000);
    pdfMake.createPdf(doc, {}, fonts, reportFonts).getBlob((blob) => {
      clearTimeout(timer);
      resolve(blob);
    });
  });
}
async function downloadDiff(format) {
  const from = $('fromVersion').value,
    to = $('toVersion').value;
  if (!to || from === to || busy) return;
  lockHistory(true);
  $('timeStatus').textContent = '正在生成差异报告…';
  try {
    const report = reportData(from, to);
    const file =
      format === 'pdf'
        ? await pdfDiff(report)
        : new Blob([await excelDiff(report)], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download =
      '年报差异_' +
      [from, to].map((k) => (k === workingKey ? '工作区' : 'V' + (Number(k) + 1))).join('_至_') +
      '.' +
      format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    $('timeStatus').textContent = '已生成 ' + link.download;
  } catch (err) {
    $('timeStatus').textContent = '导出失败。' + err.message;
  } finally {
    lockHistory(false);
  }
}
$('diffExcel').onclick = () => downloadDiff('xlsx');
$('diffPdf').onclick = () => downloadDiff('pdf');
