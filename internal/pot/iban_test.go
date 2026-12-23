package pot

import "testing"

func TestNormIBAN(t *testing.T) {
	ok := map[string]string{
		"NL91ABNA0417164300":                "NL91ABNA0417164300",
		"nl91 abna 0417 1643 00":            "NL91ABNA0417164300",
		"BE68 5390 0754 7034":               "BE68539007547034",
		"DE89 3704 0044 0532 0130 00":       "DE89370400440532013000",
		"FR14 2004 1010 0505 0001 3M02 606": "FR1420041010050500013M02606",
		"GB82-WEST-1234-5698-7654-32":       "GB82WEST12345698765432",
	}
	for in, want := range ok {
		got, err := NormIBAN(in)
		if err != nil || got != want {
			t.Errorf("NormIBAN(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{
		"",
		"NL91ABNA0417164301",   // one digit off
		"NL91ABNA0417163400",   // two digits swapped
		"NL91ABNA04171643",     // too short for NL
		"NL91ABNA041716430000", // too long for NL
		"91NLABNA0417164300",
		"NL91 ABNA 0417 1643 0€",
		"https://pay.example/NL91ABNA0417164300",
	} {
		if v, err := NormIBAN(in); err == nil {
			t.Errorf("NormIBAN(%q) = %q, want an error", in, v)
		}
	}
	if g := GroupIBAN("NL91ABNA0417164300"); g != "NL91 ABNA 0417 1643 00" {
		t.Errorf("GroupIBAN = %q", g)
	}
}
