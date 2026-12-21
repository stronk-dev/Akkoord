// One device preference for the member's song across every take and track.
// Loose recordings have a distinct namespace. Never persist URLs, names,
// chapter labels or access decisions.
import { PRESETS, type PartPreset } from './parts.ts';
import { practiceKey } from './practicetake.ts';
import { resolvePlay, type PlayContext } from './playsettings.ts';
import type { StemState } from './stems.ts';

interface Storage {
  load<T>(key:string, fallback:T):T;
  store(key:string, value:unknown):boolean;
  removeStored(key:string):void;
}
type Strip = Omit<StemState,'label'>;
interface Mix { preset?: PartPreset; levels?: Record<string,Strip> }
const valid=(s:unknown):s is PartPreset=>typeof s==='string' && Object.hasOwn(PRESETS,s);
const legacy='akkoord.play.takepart';

export function practiceMix(db:Storage, member:string, song=0, recording=0) {
  const enabled=!!member && (song>0 || recording>0);
  const scope=member+'.'+(song>0 ? song : 'r'+recording);
  const key='akkoord.mix.'+scope, speed='akkoord.speed.'+scope;
  function read():Mix {
    if (!enabled) return {};
    const saved=db.load<Mix>(key,{});
    return saved && typeof saved==='object' ? saved : {};
  }
  // Old string values did not carry dates. The exact song selection wins
  // a tie, then the recording. Only consume this member's migrated keys.
  function migrate() {
    if (!enabled) return;
    const old='akkoord.rec.parts.'+member+'.'+recording;
    const choices=db.load<Record<string,unknown>>(legacy,{});
    const id=practiceKey(member,song,'');
    const pick=song && choices?.[id], part=recording && db.load<unknown>(old,null);
    if (!valid(pick) && !valid(part)) return;
    const current=read();
    if (!valid(current.preset) && !db.store(key,{...current,preset:valid(pick) ? pick : part})) return;
    if (valid(pick)) {
      delete choices[id];
      if (Object.keys(choices).length) db.store(legacy,choices);
      else db.removeStored(legacy);
    }
    if (valid(part)) db.removeStored(old);
  }
  migrate();
  return {
    scope,
    preset(fallback:PartPreset='all'):PartPreset {
      const value=read().preset;
      return valid(value) ? value : fallback;
    },
    choose(preset:PartPreset) {
      if (enabled && valid(preset)) db.store(key,{...read(),preset});
    },
    rate(context:PlayContext, rates:number[], initial=1) {
      const value=enabled ? db.load<number>(speed,initial) : initial;
      return resolvePlay({context,source:'audio',rates,member:{speed:Number.isFinite(value) ? value : 1}}).speed ?? 1;
    },
    rememberRate(context:PlayContext, value:number) {
      if (enabled && context!=='setlist' && context!=='podium' && value>=0.25 && value<=2) db.store(speed,value);
    },
    // The four generated parts match across takes. Uploaded stems instead
    // use their recording IDs so a reordered group still sounds the same.
    bind(mix:{stems:StemState[];set(i:number,patch:Partial<StemState>):void}, ids:string[]) {
      if (!enabled) return;
      const levels=read().levels;
      const set=mix.set.bind(mix);
      ids.forEach((id,i)=>{
        const x=levels?.[id];
        set(i,x && typeof x.mute==='boolean' && typeof x.solo==='boolean' && Number.isFinite(x.vol)
          ? {mute:x.mute,solo:x.solo,vol:Math.max(0,Math.min(1,x.vol))}
          : {mute:false,solo:false,vol:1});
      });
      mix.set=(i,patch)=>{
        set(i,patch);
        if (!ids[i] || !mix.stems[i]) return;
        const {mute,solo,vol}=mix.stems[i], old=read();
        db.store(key,{...old,levels:{...old.levels,[ids[i]]:{mute,solo,vol}}});
      };
    },
  };
}
