"""Standalone offline regression tests. Run from the repository root."""
import json
import unittest
from zipfile import ZipFile
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf
from openpyxl import load_workbook
from playwright.sync_api import sync_playwright


class ReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(channel='chrome')

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.errors = []
        self.p = self.page()

    def tearDown(self):
        self.assertEqual(self.errors, [])

    def page(self, context=None):
        if context is None:
            context = self.browser.new_context(offline=True)
            self.addCleanup(context.close)
        page = context.new_page()
        page.set_default_timeout(8000)
        page.on('pageerror', lambda e: self.errors.append(str(e)))
        page.goto(Path('index.html').resolve().as_uri())
        page.wait_for_function('!busy')
        return page

    def parse(self, amount='125', date='2025-12-31', inline=False, reverse=False):
        path = self.root / 'sample.pdf'
        years = ['2024', '2025']
        values = ['100', amount]
        if reverse:
            years.reverse()
            values.reverse()
        with pymupdf.open() as doc:
            page = doc.new_page()
            for y, line in enumerate([
                ['合并利润表'], [date], ['单位：百万元 币种：人民币'], ['项目', *years],
                ['Revenue ' + ' '.join(values)] if inline else ['Revenue', *values],
                ['Net income', '20', '25'],
            ]):
                for x, text in zip([40, 210, 360], line):
                    page.insert_text((x, 50 + 30*y), text, fontname='helv' if text.isascii() else 'china-s')
            doc.save(path)
        for side in 'AB':
            self.p.set_input_files('#file'+side, path)
        self.p.click('#parse')
        self.p.wait_for_function('!busy && automatic')
        self.assertEqual(self.p.evaluate('parsed[0].name'), '营业收入')
        return self.p.evaluate('parsed[0].s[0]')

    def saved(self, p):
        p.wait_for_function("document.querySelector('#saved').textContent.includes('已保存')")

    def test_stale_tab(self):
        self.parse()
        a, b = self.p, self.page(self.p.context)
        a.fill('#memo', '新笔记')
        self.saved(a)
        b.locator('#list button').nth(1).click()
        read = "async()=> (await read('reviews',activeId)).notes[0]?.text"
        self.assertEqual(b.evaluate(read), '新笔记')
        b.fill('#memo', '旧窗口草稿')
        b.wait_for_function("document.querySelector('#saved').textContent.includes('刷新后继续')")
        self.assertEqual(b.input_value('#memo'), '旧窗口草稿')
        self.assertEqual(b.evaluate(read), '新笔记')
        a.locator('#list button').nth(1).click()
        a.locator('#memo').press_sequentially('123456789')
        a.check('#done')
        self.saved(a)
        a.reload()
        a.wait_for_function('!busy && automatic')
        self.assertEqual(a.input_value('#memo'), '123456789')
        self.assertTrue(a.is_checked('#done'))

    def test_existing_project_and_revision(self):
        self.parse()
        a = self.p
        self.saved(a)
        # Reopen an old record without a concurrency token in two tabs.
        a.evaluate("""async()=>{
          const entry = historyEntry();
          delete entry.writeId;
          await transaction(['reviews'], 'readwrite', s=>s('reviews').put(entry, entry.id));
        }""")
        a.reload()
        a.wait_for_function('!busy && automatic')
        b = self.page(a.context)
        a.click('#correct')
        a.fill('[name="0value"]', '304')
        a.fill('#why', '复核修订')
        a.click('#commitEdit')
        self.saved(a)
        b.check('#done')
        b.wait_for_function("document.querySelector('#saved').textContent.includes('刷新后继续')")
        a.reload()
        a.wait_for_function('!busy && automatic')
        self.assertEqual(a.evaluate('parsed[0].s[0].value'), 304)
        self.assertFalse(a.is_checked('#done'))

    def test_pending_save_warning(self):
        self.parse()
        self.saved(self.p)
        self.assertTrue(self.p.evaluate("""()=>{
          const event = new Event('beforeunload', {cancelable:true});
          $('memo').value = '未完成';
          $('memo').dispatchEvent(new Event('input'));
          return !window.dispatchEvent(event);
        }"""))
        self.saved(self.p)
        self.assertTrue(self.p.evaluate("window.dispatchEvent(new Event('beforeunload', {cancelable:true}))"))

    def pack(self, p, name):
        p.click('#packProject')
        with p.expect_download() as dl:
            p.click('#projectGo')
        path = self.root / name
        dl.value.save_as(path)
        with ZipFile(path) as archive:
            self.assertNotIn('writeId', json.loads(archive.read('project.json')))
        return path

    def combine(self, local_changes, reviewed):
        self.parse()
        a, b = self.p, self.page()
        b.click('#openProject')
        b.set_input_files('#projectFile', self.pack(a, 'base.zip'))
        b.click('#projectGo')
        b.wait_for_function('!busy && automatic')
        editor, other = (a, b) if local_changes else (b, a)
        other.fill('#noteBy', '甲')
        other.check('#done')
        self.saved(other)
        editor.click('#correct')
        editor.fill('[name="0value"]', '300')
        editor.fill('#why', '核对原表')
        editor.click('#commitEdit')
        self.saved(editor)
        if reviewed:
            editor.fill('#noteBy', '乙')
            editor.check('#done')
            self.saved(editor)
        a.click('#mergeProject')
        a.set_input_files('#mergeFile', self.pack(b, 'return.zip'))
        a.click('#mergeApply')
        a.wait_for_function('!busy && !document.querySelector("#mergeDialog").open')
        self.assertEqual(a.evaluate('parsed[0].s[0].value'), 300)
        self.assertEqual(a.is_checked('#done'), reviewed)
        self.assertEqual(a.evaluate('sessionNotes[0].edits?.done?.author'), '乙' if reviewed else None)

    def test_remote_change(self):
        self.combine(False, False)

    def test_local_change(self):
        self.combine(True, False)

    def test_reviewed_change_keeps_its_author(self):
        self.combine(False, True)

    def test_unit(self):
        self.assertEqual(self.parse()['unit'], '百万元')
        for u in ['元', '万元', '百万元', '亿元', '千元']:
            self.assertEqual(self.p.evaluate("u=>unitOf('单位：人民币'+u)", u), u)

    def test_amount(self):
        self.assertEqual(self.parse('1.234,56')['value'], 1234.56)
        for t, n in [('123,45', 123.45), ('1,234.56', 1234.56), ('(1.234,56)', -1234.56),
                     ('1,234', 1234), ('12,345,678', 12345678), ('1,2,34', None)]:
            self.assertEqual(self.p.evaluate('t=>numeric({t})', t), n)

    def test_inline(self):
        for reverse in [False, True]:
            self.assertEqual(self.parse(inline=True, reverse=reverse)['value'], 125)

    def test_missing_header(self):
        hit = self.p.evaluate("""()=>{
          const hits = {};
          scanPage(['2025-12-31','Revenue 100 125'].map((str,i)=>({
            str, transform:[1,0,0,1,10,200-i*30],width:100,height:10
          })),1,hits);
          return hits[0];
        }""")
        self.assertEqual(hit['date'], '未识别')
        self.assertIn('年份不明', hit['scope'])
        self.assertIn('100 125', hit['quote'])

    def test_stamp_direction(self):
        self.parse()
        for by, text in [('甲', '旧'), ('乙', '新')]:
            self.p.fill('#noteBy', by)
            self.p.fill('#memo', text)
            self.saved(self.p)
            self.p.click('#historyBtn')
            self.p.fill('#snapshotName', by)
            self.p.click('#snapshotForm button')
            self.p.wait_for_function("document.querySelector('#timeStatus').innerText.includes('已保存')")
            self.p.click('#historyClose')
        self.p.click('#historyBtn')
        for keys in ['12', '21']:
            self.p.select_option('#fromVersion', keys[0])
            self.p.select_option('#toVersion', keys[1])
            with self.p.expect_download() as dl:
                self.p.click('#diffExcel')
            path = self.root / (keys + '.xlsx')
            dl.value.save_as(path)
            book = load_workbook(path)
            events = list(book['修改明细'].values)[1:]
            self.assertEqual(len(events), 2)
            self.assertEqual({e[6]: e[4:6] for e in events}, {'甲': ('未记录', '旧'), '乙': ('未记录', '新')})
            book.close()
            with self.p.expect_download(timeout=20000) as dl:
                self.p.click('#diffPdf')
            pdf = self.root / (keys + '.pdf')
            dl.value.save_as(pdf)
            with pymupdf.open(pdf) as doc:
                text = ''.join(page.get_text() for page in doc)
                for token in ['甲', '乙', '未记录', '页面复核']:
                    self.assertIn(token, text)

    def test_dates(self):
        self.assertEqual(self.parse(date='2025-02-30')['date'], '未识别')
        for t in ['2023-02-29', '2025-13-01', '31 April 2025', '']:
            self.assertEqual(self.p.evaluate('t=>dateOf(t)', t), '未识别')
        self.assertEqual(self.p.evaluate("dateOf('2024年2月29日')"), '2024-02-29')
        self.assertEqual(self.p.evaluate("""async()=>{
          const bytes = await createWorkbook(parsed.map(m=>({m,note:{}})));
          return (await previewWorkbook(new Blob([bytes]))).edits;
        }"""), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
