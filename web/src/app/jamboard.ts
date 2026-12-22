// The jam board's rotation (hostnight.ts, DESIGN §7.0.3), pure: who plays
// which instrument in each step of the night. A step is a round ("r0", …)
// or, with songs in the pool, a song of the suggested line-up ("s<pool id>").
// Per step and instrument a place the host set by hand wins (a player, or 0:
// open for the house band). Otherwise, in rounds, whoever played least so
// far, then who waited longest, then sign-up order (walk-ins after); in
// songs, the suggested line-up's slot. Without places this is exactly the
// plain rotation: round k gives the (k mod n)-th player.

/** A player on one instrument: an RSVP id, or minus a walk-in id. */
export interface BoardPlayer { id: number; name: string }
export interface BoardSong { song: number; title: string; slots: { instrument: string; player: number; name: string }[] }
export interface Place { step: string; instrument: string; player: number }
export interface BoardInput {
  instruments: string[];
  /** Per instrument, in sign-up order with walk-ins after. */
  players: Map<string, BoardPlayer[]>;
  songs: BoardSong[];
  places: Place[];
}
/** player: an id, 0 when the host left it open, null when nobody is there. */
export interface Cell { player: number | null; name: string; manual: boolean }
export interface Step extends Map<string, Cell> { key: string; turns: Map<number, number> }

export const stepKey = (input: BoardInput, at: number) => input.songs.length ? 's' + (input.songs[at]?.song ?? 0) : 'r' + at;

/** The board from the first step through step `through` (inclusive). Each
 * step's turns are the turns per player before it. */
export function runBoard(input: BoardInput, through: number): Step[] {
  const manual = new Map(input.places.map(p => [p.step + '\n' + p.instrument, p.player]));
  const who = new Map<number, BoardPlayer>();
  for (const list of input.players.values()) for (const p of list) who.set(p.id, p);
  const turns = new Map<number, number>(), last = new Map<number, number>();
  const out: Step[] = [];
  for (let at = 0; at <= through; at++) {
    const step = Object.assign(new Map<string, Cell>(), { key: stepKey(input, at), turns: new Map(turns) }) as Step;
    const song = input.songs[at];
    for (const inst of input.instruments) {
      const list = input.players.get(inst) ?? [];
      const placed = manual.get(step.key + '\n' + inst);
      let cell: Cell;
      if (placed === 0) cell = { player: 0, name: '', manual: true };
      else if (placed !== undefined && list.some(p => p.id === placed)) cell = { player: placed, name: who.get(placed)!.name, manual: true };
      else if (input.songs.length) {
        const slot = song?.slots.find(s => s.instrument === inst);
        cell = slot ? { player: slot.player, name: who.get(slot.player)?.name ?? slot.name, manual: false } : { player: null, name: '', manual: false };
      } else if (!list.length) cell = { player: null, name: '', manual: false };
      else {
        let best = list[0], bi = 0;
        list.forEach((p, i) => {
          const a = turns.get(p.id) ?? 0, b = turns.get(best.id) ?? 0;
          const la = last.get(p.id) ?? -1, lb = last.get(best.id) ?? -1;
          if (a < b || a === b && (la < lb || la === lb && i < bi)) { best = p; bi = i }
        });
        cell = { player: best.id, name: best.name, manual: false };
      }
      if (cell.player) { turns.set(cell.player, (turns.get(cell.player) ?? 0) + 1); last.set(cell.player, at) }
      step.set(inst, cell);
    }
    out.push(step);
  }
  return out;
}

export interface Balance { instrument: string; players: number; cap: number }

/** Players per instrument (sign-ups going and walk-ins) against the places
 * the host offered (0 = no cap), in the board's instrument order. */
export function balance(input: BoardInput, caps: Map<string, number>): Balance[] {
  return input.instruments.map(instrument => ({ instrument, players: input.players.get(instrument)?.length ?? 0, cap: caps.get(instrument) ?? 0 }));
}
