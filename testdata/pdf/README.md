# PDF fixtures

Original files for the PDF reader (`web/src/pdf/`, tests in `web/src/pdf/pdf.test.ts`).
Every file here is made for this repository; none comes from a band or a publisher.

| File | Made with | What it exercises |
|---|---|---|
| `sheet.ps` → `sheet.pdf` | `gs -sDEVICE=pdfwrite -dNOPAUSE -dBATCH -dEmbedAllFonts=false -dSubsetFonts=false -sOutputFile=sheet.pdf sheet.ps` | An original chords-over-lyrics sheet; base-14 fonts not embedded (drawn with a fallback face), strokes, a dash, a grey fill, reading-order text |
| `sheet.ps` → `rc4.pdf` | `gs -sDEVICE=pdfwrite -dNOPAUSE -dBATCH -sOwnerPassword=owner -dEncryptionR=3 -dKeyLength=128 -sOutputFile=rc4.pdf sheet.ps` | Standard security handler R3 (RC4 128) with an empty user password; embedded CFF fonts |
| `type3.ps` → `type3.pdf` | `gs -sDEVICE=pdfwrite -dNOPAUSE -dBATCH -sOutputFile=type3.pdf type3.ps` | A Type 3 font of note heads and a sharp (glyph procedures, FontMatrix) |
| `scan-flate.pdf`, `scan-g4.pdf`, `scan-jpeg.pdf` | An original 600×800 line drawing, `magick drawing.png -compress <Zip\|Group4\|JPEG> scan-….pdf` | Scanned pages: Flate, CCITT G4 (decoded by the reader) and DCT (handed to the browser) |
