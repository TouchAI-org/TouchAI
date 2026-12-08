#!/usr/bin/env python3
"""Subset Source Han Serif SC (the #920 product face) to glyphs used in site mocks."""
from __future__ import annotations

import html
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'fonts' / 'source-han-serif' / 'SourceHanSerifSC-subset.woff2'
SOURCES = [
    ROOT / 'src/data/productScenes.ts',
    ROOT / 'src/components/HomePage.astro',
    ROOT / 'src/components/AltSpaceSection.astro',
    ROOT / 'src/components/concepts/MiniWindow.astro',
    ROOT / 'src/components/concepts/HeroConcept.astro',
    ROOT / 'src/components/privacy/PrivacyVisual.astro',
    ROOT / 'src/components/concepts/AppMock.astro',
]
# The scene 06 mock renders the desktop app's own components (src/vendor/desktop): their strings live in
# script setup and in the zh-CN dictionary, so take every glyph from the components and, when a build
# exists, from the rendered homepage (build, subset, build again).
RAW_SOURCES = sorted((ROOT / 'src/components/desktop').glob('*.vue'))
BUILT_PAGES = [ROOT / 'dist/index.html', ROOT / 'dist/en/index.html']

def main() -> int:
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/tmp/serif-font/SourceHanSerifSC-VF.ttf.woff2')
    if not src.exists():
        print(f'missing source font: {src}', file=sys.stderr)
        return 1
    chars = set(
        '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
        '.,;:!?·…—–-_/@#¥%&*+=()[]{}<>“”‘’「」『』《》【】'
    )
    for path in SOURCES:
        if not path.exists():
            continue
        raw = path.read_text('utf8')
        text = re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>|<svg[\s\S]*?</svg>', ' ', raw)
        text = html.unescape(re.sub(r'<[^>]+>', ' ', text))
        for value in re.findall(
            r'(?:aria-label|data-question|title|placeholder|chip:)[=\s]*["\']([^"\']*)["\']', raw
        ):
            text += html.unescape(value)
        chars.update(text)
    for path in RAW_SOURCES:
        chars.update(path.read_text('utf8'))
    for path in BUILT_PAGES:
        if path.exists():
            raw = path.read_text('utf8')
            text = re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>|<svg[\s\S]*?</svg>', ' ', raw)
            chars.update(html.unescape(re.sub(r'<[^>]+>', ' ', text)))
    unicodes = sorted({ord(c) for c in chars if ord(c) >= 32})
    uni = src.with_suffix('.unicodes.txt')
    uni.write_text(','.join(f'U+{u:04X}' for u in unicodes))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        sys.executable.replace('python', 'pyftsubset')
        if False
        else str(Path(sys.executable).parent / 'pyftsubset'),
        str(src),
        f'--unicodes-file={uni}',
        '--flavor=woff2',
        f'--output-file={OUT}',
        '--layout-features=*',
        '--notdef-glyph',
        '--notdef-outline',
        '--recommended-glyphs',
        '--name-IDs=*',
        '--name-legacy',
        '--name-languages=*',
    ]
    # Prefer pyftsubset next to venv python
    pyft = Path(sys.executable).parent / 'pyftsubset'
    cmd[0] = str(pyft if pyft.exists() else 'pyftsubset')
    subprocess.check_call(cmd)
    print(f'{OUT.name}: {len(unicodes)} glyphs, {OUT.stat().st_size // 1024} KB')
    return 0

if __name__ == '__main__':
    raise SystemExit(main())
