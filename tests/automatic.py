"""Run tests/verify.py first to cache the two official annual reports."""
from pathlib import Path
import pymupdf
from playwright.sync_api import sync_playwright

expected = {
    '营业收入': (163,809944,71,1056044),
    '营业利润': (163,141475,71,73283),
    '平均全职当量': (183,4476,87,4373),
    '资产总额': (164,569016,72,637765),
    '现金及现金等价物': (164,161908,72,161166),
    '权益总额': (164,31626,72,120433),
    '负债总额': (164,537390,72,517332),
    '税前利润': (163,131256,71,63931),
    '员工费用': (163,444315,71,452520),
    '其他收入': (163,33493,71,48159),
    '经营活动现金流量净额': (166,54009,74,121655)
}

def upload(paths):
    for key,path in zip('AB', paths):
        p.set_input_files('#file'+key,path)
    p.click('#parse')
    p.wait_for_function('!document.querySelector("#parse").disabled',timeout=90000)
    print(p.inner_text('#progress'))
    return p.evaluate('parsed')

def fixture(i):
    path=f'.work/cn{i}.pdf'
    with pymupdf.open() as doc:
        page=doc.new_page()
        for x,y,t in [(50,70,['合并利润表','母公司利润表'][i]),(50,90,'2025年12月31日'),
                      (50,110,['单位：万元','单位：元'][i]),(240,130,'2024年度'),(360,130,'2025年度'),
                      (50,150,'一、营业收入'),(240,150,'600'),(360,150,'125')]:
            page.insert_text((x,y),t,fontname='china-s' if not t.isdigit() else 'helv')
        doc.save(path)
    return path

with sync_playwright() as pw:
    p=pw.chromium.launch(channel='chrome').new_page()
    errors=[]
    p.on('pageerror',lambda e: errors.append(e))
    p.goto(Path('index.html').resolve().as_uri())
    items=upload(['.work/0.pdf','.work/1.pdf'])
    assert len(items)==len(expected)
    for i,m in enumerate(items):
        a,b=m['s']
        assert (a['page'],a['value'],b['page'],b['value'])==expected[m['name']],m
        assert (a['date'],b['date'])==('2025-09-30','2025-06-30')
        assert a['unit']==b['unit']==('FTE' if m['name']=='平均全职当量' else '千欧元')
        if m['name'] in ['平均全职当量','营业利润']:
            assert m['scope']=='不同'
        p.locator('#list button').nth(i).click()
        for j,h in enumerate([a,b]):
            p.click(f'[data-source="{j}"]')
            try: p.wait_for_selector('#paper canvas',timeout=2500)
            except Exception: raise AssertionError((i,j,p.inner_text('#paper'),errors,p.evaluate('[source.n,source.doc.numPages,source.hit]')))
            assert p.inner_text('#pageinfo').startswith(str(h['page'])+' /')
            assert p.evaluate("""()=>{let canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
             let data=ctx.getImageData(0,0,canvas.width,canvas.height).data;
             for(let i=0;i<data.length;i+=4)if(data[i]===224&&data[i+1]===124&&data[i+2]===0)return true;return false}""")
            p.keyboard.press('Escape')
    p.fill('#memo','private')
    p.click('#switch')
    assert not p.input_value('#memo')
    p.click('#switch')
    items=upload([fixture(0),fixture(1)])
    assert len(items)==1,items
    a,b=items[0]['s']
    assert a['value']==b['value']==125 and a['unit']=='万元' and b['unit']=='元',items
    assert items[0]['scope']=='不同' and a['date']=='2025-12-31',items
    assert not errors,errors
    print('PASS')


