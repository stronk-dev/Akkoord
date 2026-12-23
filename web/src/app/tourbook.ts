// The tour as a book of short chapters (I20, UX §8 *Optional first visit*). This file
// is the fixed interface between the engine (tour.ts) and the chapters
// (tour/{id}.ts, one file each, registered from tour/index.ts), so chapters
// can be written in parallel. No DOM work here beyond finding an anchor.
//
// A step stands on the real screen with a ring around the real control,
// marked data-tour="…" (several names may share one element, space
// separated). A step whose anchor is not on the screen is skipped, and the
// counter counts only the steps that are there.

export type Kind = 'kijk' | 'probeer';
/** Who a chapter is for (design §4): the band tiers, and those without a band. */
export type Role = 'lid' | 'invaller' | 'aanhang' | 'coach' | 'geen' | 'beheerder';
/** What the example layer (tourmock.ts, F11) fills in when the band is empty. */
export type MockNeed = 'songs' | 'sheet' | 'worklist' | 'set' | 'events' | 'session' | 'talk' | 'pot' | 'plot' | 'gear' | 'bandpage' | 'jam' | 'card' | 'fan';

export interface Step {
  /** data-tour name of the control the ring goes around; see anchors for named resolvers. */
  anchor: string;
  /** Where the step stands, a path inside the band (e.g. '/liedjes'). */
  route: string | (() => string);
  kind: Kind;
  /** nl.json keys: the card's title, its bold first sentence and the rest. */
  title: string; lead: string; text: string;
  /** Other keys at 1440 when the screen differs ("Links staan alle plekken …"). */
  desk?: { title?: string; lead?: string; text?: string };
  /** Probeer het: the control the person taps, when it counts as done, and
   *  the keys of what to do (say) and the confirmation (done). */
  try?: { anchor: string; until: () => boolean; say: string; done: string };
  /** Data says this step does not apply (the server lacks the feature, a role). */
  skipIf?: () => boolean;
  /** How long the anchor may take to appear, in ms (default 2500): a page that loads its parts first, like Beheer's Overzicht. */
  wait?: number;
  /** At 390, the nav item (data-nav) that sits behind Meer: a wayfinder first (§2.4). */
  wayfinder?: string;
  /** A second anchor the ring moves to after a moment ("daarna om de avatar"). */
  then?: string;
  /** Words filled into the text, read from the screen (e.g. the real tab names). */
  vars?: () => Record<string, string | number>;
  /** Leaving the step in any direction: undo what the try opened (a sound, a full screen). */
  after?: () => void;
}

/** Nu echt: the real action that ends the chapter (§2.2), without examples. */
export interface RealAction { label: string /* nl.json key of the action; the card puts tour.cardReal around it */; run: () => void | Promise<void>; skipIf?: () => boolean }

export interface Chapter { id: string; /** nl.json key of its name */ name: string; steps: Step[]; mock?: MockNeed[]; roles: Role[]; end?: RealAction;
  /** Het hoognodige (§3 ch. 16): letters of at least 18 px, a thick edge instead of the ring, one button per step. */
  simple?: boolean }

/** All chapters in the book order (design §3): id, number, domain and icon.
 *  The name is the chapter's own key (Chapter.name). Only registered chapters
 *  are shown; the ids are fixed because the account keeps progress by id. */
export const CATALOGUE = [
  { id: 'akkoord', n: 1, domain: 'begin', icon: 'info' },
  { id: 'liedjes', n: 2, domain: 'muziek', icon: 'plus' },
  { id: 'liedblad', n: 3, domain: 'muziek', icon: 'chords' },
  { id: 'oefenen', n: 4, domain: 'muziek', icon: 'repeat' },
  { id: 'kiezen', n: 5, domain: 'muziek', icon: 'bulb' },
  { id: 'set', n: 6, domain: 'muziek', icon: 'list' },
  { id: 'opnemen', n: 7, domain: 'muziek', icon: 'mic' },
  { id: 'plannen', n: 8, domain: 'band', icon: 'calendar' },
  { id: 'optreden', n: 9, domain: 'band', icon: 'megaphone' },
  { id: 'geld', n: 10, domain: 'band', icon: 'euro' },
  { id: 'band', n: 11, domain: 'band', icon: 'users' },
  { id: 'overleg', n: 12, domain: 'praten', icon: 'chat' },
  { id: 'buiten', n: 13, domain: 'praten', icon: 'globe' },
  { id: 'account', n: 14, domain: 'praten', icon: 'key' },
  { id: 'invallen', n: 15, domain: 'rollen', icon: 'people' },
  { id: 'hoognodige', n: 16, domain: 'rollen', icon: 'check' },
  { id: 'aanhang', n: 17, domain: 'rollen', icon: 'heart' },
  { id: 'avond', n: 18, domain: 'rollen', icon: 'note' },
  { id: 'coachen', n: 19, domain: 'rollen', icon: 'user' },
  { id: 'zonder-band', n: 20, domain: 'rollen', icon: 'user' },
  { id: 'server', n: 21, domain: 'rollen', icon: 'sliders' },
] as const;
export type ChapterId = typeof CATALOGUE[number]['id'];
export const DOMAINS = ['begin', 'muziek', 'band', 'praten', 'rollen'] as const;

const book = new Map<string, Chapter>();
/** A chapter file registers itself (tour/{id}.ts). */
export function register(c: Chapter) {
  if (!CATALOGUE.some(x => x.id === c.id)) throw new Error('tour: unknown chapter ' + c.id);
  book.set(c.id, c);
}
export const chapter = (id: string) => book.get(id);
export const chapters = () => CATALOGUE.filter(c => book.has(c.id)).map(c => ({ ...c, chapter: book.get(c.id)! }));

/** Named anchors that are not one element with data-tour (e.g. the first
 *  tile on Vandaag in reading order). Chapters may add their own. Each
 *  returns the visible elements the ring goes around (one ring around all). */
export const anchors: Record<string, () => HTMLElement[]> = {};

/** Hooks for the example layer (F11): begin before a chapter is planned
 *  (fill the gaps), end after it stops in any way (clear and redraw).
 *  The engine's own progress requests (PUT /api/me/tour) are the only
 *  writes during a chapter; the mutation guard lets them through. */
export const hooks: { begin: ((c: Chapter) => void | Promise<void>)[]; end: ((c: Chapter) => void | boolean | Promise<void | boolean>)[] } = { begin: [], end: [] };
