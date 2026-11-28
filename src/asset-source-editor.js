/* Source-preserving, offline raw JSON Canvas / draw.io XML editor.
 * Unlike the visual editors this intentionally preserves original text,
 * comments (XML), whitespace and unfamiliar but safe document properties.
 */
(function(global){
  'use strict';
  const MAX_BYTES=2*1024*1024;
  function validate(text,kind){
    if(typeof text!=='string'||new TextEncoder().encode(text).length>MAX_BYTES)
      throw new Error('Source must be text smaller than 2 MB.');
    if(kind==='canvas'){
      let doc;
      try{doc=JSON.parse(text);}catch(error){throw new Error('Canvas JSON: '+error.message);}
      global.LocalWikiCanvasEditor.validate(doc);
    }else if(kind==='drawio'){
      global.LocalWikiDrawio.parseFile(text);
    }else throw new Error('Unsupported source editor kind.');
    return true;
  }
  function mount(source,{kind,fingerprint,onSave,onPreview,onClose,closeButton,confirmExit}={}){
    validate(source,kind);
    const root=document.createElement('section');
    root.className='bases-source-editor asset-source-editor';
    const title=kind==='canvas'?'Canvas JSON':'draw.io XML';
    const hint=document.createElement('p');
    hint.className='bases-edit-note';
    hint.textContent='Edit the original '+title+' source. Changes are validated before saving. '+
      'Unknown supported fields are preserved, and external file changes are never overwritten.';
    const toolbar=document.createElement('div');
    toolbar.className='bases-edit-toolbar';
    const textarea=document.createElement('textarea');
    textarea.className='bases-edit-text';
    textarea.setAttribute('spellcheck','false');
    textarea.setAttribute('aria-label','Edit base '+title);
    textarea.value=source;
    const message=document.createElement('p');
    message.className='bases-edit-message';
    message.setAttribute('role','status');
    const footer=document.createElement('div');
    footer.className='bases-edit-footer';
    footer.append(message);
    root.append(hint,toolbar,textarea,footer);
    let saved=source,disposed=false,saving=false,actualFingerprint=fingerprint;
    const dirty=()=>textarea.value!==saved;
    function button(label,fn){
      const el=document.createElement('button');
      el.type='button';el.className='canvas-control';
      el.textContent=label;el.addEventListener('click',fn);toolbar.append(el);
      return el;
    }
    function update(){
      root.dataset.dirty=dirty()?'true':'false';
      save.disabled=saving||!dirty();
      discard.disabled=saving||!dirty();textarea.readOnly=saving;
      if(!message.textContent||message.textContent.startsWith(title+' · '))
        message.textContent=title+' · '+(dirty()?'unsaved changes':'no unsaved changes');
    }
    async function persist(){
      if(saving)return false;
      if(!dirty())return true;
      saving=true;update();message.textContent='Validating and saving '+title+'…';
      try{
        validate(textarea.value,kind);
        const result=await onSave(textarea.value,actualFingerprint);
        actualFingerprint=result.fingerprint;
        saved=textarea.value;
        message.textContent=title+' saved safely.';
        return true;
      }catch(error){
        message.textContent=(error.code==='EXTERNAL_CHANGE'?
          'External file change detected. Nothing overwritten: ':'Save failed: ')+error.message;
        return false;
      }finally{saving=false;update();}
    }
    const save=button('💾 Save changes',()=>void persist());
    save.classList.add('asset-footer-save');
    save.setAttribute('aria-label','Save changes');
    save.remove();
    function discardDraft(){
      textarea.value=saved;message.textContent='Unsaved changes discarded.';update();
    }
    function askBeforeLeaving(action,trigger){
      if(saving)return false;
      if(!dirty()){action();return true;}
      confirmExit({trigger,save:persist,discard:discardDraft,action});
      return false;
    }
    const discard=button('Discard',()=>{
      if(dirty()&&!saving)confirmExit({discard:discardDraft,discardOnly:true});
    });
    discard.classList.add('asset-footer-discard');discard.remove();
    const preview=button('↪ Back to preview',()=>{
      askBeforeLeaving(()=>onPreview?.(),preview);
    });
    preview.classList.add('asset-back-to-preview');
    preview.remove();
    textarea.addEventListener('input',()=>{
      message.textContent='';update();
    });
    update();
    return {
      root,validate,previewButton:preview,discardButton:discard,saveButton:save,
      get isDirty(){return dirty();},
      requestClose(){
        if(saving)return false;
        if(!dirty())return true;
        askBeforeLeaving(()=>onClose?.(),closeButton);
        return false;
      },
      dispose(){disposed=true;preview.remove();discard.remove();save.remove();},
      get disposed(){return disposed;}
    };
  }
  global.LocalWikiAssetSourceEditor={validate,mount};
})(window);
