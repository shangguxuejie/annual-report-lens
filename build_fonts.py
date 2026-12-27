"""Prepare the local Chinese PDF typefaces from the licensed Fontsource package."""
from base64 import b64encode
from io import BytesIO
import json
from pathlib import Path
from fontTools.ttLib import TTFont

folder = Path('.work/node_modules/@fontsource/noto-sans-sc/files')
data = {}
for weight in (400, 700):
    font = TTFont(folder / f'noto-sans-sc-chinese-simplified-{weight}-normal.woff', recalcTimestamp=False)
    font.flavor = None
    buf = BytesIO()
    font.save(buf)
    data[f'{weight}.ttf'] = b64encode(buf.getvalue()).decode('ascii')
Path('vendor/report-fonts.js').write_text('const reportFonts=' + json.dumps(data), encoding='ascii')
