# Optional local song catalogue

The catalogue is disabled on a fresh install. A signed-in musician can search an enabled index without making a provider request. The index lives on the Akkoord host or, when the operator chooses it, on the paired storage worker (DESIGN §9, *Catalogue on the worker*). Either way the browser only talks to the Akkoord host. When the worker is unreachable, search says "Catalogus is nu niet bereikbaar" and lookup continues online. Searches never enqueue a refresh. The local index contains neither lyrics nor audio.

## Finding a recording

**Liedjes → Liedje zoeken** starts a sheet. **Voorbereiden → Aanvullen** works from the open song. **Meespelen → YouTube of Spotify…** searches for a playable link without a lyrics search. Opening these views does not contact a provider. **Alleen lokaal** queries Akkoord alone. File import, manual editing and on-device analysis remain independent.

**Opnames zoeken** asks the server for recording candidates. It uses exact local matches first, then iTunes and MusicBrainz when needed. The browser independently searches LRCLIB by artist and title for lyrics. Selecting a result can request further metadata, links and a small Cover Art Archive preview. An accepted cover is stored as a URL. An untimed chord sequence becomes an editable Schema section with source credit. Inspect it alongside a timed proposal when available. It does not infer a vocal alignment. No implicit downloads or automatic song changes follow a search.

The admin can configure a Spotify client ID and secret, enable Deezer or configure a YouTube Data API key. A pasted YouTube video can use oEmbed without a key. The server returns only the presence of credentials. Keys are stored in the application database, so protect that file and its backups. The YouTube search counter is a local limit of 100 attempts per Pacific day. Other clients on the same project can reduce actual availability. Logs and audit entries exclude keys and query text.

## Operator controls

Open **Beheer → Server → Lokale muziekcatalogus**. Select the datasets, the MusicBrainz scope and the cadence. Saving enables the scheduler and can start the first download immediately. Clearing a dataset removes it from search and stops its refresh. The settings use a revision check and are audited. **Nu bijwerken** requests an early check. **Status vernieuwen** reads progress and the last installed row count, download bytes and index size. Before the first download, the displayed transfer size is an estimate.

The same persistent settings are available from the CLI. This example enables only MusicBrainz on a fresh server and runs one check in the foreground.

```sh
akkoord admin refresh-index -data /path/to/akkoord.db -musicbrainz=true -scope links -cadence monthly
```

- Unspecified switches keep their current values. Use `-musicbrainz=true|false`, `-chordonomicon=true|false`, `-choco=true|false`, `-scope links|all` and `-cadence weekly|monthly`. Without settings flags the command refreshes enabled sources only.
- `-configure-only` saves changes and exits without the foreground check. An active server still checks its saved settings hourly and at startup. Monthly is 30 days, weekly is 7. A failed refresh normally retries after 12 hours. The CLI and scheduler share one SQLite writer lock outside the app database.
- The catalogue index and song lookup are free in every plan. Plans never switch them off or limit them, also on a server that charges bands for other features. Chordonomicon and the optional Deezer and Spotify lookups need no separate server declaration. Earlier saved song revisions remain band data.
- Run the CLI as the Akkoord service user. The directory next to the database (`/path/to/akkoord.db.catalogue/` in this example) must be writable and private to this installation. The existing app database holds only configuration and audit entries. The sidecar indices can be rebuilt and need no Litestream backup. To reclaim all disk space, disable the datasets, stop the server and any CLI refresh and remove only that catalogue directory.

## Sources and evidence

| Source | What is indexed | Transfer and free space required |
|---|---|---|
| [MusicBrainz core](https://musicbrainz.org/doc/MusicBrainz_Database/Download), [CC0](https://musicbrainz.org/doc/About/Data_License) | The latest full core dump, with artist credits, recording titles, durations and MusicBrainz identifiers. The default subset keeps recordings with an ISRC or a supported Spotify or YouTube link. A recording retains at most one value of each type. Choose **Alle opnames** for the complete recording table. | Approximately 7 GB per changed release. Allow at least 25 GiB free for the subset or 42 GiB for all recordings. |
| [Chordonomicon v2](https://huggingface.co/datasets/ailsntua/Chordonomicon), CC BY-NC 4.0 | A chord progression only on an exact Spotify track ID. Unlinked rows are excluded. | Pinned CSV, 264,198,044 bytes. At least 2 GiB free. |
| [ChoCo v1.0.0](https://zenodo.org/records/7706751), [CC BY 4.0 collections](https://github.com/smashub/choco/blob/v1.0.0/LICENSE.md) | Artist and title lookup on an allowlist of JAMS partitions. Excludes Chordify, Mozart Piano Sonatas and Jazz Audio-Aligned Harmony. | Pinned archive, 467,069,896 bytes. At least 2 GiB free. |

Chord suggestions are editable sequences. Section tags, timings and unsupported chord symbols are omitted. Source credits and licence links are also available on `/licenties`. [OpenEWLD](https://github.com/00sapo/OpenEWLD#license) is excluded because its author and work-title metadata is CC BY-NC 3.0. The CC0 data covers genres and styles and cannot identify the songs.

The MusicBrainz fetch uses the published SHA-256 manifest. Chordonomicon uses the pinned revision and SHA-256. Zenodo provides MD5 for its frozen ChoCo archive, used only for transport integrity over HTTPS. The pinned releases need an application update to ingest a newer version. Fixed HTTPS hosts and restricted redirects apply to all downloads. A partial download can resume for the same checksum if the remote host supports byte ranges. Otherwise a complete response starts from zero.

Only one dataset builds at a time. The admission floor is the larger of the table allowance and three times the current index size. Unknown free space fails closed. Leave additional headroom for incoming recordings and SQLite temporary files. During a build the worker rechecks settings and free space every five seconds. A failed or empty import leaves the prior index intact. The status shows the last successful installation date, which need not change after checking an unchanged source.

## Verification boundary

`TestCatalogueLifecycle` exercises a synthetic tar.bz2 download, staging, FTS lookup, scheduling and failed replacement. Other catalogue tests exercise both MusicBrainz scopes, exact track IDs, partition filters, permissions, stale settings, download resume, checksum rejection and disk admission. No real catalogue or band data is needed for those checks. The disk floors are operational allowances. Full production index sizes, build time and exact match rates require a separate operator-run measurement.
