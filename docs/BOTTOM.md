# Bottom controls

Only navigation, drawing tools and sheet undo reserve space. Samen lives in the header and moves into the existing Podium toolbar. Both sizes of Nu speelt float above those rows on every page, for all playback sources. Toasts sit above the controls.

## Layout

- The phone tabs already occupy a grid row. Podium has its own controls and page size. On stage the compact controls replace the tabs and mini. An explicitly opened panel sits above the stage controls.
- `bottom.ts` measures rendered rows with one ResizeObserver. A hidden tool costs zero. An off-screen iframe does not create another player slot. An open full-screen player owns its own layout.
- Each fixed row receives its distance from the bottom. The shell adds the safe inset once. Main content and the desktop inspector reserve only docked controls, excluding the tabs that the grid already accounts for. The sheet can fit the available height even in page mode. The player can scroll independently when its tools need more room. Tablet inspectors keep their full height beside the player. Opening a phone inspector folds playback. Expanding playback again overlays the sheet, whose contents can scroll clear of it.
- A contextual row should be mounted once, toggle `hidden` with its state and register with the shared layout. Avoid adding offsets to individual pages. The observer only writes changed measurements on the next animation frame.

## Nu speelt

Opening, folding or resizing a player leaves the page viewport and scroll position stable. The measured overlap adds scroll room after the content of pages, split panes and the song sheet. Centered previews use an absolute spacer to keep the fitted page in place. Above 700 px, drag the move handle, click it to switch sides or use arrow keys. Home restores the bottom right corner. The position lasts for the current player session. CSS keeps the panel within the usable area as the inspector, viewport or contents change.

On a phone, the default song player is one row. Play, source, Meer and close remain reachable. Selecting the source opens the picker. Meer opens the detailed controls including timing, speed, mix and the provider view. Minder returns to the row. Source problems remain readable with a way out. On phones leaving a view folds either player to the mini bar. Expanded panels are limited to 38% of the phone viewport or 48% on desktop, with scrolling inside the panel and a sticky header. All sizes keep the same clock, controls and mounted provider.

## Checks

`followset.mjs` combines real live set and ink controls, a persistent test toast, the song row and mini at 390, 820, 1024 and 1440 px. `tracksplay.mjs` compares the shell, sheet dimensions and scroll position before and after opening, scrolls the last line clear, and checks the compact row, expanded options and real loop toast on navigation. `player.mjs` checks the inspector and a recording above the tabs. It opens and folds the player over sets, calendar, recordings, conversations, practice and settings on desktop and phone. Pass `E2E_SHOTS` for the bottom layout captures.
