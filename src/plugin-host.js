/* Versioned local plugin host. Plugins are trusted app code, not a sandbox. */
(function(global){
  'use strict';
  const API_VERSION=1,definitions=new Map(),entryOwners=new Map();
  const PERMISSIONS=Object.freeze(['notes:read','editor:write','preview:extend']);
  const EVENTS=Object.freeze(['wiki:opened','note:opened','note:changed','note:saved','theme:changed','view:changed','settings:changed']);
  const ID=/^[a-z][a-z0-9-]{0,47}$/;
  const clone=value=>JSON.parse(JSON.stringify(value));
  function freeze(value){
    if(value&&typeof value==='object'&&(Array.isArray(value)||Object.getPrototypeOf(value)===Object.prototype)){
      Object.values(value).forEach(freeze);Object.freeze(value);
    }
    return value;
  }
  function localURL(path,base){
    if(typeof path!=='string'||!path||/[\\%?#\x00-\x1f]/.test(path)||path.startsWith('/')||
      /^[a-z][a-z\d+.-]*:/i.test(path)||path.split('/').some(p=>!p||p==='.'||p==='..'))throw new Error('Plugin assets must use paths inside their own folder.');
    const url=new URL(path,base);if(!url.href.startsWith(new URL(base).href))throw new Error('Plugin asset escaped its folder.');
    return url.href;
  }
  function register(id,definition){
    if(!ID.test(id)||!definition||definition.apiVersion!==API_VERSION||typeof definition.activate!=='function')
      throw new Error('A plugin must register an id, apiVersion: 1 and activate(api).');
    const expected=typeof document!=='undefined'&&entryOwners.get(document.currentScript?.src);
    if(expected&&expected!==id)throw new Error('Plugin entry must register its own manifest id: '+expected);
    if(definitions.has(id))throw new Error('Plugin already registered: '+id);
    definitions.set(id,definition);
  }
  function manifest(input,base){
    if(!input||!ID.test(input.id)||typeof input.name!=='string'||!input.name.trim()||input.apiVersion!==API_VERSION)
      throw new Error('Invalid plugin manifest or unsupported API version.');
    const m=clone(input);m.permissions=m.permissions||[];m.styles=m.styles||[];m.settings=m.settings||[];
    if(!Array.isArray(m.permissions)||m.permissions.some(p=>!PERMISSIONS.includes(p)))throw new Error('Unknown plugin permission.');
    if(typeof m.version!=='string'||!m.version||m.version.length>48)throw new Error('Plugin version is required.');
    m.entry=m.entry||'plugin.js';m.base=new URL(m.id+'/',base).href;
    m.entryURL=localURL(m.entry,m.base);
    if(!Array.isArray(m.styles))throw new Error('Plugin styles must be an array.');
    m.styleURLs=m.styles.map(path=>localURL(path,m.base));
    if(!Array.isArray(m.settings))throw new Error('Plugin settings must be an array.');
    const keys=new Set();
    for(const s of m.settings){
      if(!ID.test(s.key)||keys.has(s.key)||!['string','boolean','number'].includes(s.type)||typeof s.label!=='string'||typeof s.default!==s.type)
        throw new Error('Invalid plugin settings schema.');
      keys.add(s.key);
    }
    return freeze(m);
  }
  function createHost({catalog=[],baseURL,adapter,storage,storageKey=name=>name,loadScript,loadStyle,timeout=10000,onError=()=>{}}){
    const records=new Map(),commands=new Map(),renderers=new Map(),listeners=new Map(),subscribers=new Set(),jobs=new Map(),memory=new Map(),scriptLoads=new Map();
    let disposed=false;
    function get(key,fallback){try{const value=storage?.getItem(storageKey(key));return value==null?(memory.has(key)?clone(memory.get(key)):fallback):JSON.parse(value);}catch(_){return memory.has(key)?clone(memory.get(key)):fallback;}}
    function put(key,value){const json=JSON.stringify(value);if(json===undefined||json.length>65536)throw new Error('Plugin setting must be JSON data smaller than 64 KiB.');memory.set(key,JSON.parse(json));try{storage?.setItem(storageKey(key),json);}catch(_){} }
    const enabled=get('plugins:enabled',[]),remembered=new Set(Array.isArray(enabled)?enabled:[]);
    for(const [index,input] of catalog.entries()){
      let m,error='';try{m=manifest(input,baseURL);if(records.has(m.id))throw new Error('Duplicate plugin id.');}
      catch(e){error=e.message;m={id:'invalid-'+index,name:String(input?.name||input?.id||'Invalid plugin'),version:'',description:'',permissions:[],settings:[]};}
      if(!error)entryOwners.set(m.entryURL,m.id);
      records.set(m.id,{manifest:m,status:error?'error':'disabled',error,invalid:!!error,desired:false,epoch:0,scope:null,pending:null,reports:new Set()});
    }
    const context=()=>freeze(clone(adapter.getContext()));
    function changed(){if(disposed)return;for(const callback of [...subscribers])try{callback();}catch(error){onError({id:'host',phase:'subscriber',message:error.message});}}
    function report(record,phase,error){const message=String(error?.message||error),key=phase+'\0'+message;if(record.reports.has(key))return;record.reports.add(key);record.error=message;onError({id:record.manifest.id,phase,message:record.error});changed();}
    function persist(){put('plugins:enabled',[...records].filter(([,r])=>r.desired&&!r.invalid).map(([id])=>id));}
    function setting(record,key,fallback){
      const schema=record.manifest.settings.find(s=>s.key===key);
      const value=get('plugin:'+record.manifest.id+':'+key,schema?schema.default:fallback);
      return schema&&typeof value!==schema.type?schema.default:value;
    }
    function setSetting(id,key,value){
      const record=records.get(id);if(!record||!ID.test(key))throw new Error('Invalid plugin setting.');
      if(context().busy)throw new Error('Finish the current wiki operation before changing plugins.');
      const schema=record.manifest.settings.find(s=>s.key===key);
      if(schema&&(typeof value!==schema.type||typeof value==='number'&&!Number.isFinite(value)))throw new Error('Incorrect plugin setting type.');
      put('plugin:'+id+':'+key,value);emit('settings:changed',{key,value},id);changed();
    }
    function resource(url,style){
      return new Promise((resolve,reject)=>{
        const el=document.createElement(style?'link':'script');if(style){el.rel='stylesheet';el.href=url;}else{el.src=url;el.async=true;}
        el.onload=()=>{if(!style)el.remove();resolve(()=>el.remove());};el.onerror=()=>{el.remove();reject(new Error('Could not load plugin '+(style?'stylesheet':'entry')+'.'));};
        document.head.append(el);
      });
    }
    function bounded(promise,signal,ms=timeout){
      return new Promise((resolve,reject)=>{
        let done=false;
        function finish(fn,value){if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',aborted);fn(value);}
        const aborted=()=>finish(reject,new Error('Plugin operation cancelled.'));
        const timer=setTimeout(()=>finish(reject,new Error('Plugin operation timed out.')),ms);
        signal.addEventListener('abort',aborted,{once:true});
        Promise.resolve(promise).then(value=>finish(resolve,value),error=>finish(reject,error));
        if(signal.aborted)aborted();
      });
    }
    function scopeFor(record){
      const abort=new AbortController(),disposers=new Set();
      const scope={signal:abort.signal,closed:false,
        own(fn){
          if(typeof fn!=='function')return fn;let called=false;
          const off=()=>{if(called)return;called=true;disposers.delete(off);fn();};
          if(scope.closed){try{off();}catch(error){onError({id:record.manifest.id,phase:'dispose',message:error.message});}}else disposers.add(off);
          return off;
        },
        dispose(){if(scope.closed)return;scope.closed=true;abort.abort();for(const fn of [...disposers].reverse())try{fn();}catch(error){onError({id:record.manifest.id,phase:'dispose',message:error.message});}disposers.clear();},
        check(permission){if(scope.closed||disposed)throw new Error('Plugin is disabled.');if(permission&&!record.manifest.permissions.includes(permission))throw new Error('Plugin permission required: '+permission);}
      };return scope;
    }
    function makeAPI(record,scope){
      const id=record.manifest.id,required=permission=>scope.check(permission);
      function own(fn){scope.check();return scope.own(fn);}
      const api={apiVersion:API_VERSION,id,signal:scope.signal,
        app:{getContext:()=>{scope.check();return context();}},
        assets:{url:path=>{scope.check();return localURL(path,record.manifest.base);}},
        notes:{
          getActive:()=>{required('notes:read');const note=adapter.getActiveNote();return note?freeze(clone(note)):null;},
          list:()=>{required('notes:read');return freeze([...adapter.listNotes()]);},
          read:async path=>{required('notes:read');if(!adapter.listNotes().includes(path))throw new Error('Note is outside the opened wiki.');const note=await adapter.readNote(path);scope.check();return freeze(clone(note));},
          listAttachments:()=>{required('notes:read');return freeze([...adapter.listAttachments()]);},
          readAttachment:async path=>{required('notes:read');if(!adapter.listAttachments().includes(path))throw new Error('Attachment is outside the opened wiki.');const file=await adapter.readAttachment(path);scope.check();return file;}
        },
        editor:{
          snapshot:()=>{required('editor:write');const snapshot=adapter.editorSnapshot();return snapshot?freeze(clone(snapshot)):null;},
          replaceSelection:(text,snapshot)=>{required('editor:write');return adapter.edit('selection',text,snapshot);},
          replaceText:(text,snapshot)=>{required('editor:write');return adapter.edit('text',text,snapshot);}
        },
        commands:{register(command){
          scope.check();if(!command||!ID.test(command.id)||typeof command.label!=='string'||!command.label.trim()||typeof command.run!=='function')throw new Error('Invalid plugin command.');
          const key=id+':'+command.id;if(commands.has(key))throw new Error('Command already registered: '+key);
          commands.set(key,{...command,key,record,scope,busy:false});const off=own(()=>{commands.delete(key);changed();});changed();return off;
        }},
        preview:{register(renderer){
          required('preview:extend');if(!renderer||!ID.test(renderer.id)||typeof renderer.render!=='function')throw new Error('Invalid preview renderer.');
          const key=id+':'+renderer.id;if(renderers.has(key))throw new Error('Preview renderer already registered.');
          renderers.set(key,{...renderer,key,record,scope});const off=own(()=>{renderers.delete(key);for(const set of jobs.values())for(const job of [...set])if(job.key===key)job.dispose();changed();adapter.requestPreview?.();});changed();if(record.status==='enabled')adapter.requestPreview?.();return off;
        },refresh(){required('preview:extend');adapter.requestPreview?.();}},
        settings:{get:(key,fallback)=>{scope.check();if(!ID.test(key))throw new Error('Invalid setting key.');return clone(setting(record,key,fallback)??null);},set:(key,value)=>{scope.check();setSetting(id,key,value);}},
        events:{on(event,callback){
          scope.check();if(!EVENTS.includes(event)||typeof callback!=='function')throw new Error('Unknown plugin event.');
          const listener={id,record,scope,callback};if(!listeners.has(event))listeners.set(event,new Set());listeners.get(event).add(listener);
          return own(()=>listeners.get(event)?.delete(listener));
        }},
        ui:{notify(message,kind='info'){scope.check();adapter.notify(String(message),['info','success','error'].includes(kind)?kind:'info');}},
        lifecycle:{onDispose:own,
          setTimeout(callback,ms){scope.check();if(typeof callback!=='function')throw new Error('Timer callback must be a function.');let off;const timer=setTimeout(()=>{off();if(!scope.closed)Promise.resolve().then(callback).catch(error=>{if(!scope.closed)report(record,'timer',error);});},ms);off=own(()=>clearTimeout(timer));return timer;},
          setInterval(callback,ms){scope.check();if(typeof callback!=='function'||!Number.isFinite(ms)||ms<100)throw new Error('Intervals require a callback and at least 100 ms.');const timer=setInterval(()=>{if(!scope.closed)Promise.resolve().then(callback).catch(error=>{if(!scope.closed)report(record,'timer',error);});},ms);own(()=>clearInterval(timer));return timer;}}
      };
      return freeze(api);
    }
    function list(){return [...records.values()].map(r=>freeze({id:r.manifest.id,name:r.manifest.name,version:r.manifest.version,
      description:r.manifest.description||'',permissions:[...r.manifest.permissions],settings:r.manifest.settings.map(s=>({...s,value:setting(r,s.key,s.default)})),
      status:r.status,enabled:r.desired,error:r.error,invalid:r.invalid}));}
    async function setEnabled(id,value,{restoring=false}={}){
      if(disposed)throw new Error('Plugin host is disposed.');
      const r=records.get(id);if(!r||r.invalid)throw new Error('Unknown or invalid plugin.');
      if(!restoring&&context().busy)throw new Error('Finish the current wiki operation before changing plugins.');
      if(!value){r.desired=false;r.epoch++;r.scope?.dispose();r.scope=null;r.status='disabled';r.error='';persist();changed();return true;}
      if(r.desired&&(r.status==='enabled'||r.status==='loading'))return r.pending||true;
      r.desired=true;r.status='loading';r.error='';r.reports.clear();const epoch=++r.epoch,scope=r.scope=scopeFor(r);changed();
      r.pending=(async()=>{
        try{
          for(const url of r.manifest.styleURLs){
            const loaded=Promise.resolve((loadStyle||((url)=>resource(url,true)))(url));loaded.then(fn=>scope.own(fn),()=>{});await bounded(loaded,scope.signal);
          }
          if(!definitions.has(id)){
            if(!scriptLoads.has(id)){
              const loading=Promise.resolve().then(()=>(loadScript||((url)=>resource(url,false)))(r.manifest.entryURL));
              scriptLoads.set(id,loading);loading.then(()=>scriptLoads.delete(id),()=>scriptLoads.delete(id));
            }
            await bounded(scriptLoads.get(id),scope.signal);
          }
          scope.check();const definition=definitions.get(id);if(!definition)throw new Error('Plugin entry did not register '+id+'.');
          const activated=Promise.resolve().then(()=>definition.activate(makeAPI(r,scope)));
          activated.then(fn=>scope.own(fn),()=>{});await bounded(activated,scope.signal);scope.check();
          if(epoch!==r.epoch)return false;r.status='enabled';persist();changed();adapter.requestPreview?.();return true;
        }catch(error){if(epoch!==r.epoch||scope.signal.aborted)return false;scope.dispose();r.desired=false;r.status='error';persist();report(r,'activate',error);return false;}
      })();return r.pending;
    }
    function commandEnabled(command){
      if(command.record.status!=='enabled'||command.scope.closed||command.busy)return false;
      try{return !command.when||Boolean(command.when(context()));}catch(error){report(command.record,'command condition',error);return false;}
    }
    function getCommands(){return [...commands.values()].map(c=>freeze({id:c.key,label:c.label,plugin:c.record.manifest.name,enabled:commandEnabled(c),busy:c.busy}));}
    async function runCommand(key){
      const c=commands.get(key);if(!c||!commandEnabled(c))throw new Error('Plugin command is unavailable.');
      c.busy=true;changed();try{return await bounded(Promise.resolve().then(()=>c.run(context())),c.scope.signal);}
      catch(error){if(!c.scope.closed)report(c.record,'command',error);throw error;}
      finally{c.busy=false;changed();}
    }
    function emit(event,payload={},onlyId){
      if(!EVENTS.includes(event)||disposed)return;
      const value=freeze(clone(payload));
      for(const item of [...listeners.get(event)||[]])if(!item.scope.closed&&(!onlyId||onlyId===item.id))
        Promise.resolve().then(()=>{if(!item.scope.closed)return item.callback(value);}).catch(error=>{if(!item.scope.closed)report(item.record,'event '+event,error);});
    }
    function clearPreview(container){const set=jobs.get(container);if(set){for(const job of [...set])job.dispose();jobs.delete(container);}}
    async function renderPreview(container,note,extra={}){
      clearPreview(container);if(disposed||!note)return;
      const set=new Set();jobs.set(container,set);
      await Promise.all([...renderers.values()].filter(r=>r.record.status==='enabled'&&!r.scope.closed).map(async renderer=>{
        const root=container.ownerDocument.createElement('section'),abort=new AbortController();let cleanup=null,closed=false;
        root.className='wiki-plugin-block';root.dataset.wikiPlugin=renderer.record.manifest.id;root.dataset.exportPending='true';container.append(root);
        const job={key:renderer.key,dispose(){if(closed)return;closed=true;abort.abort();root.remove();set.delete(job);if(cleanup)try{cleanup();}catch(error){report(renderer.record,'preview dispose',error);}}};set.add(job);
        const off=()=>job.dispose();renderer.scope.signal.addEventListener('abort',off,{once:true});
        const data=renderer.record.manifest.permissions.includes('notes:read')?freeze(clone(note)):freeze({path:note.path});
        try{
          const work=Promise.resolve().then(()=>renderer.render({root,note:data,context:freeze({...clone(context()),...clone(extra),path:note.path}),signal:abort.signal}));
          work.then(fn=>{if(typeof fn==='function'){if(closed)fn();else cleanup=fn;}},()=>{}).catch(error=>report(renderer.record,'preview dispose',error));
          await bounded(work,abort.signal,Math.min(timeout,5000));
        }catch(error){if(!closed){job.dispose();report(renderer.record,'preview',error);}}
        finally{delete root.dataset.exportPending;renderer.scope.signal.removeEventListener('abort',off);}
      }));
    }
    return Object.freeze({apiVersion:API_VERSION,list,getCommands,runCommand,setEnabled,setSetting,emit,renderPreview,clearPreview,
      hasPreviewRenderers:()=>[...renderers.values()].some(r=>r.record.status==='enabled'&&!r.scope.closed),
      subscribe(fn){subscribers.add(fn);return()=>subscribers.delete(fn);},refresh:changed,
      async start(){await Promise.all([...remembered].filter(id=>records.has(id)&&!records.get(id).invalid).map(id=>setEnabled(id,true,{restoring:true})));},
      dispose(){if(disposed)return;disposed=true;for(const r of records.values())r.scope?.dispose();for(const root of [...jobs.keys()])clearPreview(root);subscribers.clear();commands.clear();renderers.clear();listeners.clear();}
    });
  }
  global.LocalWikiPlugins=Object.freeze({apiVersion:API_VERSION,permissions:PERMISSIONS,events:EVENTS,register,createHost,localURL});
})(typeof window!=='undefined'?window:globalThis);
