import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import * as questions from '../src/questions/index.js';
import * as sessions from '../src/practice/session.js';
import * as progress from '../src/learning/progress.js';
import * as history from '../src/learning/history.js';
import * as notebook from '../src/learning/notebook.js';
import * as historical from '../src/content/session.js';
import * as exam from '../src/content/exam.js';
import * as backup from '../src/learning/backup.js';
import * as revisionPlan from '../src/learning/revision-plan.js';

// Exercise the real route/session controller with a minimal page adapter.
// Detailed DOM layout and interaction are covered by the browser release check.
const source=(await readFile(new URL('../assets/app.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replaceAll('import.meta.url',JSON.stringify('http://localhost/assets/app.js')).replace(/\$\('\.skip-link'\)[\s\S]*$/,'');
function controller(hash='') {
 const stored=new Map();
 const context=vm.createContext({...questions,...sessions,...progress,...history,...notebook,...historical,...exam,...backup,...revisionPlan,Date,Math,JSON,URLSearchParams,Intl,performance,crypto:webcrypto,console,
  location:{hash},confirm:()=>true,window:{},
  document:{querySelector:()=>({innerHTML:'',querySelectorAll:()=>[]}),querySelectorAll:()=>[],hidden:false},
  localStorage:{setItem:(key,value)=>stored.set(key,value),removeItem:key=>stored.delete(key)},
 });
 vm.runInContext(source,context);
 vm.runInContext("writer={mode:'writer'};showQuestion=()=>{};showSetup=()=>{globalThis.view='setup'};",context);
 return {run:code=>vm.runInContext(code,context),stored,context};
}

test('subject-grouped UI sessions retain valid aligned answers on every reload',()=>{
 const c=controller();
 for(let seed=1;seed<=30;seed++) {
  c.context.setup={count:12,minutes:36,subject:'all',chapter:'all',timed:true};
  c.context.crypto={getRandomValues:array=>{array[0]=seed;return array;}};
  c.run("startSession(setup);");
  const clean=sessions.restoreSession(c.run('JSON.stringify(session)'));
  assert.ok(clean,`Grouped session seed ${seed} must restore`);
  assert.deepEqual(sessions.sessionItems(clean).map(q=>q.subject),[...Array(4).fill('physics'),...Array(4).fill('chemistry'),...Array(4).fill('mathematics')]);
 }
});

test('explicit chapter, count and setup links show setup without replacing active work',()=>{
 for(const hash of ['#practice?subject=chemistry&chapter=chem-equilibrium','#practice?count=6','#practice?setup=1']) {
  const c=controller(hash);
  c.run('session=createSession({seed:2,count:3});globalThis.originalId=session.id;showPractice();');
  assert.equal(c.context.view,'setup');
  assert.equal(c.run('session.id'),c.context.originalId);
 }
});

test('timer expiry while leaving practice records completed history exactly once',()=>{
 const c=controller('#overview');
 c.run("session=createSession({seed:2,count:3,minutes:1,now:Date.now()-61000});trackingActive=true;timingCursor=performance.now()-1000;flushTime();flushTime();");
 assert.equal(c.run('history.sessions.length'),1);
 assert.ok(c.run('session.finishedAt'));
 assert.equal(c.run('trackingActive'),false);
 assert.ok(c.stored.has('vedaris.history.v1'));
});

test('unavailable storage still mounts PYQ memory practice and retains it when reopening the bank',async()=>{
 const c=controller('#pyq');let mounted,reads=0;
 c.context.loadContentBank=async()=>({registry:{},markup:{}});
 c.context.mountPYQ=(_root,options)=>{mounted=options;return ()=>{};};
 c.context.localStorage.getItem=()=>{reads++;throw new Error('Storage access denied');};
 c.run("contentManifest={version:1,bankId:'test-reviewed-bank'};");
 await c.run('showPYQ()');
 assert.ok(mounted,'The reviewed bank must remain usable when local storage is unavailable');
 assert.equal(mounted.memoryMode,true);assert.equal(mounted.readOnly,false);assert.equal(reads,1);
 const next={...mounted.workspace,history:[]};
 assert.equal(mounted.onChange(next),true);assert.equal(c.stored.size,0);
 await c.run('showPYQ()');
 assert.equal(mounted.workspace,next);assert.equal(mounted.memoryMode,true);assert.equal(reads,1);
});

test('corrupt PYQ storage remains exportable and read-only instead of becoming memory practice',async()=>{
 const c=controller('#pyq');let mounted,reads=0;
 const raw='{invalid saved JSON';
 c.context.loadContentBank=async()=>({registry:{},markup:{}});
 c.context.mountPYQ=(_root,options)=>{mounted=options;return ()=>{};};
 c.context.localStorage.getItem=()=>{reads++;return raw;};
 c.run("contentManifest={version:1,bankId:'test-reviewed-bank'};");
 await c.run('showPYQ()');
 assert.ok(mounted);assert.equal(mounted.memoryMode,false);assert.equal(mounted.readOnly,true);
 assert.equal(mounted.backupRaw,raw);assert.equal(reads,1);
 assert.equal(mounted.onChange(mounted.workspace),false);assert.equal(c.stored.size,0);
});

test('report revision notes create a notebook entry and preserve existing annotations',()=>{
 const c=controller('#practice');let mounted;
 c.context.mountReport=(_root,options)=>{mounted=options;};
 // The real browser has one realm; normalize a VM-created patch for this adapter.
 c.context.updateNotebook=(book,identity,patch)=>notebook.updateNotebook(book,identity,JSON.parse(JSON.stringify(patch)));
 c.run('session=finishSession(createSession({seed:7,count:1}));showReport();');
 const identity=mounted.session.questions[0];
 mounted.onNotebook(identity);
 assert.equal(c.context.location.hash,'mistakes');
 const saved=JSON.parse(c.stored.get('vedaris.notebook.v1'));
 assert.deepEqual(saved.entries,[{...identity,cause:'unclassified',note:'',resolved:false}]);
 c.context.edited=notebook.updateNotebook(saved,identity,{cause:'calculation',note:'Keep this explanation',resolved:true});
 c.run("notebook=edited;location.hash='#practice';showReport();");
 mounted.onNotebook(identity);
 assert.deepEqual(JSON.parse(c.run('JSON.stringify(notebook)')),c.context.edited);
 assert.equal(c.context.location.hash,'mistakes');
});

test('report revision notes respect failed saves, memory mode and read-only tabs',()=>{
 for(const mode of ['writer','memory','reader']){
  const c=controller('#practice');let mounted;
  c.context.mountReport=(_root,options)=>{mounted=options;};
  c.context.updateNotebook=(book,identity,patch)=>notebook.updateNotebook(book,identity,JSON.parse(JSON.stringify(patch)));
  c.run('session=finishSession(createSession({seed:8,count:1}));showReport();');
  c.run(`writer={mode:'${mode}'};`);
  c.context.localStorage.setItem=()=>{throw new Error('Storage full');};
  mounted.onNotebook(mounted.session.questions[0]);
  assert.equal(c.run('notebook.entries.length'),mode==='memory'?1:0);
  assert.equal(c.context.location.hash,mode==='memory'?'mistakes':'#practice');
 }
});

function readerTab(hash='#overview'){
 const c=controller(hash), timers=new Set();
 const browser=new EventTarget(), document=Object.assign(new EventTarget(),c.context.document);
 Object.assign(c.context,{window:browser,document,setTimeout:callback=>{timers.add(callback);return callback;},clearTimeout:callback=>timers.delete(callback)});
 c.context.localStorage.getItem=name=>c.stored.get(name)??null;
 c.run("writer={mode:'reader'};globalThis.renders=0;render=()=>renders++;globalThis.stopWatching=watchSavedWork()");
 return {
  ...c,
  change(key,extra={}){browser.dispatchEvent(Object.assign(new Event('storage'),{key,storageArea:c.context.localStorage,...extra}));},
  visible(){document.dispatchEvent(new Event('visibilitychange'));},
  flush(){for(const timer of timers){timers.delete(timer);timer();}},
 };
}

test('readers reconcile missed changes and full storage clears and stop on page exit',()=>{
 const c=readerTab();
 c.stored.set('vedaris.goal.v1','20');
 c.change(null,{storageArea:{}});
 c.change('unrelated');
 c.flush();
 assert.equal(c.context.renders,0);
 c.visible();
 c.change('vedaris.goal.v1');
 c.flush();
 assert.equal(c.run('dailyGoal'),20);
 assert.equal(c.context.renders,1);
 c.stored.clear();
 c.change(null);
 c.flush();
 assert.equal(c.run('dailyGoal'),10);
 assert.equal(c.context.renders,2);
 c.change(null);
 c.run('stopWatching()');
 c.visible();
 c.change(null);
 c.flush();
 assert.equal(c.context.renders,2);
 assert.equal(c.stored.size,0);
});

test('a delayed session event cannot restore a stale attempt in a reader tab',()=>{
 const c=readerTab('#analysis');
 const older=sessions.createSession({seed:12,count:3});
 const latest=sessions.createSession({seed:14,count:3});
 c.stored.set('vedaris.session.v1',JSON.stringify(latest));
 c.change('vedaris.session.v1',{newValue:JSON.stringify(older)});
 assert.equal(c.run('session.id'),latest.id);
 c.stored.clear();
 c.change('vedaris.session.v1',{newValue:JSON.stringify(latest)});
 assert.equal(c.run('session'),null);
});
