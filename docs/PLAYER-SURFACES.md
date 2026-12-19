# Nu speelt · recordings and Meespelen

## Layout decisions

The starting views had a transport inside a second song panel. At 390 px a take with four faders occupied almost the entire sheet. Full screen hid the song tools and showed a queue with a single placeholder. A musician should be able to check the selected take, start a loop, adjust a mix and read the sheet without changing the clock.

| Width | Mini | Nu speelt | Full screen |
|---|---|---|---|
| 390 px phone | Source and title, time, play, short jumps and expand. The seek bar stays inside the safe area. | Bottom sheet with a sticky source/title and size controls. Open the source picker in place. Keep the sheet visible above the timeline and transport. Meer reveals timing, practice options, count-in and mix. Wrap long take names and let the panel scroll vertically. | Keep play and seek in the main view. The Meespelen button opens source, timing, count-in and mixer as a bottom sheet with its own close button. Escape dismisses the sheet first. |
| 1024 px tablet | Keep the current source visible beside an open inspector. | Right panel up to 580 px. The inspector narrows it. Shorten the jumps group before squeezing buttons. | Transport and song timeline in the flexible column, a collapsible song tools column beside them. Keep at least 300 px for the tools. |
| 1440 px desktop | Keep the same compact bar and keyboard controls. | Same panel width as tablet. Leave space for the song and inspector. | A larger visualisation or selected provider, section blocks, time, transport and speed. Use the right column for song tools or the recording queue, according to source. |

Podium keeps its compact source name, clock and play button. Opening the panel from there and folding it back never takes over the page-turning keys.

## Shared controls

The player floats on every page, including while moving between Liedjes, Opnames, Setlijsten and Overleg. The page height is independent of the player height. The handle moves the expanded panel on larger screens. See [layout and checks](BOTTOM.md).

The recording workspace and both modes of Nu speelt use the same transport and audio speed selector. Nu speelt uses the same seekable waveform, A–B range control and player position commands for recordings and practice audio. The recording workspace keeps its editing features including zoom, markers and timed comments. Meespelen adds section repeat, count-in and source selection.

For uploaded tracks each authorized waveform comes from that recording’s peak data. Multiple stem tracks draw their envelopes on the same timeline. Partijen retain their source overview. A chapter maps back to the original audio through its start and skips. The player disregards late overview responses for a previous source. A device file, an embed or a metronome has no stored recording peaks. Keep the clock or progress control available according to source capability.

## Interaction and lifetime

- The mini bar reflects the session's source and song. Expanded and full views share the same Nu speelt header, seek bar, transport and options. Switching size keeps the active source, selection, loop, count-in, mix and speed.
- Leaving the song folds Meespelen into the mini bar. On phones, switching to another view folds either panel and leaves playback running. Status messages clear the current player height and navigation.
- On a phone Meespelen starts as one row. The picker opens on request. Expanding the mini bar opens the waveform and controls directly. Pressing play during the permission check waits for that selection. With no saved selection, uploaded track or external link, explicit playback prefers the reference and then the newest shared take. A private round requires explicit selection.
- The source selector offers accessible tracks, take shortcuts and specific takes, a local file, supported links and the metronome. Once a choice is made the list folds, leaving the source and take details visible. Only that source's timing summary and entry to Uitlijnen belong here. Editing happens on its own screen.
- For songs, previous and next refer to sections. Full screen keeps the same song controls, replacing the recording queue with Meespelen. Recording-only actions, votes, notes and requests do not apply to a song session. Manual clocks have no invented duration. An embedded player supplies its clock, never media bytes for analysis.
- Closing full screen returns to the same control in Nu speelt. Closing the player releases its session. The compact view keeps a mounted iframe alive. Full screen may move that iframe only when the browser supports a state-preserving DOM move. Otherwise the embed stays in Nu speelt.
- Browser coverage lives in `tracksplay.mjs`, `player.mjs`, `playerfull.mjs`, `play.mjs`, `followset.mjs`, `embed.mjs` and `partijen.mjs`. Physical mobile lock-screen behaviour still requires a device check.
