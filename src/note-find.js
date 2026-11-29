/* Local, per-note search for Markdown source and rendered prose.
 * Preview highlights use ranges, never rewrite the rendered DOM or exports. */
(function(global){
  'use strict';
  function parseQuery(text,regex=false,matchCase=false,dotAll=false){
    if(!regex)return new RegExp(text.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&'),matchCase?'g':'gi');
    const flags=new Set(['g','m']);
    if(!matchCase)flags.add('i');
    if(dotAll)flags.add('s');
    const delimited=/^\/(.*)\/([ims]+)$/.exec(text);
    if(delimited){text=delimited[1];for(const flag of delimited[2])flags.add(flag);}
    // Support Notepad++ global modifiers at the start of the expression.
    let prefix;
    while((prefix=/^\(\?([ims]*)(?:-([ims]+))?\)/.exec(text))&&(prefix[1]||prefix[2])){
      for(const flag of prefix[1])flags.add(flag);
      for(const flag of prefix[2]||'')flags.delete(flag);
      text=text.slice(prefix[0].length);
    }
    let pattern='',inClass=false;
    for(let i=0;i<text.length;i++){
      const ch=text[i];
      if(ch==='\\'&&i+1<text.length){
        const next=text[++i];
        // CodeMirror stores line endings as LF even in CRLF files.
        if(!inClass&&next==='r'&&text.slice(i+1,i+3)==='\\n'){pattern+='\\n';i+=2;continue;}
        const horizontal='\\t\\x20\\xA0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000';
        const vertical='\\n\\r\\x0B\\f\\x85\\u2028\\u2029';
        if(next==='h'||next==='v'){
          const chars=next==='h'?horizontal:vertical;
          pattern+=inClass?chars:'['+chars+']';continue;
        }
        if(!inClass&&next==='R'){pattern+='(?:\\r\\n|['+vertical+'])';continue;}
        if(!inClass&&next==='H'){pattern+='[^'+horizontal+']';continue;}
        if(!inClass&&next==='V'){pattern+='[^'+vertical+']';continue;}
        if(!inClass&&next==='A'){pattern+='(?<![\\s\\S])';continue;}
        if(!inClass&&next==='z'){pattern+='(?![\\s\\S])';continue;}
        if(!inClass&&/[KGCXZQEpP]/.test(next))throw new Error('Unsupported Boost escape: \\' + next);
        pattern+='\\'+next;continue;
      }
      if(ch==='[')inClass=true;
      if(ch===']')inClass=false;
      pattern+=ch;
    }
    return new RegExp(pattern,[...flags].join(''));
  }
  function sourceMatches(source,query){
    // matchAll advances after empty matches (including at end of file).
    // Avoid a redundant empty match immediately after a nonempty one,
    // e.g. the end-of-line match after .* already consumed the line.
    const out=[];
    let consumedEnd=-1;
    for(const match of source.matchAll(query)){
      if(!match[0].length&&match.index===consumedEnd)continue;
      out.push(match);
      consumedEnd=match[0].length?match.index+match[0].length:-1;
    }
    return out;
  }
  function replacementFor(match,source,value,regex){
    if(!regex)return value;
    // Notepad++ backreferences/escapes alongside existing $ substitutions.
    return value.replace(/\\(\\|[nrtfav]|[0-9]{1,2})|\$(\$|&|`|'|<[^>]*>|\d{1,2})/g,(token,escape,key)=>{
      if(escape!==undefined){
        const controls={'\\':'\\',n:'\n',r:'\r',t:'\t',f:'\f',a:'\x07',v:'\v'};
        if(Object.prototype.hasOwnProperty.call(controls,escape))return controls[escape];
        const n=Number(escape);
        return n<match.length?(match[n]??''):token;
      }
      if(key==='$')return '$';
      if(key==='&'||key==='0')return match[0];
      if(key==='`')return source.slice(0,match.index);
      if(key==="'")return source.slice(match.index+match[0].length);
      if(key[0]==='<')return match.groups?(match.groups[key.slice(1,-1)]??''):token;
      let n=Number(key);
      if(n>0&&n<match.length)return match[n]??'';
      if(key.length===2){
        n=Number(key[0]);
        if(n>0&&n<match.length)return (match[n]??'')+key[1];
      }
      return token;
    });
  }
  function previewGroups(root){
    const groups=[];
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{
      acceptNode(node){
        const el=node.parentElement;
        if(!el||!node.length||el.closest('button,input,select,textarea,script,style,svg,math,[hidden],[aria-hidden="true"],.wiki-structured-embed,.wiki-task-checkbox'))return NodeFilter.FILTER_REJECT;
        if(!el.getClientRects().length||getComputedStyle(el).visibility==='hidden')return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let group=null,node;
    while((node=walker.nextNode())){
      const block=node.parentElement.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,summary,blockquote,div')||root;
      if(!group||group.block!==block){group={block,text:'',nodes:[]};groups.push(group);}
      group.nodes.push({node,start:group.text.length,end:group.text.length+node.length});
      group.text+=node.data;
    }
    return groups;
  }
  function previewMatches(root,query){
    const out=[];
    for(const group of previewGroups(root)){
      for(const match of sourceMatches(group.text,query)){
        const start=match.index,end=start+match[0].length;
        const first=group.nodes.find(n=>n.start<=start&&n.end>start)||(start===group.text.length?group.nodes.at(-1):null);
        const last=start===end?first:group.nodes.find(n=>n.start<end&&n.end>=end);
        if(first&&last){
          const range=document.createRange();
          range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);
          out.push(range);
        }
      }
    }
    return out;
  }
  function make({cm,preview,beforeNavigate,afterNavigate,canReplace,showSource,viewportFraction=0.75}){
    const panes={editor:cm.getWrapperElement().closest('.edit-pane'),preview:preview.closest('.preview-pane')};
    let active=null,lastPane='editor',matches=[],current=-1,marks=[],timer=null,observer=null;
    const queries={editor:'',preview:''},regexModes={editor:false,preview:false};
    const caseModes={editor:false,preview:false},dotModes={editor:false,preview:false};
    let sourceSnapshot='',queryError='',replaceExpanded=false;
    const bar=document.createElement('div');
    bar.className='note-find-bar';bar.hidden=true;bar.setAttribute('role','search');
    bar.innerHTML='<div class="note-find-layout"><div class="note-find-row"><div class="note-find-controls"><div class="note-find-options"><label class="note-find-regex-label"><input class="note-find-regex" type="checkbox" aria-label="Regex"> Regex</label><label class="note-find-option"><input class="note-find-case" type="checkbox" aria-label="Match case"> Match case</label><label class="note-find-option"><input class="note-find-dot" type="checkbox" aria-label=". matches newline"> . matches newline</label></div><input class="note-find-query" type="search" placeholder="Find in note" aria-label="Find in note" spellcheck="false"><div class="note-find-search-actions"><span class="note-find-count" role="status" aria-live="polite">0 / 0</span><button type="button" class="note-find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button><button type="button" class="note-find-next" title="Next match (Enter)" aria-label="Next match">↓</button><label class="note-find-goto-label">Go to line <input class="note-find-number" type="number" min="1" step="1" placeholder="#" aria-label="Go to line number" title="Enter a Markdown source line number"></label><button type="button" class="note-find-go">Go</button><button type="button" class="note-find-replace-toggle" aria-expanded="false">Replace</button></div></div><button type="button" class="note-find-close" title="Close search (Esc)" aria-label="Close search">×</button></div><div class="note-find-replace-row" hidden><label class="note-find-replacement-label" for="note-find-replacement">Replace with</label><input id="note-find-replacement" class="note-find-replacement" type="text" placeholder="Replace with" aria-label="Replacement text" spellcheck="false"><div class="note-find-replace-actions"><button type="button" class="note-find-replace-one" title="Replace current match">Replace</button><button type="button" class="note-find-replace-all">Replace all</button></div></div></div><span class="note-find-error" role="status" hidden></span>';
    const get=cls=>bar.querySelector('.note-find-'+cls);
    const field=get('query'),count=get('count'),number=get('number'),prev=get('prev'),next=get('next'),go=get('go');
    const regex=get('regex'),matchCase=get('case'),dotAll=get('dot'),toggle=get('replace-toggle'),replaceRow=get('replace-row'),replacement=get('replacement'),replaceOne=get('replace-one'),replaceAll=get('replace-all'),error=get('error');
    const hasHighlights=Boolean(global.CSS?.highlights&&global.Highlight);
    function clearMarks(){
      if(marks.length)cm.operation(()=>{for(const mark of marks)mark.clear();});
      marks=[];
      if(hasHighlights){CSS.highlights.delete('wiki-find-all');CSS.highlights.delete('wiki-find-current');}
    }
    function updateStatus(){
      count.textContent=(current+1)+' / '+matches.length;
      count.title=matches.length+' matches';
      number.max=String(cm.lineCount());
      // The line-number input is independent of the match count. Never
      // overwrite a number being typed when search results are refreshed.
      prev.disabled=next.disabled=!matches.length;
      go.disabled=number.disabled=false;
      error.hidden=!queryError;error.textContent=queryError;
      field.setAttribute('aria-invalid',String(Boolean(queryError)));
      dotAll.disabled=!regex.checked;
      const editable=canReplace?canReplace():!cm.getOption('readOnly');
      toggle.disabled=!editable;
      replaceOne.disabled=replaceAll.disabled=active!=='editor'||!editable||!matches.length||Boolean(queryError);
    }
    function paint(){
      if(active==='preview'&&hasHighlights){
        CSS.highlights.set('wiki-find-all',new Highlight(...matches.filter(range=>!range.collapsed)));
        if(current>=0)CSS.highlights.set('wiki-find-current',new Highlight(matches[current]));
      }
    }
    function select(index,scroll=true){
      if(!matches.length)return;
      current=(index+matches.length)%matches.length;
      updateStatus();
      if(active==='editor'){
        const m=matches[current];
        if(scroll){
          beforeNavigate?.();cm.setSelection(m.from,m.to);cm.scrollIntoView(m,0);
          const rect=cm.charCoords(m.from,'local'),info=cm.getScrollInfo();
          cm.scrollTo(null,Math.max(0,(rect.top+rect.bottom)/2-info.clientHeight*viewportFraction));
          afterNavigate?.('editor',m.from);
        }
      }else{
        paint();
        if(scroll){
          beforeNavigate?.();
          const range=matches[current],rect=range.getBoundingClientRect(),bounds=preview.getBoundingClientRect();
          preview.scrollTop+=rect.top-bounds.top-preview.clientHeight*viewportFraction+rect.height/2;
          afterNavigate?.('preview',range.getBoundingClientRect());
          if(!hasHighlights){const selection=global.getSelection();selection.removeAllRanges();selection.addRange(range);}
        }
      }
    }
    function refresh(scroll=false,keep=false){
      clearTimeout(timer);timer=null;
      if(!active)return;
      const previous=current;
      clearMarks();matches=[];current=-1;
      const value=field.value;queries[active]=value;
      regexModes[active]=regex.checked;caseModes[active]=matchCase.checked;dotModes[active]=dotAll.checked;queryError='';
      if(value){
        let query;
        try{query=parseQuery(value,regex.checked,matchCase.checked,dotAll.checked);}catch(e){queryError='Invalid regular expression: '+e.message;updateStatus();return;}
        if(active==='editor'){
          sourceSnapshot=cm.getValue('\n');
          matches=sourceMatches(sourceSnapshot,query).map(match=>({match,
            from:cm.posFromIndex(match.index),to:cm.posFromIndex(match.index+match[0].length)}));
          cm.operation(()=>{for(const m of matches)if(m.match[0].length)marks.push(cm.markText(m.from,m.to,{className:'wiki-find-hit'}));});
        }else matches=previewMatches(preview,query);
      }
      if(matches.length){
        let index=keep?Math.max(0,Math.min(previous,matches.length-1)):0;
        if(!keep&&active==='editor'){
          const caret=cm.getCursor('from');
          const found=matches.findIndex(m=>CodeMirror.cmpPos(m.from,caret)>=0);
          if(found>=0)index=found;
        }
        select(index,scroll);
      }else updateStatus();
    }
    function queueRefresh(){
      clearTimeout(timer);
      timer=setTimeout(()=>refresh(false,true),80);
    }
    function close(focus=true,forget=false){
      const old=active;
      if(!old){if(forget){queries.editor=queries.preview='';regexModes.editor=regexModes.preview=false;caseModes.editor=caseModes.preview=dotModes.editor=dotModes.preview=false;replacement.value='';}return;}
      clearTimeout(timer);timer=null;observer?.disconnect();observer=null;
      clearMarks();matches=[];current=-1;
      if(forget){queries.editor=queries.preview='';regexModes.editor=regexModes.preview=false;caseModes.editor=caseModes.preview=dotModes.editor=dotModes.preview=false;replacement.value='';}
      setReplaceExpanded(false);queryError='';
      active=null;bar.hidden=true;panes[old].classList.remove('note-find-open');bar.remove();
      if(old==='editor'){
        cm.refresh();
        if(focus)cm.focus();
      }else{
        if(!hasHighlights){const selection=global.getSelection();if(selection?.anchorNode&&preview.contains(selection.anchorNode))selection.removeAllRanges();}
        if(focus)preview.focus({preventScroll:true});
      }
    }
    function open(kind){
      if(active===kind){field.focus();field.select();return;}
      if(active)close(false);
      active=lastPane=kind;
      const selected=kind==='editor'?cm.getSelection():String(global.getSelection()||'');
      field.value=selected&&!selected.includes('\n')&&selected.length<=300?selected:queries[kind];
      regex.checked=regexModes[kind];matchCase.checked=caseModes[kind];dotAll.checked=dotModes[kind];
      number.value=String(cm.getCursor().line-cm.firstLine()+1);
      number.setAttribute('aria-invalid','false');
      number.setCustomValidity('');
      number.title='Enter a Markdown source line number';
      toggle.title=kind==='preview'?'Open Find and Replace in the Markdown editor':'Show replacement controls';
      bar.hidden=false;panes[kind].prepend(bar);panes[kind].classList.add('note-find-open');
      if(kind==='editor')cm.refresh();
      else{
        observer=new MutationObserver(queueRefresh);
        observer.observe(preview,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','open']});
      }
      refresh(false);field.focus();field.select();
    }
    function step(delta){if(matches.length)select(current+delta);}
    function jump(){
      const n=number.valueAsNumber,max=cm.lineCount();
      if(!Number.isInteger(n)||n<1||n>max)return;
      number.setCustomValidity('');
      number.setAttribute('aria-invalid','false');
      // Preview has no reliable one-to-one rendered line numbering.
      // Keep the search term and reveal the real source editor instead.
      if(active==='preview'){
        const term=field.value,mode=regex.checked,caseMode=matchCase.checked,dotMode=dotAll.checked;
        close(false);showSource?.();open('editor');
        field.value=term;regex.checked=mode;matchCase.checked=caseMode;dotAll.checked=dotMode;refresh(false);
      }
      beforeNavigate?.();
      const pos={line:cm.firstLine()+n-1,ch:0};
      cm.setCursor(pos);cm.focus();cm.scrollIntoView(pos,0);
      const rect=cm.charCoords(pos,'local'),info=cm.getScrollInfo();
      cm.scrollTo(null,Math.max(0,(rect.top+rect.bottom)/2-info.clientHeight*viewportFraction));
      number.value=String(n);
      // Select the next search hit logically, without moving the caret
      // away from the requested line or changing the entered line number.
      refresh(false);
      afterNavigate?.('editor',pos);
    }
    function setReplaceExpanded(expanded){
      replaceExpanded=expanded;replaceRow.hidden=!expanded;
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.classList.toggle('active',expanded);
      if(active==='editor')cm.refresh();
    }
    function openReplace(){
      if(!(canReplace?canReplace():!cm.getOption('readOnly')))return;
      if(active==='preview'){
        const term=field.value,mode=regex.checked,caseMode=matchCase.checked,dotMode=dotAll.checked;
        close(false);showSource?.();open('editor');
        field.value=term;regex.checked=mode;matchCase.checked=caseMode;dotAll.checked=dotMode;refresh(true);
      }
      setReplaceExpanded(!replaceExpanded);
      if(replaceExpanded)replacement.focus();
    }
    function applyReplacement(all){
      if(active!=='editor'||!replaceExpanded||!(canReplace?canReplace():!cm.getOption('readOnly')))return;
      // Do not write using stale offsets if the source changed before the
      // debounced search refresh. Recompute and require a fresh click.
      if(cm.getValue('\n')!==sourceSnapshot){refresh(false,true);return;}
      if(queryError||!matches.length)return;
      const chosen=all?matches.slice():[matches[current]];
      if(all&&!global.confirm('Replace all '+chosen.length+' matches in this note?'))return;
      beforeNavigate?.();
      const value=replacement.value,mode=regex.checked,source=sourceSnapshot,index=current;
      cm.operation(()=>{
        for(let i=chosen.length-1;i>=0;i--){
          const item=chosen[i];
          cm.replaceRange(replacementFor(item.match,source,value,mode),item.from,item.to,'note-replace');
        }
      });
      // Recount from the changed source; keep navigation at the next match.
      current=index;refresh(false,true);
      if(!all&&matches.length){
        const item=chosen[0];
        const advance=cm.indexFromPos(item.from)+replacementFor(item.match,source,value,mode).length;
        const nextIndex=matches.findIndex(m=>m.match.index>=advance&&!(m.match.index===advance&&!item.match[0].length&&!m.match[0].length));
        select(nextIndex>=0?nextIndex:0);
      }
    }
    field.addEventListener('input',()=>refresh(true));
    regex.addEventListener('change',()=>refresh(true));
    matchCase.addEventListener('change',()=>refresh(true));
    dotAll.addEventListener('change',()=>refresh(true));
    toggle.addEventListener('click',openReplace);
    replaceOne.addEventListener('click',()=>applyReplacement(false));
    replaceAll.addEventListener('click',()=>applyReplacement(true));
    replacement.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();applyReplacement(false);}});
    cm.on('optionChange',(_cm,option)=>{if(option==='readOnly'&&active)updateStatus();});
    field.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();step(e.shiftKey?-1:1);}});
    number.addEventListener('input',()=>{number.setCustomValidity('');number.setAttribute('aria-invalid','false');});
    number.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();jump();}});
    prev.addEventListener('click',()=>step(-1));next.addEventListener('click',()=>step(1));
    go.addEventListener('click',jump);get('close').addEventListener('click',()=>close());
    cm.on('change',()=>{if(active==='editor')queueRefresh();});
    for(const kind of ['editor','preview']){
      panes[kind].addEventListener('pointerdown',()=>{lastPane=kind;},{capture:true});
      panes[kind].addEventListener('focusin',()=>{lastPane=kind;});
    }
    preview.tabIndex=0;
    return {open,close,get active(){return active;},get lastPane(){return lastPane;},refreshPreview:()=>{if(active==='preview')queueRefresh();},step};
  }
  global.LocalWikiNoteFind={make};
})(window);
