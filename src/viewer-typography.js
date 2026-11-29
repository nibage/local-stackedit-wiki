/* Local reader typography: a common size per format plus optional
 * overrides per wiki-root name and canonical attachment path. No file writes. */
(function(global){
  'use strict';
  const choices=['default','global',...Array.from({length:15},(_,i)=>String(i+12))];
  const families={default:'',global:'var(--wiki-global-preview-family,system-ui)',
    lato:'Lato,"Helvetica Neue",Helvetica,sans-serif',system:'system-ui,sans-serif',
    serif:'Georgia,"Times New Roman",serif',mono:'"Roboto Mono",monospace'};
  const prefs=new Map(), listeners=new Map();
  function read(key){try{return global.localStorage.getItem(key);}catch(_){return null;}}
  function write(key,value){try{global.localStorage.setItem(key,value);}catch(_){}}
  function stateFor(kind,fallback,allowed=choices){
    if(prefs.has(kind))return prefs.get(kind);
    const key=global.LocalWikiScope.storageKey('viewer-font-'+kind);
    const legacy=read(key);
    const state={key,common:allowed.includes(legacy)?legacy:fallback,local:new Map()};
    try{
      const data=JSON.parse(read(key+'-overrides')||'[]');
      if(Array.isArray(data))for(const item of data){
        if(Array.isArray(item)&&typeof item[0]==='string'&&allowed.includes(item[1]))
          state.local.set(item[0],item[1]);
      }
    }catch(_){}
    prefs.set(kind,state);return state;
  }
  function mount(root,kind,fallback='default',identity=''){
    if(!['bases','canvas','drawio'].includes(kind))return null;
    const state=stateFor(kind,fallback);
    const familyState=stateFor(kind+'-family','default',Object.keys(families));
    const id=typeof identity==='string'&&identity?identity:null;
    const doc=root.ownerDocument;
    const control=doc.createElement('span');control.className='viewer-font-controls';
    const select=doc.createElement('select');
    select.className='viewer-font-size '+kind+'-font-size';
    select.setAttribute('aria-label',kind+' content font size');
    select.title='Content font size (Global follows the main preview; Default uses original sizes)';
    for(const value of choices){
      const option=doc.createElement('option');
      option.value=value;option.textContent=value==='default'?'Default':value==='global'?'Global':value+' px';
      select.append(option);
    }
    const family=doc.createElement('select');family.className='viewer-font-family '+kind+'-font-family';
    family.setAttribute('aria-label',kind+' content font family');family.title='Attachment font';
    for(const value of Object.keys(families)){
      const option=doc.createElement('option');option.value=value;
      option.textContent=({default:'Default font',global:'Global font',lato:'Lato',system:'System',serif:'Serif',mono:'Roboto Mono'})[value];
      family.append(option);
    }
    const label=doc.createElement('label');label.className='viewer-font-scope';
    const all=doc.createElement('input');all.type='checkbox';all.className='viewer-font-all';
    all.setAttribute('aria-label','Apply font size to all '+kind+' attachments');
    all.disabled=!id;
    label.title='Checked: apply this font and size to every attachment of this type. Unchecked: only this attachment.';
    const caption=doc.createElement('span');caption.textContent='All';
    label.append(all,caption);control.append(select,family,label);
    function apply(){
      const local=id!==null&&state.local.has(id);
      const value=local?state.local.get(id):state.common;
      const localFamily=id!==null&&familyState.local.has(id);
      const face=localFamily?familyState.local.get(id):familyState.common;
      all.checked=!local&&!localFamily;select.value=value;family.value=face;
      if(face==='default')root.style.removeProperty('--viewer-content-font-family');
      else root.style.setProperty('--viewer-content-font-family',families[face]);
      if(value==='default')root.style.removeProperty('--viewer-content-size');
      else root.style.setProperty('--viewer-content-size',value==='global'?'var(--wiki-global-preview-size,14px)':value+'px');
    }
    const group=listeners.get(kind)||new Set();listeners.set(kind,group);group.add(apply);
    function publish(){
      write(state.key,state.common);
      write(state.key+'-overrides',JSON.stringify([...state.local]));
      write(familyState.key,familyState.common);
      write(familyState.key+'-overrides',JSON.stringify([...familyState.local]));
      for(const listener of group)listener();
    }
    function choose(value,shared){
      if(!choices.includes(value))return;
      if(shared||id===null){
        state.common=value;
        // An explicit apply-to-all replaces existing exceptions as well.
        state.local.clear();
        familyState.common=family.value;familyState.local.clear();
      }else state.local.set(id,value);
      publish();
    }
    apply();
    select.addEventListener('change',()=>choose(select.value,all.checked));
    function chooseFamily(){
      if(all.checked||id===null){familyState.common=family.value;familyState.local.clear();state.common=select.value;state.local.clear();}
      else familyState.local.set(id,family.value);
      publish();
    }
    family.addEventListener('change',chooseFamily);
    all.addEventListener('change',()=>{const value=family.value;choose(select.value,all.checked);family.value=value;chooseFamily();});
    return {element:control,select,dispose:()=>group.delete(apply)};
  }
  // Graph size has no shared/default-per-format setting. The same file
  // may be open in multiple viewers; only those viewers receive updates.
  const graphChoices=['original','50','75','90','110','125','150','175','200','fit'];
  const graphValues=new Map(),graphListeners=new Map();
  function mountGraphSize(root,kind,identity,onChange){
    const id=typeof identity==='string'&&identity?JSON.stringify([kind,identity]):null;
    const key=id===null?null:global.LocalWikiScope.storageKey('viewer-graph-size-'+id);
    if(id!==null&&!graphValues.has(id)){
      const saved=read(key);
      graphValues.set(id,graphChoices.includes(saved)?saved:'original');
    }
    let value=id===null?'original':graphValues.get(id);
    const select=root.ownerDocument.createElement('select');
    select.className='viewer-graph-size';
    select.setAttribute('aria-label',kind+' graph size');
    select.title='Graph size for this attachment only. Percentages are relative to the original viewport fit; zoom buttons adjust the camera temporarily.';
    for(const choice of graphChoices){
      const option=root.ownerDocument.createElement('option');
      option.value=choice;
      option.textContent=choice==='original'?'Original':choice==='fit'?'Fit width':choice+'%';
      select.append(option);
    }
    select.value=value;
    function apply(next){value=next;select.value=next;onChange(next);}
    const group=id===null?new Set():graphListeners.get(id)||new Set();
    if(id!==null)graphListeners.set(id,group);
    group.add(apply);
    select.addEventListener('change',()=>{
      const next=select.value;
      if(!graphChoices.includes(next))return;
      if(id!==null){graphValues.set(id,next);write(key,next);}
      for(const listener of group)listener(next);
    });
    return {element:select,get value(){return value;},dispose(){
      group.delete(apply);if(id!==null&&!group.size)graphListeners.delete(id);
    }};
  }
  function graphFitScale(choice,vw,vh,w,h,min,max){
    const natural=Math.max(min,Math.min(2,Math.min((vw-28)/w,(vh-28)/h)));
    const scale=choice==='fit'?(vw-28)/w:choice==='original'?natural:natural*Number(choice)/100;
    return Math.max(min,Math.min(max,Number.isFinite(scale)?scale:natural));
  }
  global.LocalWikiViewerTypography={mount,mountGraphSize,graphFitScale};
})(window);
