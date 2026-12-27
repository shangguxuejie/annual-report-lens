const bundlePaths = ['project.json', 'A.pdf', 'B.pdf'];
const jsonBytes = (data) => new TextEncoder().encode(JSON.stringify(data));
async function checksum(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}
function ensureProject(ok, message = '项目数据格式不完整，请重新导出。') {
  if (!ok) throw Error(message);
}
const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const textValue = (x) => typeof x === 'string';
const pair = (x) => Array.isArray(x) && x.length === 2;
const validKey = (key, length) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < length;
function validateProject(entry, counts) {
  ensureProject(
    plain(entry) &&
      typeof entry.id === 'string' &&
      /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(entry.id),
  );
  ensureProject(
    Number.isFinite(entry.time) && pair(entry.names) && entry.names.every((n) => textValue(n) && n.length),
  );
  ensureProject(
    Array.isArray(entry.parsed) &&
      entry.parsed.length &&
      Number.isInteger(entry.current) &&
      entry.parsed[entry.current],
  );
  ensureProject(plain(entry.notes));
  for (const [index, note] of Object.entries(entry.notes)) {
    ensureProject(
      validKey(index, entry.parsed.length) &&
        plain(note) &&
        typeof note.done === 'boolean' &&
        (note.text === undefined || textValue(note.text)),
    );
  }
  for (const note of Object.values(entry.notes)) {
    if (note.edits !== undefined)
      ensureProject(
        plain(note.edits) &&
          Object.values(note.edits).every(
            (e) => plain(e) && textValue(e.author) && textValue(e.at) && Number.isFinite(Date.parse(e.at)),
          ),
        '复核署名或时间无效。',
      );
  }
  function validateSide(s, i) {
    ensureProject(
      plain(s) && s.org === entry.names[i] && s.url === s.org && !s.extra && Number.isFinite(s.value),
    );
    ensureProject([s.quote, s.unit, s.scope, s.date].every(textValue));
    ensureProject(Number.isInteger(s.page) && s.page >= 1 && s.page <= counts[i], 'PDF 页码与报告不符。');
    ensureProject(
      Array.isArray(s.box) &&
        s.box.length === 4 &&
        s.box.every(Number.isFinite) &&
        s.box[2] > s.box[0] &&
        s.box[3] > s.box[1],
      '原文定位坐标无效。',
    );
    if (s.frame !== undefined)
      ensureProject(pair(s.frame) && s.frame.every((x) => Number.isFinite(x) && x > 0));
  }
  const seen = new Set();
  for (const m of entry.parsed) {
    ensureProject(
      plain(m) && metrics.some(([name]) => name === m.name) && !seen.has(m.name),
      '存在重复或当前版本不支持的指标。',
    );
    seen.add(m.name);
    for (const item of m.original ? [m, m.original] : [m]) {
      ensureProject(
        item.auto === true &&
          item.en === 'PDF' &&
          item.name === m.name &&
          pair(item.s) &&
          ['时点', '期间'].includes(item.kind),
      );
      ensureProject(['同类', '不同', '待核实'].includes(item.scope) && textValue(item.reason));
      item.s.forEach(validateSide);
    }
    if (m.versions !== undefined) {
      ensureProject(Array.isArray(m.versions));
      for (const v of m.versions) {
        ensureProject(
          plain(v) &&
            [v.id, v.label, v.at, v.text, v.scope, v.reason].every(textValue) &&
            typeof v.done === 'boolean' &&
            pair(v.s) &&
            pair(v.raw),
        );
        v.s.forEach(validateSide);
        v.raw.forEach(validateSide);
      }
    }
    if (m.override)
      ensureProject(['同类', '不同', '待核实'].includes(m.override) && textValue(m.overrideReason));
    if (m.history !== undefined) {
      ensureProject(Array.isArray(m.history) && m.original);
      for (const h of m.history) {
        ensureProject(
          plain(h) &&
            [h.at, h.author, h.why].every(textValue) &&
            Number.isFinite(Date.parse(h.at)) &&
            (!h.source || textValue(h.source)) &&
            Array.isArray(h.changes),
        );
        for (const c of h.changes)
          ensureProject(
            plain(c) &&
              textValue(c.label) &&
              ['A', 'B', '两侧'].includes(c.side) &&
              [c.before, c.after].every((v) => textValue(v) || Number.isFinite(v)),
          );
      }
    }
  }
  if (entry.timeline !== undefined) {
    ensureProject(Array.isArray(entry.timeline), '版本历史格式有误。');
    const ids = new Set();
    for (const v of entry.timeline) {
      ensureProject(
        plain(v) &&
          textValue(v.id) &&
          v.id &&
          !ids.has(v.id) &&
          textValue(v.title) &&
          Number.isFinite(v.at) &&
          plain(v.state),
        '历史版本信息不完整。',
      );
      ids.add(v.id);
      const { parsed, notes, current, checkpoints, receipts } = v.state;
      validateProject(
        { id: entry.id, time: entry.time, names: entry.names, parsed, notes, current, checkpoints, receipts },
        counts,
      );
    }
  }
  if (entry.checkpoints !== undefined) {
    ensureProject(Array.isArray(entry.checkpoints));
    for (const c of entry.checkpoints)
      ensureProject(
        plain(c) &&
          textValue(c.id) &&
          plain(c.rows) &&
          Object.values(c.rows).every(
            (row) => plain(row) && Object.values(row).every((v) => textValue(v) || Number.isFinite(v)),
          ),
      );
  }
  if (entry.receipts !== undefined)
    ensureProject(Array.isArray(entry.receipts) && entry.receipts.every(textValue));
  if (entry.extracted !== undefined) {
    ensureProject(pair(entry.extracted));
    entry.extracted.forEach((hits, i) => {
      ensureProject(plain(hits));
      for (const [key, hit] of Object.entries(hits)) {
        ensureProject(validKey(key, metrics.length));
        validateSide(hit, i);
      }
    });
  }
}
async function createProject(entry) {
  // Capture unsaved in-memory corrections as well as persisted PDF bytes.
  const record = structuredClone({ ...entry, parsed, notes: sessionNotes, current });
  delete record.writeId; // Local concurrency metadata never travels with a project.
  const counts = documents.map((f) => f.doc.numPages);
  validateProject(record, counts);
  const reports = await read('reports', record.id);
  ensureProject(pair(reports), '本机原始 PDF 缺失，无法打包。');
  await markSharedVersion(entry, record);
  const parts = [jsonBytes(record), ...reports];
  const zip = new JSZip();
  const manifest = {
    format: 'report-lens',
    version: 1,
    exportedAt: new Date().toISOString(),
    pages: counts,
    files: {},
  };
  for (const [i, path] of bundlePaths.entries()) {
    const bytes = parts[i];
    manifest.files[path] = { size: bytes.byteLength, sha256: await checksum(bytes) };
    zip.file(path, bytes);
  }
  zip.file('manifest.json', jsonBytes(manifest));
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
// Packages are written without compression. Bound the total decoded size by the
// input file size so a third-party archive cannot inflate beyond that budget.
async function readProject(file) {
  let zip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw Error('无法读取 ZIP，请检查项目包是否完整。');
  }
  const paths = ['manifest.json', ...bundlePaths];
  ensureProject(
    Object.keys(zip.files).length === paths.length &&
      paths.every((p) => zip.file(p)?.unsafeOriginalName === p),
    '请选择工具导出的项目 ZIP，需包含项目数据和两份 PDF。',
  );
  let remaining = file.size;
  async function part(path) {
    const stream = zip.file(path).internalStream('uint8array');
    const chunks = [];
    return new Promise((resolve, reject) => {
      stream
        .on('data', (bytes) => {
          remaining -= bytes.byteLength;
          if (remaining < 0) {
            stream.pause();
            reject(Error('项目文件大小异常。'));
            return;
          }
          chunks.push(bytes);
        })
        .on('error', reject)
        .on('end', () => resolve(new Blob(chunks).arrayBuffer()))
        .resume();
    });
  }
  const decode = (bytes) =>
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), (key, value) => {
      ensureProject(!['__proto__', 'constructor', 'prototype'].includes(key), '不支持的项目字段。');
      return value;
    });
  const manifest = decode(await part('manifest.json'));
  ensureProject(
    manifest?.format === 'report-lens' && manifest.version === 1,
    '不支持该项目版本，请使用匹配的工具版本。',
  );
  ensureProject(
    plain(manifest.files) &&
      pair(manifest.pages) &&
      manifest.pages.every((n) => Number.isSafeInteger(n) && n > 0),
  );
  const buffers = [];
  for (const path of bundlePaths) {
    const bytes = await part(path);
    const expected = manifest.files[path];
    ensureProject(
      expected?.size === bytes.byteLength && expected.sha256 === (await checksum(bytes)),
      path + ' 校验失败，项目可能损坏或已被改动。',
    );
    buffers.push(bytes);
  }
  const entry = decode(buffers.shift());
  validateProject(entry, manifest.pages);
  return { entry, buffers, counts: manifest.pages, duplicate: !!(await read('reviews', entry.id)) };
}
async function installProject({ entry, buffers, counts, duplicate }) {
  const fresh = [];
  try {
    for (let i = 0; i < 2; i++) {
      $('projectStatus').textContent = '正在打开报告 ' + sideName(i) + '…';
      const file = new File([buffers[i]], entry.names[i], { type: 'application/pdf' });
      fresh.push(await extract(file, i, true));
      ensureProject(fresh[i].doc.numPages === counts[i], '原始 PDF 页数与项目不符。');
    }
    const copy = {
      ...entry,
      id: duplicate ? crypto.randomUUID() : entry.id,
      writeId: crypto.randomUUID(),
      importedAt: Date.now(),
    };
    if (!copy.timeline?.length) copy.timeline = [snapshot(copy, '导入时的项目状态')];
    // add() rejects an ID collision, including another tab importing during preview.
    await transaction(['reviews', 'reports', 'settings'], 'readwrite', (store) => {
      store('reviews').add(copy, copy.id);
      store('reports').add(buffers, copy.id);
      store('settings').put(copy.id, 'last');
    });
    entries.unshift(copy);
    activatePair(copy, fresh);
    $('fileA').value = $('fileB').value = '';
    $('progress').textContent =
      '已导入' + (duplicate ? '项目副本' : '项目') + '，恢复 ' + parsed.length + ' 项指标及原文定位。';
    message('已保存到本机 · 刷新可继续复核');
  } catch (e) {
    fresh.forEach((f) => f.doc.destroy());
    throw e;
  }
}
function describeProject(entry) {
  const completed = Object.values(entry.notes).filter((n) => n.done).length;
  const revisions = entry.parsed.reduce((n, m) => n + (m.history?.length || 0), 0);
  const scanned = entry.parsed.filter((m) => m.s.some((side) => side.frame)).length;
  $('projectSummary').textContent =
    'A　' +
    entry.names[0] +
    '\nB　' +
    entry.names[1] +
    '\n\n' +
    entry.parsed.length +
    ' 项指标，含 OCR 的指标 ' +
    scanned +
    ' 项 · 已复核 ' +
    completed +
    ' 项 · 修订 ' +
    revisions +
    ' 次';
}
let transfer,
  projectTicket = 0;
function projectMessage(text, error = false) {
  $('projectStatus').style.color = error ? '#982e18' : '';
  $('projectStatus').textContent = text;
}
function projectDialog(exporting) {
  const entry = exporting ? entries.find((e) => e.id === activeId) : null;
  transfer = entry ? { exporting: true, entry } : null;
  $('projectTitle').textContent = exporting ? '打包导出当前项目' : '导入研究项目';
  $('projectHelp').textContent = exporting
    ? '未加密的 ZIP 包含两份完整 PDF、解析和 OCR 结果、原文坐标、全部历史版本（含已回滚内容）、双方笔记和修订历史。分享前请确认可以提供这些内容。'
    : '选择研究者分享的项目 ZIP，无需解压。仅导入可信来源的项目，现有记录会保留。';
  $('projectPicker').hidden = exporting;
  $('projectPicker').style.display = exporting ? 'none' : 'block';
  $('projectFile').value = '';
  $('projectSummary').style.whiteSpace = 'pre-wrap';
  $('projectSummary').textContent = '';
  if (entry) describeProject(entry);
  $('mergeFromImport').hidden = true;
  $('projectGo').hidden = !entry;
  $('projectGo').textContent = exporting ? '下载项目 ZIP' : '确认导入';
  projectMessage('');
  $('projectDialog').showModal();
}
$('openProject').onclick = () => projectDialog(false);
$('packProject').onclick = () => projectDialog(true);
$('projectClose').onclick = () => $('projectDialog').close();
$('projectDialog').oncancel = (e) => {
  if (busy) e.preventDefault();
};
$('projectDialog').onclose = () => {
  transfer = null;
  projectTicket++;
  $('projectFile').value = '';
};
$('projectFile').onchange = async () => {
  const ticket = ++projectTicket,
    file = $('projectFile').files[0];
  transfer = null;
  $('projectSummary').textContent = '';
  $('mergeFromImport').hidden = true;
  $('projectGo').hidden = true;
  if (!file) return;
  projectMessage('正在校验项目内容…');
  try {
    const result = await readProject(file);
    if (ticket !== projectTicket) return;
    describeProject(result.entry);
    transfer = result;
    $('projectGo').textContent = result.duplicate ? '导入为副本' : '确认导入';
    $('mergeFromImport').hidden = !automatic || !activeId;
    $('projectGo').hidden = false;
    projectMessage(result.duplicate ? '本机已有此项目，将另存副本。' : '文件校验通过，确认后保存到本机。');
  } catch (err) {
    if (ticket === projectTicket) projectMessage('未导入。' + err.message, true);
  }
};
$('projectGo').onclick = async () => {
  const task = transfer;
  if (!task || busy) return;
  setBusy(true);
  $('mergeFromImport').disabled =
    $('projectClose').disabled =
    $('projectFile').disabled =
    $('projectGo').disabled =
      true;
  const previous = $('progress').textContent;
  try {
    if (task.exporting) {
      projectMessage('正在打包…');
      const url = URL.createObjectURL(await createProject(task.entry));
      const link = document.createElement('a');
      link.href = url;
      link.download =
        'ReportLens_' +
        task.entry.id.slice(0, 8) +
        '_' +
        new Date().toISOString().slice(0, 19).replaceAll(':', '-') +
        '.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } else await installProject(task);
    $('projectDialog').close();
  } catch (err) {
    $('progress').textContent = previous;
    projectMessage(
      '操作失败。' + (err.name === 'QuotaExceededError' ? '本机存储空间不足。' : err.message),
      true,
    );
  } finally {
    $('mergeFromImport').disabled =
      $('projectClose').disabled =
      $('projectFile').disabled =
      $('projectGo').disabled =
        false;
    setBusy(false);
  }
};
