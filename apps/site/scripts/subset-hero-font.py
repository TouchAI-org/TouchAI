from argparse import ArgumentParser
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


def main():
    parser = ArgumentParser(description="Build the TouchAI hero webfont from Smiley Sans.")
    parser.add_argument("source", type=Path)
    parser.add_argument("headline")
    args = parser.parse_args()
    with TTFont(args.source, recalcTimestamp=False) as font:
        if missing := set(map(ord, args.headline)) - font.getBestCmap().keys():
            parser.error(f"Font is missing characters: {''.join(map(chr, sorted(missing)))}")
        options = subset.Options()
        options.name_IDs += [8, 9, 11, 13, 14]
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(text=args.headline)
        subsetter.subset(font)
        names = font["name"]
        subset_names = {
            1: "TouchAI Hero",
            2: "Oblique",
            3: "TouchAIHero-Oblique-2.0.1",
            4: "TouchAI Hero Oblique",
            6: "TouchAIHero-Oblique",
        }
        for name_id, value in subset_names.items():
            names.removeNames(nameID=name_id)
            names.setName(value, name_id, 3, 1, 0x409)
        output = Path(__file__).resolve().parents[1] / "src/assets/fonts/touchai-hero.woff2"
        output.parent.mkdir(parents=True, exist_ok=True)
        font.flavor = "woff2"
        font.save(output)


if __name__ == "__main__":
    main()
