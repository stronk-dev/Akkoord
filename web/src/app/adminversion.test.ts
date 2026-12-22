import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { noteText, noteDate, versionNotesHtml, type AdminNote } from './adminversion.ts';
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
