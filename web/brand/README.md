# Akkoord brand

Logo: low-poly amber pick with a face, wearing a tilted green eighth note as a hat ("version 2").

| File | Use |
|---|---|
| `akkoord-logo.svg` | master logo, transparent |
| `akkoord-logo-512.png`, `-1024.png` | README, social, docs |
| `akkoord-logo-mail.png` | 96 px logo, sent inline (cid:) in e-mail |
| `akkoord-logo-tile.svg` | logo on cream tile (#fff7ec), for app icons |
| `favicon.svg`, `favicon.ico` (16/32/48) | browser tab |
| `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png` | home screen / PWA manifest |
| `akkoord-mascot.js` | animated web component |

## Spotify's logo (not Akkoord's, not public domain)

`spotify-logo-black.svg`, `spotify-logo-white.svg` (the full logo) and `spotify-icon-black.svg`, `spotify-icon-white.svg` (the icon) are Spotify's trademarks, downloaded unmodified from Spotify's Design Guidelines (developer.spotify.com/documentation/design, *Download Full Logo* and *Download Icon*, the 2024 RGB files; only the file names changed). The Unlicense does not cover them. Akkoord uses them only as Spotify requires for attribution (Developer Policy II.4–II.5) next to Spotify content and playback (`web/src/app/spotifybrand.ts`, DESIGN §7.0c): never altered, recoloured, cropped, combined with another mark or used as Akkoord's own; black on light backgrounds, white on dark; the full logo at least 70 px wide, the icon at least 21 px and only where the full logo does not fit; half the icon's height kept clear around it.

```html
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/brand/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
<script type="module" src="/brand/akkoord-mascot.js"></script>

<akkoord-mascot follow style="width:48px"></akkoord-mascot>
```

Mascot states (`state` attribute = resting state, `el.play(state, ms?)` = one-shot):
- `idle` – floats, blinks, eyes follow the pointer (with `follow`), winks on hover
- `strum` – loading/saving
- `nod` – "Akkoord!": a bandmate approved a change (happy eyes, note burst)
- `shake` – error / save conflict (frown, drooping note)
- `sing` – stage mode / setlist playback
- `wink` – hover, small successes

Respects `prefers-reduced-motion`. No dependencies.

Palette: amber `#7a201c → #fad68c` (facets), green `#3d7330 #4f8a3c #6aa84f #8cc26a` (note), ink `#0b1117`, cream `#fff7ec`, accent `#e2662c`.
