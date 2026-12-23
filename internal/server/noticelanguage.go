package server

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"time"
)

// The recipient's explicit preference follows the account across bands. There
// is no browser to negotiate with at delivery time. In particular, never infer
// a recipient's language from the sender or a recovery request.
type noticeLanguage uint8

const (
	noticeNL noticeLanguage = iota
	noticeEN
	noticeDE
	noticeFR
)

var noticeCodes = [...]string{"nl", "en", "de", "fr"}

func (s *server) noticeLanguage(ctx context.Context, acct int64) noticeLanguage {
	if acct <= 0 {
		return noticeNL
	}
	doc, err := s.st.MemberSettings(ctx, acct)
	var prefs struct {
		Lang string `json:"lang"`
	}
	if err == nil && json.Unmarshal(doc.Settings, &prefs) == nil {
		for lang, code := range noticeCodes {
			if code == prefs.Lang {
				return noticeLanguage(lang)
			}
		}
	}
	return noticeNL
}

func (l noticeLanguage) line(key string, args ...any) string {
	phrases := noticePhrases[key]
	text := phrases[l]
	if text == "" {
		text = phrases[noticeNL]
	}
	if len(args) == 0 {
		return text
	}
	return fmt.Sprintf(text, args...)
}

var noticeMonths = [...][12]string{
	nlMonths,
	{"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"},
	{"Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"},
	{"janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"},
}

var noticeWeekdays = [...][7]string{
	{"zo", "ma", "di", "wo", "do", "vr", "za"},
	{"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"},
	{"So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"},
	{"dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."},
}

func (l noticeLanguage) day(d string) string {
	t, err := time.Parse(time.DateOnly, d)
	if err != nil {
		return d
	}
	num := strconv.Itoa(t.Day())
	if l == noticeDE {
		num += "."
	}
	if l == noticeFR && t.Day() == 1 {
		num = "1er"
	}
	return num + " " + noticeMonths[l][t.Month()-1]
}

// when: "do 8 januari, 19:30, Oefenhok Noord" (the weekday, the day, the
// start or else the day part, and the place when there is one).
func (l noticeLanguage) when(d, start, part, place string) string {
	out := l.day(d)
	if t, err := time.Parse(time.DateOnly, d); err == nil {
		out = noticeWeekdays[l][t.Weekday()] + " " + out
	}
	if start != "" {
		out += ", " + start
	} else if part != "" {
		out += ", " + l.part(part)
	}
	if place != "" {
		out += ", " + place
	}
	return out
}

func (l noticeLanguage) date(d string) string {
	t, err := time.Parse(time.DateOnly, d)
	if err != nil {
		return d
	}
	return l.day(d) + " " + strconv.Itoa(t.Year())
}

// Only translate known codes. Free-form labels and names must survive intact.
func (l noticeLanguage) part(code string) string {
	switch code {
	case "ochtend", "middag", "avond":
		return l.line(code)
	}
	return code
}

func (l noticeLanguage) eventKind(code string) string {
	switch code {
	case "optreden", "repetitie", "studio", "jam":
		return l.line(code)
	}
	return code
}

func (l noticeLanguage) pending(kind string, n int) string {
	if n <= 1 {
		return l.line(kind + "One")
	}
	return l.line(kind, n)
}
