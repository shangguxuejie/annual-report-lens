const metrics = [
  [
    '营业收入',
    /^(?:revenues?|revenu[e]? of rendering of services|revenue from rendering of services|net sales|turnover|营业收入|营业总收入|主营业务收入|营收)$/i,
  ],
  ['营业利润', /^(?:operating (?:profit|result|income)|profit from operations|营业利润)$/i],
  ['资产总额', /^(?:total assets|资产总计|总资产|资产总额)$/i],
  ['现金及现金等价物', /^(?:cash and cash equivalents|现金及现金等价物|期末现金及现金等价物余额)$/i],
  ['权益总额', /^(?:total equity|所有者权益合计|股东权益合计|权益总额)$/i],
  ['负债总额', /^(?:total liabilities|负债合计|总负债|负债总额)$/i],
  ['平均全职当量', /^(?:total ftes?|average ftes?|平均全职当量)$/i],
  ['税前利润', /^(?:profit before (?:income )?tax(?:ation)?|利润总额|税前利润)$/i],
  ['员工费用', /^(?:personnel expenses|employee benefits expenses|staff costs|职工薪酬)$/i],
  ['其他收入', /^(?:other income|其他收入)$/i],
  ['净利润', /^(?:profit for the (?:financial )?year|net income|净利润)$/i],
  [
    '经营活动现金流量净额',
    /^(?:net cash (?:flows? )?from operating activities|经营活动产生的现金流量净额)$/i,
  ],
  ['员工人数', /^(?:headcount|number of employees|员工总数|员工人数|在职员工的数量合计)$/i],
];
const unknown = '未识别';
function rowsOf(items) {
  // Rejoin fragmented glyphs using their baseline and horizontal gap.
  const rows = [];
  for (const item of items.filter((t) => t.str?.trim()).sort((a, b) => b.transform[5] - a.transform[5])) {
    const {
      str,
      transform: [, , , , x, y],
      width,
      height,
    } = item;
    let row = rows.at(-1);
    if (!row || row.y - y > 1.55) rows.push((row = { y, cells: [] }));
    row.cells.push({ x, y, r: x + width, h: height || 10, t: str.trim() });
  }
  return rows.map(({ cells }) => {
    const line = [];
    for (const c of cells.sort((a, b) => a.x - b.x)) {
      const prev = line.at(-1),
        gap = c.x - prev?.r;
      if (prev && gap < Math.max(3, c.h * 0.46) && gap > -1.5) {
        prev.t += (gap > 0.85 && !/[\u3400-\u9fff]$/.test(prev.t) ? ' ' : '') + c.t;
        prev.r = c.r;
      } else line.push(c);
    }
    return line;
  });
}
function unitOf(t) {
  const zh = t.match(
    /(?:单位[：:；;\s]*(?:人民币)?|人民币|币种[：:；;\s]*)\s*((?:十亿|百万|千万|[万亿千])?\s*(?:美元|欧元|元))/,
  );
  if (zh) return zh[1].replace(/\s/g, '');
  const currency = /EUR|€|euros?/i.test(t)
    ? '欧元'
    : /USD|US\$|US dollars/i.test(t)
      ? '美元'
      : /GBP|£/i.test(t)
        ? '英镑'
        : /RMB|CNY|人民币/.test(t)
          ? '元'
          : '';
  if (!currency) return unknown;
  return (
    (/billion|\bbn\b/i.test(t)
      ? '十亿'
      : /million|(?:EUR|USD|GBP|€|\$|£)\s?m\b/i.test(t)
        ? '百万'
        : /thousands?|(?:EUR|USD|GBP|€|\$|£)\s*['’]?000/i.test(t)
          ? '千'
          : '') + currency
  );
}
function calendarDate(y, m, d) {
  const date = [y, String(m).padStart(2, '0'), String(d).padStart(2, '0')].join('-');
  const day = new Date(date);
  return Number.isFinite(+day) && day.toISOString().startsWith(date + 'T') ? date : null;
}
function dateOf(t) {
  const dates = [];
  const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  const add = (y, m, d) => {
    const date = calendarDate(y, m, d);
    if (date) dates.push(date);
  };
  for (const m of t.matchAll(/(20\d\d)[年.\/-]\s*(\d{1,2})[月.\/-]\s*(\d{1,2})/g)) add(m[1], m[2], m[3]);
  for (const m of t.matchAll(
    /(?:(\d{1,2})\s+)?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:(\d{1,2}),?\s+)?(20\d\d)/gi,
  ))
    if (m[1] || m[3]) add(m[4], months.indexOf(m[2].toLowerCase()) + 1, m[1] || m[3]);
  return dates.sort().at(-1) || unknown;
}
function numeric(c) {
  const v = c.t
    .replace(/[*\s€$£]/g, '')
    .replace(/，/g, ',')
    .replace(/[−–]/g, '-')
    .replace(/^\((.*)\)$/, '-$1');
  // Validate grouping before removing separators. Keep the existing 1,234
  // convention for reports with no other indication of a decimal comma.
  let normalized;
  if (/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(v))
    normalized = v.replaceAll(',', '');
  else if (/^-?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/.test(v) || /^-?\d{1,3}(?:\.\d{3}){2,}$/.test(v))
    normalized = v.replaceAll('.', '').replace(',', '.');
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}
function inlineValue(label, match, above) {
  const cell = (t) => ({ ...label, t });
  if (!match[3]) return cell(match[2]);
  // PDF.js can combine an entire row into one item. The positions of the
  // numbers are lost, but their order within the row is still known.
  for (const head of above) {
    const columns = head.flatMap((c) => c.t.match(/20\d\d|本期|上期|期末|期初/g) || []);
    if (columns.length < 2) continue;
    if (columns.length !== 2) break;
    const rank = (v) => (/本期|期末/.test(v) ? 3000 : Number(v) || 0);
    const [left, right] = columns.map(rank);
    if (left === right) break;
    return cell(left > right ? match[2] : match[3]);
  }
  return { ...cell(match[2]), uncertainYear: true };
}
function findValue(row, j, above, total) {
  const nums = [];
  for (const c of row.slice(j + 1)) {
    if (numeric(c) === null) {
      if (/^[a-z\u3400-\u9fff]/i.test(c.t)) break;
      continue;
    }
    nums.push(c);
  }
  if (!nums.length) return;
  if (total && nums.length > 2) return nums.at(-1);
  for (const head of above) {
    const years = head.filter((c) => c.x >= row[j].r - 3 && /20\d\d|本期|上期|期末|期初/.test(c.t));
    if (years.length < 2) continue;
    const year = (c) =>
      /本期|期末/.test(c.t) ? 3000 : Math.max(0, ...(c.t.match(/20\d\d/g) || []).map(Number));
    const target = years.sort((a, b) => year(b) - year(a))[0];
    const dist = (c) =>
      Math.min(
        Math.abs(c.r - target.r),
        Math.abs(c.x - target.x),
        Math.abs(c.x + c.r - target.x - target.r) / 2,
      );
    const best = nums.sort((a, b) => dist(a) - dist(b))[0];
    if (dist(best) < 32) return best;
    return;
  }
  return nums.length === 3 && /^\d{1,2}(\.\d+)?$/.test(nums[0].t) ? nums[1] : nums[0];
}
function scanPage(items, page, hits) {
  const rows = rowsOf(items);
  const text = rows.map((r) => r.map((c) => c.t).join(' ')).join(' ');
  const consolidated = /consolidated (?:statement|balance|income)|合并(?:利润表|资产负债表|现金流量表)/i.test(
    text,
  );
  const date = dateOf(text.slice(0, 1000)),
    unit = unitOf(text.slice(0, 850));
  const base = consolidated ? 50 : /company statement|母公司(?:利润表|资产负债表)/i.test(text) ? 10 : 0;
  for (let k = 0; k < rows.length; k++) {
    const row = rows[k],
      above = rows.slice(Math.max(0, k - 42), k).reverse();
    for (let j = 0; j < row.length; j++) {
      let label = row[j],
        name = label.t.replace(/^[一二三四五六七八九十]+、/, '').replace(/[：:]$/, '');
      const inline = name.match(/^(.+?)\s+([−–\-\d,，.()]+)(?:\s+([−–\-\d,，.()]+))?$/);
      let idx = metrics.findIndex(([, re]) => re.test(inline?.[1] || name));
      const context = /^Support staff$/i.test(name)
        ? above
            .slice(0, 12)
            .reverse()
            .flat()
            .filter((c) => c.x >= label.x - 10)
            .map((c) => c.t)
            .join(' ')
        : '';
      const staff =
        /excluding.{0,70}partners/i.test(context) &&
        /full time equivalents/i.test(context) &&
        /client serving staff/i.test(context);
      if (staff) idx = 6;
      if (idx < 0) continue;
      let value,
        quote = label.t,
        score = base + (date !== unknown ? 5 : 0) + (unit !== unknown ? 5 : 0);
      if (staff) {
        const next = rows
          .slice(k + 1, k + 4)
          .find((r) => r.filter((c) => c.x > label.x && numeric(c) !== null).length >= 2);
        if (!next) continue;
        value = next.filter((c) => c.x > label.x && numeric(c) !== null)[0];
        quote = 'FTE · ' + context.match(/excluding.{0,70}partners(?:\/contractors)?/i)[0];
        score = 95;
      } else value = inline ? inlineValue(label, inline, above) : findValue(row, j, above, idx === 6);
      if (!value || numeric(value) === null) continue;
      let scope = consolidated
        ? '合并报表'
        : /company statement|母公司(?:利润表|资产负债表)/i.test(text)
          ? '单体报表'
          : '报表范围待核实';
      if (idx === 6) {
        if (staff)
          scope = quote.includes('contractors') ? '平均 FTE，排除合伙人与承包商' : '平均 FTE，排除合伙人';
        else if (/average ftes/i.test(text) && /equity partners/i.test(text) && /total ftes/i.test(name)) {
          scope = '平均 FTE，含权益合伙人';
          score = /segmentation/i.test(text) ? 90 : 65;
        } else if (!/average|平均/i.test(name)) continue;
      }
      if (idx === 1 && /^operating income$/i.test(name)) score -= 15;
      if (idx === 0 && /^net sales|主营业务收入|营业总收入/i.test(name)) score -= 8;
      if ([1, 7].includes(idx)) {
        if (/fees payable to.{0,30}co.peratie/i.test(text)) scope += '，合作社费用列于税后';
        if (/service fees/i.test(text)) scope += '，营业费用列有服务费';
      }
      if (idx === 0) scope += '，' + (/rendering of services/i.test(name) ? '提供服务收入' : name);
      if (/^[−–(\-]?\d{1,3}[.,，]\d{3}\)?$/.test(value.t)) {
        scope += '，原文数字 ' + value.t + '，请核对千位符和小数点';
      }
      if (value.uncertainYear) {
        scope += '，年份不明，暂列首值，请核对原文两列';
        score -= 10;
      }
      if (hits[idx]?.score >= score) continue;
      if (idx === 6 && /excluding.{0,80}partners/i.test(text) && !staff) scope += '，排除合伙人';
      if (idx === 6 && /including.{0,50}partners/i.test(text)) scope += '，含权益合伙人';
      hits[idx] = {
        score,
        scope,
        quote,
        page,
        value: numeric(value),
        date: idx === 6 || value.uncertainYear ? unknown : date,
        unit: idx === 6 ? 'FTE' : idx === 12 ? '人' : unit,
        box: [
          label.x,
          Math.min(label.y, value.y) - 3,
          value.r,
          Math.max(label.y + label.h, value.y + value.h) + 2,
        ],
      };
    }
  }
}
class LocalCMaps {
  async fetch({ name }) {
    if (!Object.hasOwn(cmaps, name)) throw Error('Missing CMap');
    return { cMapData: Uint8Array.from(atob(cmaps[name]), (ch) => ch.charCodeAt(0)), isCompressed: true };
  }
}
async function extract(file, i, restore = false) {
  const doc = await pdfjsLib.getDocument({
    data: await file.arrayBuffer(),
    CMapReaderFactory: LocalCMaps,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
  // Retain each document’s page proxies separately for side-by-side navigation.
  const hits = {},
    pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      $('progress').textContent = '正在读取报告 ' + (i ? 'B' : 'A') + '　' + n + ' / ' + doc.numPages + ' 页';
      const page = await doc.getPage(n);
      if (!restore) {
        if (stopped) throw Error('解析已停止。');
        const items = (await page.getTextContent()).items;
        if (await needsOCR(page, items, $('ocrMode').value)) {
          $('progress').textContent += ' · OCR 识别中';
          const scan = await recognizePage(page);
          scanPage(scan.items, n, hits);
          for (const hit of Object.values(hits)) if (hit.page === n) hit.frame = scan.frame;
        } else scanPage(items, n, hits);
      }
      pages[n] = page;
      page.cleanup();
    }
    const reference = Object.values(hits).find(
      (h) => h.score >= 50 && h.date !== unknown && h.scope.startsWith('合并'),
    );
    for (const h of Object.values(hits)) {
      h.org = file.name;
      h.url = file.name;
      if (h.date === unknown && reference && h.unit === 'FTE') {
        h.date = reference.date;
        h.scope += '（日期取自合并表第 ' + reference.page + ' 页）';
      }
    }
    return { doc, hits, pages };
  } catch (e) {
    await doc.destroy();
    throw e;
  }
}
function compare(files) {
  return metrics.flatMap(([name], idx) => {
    const s = files.map((f) => f.hits[idx]);
    if (!s.every(Boolean)) return [];
    const [a, b] = s;
    const reason = [];
    const kind = [2, 3, 4, 5, 12].includes(idx) ? '时点' : '期间';
    const has = (x, y) => s.some((h) => h.scope.includes(x)) && s.some((h) => h.scope.includes(y));
    let scope = '待核实';
    if (has('合并报表', '单体报表')) {
      scope = '不同';
      reason.push('合并与单体的主体范围不同。');
    }
    if (has('含权益', '排除合伙人')) {
      scope = '不同';
      reason.push('一方包含权益合伙人，另一方排除合伙人。请另核承包商范围。');
    }
    if (has('合作社费用', '服务费')) {
      scope = '不同';
      reason.push('合作社费用与服务费列报位置不同，需查明合伙人报酬对利润的影响。');
    }
    if (idx === 0 && a.quote !== b.quote)
      reason.push('收入行名不同，请核对服务范围、其他收入及总额或净额列报。');
    if ([a.date, b.date].includes(unknown)) reason.push('截止日信息不足。');
    else if (a.date !== b.date)
      reason.push((kind === '时点' ? '余额日期' : '财年截止日') + '不同，不能按同一日期解读。');
    if ([a.unit, b.unit].includes(unknown)) reason.push('单位信息不足。');
    else if (a.unit !== b.unit) reason.push('币种或数量级不同，需统一单位。');
    reason.push('请核对高亮行的年份、附注与统计范围。');
    return [{ auto: true, en: 'PDF', name, s, scope, kind, reason: reason.join('') }];
  });
}
