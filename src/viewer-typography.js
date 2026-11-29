/* Local reader typography: a common size per format plus optional
 * overrides per wiki-root name and canonical attachment path. No file writes. */
(function(global){
  'use strict';
  const choices=['default','global',...Array.from({length:15},(_,i)=>String(i+12))];
  const prefs=new Map(), listeners=new Map();
  function read(key){try{return global.localStorage.getItem(key);}catch(_){return null;}}
  function write(key,value){try{global.localStorage.setItem(key,value);}catch(_){}}
  function stateFor(kind,fallback){
    if(prefs.has(kind))return prefs.get(kind);
    const key=global.LocalWikiScope.storageKey('viewer-font-'+kind);
    const legacy=read(key);
    const state={key,common:choices.includes(legacy)?legacy:fallback,local:new Map()};
    try{
      const data=JSON.parse(read(key+'-overrides')||'[]');
      if(Array.isArray(data))for(const item of data){
        if(Array.isArray(item)&&typeof item[0]==='string'&&choices.includes(item[1]))
          state.local.set(item[0],item[1]);
      }
    }catch(_){}
    prefs.set(kind,state);return state;
  }
  function mount(root,kind,fallback='default',identity=''){
    if(!['bases','canvas','drawio'].includes(kind))return null;
    const state=stateFor(kind,fallback);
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
    const label=doc.createElement('label');label.className='viewer-font-scope';
    const all=doc.createElement('input');all.type='checkbox';all.className='viewer-font-all';
    all.setAttribute('aria-label','Apply font size to all '+kind+' attachments');
    all.disabled=!id;
    label.title='Checked: apply this size to every attachment of this type. Unchecked: only this attachment.';
    const caption=doc.createElement('span');caption.textContent='All';
    label.append(all,caption);control.append(select,label);
    function apply(){
      const local=id!==null&&state.local.has(id);
      const value=local?state.local.get(id):state.common;
      all.checked=!local;select.value=value;
      if(value==='default')root.style.removeProperty('--viewer-content-size');
      else root.style.setProperty('--viewer-content-size',value==='global'?'var(--wiki-global-preview-size,14px)':value+'px');
    }
    const group=listeners.get(kind)||new Set();listeners.set(kind,group);group.add(apply);
    function publish(){
      write(state.key,state.common);
      write(state.key+'-overrides',JSON.stringify([...state.local]));
      for(const listener of group)listener();
    }
    function choose(value,shared){
      if(!choices.includes(value))return;
      if(shared||id===null){
        state.common=value;
        // An explicit apply-to-all replaces existing exceptions as well.
        state.local.clear();
      }else state.local.set(id,value);
      publish();
    }
    apply();
    select.addEventListener('change',()=>choose(select.value,all.checked));
    all.addEventListener('change',()=>choose(select.value,all.checked));
    return {element:control,select,dispose:()=>group.delete(apply)};
  }
  global.LocalWikiViewerTypography={mount};
})(window);
