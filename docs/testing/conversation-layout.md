# Conversation row spacing — #881

## Acceptance

- Given an expanded, running tool followed by a queued message, when the tool
  output grows or its details open and close, the queued bubble and its actions
  stay below the tool with the same message spacing as a completed reply.
- Given a priority message inserted after a streaming reply, the two rows retain
  that spacing before and after delivery.
- Given a delivered steer message, its preceding output, user bubble and following
  output share one process disclosure in chronological order, with one whole-turn
  duration and one set of reply actions. The final answer stays outside the fold.
- Given reopened history, the existing stored turn identities restore that same
  grouping. Separate turns remain separate even if their timestamps are equal.
- Given short or virtualized history, spacing is included in each measured row;
  switching between the two layouts does not remove it.
- Given the first request waiting for a reply with no pending messages, the
  loading row retains the existing space above the composer.
- Given an assistant reply with a work summary, no divider is visible while the
  request is running, including when the final answer starts streaming. Once the
  request finishes, the divider is visible only if the work can be collapsed.
- Given a long thought in progress, new text keeps the end in view without flashing
  the scrollbar. Manual scrolling still reveals the thumb and lets the reader
  keep their place.

## Scroll experience

- Given a profile without a saved scroll preference, General settings shows
  **Auto** first and selected in **Conversation scrolling**. Existing saved
  preferences retain their behavior.
- Given Auto and a reader following a live reply, work scrolls to the latest
  output. As soon as the answer text begins, the current turn's prompt bubble
  aligns below the toolbar with the process already folded and the answer's
  beginning visible, even when the answer is still only a line long. The same
  transition applies to providers with and without a declared final-answer phase.
  Later text and saving the reply leave that position intact.
- Given more tool work after answer text, the process reopens and Auto resumes
  following it. Commentary, active reasoning, tools and pending approvals do not
  trigger the reading transition.
- Given a reader who has scrolled away, the start of the answer respects their
  position. Manual scroll or navigation takes priority over automatic alignment.
- Given an open select menu, option titles and descriptions use the shared serif
  typeface. Descriptions still wrap to at most three lines.

## Ownership and verification

`ConversationPanel` owns inter-message padding. Message bodies do not own trailing
margins: a live body cannot know whether another message follows it, and row size
measurement must include the spacing.

Live projection and history reconstruction keep in-turn steering inside one assistant
message. Delivered steering is an ordered `user_message` presentation part alongside
reasoning, tools and text. It reuses the user bubble's input payload, including
attachments and editor snapshots. The process and reply actions consume that
single message; they do not regroup separate replies in the view.
Restarted request attempts retain their existing presentation behavior.

Existing prompt/response links delimit stored turns. A missing response link falls
back to the recorded end time, and a known new prompt always starts another turn.
History without turn records retains its legacy per-user boundaries. Database rows
and persisted JSON shapes are unchanged. Only the whole-turn duration is exposed;
the obsolete partial-duration transport has been removed.

Row spacing and steering were checked separately. Automatic alignment attaches to
the prompt and follows the reply's stable row key when the live reply is saved.
Scroll room for a short answer does not count toward the measured window height.
Visible text without a declared phase uses the same reading state for folding
and alignment while the model has no active work. The browser checks cover both
phase cases after multiple searches at 420px and 750px, resumed work and a reader
who is viewing earlier messages.
Release performance evidence requires the native app on the same device and
WebView as the baseline.
