let db,
  activeId = null,
  entries = [],
  busy = false;
const dbMessage = '本机存储不可用或空间不足，请导出 CSV。';
function setBusy(on) {
  busy = on;
  $('importXlsx').disabled = on;
  $('historyBtn').disabled =
    $('mergeProject').disabled =
    $('openProject').disabled =
    $('packProject').disabled =
      on;
  if ($('correct')) $('correct').disabled = on;
  for (const key of ['parse', 'archive', 'removePair', 'fileA', 'fileB', 'ocrMode']) $(key).disabled = on;
}
function database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('report-lens-local-v1', 1);
    req.onupgradeneeded = () => {
      for (const name of ['reports', 'reviews', 'settings']) req.result.createObjectStore(name);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
// Keep reviews separate so typing never serializes or rewrites the PDF bytes.
function transaction(stores, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    tx.onabort = () => reject(tx.error);
    tx.onerror = () => reject(tx.error);
    const request = run((name) => tx.objectStore(name));
    tx.oncomplete = () => resolve(request?.result);
  });
}
function read(store, key) {
  return transaction([store], 'readonly', (s) => (key === undefined ? s(store).getAll() : s(store).get(key)));
}
function showEntries() {
  const archive = $('archive');
  archive.replaceChildren(new Option('打开本机对读记录…', ''));
  for (const entry of entries) {
    const opt = new Option(
      (entry.importedAt ? '[导入] ' : '') +
        new Date(entry.importedAt || entry.time).toLocaleString() +
        ' · ' +
        entry.names.join(' / '),
      entry.id,
    );
    archive.add(opt);
  }
  archive.hidden = !entries.length;
  archive.value = activeId || '';
  $('historyBtn').hidden =
    $('mergeProject').hidden =
    $('packProject').hidden =
    $('removePair').hidden =
      !activeId || !automatic;
}
function message(text) {
  $('storageStatus').textContent = text;
  if (automatic) $('saved').textContent = text;
}
async function storePair(files) {
  try {
    const id = crypto.randomUUID();
    const buffers = await Promise.all(files.map((f) => f.arrayBuffer()));
    const entry = {
      id,
      writeId: crypto.randomUUID(),
      time: Date.now(),
      names: files.map((f) => f.name),
      extracted: structuredClone(documents.map((f) => f.hits)),
      parsed,
      notes: sessionNotes,
      current,
    };
    entry.timeline = [snapshot(entry, '初始解析')];
    await transaction(['reports', 'reviews', 'settings'], 'readwrite', (s) => {
      s('reports').put(buffers, id);
      s('reviews').put(entry, id);
      s('settings').put(id, 'last');
    });
    entries.unshift(entry);
    activeId = id;
    showEntries();
    saveReview();
  } catch {
    showEntries();
    message(dbMessage);
  }
}
// Only the latest outstanding save may announce success. A fast reload
// before IndexedDB commits can otherwise silently drop the last keystroke.
const pendingSaves = new Map();
function warnPendingSave(event) {
  event.preventDefault();
  event.returnValue = true;
}
async function saveReview(positionOnly = false) {
  const entry = entries.find((e) => e.id === activeId);
  if (!entry) {
    message(dbMessage);
    return;
  }
  entry.parsed = parsed;
  entry.notes = sessionNotes;
  entry.current = current;
  const writeId = crypto.randomUUID();
  pendingSaves.set(entry, writeId);
  addEventListener('beforeunload', warnPendingSave);
  const latest = () => pendingSaves.get(entry) === writeId && entry.id === activeId;
  try {
    // A timeline can stay unchanged through many autosaves. Check the last
    // committed write inside the same read/write transaction, even for old
    // projects whose initial writeId is undefined.
    let stale = false;
    await transaction(['reviews'], 'readwrite', (s) => {
      const store = s('reviews'),
        request = store.get(entry.id);
      request.onsuccess = () => {
        if (!request.result || request.result.writeId !== entry.writeId) {
          stale = true;
          return;
        }
        // Navigation must never write the tab's cached notes or revision history.
        const next = positionOnly ? { ...request.result, current: entry.current } : { ...entry, writeId };
        store.put(next, entry.id);
      };
    });
    if (stale) {
      if (latest()) message('其他窗口已更新项目，本页未保存。请先复制草稿，刷新后继续。');
      return;
    }
    if (!positionOnly) entry.writeId = writeId;
    if (latest()) message('已保存到本机 · 刷新可继续复核');
  } catch {
    if (latest()) message(dbMessage);
  } finally {
    if (pendingSaves.get(entry) === writeId) pendingSaves.delete(entry);
    if (!pendingSaves.size) removeEventListener('beforeunload', warnPendingSave);
  }
}
function activatePair(entry, fresh) {
  source = null;
  $('paper').replaceChildren();
  documents.forEach((f) => f.doc.destroy());
  documents = fresh;
  activeId = entry.id;
  parsed = entry.parsed;
  sessionNotes = entry.notes;
  switchMode(true);
  current = entry.current;
  render();
}
async function loadPair(id) {
  const entry = entries.find((e) => e.id === id);
  if (!entry) return;
  setBusy(true);
  $('progress').textContent = '正在恢复本机记录…';
  const fresh = [];
  try {
    const buffers = await read('reports', id);
    for (let i = 0; i < 2; i++) {
      const file = new File([buffers[i]], entry.names[i], { type: 'application/pdf' });
      fresh.push(await extract(file, i, true));
    }
    await transaction(['settings'], 'readwrite', (s) => s('settings').put(id, 'last'));
    activatePair(entry, fresh);
    $('progress').textContent = '已恢复 ' + parsed.length + ' 项指标及复核笔记。';
    message('已保存到本机 · 刷新可继续复核');
  } catch {
    fresh.forEach((f) => f.doc.destroy());
    $('progress').textContent = '无法恢复此记录，请重新选择原始 PDF。';
  } finally {
    setBusy(false);
    showEntries();
  }
}
$('archive').onchange = () => {
  if ($('archive').value) loadPair($('archive').value);
  else showEntries();
};
$('removePair').onclick = async () => {
  if (
    !activeId ||
    !confirm('删除当前记录的两份本机 PDF 副本、解析结果、全部笔记和版本历史？原始文件不受影响。')
  )
    return;
  setBusy(true);
  try {
    await transaction(['reports', 'reviews', 'settings'], 'readwrite', (s) => {
      s('reports').delete(activeId);
      s('reviews').delete(activeId);
      s('settings').delete('last');
    });
    entries = entries.filter((e) => e.id !== activeId);
    documents.forEach((f) => f.doc.destroy());
    documents = [];
    parsed = [];
    sessionNotes = {};
    activeId = null;
    source = null;
    $('paper').replaceChildren();
    $('fileA').value = $('fileB').value = '';
    switchMode(false);
    showEntries();
    $('progress').textContent = '已删除此记录。';
    message('');
  } catch {
    message('删除失败，请重试。');
  } finally {
    setBusy(false);
  }
};
async function restoreLibrary() {
  setBusy(true);
  try {
    db = await database();
    entries = (await read('reviews')).sort((a, b) => (b.importedAt || b.time) - (a.importedAt || a.time));
    showEntries();
    const id = await read('settings', 'last');
    if (id) await loadPair(id);
  } catch {
    message(dbMessage);
  } finally {
    setBusy(false);
  }
}
