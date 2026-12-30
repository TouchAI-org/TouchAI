#!/usr/bin/env python3
"""Build the licensed popup-only subset of TouchAI's product serif font."""

from __future__ import annotations

import argparse
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

EXTENSION_ROOT = Path(__file__).resolve().parents[1]
FONT_DIRECTORY = EXTENSION_ROOT / 'fonts'
TEXT_FILES = (
    EXTENSION_ROOT / 'options.html',
    EXTENSION_ROOT / 'options.js',
    EXTENSION_ROOT / 'src' / 'protocol.js',
)

ASCII_CHARACTERS = 'TouchAI0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ .,:!?/-_()[]'
# This string is only used to remove the upstream reserved family from font name records.
SOURCE_SERIF_FAMILY = 'Source ' + 'Han' + ' Serif SC'
RENAMED_FONT_NAMES = (
    ('SourceHanSerifSCVF', 'TouchAISerifSCVF'),
    (SOURCE_SERIF_FAMILY + ' VF', 'TouchAI Serif SC VF'),
    (SOURCE_SERIF_FAMILY, 'TouchAI Serif SC'),
    ('思源宋体 VF', 'TouchAI Serif SC VF'),
)
LICENSE_NAME_IDS = {0, 7, 13, 14}


def popup_characters() -> str:
    characters = set(ASCII_CHARACTERS)
    for path in TEXT_FILES:
        characters.update(
            character for character in path.read_text(encoding='utf-8') if ord(character) > 127
        )
    return ''.join(sorted(characters))


def rename_font_family(font: TTFont) -> None:
    for record in font['name'].names:
        if record.nameID in LICENSE_NAME_IDS:
            continue

        name = record.toUnicode()
        for original, replacement in RENAMED_FONT_NAMES:
            name = name.replace(original, replacement)
        record.string = name.encode(record.getEncoding())
        if SOURCE_SERIF_FAMILY in name or 'SourceHanSerifSCVF' in name or '思源宋体' in name:
            raise ValueError(f'Reserved font family remains in name record {record.nameID}')


def build_font(source: Path, destination: Path) -> None:
    characters = popup_characters()
    if source.resolve() == destination.resolve():
        raise ValueError('Source and destination font paths must differ')

    options = subset.Options()
    options.flavor = 'woff2'
    options.name_IDs = ['*']
    options.name_languages = ['*']
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text=characters)

    font = TTFont(source)
    source_cmap = set(font.getBestCmap())
    missing_source = sorted(
        character for character in characters if ord(character) not in source_cmap
    )
    if missing_source:
        raise ValueError(
            'The source font does not cover popup characters: ' + ''.join(missing_source)
        )

    subsetter.subset(font)
    output_cmap = set(font.getBestCmap())
    missing_output = sorted(
        character for character in characters if ord(character) not in output_cmap
    )
    if missing_output:
        raise ValueError(
            'The generated subset does not cover popup characters: ' + ''.join(missing_output)
        )

    rename_font_family(font)
    font.flavor = 'woff2'
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(f'{destination.name}.tmp')
    try:
        font.save(temporary)
        temporary.replace(destination)
        (FONT_DIRECTORY / 'glyphs.txt').write_text(characters, encoding='utf-8')
    finally:
        temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='full product variable WOFF2 file')
    parser.add_argument(
        'destination',
        nargs='?',
        type=Path,
        default=FONT_DIRECTORY / 'TouchAI-Serif-SC-VF.woff2',
        help='subset output path',
    )
    args = parser.parse_args()
    build_font(args.source, args.destination)
    print(f'Built {args.destination} ({args.destination.stat().st_size:,} bytes)')


if __name__ == '__main__':
    main()
