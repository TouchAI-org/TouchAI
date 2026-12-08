#!/usr/bin/env python3
"""Subset MiSans to the characters used by the built homepage.

MiSans (Xiaomi, free for commercial use) is distributed for the web as many
unicode-range slices (npm `misans`). Loading slices costs ~40 KB each, and a
Chinese page touches dozens of them, so this script picks the glyphs the page
actually uses from every slice and merges them into one small file per weight.

    npm pack misans@5.0.0 && tar xzf misans-5.0.0.tgz
    pip install fonttools brotli
    pnpm --filter @touchai/site build
    python3 apps/site/scripts/subset-misans.py package/lib/Normal apps/site/dist

Re-run after changing page copy; characters outside the subset fall back to the
system font stack.
"""

import html
import io
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.merge import Merger
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable

WEIGHTS = {400: 'Regular', 500: 'Medium', 600: 'Semibold'}
OUT = Path(__file__).resolve().parent.parent / 'public' / 'fonts' / 'misans'


def page_chars(path: Path) -> set[int]:
    text = path.read_text('utf8')
    text = re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>|<svg[\s\S]*?</svg>', ' ', text)
    text = html.unescape(re.sub(r'<[^>]+>', ' ', text))
    # Attribute text (aria-label, alt, data-question) is announced or rendered too.
    for value in re.findall(r'(?:aria-label|data-question|title|placeholder)="([^"]*)"', path.read_text('utf8')):
        text += html.unescape(value)
    chars = {ord(c) for c in text if not c.isspace()}
    chars |= set(range(0x20, 0x7F))  # always keep printable ASCII
    chars |= {ord(c) for c in '，。、：；！？“”‘’（）《》—…·'}
    return chars


def cff_to_glyf(font: TTFont) -> None:
    """Convert CFF outlines to TrueType so slices can be merged (CID CFF cannot)."""
    order = font.getGlyphOrder()
    glyph_set = font.getGlyphSet()
    glyf = newTable('glyf')
    glyf.glyphOrder = order
    glyf.glyphs = {}
    for name in order:
        pen = TTGlyphPen(glyph_set)
        glyph_set[name].draw(Cu2QuPen(pen, max_err=1.0, reverse_direction=True))
        glyf[name] = pen.glyph()
    font['loca'] = newTable('loca')
    font['glyf'] = glyf
    del font['CFF ']
    if 'VORG' in font:
        del font['VORG']
    font['head'].glyphDataFormat = 0
    font['head'].indexToLocFormat = 0
    maxp = font['maxp']
    maxp.tableVersion = 0x00010000
    for attr in (
        'maxZones', 'maxTwilightPoints', 'maxStorage', 'maxFunctionDefs',
        'maxInstructionDefs', 'maxStackElements', 'maxSizeOfInstructions',
        'maxComponentElements', 'maxPoints', 'maxContours', 'maxCompositePoints',
        'maxCompositeContours', 'maxComponentDepth',
    ):
        setattr(maxp, attr, 0)
    maxp.maxZones = 1
    font['post'].formatType = 2.0
    font['post'].extraNames = []
    font['post'].mapping = {}
    font['post'].glyphOrder = None
    font.sfntVersion = '\x00\x01\x00\x00'


def ranges(css_block: str) -> list[tuple[int, int]]:
    out = []
    for part in re.search(r'unicode-range:([^;}]+)', css_block).group(1).split(','):
        part = part.strip()[2:]
        lo, _, hi = part.partition('-')
        out.append((int(lo, 16), int(hi or lo, 16)))
    return out


def build(lib: Path, weight: int, name: str, chars: set[int]) -> None:
    css = (lib / f'MiSans-{name}.min.css').read_text('utf8')
    parts = []
    for block in css.split('@font-face')[1:]:
        file = re.search(r"url\('([^']+)'\)", block).group(1)
        covered = {c for c in chars if any(lo <= c <= hi for lo, hi in ranges(block))}
        if not covered:
            continue
        font = TTFont(lib / file)
        options = subset.Options()
        options.layout_features = ['*']
        options.notdef_outline = True
        subsetter = subset.Subsetter(options)
        subsetter.populate(unicodes=covered)
        subsetter.subset(font)
        if 'CFF ' in font:
            cff_to_glyf(font)
        font.flavor = None
        buffer = io.BytesIO()
        font.save(buffer)
        buffer.seek(0)
        parts.append(buffer)
    merged = Merger().merge(parts)
    merged.flavor = 'woff2'
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / f'MiSans-{weight}.woff2'
    merged.save(target)
    print(f'{target.name}: {len(parts)} slices, {target.stat().st_size // 1024} KB')


def main() -> None:
    lib, target = Path(sys.argv[1]), Path(sys.argv[2])
    pages = sorted(target.rglob('*.html')) if target.is_dir() else [target]
    chars: set[int] = set()
    for page in pages:
        chars |= page_chars(page)
    print(f'{len(pages)} pages')
    print(f'{len(chars)} characters')
    for weight, name in WEIGHTS.items():
        build(lib, weight, name, chars)


if __name__ == '__main__':
    main()
