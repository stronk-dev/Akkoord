import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { noteText, noteDate, versionNotesHtml, versionCheckHtml, versionCheckState, type AdminNote, type VersionCheck } from './adminversion.ts';
import { useLanguage } from './i18n.ts';

const marked:AdminNote={version:'v2031.01.02',date:'2031-01-02',action:true,security:true,text:{nl:'Maak eerst een <back-up>.',en:'Back up first.'}};
const plain:AdminNote={version:'v2031.01.01',date:'2031-01-01',text:{nl:'Niets te doen.'}};

test('a note in the admin language, then English, then Dutch', () => {
  assert.deepEqual(noteText(marked,'nl'),{text:'Maak eerst een <back-up>.',lang:'nl'});
  assert.deepEqual(noteText(marked,'de'),{text:'Back up first.',lang:'en'});
  assert.deepEqual(noteText(plain,'fr'),{text:'Niets te doen.',lang:'nl'});
});

test('the running version shows its note with markers, the earlier ones below', () => {
  const html=versionNotesHtml({own:marked,earlier:[plain]},true);
  assert.match(html,/data-state="own"/);
  assert.match(html,/data-marker="action">Actie nodig</);
  assert.match(html,/data-marker="security">Beveiliging</);
  assert.match(html,/uitgebracht op 2 januari 2031/);
  assert.match(html,/Maak eerst een &lt;back-up&gt;\./, 'plain text, escaped');
  assert.match(html,/Eerdere versie \(1\)/);
  assert.match(html,/data-version="v2031\.01\.01"/);
  // An earlier marked note is counted in the summary, for admins who skip versions.
  assert.match(versionNotesHtml({own:plain,earlier:[marked]},true),/1× Actie nodig · 1× Beveiliging/);
});

test('every state says what the admin sees', () => {
  assert.match(versionNotesHtml({own:null,earlier:[plain]},true),/data-state="none"[\s\S]*geen notitie voor beheerders geschreven/);
  assert.match(versionNotesHtml({own:null,earlier:[]},false),/data-state="build"[\s\S]*nog niet uitgebracht en er staat nog geen notitie/);
  const next=versionNotesHtml({own:{text:{nl:'Komt nog.'}},earlier:[]},false);
  assert.match(next,/data-state="unreleased"[\s\S]*klaarstaat[\s\S]*Komt nog\./);
  assert.doesNotMatch(next,/admNotesEarlier/, 'no empty list');
  assert.equal(versionNotesHtml(undefined,true),'', 'an older server without notes');
});

test('the note block in English, German and French', () => {
  try {
    for (const [l,action,month] of [['en','Action needed','January'],['de','Handlung nötig','Januar'],['fr','Action requise','janvier']] as const) {
      useLanguage(l, JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url),'utf8')));
      const html=versionNotesHtml({own:marked,earlier:[]},true);
      assert.match(html,new RegExp(`data-marker="action">${action}<`));
      assert.match(noteDate('2031-01-02'),new RegExp(month));
      assert.match(html,/lang="en">Back up first\./, l);
    }
  } finally { useLanguage('nl', null) }
});

const vc=(o:Partial<VersionCheck>):VersionCheck=>({on:true,host:'api.github.com',running:'v2031.01.01',now:1,every_hours:24,...o});
const day=(at?:number)=>`dag ${at}`;

test('the version check is off by default and says what it would send', () => {
  const html=versionCheckHtml(vc({on:false}),day);
  assert.equal(versionCheckState(vc({on:false})),'off');
  assert.match(html,/data-state="off"/);
  assert.doesNotMatch(html,/checked/);
  assert.doesNotMatch(html,/data-vc-now|data-vc-status/);
  assert.match(html,/api\.github\.com/);
  assert.match(html,/akkoord admin set version_check on/);
});

test('the version check says newer, current, own build, never and failed', () => {
  const newer=versionCheckHtml(vc({newest:'v2031.02.01',newer:true,tried:5,ok:5}),day);
  assert.match(newer,/data-state="newer"/);
  assert.match(newer,/Versie v2031\.02\.01 is uit\. Deze server draait v2031\.01\.01\./);
  assert.match(newer,/blob\/v2031\.02\.01\/internal\/version\/adminnotes\.md" target="_blank" rel="noopener noreferrer"/);
  assert.match(newer,/Laatst gekeken: dag 5/);
  assert.match(versionCheckHtml(vc({newest:'v2031.01.01',tried:5,ok:5}),day),/data-state="current"[\s\S]*de nieuwste versie \(v2031\.01\.01\)/);
  assert.match(versionCheckHtml(vc({running:'dev',newest:'v2031.01.01',tried:5,ok:5}),day),/data-state="build"[\s\S]*eigen build \(dev\)/);
  assert.match(versionCheckHtml(vc({}),day),/data-state="never"[\s\S]*Nog niet gekeken/);
  const failed=versionCheckHtml(vc({newest:'v2031.02.01',newer:true,ok:2,tried:9,cause:'blocked',cause_host:'api.github.com'}),day);
  assert.match(failed,/data-state="failed"/);
  assert.match(failed,/data-vc-cause="blocked">Kijken lukte niet: api\.github\.com is niet bereikbaar/);
  assert.match(failed,/Versie v2031\.02\.01 is uit/);
});

test('an old answer keeps its date and never claims to be the newest', () => {
  const html=versionCheckHtml(vc({newest:'v2031.01.01',stale:true,ok:3,tried:9,cause:'dns',cause_host:'api.github.com'}),day);
  assert.match(html,/data-stale/);
  assert.match(html,/Laatste antwoord op dag 3: toen was v2031\.01\.01 de nieuwste/);
  assert.doesNotMatch(html,/draait de nieuwste versie/);
});
