# 年报对读 · Report Lens

下载仓库 ZIP，解压后用 Chrome 或 Edge 打开 index.html。无需服务器。点左侧指标切换，点击“查看原文”在线打开机构发布的 PDF。若阅读器忽略跳页参数，使用标出的 PDF 页码或搜索卡片中的英文短摘。

## 研究示例

选取荷兰两个报告主体 2024/25 财年的合并披露，不能据此推断全球网络表现。表中列出 PDF 文件页，KPMG 的印刷页号比文件页小 1，安永两者相同。

|指标|[KPMG N.V. Integrated report](https://kpmg.com/content/dam/kpmgsites/nl/pdf/over-ons/kpmg-Integrated-report-2024-2025.pdf.coredownload.inline.pdf)|[EY Nederland B.V. Annual Report](https://www.ey.com/content/dam/ey-unified-site/ey-com/nl-nl/campaigns/jaarverslag/documents/2024-2025/ey-annual-review-2024-2025.pdf)|
|---|---|---|
|平均全职当量|183，含权益合伙人|87，排除合伙人与承包商|
|营业收入|163，调节表见 184|71，服务线见 86|
|营业利润|163，合作社费用列于税后|71，合伙人服务费见 87|
|资产、现金及现金等价物、权益、负债|164，9 月 30 日|72，6 月 30 日|

安永第 71 页的 Revenu 拼写按原表保留。财务金额单位均为千欧元。短摘只作定位，完整上下文及会计政策以报告为准。

## 使用自己的报告

1. 点击“新增对读”，粘贴两份公开 PDF 的 HTTP(S) 地址。手动填写文件页码、截止日、数值、单位、行名和范围。
2. 核查期间长度、合并边界、抵销、重分类与排除项，填写范围判断和依据。顶部优先提示范围不同、单位不同、范围待核实、日期错位。表格同时保留各维度差异。单位按文本匹配，无自动换算、自动解析或审计结论。
3. 在笔记中记录调整和复核情况。自建记录可编辑。数据存于当前浏览器本地，清除浏览器数据、更换浏览器或移动 HTML 文件可能使记录不可见。定期导出 UTF-8 CSV，每个指标两行，含链接与笔记。CSV 供分析存档，暂不支持导回。

## 验证

安装 Chrome、curl 和 Python 3，在仓库根目录运行以下命令。测试首次运行从官网获取 PDF 并缓存到 .work，PDF 不在版本库中。

~~~sh
python -m pip install playwright pymupdf
python -X utf8 tests/verify.py
~~~

测试验证文件 SHA-256、14 个数值和短摘是否出现在目标页、3 个附注定位、浏览器编辑、笔记、导出与手机宽度。页内匹配不能证明行列和语义正确，仍应人工核读原表。若官方文件更新，应先检查新版本再更新校验值。
