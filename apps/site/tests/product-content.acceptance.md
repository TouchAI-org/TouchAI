# Product content refresh

Related to [#617](https://github.com/TouchAI-org/TouchAI/issues/617).

This is website content and presentation work. The desktop runtime is unchanged.

- Given a visitor is learning about TouchAI, when reading the search section,
  then source selection, parallel search, page reading and source citations are
  explained as parts of one research flow.
- Given a visitor reads the privacy section, then local masking is explicitly
  opt-in and describes detected text, outgoing placeholders, local restoration
  and reviewable records. It does not promise that all data stays on the device.
- Given a visitor reads about the knowledge base, then organizing and reusing
  personal material is shown as a product capability without a development badge.
  The user confirmed this website will launch together with the feature.
- Given a visitor wants the new search and privacy features, when choosing the
  Beta download, then the link opens the verified 1.3.0-beta.5 release. Stable
  downloads remain clearly identified as 1.2.2.
- Given a visitor opens the keyboard palette, when choosing search, privacy or
  knowledge-base content, then it closes and scrolls to the matching section.
- Given a narrow phone or disabled JavaScript, then all feature copy, source
  links, knowledge-base content and download choices remain available.

Copy/layout use the repository's pure-layout TDD exception. The added palette
destinations are checked through their browser-visible navigation behavior.

## Evidence boundary

Verified against `origin/main` at
`58303807ca3f05d7212404c635bf5b6db440313b` on 2026-12-03.
The `1.3.0-beta.5` release is published and is a prerelease.

- Search: `apps/desktop/src/modules/tools/builtin/web-search/configuration.ts`,
  `routing.ts`, `sources.ts`; release notes for 1.3.0-beta.5.
- Privacy: `apps/desktop/src/modules/privacy/settings.ts`, `filter.io.ts`,
  `masking.ts`, `review.ts`; `apps/desktop/src/config/privacy.ts`.
  Protection defaults to disabled. Detailed originals are memory-only and bounded;
  do not promise permanent access to every replacement or perfect detection.
- Data management: `apps/desktop/release-notes/1.3.0-beta.5.json`, change #802.
- Files, folders and queued messages: release notes for 1.3.0-beta.4, changes
  #798 and #796.
- Knowledge base: the user's confirmed co-launch requirement. Copy describes
  organizing, questioning and reusing personal material, without inferring a
  format list, automatic sync, permanent memory or release date. This is the
  planned launch website, not a claim about the currently downloadable Beta.
