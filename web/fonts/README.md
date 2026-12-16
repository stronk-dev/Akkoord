# Fonts

Self-hosted so no page ever asks Google (or anyone) for a font (AGENTS.md rule 5).
Served content-hashed and immutable under `/assets/` and precached by the
service worker (`internal/server/assets.go`, `sw.go`).

| File | Source | Licence |
|---|---|---|
| `inter.woff2` (body, weights 400–800) | `ofl/inter/Inter[opsz,wght].ttf` from github.com/google/fonts (Inter 4.001, rsms/inter) | `OFL-Inter.txt` (SIL OFL 1.1) |
| `archivo.woff2` (headings, weights 500–800) | `ofl/archivo/Archivo[wdth,wght].ttf` from github.com/google/fonts (Archivo 2.001, Omnibus-Type/Archivo) | `OFL-Archivo.txt` (SIL OFL 1.1) |

Sources taken from google/fonts at commit `99c71a05dd6b9e1224bd42d3ecef52ad91f72f65`
(sha256 Inter TTF `29160a80…9031`, Archivo TTF `0e094a7d…5053`).

Both are variable fonts cut down with fontTools: the width and optical-size
axes pinned at their defaults, the weight axis limited to what the CSS uses,
and the glyphs limited to Latin plus Latin Extended (Dutch diacritics, ĳ) and
a few symbols (arrows, minus, ♭ ♮ ♯). Default layout features plus `tnum`
(tabular numbers). To regenerate:

```sh
U="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2190-2199,U+2212,U+2215,U+FEFF,U+FFFD,U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20C0,U+2113,U+266D-266F"
fonttools varLib.instancer -o inter.ttf 'Inter[opsz,wght].ttf' opsz=14 wght=400:800
fonttools varLib.instancer -o archivo.ttf 'Archivo[wdth,wght].ttf' wdth=100 wght=500:800
pyftsubset inter.ttf --unicodes="$U" --layout-features+=tnum --flavor=woff2 --output-file=inter.woff2
pyftsubset archivo.ttf --unicodes="$U" --layout-features+=tnum --flavor=woff2 --output-file=archivo.woff2
```
