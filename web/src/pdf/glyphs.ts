// Glyph names, Unicode and the simple-font encodings (ISO 32000-1 Annex D).
// A subset of the Adobe Glyph List: Latin, punctuation and ligatures, which is
// what song sheets carry; uniXXXX, uXXXX[XX] and the like are parsed.

const NAMES: Record<string, number> = {};
const add = (s: string, from: number) => s.split(' ').forEach((n, i) => { if (n !== '-') NAMES[n] = from + i });
add('space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at', 0x20);
add('A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave', 0x41);
add('a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde', 0x61);
add('nbspace exclamdown cent sterling currency yen brokenbar section dieresis copyright ordfeminine guillemotleft logicalnot sfthyphen registered macron degree plusminus twosuperior threesuperior acute mu paragraph periodcentered cedilla onesuperior ordmasculine guillemotright onequarter onehalf threequarters questiondown', 0xa0);
add('Agrave Aacute Acircumflex Atilde Adieresis Aring AE Ccedilla Egrave Eacute Ecircumflex Edieresis Igrave Iacute Icircumflex Idieresis Eth Ntilde Ograve Oacute Ocircumflex Otilde Odieresis multiply Oslash Ugrave Uacute Ucircumflex Udieresis Yacute Thorn germandbls', 0xc0);
add('agrave aacute acircumflex atilde adieresis aring ae ccedilla egrave eacute ecircumflex edieresis igrave iacute icircumflex idieresis eth ntilde ograve oacute ocircumflex otilde odieresis divide oslash ugrave uacute ucircumflex udieresis yacute thorn ydieresis', 0xe0);
add('Amacron amacron Abreve abreve Aogonek aogonek Cacute cacute Ccircumflex ccircumflex Cdotaccent cdotaccent Ccaron ccaron Dcaron dcaron Dcroat dcroat Emacron emacron Ebreve ebreve Edotaccent edotaccent Eogonek eogonek Ecaron ecaron Gcircumflex gcircumflex Gbreve gbreve Gdotaccent gdotaccent Gcommaaccent gcommaaccent Hcircumflex hcircumflex Hbar hbar Itilde itilde Imacron imacron Ibreve ibreve Iogonek iogonek Idotaccent dotlessi IJ ij Jcircumflex jcircumflex Kcommaaccent kcommaaccent kgreenlandic Lacute lacute Lcommaaccent lcommaaccent Lcaron lcaron Ldot ldot Lslash lslash Nacute nacute Ncommaaccent ncommaaccent Ncaron ncaron napostrophe Eng eng Omacron omacron Obreve obreve Ohungarumlaut ohungarumlaut OE oe Racute racute Rcommaaccent rcommaaccent Rcaron rcaron Sacute sacute Scircumflex scircumflex Scedilla scedilla Scaron scaron Tcommaaccent tcommaaccent Tcaron tcaron Tbar tbar Utilde utilde Umacron umacron Ubreve ubreve Uring uring Uhungarumlaut uhungarumlaut Uogonek uogonek Wcircumflex wcircumflex Ycircumflex ycircumflex Ydieresis Zacute zacute Zdotaccent zdotaccent Zcaron zcaron longs', 0x100);
add('figuredash endash emdash afii00208 - - quoteleft quoteright quotesinglbase quotereversed quotedblleft quotedblright quotedblbase - dagger daggerdbl bullet - onedotenleader twodotenleader ellipsis', 0x2012);
Object.assign(NAMES, {
  florin: 0x192, circumflex: 0x2c6, caron: 0x2c7, breve: 0x2d8, dotaccent: 0x2d9, ring: 0x2da, ogonek: 0x2db, tilde: 0x2dc, hungarumlaut: 0x2dd,
  perthousand: 0x2030, guilsinglleft: 0x2039, guilsinglright: 0x203a, fraction: 0x2044, Euro: 0x20ac, trademark: 0x2122, minus: 0x2212,
  fi: 0xfb01, fl: 0xfb02, ff: 0xfb00, ffi: 0xfb03, ffl: 0xfb04, quotesingle: 0x27, grave: 0x60, nbspace: 0xa0, sfthyphen: 0xad,
  hyphen: 0x2d, space: 0x20, Delta: 0x394, Omega: 0x3a9, mu: 0xb5, pi: 0x3c0, sharp: 0x266f, flat: 0x266d, natural: 0x266e,
  musicalnote: 0x266a, musicalnotedbl: 0x266b, arrowright: 0x2192, arrowleft: 0x2190, degree: 0xb0, middot: 0xb7, uni00A0: 0xa0,
  Tcedilla: 0x162, tcedilla: 0x163, commaaccent: 0x326, dotlessj: 0x237, apostrophe: 0x27, overline: 0x203e, lozenge: 0x25ca,
});
const BY_CODE = new Map<number, string>();
for (const [n, u] of Object.entries(NAMES)) if (!BY_CODE.has(u) || n.length < BY_CODE.get(u)!.length) BY_CODE.set(u, n);
BY_CODE.set(0x20, 'space'); BY_CODE.set(0x2d, 'hyphen'); BY_CODE.set(0x27, 'quotesingle'); BY_CODE.set(0x60, 'grave');

/** The Unicode text of a glyph name, or '' when unknown. */
export function nameToUnicode(name: string): string {
  const base = name.split('.')[0];
  if (NAMES[base] !== undefined) return String.fromCodePoint(NAMES[base]);
  let m = /^uni((?:[0-9A-F]{4})+)$/.exec(base);
  if (m) return m[1].match(/.{4}/g)!.map(h => String.fromCharCode(parseInt(h, 16))).join('');
  m = /^u([0-9A-F]{4,6})$/.exec(base);
  if (m) { const c = parseInt(m[1], 16); return c <= 0x10ffff ? String.fromCodePoint(c) : '' }
  if (base.includes('_')) return base.split('_').map(nameToUnicode).join('');
  if (/^[A-Za-z]$/.test(base)) return base;
  return '';
}
/** A glyph name for a Unicode code point. */
export function unicodeToName(cp: number): string {
  return BY_CODE.get(cp) ?? (cp < 0x10000 ? 'uni' + cp.toString(16).toUpperCase().padStart(4, '0') : 'u' + cp.toString(16).toUpperCase());
}

export type Encoding = (string | undefined)[];
function fromUnicode(chars: string): Encoding {
  const e: Encoding = new Array(256);
  for (let i = 0; i < 256; i++) { const c = chars.charCodeAt(i); if (c && c !== 0xfffd) e[i] = unicodeToName(c) }
  return e;
}
const decodeBytes = (label: string) => { try { return new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i)) } catch { return '' } };

let std: Encoding | null = null, win: Encoding | null = null, mac: Encoding | null = null;
export function standardEncoding(): Encoding {
  if (std) return std;
  const e: Encoding = new Array(256);
  for (let i = 0x20; i < 0x7f; i++) e[i] = unicodeToName(i);
  e[0x27] = 'quoteright'; e[0x60] = 'quoteleft';
  const hi = 'exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl - endash dagger daggerdbl periodcentered - paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand - questiondown - grave acute circumflex tilde macron breve dotaccent dieresis - ring cedilla - hungarumlaut ogonek caron emdash'.split(' ');
  hi.forEach((n, i) => { if (n !== '-') e[0xa1 + i] = n });
  Object.assign(e, { 0xe1: 'AE', 0xe3: 'ordfeminine', 0xe8: 'Lslash', 0xe9: 'Oslash', 0xea: 'OE', 0xeb: 'ordmasculine', 0xf1: 'ae', 0xf5: 'dotlessi', 0xf8: 'lslash', 0xf9: 'oslash', 0xfa: 'oe', 0xfb: 'germandbls' });
  return std = e;
}
export function winAnsiEncoding(): Encoding {
  if (win) return win;
  const s = decodeBytes('windows-1252');
  const e = s ? fromUnicode(s) : standardEncoding().slice();
  for (let i = 0; i < 0x20; i++) e[i] = undefined;
  for (const c of [0x81, 0x8d, 0x8f, 0x90, 0x9d]) e[c] = 'bullet';
  e[0x7f] = 'bullet'; e[0xa0] = 'space'; e[0xad] = 'hyphen';
  return win = e;
}
export function macRomanEncoding(): Encoding {
  if (mac) return mac;
  const s = decodeBytes('macintosh');
  const e = s ? fromUnicode(s) : winAnsiEncoding().slice();
  for (let i = 0; i < 0x20; i++) e[i] = undefined;
  e[0x7f] = undefined; e[0xca] = 'space';
  return mac = e;
}
export function namedEncoding(n: string): Encoding | null {
  return n === 'WinAnsiEncoding' ? winAnsiEncoding() : n === 'MacRomanEncoding' ? macRomanEncoding() : n === 'StandardEncoding' ? standardEncoding() : n === 'MacExpertEncoding' ? standardEncoding() : null;
}

/** The CFF standard strings (CFF spec, Appendix A). */
let CFF_STD: string[] | null = null;
export function cffStandardStrings(): string[] {
  if (CFF_STD) return CFF_STD;
  const a = ['.notdef'];
  for (let i = 0x20; i < 0x7f; i++) a.push(i === 0x27 ? 'quoteright' : i === 0x60 ? 'quoteleft' : unicodeToName(i));
  a.push(...'exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl endash dagger daggerdbl periodcentered paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand questiondown grave acute circumflex tilde macron breve dotaccent dieresis ring cedilla hungarumlaut ogonek caron emdash AE ordfeminine Lslash Oslash OE ordmasculine ae dotlessi lslash oslash oe germandbls onesuperior logicalnot mu trademark Eth onehalf plusminus Thorn onequarter divide brokenbar degree thorn threequarters twosuperior registered minus eth multiply threesuperior copyright Aacute Acircumflex Adieresis Agrave Aring Atilde Ccedilla Eacute Ecircumflex Edieresis Egrave Iacute Icircumflex Idieresis Igrave Ntilde Oacute Ocircumflex Odieresis Ograve Otilde Scaron Uacute Ucircumflex Udieresis Ugrave Yacute Ydieresis Zcaron aacute acircumflex adieresis agrave aring atilde ccedilla eacute ecircumflex edieresis egrave iacute icircumflex idieresis igrave ntilde oacute ocircumflex odieresis ograve otilde scaron uacute ucircumflex udieresis ugrave yacute ydieresis zcaron'.split(' '));
  a.push(...'exclamsmall Hungarumlautsmall dollaroldstyle dollarsuperior ampersandsmall Acutesmall parenleftsuperior parenrightsuperior twodotenleader onedotenleader zerooldstyle oneoldstyle twooldstyle threeoldstyle fouroldstyle fiveoldstyle sixoldstyle sevenoldstyle eightoldstyle nineoldstyle commasuperior threequartersemdash periodsuperior questionsmall asuperior bsuperior centsuperior dsuperior esuperior isuperior lsuperior msuperior nsuperior osuperior rsuperior ssuperior tsuperior ff ffi ffl parenleftinferior parenrightinferior Circumflexsmall hyphensuperior Gravesmall'.split(' '));
  for (let i = 0; i < 26; i++) a.push(String.fromCharCode(65 + i) + 'small');
  a.push(...'exclamdownsmall centoldstyle Lslashsmall Scaronsmall Zcaronsmall Dieresissmall Brevesmall Caronsmall Dotaccentsmall Macronsmall figuredash hypheninferior Ogoneksmall Ringsmall Cedillasmall questiondownsmall oneeighth threeeighths fiveeighths seveneighths onethird twothirds zerosuperior foursuperior fivesuperior sixsuperior sevensuperior eightsuperior ninesuperior zeroinferior oneinferior twoinferior threeinferior fourinferior fiveinferior sixinferior seveninferior eightinferior nineinferior centinferior dollarinferior periodinferior commainferior Agravesmall Aacutesmall Acircumflexsmall Atildesmall Adieresissmall Aringsmall AEsmall Ccedillasmall Egravesmall Eacutesmall Ecircumflexsmall Edieresissmall Igravesmall Iacutesmall Icircumflexsmall Idieresissmall Ethsmall Ntildesmall Ogravesmall Oacutesmall Ocircumflexsmall Otildesmall Odieresissmall OEsmall Oslashsmall Ugravesmall Uacutesmall Ucircumflexsmall Udieresissmall Yacutesmall Thornsmall Ydieresissmall 001.000 001.001 001.002 001.003 Black Bold Book Light Medium Regular Roman Semibold'.split(' '));
  // Between Gravesmall and Asmall... the spec has: colonmonetary onefitted rupiah Tildesmall after Zsmall.
  const z = a.indexOf('Zsmall');
  a.splice(z + 1, 0, 'colonmonetary', 'onefitted', 'rupiah', 'Tildesmall');
  return CFF_STD = a;
}
