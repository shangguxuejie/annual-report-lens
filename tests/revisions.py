"""Run after tests/scans.py. Exercise both extraction paths, then read the downloaded workbook."""
from pathlib import Path
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    p = pw.chromium.launch(channel='chrome').new_page(offline=True)
    p.set_default_timeout(5000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(Path('index.html').resolve().as_uri())

    def upload(paths):
        for side, file in zip('AB', paths):
            p.set_input_files('#file'+side, '.work/'+file+'.pdf')
        p.click('#parse')
        p.wait_for_function('!busy', timeout=90000)
        assert p.evaluate('!!activeId'), errors

    def saved():
        p.wait_for_function("document.querySelector('#saved').textContent.includes('已保存')")

    def commit():
        p.click('#commitEdit')
        assert not p.is_visible('#revision'), (p.inner_text('#revError'),errors)
        saved()

    def workbook(subset):
        p.click('#xlsx')
        p.select_option('#subset',subset)
        with p.expect_download() as download:
            p.click('#downloadExcel')
        out=Path('.work')/(subset+'.xlsx')
        download.value.save_as(out)
        book=load_workbook(out)
        assert book.sheetnames==['复核结果','原始识别','修改记录']
        for sheet in book:
            assert sheet.freeze_panes=='C2' and sheet.auto_filter.ref
        return book.worksheets

    upload(['scan0','scan1'])
    p.fill('#memo','=1+1')
    p.check('#done')
    saved()
    p.click('#correct')
    p.fill('[name="0value"]','1,2')
    p.fill('#why','测试负数及千位分隔')
    p.click('#commitEdit')
    assert '有效数值' in p.inner_text('#revError')
    p.fill('[name="0value"]','-1,234.50')
    p.fill('[name="1unit"]','欧元')
    p.fill('#author','复核员甲')
    commit()
    assert not p.is_checked('#done')
    p.click('#correct')
    p.fill('[name="0value"]','99')
    p.fill('#why','二次复核')
    commit()
    p.check('#done')
    saved()
    p.reload()
    p.wait_for_function('!busy && automatic')
    p.click('.revisions summary')
    assert '二次复核' in p.inner_text('.revisions')
    assert p.is_checked('#done')
    results,raw,log=workbook('done')
    assert results.max_row==2 and results['D2'].value==99
    assert results['L2'].value=='=1+1' and results['L2'].data_type=='s'
    assert raw['C2'].value=='OCR' and raw['D2'].value==809944 and raw['E2'].value==99
    assert log['G2'].value==809944 and log['H2'].value==-1234.5
    assert log['G5'].value==-1234.5 and log['H5'].value==99
    assert log['D2'].value=='复核员甲'
    p.click('#correct')
    p.click('#resetOriginal')
    commit()
    assert p.evaluate('parsed[0].s[0].value===809944 && parsed[0].history.length===3')
    assert workbook('all')[0].max_row==6
    upload(['0','1'])
    p.click('#correct')
    p.fill('[name="0page"]','164')
    p.fill('[name="0scope"]','自定义范围')
    p.fill('[name="1quote"]','更正短摘')
    p.fill('[name="1date"]','2025-09-30')
    p.select_option('#verdict','同类')
    p.fill('#why','测试文字层')
    commit()
    p.click('[data-original]')
    p.wait_for_selector('#paper canvas')
    assert p.inner_text('#pageinfo').startswith('163 /')
    p.keyboard.press('Escape')
    p.click('[data-source="0"]:not([data-original])')
    p.wait_for_selector('#paper canvas')
    assert p.inner_text('#pageinfo').startswith('164 /')
    p.keyboard.press('Escape')
    results,raw,log=workbook('all')
    assert raw['C2'].value=='文字层' and raw['J2'].value==163 and raw['K2'].value==164
    assert results['J2'].value=='同类' and results['B2'].value=='待复核'
    assert not errors,errors
    print('PASS revisions, restoration, source pages and Excel')
