import test from 'node:test';
import assert from 'node:assert/strict';
import { composeDeck, positionAt } from '../web/media-sequence.js';
import { publicPlayback } from '../web/media-player.js';
import { parseColour } from '../web/colour.js';
import { buildRehearsalSelection, snapshotRehearsal } from '../web/rehearsal-export-model.js';

const base = { generation:'base',count:3,size:[640,360],frames:[
  {id:'f-a',pages:[1,2],title:'One'}, {id:'f-b',pages:[3],title:'Two'},
]};
const clip = {id:'m-demo',file:'a'.repeat(64)+'.mp4',poster:'a'.repeat(64)+'.jpg',
  title:'Demo',duration:3,anchor:positionAt(base,1,'after')};

test('inserting a clip splits reveals without renumbering PDF pages or changing script identity',()=>{
  const deck = composeDeck(base,[clip]);
  assert.deepEqual(deck.frames.map(f=>f.id),['f-a','m-demo','f-a','f-b']);
  assert.equal(deck.frames[2].offset,1);
  assert.deepEqual(base.frames[0].pages,[1,2]);
  assert.equal(composeDeck(base,[]),base);
  assert.deepEqual(positionAt(deck,3,'before'),positionAt(base,2,'before'));
  const selection = buildRehearsalSelection(deck,0,0,{});
  const script = {frames:{'f-a':{body:'First'},'m-demo':{body:'Speak'},'f-b':{body:'Last'}},drafts:{}};
  const {entries,missing} = snapshotRehearsal(deck,selection,{},script,{});
  assert.equal(missing,0);
  assert.deepEqual(entries.map(x=>x.body),['First','Speak',null,'Last']);
  assert.equal(entries[1].poster,clip.poster);
  assert.equal(entries[2].sourcePage,2);
  assert.equal(entries[2].overlay,2);
  assert.equal(entries[2].scriptFrame,1);
});

test('media tracks the adjacent frame on rebuild and flags a lost anchor',()=>{
  const after = {...clip,anchor:positionAt(base,2,'after')};
  const changed = {...base,count:1,frames:[{id:'f-b',pages:[1]}]};
  const [first,last] = composeDeck(changed,[after]).frames;
  assert.equal(first.media.displaced,true);
  assert.equal(last.id,'f-b');
  assert.equal(composeDeck(changed,[clip]).frames.at(-1).media.displaced,true);
});

test('public playback allows only timing and content identifiers',()=>{
  const state = {file:clip.file,run:1,time:0,at:123,loop:true,playing:false};
  assert.deepEqual(publicPlayback({...state,title:'private',body:'draft',path:'local'}),state);
  assert.equal(publicPlayback({...state,file:'../file.mp4'}),null);
  assert.equal(publicPlayback({...state,time:Infinity}),null);
});

test('custom colours normalise to hex and cannot contain arbitrary styles',()=>{
  for (const s of ['#Ff0000','rgb(255, 0, 0)','hsl(0, 100%, 50%)']) assert.equal(parseColour(s),'ff0000');
  for (const s of ['red','rgb(256,0,0)','hsl(1,1,1)','#fff000;display:none','url(x)']) assert.equal(parseColour(s),null);
});
