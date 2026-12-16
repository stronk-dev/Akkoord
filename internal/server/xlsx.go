package server

import (
	"archive/zip"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

// A minimal OOXML spreadsheet writer (no dependencies): inline strings and
// numbers, a bold style for headers, column widths. Enough for the Buma
// setlist, which mirrors the layout of Buma's own Excel form, and opens in
// Excel, LibreOffice and Numbers. No formulas, shared strings or dates.

type xcell struct {
	S    string
	N    *float64 // a number instead of S
	Bold bool
}

type xsheet struct {
	Name   string
	Widths []float64 // per column, in characters; 0 = default
	Rows   [][]xcell
}

func xs(s string) xcell       { return xcell{S: s} }
func xb(s string) xcell       { return xcell{S: s, Bold: true} }
func xn(v float64) xcell      { return xcell{N: &v} }
func xrow(c ...xcell) []xcell { return c }

// xcol: 0 → A, 25 → Z, 26 → AA.
func xcol(i int) string {
	s := ""
	for i++; i > 0; i = (i - 1) / 26 {
		s = string(rune('A'+(i-1)%26)) + s
	}
	return s
}

// xmlText escapes text for XML and drops characters XML 1.0 forbids.
func xmlText(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r == '<':
			b.WriteString("&lt;")
		case r == '>':
			b.WriteString("&gt;")
		case r == '&':
			b.WriteString("&amp;")
		case r == '"':
			b.WriteString("&quot;")
		case r == '\t' || r == '\n' || r == '\r' || r >= 0x20 && r != 0xFFFE && r != 0xFFFF:
			b.WriteRune(r)
		}
	}
	return b.String()
}

// sheetName: Excel allows 31 characters and none of []:*?/\ .
func sheetName(s string) string {
	s = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`[]:*?/\`, r) {
			return '-'
		}
		return r
	}, s)
	if r := []rune(s); len(r) > 31 {
		s = string(r[:31])
	}
	return s
}

func writeXLSX(w io.Writer, sheets []xsheet) error {
	z := zip.NewWriter(w)
	mod := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC) // stable bytes for the same content
	put := func(name, body string) error {
		f, err := z.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: mod})
		if err != nil {
			return err
		}
		_, err = io.WriteString(f, body)
		return err
	}
	const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n"
	var ct, wb, rels strings.Builder
	ct.WriteString(head + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
		`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
		`<Default Extension="xml" ContentType="application/xml"/>` +
		`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
		`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`)
	wb.WriteString(head + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`)
	rels.WriteString(head + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
	for i, sh := range sheets {
		n := strconv.Itoa(i + 1)
		ct.WriteString(`<Override PartName="/xl/worksheets/sheet` + n + `.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
		wb.WriteString(`<sheet name="` + xmlText(sheetName(sh.Name)) + `" sheetId="` + n + `" r:id="rId` + n + `"/>`)
		rels.WriteString(`<Relationship Id="rId` + n + `" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet` + n + `.xml"/>`)
	}
	ns := strconv.Itoa(len(sheets) + 1)
	rels.WriteString(`<Relationship Id="rId` + ns + `" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)
	ct.WriteString(`</Types>`)
	wb.WriteString(`</sheets></workbook>`)
	files := []struct{ name, body string }{
		{"[Content_Types].xml", ct.String()},
		{"_rels/.rels", head + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`},
		{"xl/workbook.xml", wb.String()},
		{"xl/_rels/workbook.xml.rels", rels.String()},
		{"xl/styles.xml", head + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
			`<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>` +
			`<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>` +
			`<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
			`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
			`<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
			`</styleSheet>`},
	}
	for _, f := range files {
		if err := put(f.name, f.body); err != nil {
			return err
		}
	}
	for i, sh := range sheets {
		var b strings.Builder
		b.WriteString(head + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)
		if len(sh.Widths) > 0 {
			b.WriteString(`<cols>`)
			for c, wd := range sh.Widths {
				if wd > 0 {
					fmt.Fprintf(&b, `<col min="%d" max="%d" width="%g" customWidth="1"/>`, c+1, c+1, wd)
				}
			}
			b.WriteString(`</cols>`)
		}
		b.WriteString(`<sheetData>`)
		for r, row := range sh.Rows {
			rn := strconv.Itoa(r + 1)
			b.WriteString(`<row r="` + rn + `">`)
			for c, cell := range row {
				if cell.N == nil && cell.S == "" {
					continue
				}
				ref := xcol(c) + rn
				st := ""
				if cell.Bold {
					st = ` s="1"`
				}
				if cell.N != nil {
					b.WriteString(`<c r="` + ref + `"` + st + `><v>` + strconv.FormatFloat(*cell.N, 'f', -1, 64) + `</v></c>`)
				} else {
					b.WriteString(`<c r="` + ref + `"` + st + ` t="inlineStr"><is><t xml:space="preserve">` + xmlText(cell.S) + `</t></is></c>`)
				}
			}
			b.WriteString(`</row>`)
		}
		b.WriteString(`</sheetData></worksheet>`)
		if err := put("xl/worksheets/sheet"+strconv.Itoa(i+1)+".xml", b.String()); err != nil {
			return err
		}
	}
	return z.Close()
}
