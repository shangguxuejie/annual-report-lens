"""Offline image-only annual report regression, history and reload checks."""
from pathlib import Path
import pymupdf as pdf
from playwright.sync_api import sync_playwright

for i, page_no in enumerate([163, 71]):
    with pdf.open(f'.work/{i}.pdf') as src, pdf.open() as out:
        orig = src[page_no - 1]
        image = orig.get_pixmap(matrix=pdf.Matrix(3, 3)).tobytes()
        page = out.new_page(width=orig.rect.width, height=orig.rect.height)
        page.insert_image(orig.rect, stream=image)
        assert not page.get_text()
        out.save(f'.work/scan{i}.pdf')

src=pdf.open()
page=src.new_page(width=600,height=500)
for j,row in enumerate([['合并利润表'],['2025年12月31日'],['单位：万元'],['项目','2025年度','2024年度'],['营业收入','123,456','111,222'],['营业利润','56,789','45,678'],['利润总额','45,678','43,210'],['净利润','32,100','28,100']]):
 for x,t in zip([35,300,450],row):page.insert_text((x,50+j*43),t,fontname='china-s' if not t[0].isdigit() or '年' in t else 'helv',fontsize=16)
out=pdf.open()
out.new_page(width=600,height=500).insert_image(page.rect,stream=page.get_pixmap(matrix=pdf.Matrix(4,4)).tobytes())
out.save('.work/chinese.pdf')

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome')
    context = browser.new_context(offline=True)
    p = context.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(Path('index.html').resolve().as_uri())
    p.set_default_timeout(10000)

    def upload(paths):
        for key, path in zip('AB',paths):
            p.set_input_files('#file'+key,path)
        p.click('#parse')
        p.wait_for_function('!busy', timeout=90000)
        print(p.inner_text('#progress'),p.inner_text('#storageStatus'))
        assert p.evaluate('!!activeId')

    upload(['.work/scan0.pdf','.work/scan1.pdf'])
    first = p.evaluate('activeId')
    expected = {'营业收入':[809944,1056044], '营业利润':[141475,73283],
                '税前利润':[131256,63931], '其他收入':[33493,48159], '员工费用':[444315,452520]}
    assert p.evaluate('Object.fromEntries(parsed.map(m=>[m.name,m.s.map(h=>h.value)]))') == expected
    assert p.evaluate('parsed.every(m=>m.s.every(h=>h.frame))')
    p.locator('#list button').filter(has_text='营业利润').click()
    p.fill('#memo','核实服务费')
    p.check('#done')
    p.wait_for_function("document.querySelector('#saved').textContent.includes('已保存')")
    p.reload()
    p.wait_for_function('!busy && automatic')
    assert p.inner_text('h1')=='营业利润' and p.input_value('#memo')=='核实服务费' and p.is_checked('#done')
    assert p.evaluate('scanCount===0')
    for i in range(2):
        p.click(f'[data-source="{i}"]')
        p.wait_for_selector('#paper canvas')
        p.screenshot(path=f'.work/highlight{i}.png')
        p.keyboard.press('Escape')
    upload(['.work/0.pdf','.work/1.pdf'])
    assert not p.input_value('#memo')
    p.select_option('#archive',first)
    p.wait_for_function('!busy')
    assert p.input_value('#memo')=='核实服务费'
    p.on('dialog',lambda dialog:dialog.accept())
    p.click('#removePair')
    p.wait_for_function('!busy')
    assert p.evaluate('entries.length===1 && !automatic')
    upload(['.work/chinese.pdf']*2)
    assert p.evaluate('parsed.length===4 && parsed.every(m=>m.s.every(h=>h.unit==="万元"&&h.date==="2025-12-31"))')
    assert p.evaluate('parsed.map(m=>m.s[0].value)')==[123456,56789,45678,32100]
    assert not errors,errors
    print('PASS')
