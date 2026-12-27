// A checkpoint represents the exact editable fields shared at export, not a
// timestamp. A later return can share a different base with each reviewer.
const reviewFields = [0, 1]
  .flatMap((i) =>
    Object.entries(editable).map(([field, label]) => ({
      key: i + field,
      side: sideName(i),
      i,
      field,
      label,
    })),
  )
  .concat([
    { key: 'verdict', label: '范围判断', side: '两侧' },
    { key: 'text', label: '复核笔记', side: '两侧' },
    { key: 'done', label: '复核状态', side: '两侧' },
  ]);
const sameData = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function reviewRow(m, note) {
  const row = {
    text: note?.text || '',
    done: note?.done ? '已复核' : '待复核',
    verdict: m.override || '自动判断',
  };
  for (const f of reviewFields) if (f.field) row[f.key] = m.s[f.i][f.field];
  return row;
}
function snapshotRows(entry) {
  return Object.fromEntries(entry.parsed.map((m, i) => [m.name, reviewRow(m, entry.notes[i])]));
}
function combineUnique(first = [], second = [], key = JSON.stringify) {
  const seen = new Set();
  return [...first, ...second].filter((item) => {
    const id = key(item);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
async function commitVersion(entry, update) {
  let stale = false;
  await transaction(['reviews'], 'readwrite', (store) => {
    const records = store('reviews'),
      req = records.get(entry.id);
    req.onsuccess = () => {
      const saved = req.result;
      if (
        !saved ||
        saved.writeId !== entry.writeId ||
        !['parsed', 'notes', 'checkpoints', 'receipts', 'timeline'].every((k) => sameData(saved[k], entry[k]))
      ) {
        stale = true;
        return;
      }
      update.writeId = crypto.randomUUID();
      records.put(update, entry.id);
    };
  });
  if (stale) throw Error('项目已在其他窗口变化，请刷新后再试。');
  Object.assign(entry, update);
}
async function markSharedVersion(entry, record) {
  const rows = snapshotRows(record),
    prior = entry.checkpoints || [];
  if (sameData(prior.at(-1)?.rows, rows)) return;
  record.checkpoints = [...prior, { id: crypto.randomUUID(), rows }];
  await commitVersion(entry, { ...entry, checkpoints: record.checkpoints });
}
function evidenceLinks(s, raw, prefix) {
  return s
    .map(
      (hit, i) =>
        `<button data-proof="${prefix}:${i}:current">${sideName(i)} · 第 ${hit.page} 页</button>` +
        (hit.page !== raw[i].page
          ? `<button data-proof="${prefix}:${i}:raw">${sideName(i)} 原识别页 ${raw[i].page}</button>`
          : ''),
    )
    .join('');
}
function versionArchive(m) {
  if (!m.versions?.length) return '';
  return `<details class="box evidence"><summary>合并前的笔记与原文 · ${m.versions.length} 个版本</summary>${m.versions
    .map(
      (v, k) =>
        `<section><b>${esc(v.label)} · ${v.done ? '已复核' : '待复核'}</b>　<small>${esc(new Date(v.at).toLocaleString())}</small>
<p>${esc(v.text) || '（无笔记）'}</p><small>${esc(v.scope)} · ${esc(v.reason)}</small>
${v.s.map((s, i) => `<p>${sideName(i)}　${esc(s.value)} ${esc(s.unit)} · ${esc(s.date)} · ${esc(s.quote)} · ${esc(s.scope)}</p>`).join('')}
${evidenceLinks(v.s, v.raw, 'archive:' + k)}</section>`,
    )
    .reverse()
    .join('')}</details>`;
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-proof]');
  if (!button) return;
  const [type, k, index, which] = button.dataset.proof.split(':'),
    i = +index;
  const archive = type === 'archive';
  const metric = archive ? parsed[current] : mergeTask.plans[k][type];
  const version = archive ? metric.versions[k] : metric;
  const raw = (archive ? version.raw : (metric.original || metric).s)[i];
  openEvidence(metric.name, i, which === 'raw' ? raw : version.s[i], raw);
});
function normalizedMetric(metric, names) {
  const copy = structuredClone(metric);
  function rename(sides) {
    sides.forEach((s, i) => {
      s.org = s.url = names[i];
    });
  }
  rename(copy.s);
  if (copy.original) rename(copy.original.s);
  for (const v of copy.versions || []) {
    rename(v.s);
    rename(v.raw);
  }
  return copy;
}
async function compareProject(remote, fileName) {
  const local = entries.find((x) => x.id === activeId);
  const buffers = await read('reports', activeId);
  for (let i = 0; i < 2; i++) {
    ensureProject(
      remote.counts[i] === documents[i].doc.numPages &&
        (await checksum(buffers[i])) === (await checksum(remote.buffers[i])),
      '报告 ' + sideName(i) + ' 的 PDF 与本机不一致，请检查项目和 A/B 顺序。',
    );
  }
  const other = remote.entry;
  const digest = await checksum(jsonBytes([other.parsed, other.notes]));
  ensureProject(!local.receipts?.includes(digest), '这个版本已经合并过，无需再次合并。');
  // Only match a shared ID with the same contents. Legacy packages never
  // silently replace a divergent local value.
  const common = (other.checkpoints || [])
    .slice()
    .reverse()
    .find((c) => local.checkpoints?.some((x) => x.id === c.id && sameData(c.rows, x.rows)));
  const plans = [];
  for (const [j, metric] of other.parsed.entries()) {
    const incoming = normalizedMetric(metric, local.names);
    const index = parsed.findIndex((m) => m.name === incoming.name);
    const mine = parsed[index],
      remoteNote = other.notes[j] || {},
      localNote = sessionNotes[index] || {};
    const plan = { name: metric.name, index, mine, incoming, localNote, remoteNote, diffs: [] };
    if (!mine) {
      plans.push(plan);
      continue;
    }
    const base = common?.rows[metric.name],
      lhs = reviewRow(mine, localNote),
      rhs = reviewRow(incoming, remoteNote);
    for (const field of reviewFields) {
      const key = field.key,
        left = lhs[key],
        right = rhs[key];
      if (left === right) continue;
      const original = base?.[key];
      let choice = left === original ? 'incoming' : right === original ? 'mine' : '';
      plan.diffs.push({ ...field, left, right, original, choice, conflict: !choice });
    }
    plan.history = combineUnique(mine.history, incoming.history);
    plan.versions = combineUnique(mine.versions, incoming.versions, (v) => v.id);
    plan.newHistory = plan.history.length - (mine.history?.length || 0);
    plan.newLocation = !sameData((mine.original || mine).s, (incoming.original || incoming).s);
    if (
      plan.diffs.length ||
      plan.newHistory ||
      plan.newLocation ||
      plan.versions.length > (mine.versions?.length || 0)
    )
      plans.push(plan);
  }
  return { id: activeId, plans, common, other, digest, fileName };
}
function describeChanges(plan, k) {
  if (!plan.mine)
    return `<details open><summary>${esc(plan.name)} · 回传新增指标</summary>${evidenceLinks(plan.incoming.s, (plan.incoming.original || plan.incoming).s, 'incoming:' + k)}</details>`;
  const conflicts = plan.diffs.filter((d) => d.conflict).length;
  const headers = ['mine', 'incoming']
    .map((type, i) => {
      const m = plan[type];
      return `<div><b>${i ? '回传' : '本机'}</b>　${evidenceLinks(m.s, (m.original || m).s, type + ':' + k)}</div>`;
    })
    .join('');
  return `<details open><summary>${esc(plan.name)} · ${plan.diffs.length} 处差异 · ${conflicts} 处冲突 · 新增 ${plan.newHistory} 条修订</summary><div class="grid">${headers}</div>
 ${plan.newLocation ? '<p>双方原始识别或定位不同。合并后可分别查看两版原文。</p>' : ''}
 ${plan.diffs
   .map(
     (d, n) => `<div class="delta ${d.conflict ? 'conflict' : ''}">
 <div class="row"><b>${d.side} · ${d.label}${d.conflict ? '　冲突' : ''}</b>
 <select aria-label="${esc(plan.name + ' ' + d.side + ' ' + d.label)}" data-plan="${k}" data-field="${n}">
 ${d.conflict ? '<option value="">请选择版本</option>' : ''}
 <option value="mine" ${d.choice === 'mine' ? 'selected' : ''}>保留本机</option>
 <option value="incoming" ${d.choice === 'incoming' ? 'selected' : ''}>采用回传</option>
 ${d.key === 'text' ? '<option value="both">两份笔记并列</option>' : ''}</select></div>
 <div class="grid"><div>本机　${esc(d.left) || '（空）'}</div><div>回传　${esc(d.right) || '（空）'}</div></div>
 ${d.original === undefined ? '' : `<small>共同版本　${esc(d.original) || '（空）'}</small>`}</div>`,
   )
   .join('')}
 </details>`;
}
function freezeEvidence(m, note, label, at) {
  return {
    id: crypto.randomUUID(),
    at,
    label,
    text: note.text || '',
    done: !!note.done,
    scope: m.scope,
    reason: m.reason,
    s: m.s,
    raw: (m.original || m).s,
  };
}
function resolvePlan(plan, label, at) {
  const { mine, incoming, localNote, remoteNote } = plan;
  if (!mine)
    return { metric: incoming, note: remoteNote.done === undefined ? { text: '', done: false } : remoteNote };
  const s = structuredClone(mine.s),
    note = { text: localNote.text || '', done: !!localNote.done };
  let override = mine.override || '',
    why = mine.overrideReason;
  const changes = [];
  for (const d of plan.diffs) {
    ensureProject(d.choice, '请先处理所有冲突。');
    const selected = d.choice === 'mine' ? d.left : d.right;
    const picked =
      d.choice === 'both' ? '【本机】\n' + d.left + '\n\n【' + label + '】\n' + d.right : selected;
    if (d.field) s[d.i][d.field] = picked;
    else if (d.key === 'text') note.text = picked;
    else if (d.key === 'done') note.done = picked === '已复核';
    else {
      override = picked === '自动判断' ? '' : picked;
      why = d.choice === 'mine' ? mine.overrideReason : incoming.overrideReason;
    }
    changes.push({
      side: d.side,
      label:
        d.label + (d.choice === 'mine' ? '（保留本机）' : d.choice === 'both' ? '（并列）' : '（采用回传）'),
      before: d.left,
      after: picked,
    });
  }
  const next = revisedMetric(mine, s, override, why || '项目合并');
  // Approval belongs to a specific set of values, not just the metric name.
  const matches = (m) => sameData(m.s, s) && (m.override || '') === override;
  const approvedBy = [localNote, remoteNote].find(
    (n, i) => n.done && matches(i ? incoming : mine),
  );
  const resetApproval = note.done && !approvedBy;
  if (resetApproval) {
    note.done = false;
    changes.push({ side: '两侧', label: '组合后的复核状态', before: '已复核', after: '待复核' });
  }
  next.versions = [
    ...plan.versions,
    freezeEvidence(mine, localNote, '本机 · 合并前', at),
    freezeEvidence(incoming, remoteNote, label, at),
  ];
  if (!changes.length)
    changes.push({
      side: '两侧',
      label: '合并前版本数',
      before: mine.versions?.length || 0,
      after: next.versions.length,
    });
  next.history = [
    ...plan.history,
    {
      at,
      source: '项目合并',
      author: '本机',
      why: '合并 ' + label + '，双方笔记和定位见合并前版本。',
      changes,
    },
  ];
  for (const field of ['text', 'done']) {
    if (field === 'done' && resetApproval) continue;
    const source = field === 'done' && note.done
      ? approvedBy
      : [localNote, remoteNote].find((n) => note[field] === n[field]);
    if (source?.edits?.[field]) (note.edits ??= {})[field] = source.edits[field];
  }
  return { metric: next, note };
}
let mergeTask,
  mergeTicket = 0;
function refreshDecisionCount() {
  const pending = mergeTask.plans.flatMap((p) => p.diffs).filter((d) => !d.choice).length;
  $('remaining').textContent = pending
    ? '还有 ' + pending + ' 处冲突待选择'
    : '所有差异均已选择，双方笔记与原文将分别留存。';
  $('mergeApply').disabled = !!pending;
}
$('mergeProject').onclick = () => {
  $('mergePair').textContent = parsed[0].s.map((h) => h.org).join(' / ');
  $('mergeFile').value =
    $('reviewer').value =
    $('mergeList').textContent =
    $('mergeMessage').textContent =
      '';
  $('mergeBar').hidden = true;
  $('mergeDialog').showModal();
};
$('mergeCancel').onclick = () => $('mergeDialog').close();
$('mergeDialog').onclose = () => {
  mergeTask = null;
  mergeTicket++;
  $('mergeFile').value = '';
};
$('mergeDialog').oncancel = (e) => {
  if (busy) e.preventDefault();
};
$('mergeFromImport').onclick = () => {
  const files = $('projectFile').files;
  const packet = transfer;
  $('projectDialog').close();
  $('mergeProject').click();
  $('mergeFile').files = files;
  showMergePreview(packet);
};
$('mergeFile').onchange = () => showMergePreview();
async function showMergePreview(packet) {
  const ticket = ++mergeTicket,
    file = $('mergeFile').files[0];
  $('mergeBar').hidden = true;
  mergeTask = null;
  $('mergeList').textContent = '';
  $('mergeMessage').textContent = '';
  if (!file) return;
  $('mergeMessage').textContent = '正在核对 PDF、共同版本和修订记录…';
  try {
    const task = await compareProject(packet || (await readProject(file)), file.name);
    if (ticket !== mergeTicket) return;
    if (!task.plans.length) {
      $('mergeMessage').textContent = '没有需要合并的差异。';
      return;
    }
    mergeTask = task;
    $('mergeList').innerHTML = task.plans.map(describeChanges).join('');
    $('mergeList').scrollTop = 0;
    const conflicts = task.plans.flatMap((p) => p.diffs).filter((d) => d.conflict).length;
    $('mergeMessage').textContent =
      task.plans.length +
      ' 项指标，' +
      conflicts +
      ' 处冲突。' +
      (task.common ? '按共同导出版本预选单方修改，可逐项调整。' : '无共同版本，需逐项确认差异。') +
      '仅当所选数据和范围判断已由一方复核，才可保留已复核状态。';
    $('mergeBar').hidden = false;
    refreshDecisionCount();
  } catch (err) {
    if (ticket === mergeTicket) $('mergeMessage').textContent = '未合并。' + err.message;
  }
}
$('mergeList').onchange = (e) => {
  const el = e.target;
  if (el.matches('select[data-plan]')) {
    mergeTask.plans[el.dataset.plan].diffs[el.dataset.field].choice = el.value;
    refreshDecisionCount();
  }
};
$('mergeApply').onclick = async () => {
  const task = mergeTask;
  if (!task || busy || activeId !== task.id) return;
  setBusy(true);
  $('mergeApply').disabled = $('mergeCancel').disabled = $('mergeFile').disabled = true;
  const label = $('reviewer').value.trim() || task.fileName,
    at = new Date().toISOString();
  try {
    const entry = entries.find((x) => x.id === activeId);
    const update = {
      ...entry,
      parsed: parsed.slice(),
      notes: { ...sessionNotes },
      checkpoints: combineUnique(entry.checkpoints, task.other.checkpoints, (c) => c.id),
      receipts: combineUnique(entry.receipts, [...(task.other.receipts || []), task.digest]),
    };
    update.current = task.plans[0].index < 0 ? parsed.length : task.plans[0].index;
    for (const plan of task.plans) {
      const i = plan.index < 0 ? update.parsed.length : plan.index;
      const { metric, note } = resolvePlan(plan, label, at);
      update.parsed[i] = metric;
      update.notes[i] = note;
    }
    recordTransition(entry, update, '合并', label);
    validateProject(
      update,
      documents.map((f) => f.doc.numPages),
    );
    await commitVersion(entry, update);
    parsed = update.parsed;
    sessionNotes = update.notes;
    current = update.current;
    $('search').value = '';
    $('mergeDialog').close();
    render();
    $('progress').textContent =
      '已合并 ' + task.plans.length + ' 项指标，可展开合并前版本查看双方笔记与原文。';
    message('合并已保存到本机，可在版本历史中恢复合并前状态。');
  } catch (err) {
    $('mergeMessage').textContent = '未合并。' + err.message;
  } finally {
    setBusy(false);
    $('mergeCancel').disabled = $('mergeFile').disabled = false;
    refreshDecisionCount();
  }
};
