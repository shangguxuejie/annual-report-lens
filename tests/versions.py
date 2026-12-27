"""Run after tests/merge.py. Verify real project rollback in isolated offline profiles."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from zipfile import ZipFile
import json

root = Path('.work')
errors = []


def profile(browser, path):
    p = browser.new_context(offline=True, viewport={'width': 1380, 'height': 900}).new_page()
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(5000)
    p.goto(Path('index.html').resolve().as_uri())
    p.click('#openProject')
    p.set_input_files('#projectFile', path)
    p.click('#projectGo')
    p.wait_for_function('!busy && automatic')
    return p


def merge(p, name):
    p.click('#mergeProject')
    p.set_input_files('#mergeFile', root / name)
    p.wait_for_selector('#mergeList select')
    for select in p.locator('#mergeList select').all():
        if not select.input_value():
            select.select_option('incoming')
    p.click('#mergeApply')
    p.wait_for_function('!busy')
    assert not p.is_visible('#mergeDialog'), (p.inner_text('#mergeMessage'),errors)


def state(p):
    return p.evaluate('reviewState(historyEntry())')


def restore(p, key):
    p.select_option('#fromVersion', str(key))
    p.click('#restoreVersion')
    p.click('#rollbackGo')
    p.wait_for_function('!busy')
    assert not p.is_visible('#timelineDialog'), (p.inner_text('#timeStatus'), errors)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    p = profile(browser, root/'base.zip')
    p.fill('#memo','回滚测试')
    p.click('#historyBtn')
    p.fill('#snapshotName','初审完成')
    p.click('#snapshotForm button')
    p.wait_for_function("document.querySelector('#timeStatus').innerText.includes('已保存')")
    n = p.evaluate('historyEntry().timeline.length')
    p.click('#historyClose')
    before = state(p)
    merge(p,'B.zip')
    first = state(p)
    assert first['parsed'][0]['s'][0]['value']==103
    assert p.evaluate('historyEntry().timeline.at(-2).state')==before
    assert p.evaluate('historyEntry().timeline.at(-1).state')==first
    merge(p,'C.zip')
    second = state(p)
    assert second['parsed'][0]['s'][1]['date']=='2024-01-01'
    assert p.evaluate('historyEntry().timeline.length')==n+4
    p.click('#historyBtn')
    p.select_option('#fromVersion',str(n))
    p.select_option('#toVersion',str(n+3))
    diff = p.inner_text('#timeContent')
    assert all(x in diff for x in ('回滚测试','103','回传笔记','2024-01-01','复核状态','PDF 页码')), diff
    p.screenshot(path=root/'versions.png')
    p.locator('#timeContent [data-version-link$=":0:1:"]').first.click()
    p.wait_for_selector('#paper canvas')
    assert p.inner_text('#pageinfo').startswith('163 /')
    p.keyboard.press('Escape')
    p.click('#restoreVersion')
    p.click('#rollbackCancel')
    assert state(p)==second
    restore(p,n)
    assert state(p)==before
    p.reload()
    p.wait_for_function('!busy&&automatic')
    assert state(p)==before
    assert p.evaluate('historyEntry().timeline.at(-2).state')==second
    p.click('#historyBtn')
    restore(p,n+4)
    assert state(p)==second
    p.click('#historyBtn')
    restore(p,n)
    merge(p,'B.zip')
    assert state(p)['parsed'][0]['s'][0]['value']==103
    p.click('#packProject')
    with p.expect_download() as dl:
        p.click('#projectGo')
    file=root/'timeline.zip'
    dl.value.save_as(file)
    with ZipFile(file) as z:
        assert len(z.namelist())==4
        timeline=json.loads(z.read('project.json'))['timeline']
        assert all('timeline' not in v['state'] for v in timeline)
    q=profile(browser,file)
    assert q.evaluate('historyEntry().timeline')==timeline
    q.click('#historyBtn')
    restore(q,n)
    assert state(q)==before
    # A stale tab must not overwrite newly committed history.
    stale=q.context.new_page()
    stale.goto(Path('index.html').resolve().as_uri())
    stale.wait_for_function('!busy&&automatic')
    q.click('#historyBtn')
    q.fill('#snapshotName','新窗口保存')
    q.click('#snapshotForm button')
    q.wait_for_function("document.querySelector('#timeStatus').innerText.includes('已保存')")
    stale.fill('#memo','不应覆盖')
    stale.wait_for_function("document.querySelector('#saved').innerText.includes('刷新后继续')")
    q.reload()
    q.wait_for_function('!busy&&automatic')
    assert q.evaluate("historyEntry().timeline.at(-1).title==='新窗口保存'")
    assert state(q)==before
    assert not errors,errors
    print('PASS manual snapshots, two merges, diff, cancel, rollback, undo, remerge, ZIP transfer')
