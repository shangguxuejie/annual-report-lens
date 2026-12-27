// Explicit allow-list keeps snapshots flat: PDFs and extraction candidates are
// immutable project resources, while the review and merge state can be restored.
function reviewState(entry) {
  const { parsed, notes, current, checkpoints = [], receipts = [] } = entry;
  return { parsed, notes, current, checkpoints, receipts };
}
function snapshot(entry, title) {
  return { id: crypto.randomUUID(), title, at: Date.now(), state: structuredClone(reviewState(entry)) };
}
// Attach both snapshots to the pending write. If the IndexedDB commit fails,
// neither the version list nor the displayed project advances.
function recordTransition(entry, update, operation, label) {
  update.timeline = [
    ...(entry.timeline || []),
    snapshot(entry, operation + '前 · ' + label),
    snapshot(update, operation + '后 · ' + label),
  ];
}
const historyEntry = () => entries.find((e) => e.id === activeId);
const workingKey = 'current';
function getStateAt(key) {
  return key === workingKey ? reviewState(historyEntry()) : historyEntry().timeline[Number(key)].state;
}
function versionTitle(key) {
  if (key === workingKey) return '当前工作区';
  const item = historyEntry().timeline[Number(key)];
  return 'V' + (Number(key) + 1) + ' · ' + item.title;
}
function progressOf(state) {
  const complete = state.parsed.filter((_, i) => state.notes[i]?.done).length;
  return '已复核 ' + complete + ' / ' + state.parsed.length;
}
function listVersions(selected = workingKey, compare = '') {
  const saved = historyEntry().timeline || [];
  const keys = [workingKey, ...saved.map((_, k) => String(k)).reverse()];
  const from = $('fromVersion'),
    to = $('toVersion');
  from.replaceChildren();
  to.replaceChildren(new Option('仅查看所选版本', ''));
  $('timeList').replaceChildren();
  for (const key of keys) {
    const title = versionTitle(key),
      state = getStateAt(key);
    from.add(new Option(title, key));
    to.add(new Option(title, key));
    const button = document.createElement('button');
    button.dataset.key = key;
    button.textContent = title;
    const sub = document.createElement('small');
    sub.textContent =
      (key === workingKey ? '' : new Date(saved[key].at).toLocaleString() + ' · ') + progressOf(state);
    button.append(sub);
    $('timeList').append(button);
  }
  from.value = selected;
  to.value = compare;
  displayVersion();
}
function locationLinks(key, index, m, branch = '') {
  const raw = m.raw ? { s: m.raw } : m.original || m;
  const button = (i, original, page) =>
    `<button data-version-link="${key}:${index}:${i}:${original}:${branch}">${sideName(i)} ${original ? '原识别页' : '第'} ${page}${original ? '' : ' 页'}</button>`;
  return m.s
    .map((s, i) => button(i, 0, s.page) + (raw.s[i].page !== s.page ? button(i, 1, raw.s[i].page) : ''))
    .join('');
}
function historyFields(metric, note) {
  const data = reviewRow(metric, note);
  const fields = Object.fromEntries(
    reviewFields.map((f) => [(f.field ? f.side + ' · ' : '') + f.label, data[f.key]]),
  );
  fields['范围结论'] = metric.scope;
  fields['判断依据'] = metric.reason;
  const raw = metric.original || metric;
  raw.s.forEach((s, i) => {
    const side = sideName(i);
    fields[side + ' · 原始识别'] =
      s.value + ' ' + s.unit + ' · ' + (s.frame ? 'OCR' : '文字层') + ' · 第 ' + s.page + ' 页';
    fields[side + ' · 高亮坐标'] = s.box.map((n) => Number(n.toFixed(2))).join(' / ');
  });
  return fields;
}
function displayField(value) {
  return value === undefined ? '（无此指标）' : value === '' ? '（空）' : esc(value);
}
function inspectVersion(key) {
  const state = getStateAt(key);
  return state.parsed
    .map((m, i) => {
      const fields = historyFields(m, state.notes[i]);
      return `<details ${i === state.current ? 'open' : ''}><summary>${esc(m.name)} · ${fields['复核状态']} · ${m.history?.length || 0} 次修订</summary>
 ${locationLinks(key, i, m)}
 <div class="grid">${m.s.map((s, n) => `<div><b>${sideName(n)}　${esc(s.value)} ${esc(s.unit)}</b>\n${esc(s.date)} · ${esc(s.quote)}\n${esc(s.scope)}\n<small>${esc(fields[sideName(n) + ' · 原始识别'])}</small></div>`).join('')}</div>
 <p class="muted">${esc(m.scope)} · ${esc(m.reason)}</p>
 <div class="delta">复核笔记　${displayField(fields['复核笔记'])}</div>
 ${
   m.versions?.length
     ? `<details><summary>合并前的笔记与原文 · ${m.versions.length} 个版本</summary>${m.versions
         .map(
           (v, j) => `<div class="delta"><b>${esc(v.label)} · ${v.done ? '已复核' : '待复核'}</b>
${esc(v.text) || '（无笔记）'}
${locationLinks(key, i, v, j)}</div>`,
         )
         .join('')}</details>`
     : ''
 }
 ${revisionHistory(m)}
 </details>`;
    })
    .join('');
}
function versionDifferences(leftKey, rightKey, formatTime = (value) => new Date(value).toLocaleString()) {
  const a = getStateAt(leftKey),
    b = getStateAt(rightKey);
  const names = new Set([...a.parsed, ...b.parsed].map((m) => m.name));
  const blocks = [],
    comparisons = [];
  let total = 0;
  for (const name of names) {
    const sides = [a, b].map((state, k) => {
      const i = state.parsed.findIndex((m) => m.name === name);
      const m = state.parsed[i];
      return {
        fields: m ? historyFields(m, state.notes[i]) : {},
        metric: m,
        note: state.notes[i] || {},
        links: m ? locationLinks(k ? rightKey : leftKey, i, m) : '',
      };
    });
    const [l, r] = sides;
    const changed = [];
    for (const key of new Set([...Object.keys(l.fields), ...Object.keys(r.fields)])) {
      if (l.fields[key] !== r.fields[key]) changed.push([key, l.fields[key], r.fields[key]]);
    }
    for (const [prop, label] of [
      ['history', '修订记录'],
      ['versions', '合并前版本'],
    ]) {
      const left = l.metric?.[prop] || [],
        right = r.metric?.[prop] || [];
      if (sameData(left, right)) continue;
      const only = (xs, ys) =>
        xs
          .filter((x) => !ys.some((y) => sameData(x, y)))
          .map((x) => {
            const time = formatTime(x.at);
            if (prop === 'versions')
              return (
                time +
                ' · ' +
                x.label +
                ' · ' +
                (x.done ? '已复核' : '待复核') +
                '\n' +
                x.text +
                '\n' +
                x.s.map((s) => s.value + ' ' + s.unit + ' · 第 ' + s.page + ' 页').join(' / ')
              );
            return (
              time +
              ' · ' +
              x.author +
              ' · ' +
              x.why +
              '\n' +
              x.changes.map((c) => c.side + ' ' + c.label + '　' + c.before + ' → ' + c.after).join('\n')
            );
          })
          .join('\n');
      changed.push([label + '（各自独有）', only(left, right) || '无', only(right, left) || '无']);
    }
    if (!changed.length) continue;
    comparisons.push({ name, sides, changed });
    total += changed.length;
    blocks.push(`<details open><summary>${esc(name)} · ${!l.metric ? '新增' : !r.metric ? '移除' : changed.length + ' 处差异'}</summary>
 <div class="grid"><div>起始版　${l.links}</div><div>目标版　${r.links}</div></div>
 ${changed.map(([label, x, y]) => `<div class="delta"><b>${esc(label)}</b><div class="grid"><div>${displayField(x)}</div><div>${displayField(y)}</div></div></div>`).join('')}</details>`);
  }
  const controls = [];
  if (!sameData(a.receipts, b.receipts)) controls.push('已合并项目包记录不同');
  if (!sameData(a.checkpoints, b.checkpoints)) controls.push('共同导出版本记录不同');
  if (a.parsed[a.current].name !== b.parsed[b.current].name) controls.push('上次查看的指标不同');
  return {
    comparisons,
    controls,
    summary: blocks.length + ' 项指标 · ' + total + ' 处差异',
    html:
      blocks.join('') +
      (blocks.length ? '' : '<p>两个版本的指标和复核内容一致。</p>') +
      (controls.length ? '<p class="muted">' + controls.join('，') + '。</p>' : ''),
  };
}
function displayVersion() {
  const key = $('fromVersion').value,
    target = $('toVersion').value;
  const state = getStateAt(key);
  for (const button of $('timeList').children)
    button.setAttribute('aria-current', String(button.dataset.key === key));
  for (const o of $('toVersion').options) o.disabled = o.value === key;
  if (key === target) $('toVersion').value = '';
  const diff = target && target !== key ? versionDifferences(key, target) : null;
  $('diffExports').hidden = !diff;
  $('timeSummary').textContent = diff
    ? diff.summary
    : progressOf(state) + ' · ' + state.parsed[state.current].name;
  $('timeContent').innerHTML = diff ? diff.html : inspectVersion(key);
  $('timeContent').scrollTop = 0;
  $('restoreVersion').hidden = key === workingKey;
  $('restoreVersion').textContent = key === workingKey ? '' : '恢复到 V' + (Number(key) + 1);
}
$('historyBtn').onclick = () => {
  $('historyPair').textContent = historyEntry().names.join(' / ');
  $('snapshotName').value = '';
  $('timeStatus').textContent = historyEntry().timeline?.length
    ? '选择历史版本查看内容，再选对比目标查看差异。'
    : '暂无历史版本。可以手动保存，合并前后也会自动保存。';
  listVersions();
  $('timelineDialog').showModal();
};
$('timeList').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('fromVersion').value = b.dataset.key;
  $('toVersion').value = '';
  displayVersion();
};
$('fromVersion').onchange = $('toVersion').onchange = displayVersion;
$('historyClose').onclick = () => $('timelineDialog').close();
$('timeContent').onclick = (e) => {
  const btn = e.target.closest('[data-version-link]');
  if (!btn) return;
  const [key, index, i, original, branch] = btn.dataset.versionLink.split(':');
  const metric = getStateAt(key).parsed[index];
  const pick = branch === '' ? metric : metric.versions[branch];
  const raw = pick.raw ? pick.raw[i] : (metric.original || metric).s[i];
  openEvidence(metric.name, i, original === '1' ? raw : pick.s[i], raw);
};
function lockHistory(on) {
  setBusy(on);
  for (const node of document.querySelectorAll(
    '#timelineDialog button,#timelineDialog select,#confirmRollback button',
  ))
    node.disabled = on;
}
$('timelineDialog').oncancel = $('confirmRollback').oncancel = (e) => {
  if (busy) e.preventDefault();
};
$('snapshotForm').onsubmit = async (e) => {
  e.preventDefault();
  const title = $('snapshotName').value.trim(),
    entry = historyEntry();
  if (!title || busy) return;
  lockHistory(true);
  try {
    const timeline = [...(entry.timeline || []), snapshot(entry, title)];
    await commitVersion(entry, { ...entry, timeline });
    listVersions(String(timeline.length - 1));
    $('snapshotName').value = '';
    $('timeStatus').textContent = '已保存 V' + timeline.length + ' · ' + title;
  } catch (err) {
    $('timeStatus').textContent = '未保存。' + err.message;
  } finally {
    lockHistory(false);
  }
};
$('restoreVersion').onclick = () => {
  const key = $('fromVersion').value;
  if (key === workingKey || busy) return;
  $('rollbackTarget').textContent =
    '即将恢复 ' + versionTitle(key) + '。' + versionDifferences(workingKey, key).summary + '。';
  $('confirmRollback').showModal();
};
$('rollbackCancel').onclick = () => $('confirmRollback').close();
$('rollbackGo').onclick = async () => {
  const key = $('fromVersion').value,
    entry = historyEntry();
  if (key === workingKey || busy) return;
  lockHistory(true);
  try {
    const update = { ...entry, ...structuredClone(reviewState(getStateAt(key))) };
    const target = 'V' + (Number(key) + 1);
    recordTransition(entry, update, '恢复', target);
    validateProject(
      update,
      documents.map((doc) => doc.doc.numPages),
    );
    await commitVersion(entry, update);
    parsed = entry.parsed;
    sessionNotes = entry.notes;
    current = entry.current;
    $('search').value = '';
    render();
    $('confirmRollback').close();
    $('timelineDialog').close();
    $('progress').textContent =
      '已恢复到 ' + target + '。恢复前的状态保存在 V' + (entry.timeline.length - 1) + '。';
    message('版本已恢复并保存到本机');
  } catch (err) {
    $('confirmRollback').close();
    $('timeStatus').textContent = '恢复失败，当前项目未改变。' + err.message;
  } finally {
    lockHistory(false);
  }
};
