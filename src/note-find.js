/* Local, per-note search for Markdown source and rendered prose.
 * Preview highlights use ranges, never rewrite the rendered DOM or exports. */
(function(global){
  'use strict';
  function parseQuery(text){
    const re=/^\/(.+)\/([i]?)$/.exec(text);
    if(re){try{return new RegExp(re[1],re[2]+'g');}catch(_){}}
    return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi');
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
      query.lastIndex=0;
      let match;
      while((match=query.exec(group.text))){
        if(!match[0].length){query.lastIndex++;continue;}
        const start=match.index,end=start+match[0].length;
        const first=group.nodes.find(n=>n.start<=start&&n.end>start);
        const last=group.nodes.find(n=>n.start<end&&n.end>=end);
        if(first&&last){
          const range=document.createRange();
          range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);
          out.push(range);
        }
      }
    }
    return out;
  }
  function make({cm,preview,beforeNavigate,afterNavigate}){
    const panes={editor:cm.getWrapperElement().closest('.edit-pane'),preview:preview.closest('.preview-pane')};
    let active=null,lastPane='editor',matches=[],current=-1,marks=[],timer=null,observer=null;
    const queries={editor:'',preview:''};
    const bar=document.createElement('div');
    bar.className='note-find-bar';bar.hidden=true;bar.setAttribute('role','search');
    bar.innerHTML='<input class="note-find-query" type="search" placeholder="Find in note" aria-label="Find in note" spellcheck="false"><span class="note-find-count" role="status" aria-live="polite">0 / 0</span><button type="button" class="note-find-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button><button type="button" class="note-find-next" title="Next match (Enter)" aria-label="Next match">↓</button><label class="note-find-goto-label">Go to <input class="note-find-number" type="number" min="1" step="1" placeholder="#" aria-label="Go to match number"></label><button type="button" class="note-find-go">Go</button><button type="button" class="note-find-close" title="Close search (Esc)" aria-label="Close search">×</button>';
    const get=cls=>bar.querySelector('.note-find-'+cls);
    const field=get('query'),count=get('count'),number=get('number'),prev=get('prev'),next=get('next'),go=get('go');
    const hasHighlights=Boolean(global.CSS?.highlights&&global.Highlight);
    function clearMarks(){
      if(marks.length)cm.operation(()=>{for(const mark of marks)mark.clear();});
      marks=[];
      if(hasHighlights){CSS.highlights.delete('wiki-find-all');CSS.highlights.delete('wiki-find-current');}
    }
    function updateStatus(){
      count.textContent=(current+1)+' / '+matches.length;
      count.title=matches.length+' matches';
      number.max=String(matches.length||1);
      number.value=current>=0?String(current+1):'';
      prev.disabled=next.disabled=go.disabled=number.disabled=!matches.length;
    }
    function paint(){
      if(active==='preview'&&hasHighlights){
        CSS.highlights.set('wiki-find-all',new Highlight(...matches));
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
          cm.scrollTo(null,Math.max(0,(rect.top+rect.bottom-info.clientHeight)/2));
          afterNavigate?.('editor',m.from);
        }
      }else{
        paint();
        if(scroll){
          beforeNavigate?.();
          const range=matches[current],rect=range.getBoundingClientRect(),bounds=preview.getBoundingClientRect();
          preview.scrollTop+=rect.top-bounds.top-preview.clientHeight/2+rect.height/2;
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
      if(value){
        const query=parseQuery(value);
        if(active==='editor'){
          // SearchCursor handles source coordinates and multiline matches.
          if(!query.test('')){
            query.lastIndex=0;
            const cursor=cm.getSearchCursor(query,{line:cm.firstLine(),ch:0},{multiline:true});
            while(cursor.findNext())matches.push({from:cursor.from(),to:cursor.to()});
          }
          cm.operation(()=>{for(const m of matches)marks.push(cm.markText(m.from,m.to,{className:'wiki-find-hit'}));});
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
      if(!old){if(forget)queries.editor=queries.preview='';return;}
      clearTimeout(timer);timer=null;observer?.disconnect();observer=null;
      clearMarks();matches=[];current=-1;
      if(forget)queries.editor=queries.preview='';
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
      const n=Number(number.value);
      if(Number.isInteger(n)&&n>=1&&n<=matches.length)select(n-1);
      else{number.value=current>=0?String(current+1):'';}
    }
    field.addEventListener('input',()=>refresh(true));
    field.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();step(e.shiftKey?-1:1);}});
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
