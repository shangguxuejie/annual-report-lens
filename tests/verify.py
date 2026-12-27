"""Run from repository root with Chrome, playwright and pymupdf installed."""
from pathlib import Path
from hashlib import sha256
import csv
import os
import subprocess
import pymupdf
from playwright.sync_api import sync_playwright

def verify_sources(page):
    folder = Path('.work')
    folder.mkdir(exist_ok=True)
    hashes = [
        'a7ec4ab365f6858e65bd2b01050fdcb211d0d020195afea3d7634dbed4712bef',
        'a5a4446c19fb5a5bd47ac601c18d845bd7829147e1739568c0458d5c909958a7',
    ]
    for i, url in enumerate(page.evaluate('urls')):
        path = folder / f'{i}.pdf'
        if not path.exists():
            subprocess.run(['curl', '-fLsS', url, '-o', str(path)], check=True)
        assert sha256(path.read_bytes()).hexdigest() == hashes[i], 'Check PDF version'
        with pymupdf.open(path) as doc:
            for metric in page.evaluate('samples'):
                side = metric['s'][i]
                text = ' '.join(doc[side['page']-1].get_text().split())
                assert side['quote'] in text, side
                assert format(side['value'], ',') in text, side
                if side['extra']:
                    extra = doc[side['extra']-1].get_text()
                    assert ('145.5' if side['extra']==87 else format(side['value'], ',')) in extra
    print('14 source pages/values and 3 note links checked')
with sync_playwright() as pw:
 b=pw.chromium.launch(channel='chrome')
 p=b.new_page(viewport={'width':1360,'height':930})
 p.on('pageerror',lambda e: print(e))
 p.set_default_timeout(3000)
 p.goto(Path('index.html').resolve().as_uri())
 assert p.locator('#list button').count()==7
 verify_sources(p)
 for i in range(7):
  p.locator('#list button').nth(i).click()
  assert p.locator('.card a').count()>=2
 p.fill('#memo','test')
 p.check('#done')
 p.click('#add')
 for k,v in dict(name='test',reason='test',**{str(i)+k:v for i in (0,1) for k,v in dict(org='test',url='https://example.org/a.pdf',date='2025-01-01',value='3',page='1',unit='EUR',quote='test',scope='test').items()}).items():
  p.fill('[name="'+k+'"]',v)
 p.click('#form button.primary')
 p.reload()
 assert p.locator('#list button').count()==8
 p.locator('#list button').last.click()
 p.click('#edit')
 p.fill('[name="1unit"]','USD')
 p.click('#form button.primary')
 assert '换算' in p.inner_text('.pill')
 with p.expect_download() as dl:p.click('#export')
 data=list(csv.reader(open(dl.value.path(),encoding='utf-8-sig')))
 assert len(data)==17 and data[14][-1]=='test'
 p.set_viewport_size(dict(width=375,height=800))
 for i in range(8):
  p.locator('#list button').nth(i).click()
  assert p.evaluate('document.documentElement.scrollWidth')<=375
 print('PASS')
