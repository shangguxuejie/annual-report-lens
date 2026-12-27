"""Run after tests/scans.py. Edit real browser downloads with openpyxl, then import offline."""
from pathlib import Path
from datetime import datetime
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

root = Path('.work')
with sync_playwright() as pw:
    p = pw.chromium.launch(channel='chrome').new_page(offline=True)
    p.set_default_timeout(5000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(Path('index.html').resolve().as_uri())

    def upload(a,b):
        for side, file in zip('AB', [a,b]):
            p.set_input_files('#file'+side, root/(file+'.pdf'))
        p.click('#parse')
        p.wait_for_function('!busy', timeout=90000)
        assert p.evaluate('!!activeId'), errors

    def export(subset='all'):
        p.click('#xlsx')
        p.select_option('#subset',subset)
        with p.expect_download() as download:
            p.click('#downloadExcel')
        out=root/'round.xlsx'
        download.value.save_as(out)
        return load_workbook(out)

    def preview(book):
        out=root/'changes.xlsx'
        book.save(out)
        p.click('#importXlsx')
        p.set_input_files('#importFile',out)
        p.wait_for_function("document.querySelector('#importPreview').innerText.length>0 && !document.querySelector('#importPreview').innerText.includes('正在核对')")
        return p.inner_text('#importPreview')

    def confirm():
        assert p.is_visible('#applyImport'),(p.inner_text('#importPreview'),errors)
        p.click('#applyImport')
        p.wait_for_timeout(150)
        assert not p.is_visible('#importDialog'),(p.inner_text('#importPreview'),errors)

    def reject(book,text):
        msg=preview(book)
        assert text in msg and not p.is_visible('#applyImport'), (msg,errors)
        p.click('#cancelImport')

    upload('0','1')
    p.fill('#memo','原始笔记')
    p.click('#correct')
    p.fill('[name="0value"]','501')
    p.fill('#why','导出前修订')
    p.click('#commitEdit')
    book=export()
    reject(book,'没有需要导入')
    summary,detail,log=book.worksheets
    summary['D2']=502
    summary['B2']='已复核'
    summary['L2']='新笔记'
    summary['P2']='研究者甲'
    summary['Q2']='更正单位'
    summary['H2']=datetime(2025,9,29)
    detail['K2']=164
    detail['P2']='手动范围'
    detail['E5']=-100.25
    summary['B3']='已复核'
    summary['L4']='仅改笔记'
    detail['D2']=502
    reject(book,'原始识别信息不一致')
    detail['D2']=809944
    detail['E2']=888
    reject(book,'不一致')
    detail['E2']=501
    summary['F3']='=SUM(10,20)'
    reject(book,'公式')
    summary['F3']=73283
    detail['K2']=300
    reject(book,'页码')
    detail['K2']=164
    assert p.evaluate('parsed[0].s[0].value===501&&parsed[1].s[1].value===73283')
    for col in range(1,21):
        a,b=summary.cell(2,col),summary.cell(3,col)
        a.value,b.value=b.value,a.value
    log['G2']='不得覆盖原始记录'
    assert '3 项将更新' in (msg:=preview(book)),msg
    p.click('#cancelImport')
    assert p.evaluate('parsed[0].s[0].value===501')
    preview(book)
    confirm()
    p.reload()
    p.wait_for_function('!busy&&automatic')
    assert p.evaluate("historyEntry().timeline.at(-2).title.includes('Excel 导入前') && historyEntry().timeline.at(-2).state.parsed[0].s[0].value===501")
    data=p.evaluate('parsed')
    assert data[0]['s'][0]['value']==502 and data[0]['s'][0]['date']=='2025-09-29'
    assert data[0]['original']['s'][0]['value']==809944 and data[0]['history'][0]['changes'][0]['before']==809944
    assert data[0]['history'][1]['author']=='研究者甲'
    assert data[1]['s'][1]['value']==-100.25
    assert p.evaluate("sessionNotes[0].done && sessionNotes[1].done && sessionNotes[2].text==='仅改笔记'")
    p.locator('#list button').first.click()
    p.click('[data-original]')
    p.wait_for_selector('#paper canvas')
    assert p.inner_text('#pageinfo').startswith('163 /')
    p.keyboard.press('Escape')
    reject(book,'没有需要导入')
    subset=export('done')
    assert subset.worksheets[0].max_row==3
    subset.worksheets[0]['L2']='更新过的笔记'
    p.fill('#memo','本机已改')
    reject(subset,'本机已有更新')
    partial=export('done')
    partial.worksheets[0]['L2']='仅复核已选指标'
    assert '1 项将更新' in preview(partial)
    confirm()
    assert p.evaluate("sessionNotes[0].text==='仅复核已选指标' && sessionNotes[2].text==='仅改笔记'")
    legacy=export()
    legacy.worksheets[0].delete_cols(16,5)
    legacy.worksheets[0]['L3']='旧版笔记'
    assert '旧版工作簿' in (msg:=preview(legacy)),msg
    confirm()
    assert p.evaluate("sessionNotes[1].text==='旧版笔记'")
    upload('scan0','scan1')
    reject(book,'报告对不匹配')
    ocr=export()
    ocr.worksheets[0]['F2']=808
    ocr.worksheets[0]['B2']='已复核'
    preview(ocr)
    confirm()
    assert p.evaluate('parsed[0].s[1].value===808 && parsed[0].original.s[1].value===1056044 && !!parsed[0].s[1].frame')
    p.click('[data-source="1"]')
    p.wait_for_selector('#paper canvas')
    assert not errors,errors
    print('PASS Excel round trip, validation, history and original locations')
