"""Run after tests/scans.py. Transfer projects between isolated offline profiles."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile
from playwright.sync_api import sync_playwright

work = Path('.work')
errors = []


def profile(browser):
    page = browser.new_page(offline=True)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(6000)
    page.goto(Path('index.html').resolve().as_uri())
    page.wait_for_function('!busy')
    assert page.evaluate('entries.length===0')
    return page


def archive(page, name):
    page.click('#packProject')
    with page.expect_download() as download:
        page.click('#projectGo')
    target = work / (name+'.zip')
    download.value.save_as(target)
    return target


def preview(page, path):
    page.click('#openProject')
    page.set_input_files('#projectFile', path)
    page.wait_for_function("!!transfer || document.getElementById('projectStatus').innerText.includes('未导入')")
    return page.inner_text('#projectStatus')


def install(page, path, duplicate=False):
    message = preview(page, path)
    assert ('副本' if duplicate else '通过') in message, (message,errors)
    page.click('#projectGo')
    page.wait_for_function('!busy')
    assert not page.is_visible('#projectDialog'), (page.inner_text('#projectStatus'), errors)


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    a, b = profile(browser), profile(browser)
    for mode in ('', 'scan'):
        names = [f'{mode}{n}.pdf' for n in range(2)]
        for side, name in zip('AB', names):
            a.set_input_files('#file'+side, work/name)
        a.click('#parse')
        a.wait_for_function('!busy', timeout=90000)
        a.locator('#list button').nth(1).click()
        a.click('#correct')
        a.fill('[name="0value"]','-110.5')
        if not mode:
            a.fill('[name="0page"]','164')
        a.fill('#author','研究者甲')
        a.fill('#why','复核原表')
        a.click('#commitEdit')
        a.fill('#memo','原始笔记与公式 =1+1')
        a.check('#done')
        a.wait_for_function("document.getElementById('saved').innerText.includes('已保存')")
        snap = a.evaluate('[activeId,parsed,sessionNotes,current]')
        path = archive(a,mode+'project')
        with ZipFile(path) as z:
            files = {f:z.read(f) for f in z.namelist()}
        assert len(files)==4
        for key, name in zip(['A.pdf','B.pdf'],names):
            assert files[key]==(work/name).read_bytes()
        manifest = json.loads(files['manifest.json'])
        for key, meta in manifest['files'].items():
            assert meta['sha256']==hashlib.sha256(files[key]).hexdigest()
        install(b,path)
        b.reload()
        b.wait_for_function('!busy && automatic')
        assert b.evaluate('[activeId,parsed,sessionNotes,current]')==snap
        assert b.evaluate("scanCount===0 && typeof ocrAssets==='undefined'")
        assert b.is_checked('#done') and b.input_value('#memo')=='原始笔记与公式 =1+1'
        for i in range(2):
            b.click('[data-original]' if not mode and not i else f'[data-source="{i}"]')
            b.wait_for_selector('#paper canvas')
            assert b.inner_text('#pageinfo').startswith(str(snap[1][1]['original']['s'][i]['page'])+' /')
            assert b.evaluate("""()=>{const c=document.querySelector('#paper canvas');
              const data=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
              for(let i=0;i<data.length;i+=4)if(data[i]===224&&data[i+1]===124&&data[i+2]===0)return true;return false}""")
            b.keyboard.press('Escape')
        b.fill('#memo','研究者乙继续复核')
        b.click('#correct')
        b.fill('[name="0value"]','302')
        b.fill('#why','第二次修订')
        b.click('#commitEdit')
        b.wait_for_function("document.getElementById('saved').innerText.includes('已保存')")
        assert b.evaluate('parsed[1].history.length===2')
        returned = archive(b,mode+'returned')
        install(a, returned, True)
        assert a.evaluate('activeId')!=snap[0] and a.input_value('#memo')=='研究者乙继续复核'
        a.select_option('#archive',snap[0])
        a.wait_for_function('!busy')
        assert a.evaluate('[activeId,parsed,sessionNotes,current]')==snap
        print('PASS',mode or 'text',len(snap[1]),'metrics, PDFs, original highlights and return copy')
    count = b.evaluate('entries.length')
    for invalid in ['checksum','location','version']:
        bad = files.copy()
        manifest=json.loads(files['manifest.json'])
        if invalid=='checksum':
            bad['A.pdf']+=b'broken'
        elif invalid=='location':
            data=json.loads(files['project.json'])
            data['parsed'][0]['s'][0]['page']=4000
            raw=bad['project.json']=json.dumps(data).encode()
            manifest['files']['project.json']=dict(size=len(raw),sha256=hashlib.sha256(raw).hexdigest())
        else:
            manifest['version']=0
        bad['manifest.json']=json.dumps(manifest).encode()
        with ZipFile(work/'bad.zip','w') as z:
            for name, value in bad.items():
                z.writestr(name,value)
        msg=preview(b,work/'bad.zip')
        assert '未导入' in msg and not b.is_visible('#projectGo'),msg
        b.click('#projectClose')
        assert b.evaluate('entries.length')==count
    assert not errors,errors
    print('PASS invalid archive handling')
