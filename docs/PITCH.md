# Pitch, tuning and speed

A band can correct a recording that sounds slightly flat. An individual musician can rehearse in a different key or at a different speed. All three are independent. Changing any of them leaves the file, score, cue points, chapters and downloads intact.

## Playback choices

- **Stemming van de opname** corrects this exact recording by −100 to +100 cents for everyone who can hear it in the band player. A flat A at 432 Hz needs about +32 cents to reach 440 Hz, using `1200 × log₂(440 / 432)`. The uploader or a current helper can preview a correction and explicitly save it. Closing discards a pending preview. Saving zero clears a correction.
- **Voor mij** shifts by up to one octave each way in half steps. The setting is per member, workspace, recording or track group and device. An unsaved local file gets a temporary setting. Changing it never changes the chart or other listeners' settings.
- **Luisteren** carries the setlist transpose on each queue item, including repeated songs. Meespelen on stage uses the set and stage transpose. A performance key replaces the normal practice offset. The personal chart view and capo never add another shift. The correction still applies in the gig key. This assumes the recorded performance matches the base chart key.
- **Origineel** bypasses both shifts immediately. Reset returns to the performance key or zero personal steps with the shared correction. The speed control still works.
- Local media keeps pitch at the selected playback speed. An [embedded YouTube player](https://developers.google.com/youtube/iframe_api_reference#Playback_rate) controls its own sound. Ask only for speeds offered by that video, show the confirmed speed and retain the user's local practice speed independently. [Spotify's embed controller](https://developer.spotify.com/personal/documentation/embeds/references/iframe-api) exposes no rate control. Explain this in the player. Keep the manual clock for external links and the usual blocked or disabled embed fallback. No iframe audio passes through Akkoord.

## Why process in the browser

| Approach | Benefit | Cost or limitation |
| --- | --- | --- |
| FFmpeg render | [rubberband](https://ffmpeg.org/ffmpeg-filters.html#rubberband) can shift while preserving tempo when compiled with librubberband. Alternatively use asetrate by the pitch ratio, resample, then atempo by its reciprocal. | FFmpeg is optional. Every new key and cents preview requires work, delayed playback and another private derivative or stream. All stems would need matched rendering. |
| Partijen worker | Provides compute for costly separation and could render fixed variants. | Requires an installed worker, queueing and transferring private material. Does not cover local files or offline key changes. |
| [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) on the listening bus | Immediate adjustment with the same code on servers with or without FFmpeg. One stereo effect after the stem mixer covers solo, mute and the whole mix. | Uses the listener's CPU. Requires a secure context and Web Audio. Background playback can be suspended on phones. |

Use the browser path. The app self-hosts and precaches the hashed worklet with its shell. A local file can be shifted offline. This adds no recording cache or persisted copy of protected band tuning. Loading band media and fetching or saving its correction still require access to the server. Audio may begin at original pitch until the module and correction are available. If unavailable, keep playback and explain the limitation. At zero offset the worklet is disconnected. An element already routed through Web Audio remains routed for its lifetime, even after bypass.

### Processing budget

The ratio is `2 ** ((100 × steps + correction) / 1200)`. One output frame per input frame keeps transport speed, loops and chapter boundaries on the source clock. Two overlapping grains read the recent stereo signal at that ratio. A waveform similarity search on the stronger channel selects a common splice for both channels. A raised cosine crossfade smooths the join. Seeking clears the delay line. The stereo ring is 64 KiB. A 512-frame hop at 48 kHz gives about 94 searches per second, each comparing roughly 350 candidates of 64 samples. Nominal algorithmic delay is 2,304 frames (48 ms at 48 kHz), plus splice variation and device latency. These are design estimates, not phone benchmarks. Large shifts of dense chords and percussion can smear attacks or introduce modulation. Use the original for precise editing and comparison.

### Access and verification

The protected recording endpoint `GET/PUT /api/recordings/{id}/tuning` checks current membership and recording visibility. PUT requires edit rights, the exact audio revision and previous tuning revision. Each save appends a snapshot independent of the chapter document. Replaced audio starts at zero. A stale base returns 409 and the current value for explicit review. Private rounds keep their existing audience.

The pure signal checks use both directions, cents, octaves, stereo and seek reset. The browser journeys `pitch` and `pitchnofx` measure the speaker path with a synthesized 440 Hz recording, including personal and shared changes, bypass and a transposed set. The latter explicitly disables FFmpeg and ffprobe. Use a standard server with both present for the former to cover both configurations. The embed test uses provider stubs.
