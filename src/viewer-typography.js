/* Independent, installation-scoped reader font preferences. Nothing is
 * written into .base, .canvas or .drawio files. */
(function(global){
  'use strict';
  const choices=['default','global','12','14','16','18','20','22','24','26'];
  const prefs=new Map(), listeners=new Map();
  function mount(root,kind,fallback='default'){
    if(!['bases','canvas','drawio'].includes(kind))return null;
    const key=global.LocalWikiScope.storageKey('viewer-font-'+kind);
    if(!prefs.has(kind)){
      let value=fallback;
      try{value=global.localStorage.getItem(key)||fallback;}catch(_){}
      prefs.set(kind,choices.includes(value)?value:fallback);
    }
    const select=root.ownerDocument.createElement('select');
    select.className='viewer-font-size '+kind+'-font-size';
    select.setAttribute('aria-label',kind+' content font size');
    select.title='Content font size (Global follows the main preview; Default uses original sizes)';
    for(const value of choices){
      const option=root.ownerDocument.createElement('option');
      option.value=value;option.textContent=value==='default'?'Default':value==='global'?'Global':value+' px';
      select.append(option);
    }
    function apply(value){
      select.value=value;
      if(value==='default')root.style.removeProperty('--viewer-content-size');
      else root.style.setProperty('--viewer-content-size',value==='global'?'var(--wiki-global-preview-size,14px)':value+'px');
    }
    const group=listeners.get(kind)||new Set();listeners.set(kind,group);group.add(apply);
    apply(prefs.get(kind));
    select.addEventListener('change',()=>{
      const value=select.value;
      if(!choices.includes(value))return;
      prefs.set(kind,value);
      try{global.localStorage.setItem(key,value);}catch(_){}
      for(const listener of group)listener(value);
    });
    return {select,dispose:()=>group.delete(apply)};
  }
  global.LocalWikiViewerTypography={mount};
})(window);
