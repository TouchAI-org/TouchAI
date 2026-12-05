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

Behavior expectations were updated, but automated and visual test suites were not
run at the user's request. Validation is limited to static checks and the deployment
build; load-more screenshots are a separately requested design preview.
