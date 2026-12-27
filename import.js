// The baseline is for change detection only. Never copy PDF coordinates, originals
// or previous revisions from an external workbook into the local record.
function baseline(m, note) {
  return {
    name: m.name,
    version: m.history?.length || 0,
    last: m.history?.at(-1)?.at || '',
    scope: m.scope,
    done: !!note.done,
    sides: m.s.map((s) => Object.fromEntries(Object.keys(editable).map((k) => [k, s[k]]))),
  };
}
function prepareRoundTrip(book, items) {
  const summary = book.getWorksheet('复核结果'),
    detail = book.getWorksheet('原始识别');
  const titles = ['修订人', '修改原因', '报告对 ID', '导出快照 v1', '导出时笔记'];
  titles.forEach((v, i) => {
    const col = 16 + i;
    summary.getCell(1, col).value = v;
    summary.getCell(1, col).style = structuredClone(summary.getCell('A1').style);
    summary.getColumn(col).width = i === 1 ? 42 : 19;
    summary.getColumn(col).hidden = col >= 18;
  });
  items.forEach(({ m, note }, i) => {
    const snapshot = JSON.stringify(baseline(m, note));
    if (snapshot.length > 32767) throw Error('单项修订文本过长，请缩短短摘或范围描述。');
    const row = summary.getRow(i + 2);
    row.getCell(18).value = activeId;
    row.getCell(19).value = snapshot;
    row.getCell(20).value = note.text || '';
  });
  summary.autoFilter = 'A1:T' + (items.length + 1);
  for (const [sheet, cols] of [
    [summary, [2, 4, 5, 6, 7, 8, 9, 10, 12, 16, 17]],
    [detail, [5, 7, 9, 11, 14, 16]],
  ]) {
    for (const col of cols) {
      const header = sheet.getCell(1, col);
      header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF196697' } };
      for (let r = 2; r <= sheet.rowCount; r++) {
        const cell = sheet.getCell(r, col);
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4FF' } };
        if (sheet === summary && (col === 2 || col === 10)) {
          cell.dataValidation = {
            type: 'list',
            allowBlank: false,
            showErrorMessage: true,
            error: '请从列表中选择',
            formulae: [col === 2 ? '"已复核,待复核"' : '"同类,不同,待核实,自动判断"'],
          };
        }
      }
    }
  }
}
function cellText(row, n) {
  const cell = row.getCell(n),
    v = cell.value;
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    throw Error(cell.address + ' 请粘贴为普通值，不支持公式、链接或错误值。');
  }
  return String(v).replace(/\r\n?/g, '\n');
}
function fieldValue(row, n, key, i) {
  const raw = cellText(row, n).trim(),
    addr = row.getCell(n).address;
  if (key === 'date') {
    if (!raw || raw === unknown) return unknown;
    const match = /^(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?$/.exec(raw);
    if (match) {
      const date = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-');
      const day = new Date(date);
      if (Number.isFinite(+day) && day.toISOString().startsWith(date + 'T')) return date;
    }
    throw Error(addr + ' 日期请使用 YYYY-MM-DD。');
  }
  if (!raw) throw Error(addr + ' ' + editable[key] + '不能为空。');
  if (key === 'page') {
    if (!/^\d+$/.test(raw) || +raw < 1 || +raw > documents[i].doc.numPages)
      throw Error(addr + ' 页码超出报告范围。');
    return +raw;
  }
  if (key === 'value') {
    try {
      return parseAmount(raw);
    } catch (e) {
      throw Error(addr + ' ' + e.message);
    }
  }
  return raw;
}
function sheetRows(sheet, headers) {
  if (!sheet) throw Error('缺少工作表，请使用工具导出的 Excel。');
  const head = sheet.getRow(1);
  headers.forEach((h, i) => {
    if (cellText(head, i + 1) !== h)
      throw Error(sheet.name + ' 表头与模板不符，请保留“' + h + '”列及其位置。');
  });
  const rows = [];
  sheet.eachRow((row, n) => {
    if (n > 1 && row.actualCellCount) rows.push(row);
  });
  return rows;
}
function planRow(row, m, note, detail, legacy) {
  const name = m.name,
    raw = m.original || m;
  const get = (n) => cellText(row, n);

  if (get(14) !== m.s[0].org || get(15) !== m.s[1].org) throw Error('报告名称或 A/B 顺序不一致。');
  const local = baseline(m, note);
  let base = local;
  if (!legacy) {
    try {
      base = JSON.parse(get(19));
    } catch {
      throw Error('导出快照缺失，请保留隐藏列。');
    }
  }
  if (base.name !== name || get(11) !== String(base.version))
    throw Error('指标标识或修订次数不匹配，请整行排序。');
  const originalNote = legacy ? note.text || '' : get(20);
  const s = structuredClone(m.s),
    changes = [];
  const change = (side, label, before, after) => {
    if (before !== after) changes.push({ side, label, before, after });
  };
  for (let i = 0; i < 2; i++) {
    const side = sideName(i),
      d = detail.get(name + side),
      orig = raw.s[i];
    if (!d) throw Error('缺少报告 ' + side + ' 的原始识别行。');
    const read = (n) => cellText(d, n);
    if (
      read(12) !== orig.org ||
      read(3) !== originLabel(m, orig) ||
      Number(read(4)) !== orig.value ||
      read(6) !== orig.unit ||
      read(8) !== orig.date ||
      read(10) !== String(orig.page) ||
      read(13) !== orig.quote ||
      read(15) !== orig.scope ||
      read(17) !== raw.scope ||
      read(18) !== raw.reason ||
      read(19) !== orig.org
    )
      throw Error('报告 ' + side + ' 的原始识别信息不一致，请保留原始列。');
    const summary = { value: 4 + i * 2, unit: 5 + i * 2, date: 8 + i };
    for (const [key, col] of Object.entries({ value: 5, unit: 7, date: 9, page: 11, quote: 14, scope: 16 })) {
      const before = base.sides[i][key];
      const values = [fieldValue(d, col, key, i)];
      if (summary[key]) values.push(fieldValue(row, summary[key], key, i));
      const edits = [...new Set(values.filter((v) => v !== before))];
      if (edits.length > 1) throw Error(side + ' 的' + editable[key] + '在两个工作表中的修改不一致。');
      if (edits.length) {
        change(side, editable[key], s[i][key], edits[0]);
        s[i][key] = edits[0];
      }
    }
  }
  const verdict = get(10).trim(),
    state = get(2).trim();
  if (!['已复核', '待复核'].includes(state)) throw Error('复核状态只接受已复核或待复核。');
  if (!['同类', '不同', '待核实', '自动判断'].includes(verdict)) throw Error('范围判断请使用下拉列表。');
  const override = verdict === base.scope ? m.override || '' : verdict === '自动判断' ? '' : verdict;
  change('两侧', '范围判断', m.override || '自动判断', override || '自动判断');
  const text = get(12),
    done = state === '已复核';
  if (text !== originalNote) change('两侧', '复核笔记', note.text || '', text);
  if (done !== base.done) change('两侧', '复核状态', note.done ? '已复核' : '待复核', state);
  if (!changes.length) return null;
  if (JSON.stringify(local) !== JSON.stringify(base) || originalNote !== (note.text || ''))
    throw Error('本机已有更新，请重新导出再修改。');
  return { s, changes, override, note: { text, done }, author: get(16).trim(), why: get(17).trim() };
}
async function previewWorkbook(file) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const summary = book.getWorksheet('复核结果');
  const rows = sheetRows(summary, [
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
  ]);
  const rawRows = sheetRows(book.getWorksheet('原始识别'), [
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
  ]);
  const legacy = summary.columnCount === 15;
  if (
    !legacy &&
    ['修订人', '修改原因', '报告对 ID', '导出快照 v1', '导出时笔记'].some(
      (h, i) => cellText(summary.getRow(1), 16 + i) !== h,
    )
  )
    throw Error('缺少导出标识，请使用原始工作簿。');
  if (!legacy && rows.some((r) => cellText(r, 18) !== activeId))
    throw Error('报告对不匹配。请先打开导出时的本机记录。');
  const detail = new Map(),
    seen = new Set(),
    edits = [],
    errors = [];
  for (const row of rawRows) {
    const name = cellText(row, 1),
      side = cellText(row, 2),
      key = name + side;
    if (!['A', 'B'].includes(side) || detail.has(key) || !parsed.some((m) => m.name === name))
      throw Error('原始识别第 ' + row.number + ' 行重复或无法匹配。');
    detail.set(key, row);
  }
  for (const row of rows) {
    const name = cellText(row, 1),
      index = parsed.findIndex((m) => m.name === name);
    try {
      if (index < 0 || seen.has(name)) throw Error('指标不存在或重复。');
      seen.add(name);
      const plan = planRow(row, parsed[index], sessionNotes[index] || {}, detail, legacy);
      if (plan) edits.push({ ...plan, index, name });
    } catch (e) {
      errors.push('第 ' + row.number + ' 行 ' + name + ' · ' + e.message);
    }
  }
  if (!rows.length) errors.push('没有可导入的指标。');
  if (errors.length) throw Error(errors.join('\n'));
  return { edits, legacy };
}
let pendingImport,
  previewVersion = 0;
$('importXlsx').onclick = () => {
  $('importFile').value = '';
  $('pairInfo').textContent =
    automatic && activeId
      ? parsed[0].s.map((h) => h.org).join(' / ')
      : '请先在上传区打开本机保存的 PDF 对读记录，或解析两份 PDF。';
  $('importFile').disabled = !automatic || !activeId;
  $('importActions').hidden = true;
  $('importPreview').textContent = '';
  $('importDialog').showModal();
};
$('cancelImport').onclick = () => $('importDialog').close();
$('importDialog').onclose = () => {
  previewVersion++;
  pendingImport = null;
};
$('importFile').onchange = async () => {
  const file = $('importFile').files[0],
    ticket = ++previewVersion;
  $('importActions').hidden = true;
  pendingImport = null;
  const preview = $('importPreview');
  preview.textContent = '正在核对工作簿…';
  try {
    if (!file || !file.name.toLowerCase().endsWith('.xlsx')) throw Error('请选择 .xlsx 文件。');
    const { edits, legacy } = await previewWorkbook(file);
    if (ticket !== previewVersion) return;
    if (!edits.length) {
      preview.textContent = '没有需要导入的变化。';
      return;
    }
    pendingImport = { edits, id: activeId, file: file.name };
    const reviewed = edits.filter((e) => e.note.done).length;
    preview.innerHTML =
      (legacy
        ? '<p class="error">旧版工作簿没有笔记快照。请逐项核对笔记和状态，确认后将使用表中内容。</p>'
        : '') +
      `<p><b>${edits.length} 项将更新，其中 ${reviewed} 项标为已复核。</b> 请确认表中状态，原始列和历史不会被覆盖。</p>` +
      edits
        .map(
          (e) => `<details open><summary>${esc(e.name)} · ${e.note.done ? '已复核' : '待复核'}</summary>
 <ul>${e.changes.map((c) => `<li>${c.side} · ${c.label}　${esc(c.before) || '（空）'} → <b>${esc(c.after) || '（空）'}</b></li>`).join('')}</ul>
 <small>${esc(e.author || '使用默认修订人')} · ${esc(e.why || '使用默认修改原因')}</small></details>`,
        )
        .join('');
    $('importActions').hidden = false;
  } catch (err) {
    if (ticket === previewVersion)
      preview.innerHTML =
        '<p class="error" style="white-space:pre-wrap">未写入任何数据。' + esc(err.message) + '</p>';
  }
};
$('importDialog').oncancel = (e) => {
  if ($('applyImport').disabled) e.preventDefault();
};
$('applyImport').onclick = async () => {
  const batch = pendingImport;
  if (!batch || batch.id !== activeId || busy) return;
  const now = new Date().toISOString();
  $('applyImport').disabled = $('cancelImport').disabled = $('importFile').disabled = true;
  try {
    const next = parsed.slice(),
      notes = { ...sessionNotes };
    for (const e of batch.edits) {
      const m = parsed[e.index],
        why = e.why || $('importWhy').value.trim() || 'Excel 批量复核',
        author = e.author || $('importAuthor').value.trim() || '未署名';
      const revised = revisedMetric(m, e.s, e.override, why);
      revised.history = [
        ...(m.history || []),
        { at: now, author, why, source: 'Excel · ' + batch.file, changes: e.changes },
      ];
      next[e.index] = revised;
      notes[e.index] = e.note;
    }
    const entry = entries.find((x) => x.id === activeId);
    const update = { ...entry, parsed: next, notes, current: batch.edits[0].index };
    // Compare and commit inside a single IndexedDB transaction. Update the UI only on success.
    let conflict = false;
    await transaction(['reviews'], 'readwrite', (store) => {
      const records = store('reviews'),
        req = records.get(batch.id);
      req.onsuccess = () => {
        const saved = req.result;
        if (
          !saved ||
          JSON.stringify([saved.parsed, saved.notes]) !== JSON.stringify([parsed, sessionNotes])
        ) {
          conflict = true;
          return;
        }
        records.put(update, batch.id);
      };
    });
    if (conflict) throw Error('本机记录已变化，请刷新后再导入。');
    Object.assign(entry, update);
    parsed = next;
    sessionNotes = notes;
    current = update.current;
    $('search').value = '';
    $('importDialog').close();
    render();
    $('progress').textContent = '已导入 ' + batch.edits.length + ' 项 Excel 修订。';
    message('已保存到本机 · 刷新可继续复核');
  } catch (err) {
    $('importPreview').textContent = '导入失败，未写入修订。' + err.message;
  } finally {
    $('applyImport').disabled = $('cancelImport').disabled = $('importFile').disabled = false;
  }
};
