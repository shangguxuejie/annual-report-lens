"""Run after tests/projects.py (provides scanproject.zip). Simulate three offline reviewers with separate storage."""
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright
import hashlib
import json

root = Path('.work')
errors = []


def profile(browser):
    p=browser.new_page(offline=True)
    p.on('pageerror',lambda e: errors.append(str(e)))
    p.set_default_timeout(7000)
    p.goto(Path('index.html').resolve().as_uri())
    p.wait_for_function('!busy')
    return p


def export(p, filename):
    p.click('#packProject')
    with p.expect_download() as download:
        p.click('#projectGo')
    path=root/(filename+'.zip')
    download.value.save_as(path)
    return path


def load(p, path):
    p.click('#openProject')
    p.set_input_files('#projectFile',path)
    p.click('#projectGo')
    p.wait_for_function('!busy&&automatic')


def edit(p, who, **fields):
    p.click('#correct')
    for key,val in fields.items():
        p.fill('[name="'+key+'"]',val)
    p.fill('#why',who+' 核对原表')
    p.fill('#author',who)
    p.click('#commitEdit')
    p.wait_for_function("document.querySelector('#saved').textContent.includes('已保存')")


def preview(p,path):
    p.click('#mergeProject')
    p.set_input_files('#mergeFile',path)
    p.wait_for_function("document.querySelector('#mergeMessage').innerText.length>0 && !document.querySelector('#mergeMessage').innerText.includes('正在核对')")
    return p.inner_text('#mergeMessage')


def apply(p):
    p.click('#mergeApply')
    p.wait_for_function('!busy')
    assert not p.is_visible('#mergeDialog'),(p.inner_text('#mergeMessage'),errors)


with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome')
    a,b,c=[profile(browser) for i in range(3)]
    for key,name in zip('AB',['0.pdf','1.pdf']):
        a.set_input_files('#file'+key,root/name)
    a.click('#parse')
    a.wait_for_function('!busy',timeout=90000)
    edit(a,'初始',**{'0value':'101'})
    a.fill('#memo','原始笔记')
    base=export(a,'base')
    for p in (b,c):
        load(p,base)
    edit(a,'甲',**{'0value':'102','1value':'15','0page':'165'})
    a.fill('#memo','本机笔记')
    edit(b,'乙',**{'0value':'103','0page':'164','1unit':'元'})
    b.fill('#memo','回传笔记')
    b.locator('#list button').nth(1).click()
    b.fill('#memo','单方修改')
    b.check('#done')
    outgoing=export(b,'B')
    edit(c,'丙',**{'1date':'2024-01-01'})
    second=export(c,'C')
    msg=preview(a,outgoing)
    print(msg)
    assert '3 处冲突' in msg and a.is_disabled('#mergeApply'),errors
    a.click('#mergeCancel')
    assert a.evaluate("parsed[0].s[0].value===102 && !parsed[0].versions")
    a.click('#openProject')
    a.set_input_files('#projectFile',outgoing)
    a.click('#mergeFromImport')
    a.wait_for_selector('#mergeList select')
    a.fill('#reviewer','乙')
    a.click('[data-proof="incoming:0:0:raw"]')
    a.wait_for_selector('#paper canvas')
    assert a.inner_text('#pageinfo').startswith('163 /')
    a.keyboard.press('Escape')
    for key,val in [('A 数值','incoming'),('A PDF 页码','mine'),('两侧 复核笔记','both')]:
        a.select_option('[aria-label="营业收入 '+key+'"]',val)
    apply(a)
    a.reload()
    a.wait_for_function('!busy&&automatic')
    data=a.evaluate('parsed[0]')
    assert data['s'][0]['value']==103 and data['s'][0]['page']==165
    assert data['s'][1]['value']==15 and data['s'][1]['unit']=='元'
    assert data['original']['s'][0]['value']==809944
    assert [h['author'] for h in data['history']]==['初始','甲','乙','本机']
    assert a.evaluate("sessionNotes[1].done && sessionNotes[1].text==='单方修改'")
    assert '回传笔记' in a.input_value('#memo') and '本机笔记' in a.input_value('#memo')
    a.click('.evidence summary')
    for key,num in [('0:0:current',165),('1:0:current',164),('1:0:raw',163)]:
        a.click('[data-proof="archive:'+key+'"]')
        a.wait_for_selector('#paper canvas')
        assert a.inner_text('#pageinfo').startswith(str(num)+' /')
        a.keyboard.press('Escape')
    assert '已经合并' in preview(a,outgoing)
    a.click('#mergeCancel')
    msg=preview(a,second)
    print(msg)
    assert '0 处冲突' in msg
    apply(a)
    assert a.evaluate("parsed[0].s[1].date==='2024-01-01' && parsed[0].s[0].value===103")
    edit(a,'甲',**{'1value':'17'})
    merged=export(a,'merged')
    dest=profile(browser)
    load(dest,merged)
    assert dest.evaluate('parsed[0].versions.length===4 && parsed[0].s[1].value===17')
    assert '不一致' in preview(dest,root/'scanproject.zip')
    dest.click('#mergeCancel')
    with ZipFile(outgoing) as z:
        files={f:z.read(f) for f in z.namelist()}
    record=json.loads(files['project.json'])
    record.pop('checkpoints')
    record['notes']['0']['text']='旧版笔记'
    raw=files['project.json']=json.dumps(record).encode()
    manifest=json.loads(files['manifest.json'])
    manifest['files']['project.json']=dict(size=len(raw),sha256=hashlib.sha256(raw).hexdigest())
    files['manifest.json']=json.dumps(manifest).encode()
    with ZipFile(root/'legacy.zip','w') as z:
        for name,value in files.items():
            z.writestr(name,value)
    assert '无共同版本' in preview(dest,root/'legacy.zip') and dest.is_disabled('#mergeApply')
    dest.click('#mergeCancel')
    print('PASS legacy fallback')
    for key,name in zip('AB',['scan0.pdf','scan1.pdf']):
        a.set_input_files('#file'+key,root/name)
    a.click('#parse')
    a.wait_for_function('!busy',timeout=90000)
    load(b,export(a,'ocrBase'))
    b.fill('#memo','扫描版笔记')
    edit(b,'乙',**{'1value':'72'})
    packet=export(b,'ocrReview')
    assert '0 处冲突' in preview(a,packet)
    apply(a)
    a.click('.evidence summary')
    a.click('[data-proof="archive:1:1:current"]')
    a.wait_for_selector('#paper canvas')
    assert a.evaluate("!!source.hit.frame && source.hit.value===72")
    a.keyboard.press('Escape')
    assert not errors,errors
    print('PASS 3-way merge, concurrent notes, independent page changes, history and re-export')
