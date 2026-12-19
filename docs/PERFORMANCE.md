# Timing and performing a particular take

A band member chooses a recording in Opnames or the song's Meespelen source list. The timing summary beside that source opens Timing. The playback controls keep ownership of the same media element. A separate editor accepts taps during playback and supports scrubbing, audition, copying, adjustment and preview. No write happens when opening the editor or accepting a proposal into the working copy.

## Screen plan

| Viewport | Persistent controls | Working area |
|---|---|---|
| 390 | Full-height dialog with safe insets, title and close above the scrubber, play and tap above the bottom inset | Single scrolling column. Select a passage to reveal its time, repeat, gap, removal and line controls. Preview replaces the list. |
| 1024 | Centred dialog, transport directly below the waveform | Horizontal timeline with draggable starts. Time inputs remain available to keyboard and touch. Rows wrap and the preview uses the same clock. |
| 1440 | Bounded dialog over the song or take with visible context | Same reading order. Constrain line length. Show the selected performance and copy offset before replacing the draft. |

An iframe has a time bar only. Local recordings can use permitted peaks, mapped through chapter bounds and cuts. There is no request for a provider's audio. A blocked link still has the manual clock. Stop or change of source invalidates the editor. Closing a dirty draft requires a deliberate choice. A failed or conflicting save leaves the draft open.

## One clock per performance

The band, song version and concrete recording with its chapter (or saved provider ID) identify a mapping. A reference, a personal favourite and the latest take resolve before lookup. Partijen share the underlying recording clock. The signature guards replacement, recutting and relinking. Every save carries a base revision, signature and song revision. Keep old revisions. Eerdere versies loads earlier snapshots on demand. Restore to a draft, preview and save as a new revision. Review stale maps explicitly. Drafts on private audio stay scoped to the author. Recheck access on read and write. An accessible published chapter never authorizes a request for its parent.

Blocks use increasing playable seconds at normal rate, independent of playback speed. An occurrence points to an arranged section index, or −1 for an instrumental passage outside the sheet. Two passes may target the same written section. Use the occurrence for looping and the section index for highlighting and stage turns. Clear the lyric and hold the page in a gap. Before the first block there is no active line. Each block has optional ordered starts and ends of sung lines. The editor keeps numbers and references separate from the song text.

Use confirmed timings first. Keep legacy stamps readable as an initial mapping for the original or first saved link, labelled for review. Line cues from lyric import belong to the original. Do not bind a take to another performance by default. Keep the written sheet and its previous revisions intact. Begin vanaf copies an eligible source and shifts the copy only. A proposal remains optional and cannot supersede a confirmed mapping.

## Acceptance

Use a synthetic recording with an eight-second lead-in, verse at eight seconds, chorus at 24, solo at 40, extra chorus at 64 and ending at 80. The second chorus loops at 64–80, the unused bridge never lights and no words appear in the solo. Check a second member, different take, 75% speed, seeks, switches to Partijen, stale saves, offline reads and revoked access. Exclude timing from public responses. Keep background suggestions and changing the sounding pitch independent of the chosen arrangement.
