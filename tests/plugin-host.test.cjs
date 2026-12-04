'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/plugin-host.js'),'utf8');
function setup({catalog,storage,scope='app-a:',timeout=100,loadScript}={}){
  const window={},memory=storage||new Map(),errors=[],loaded=[],styles=[],values={writable:true,busy:false,path:'index.md'};
  const adapter={getContext:()=>({...values}),getActiveNote:()=>({path:values.path,text:'unsaved text',revision:7,dirty:true}),
    listNotes:()=>['index.md','Folder/Other.md'],readNote:async p=>({path:p,text:'on disk',revision:null,dirty:false}),listAttachments:()=>['image.png'],readAttachment:async p=>p,
    editorSnapshot:()=>({path:values.path,text:'unsaved text',revision:7,selection:{from:0,to:7,text:'unsaved'}}),edit:()=>{},notify:()=>{}};
  vm.runInNewContext(source,{window,URL,AbortController,setTimeout,clearTimeout,setInterval,clearInterval});
  const api=window.LocalWikiPlugins;
  const host=api.createHost({catalog:catalog||[{id:'example',name:'Example',version:'1.0.0',apiVersion:1,permissions:[]}],baseURL:'file:///app/assets/plugins/',adapter,
    storage:{getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v)},storageKey:k=>scope+k,timeout,
    loadScript:async url=>{loaded.push(url);return loadScript?.(url,api);},loadStyle:async url=>{styles.push(url);return()=>styles.splice(styles.indexOf(url),1);},onError:error=>errors.push(error)});
  return {api,host,adapter,errors,loaded,styles,memory,values};
}
const item=(id,permissions=[],rest={})=>({id,name:id,version:'1.0.0',apiVersion:1,permissions,...rest});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('disabled plugins do not load code; manifest errors are isolated and local paths stay in the plugin folder',async()=>{
  const s=setup({catalog:[item('good'),item('bad',[],{entry:'../../evil.js'}),item('future',[],{apiVersion:2})]});
  await s.host.start();assert.equal(s.loaded.length,0);assert.equal(s.host.list()[0].status,'disabled');assert.equal(s.host.list().filter(p=>p.invalid).length,2);
  assert.equal(s.api.localURL('images/icon.svg','file:///app/assets/plugins/good/'),'file:///app/assets/plugins/good/images/icon.svg');
  for(const p of ['../escape.js','https://example.com/p.js','/absolute','%2e%2e/evil','a/../x','a\\b','a?x'])assert.throws(()=>s.api.localURL(p,'file:///app/assets/plugins/good/'));
  assert.throws(()=>s.api.register('good',{apiVersion:2,activate(){}}));s.host.dispose();
});

test('commands are namespaced and unregister is idempotent, including after reuse of the same id',async()=>{
  const s=setup({catalog:[item('one'),item('two')]});let firstOff,firstAPI,runs=0;
  s.api.register('one',{apiVersion:1,activate(api){firstAPI=api;firstOff=api.commands.register({id:'run',label:'One',run(){runs++;}});}});
  s.api.register('two',{apiVersion:1,activate(api){api.commands.register({id:'run',label:'Two',run(){runs+=10;}});}});
  await s.host.setEnabled('one',true);await s.host.setEnabled('two',true);
  await s.host.runCommand('one:run');await s.host.runCommand('two:run');assert.equal(runs,11);
  firstOff();firstAPI.commands.register({id:'run',label:'Replacement',run(){runs+=100;}});firstOff();
  await s.host.runCommand('one:run');assert.equal(runs,111);
  await s.host.setEnabled('one',false);assert.equal(s.host.getCommands().length,1);assert.throws(()=>firstAPI.app.getContext(),/disabled/);s.host.dispose();
});

test('permissions gate host methods; note access stays in the opened wiki and returns immutable snapshots',async()=>{
  const s=setup({catalog:[item('none'),item('reader',['notes:read'])]});let no,reader;
  s.api.register('none',{apiVersion:1,activate(api){no=api;}});s.api.register('reader',{apiVersion:1,activate(api){reader=api;}});
  await s.host.setEnabled('none',true);await s.host.setEnabled('reader',true);
  assert.throws(()=>no.notes.getActive(),/notes:read/);assert.throws(()=>no.editor.snapshot(),/editor:write/);assert.throws(()=>no.preview.register({id:'x',render(){}}),/preview:extend/);
  await assert.rejects(reader.notes.read('../outside.md'),/outside/);await assert.rejects(reader.notes.readAttachment('../outside.png'),/outside/);
  assert.equal(reader.notes.getActive().text,'unsaved text');assert.equal((await reader.notes.read('Folder/Other.md')).text,'on disk');
  assert.equal(Object.isFrozen(reader.notes.getActive()),true);assert.throws(()=>reader.notes.getActive().text='changed');
  s.host.dispose();
});

test('failed activation disposes commands, styles, timers and partial registrations; retry starts cleanly',async()=>{
  const s=setup({catalog:[item('example',[],{styles:['style.css']})]});let attempts=0,disposed=0,ticks=0;
  s.api.register('example',{apiVersion:1,activate(api){
    attempts++;api.commands.register({id:'run',label:'Run',run(){}});api.lifecycle.onDispose(()=>disposed++);
    api.lifecycle.setTimeout(()=>ticks++,20);if(attempts===1)throw new Error('failed setup');
  }});
  assert.equal(await s.host.setEnabled('example',true),false);assert.equal(s.host.getCommands().length,0);assert.equal(s.styles.length,0);assert.equal(disposed,1);
  assert.equal(await s.host.setEnabled('example',true),true);assert.equal(s.host.getCommands().length,1);assert.equal(s.styles.length,1);
  await s.host.setEnabled('example',false);await new Promise(r=>setTimeout(r,25));assert.equal(ticks,0);assert.equal(disposed,2);s.host.dispose();
});

test('disabling a pending activation aborts its API and runs a late disposer exactly once',async()=>{
  const s=setup();let resolve,api,cleaned=0;
  s.api.register('example',{apiVersion:1,activate(ctx){api=ctx;ctx.commands.register({id:'late',label:'Late',run(){}});return new Promise(r=>resolve=r);}});
  const enabling=s.host.setEnabled('example',true);await tick();await s.host.setEnabled('example',false);
  assert.equal(api.signal.aborted,true);assert.equal(await enabling,false);resolve(()=>cleaned++);await tick();
  assert.equal(cleaned,1);assert.equal(s.host.getCommands().length,0);assert.equal(s.host.list()[0].status,'disabled');s.host.dispose();
});
test('rapid disable/re-enable shares an in-flight entry load instead of executing the script twice',async()=>{
  let finish,activations=0;
  const s=setup({loadScript:(_url,api)=>new Promise(resolve=>finish=()=>{api.register('example',{apiVersion:1,activate(){activations++;}});resolve();})});
  const first=s.host.setEnabled('example',true);await tick();await s.host.setEnabled('example',false);
  const second=s.host.setEnabled('example',true);await tick();assert.equal(s.loaded.length,1);finish();
  assert.equal(await first,false);assert.equal(await second,true);assert.equal(activations,1);s.host.dispose();
});

test('settings/enabled state are scoped per installation; setting events stay private and busy operations reject changes',async()=>{
  const storage=new Map(),catalog=[item('example',[],{settings:[{key:'prefix',label:'Prefix',type:'string',default:'Default'}]})];
  const a=setup({storage,catalog}),b=setup({storage,catalog,scope:'app-b:'});let api,events=0;
  a.api.register('example',{apiVersion:1,activate(ctx){api=ctx;ctx.events.on('settings:changed',()=>events++);}});
  await a.host.setEnabled('example',true);api.settings.set('prefix','Changed');await tick();assert.equal(events,1);assert.equal(b.host.list()[0].settings[0].value,'Default');
  assert.throws(()=>api.settings.set('prefix',12),/type/);a.values.busy=true;await assert.rejects(a.host.setEnabled('example',false),/operation/);
  assert.throws(()=>api.settings.set('prefix','blocked'),/operation/);a.values.busy=false;
  assert.equal(JSON.parse(storage.get('app-a:plugins:enabled'))[0],'example');assert.equal(api.settings.get('prefix'),'Changed');a.host.dispose();b.host.dispose();
});

test('event/predicate exceptions are isolated without recursive reporting or suppressing other handlers',async()=>{
  const s=setup();let count=0;
  s.api.register('example',{apiVersion:1,activate(api){api.events.on('note:opened',()=>{throw new Error('observer failed');});api.events.on('note:opened',()=>count++);
    api.commands.register({id:'broken',label:'Broken',when(){throw new Error('condition failed');},run(){}});}});
  await s.host.setEnabled('example',true);s.host.subscribe(()=>s.host.getCommands());
  assert.equal(s.host.getCommands()[0].enabled,false);assert.equal(s.errors.length,1);
  s.host.emit('note:opened',{path:'index.md'});await tick();assert.equal(count,1);assert.equal(s.errors.length,2);
  await s.host.setEnabled('example',false);s.host.emit('note:opened');await tick();assert.equal(count,1);s.host.dispose();
});

function surface(){
  const ownerDocument={createElement(){return {dataset:{},children:[],ownerDocument,append(el){el.parent=this;this.children.push(el);},remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}};}};
  return ownerDocument.createElement('main');
}
test('preview jobs use immutable note snapshots and clean up old/late renders on navigation and disable',async()=>{
  const s=setup({catalog:[item('example',['preview:extend','notes:read'])]});let finish,cleaned=0,signal;
  s.api.register('example',{apiVersion:1,activate(api){api.preview.register({id:'info',render({root,note,signal:abort}){root.textContent=note.text;signal=abort;return new Promise(r=>finish=r);}});}});
  await s.host.setEnabled('example',true);const root=surface();
  const rendering=s.host.renderPreview(root,{path:'a.md',text:'first',revision:1,dirty:false});await tick();
  assert.equal(root.children[0].textContent,'first');s.host.clearPreview(root);assert.equal(signal.aborted,true);finish(()=>cleaned++);await rendering;await tick();
  assert.equal(root.children.length,0);assert.equal(cleaned,1);s.host.dispose();
});
test('renderer failures remove only their own block; no-text permission hides note content',async()=>{
  const s=setup({catalog:[item('good',['preview:extend']),item('bad',['preview:extend'])]});
  s.api.register('good',{apiVersion:1,activate(api){api.preview.register({id:'safe',render({root,note}){assert.equal(note.text,undefined);root.textContent='works';}});}});
  s.api.register('bad',{apiVersion:1,activate(api){api.preview.register({id:'fail',render(){throw new Error('bad render');}});}});
  await s.host.setEnabled('good',true);await s.host.setEnabled('bad',true);const root=surface();await s.host.renderPreview(root,{path:'index.md',text:'private'});
  assert.equal(root.children.length,1);assert.equal(root.children[0].textContent,'works');assert.equal(root.children[0].dataset.exportPending,undefined);s.host.dispose();assert.equal(root.children.length,0);
});
