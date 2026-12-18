// How a typed or pasted recovery phrase is read, the same as the server
// (internal/invite PhraseWords; internal/invite/testdata/phrases.json keeps
// both in step): lower case, accents folded, anything but letters
// (numbering, dashes, commas, new lines) separates words. Phrases come in the
// member's language (nl, en, de, fr); Dutch phrases stay valid forever.
const FOLD: Record<string, string> = {
  à: 'a', á: 'a', â: 'a', ã: 'a', ä: 'a', å: 'a', ç: 'c', è: 'e', é: 'e', ê: 'e', ë: 'e',
  ì: 'i', í: 'i', î: 'i', ï: 'i', ñ: 'n', ò: 'o', ó: 'o', ô: 'o', õ: 'o', ö: 'o', ø: 'o',
  ù: 'u', ú: 'u', û: 'u', ü: 'u', ý: 'y', ÿ: 'y', ß: 'ss', œ: 'oe', æ: 'ae',
};

export function phraseWords(phrase: string): string[] {
  return [...phrase.toLowerCase()].map(c => FOLD[c] ?? c).join('').split(/[^a-z]+/).filter(Boolean);
}

