# Popup typeface

`TouchAI-Serif-SC-VF.woff2` is a popup-only subset of Adobe's 思源宋体 SC variable font, version 2.003. The local font keeps the toolbar UI consistent without loading a remote font.

The derived font family is named `TouchAI Serif SC` to honor Adobe's reserved font name. The original copyright and trademark records remain in the font. The SIL Open Font License 1.1 is included in [OFL.txt](./OFL.txt).

`glyphs.txt` contains the popup's current character set. Update it and rebuild the subset whenever visible popup copy, native save feedback, or supported platform names add characters. The builder reads `options.html`, `options.js`, and `src/protocol.js` and requires FontTools plus Brotli.

```powershell
python -m pip install fonttools brotli
python apps/browser-extension/scripts/build-font.py <path-to-full-font.woff2>
```
