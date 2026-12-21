// A single local run of one take. Neither the trial nor a line correction
// changes the alignment cache until this listener explicitly saves.
import { api, esc } from './core.ts';
import { t } from './i18n.ts';
import { arranged, type Song } from '../song/parse.ts';
import { sungAt, type LineTime } from '../song/linetime.ts';
import { adjustEntrance, freshProposal, performanceLines, validBlocks, type Alignment, type Block } from '../song/performance.ts';

interface Host {
  changed():void; saved(a:Alignment):void; revoked():void; refresh():void;
  restart():void; replay(at:number):void; valid():boolean;
}

export class TakeReview {
  item:Alignment;
  path:string;
  blocks:Block[];
  private song:Song;
  private count:number;
  private duration:number;
  private host:Host;
  private box:HTMLElement;
  private lines:LineTime[]=[];
  private pending?:Block[];
  private edit?:{pass:number;row:number;start:number;line:number;original:Block[]};
  private prev?:Block[];
  private active=-1;
  private warning='';
  private conflict=false;
  private hidden=false;
  private trial=false;
  private missing=false;
  private mark?:Element;
  saving=false;
  dirty=false;

  constructor(box:HTMLElement,path:string,item:Alignment,song:Song,duration:number,playing:boolean,host:Host){
    this.host=host;
    this.item=item;
    this.path=path;
    this.box=box;
    this.song=song;
    this.count=arranged(song).length;
    this.duration=duration;
    this.blocks=item.blocks;
    const proposal=freshProposal(item,this.count,duration);
    if(proposal && !playing){
      this.blocks=structuredClone(proposal);
      this.trial=true;
    }else if(proposal)this.pending=proposal;
    this.update();
  }

  matches(a:Alignment,path:string){
    return this.path===path && this.item.source===a.source && !!this.item.private===!!a.private &&
      this.item.song_rev===a.song_rev && this.item.signature===a.signature && this.item.writable===a.writable;
  }
  refresh(a:Alignment){
    if(this.saving)return;
    if(this.item.rev!==a.rev){
      if(this.dirty || this.trial){
        this.conflict=true;
        this.warning=t('takeReview.conflict');
        this.render();
      }else this.replace(a);
    }else if(!this.trial&&!this.hidden&&!this.pending){
      const p=freshProposal(a,this.count,this.duration);
      if(p){this.pending=p;this.render()}
    }
  }
  private replace(a:Alignment){
    this.item=a;
    this.blocks=a.stale?[]:a.blocks;
    this.trial=this.dirty=this.conflict=this.hidden=false;
    this.edit=this.pending=this.prev=undefined;
    this.warning='';
    this.update();
  }
  get preview(){return !this.hidden && !this.conflict && (this.trial||this.dirty) ? this.blocks:undefined}
  get timing(){return !this.hidden && !this.conflict && this.blocks.length ? this.blocks:undefined}
  get blocked(){return this.conflict || this.saving}
  resume(){
    if(this.missing){this.missing=false;this.render()}
  }
  cancel(){this.action('cancel')}
  unmatched(){
    this.missing=true;
    this.render();
  }
  private update(){
    this.lines=performanceLines(this.song,this.blocks,this.duration);
    this.active=-1;
    this.unmark();
    this.render();
  }
  private unmark(){
    this.mark?.classList.remove('ak-singing');
    this.mark=undefined;
  }
  dispose(){
    this.unmark();
    this.box.hidden=true;
    this.box.replaceChildren();
    this.box.onclick=null;
    this.box.oninput=null;
  }

  private render(focus?:string){
    const show=this.item.writable;
    const btn=(id:string,label:string)=>`<button type="button" class="sm" data-trial="${id}"${this.saving?' disabled':''}>${esc(label)}</button>`;
    const commit=btn('save',this.item.private?t('takeReview.personal'):t('takeReview.band'));
    let body='';
    if(this.conflict)body=btn('reload',t('takeReview.reload'));
    else if(this.missing)body=`${esc(t('takeReview.missing'))} ${btn('restart',t('takeReview.restart'))}`;
    else if(this.pending)body=`${esc(t('takeReview.proposal'))} ${btn('try',t('takeReview.try'))}`;
    else if(this.edit){
      const {start}=this.edit;
      body=`<div class="tr-position"><output></output>
        ${btn('earlier','−0,1')}
        <input aria-label="${esc(t('takeReview.start'))}" type="range" min="${Math.max(0,start-3)}" max="${Math.min(this.duration,start+3)}" step="0.01">
        ${btn('later','+0,1')}</div>
        ${btn('replay',t('takeReview.again'))}${btn('cancel',t('takeReview.cancel'))}${commit}`;
    }else if(this.trial){
      body=`<small>${esc(this.lines.some(l=>l.timed)?t('takeReview.proposal'):t('takeReview.sections'))}</small>
        ${show?commit:''}${btn('hide',t('takeReview.off'))}`;
    }else if(this.prev)body=btn('undo',t('firstday.undo'));
    const line=this.lines.some(l=>l.timed)&&!this.pending&&!this.missing&&!this.conflict;
    this.box.hidden=!(body||line||this.warning);
    this.box.innerHTML=`${line?`<div class="tr-line"><b dir="auto"></b>${show&&!this.edit?btn('edit',t('uiLiedjes.regelAanpassen')):''}</div>`:''}
      ${body}<small role="status" class="tr-notice">${esc(this.warning)}</small>`;
    this.box.onclick=e=>this.action((e.target as Element).closest<HTMLElement>('[data-trial]')?.dataset.trial);
    this.box.oninput=e=>{
      if(e.target instanceof HTMLInputElement)this.adjust(e.target.valueAsNumber);
    };
    this.drawLine();
    this.controls();
    if(focus)this.box.querySelector<HTMLElement>(focus)?.focus({preventScroll:true});
  }
  private controls(){
    if(!this.edit||this.conflict||this.missing)return;
    const {pass,row}=this.edit;
    const at=this.blocks[pass].lines![row];
    const slider=this.box.querySelector('input')!;
    slider.min=String(Math.min(at,Number(slider.min)));
    slider.max=String(Math.max(at,Number(slider.max)));
    slider.value=String(at);
    this.box.querySelector('output')!.value=at.toFixed(2)+' s';
    this.box.querySelector<HTMLButtonElement>('[data-trial=save]')!.disabled=this.saving||(!this.dirty&&!this.trial);
  }
  private adjust(at:number){
    if(!this.edit||this.saving)return;
    const {pass,row}=this.edit;
    const changed=adjustEntrance(this.edit.original,pass,row,at,this.count,this.duration);
    if(changed){
      this.blocks=changed;
      this.lines=performanceLines(this.song,changed,this.duration);
      this.dirty=true;
      this.host.changed();
    }
    this.controls();
    this.box.querySelector('.tr-notice')!.textContent=changed?'':t('takeReview.boundary');
  }
  tick(seconds:number){
    if(this.box.hidden||this.conflict||this.missing||this.pending)return;
    const active=this.edit?.line??sungAt(this.lines,seconds).active;
    if(active===this.active && (!this.mark||this.mark.isConnected))return;
    this.active=active;
    this.drawLine();
  }
  private drawLine(){
    this.unmark();
    const text=this.box.querySelector('b');
    if(!text)return;
    const line=this.lines[this.active];
    text.textContent=line?.timed?line.text:'';
    const button=this.box.querySelector<HTMLButtonElement>('[data-trial=edit]');
    if(button)button.disabled=!line?.timed||this.saving;
    if(!line?.timed)return;
    const section=this.blocks[line.seq].seq;
    const rows=[...document.querySelectorAll(`#pages .ak-b[data-seq="${section}"] .ak-ly`)].filter(r=>r.textContent?.trim());
    // Flow layout can wrap an original lyric into several rows. Prefer the
    // stable text in the player to guessing at a different line on the sheet.
    const cues=this.lines.filter(l=>l.seq===line.seq);
    const el=rows[cues.indexOf(line)];
    if(rows.length===cues.length && el?.textContent?.trim()===line.text.trim()){
      this.mark=el;
      el.classList.add('ak-singing');
    }
  }
  private action(id?:string){
    if(this.saving||!id||!this.host.valid())return;
    if(id==='reload'){this.host.refresh();return}
    if(this.conflict)return;
    switch(id){
      case 'restart':
        this.missing=false;
        this.render();
        this.host.restart();
        break;
      case 'try':
        if(!this.pending)return;
        this.blocks=structuredClone(this.pending);
        this.pending=undefined;
        this.hidden=false;
        this.trial=true;
        this.update();
        this.host.changed();
        break;
      case 'hide':
        this.pending=this.blocks;
        this.hidden=true;
        this.blocks=[];
        this.trial=false;
        this.update();
        this.host.changed();
        break;
      case 'edit':{
        const line=this.lines[this.active];
        if(!line?.timed||!this.item.writable)return;
        const pass=line.seq;
        const row=this.lines.filter(l=>l.seq===pass).indexOf(line);
        this.edit={pass,row,line:this.active,start:line.start,original:this.blocks};
        this.render('input');
        break;
      }
      case 'earlier': case 'later': case 'replay':{
        if(!this.edit)return;
        const {row,pass}=this.edit;
        const at=this.blocks[pass].lines![row];
        if(id==='replay')this.host.replay(Math.max(0,at-2));
        else this.adjust(at+(id==='earlier'?-.1:.1));
        break;
      }
      case 'cancel':
        if(!this.edit)return;
        this.blocks=this.edit.original;
        this.dirty=false;
        this.warning='';
        this.edit=undefined;
        this.update();
        this.host.changed();
        break;
      case 'save':void this.save(this.blocks);break;
      case 'undo':if(this.prev)void this.save(this.prev,true);break;
    }
  }
  private async save(blocks:Block[],restore=false){
    if(!this.item.writable || (!restore&&!validBlocks(blocks,this.count,this.duration)))return;
    const {source,rev,song_rev,signature}=this.item;
    this.saving=true;
    this.render();
    const r=await api<Alignment>('PUT',this.path,{source,rev,song_rev,signature,blocks},true);
    this.saving=false;
    if(!this.host.valid())return;
    if(r.ok){
      const previous=this.item.blocks;
      this.replace(r.j);
      if(!restore)this.prev=previous;
      this.render('[data-trial=undo]');
      this.host.saved(r.j);
      return;
    }
    if(r.status===404){this.host.revoked();return}
    if(r.status===403){this.host.refresh();return}
    this.conflict=r.status===409;
    this.warning=this.conflict?t('takeReview.conflict'):t('uiLiedjes.opslaanLuktNietControleerJe');
    this.render();
    this.host.changed();
  }
}
