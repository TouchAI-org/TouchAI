# Dropdown motion — #881

The supplied React reference is adapted to the existing Vue/Reka primitives. The
product's surfaces, typography, spacing, radii, icons and focus treatment stay
owned by the design system. No React runtime or duplicate button is introduced.

## Acceptance

- Given a closed select, searchable select or action menu, opening it reveals the
  panel from its anchor with spring scale, a small offset and blur resolving to
  clear text. Choices enter from the right in a bounded stagger.
- Given a menu placed above its trigger, its panel moves from the trigger side.
  Collision handling and layout geometry remain owned by the existing host.
- Given an open select, its chevron rotates through 180 degrees. Choice hover
  retains the existing fill, and enabled choices give a small press response.
- Given a long list, the last choices do not wait for an unbounded sequence.
  Search updates remain immediately usable, without replaying the panel entrance.
- Given a closing menu, it stops accepting interaction while its exit completes.
  Immediate reopen, outside dismissal, keyboard selection and focus return retain
  their existing owners.
- Given slower/faster motion or reduced motion, the same shared preference applies
  to panels, choices and chevrons. Reduced motion leaves no blur or press scale.

## Implementation and verification scope

CSS presence animations retain Reka's animation-end cleanup. The spring easing is
generated from the installed Motion spring implementation and stored with the
shared motion tokens; no per-row timers, layout measurements or animation engine
are added. Main-window overlays retain their position-before-reveal lifecycle.

This is a presentation change. Per the user's standing instruction, unit, visual,
E2E and performance suites are not run. Validation uses targeted static checks,
the full isolated build, and exact-source/runtime verification on Xiaomi. Native
verification results are recorded separately from source inspection.
