// An iPhone, iPad or iPod, also when iPadOS asks for the desktop site and its
// user agent says Macintosh: a Mac has no touch screen, so more than one touch
// point gives the iPad away. Pure: the caller passes navigator's values.

/** An Apple phone or tablet, from the user agent and `navigator.maxTouchPoints`. */
export function appleMobile(ua: string, touchPoints = 0): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}
