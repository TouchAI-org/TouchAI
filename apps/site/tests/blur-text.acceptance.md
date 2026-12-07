# Hero BlurText acceptance

Related to [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

The existing headline “让AI离你再近一点” uses React Bits' BlurText
blur preset: 10px blur, entry from 50px above, linear opacity/filter transition
and the supplied spring movement (bounce 0.35, visual duration 0.35 seconds).
Characters start 80ms apart so the Chinese headline settles within two seconds.
It plays once when entering the viewport. The centered headline uses a locally
bundled subset of atelierAnchor's Smiley Sans (得意黑) at weight 400. At the
default text size it is 56px on desktop, 48px on tablets, 40px on phones and
36px at widths of 360px or less. If the slogan changes, regenerate the subset using the WOFF2 from
[Smiley Sans v2.0.1](https://github.com/atelier-anchor/smiley-sans/releases/tag/v2.0.1):

```sh
uv run --no-project --with 'fonttools[woff]' apps/site/scripts/subset-hero-font.py SmileySans-Oblique.ttf.woff2 '让AI离你再近一点'
```

The subset is named TouchAI Hero to respect the reserved names. The copyright
notice and SIL Open Font License are distributed at `/licenses/smiley-sans.txt`.
Its 1.9KB WOFF2 is preloaded in the document head so the selected face is ready
for the first layout, without a fallback-font width change during entry.

- Given the homepage is visible, when the headline enters the viewport, then
  characters sharpen and settle from left to right, leaving the complete
  headline visible with no continuous animation.
- Given the animation module loads slowly, when the first frame paints, then
  the headline starts hidden and enters once, without a visible-to-hidden flash.
- Given a desktop or phone homepage, when its entrance begins, then the slogan
  starts first, followed by navigation, subtitle, actions and the product preview.
  These groups start while the slogan is still appearing, even if its module
  arrives later than the page interaction module.
- Given the animation module is unavailable for three seconds, when the fallback
  restores the heading, then a late module never hides that heading again.
- Given a section link keeps the slogan offscreen, when the fallback restores
  the first-screen content and the user returns to it, then it stays readable
  without restarting the entrance.
- Given a narrow phone screen, when the headline wraps, then it remains inside
  the screen, keeps Latin words together and does not start a line with a comma.
- Given JavaScript is disabled or the animation script cannot load, when the
  homepage opens, then its complete server-rendered heading remains visible.
- Given the browser requests reduced motion, when the page opens or that
  preference changes during playback, then the complete heading is shown still.
- Given playback is interrupted by removing its component, when it is detached,
  then its animations and observer are stopped.

Use the existing Motion library's JavaScript implementation with native Astro
markup. The original React Bits notice is available at `/licenses/react-bits.txt`.
Only the requested blur preset is needed; no React runtime, loop, hover mode or
additional animation presets are introduced. Acceptance requires zero layout
shift from the heading and no retained animation work after playback completes.

Other page content enters in groups with an 18px upward fade over 0.68 seconds,
using a default 0.12-second delay. Navigation, subtitle, actions and the product
preview follow the slogan's actual start after 0.24 seconds, with 0.1-second
stagger increments; lower sections and footer groups enter once in view.
The headline does not also receive the group animation. Reduced motion and
unavailable scripts leave all content readable, including content below the fold.
