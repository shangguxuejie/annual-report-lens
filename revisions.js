const editable = {
  value: '数值',
  unit: '单位',
  date: '截止日',
  page: 'PDF 页码',
  quote: '原文短摘或行名',
  scope: '统计范围',
};
const sideName = (i) => (i ? 'B' : 'A');
function revisionHistory(m) {
  if (!m.history?.length) return '';
  return `<details class="box revisions"><summary>修改记录 · ${m.history.length} 次</summary>
 ${m.history
   .slice()
   .reverse()
   .map(
     (
       h,
       i,
     ) => `<hr><b>第 ${m.history.length - i} 次修订　${esc(h.author)}${h.source ? ' · ' + esc(h.source) : ''}</b>　<small>${new Date(h.at).toLocaleString()}</small>
 <p>${esc(h.why)}</p><ul>${h.changes.map((c) => `<li>${esc(c.side)} · ${esc(c.label)}　<span class="before">${esc(c.before)}</span> → ${esc(c.after)}</li>`).join('')}</ul>`,
   )
   .join('')}</details>`;
}
function openRevision() {
  const m = parsed[current],
    original = m.original || m;
  $('revTitle').textContent = '人工修订 · ' + m.name;
  $('revSides').innerHTML = m.s
    .map(
      (s, i) => `<div><h3>${sideName(i)} · ${esc(s.org)}</h3>
 ${Object.entries(editable)
   .map(([field, label]) => {
     const val = field === 'date' && s.date === unknown ? '' : s[field];
     const attrs = `name="${i + field}" ${field === 'date' ? '' : 'required'}`;
     const type =
       field === 'page'
         ? `type="number" min="1" max="${documents[i].doc.numPages}"`
         : field === 'date'
           ? 'type="date"'
           : 'type="text"';
     return `<label>${label}${field === 'date' ? '（留空表示未识别）' : ''}
 ${['scope', 'quote'].includes(field) ? `<textarea rows="2" ${attrs}>${esc(val)}</textarea>` : `<input ${attrs} ${type} value="${esc(val)}">`}
 <small>原始 · ${esc(original.s[i][field])}</small></label>`;
   })
   .join('')}</div>`,
    )
    .join('');
  $('verdict').value = m.override || '';
  $('why').value = $('revError').textContent = '';
  $('revision').showModal();
  $('revision').scrollTop = 0;
}
$('resetOriginal').onclick = () => {
  const m = parsed[current];
  (m.original || m).s.forEach((s, i) => {
    for (const key of Object.keys(editable))
      $('revForm').elements.namedItem(i + key).value = key === 'date' && s.date === unknown ? '' : s[key];
  });
  $('verdict').value = '';
  $('why').value = '恢复原始识别结果';
};
function parseAmount(text) {
  const raw = text
    .replace(/，/g, ',')
    .replace(/−/g, '-')
    .replace(/^\((.+)\)$/, '-$1');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw))
    throw Error('请输入有效数值，例如 1,234.50 或 -12.5。');
  const number = Number(raw.replaceAll(',', ''));
  if (!Number.isFinite(number) || Math.abs(number) > Number.MAX_SAFE_INTEGER)
    throw Error('数值超出精确范围，请调整计量单位。');
  return number;
}
$('revForm').onsubmit = (e) => {
  e.preventDefault();
  try {
    const m = parsed[current],
      data = new FormData(e.target),
      s = structuredClone(m.s),
      changes = [];
    const why = $('why').value.trim(),
      author = $('author').value.trim() || '未署名';
    if (!why) throw Error('请填写修改原因。');
    s.forEach((side, i) => {
      for (const [key, label] of Object.entries(editable)) {
        let after = data.get(i + key).trim();
        if (key === 'date') after = after || unknown;
        if (!after) throw Error(sideName(i) + ' 的' + label + '不能为空。');
        if (key === 'value') after = parseAmount(after);
        if (key === 'page') after = Number(after);
        if (after !== side[key]) {
          changes.push({ side: sideName(i), label, before: side[key], after });
          side[key] = after;
        }
      }
    });
    const override = $('verdict').value;
    if (override !== (m.override || ''))
      changes.push({
        side: '两侧',
        label: '范围判断',
        before: m.override || '自动判断',
        after: override || '自动判断',
      });
    if (!changes.length) throw Error('当前内容没有变化。');
    const next = revisedMetric(m, s, override, why);
    if (sessionNotes[current]?.done)
      changes.push({ side: '两侧', label: '复核状态', before: '已复核', after: '待复核' });
    next.history = [...(m.history || []), { at: new Date().toISOString(), author, why, changes }];
    parsed[current] = next;
    const oldNote = sessionNotes[current] || {};
    sessionNotes[current] = { ...oldNote, done: false };
    if (oldNote.done && oldNote.edits) {
      const edits = { ...oldNote.edits };
      delete edits.done;
      sessionNotes[current].edits = edits;
    }
    $('revision').close();
    render();
    message('正在保存修订…');
    saveReview();
  } catch (err) {
    $('revError').textContent = err.message;
  }
};

function revisedMetric(m, s, override, why) {
  // Re-run the same comparison rules on the corrected fields, without re-reading the PDF.
  const idx = metrics.findIndex(([name]) => name === m.name);
  const [next] = compare(s.map((hit) => ({ hits: { [idx]: hit } })));
  // Snapshot the unedited metric on first write. Old IndexedDB records need no migration.
  next.original = m.original || structuredClone(m);
  if (m.versions) next.versions = m.versions;
  next.override = override;
  if (override) {
    next.scope = override;
    next.overrideReason = override === m.override ? m.overrideReason : why;
    next.reason =
      '人工判断统计范围为“' +
      override +
      '”。依据为' +
      next.overrideReason +
      '。自动提示供参考，' +
      next.reason;
  }

  return next;
}
