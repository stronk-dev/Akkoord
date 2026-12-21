import { locale } from './i18n.ts';
// Sizes on the admin pages: one helper, localized decimal units,
// the way disks are sold (412 GB, 4,9 TB). Free space is either what the
// disk has left ("vrij op schijf") or what Akkoord may still use within a
// budget ("nog binnen budget"); the label always says which.
const steps:[number,string][]=[[1e12,'TB'],[1e9,'GB'],[1e6,'MB'],[1e3,'kB']];

/** "412 GB", "4,9 TB", "6,1 GB", "0 B". One decimal below 10. */
export function bytes(n:number) {
  if(!Number.isFinite(n)||n<=0)return '0 B';
  for(const [k,unit] of steps)if(n>=k){
    const v=n/k;
    return v.toLocaleString(locale(),{maximumFractionDigits:v<10?1:0})+' '+unit;
  }
  return Math.round(n)+' B';
}
/** "41 TB vrij op schijf": the disk's own free space. */
export const freeOnDisk=(n:number)=>`${bytes(n)} vrij op schijf`;
/** "54 GB nog binnen budget": what Akkoord may still use. */
export const leftInBudget=(n:number)=>`${bytes(n)} nog binnen budget`;
