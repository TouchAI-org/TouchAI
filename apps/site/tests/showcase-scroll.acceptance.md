# Hero showcase scroll acceptance

Issue: [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

- Given a viewport at least 700px tall with motion enabled and browser support
  for scroll timelines, when the user scrolls into the product showcase, then
  its mild perspective settles into a flat panel. The panel and its tab bar are
  centered together between the fixed navigation and the bottom safe area,
  including when the tabs occupy two rows on a phone.
- Given the showcase is pinned, when the user continues scrolling through four
  reading intervals, then clipboard, screenshot, file and webpage examples appear
  in order, each with its complete conversation. After the fourth interval the
  page resumes its ordinary flow. Scrolling back retraces the examples.
- Given the user selects a tab with a click or arrow key, when scrolling is idle,
  then that example stays selected. Continued scrolling starts from its interval;
  keyboard focus stays on the tab, including Home/End navigation.
- Given a selected case, when the user scrolls, clicks or uses the keyboard to
  select another, then the white highlight slides from its current position and
  fits the new tab, including moves between rows. With reduced motion it lands
  immediately.
- Given the page is unscrolled, when the first product scene becomes visible,
  then the assistant surface stays as a compact input bar centred in the scene.
  Once the whole scene is inside the viewport, continued scrolling unfolds the
  same surface symmetrically around its centre into the complete conversation.
  With reduced motion it starts in the expanded state.
- Given the user changes cases, when the scene updates, then the previous answer
  blurs away while the next answer sharpens in, and the TouchAI window itself
  stays in place. With reduced motion the content updates immediately.
- Given a short viewport, reduced motion, or no JavaScript, when the page opens,
  then no empty scroll runway is reserved. With JavaScript the tabs still work;
  without it the initial example remains readable. Changes to viewport height or
  motion preference update this behavior without creating duplicate listeners.

Requested visual scope: 48px desktop headline (responsive smaller screens), 20px
subtitle, equal 140×44px Hero actions, a subtle lighter lower edge on dark buttons,
transparent gradient navigation, tabs below the panel, the original icon and dark
text in the header, and the supplied SVG wordmark with black AI in the footer. Existing slogan-first
entrance, SSR content and SEO remain in place.

Use native sticky positioning and installed Motion scroll/animation utilities.
Scroll does not capture wheel/touch input, advance on a timer, or rebuild an
unchanged conversation on every frame. Listeners/observers are disposed on page
exit and when the viewport or motion preference disables the pinned experience.

Hero background regression: Given a fresh load or delayed animation modules, when
the slogan starts, then the background grows down from the top once. The first WebGL
frame already contains the full aurora, so switching from the static fallback
never clears the visible color. Modules arriving after the three-second content
fallback must not hide the background again. With no JavaScript or reduced motion
the background remains visible.
