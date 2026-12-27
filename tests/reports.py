"""Run after tests/versions.py. Read back browser-generated XLSX and PDF files offline."""
from pathlib import Path
import pymupdf
from playwright.sync_api import sync_playwright
from openpyxl import load_workbook

work = Path('.work')
errors = []
with sync_playwright() as pw:
    p = pw.chromium.launch(channel='chrome').new_page(offline=True)
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(10000)
    p.goto(Path('index.html').resolve().as_uri())
    p.click('#openProject')
    p.set_input_files('#projectFile',work/'timeline.zip')
    p.click('#projectGo')
    p.wait_for_function('!busy&&automatic')
    p.click('#historyBtn')
    assert not p.is_visible('#diffExcel')
    labels=p.evaluate('historyEntry().timeline.map(v=>v.title)')
    left=labels.index('合并前 · B.zip')
    right=labels.index('合并后 · C.zip')
    before=p.evaluate('historyEntry()')

    def report(start,end,filename):
        p.select_option('#fromVersion',str(start))
        p.select_option('#toVersion',str(end))
        for button, suffix in [('diffExcel','xlsx'),('diffPdf','pdf')]:
            with p.expect_download(timeout=20000) as dl:
                p.click('#'+button)
            dl.value.save_as(work/f'{filename}.{suffix}')
        book=load_workbook(work/f'{filename}.xlsx')
        assert book.sheetnames==['报告概览','指标对照','口径与字段','修改明细']
        with pymupdf.open(work/f'{filename}.pdf') as pdf:
            text=''.join(page.get_text() for page in pdf)
            assert '版本差异报告' in text and '�' not in text
        return book,text

    book,text=report(left,right,'forward')
    assert book.worksheets[1]['D2'].value==101 and book.worksheets[1]['E2'].value==103
    assert book.worksheets[1]['J2'].value==163 and book.worksheets[1]['K2'].value==164
    assert any(row[6]=='乙' and row[7].startswith('20') for row in book.worksheets[3].values)
    for token in ['乙','丙','回滚测试','回传笔记','163','164','2024-01-01','营业收入','合并报表','千欧元']:
        assert token in text,token
    book,text=report(right,left,'reverse')
    assert book.worksheets[1]['D2'].value==103 and book.worksheets[1]['E2'].value==101
    assert '起始版 · 乙' in text
    assert before==p.evaluate('historyEntry()')
    last=len(labels)-1
    book,text=report(last,'current','same')
    assert '两个版本的指标和复核内容一致' in text
    p.click('#historyClose')
    p.fill('#noteBy','研究员李')
    p.fill('#memo','=1+1 '+('需要核对口径。'*160)+'末尾完毕')
    p.wait_for_function("document.querySelector('#saved').textContent.includes('已保存')")
    p.reload()
    p.wait_for_function('!busy&&automatic')
    p.click('#historyBtn')
    book,text=report(last,'current','note')
    assert '研究员李' in text and '末尾完毕' in text
    assert book.worksheets[1]['O2'].data_type=='s'
    assert any(row[6]=='研究员李' and row[7].startswith('20') for row in book.worksheets[3].values)
    assert not errors,errors
    print('PASS PDF and Excel report exports, order, authors, notes, unchanged versions, offline')
