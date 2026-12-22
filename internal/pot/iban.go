package pot

import (
	"errors"
	"strings"
)

// ErrIBAN: the text is not a valid IBAN (wrong form, length or check digits).
var ErrIBAN = errors.New("invalid IBAN")

// ibanLength: the fixed length per country for the SEPA countries and a few
// neighbours. Other countries pass on form and the mod-97 check alone.
var ibanLength = map[string]int{
	"AD": 24, "AT": 20, "BE": 16, "BG": 22, "CH": 21, "CY": 28, "CZ": 24, "DE": 22, "DK": 18,
	"EE": 20, "ES": 24, "FI": 18, "FR": 27, "GB": 22, "GI": 23, "GR": 27, "HR": 21, "HU": 28,
	"IE": 22, "IS": 26, "IT": 27, "LI": 21, "LT": 20, "LU": 20, "LV": 21, "MC": 27, "MT": 31,
	"NL": 18, "NO": 15, "PL": 28, "PT": 25, "RO": 24, "SE": 24, "SI": 19, "SK": 24, "SM": 27,
}

// NormIBAN returns s as an IBAN in its stored form (upper case, no spaces
// or dashes) after checking the form, the country's length and the ISO
// 13616 mod-97 check digits. Typing errors of one digit or a swap of two
// are caught by the check.
func NormIBAN(s string) (string, error) {
	var b strings.Builder
	for _, r := range strings.ToUpper(s) {
		switch {
		case r == ' ' || r == '-' || r == '.' || r == '\u00a0':
		case r >= 'A' && r <= 'Z' || r >= '0' && r <= '9':
			b.WriteRune(r)
		default:
			return "", ErrIBAN
		}
	}
	v := b.String()
	if len(v) < 15 || len(v) > 34 {
		return "", ErrIBAN
	}
	for i := 0; i < 4; i++ {
		c := v[i]
		if i < 2 && (c < 'A' || c > 'Z') || i >= 2 && (c < '0' || c > '9') {
			return "", ErrIBAN
		}
	}
	if n, ok := ibanLength[v[:2]]; ok && len(v) != n {
		return "", ErrIBAN
	}
	if ibanMod97(v[4:]+v[:4]) != 1 {
		return "", ErrIBAN
	}
	return v, nil
}

func ibanMod97(s string) int {
	r := 0
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 'A' && c <= 'Z' {
			n := int(c-'A') + 10
			r = (r*100 + n) % 97
		} else {
			r = (r*10 + int(c-'0')) % 97
		}
	}
	return r
}

// GroupIBAN writes a stored IBAN in groups of four, as banks print it.
func GroupIBAN(v string) string {
	var b strings.Builder
	for i := 0; i < len(v); i += 4 {
		if i > 0 {
			b.WriteByte(' ')
		}
		b.WriteString(v[i:min(i+4, len(v))])
	}
	return b.String()
}
