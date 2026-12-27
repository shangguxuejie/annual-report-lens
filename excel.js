$('xlsx').onclick = () => {
  $('roundTripHelp').hidden = !(automatic && activeId);
  const count = all().filter((_, i) => records()[i]?.done).length;
  $('exportCount').textContent =
    (automatic ? '当前报告对' : '示例与手动记录') + ' · 已复核 ' + count + ' / ' + all().length + ' 项';
  $('subset').options[0].disabled = !count;
  $('subset').value = count ? 'done' : 'all';
  $('excelError').textContent = '';
  $('exportDialog').showModal();
};
const originLabel = (m, s) => (m.auto ? (s.frame ? 'OCR' : '文字层') : '人工');
function makeSheet(book, title, headers, widths, rows, color, frozen = 2) {
  const sheet = book.addWorksheet(title, {
    views: [{ state: 'frozen', xSplit: frozen, ySplit: 1, showGridLines: false }],
    properties: { tabColor: { argb: color } },
  });
  sheet.columns = widths.map((width) => ({ width }));
  sheet.addRow(headers);
  sheet.addRows(rows);
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, rows.length + 1), column: headers.length },
  };
  sheet.eachRow((row, n) => {
    let lines = 1;
    row.eachCell({ includeEmpty: true }, (cell, k) => {
      const value = cell.value;
      const numeric = typeof value === 'number';
      const flag = ['已复核', '待复核'].includes(value);
      if (n > 1) {
        const text = String(value ?? '');
        if (text.length > 32767) throw Error(title + '中有文本超过 Excel 单元格长度上限，请缩短笔记后重试。');
        const length = text
          .split('\n')
          .reduce(
            (sum, line) =>
              sum + Math.max(1, Math.ceil(line.replace(/[^\x00-\x7f]/g, 'xx').length / (widths[k - 1] - 3))),
            0,
          );
        lines = Math.max(lines, length);
      }
      cell.alignment = {
        vertical: 'middle',
        horizontal: n === 1 ? 'center' : numeric ? 'right' : 'left',
        wrapText: true,
      };
      cell.font = {
        name: 'Microsoft YaHei',
        size: 10,
        bold: n === 1 || k === 1 || flag,
        color: {
          argb: n === 1 ? 'FFFFFFFF' : flag ? (value === '已复核' ? 'FF006653' : 'FF974810') : 'FF18354A',
        },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb:
            n === 1
              ? color
              : flag
                ? value === '已复核'
                  ? 'FFE1F5EF'
                  : 'FFFFEFD9'
                : n % 2
                  ? 'FFF1F6F9'
                  : 'FFFFFFFF',
        },
      };
      if (numeric && !Number.isInteger(value)) cell.numFmt = '#,##0.0#########;[Red](#,##0.0#########);0';
      else if (numeric && Math.abs(value) >= 1000) cell.numFmt = '#,##0;[Red](#,##0);0';
    });
    row.height = n === 1 ? 32 : Math.min(400, Math.max(29, lines * 17 + 10));
  });
  sheet.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:1',
  };
}
async function createWorkbook(items) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Report Lens';
  const summary = [],
    details = [],
    changes = [];
  for (const { m, note } of items) {
    const [a, b] = m.s,
      raw = m.original || m;
    summary.push([
      m.name,
      note.done ? '已复核' : '待复核',
      status(m)[1],
      Number(a.value),
      a.unit,
      Number(b.value),
      b.unit,
      a.date,
      b.date,
      m.scope,
      m.history?.length || 0,
      note.text || '',
      m.reason,
      a.org,
      b.org,
    ]);
    m.s.forEach((s, i) => {
      const r = raw.s[i];
      details.push([
        m.name,
        sideName(i),
        originLabel(m, r),
        Number(r.value),
        Number(s.value),
        r.unit,
        s.unit,
        r.date,
        s.date,
        Number(r.page),
        Number(s.page),
        s.org,
        r.quote,
        s.quote,
        r.scope,
        s.scope,
        raw.scope,
        raw.reason,
        m.auto ? s.org : s.url,
      ]);
    });
    (m.history || []).forEach((h, index) => {
      for (const c of h.changes)
        changes.push([
          m.name,
          index + 1,
          h.at,
          h.author,
          c.side,
          c.label,
          c.before,
          c.after,
          h.why,
          h.source || '工具内修订',
        ]);
    });
  }
  changes.sort((a, b) => a[2].localeCompare(b[2]));
  makeSheet(
    book,
    '复核结果',
    [
      '指标',
      '复核状态',
      '口径提示',
      'A 当前值',
      'A 单位',
      'B 当前值',
      'B 单位',
      'A 截止日',
      'B 截止日',
      '范围判断',
      '修订次数',
      '复核笔记',
      '判断依据',
      'A 报告',
      'B 报告',
    ],
    [25, 14, 20, 19, 14, 19, 14, 16, 16, 14, 14, 42, 62, 36, 36],
    summary,
    'FF12374C',
  );
  makeSheet(
    book,
    '原始识别',
    [
      '指标',
      '侧别',
      '提取方式',
      '原始值',
      '当前值',
      '原始单位',
      '当前单位',
      '原始截止日',
      '当前截止日',
      '原始 PDF 页',
      '当前 PDF 页',
      '报告',
      '原始短摘',
      '当前短摘',
      '原始范围',
      '当前范围',
      '原始判断',
      '原始依据',
      '来源文件或链接',
    ],
    [25, 10, 14, 19, 19, 14, 14, 17, 17, 17, 17, 36, 42, 42, 45, 45, 15, 54, 46],
    details,
    'FF096F64',
  );
  makeSheet(
    book,
    '修改记录',
    [
      '指标',
      '修订序号',
      '时间（UTC）',
      '修订人',
      '侧别',
      '修改字段',
      '修改前',
      '修改后',
      '修改原因',
      '修订来源',
    ],
    [25, 14, 31, 18, 12, 22, 38, 38, 55, 39],
    changes,
    'FF365685',
  );
  if (automatic && activeId) prepareRoundTrip(book, items);
  return book.xlsx.writeBuffer();
}
$('excelForm').onsubmit = async (e) => {
  e.preventDefault();
  const only = $('subset').value === 'done';
  const items = all()
    .map((m, i) => ({ m, note: records()[i] || {} }))
    .filter((x) => !only || x.note.done);
  $('downloadExcel').disabled = true;
  try {
    if (!items.length) throw Error('没有符合条件的指标。');
    const bytes = await createWorkbook(items);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    );
    a.download =
      '年报对读_' + (only ? '已复核' : '全部') + '_' + new Date().toISOString().slice(0, 10) + '.xlsx';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    $('exportDialog').close();
  } catch (err) {
    $('excelError').textContent = '导出失败。' + err.message;
  } finally {
    $('downloadExcel').disabled = false;
  }
};
