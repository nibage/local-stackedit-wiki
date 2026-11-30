(function () {
  'use strict';
  const bridge = window.LocalWikiFS.createBridge();
  const operations = window.LocalWikiOperationGuard.create();
  const $ = id => document.getElementById(id);
  const ui = {
    notice: $('notice'), open: $('open-folder'), readonlyToggle: $('read-only-toggle'), picker: $('directory-input'),
    refresh: $('refresh'), save: $('save'), tree: $('tree'), editor: $('editor'),
    preview: $('preview'), filename: $('filename'), dirty: $('dirty'), search: $('search'),
    mode: $('mode'), rootName: $('root-name'), count: $('count'), grid: $('editor-grid')
  };
  const editor = window.LocalWikiEditor.make(ui.editor);
  let pluginHost=null,pluginUI=null,pluginRevision=0,pluginFrame=0,lastPluginPreviewNote=null,hadPluginPreview=false;
  editor.cm.on('change',()=>{pluginRevision++;});
  const noteFind=window.LocalWikiNoteFind.make({cm:editor.cm,preview:ui.preview,beforeNavigate:beginCenteredNavigation,afterNavigate:syncCenteredMatch,viewportFraction:0.25,
    canReplace:()=>Boolean(activePath)&&bridge.getMode()==='readwrite'&&!operations.isBusy()&&!editor.cm.getOption('readOnly'),
    showSource:()=>{if(selectedMode==='preview')setView('edit');}});
  const wikiIndex = window.LocalWikiIndex.createIndex(bridge);
  let indexPromise = null;
  let activePath = null, originalText = '', fingerprint = null, lineEnding = '\n', hasBOM = false;
  let expanded = new Set(['']), renderTimer = null, renderSequence = 0;
  let inlineDraft = null, imageDialogURL = null, attachmentDialogURL = null, pendingMovePath = null;
  let activeCanvasEditor = null;
  let activeBaseEditor = null;
  let activeAssetSourceEditor = null;
  let selectedFolder = '', treeClickTimer = null, lastTreeSelection = null;
  let moveEnabled = false, deleteEnabled = false, draggedPath = null, draggedKind = null;
  let noticeTimer = null, autosaveBlocked = null;
  const NAVIGATION_HISTORY_LIMIT=10;
  const navigationHistory=[], forwardHistory=[];
  let armedResult=null, resultNavigationBusy=false, returningHistory=false;
  let backlinkRequest = 0, backlinksForPath = null;
  const AUTOSAVE_INTERVAL_MS = 5000;
  let blobURLs = [], selectedMode = 'split';
  let workspaceReady=false, restoringWorkspace=false, workspaceSnapshot='', workspacePositions=null;
  let pendingWikiRestore=null;
  const PREVIEW_DEBOUNCE_MS = 3000;
  // A quiet-period redraw prevents empty lines from flashing image/media embeds.
  // Keep existing Blob URLs alive while editing the same open document.
  const previewImageCache = new Map();
  let syncSourceHandles=new Map();
  let lastPreviewClick=null,activeScrollEmbed=null;
  let previewPosition = null, previewPositionObserver = null;
  let previewPositionScheduled = false;
  let previewPositionResizeObserver=null, previewPositionExpiry=null;
  let themeScrollRestore=null;
  function stopPreviewPositionTracking() {
    previewPositionObserver?.disconnect();
    previewPositionObserver = null;
    previewPositionResizeObserver?.disconnect();
    previewPositionResizeObserver=null;
    clearTimeout(previewPositionExpiry);previewPositionExpiry=null;
    previewPosition = null;
    previewPositionScheduled = false;
  }
  // Manual Render is a reading action, not an instruction to follow the
  // editor caret. Identify the visible top-level block independently of
  // its asynchronous contents (local media, Bases rows, Canvas cards).
  function readingBlockKey(el){
    const attachment=el.dataset.localAttachment||el.querySelector(':scope > [data-local-attachment]')?.dataset.localAttachment;
    if(attachment)return 'attachment:'+attachment;
    const image=el.matches('img[data-local-source]')?el:el.querySelector('img[data-local-source]');
    if(image&&el.matches('img,p.wiki-image-frame'))return 'image:'+image.dataset.localSource;
    const text=el.textContent.trim().replace(/\s+/g,' ').slice(0,160);
    return text?el.tagName+':'+text:null;
  }
  function captureReadingAnchor(){
    const bounds=ui.preview.getBoundingClientRect();
    const blocks=Array.from(ui.preview.children);
    const index=blocks.findIndex(el=>el.getBoundingClientRect().bottom>bounds.top+1);
    if(index<0)return null;
    const el=blocks[index],key=readingBlockKey(el);
    if(!key)return null;
    const occurrence=blocks.slice(0,index).filter(node=>readingBlockKey(node)===key).length;
    const source=el.dataset.sourceLine===undefined?null:syncSourceHandles.get(Number(el.dataset.sourceLine));
    return {key,occurrence,source,offset:el.getBoundingClientRect().top-bounds.top};
  }
  function findReadingAnchor(anchor){
    if(!anchor)return null;
    if(anchor.source){
      const line=editor.cm.getLineNumber(anchor.source);
      if(line!=null){
        const exact=Array.from(ui.preview.children).find(el=>el.dataset.sourceLine!==undefined&&Number(el.dataset.sourceLine)===line&&readingBlockKey(el)===anchor.key);
        if(exact)return exact;
      }
    }
    let occurrence=0;
    for(const el of ui.preview.children){
      if(readingBlockKey(el)===anchor.key&&occurrence++===anchor.occurrence)return el;
    }
    if(anchor.source){
      const line=editor.cm.getLineNumber(anchor.source);
      if(line!=null)return Array.from(ui.preview.children).find(el=>el.dataset.sourceLine!==undefined&&Number(el.dataset.sourceLine)===line)||null;
    }
    return null;
  }
  function cancelManualPreviewRestore(){
    if(previewPosition?.manual)stopPreviewPositionTracking();
  }
  function sourceSearchFragments(lines, line) {
    const candidates = [];
    for (let i = line; i >= Math.max(0, line-5); i--) {
      let value = (lines[i] || '').trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
        .replace(/^>\s*/, '')
        .replace(/[*_\x60~]/g,'')
        .replace(/!?\[([^\]]+)\]\(([^)]+)\)/g,'$1')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,(_,name,alias)=>alias||name);
      if (value.length > 110) value=value.slice(0,110);
      if (value.length >= 4) candidates.push(value);
    }
    return candidates;
  }
  function previewSourceTarget(position) {
    const blocks = Array.from(ui.preview.querySelectorAll(
      'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,td,th'
    ));
    const fraction = position.line / Math.max(1,position.lastLine);
    let fallback = null;
    for (const query of position.fragments) {
      const matches = blocks.map((el,i)=>({el,i})).filter(item=>
        item.el.textContent.includes(query));
      if (matches.length === 1) return matches[0].el;
      if (matches.length && !fallback) {
        // Repeated headings/paragraphs must not always jump to the first
        // occurrence. Prefer the match nearest the caret's source fraction.
        fallback = matches.reduce((best,item) =>
          Math.abs(item.i / Math.max(1,blocks.length-1)-fraction) <
          Math.abs(best.i / Math.max(1,blocks.length-1)-fraction) ? item:best).el;
      }
    }
    return fallback;
  }
  function restorePreviewPosition() {
    const position = previewPosition;
    if (!position || position.sequence !== renderSequence || position.userMoved) return;
    // Do not mistake layout-induced native scroll anchoring for a user scroll.
    // Explicit wheel/pointer/touch/keyboard events below mark user movement.
    const maxTop = Math.max(0, ui.preview.scrollHeight - ui.preview.clientHeight);
    let nextTop = position.top;
    if(position.manual){
      const target=position.top<=1?null:position.anchorElement?.isConnected?position.anchorElement:findReadingAnchor(position.anchor);
      if(target){
        position.anchorElement=target;
        nextTop=ui.preview.scrollTop+target.getBoundingClientRect().top-
          ui.preview.getBoundingClientRect().top-position.anchor.offset;
      }
    } else if (position.followBottom) {
      nextTop = maxTop;
    } else {
      const target = previewSourceTarget(position);
      const height = ui.preview.clientHeight;
      if (target) {
        const offset = target.getBoundingClientRect().top -
          ui.preview.getBoundingClientRect().top + ui.preview.scrollTop;
        // Keep the edited paragraph in view, avoiding recenter on image growth.
        if (offset < ui.preview.scrollTop + height*.15 ||
            offset > ui.preview.scrollTop + height*.76)
          nextTop = offset - height*.32;
        else nextTop = ui.preview.scrollTop;
      } else {
        // New empty lines and specialized embeds may have no visible text.
        const proportional = maxTop * Math.min(1, position.line /
          Math.max(1, position.lastLine));
        if (Math.abs(proportional - ui.preview.scrollTop) > height*.75)
          nextTop = proportional;
        else nextTop = ui.preview.scrollTop;
      }
    }
    ui.preview.scrollTop = Math.max(0, Math.min(maxTop, nextTop));
    position.lastApplied = ui.preview.scrollTop;
    if(position.manual)scrollSyncEcho.preview=ui.preview.scrollTop;
  }
  function queuePreviewPositionRestore() {
    if (previewPositionScheduled) return;
    const position=previewPosition;
    if(!position)return;
    previewPositionScheduled = true;
    requestAnimationFrame(() => {
      if(previewPosition!==position)return;
      previewPositionScheduled = false;
      restorePreviewPosition();
    });
  }
  for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    ui.preview.addEventListener(event, () => {
      if(previewPosition?.manual)stopPreviewPositionTracking();
      else if (previewPosition) previewPosition.userMoved = true;
    }, {passive:true});
  }
  // User input in the editor also wins over a pending manual restoration.
  for(const event of ['wheel','touchstart','pointerdown','keydown'])
    editor.cm.getWrapperElement().addEventListener(event,()=>{
      cancelManualPreviewRestore();
      scrollSyncEcho.editor=null;
    },{passive:true,capture:true});
  const SIDEBAR_MIN = 190, SIDEBAR_DEFAULT = 255;
  const SIDEBAR_MAX_SHARE = 0.70, MAIN_MIN_WIDTH = 390;
  const types = window.LocalWikiAttachmentTypes;
  const SAFE_IMAGE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i;
  // Browser file:// origins may share storage across *different* index.html paths.
  // Never read legacy unscoped keys from another copy of the app.
  function safeStored(key, fallback) {
    try { return localStorage.getItem(window.LocalWikiScope.storageKey(key)) || fallback; } catch (_) { return fallback; }
  }
  function safeStore(key, value) {
    try { localStorage.setItem(window.LocalWikiScope.storageKey(key), value); } catch (_) { /* file:// storage may be unavailable */ }
  }
  const themeSelect = $('theme-select');
  const mediaDark = window.matchMedia('(prefers-color-scheme: dark)');
  const initialTheme = safeStored('local-wiki-theme', 'system');
  themeSelect.value = ['light', 'dark', 'system', 'stackedit'].includes(initialTheme) ? initialTheme : 'system';
  function updateGlobalViewerSize(){
    document.documentElement.style.setProperty('--wiki-global-preview-size',getComputedStyle(ui.preview).fontSize);
    document.documentElement.style.setProperty('--wiki-global-preview-family',getComputedStyle(ui.preview).fontFamily);
  }
  function captureThemeScroll(){
    const cm=editor.cm,info=cm.getScrollInfo();
    const line=cm.lineAtHeight(info.top,'local');
    const lineTop=cm.heightAtLine(line,'local');
    const nextTop=line<cm.lastLine()?cm.heightAtLine(line+1,'local'):info.height;
    const rect=ui.preview.getBoundingClientRect();
    const block=Array.from(ui.preview.children).find(el=>el.getBoundingClientRect().bottom>rect.top+1);
    const box=block?.getBoundingClientRect();
    const offset=box?box.top-rect.top:0;
    return {path:activePath,sequence:renderSequence,mode:selectedMode,
      line,left:info.left,editorTop:info.top,
      lineFraction:Math.max(0,Math.min(1,(info.top-lineTop)/Math.max(1,nextTop-lineTop))),
      block,offset,blockFraction:box&&offset<0?Math.min(1,-offset/Math.max(1,box.height)):null,
      previewTop:ui.preview.scrollTop};
  }
  function restoreThemeScroll(position){
    if(themeScrollRestore!==position||activePath!==position.path||
       renderSequence!==position.sequence||selectedMode!==position.mode)return false;
    const cm=editor.cm;
    if(selectedMode!=='preview'){
      editor.refresh();
      const info=cm.getScrollInfo(),line=Math.min(cm.lastLine(),position.line);
      const top=cm.heightAtLine(line,'local');
      const end=line<cm.lastLine()?cm.heightAtLine(line+1,'local'):info.height;
      cm.scrollTo(position.left,position.editorTop<=1?0:top+position.lineFraction*Math.max(0,end-top));
      scrollSyncEcho.editor=cm.getScrollInfo().top;
    }
    if(selectedMode!=='edit'){
      const box=position.block?.isConnected?position.block.getBoundingClientRect():null;
      const offset=box&&position.blockFraction!==null?-position.blockFraction*box.height:position.offset;
      const top=box?ui.preview.scrollTop+box.top-ui.preview.getBoundingClientRect().top-offset:position.previewTop;
      ui.preview.scrollTop=position.previewTop<=1?0:Math.max(0,top);
      scrollSyncEcho.preview=ui.preview.scrollTop;
    }
    return true;
  }
  function applyTheme() {
    const next=themeSelect.value==='system'?(mediaDark.matches?'dark':'light'):themeSelect.value;
    const old=document.documentElement.dataset.theme;
    const changedMetrics=old!==next&&(old==='stackedit'||next==='stackedit');
    const pending=themeScrollRestore;
    const position=activePath&&changedMetrics?
      (pending&&pending.path===activePath&&pending.sequence===renderSequence&&pending.mode===selectedMode?
        pending:captureThemeScroll()):null;
    themeScrollRestore=position;
    if(position)stopPreviewPositionTracking();
    document.documentElement.dataset.theme=next;
    pluginHost?.emit('theme:changed',{theme:next});
    editor.setFormattingHighlight(next==='stackedit');
    updateGlobalViewerSize();
    if(position){
      // Refresh CodeMirror's line heights before restoring the first visible
      // source line. Preserve each pane independently, even with sync on.
      restoreThemeScroll(position);
      requestAnimationFrame(()=>{
        if(!restoreThemeScroll(position))return;
        requestAnimationFrame(()=>{
          if(!restoreThemeScroll(position))return;
          themeScrollRestore=null;
        });
      });
    }
  }
  for(const pane of [editor.cm.getWrapperElement(),ui.preview])
    for(const event of ['wheel','touchstart','pointerdown','keydown'])
      pane.addEventListener(event,()=>{themeScrollRestore=null;},{passive:true,capture:true});
  themeSelect.addEventListener('change', () => { safeStore('local-wiki-theme', themeSelect.value); applyTheme(); });
  if (mediaDark.addEventListener) mediaDark.addEventListener('change', applyTheme);
  applyTheme();
  // Reader settings are scoped to this offline wiki instance and do not
  // rewrite the Markdown file or change the currently selected layout.
  const centerToggle=$('center-content-toggle');
  const linesToggle=$('line-numbers-toggle');
  const wrapToggle=$('line-wrap-toggle');
  const sizeSelect=$('workspace-text-size');
  const fontSelect=$('workspace-font');
  const readerFonts={default:'',lato:'Lato,"Helvetica Neue",Helvetica,sans-serif',
    system:'system-ui,-apple-system,"Segoe UI",Arial,sans-serif',
    serif:'Georgia,"Times New Roman",serif',mono:'"Roboto Mono",monospace'};
  const initialFont=safeStored('local-wiki-font','default');
  fontSelect.value=Object.hasOwn(readerFonts,initialFont)?initialFont:'default';
  const autojumpToggle=$('autojump-toggle');
  // Opt in to automatic click positioning; explicit navigation is separate.
  autojumpToggle.checked=safeStored('local-wiki-autojump','off')==='on';
  autojumpToggle.addEventListener('change',()=>{
    safeStore('local-wiki-autojump',autojumpToggle.checked?'on':'off');
    cancelClickCenter();
  });
  const autoRerenderToggle=$('auto-rerender-toggle');
  autoRerenderToggle.checked=safeStored('local-wiki-auto-rerender','on')!=='off';
  function updateRerenderUI() {
    $('rerender-status').textContent=autoRerenderToggle.checked
      ?'Auto re-render 3s':'Auto re-render: Off';
    $('render-now').disabled=!activePath;
    $('render-now').title='Render Markdown preview now from the editor without re-reading disk';
  }
  autoRerenderToggle.addEventListener('change',()=>{
    safeStore('local-wiki-auto-rerender',autoRerenderToggle.checked?'on':'off');
    clearTimeout(renderTimer);renderTimer=null;
    updateRerenderUI();
    if(autoRerenderToggle.checked&&activePath)scheduleRender();
    else if(activePath)$('render-status').textContent='Preview paused · press Render';
  });
  $('render-now').addEventListener('click',()=>{
    if(activePath)renderPreview(false,true);
  });
  // Persist the user's choices, never the temporary values required by a
  // layout. Center is shared by Editor/Preview and wrapping by Editor/Split.
  const displayPreferences={
    center:safeStored('local-wiki-centered','on')!=='off',
    lines:safeStored('local-wiki-line-numbers','on')!=='off',
    wrap:safeStored('local-wiki-line-wrapping','on')!=='off'
  };
  const initialSize=safeStored('local-wiki-text-size','default');
  sizeSelect.value=['default','12','14','16','18','20','22','24','26'].includes(initialSize)
    ?initialSize:'default';
  function updateDisplayControlAvailability() {
    // Center is a full-pane reading preference, not a split-pane control.
    // Line numbers apply to source editing and have no role in Preview-only.
    centerToggle.disabled=selectedMode==='split';
    linesToggle.disabled=selectedMode==='preview';
    wrapToggle.disabled=selectedMode==='preview';
    centerToggle.checked=centerToggle.disabled?false:displayPreferences.center;
    linesToggle.checked=displayPreferences.lines;
    wrapToggle.checked=wrapToggle.disabled?true:displayPreferences.wrap;
    wrapToggle.parentElement.title=wrapToggle.disabled
      ?'Line wrapping is on in Preview. Your source wrapping preference will be restored in Editor or Side by side.'
      :'Wrap long source lines without inserting Markdown line breaks';
    centerToggle.parentElement.title=centerToggle.disabled
      ?'Center is off in Side by side. Your centering preference will be restored in Editor or Preview.':'Center or left-align the document';
    linesToggle.parentElement.title=linesToggle.disabled
      ?'Line numbers are available in Editor and Side by side modes.':'Show or hide source line numbers';
  }
  // The centered reading column belongs to the viewport, not to the
  // gutter or the width of the longest unwrapped source line.
  let editorGeometryFrame=0;
  function alignLineNumberGutter(){
    const cm=editor.cm,root=cm.getWrapperElement();
    const gutter=root.querySelector('.CodeMirror-gutters');
    gutter?.style.removeProperty('transform');
    // getScrollInfo excludes CodeMirror's internal 50px scroll gap and
    // the real vertical scrollbar. It includes the native gutter.
    const viewport=cm.getScrollInfo().clientWidth;
    if(viewport<=0)return;
    const centered=centerToggle.checked&&selectedMode==='edit';
    let left=12,right=12;
    if(centered){
      const stackedit=document.documentElement.dataset.theme==='stackedit';
      const target=stackedit?990:920; // match the Preview reading widths
      // Reserve a small symmetric margin even on a narrow pane. Base
      // it on the number of digits and text size, not on whether the
      // gutter is currently visible, so switching numbers is stable.
      const digits=String(Math.max(1,cm.lineCount())).length;
      const fontSize=parseFloat(getComputedStyle(root).fontSize)||16;
      const reserve=Math.max(stackedit?20:24,Math.ceil(digits*fontSize*.7)+19);
      const margin=Math.floor(Math.min(Math.max(reserve,(viewport-target)/2),
        Math.max(0,(viewport-80)/2)));
      left=Math.max(0,margin-(gutter?.offsetWidth||0));
      right=margin;
    }
    const l=left+'px',r=right+'px';
    if(root.style.getPropertyValue('--wiki-editor-inset')===l&&
       root.style.getPropertyValue('--wiki-editor-right-inset')===r)return;
    root.style.setProperty('--wiki-editor-inset',l);
    root.style.setProperty('--wiki-editor-right-inset',r);
    // Padding changes alter wrapped heights and coordinate caches.
    // Refresh once after the new geometry, never on every scroll.
    if(!editorGeometryFrame)editorGeometryFrame=requestAnimationFrame(()=>{
      editorGeometryFrame=0;editor.refresh();
    });
  }
  editor.cm.on('refresh',alignLineNumberGutter);
  editor.cm.on('update',alignLineNumberGutter);
  window.addEventListener('resize',alignLineNumberGutter);
  if(window.ResizeObserver){
    new ResizeObserver(alignLineNumberGutter).observe(editor.cm.getWrapperElement());
  }
  themeSelect.addEventListener('change',()=>requestAnimationFrame(()=>{if(!themeScrollRestore)editor.refresh();}));
  function applyDisplaySettings() {
    updateDisplayControlAvailability();
    document.documentElement.dataset.centered=String(centerToggle.checked);
    document.documentElement.dataset.lineNumbers=String(linesToggle.checked);
    document.documentElement.dataset.lineWrapping=String(wrapToggle.checked);
    document.documentElement.dataset.wikiTextSize=sizeSelect.value;
    document.documentElement.dataset.wikiFont=fontSelect.value;
    document.documentElement.style.setProperty('--wiki-user-font-family',readerFonts[fontSelect.value]);
    if(sizeSelect.value==='default')
      document.documentElement.style.removeProperty('--wiki-user-text-size');
    else document.documentElement.style.setProperty('--wiki-user-text-size',sizeSelect.value+'px');
    updateGlobalViewerSize();
    if(editor.cm.getOption('lineNumbers')!==linesToggle.checked)
      editor.cm.setOption('lineNumbers',linesToggle.checked);
    if(editor.cm.getOption('lineWrapping')!==wrapToggle.checked)
      editor.cm.setOption('lineWrapping',wrapToggle.checked);
    requestAnimationFrame(()=>{
      editor.refresh();
      alignLineNumberGutter();
    });
  }
  centerToggle.addEventListener('change',()=>{
    if(!centerToggle.disabled){
      displayPreferences.center=centerToggle.checked;
      safeStore('local-wiki-centered',displayPreferences.center?'on':'off');
    }
    applyDisplaySettings();
  });
  linesToggle.addEventListener('change',()=>{
    if(!linesToggle.disabled){
      displayPreferences.lines=linesToggle.checked;
      safeStore('local-wiki-line-numbers',displayPreferences.lines?'on':'off');
    }
    applyDisplaySettings();
  });
  wrapToggle.addEventListener('change',()=>{
    if(!wrapToggle.disabled){
      displayPreferences.wrap=wrapToggle.checked;
      safeStore('local-wiki-line-wrapping',displayPreferences.wrap?'on':'off');
    }
    applyDisplaySettings();
  });
  sizeSelect.addEventListener('change',()=>{
    safeStore('local-wiki-text-size',sizeSelect.value);
    applyDisplaySettings();
  });
  fontSelect.addEventListener('change',()=>{
    safeStore('local-wiki-font',fontSelect.value);
    applyDisplaySettings();
  });
  applyDisplaySettings();
  window.addEventListener('resize',updateGlobalViewerSize);
  const resizer = $('sidebar-resizer');
  let preferredSidebarWidth = SIDEBAR_DEFAULT;
  let sidebarCollapsed=safeStored('local-wiki-sidebar-collapsed','off')==='on';
  const sidebarToggle=$('sidebar-collapse');
  function updateSidebarCollapse(){
    document.documentElement.dataset.sidebarCollapsed=String(sidebarCollapsed);
    sidebarToggle.querySelector('path').setAttribute('d',sidebarCollapsed?'M9 5l7 7-7 7':'M15 5l-7 7 7 7');
    sidebarToggle.setAttribute('aria-expanded',String(!sidebarCollapsed));
    sidebarToggle.setAttribute('aria-label',sidebarCollapsed?'Expand sidebar':'Collapse sidebar');
    sidebarToggle.title=sidebarToggle.getAttribute('aria-label');
    resizer.tabIndex=sidebarCollapsed?-1:0;
    requestAnimationFrame(()=>{editor.refresh();alignLineNumberGutter();});
  }
  sidebarToggle.addEventListener('click',()=>{
    sidebarCollapsed=!sidebarCollapsed;
    safeStore('local-wiki-sidebar-collapsed',sidebarCollapsed?'on':'off');
    updateSidebarCollapse();
  });
  updateSidebarCollapse();
  function maxSidebarWidth() {
    // Limit by screen share AND remaining editor/preview space.
    // On very small screens the minimum sidebar takes precedence.
    const workspace = document.querySelector('.workspace');
    const width = workspace?.clientWidth || window.innerWidth;
    return Math.max(SIDEBAR_MIN,
      Math.floor(Math.min(width * SIDEBAR_MAX_SHARE, width - MAIN_MIN_WIDTH - 6)));
  }
  function setSidebarWidth(width, persist = true) {
    if (!Number.isFinite(width)) return;
    preferredSidebarWidth = Math.max(SIDEBAR_MIN, Math.round(width));
    const max = maxSidebarWidth(), value = Math.min(preferredSidebarWidth, max);
    document.documentElement.style.setProperty('--sidebar-width', value + 'px');
    resizer.setAttribute('aria-valuemin', String(SIDEBAR_MIN));
    resizer.setAttribute('aria-valuemax', String(max));
    resizer.setAttribute('aria-valuenow', String(value));
    if (persist) safeStore('local-wiki-sidebar-width', String(preferredSidebarWidth));
  }
  const storedWidth = Number(safeStored('local-wiki-sidebar-width', String(SIDEBAR_DEFAULT)));
  setSidebarWidth(Number.isFinite(storedWidth) ? storedWidth : SIDEBAR_DEFAULT, false);
  window.addEventListener('resize', () => setSidebarWidth(preferredSidebarWidth, false));
  resizer.addEventListener('pointerdown', event => {
    if (sidebarCollapsed||event.button !== 0) return;
    event.preventDefault();
    resizer.setPointerCapture(event.pointerId);
    resizer.classList.add('dragging');
  });
  resizer.addEventListener('pointermove', event => {
    if (resizer.hasPointerCapture(event.pointerId)) setSidebarWidth(event.clientX - document.querySelector('.workspace').getBoundingClientRect().left);
  });
  const endDrag = event => {
    if (resizer.hasPointerCapture(event.pointerId)) resizer.releasePointerCapture(event.pointerId);
    resizer.classList.remove('dragging');
  };
  resizer.addEventListener('pointerup', endDrag);
  resizer.addEventListener('pointercancel', endDrag);
  resizer.addEventListener('dblclick', () => setSidebarWidth(SIDEBAR_DEFAULT));
  resizer.addEventListener('keydown', event => {
    if (sidebarCollapsed||!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const current = Number(resizer.getAttribute('aria-valuenow')) || SIDEBAR_DEFAULT;
    const next = event.key === 'Home' ? SIDEBAR_MIN : event.key === 'End' ? maxSidebarWidth() :
      current + (event.key === 'ArrowRight' ? 20 : -20);
    setSidebarWidth(next);
  });
  function updateMoveModeUI() {
    const toggle = $('rename-file');
    const allowed = bridge.getMode() === 'readwrite' && !operations.isBusy();
    if (bridge.getMode() !== 'readwrite') moveEnabled = false;
    toggle.disabled = !allowed;
    // Creation is independent of Move/Delete, but cannot overlap a disk
    // mutation. Restore all four controls whenever that mutation finishes.
    $('new-file').disabled = !allowed;
    $('new-folder').disabled = !allowed;
    toggle.classList.toggle('move-enabled', moveEnabled);
    toggle.setAttribute('aria-pressed', String(moveEnabled));
    toggle.setAttribute('aria-label', moveEnabled ? 'Disable drag and drop mode' : 'Enable drag and drop mode');
    toggle.title = moveEnabled
      ? 'Drag and drop a note, attachment or folder onto another folder. Folder moves require confirmation. Press M on a focused note for a manual path.'
      : 'Enable drag and drop file moves';
    ui.tree.classList.toggle('move-mode-enabled', moveEnabled);
  }
  function updateDeleteModeUI() {
    const button = $('delete-toggle');
    const allowed = bridge.getMode() === 'readwrite' && !operations.isBusy();
    if (bridge.getMode() !== 'readwrite') deleteEnabled = false;
    button.disabled = !allowed;
    button.classList.toggle('move-enabled', deleteEnabled);
    button.setAttribute('aria-pressed', String(deleteEnabled));
    button.title = deleteEnabled
      ? 'Hide trash icons (deleting still requires confirmation)'
      : 'Enable trash icons on hover or keyboard focus';
    if (!deleteEnabled || !allowed) hideTreeDelete();
  }
  $('delete-toggle').addEventListener('click', event => {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    deleteEnabled = !deleteEnabled;
    updateDeleteModeUI();
    // Pointer activation must not leave a focus outline looking like a
    // still-enabled green underline after the toggle was switched off.
    if (event.detail > 0) event.currentTarget.blur();
  });
  function clearDragHighlights() {
    ui.tree.querySelectorAll('.tree-drop-target,.tree-drag-source').forEach(
      row => row.classList.remove('tree-drop-target', 'tree-drag-source'));
  }
  function showMoveDialog(path, destination = path) {
    if (!path || !bridge.hasFile(path) || bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    pendingMovePath = path;
    $('move-description').textContent = 'Source note: ' + path;
    $('move-destination').value = destination;
    $('move-dialog').showModal();
    requestAnimationFrame(() => $('move-destination').focus());
  }
  function notice(message, variant = '') {
    clearTimeout(noticeTimer);
    const messageText=document.createElement('span');
    messageText.className='notice-text';messageText.textContent=message;
    ui.notice.replaceChildren(messageText);
    ui.notice.title = message; // Full message remains available when header space is limited.
    ui.notice.className = `notice ${variant}`.trim();
    ui.notice.hidden = false;
    // Status and failures live next to the logo, never over file controls.
    if (!message.startsWith('Scanning folders')) {
      noticeTimer = setTimeout(() => { ui.notice.hidden = true; }, variant === 'error' ? 10000 : 4500);
    }
  }
  function beginOperation(name) {
    if (!operations.acquire(name)) {
      notice(`An operation is in progress: ${operations.currentOperation()}. Please complete it first.`, 'error');
      return false;
    }
    // Prevent editing a document that may be replaced by a move, open or refresh.
    // Saving is the exception: edits made while a write is in progress remain dirty.
    if (name !== 'save') editor.setReadOnly(true);
    redrawDirty(); updateMoveModeUI(); updateDeleteModeUI();
    return true;
  }
  function endOperation(name) {
    operations.release(name);
    editor.setReadOnly(bridge.getMode() !== 'readwrite');
    redrawDirty(); updateMoveModeUI(); updateDeleteModeUI();
  }
  function isDirty() { return activePath !== null ? editor.getValue() !== originalText : editor.getValue().length > 0; }
  function confirmDiscard() {
    return !isDirty() || window.confirm('The current note has unsaved changes. Discard them?');
  }
  function updateTaskAvailability(){
    const canEdit=Boolean(activePath)&&bridge.getMode()==='readwrite'&&!operations.isBusy()&&!editor.cm.getOption('readOnly');
    for(const input of ui.preview.querySelectorAll('.wiki-task-checkbox > input')){
      input.disabled=!canEdit||input.dataset.taskMapped!=='true';
      input.parentElement.setAttribute('aria-disabled',String(input.disabled));
    }
  }
  editor.cm.on('optionChange',(_cm,option)=>{if(option==='readOnly')updateTaskAvailability();});
  function mountPreviewTasks(){
    const cm=editor.cm;
    for(const box of ui.preview.querySelectorAll('.wiki-task-checkbox')){
      const checked=box.getAttribute('aria-checked')==='true';
      const mapped=box.dataset.taskLine!==undefined&&box.dataset.taskCh!==undefined;
      const line=mapped?Number(box.dataset.taskLine):-1,ch=Number(box.dataset.taskCh);
      const handle=mapped?cm.getLineHandle(line):null;
      let snapshot=handle?cm.getLine(line):null;
      const input=document.createElement('input');
      input.type='checkbox';input.checked=checked;input.defaultChecked=checked;
      input.dataset.taskMapped=String(Boolean(handle));
      input.setAttribute('aria-label','Markdown task: '+(box.parentElement?.textContent.trim().slice(1).trim()||'item'));
      box.removeAttribute('role');box.removeAttribute('aria-checked');
      box.replaceChildren(input);
      input.addEventListener('change',()=>{
        const n=handle?cm.getLineNumber(handle):null;
        const current=n==null?null:cm.getLine(n);
        if(input.disabled||!activePath||bridge.getMode()!=='readwrite'||operations.isBusy()||
          cm.getOption('readOnly')||current===null||current!==snapshot||
          !/^\[[ xX]\]$/.test(current.slice(ch-1,ch+2))){
          input.checked=input.defaultChecked;
          if(!input.disabled&&activePath&&bridge.getMode()==='readwrite'&&!operations.isBusy()&&!cm.getOption('readOnly')){
            notice('The task changed in the editor. Refreshing preview before editing it.');renderPreview(false,true);
          }
          return;
        }
        // Only replace the one state character; undo, autosave, newline
        // style and existing selection are handled by CodeMirror.
        const state=input.checked?'x':' ';
        cm.replaceRange(state,{line:n,ch},{line:n,ch:ch+1},'preview-task');
        snapshot=cm.getLine(n);
        input.defaultChecked=input.checked;
      });
    }
    updateTaskAvailability();
  }
  function redrawDirty() {
    updateTaskAvailability();
    updateHistoryButtons();
    const dirty = isDirty();
    ui.dirty.textContent = dirty ? '● Unsaved' : '';
    ui.save.disabled = operations.isBusy() || bridge.getMode() !== 'readwrite' || !dirty;
    const toolsEnabled=bridge.getMode()==='readwrite' && !operations.isBusy() && selectedMode!=='preview';
    document.querySelectorAll('.format-toolbar .format-tools button').forEach(button=>{button.disabled=!toolsEnabled;});
    $('save-status').textContent = !activePath ? (dirty ? 'Creating a new note…' : (bridge.getMode()==='readwrite' ? 'No note · type to create' : 'No note open')) : dirty ? (bridge.getMode() === 'readwrite' ? 'Unsaved changes · autosave every 5s' : 'Unsaved changes') : 'No unsaved changes';
    updateSourceStats();
  }
  function wordCount(text) {
    const match=String(text||'').trim().match(/\S+/gu);
    return match?match.length:0;
  }
  function updateSourceStats() {
    const source=editor.getValue();
    const cursor=editor.cm.getCursor();
    const bytes=new Blob([source]).size; // UTF-8 byte count, not JS string length.
    const lines=(activePath||source)?editor.cm.lineCount():0;
    $('stats').textContent='Markdown '+bytes+' bytes · '+wordCount(source)+' words · '+
      lines+' lines · Ln '+(cursor.line+1)+', Col '+cursor.ch+
      ' · '+source.length+' characters';
  }
  function updateHtmlStats() {
    if (!activePath) {
      $('html-stats').textContent='HTML 0 characters · 0 words · 0 paragraphs';
      return;
    }
    const source=ui.preview.innerHTML||'';
    const visibleText=ui.preview.innerText||ui.preview.textContent||'';
    const paras=ui.preview.querySelectorAll('p').length;
    $('html-stats').textContent='HTML '+source.length+' characters · '+
      wordCount(visibleText)+' words · '+paras+' paragraphs';
  }
  let htmlStatsQueued=false;
  // Renderers, images and nested media may finish after the Markdown pass.
  const htmlStatsObserver=new MutationObserver(()=>{
    if (htmlStatsQueued) return;
    htmlStatsQueued=true;
    requestAnimationFrame(()=>{htmlStatsQueued=false;updateHtmlStats();});
  });
  htmlStatsObserver.observe(ui.preview,{subtree:true,childList:true,attributes:true,characterData:true});
  function disposeStructured(root) {
    root.querySelectorAll('.wiki-canvas-viewer,.wiki-bases-viewer,.wiki-drawio-viewer')
      .forEach(node => node.dispose?.());
  }
  function releaseImages(keepLocalImages = false) {
    pluginHost?.clearPreview(ui.preview);lastPluginPreviewNote=null;hadPluginPreview=false;
    // Existing local image URLs remain valid during an ordinary source redraw.
    disposeStructured(ui.preview);
    if (!keepLocalImages) {
      blobURLs.forEach(url => URL.revokeObjectURL(url));
      blobURLs = [];
      previewImageCache.clear();
    }
  }
  function clearEditor() {
    noteFind.close(false,true);
    lastPreviewClick=null;activateScrollEmbed(null);
    clearArmedResult();
    stopPreviewPositionTracking();
    renderSequence++; clearTimeout(renderTimer); // Cancel delayed render/image updates.
    activePath = null; originalText = ''; fingerprint = null; hasBOM = false;
    updatePreviewExportEnabled();
    editor.setValue(''); editor.setReadOnly(bridge.getMode() !== 'readwrite' || operations.isBusy());
    ui.filename.textContent = 'No note open';
    ui.filename.title='No note open';
    ui.filename.parentElement.title='No note open';
    updateSelectionHeading();
    updateMoveModeUI();
    ui.preview.replaceChildren();
    releaseImages(); redrawDirty(); updateHtmlStats(); updateScrollSyncButton();updateRerenderUI();
    $('toc').replaceChildren(); $('backlinks-results').replaceChildren();
    $('outlinks-results').replaceChildren();
    backlinksForPath = null;
  }
  function currentSideTab(){
    return document.querySelector('[data-side].active')?.dataset.side||'files';
  }
  function updateHistoryButtons(){
    // Drop missing targets instead of trapping either direction.
    for(const stack of [navigationHistory,forwardHistory]){
      for(let i=stack.length-1;i>=0;i--)
        if(!bridge.hasFile(stack[i].path))stack.splice(i,1);
    }
    const blocked=returningHistory||resultNavigationBusy||operations.isBusy();
    for(const [id,stack,label] of [['toolbar-back',navigationHistory,'Back'],['toolbar-forward',forwardHistory,'Forward']]){
      const button=$(id),target=stack.at(-1);
      button.disabled=blocked||!target;
      button.title=target?label+' to '+target.path:label+' (no history)';
    }
  }
  function captureNavigationPosition(){
    const cm=editor.cm,scroll=cm.getScrollInfo(),cursor=cm.getCursor();
    const reading=selectedMode==='edit'?null:captureReadingAnchor();
    // Do not retain CodeMirror line handles from closed documents.
    const anchor=reading?{key:reading.key,occurrence:reading.occurrence,offset:reading.offset}:null;
    return {path:activePath,side:currentSideTab(),cursor:{line:cursor.line,ch:cursor.ch},
      editorTop:scroll.top,editorLeft:scroll.left,previewTop:ui.preview.scrollTop,anchor};
  }
  function recordNavigation(position){
    if(!position||returningHistory||restoringWorkspace)return;
    navigationHistory.push(position);
    if(navigationHistory.length>NAVIGATION_HISTORY_LIMIT)navigationHistory.shift();
    forwardHistory.length=0;
    updateHistoryButtons();
  }
  async function navigateTo(path, options = {}) {
    const previous=activePath;
    const side=options.side||currentSideTab();
    const opened=await selectFile(path,options);
    if(opened&&previous!==path){
      const nextSide=options.history?side:['search','links'].includes(side)?side:'files';
      if(currentSideTab()!==nextSide)setSideTab(nextSide);
      if(nextSide==='files')requestAnimationFrame(()=>{
        const row=Array.from(ui.tree.querySelectorAll('.tree-row'))
          .find(el=>el.getAttribute('aria-label')===path);
        revealTreeRowVertically(row,true);
      });
      clearArmedResult();
    }
    return opened;
  }
  function restoreNavigationPosition(position){
    stopPreviewPositionTracking();
    const cm=editor.cm;
    cm.setCursor(Math.max(0,Math.min(cm.lastLine(),position.cursor.line)),Math.max(0,position.cursor.ch));
    if(selectedMode!=='preview'){
      editor.refresh();
      cm.scrollTo(position.editorLeft,position.editorTop);
      scrollSyncEcho.editor=cm.getScrollInfo().top;
    }
    if(selectedMode==='edit')return;
    // The preview may still be loading local media. Use the existing
    // cancellable reading-anchor restoration instead of a fixed delay.
    previewPosition={sequence:renderSequence,manual:true,top:position.previewTop,
      anchor:position.anchor,userMoved:false};
    previewPositionObserver=new MutationObserver(queuePreviewPositionRestore);
    previewPositionObserver.observe(ui.preview,{subtree:true,childList:true,attributes:true,attributeFilter:['src','style','width','height']});
    if(typeof ResizeObserver==='function'){
      previewPositionResizeObserver=new ResizeObserver(queuePreviewPositionRestore);
      const anchor=findReadingAnchor(position.anchor);
      for(const block of ui.preview.children){
        previewPositionResizeObserver.observe(block);
        if(block===anchor)break;
      }
    }
    const restore=previewPosition;
    previewPositionExpiry=setTimeout(()=>{if(previewPosition===restore)stopPreviewPositionTracking();},15000);
    restorePreviewPosition();
  }
  async function goHistory(direction){
    if(returningHistory||resultNavigationBusy||operations.isBusy())return;
    updateHistoryButtons();
    const from=direction==='back'?navigationHistory:forwardHistory;
    const to=direction==='back'?forwardHistory:navigationHistory;
    const target=from.at(-1);
    if(!target)return;
    const current=activePath?captureNavigationPosition():null;
    returningHistory=true;updateHistoryButtons();
    clearTimeout(treeClickTimer);
    try{
      if(await navigateTo(target.path,{history:true,side:target.side})){
        from.pop();
        if(current&&bridge.hasFile(current.path)){
          to.push(current);
          if(to.length>NAVIGATION_HISTORY_LIMIT)to.shift();
        }
        if(currentSideTab()!==target.side)setSideTab(target.side);
        restoreNavigationPosition(target);
      }
    }finally{
      returningHistory=false;updateHistoryButtons();
    }
  }
  $('toolbar-back').addEventListener('click',()=>void goHistory('back'));
  $('toolbar-forward').addEventListener('click',()=>void goHistory('forward'));
  function resolvePathFrom(source, path) {
    try { path = decodeURIComponent(path); } catch (_) { /* Preserve unescaped path. */ }
    return window.LocalWikiFS.relativePath(source, path);
  }
  function findDoc(href) {
    if (!href) return null;
    const parsed = window.LocalWikiNavigation.splitTarget(href);
    if (parsed.anchor !== null && !parsed.path) return activePath;
    const paths = bridge.getFilePaths();
    if (parsed.isWiki) {
      const wanted = parsed.path.trim().replace(/\\/g, '/');
      if (!wanted) return null;
      const withMd = /\.(md|markdown)$/i.test(wanted) ? wanted : `${wanted}.md`;
      const relative = resolvePathFrom(activePath, withMd);
      if (relative && bridge.hasFile(relative)) return relative;
      const exact = paths.find(path => path.toLocaleLowerCase('cs') === withMd.toLocaleLowerCase('cs'));
      if (exact) return exact;
      // Basename-only links are valid only when unique. Never silently choose
      // the first of two identically named notes in different directories.
      const candidates = paths.filter(path =>
        path.split('/').pop().toLocaleLowerCase('cs') === withMd.split('/').pop().toLocaleLowerCase('cs'));
      return candidates.length === 1 ? candidates[0] : null;
    }
    if (/^[a-z][a-z\d+.-]*:/i.test(parsed.path) || parsed.path.startsWith('//')) return null;
    const bare = parsed.path.split('?')[0];
    if (!bare) return null;
    const resolved = resolvePathFrom(activePath, bare);
    if (resolved && bridge.hasFile(resolved)) return resolved;
    if (resolved && !/\.(md|markdown)$/i.test(resolved) && bridge.hasFile(`${resolved}.md`)) return `${resolved}.md`;
    return null;
  }
  // Center deliberate navigation independently of continuous scroll sync.
  const NAVIGATION_VIEWPORT_FRACTION=0.25;
  let centeredNavigationFrame=0;
  function beginCenteredNavigation(){
    stopPreviewPositionTracking();themeScrollRestore=null;
    scrollSyncLock=true;scrollSyncEcho.editor=scrollSyncEcho.preview=null;
    const frame=++centeredNavigationFrame;
    requestAnimationFrame(()=>{
      if(frame!==centeredNavigationFrame)return;
      scrollSyncEcho.editor=editor.cm.getScrollInfo().top;
      scrollSyncEcho.preview=ui.preview.scrollTop;
      scrollSyncLock=false;
    });
  }
  function centerEditorLine(line,ch=0){
    const cm=editor.cm,pos={line:Math.max(cm.firstLine(),Math.min(cm.lastLine(),line)),ch:Math.max(0,ch)};
    cm.scrollIntoView(pos,0);
    const rect=cm.charCoords(pos,'local'),info=cm.getScrollInfo();
    cm.scrollTo(null,Math.max(0,(rect.top+rect.bottom)/2-info.clientHeight*NAVIGATION_VIEWPORT_FRACTION));
  }
  function centerPreviewRect(rect){
    if(!rect)return;
    const root=ui.preview,bounds=root.getBoundingClientRect();
    root.scrollTop+=rect.top-bounds.top-root.clientTop+rect.height/2-root.clientHeight*NAVIGATION_VIEWPORT_FRACTION;
  }
  function centerPreviewElement(el){if(el)centerPreviewRect(el.getBoundingClientRect());}
  function syncCenteredMatch(origin,position){
    if(!scrollSyncActive())return;
    const cm=editor.cm,info=cm.getScrollInfo(),points=scrollAnchors(info);
    if(points.length<2)return;
    if(origin==='editor'){
      const rect=cm.charCoords(position,'local');
      ui.preview.scrollTop=Math.max(0,mappedScroll(points,'editor',(rect.top+rect.bottom)/2)-ui.preview.clientHeight*NAVIGATION_VIEWPORT_FRACTION);
    }else{
      const bounds=ui.preview.getBoundingClientRect();
      const y=ui.preview.scrollTop+position.top-bounds.top-ui.preview.clientTop+position.height/2;
      cm.scrollTo(null,Math.max(0,mappedScroll(points,'preview',y)-info.clientHeight*NAVIGATION_VIEWPORT_FRACTION));
    }
  }
  function jumpToHeading(anchor) {
    if (anchor === null || anchor === '') return true;
    beginCenteredNavigation();
    const h = window.LocalWikiNavigation.findHeading(ui.preview, anchor);
    if (!h) {
      notice(`Heading not found in note: ${anchor}`, 'error');
      return false;
    }
    // Heading links should behave like in-links/out-links: never change
    // the user's chosen Editor / Side by side / Preview layout.
    if (selectedMode !== 'edit')
      centerPreviewElement(h);
    if (selectedMode !== 'preview') {
      const heads=Array.from(ui.preview.querySelectorAll('h1,h2,h3,h4,h5,h6'));
      const lines=editor.getValue().split('\n');
      const slug=window.LocalWikiNavigation.headingSlug(h.textContent);
      let occurrence=0;
      for(const heading of heads){if(heading===h)break;
        if(window.LocalWikiNavigation.headingSlug(heading.textContent)===slug)occurrence++;
      }
      let count=0,sourceLine=null;
      for(let i=0;i<lines.length;i++){
        const match=/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(lines[i]);
        if(match&&window.LocalWikiNavigation.headingSlug(match[1])===slug){
          if(count++===occurrence){sourceLine=i;break;}
        }
      }
      if(sourceLine!==null){
        editor.cm.setCursor(sourceLine,Math.max(0,lines[sourceLine].search(/\S/)));
        editor.focus();
        centerEditorLine(sourceLine,0);
      }
    }
    return true;
  }
  async function loadImages(imageNodes, sourcePath, sequence, context = null) {
    const current=context?.current||(()=>sequence===renderSequence);
    const imageCache=context?.imageCache||previewImageCache,urls=context?.urls||blobURLs;
    for (const img of imageNodes) {
      img.dataset.exportPending='true';
      const raw = img.dataset.localSource;
      let path = null;
      if (raw && raw.startsWith('obsidian-asset:')) {
        const payload = raw.slice('obsidian-asset:'.length);
        const [targetEncoded, query = ''] = payload.split('?');
        let target;
        try { target = decodeURIComponent(targetEncoded); } catch (_) { target = null; }
        if (target && SAFE_IMAGE.test(target) && !/^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(target)) {
          // Obsidian embeds may use a path relative to the note, the wiki root,
          // or just a basename. Basename resolution must be unambiguous.
          const relative = window.LocalWikiFS.relativePath(sourcePath, target);
          if (relative && bridge.hasAsset(relative)) path = relative;
          else if (bridge.hasAsset(target)) path = target;
          else {
            const lowered = target.toLocaleLowerCase('cs');
            const matches = bridge.getAssetPaths().filter(candidate =>
              candidate.toLocaleLowerCase('cs') === lowered ||
              (!target.includes('/') && candidate.split('/').pop().toLocaleLowerCase('cs') === lowered));
            if (matches.length === 1) path = matches[0];
          }
        }
        const width = /^width=(\d{2,4})$/.exec(query);
        if (width && Number(width[1]) >= 32 && Number(width[1]) <= 1600) img.style.width = `${Number(width[1])}px`;
      } else if (raw && !/^([a-z][a-z\d+.-]*:|\/\/|\/)/i.test(raw)) {
        path = resolvePathFrom(sourcePath, raw.split('#')[0].split('?')[0]);
      }
      if (!path || !SAFE_IMAGE.test(path) || !bridge.hasAsset(path)) {
        img.replaceWith(document.createTextNode(`[image missing or ambiguous: ${img.alt || raw || '?'}]`));
        continue;
      }
      try {
        let url = imageCache.get(path);
        if (!url) {
          const blob = await bridge.readAsset(path);
          if (!current()) return;
          url = URL.createObjectURL(blob);
          imageCache.set(path, url);
          urls.push(url);
        }
        if (!current()) return;
        if(!context)img.addEventListener('load', queuePreviewPositionRestore, {once:true});
        img.src = url;
        delete img.dataset.exportPending;
        img.title = path;
        // Standalone images have the same visible relative-path caption as
        // PDF/audio/video. Do not interrupt prose containing an inline icon.
        const frame=img.parentElement;
        if(frame?.matches('p.wiki-image-frame')&&!frame.querySelector(':scope > .attachment-label')){
          const label=img.ownerDocument.createElement('span');
          label.className='attachment-label';label.textContent=path;
          frame.prepend(label);
        }
      } catch (_) {
        if (current()) img.replaceWith(document.createTextNode(`[unable to load image: ${raw}]`));
      }
    }
  }
  async function loadAttachments(nodes, sourcePath, sequence, context = null) {
    const current=context?.current||(()=>sequence===renderSequence),urls=context?.urls||blobURLs;
    // Avoid accidentally spawning hundreds of viewers or repeated Bases scans.
    const MAX_INLINE_STRUCTURED = 6;
    let structuredCount = 0;
    for (const placeholder of nodes || []) {
      if (!current()) return;
      placeholder.dataset.exportPending='true';
      let path;
      try { path = resolveAttachment(placeholder.dataset.localAttachment || '', sourcePath, true); }
      catch (_) { path = null; }
      if (!path || !bridge.hasAsset(path)) {
        placeholder.textContent = '[attachment missing or ambiguous]';
        delete placeholder.dataset.exportPending; continue;
      }
      try {
        const kind = types.kind(path);
        if (['canvas','base','drawio'].includes(kind)) {
          if (++structuredCount > MAX_INLINE_STRUCTURED) {
            placeholder.textContent = 'Too many structured embeds (maximum six per note).';
            delete placeholder.dataset.exportPending;
            continue;
          }
          const header = document.createElement('div');
          header.className = 'structured-embed-header';
          const label = document.createElement('span');
          label.className = 'attachment-label'; label.textContent = path;
          const open = document.createElement('button'); open.type = 'button';
          open.className = 'structured-embed-open'; open.textContent = 'Open larger ↗';
          open.setAttribute('aria-label', 'Open '+path+' in a larger preview');
          open.addEventListener('click', () => void showAttachment(path));
          header.append(label,open);
          const body = document.createElement('div');
          body.className = 'structured-embed-body';
          body.textContent = 'Loading local '+kind+' preview…';
          placeholder.classList.add('wiki-structured-embed');
          placeholder.replaceChildren(header,body);
          const file = await bridge.readAsset(path);
          if (!current() || !placeholder.isConnected) return;
          const content = await attachmentTextPreview(file, path);
          if (!current() || !placeholder.isConnected) {
            disposeStructured(content); return;
          }
          body.replaceChildren(content);
          content.querySelector('.wiki-drawio-viewer')?.mountExternalBefore?.(open);
          delete placeholder.dataset.exportPending;
          continue;
        }
        const file = await bridge.readAsset(path);
        if (!current()) return;
        const label = document.createElement('span'); label.className = 'attachment-label'; label.textContent = path;
        const url = URL.createObjectURL(file); urls.push(url);
        const media = attachmentMedia(path, file, url);
        if (media) {
          if(kind==='pdf'&&!context){
            media.classList.add('wiki-inline-pdf-gated');
            placeholder.classList.add('wiki-inline-pdf-scroll');
            placeholder.title='Click to interact with PDF; click outside to resume document scrolling';
          }
          placeholder.replaceChildren(label, media);
        }
        else placeholder.textContent = '[unsupported attachment]';
        delete placeholder.dataset.exportPending;
      } catch (error) {
        delete placeholder.dataset.exportPending;
        if (current() && placeholder.isConnected) {
          placeholder.textContent = '[attachment failed to load: '+(error?.message||'unknown error')+']';
        }
      }
    }
  }
  function renderPreview(fromEditor = false, manual = false) {
    themeScrollRestore=null;
    clearTimeout(renderTimer); renderTimer = null;
    const previousPosition=previewPosition;
    const preserveReading=(manual||fromEditor)&&selectedMode!=='edit'&&ui.preview.clientHeight>0;
    const oldTop=preserveReading&&previousPosition?.manual?previousPosition.top:ui.preview.scrollTop;
    const readingAnchor=preserveReading?(previousPosition?.manual?previousPosition.anchor:captureReadingAnchor()):null;
    stopPreviewPositionTracking();
    renderSequence++;
    activateScrollEmbed(null);
    const sequence = renderSequence;
    releaseImages(true);
    if (!activePath) return;
    if(preserveReading){
      previewPosition={sequence,manual:true,top:oldTop,anchor:readingAnchor,userMoved:false};
    }
    try {
      let baseStatus = 'Offline Markdown';
      const report = stats => {
        if (sequence !== renderSequence) return;
        const parts = [stats.rendered ? `Diagrams/notation: ${stats.rendered}` : '',
          stats.pending ? `Rendering: ${stats.pending}` : '',
          stats.missing ? `Missing libraries: ${stats.missing}` : '',
          stats.failed ? `Render failures: ${stats.failed}` : ''];
        $('render-status').textContent = [baseStatus, ...parts].filter(Boolean).join(' · ');
      };
      const imageDimensions = new Map();
      ui.preview.querySelectorAll('img[data-local-source]').forEach(img => {
        const rect = img.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0)
          imageDimensions.set(img.dataset.localSource, {width:rect.width,height:rect.height});
      });
      const renderedText=editor.getValue();
      const result = window.LocalWikiRender.render(renderedText, ui.preview, { onDiagramUpdate: report });
      lastPluginPreviewNote={path:activePath,text:renderedText,revision:pluginRevision,dirty:isDirty()};
      syncSourceHandles=new Map();
      for(const block of ui.preview.querySelectorAll(':scope > [data-source-line]')){
        const line=Number(block.dataset.sourceLine);
        if(!syncSourceHandles.has(line)&&line>=0&&line<=editor.cm.lastLine())
          syncSourceHandles.set(line,editor.cm.getLineHandle(line));
      }
      mountPreviewTasks();
      // Reserve the same geometry immediately, before browser image decode,
      // so a new blank line cannot shift loaded images up or down.
      result.imageNodes.forEach(img => {
        const size = imageDimensions.get(img.dataset.localSource);
        if (!size) return;
        img.setAttribute('width', String(Math.round(size.width)));
        img.setAttribute('height', String(Math.round(size.height)));
        img.style.aspectRatio = size.width+' / '+size.height;
      });
      if (previewPosition) {
        // Mermaid, Canvas and local assets may change the DOM after
        // initial rendering. Coalesce these changes into one animation frame.
        previewPositionObserver = new MutationObserver(queuePreviewPositionRestore);
        previewPositionObserver.observe(ui.preview, {
          childList:true, subtree:true, attributes:true,
          attributeFilter:['src','style','height','width']
        });
        if(preserveReading){
          // Images, video metadata, fonts and other intrinsic size changes
          // can resize a block without a DOM mutation. Observe direct
          // blocks until the anchor, or all blocks for a pixel fallback.
          if(typeof ResizeObserver==='function'){
            previewPositionResizeObserver=new ResizeObserver(queuePreviewPositionRestore);
            const anchor=findReadingAnchor(readingAnchor);
            for(const block of ui.preview.children){
              previewPositionResizeObserver.observe(block);
              if(block===anchor)break;
            }
          }
          // Limit the restoration window. User scroll/navigation cancels
          // immediately; no delayed callback can pull the reader back.
          const position=previewPosition;
          previewPositionExpiry=setTimeout(()=>{
            if(previewPosition===position)stopPreviewPositionTracking();
          },15000);
        }
        restorePreviewPosition();
      }
      baseStatus = [result.expressions ? `Math: ${result.expressions}` : '',
        result.callouts ? `Callouts: ${result.callouts}` : ''].filter(Boolean).join(' · ') || 'Offline Markdown';
      report(result.diagrams);
      buildToc();
      if (!$('side-links').hidden) buildOutlinks();
      void Promise.all([loadImages(result.imageNodes, activePath, sequence),loadAttachments(result.attachmentNodes, activePath, sequence)])
        .then(()=>{if(sequence===renderSequence)requestPluginPreview();});
      noteFind.refreshPreview();
    } catch (err) {
      stopPreviewPositionTracking();
      const p = document.createElement('p'); p.textContent = `Preview failed: ${err.message}`;
      ui.preview.replaceChildren(p);
      syncSourceHandles.clear();
      $('render-status').textContent = 'Preview error';
    }
  }
  function scheduleRender() {
    clearTimeout(renderTimer);renderTimer=null;
    if(!activePath)return;
    if(!autoRerenderToggle.checked){
      $('render-status').textContent='Preview paused · press Render';
      return;
    }
    renderTimer=setTimeout(()=>{renderTimer=null;renderPreview(true);},PREVIEW_DEBOUNCE_MS);
  }
  async function selectFile(path, options = {}) {
    if(returningHistory&&!options.history)return false;
    if (path === activePath && !options.force) {
      lastTreeSelection=path;updateSelectionHeading();return true;
    }
    if(!restoringWorkspace)persistWorkspace();
    if (operations.isBusy()) { notice('A file operation is in progress; switching notes is temporarily disabled.', 'error'); return false; }
    if (isDirty()) {
      // Navigation writes through the existing fingerprint guard first. If
      // anything fails, keep the original document and all unsaved text open.
      if (!await saveCurrent(true, true)) {
        notice('Cannot switch notes: unsaved changes could not be saved. The editor was preserved.', 'error');
        return false;
      }
    }
    const ticket = operations.beginRead();
    const formerPath = activePath, formerText = editor.getValue();
    try {
      const result = await bridge.read(path);
      if (!operations.isCurrentRead(ticket)) return false;
      if (activePath !== formerPath || editor.getValue() !== formerText) {
        notice('The editor changed during loading. Switching was cancelled to protect unsaved changes.', 'error');
        return false;
      }
      const previousPosition=activePath&&activePath!==path&&!options.history?captureNavigationPosition():null;
      releaseImages(); // Revoke cached images when switching source notes.
      clearArmedResult();
      noteFind.close(false,true);
      lastPreviewClick=null;activateScrollEmbed(null);
      activePath = path; selectedFolder = parentPath(path); lastTreeSelection = path; fingerprint = result.fingerprint; hasBOM = Boolean(result.hasBOM);
      lineEnding = result.text.includes('\r\n') ? '\r\n' : '\n';
      const normalizedText = result.text.replace(/\r\n?/g, '\n');
      originalText = normalizedText; editor.setValue(normalizedText);
      editor.setReadOnly(bridge.getMode() !== 'readwrite');
      ui.filename.textContent = path;
      ui.filename.title=path;
      ui.filename.parentElement.title=path;
      updateMoveModeUI();
      $('backlinks-results').replaceChildren();
      $('outlinks-results').replaceChildren();
      backlinksForPath = null;
      // Expand every ancestor so a cross-file link exposes the note's full
      // route; scrolling runs after the actual tree DOM is regenerated.
      const parts=path.split('/');
      for(let i=1;i<parts.length;i++) expanded.add(parts.slice(0,i).join('/'));
      redrawDirty(); renderTree(); renderPreview(); updatePreviewExportEnabled(); updateScrollSyncButton();
      updateRerenderUI();
      pluginHost?.emit('note:opened',{path});
      if(!$('side-files').hidden)requestAnimationFrame(()=>{
        const row=Array.from(ui.tree.querySelectorAll('.tree-row'))
          .find(el=>el.getAttribute('aria-label')===path);
        revealTreeRowVertically(row,false);
      });
      if (!$('side-links').hidden) { buildOutlinks(); void doBacklinks(); }
      ui.preview.scrollTop = 0;
      recordNavigation(previousPosition);
      updateHistoryButtons();
      return true;
    } catch (err) {
      if (operations.isCurrentRead(ticket)) notice(`Cannot open note: ${err.message}`, 'error');
      return false;
    }
  }
  function filteredNode(node, needle) {
    if (!needle) return true;
    if (node.kind !== 'directory') return node.path.toLocaleLowerCase('cs').includes(needle);
    return node.children.some(child => filteredNode(child, needle));
  }
  function parentPath(path) { return path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''; }
  function basename(path) { return path.split('/').pop(); }
  function combinePath(parent, name) { return parent ? parent + '/' + name : name; }
  function resolveAttachment(target, sourcePath, wikiSyntax = false) {
    let decoded;
    try { decoded = decodeURIComponent(target); } catch (_) { return null; }
    if (!decoded || /^(?:[a-z][a-z\d+.-]*:|\/\/|\/)/i.test(decoded)) return null;
    const path = decoded.split(/[?#]/)[0].replace(/\\/g, '/');
    if (!types.isAttachment(path)) return null;
    const relative = window.LocalWikiFS.relativePath(sourcePath, path);
    if (relative && bridge.hasAsset(relative)) return relative;
    if (bridge.hasAsset(path)) return path;
    // Only Obsidian embeds/wiki links support basename lookup, and only
    // when it resolves to a single file in the selected wiki.
    if (wikiSyntax) {
      const lowered = path.toLowerCase();
      const matches = bridge.getAssetPaths().filter(candidate => candidate.toLowerCase() === lowered ||
        (!path.includes('/') && candidate.split('/').pop().toLowerCase() === lowered));
      if (matches.length === 1) return matches[0];
    }
    return null;
  }
  function relativeAssetPath(from, to) {
    const base = parentPath(from).split('/').filter(Boolean);
    const dest = to.split('/');
    while (base.length && dest.length && base[0] === dest[0]) { base.shift(); dest.shift(); }
    return [...base.map(() => '..'), ...dest].join('/');
  }
  function insertAttachment(path) {
    if (!activePath || bridge.getMode() !== 'readwrite' || operations.isBusy()) return false;
    const relative = relativeAssetPath(activePath, path);
    const encoded = relative.split('/').map(segment => encodeURIComponent(segment)).join('/');
    const name = basename(path);
    const markup = types.isImage(path)
      ? `![${name.replace(/\.(?:png|jpe?g|gif|webp|bmp|avif|svg)$/i, '')}](${encoded})`
      : types.isEmbeddable(path) ? `![[${relative}]]` : `[[${relative}]]`;
    editor.cm.replaceSelection(markup);
    editor.focus();
    return true;
  }
  // The viewer is built from DOM nodes with textContent, never from an
  // attachment's HTML/SVG source. Blob URLs are scoped and revoked on close.
  function attachmentMedia(path, file, url) {
    const kind = types.mediaKind(path, file.type);
    let element;
    if (kind === 'image') {
      element = document.createElement('img'); element.alt = basename(path);
      element.src = url;
    } else if (kind === 'audio' || kind === 'video') {
      element = document.createElement(kind);
      element.controls = true;
      element.preload = kind === 'video' ? 'metadata' : 'none';
      if (kind === 'video') element.playsInline = true;
      element.src = url;
      element.addEventListener('error', () => { element.title = 'Browser codec or format may be unsupported'; });
    } else if (kind === 'pdf') {
      element = document.createElement('object');
      element.type = 'application/pdf';
      element.textContent = 'PDF preview is unavailable in this browser.';
      // Chrome's built-in PDF viewer can remain blank if object.data is set
      // before the object is attached to the document. Assign it after the
      // caller inserts the object into the live preview/dialog DOM.
      element.dataset.exportPending = 'true';
      requestAnimationFrame(() => {
        if (!element.isConnected) return;
        element.data = url;
        delete element.dataset.exportPending;
      });
    }
    return element || null;
  }
  // A saved attachment must replace the corresponding live inline viewer;
  // do not redraw the Markdown note, reset unrelated filters or lose scroll.
  async function refreshStructuredEmbeds(path){
    const sequence=renderSequence;
    const matches=Array.from(ui.preview.querySelectorAll('.wiki-structured-embed')).filter(embed=>
      embed.querySelector('.structured-embed-header .attachment-label')?.textContent===path);
    if(!matches.length)return;
    try{
      const file=await bridge.readAsset(path);
      for(const embed of matches){
        if(sequence!==renderSequence||!embed.isConnected)return;
        const body=embed.querySelector('.structured-embed-body');
        if(!body)continue;
        const content=await attachmentTextPreview(file,path);
        if(sequence!==renderSequence||!embed.isConnected){disposeStructured(content);return;}
        disposeStructured(body);
        body.replaceChildren(content);
        content.querySelector('.wiki-drawio-viewer')?.mountExternalBefore?.(embed.querySelector('.structured-embed-open'));
      }
    }catch(error){notice('Attachment saved, but refreshing its inline preview failed: '+error.message,'error');}
  }
  async function writeStructuredAsset(path,content,expected){
    const result=await bridge.writeAsset(path,content,expected);
    await refreshStructuredEmbeds(path);
    return result;
  }
  function viewerFontIdentity(path){return JSON.stringify([bridge.getTree().name,path]);}
  async function attachmentTextPreview(file, path, {expanded=false}={}) {
    const fontIdentity=viewerFontIdentity(path);
    const output = document.createElement('div');
    if (file.size > 2 * 1024 * 1024) {
      output.textContent = 'This structured attachment is larger than 2 MB. Use Obsidian or another local viewer.';
      return output;
    }
    const text = await file.text();
    if (types.kind(path) === 'canvas') {
      try {
        const canvas = JSON.parse(text);
        const graph = window.LocalWikiCanvas.render(canvas, {
          fontIdentity,
          readImage: async target => {
            // JSON Canvas file paths are wiki-root-relative.
            // Never load external files or allow image thumbnails above 8 MB.
            if (!bridge.hasAsset(target) || !types.isImage(target)) return null;
            const image = await bridge.readAsset(target);
            return image.size <= 8 * 1024 * 1024 ? image : null;
          },
          readNote: async target => {
            // Only an already opened wiki note; no traversal, network or writes.
            if (!bridge.hasFile(target) || !(/\.md$|\.markdown$/i.test(target))) return null;
            const source = await bridge.read(target);
            return source.text.length <= 160000 ? source.text : source.text.slice(0,160000);
          }
        });
        output.append(graph);
      } catch (error) {
        output.textContent = 'Invalid JSON Canvas: ' + error.message + ' The file was not modified.';
      }
    } else if (types.kind(path) === 'drawio') {
      try {
        output.append(window.LocalWikiDrawio.render(text,{fontIdentity}));
      } catch (error) {
        output.textContent = 'Cannot preview draw.io: ' + error.message + ' The file was not modified.';
      }
    } else {
      try {
        const allPaths = bridge.getFilePaths();
        const paths = allPaths.slice(0, 500), rows = new Array(paths.length);
        let next = 0, failed = 0;
        await Promise.all(Array.from({ length: Math.min(6, paths.length) }, async () => {
          while (next < paths.length) {
            const i = next++;
            try {
              const note = await bridge.read(paths[i]);
              const properties = window.LocalWikiBases.readFrontmatter(note.text);
              rows[i] = window.LocalWikiBases.fileData(paths[i], properties, note.text.slice(0, 100000));
            } catch (_) { failed++; }
          }
        }));
        const table = window.LocalWikiBases.render(text, rows.filter(Boolean), {
          totalFiles: allPaths.length, failedFiles: failed, expanded, fontIdentity,
          onOpen: notePath => {
            const dialog = $('attachment-dialog');
            if (dialog.open) dialog.close();
            void navigateTo(notePath);
          }
        });
        if(expanded)output.classList.add('bases-dialog-content');
        output.append(table);
      } catch (error) {
        output.textContent = 'Cannot show Bases table: ' + error.message + ' The file was not modified.';
      }
    }
    return output;
  }
  // A separate modal keeps the editor frame stable. Escape cancels;
  // failed validation or writes leave the unsaved draft in the editor.
  function confirmAttachmentExit({trigger,save,discard,action,discardOnly=false}) {
    if(document.getElementById('attachment-exit-confirm'))return;
    const popup=document.createElement('dialog');
    popup.id='attachment-exit-confirm';popup.className='wiki-dialog attachment-exit-confirm';
    popup.setAttribute('aria-labelledby','attachment-exit-title');
    const title=document.createElement('h2');
    title.id='attachment-exit-title';
    title.textContent=discardOnly?'Discard unsaved changes?':'Do you want to save changes?';
    const hint=document.createElement('p');hint.className='dialog-hint';
    hint.textContent=discardOnly?'Yes discards your edits. No keeps editing.':'Yes saves before leaving. No discards your unsaved edits. Press Escape to keep editing.';
    const buttons=document.createElement('div');buttons.className='dialog-actions';
    const no=document.createElement('button'),yes=document.createElement('button');
    no.type=yes.type='button';no.textContent='No';yes.textContent='Yes';yes.className='primary';
    buttons.append(no,yes);popup.append(title,hint,buttons);document.body.append(popup);
    trigger?.classList.add('asset-exit-pending');
    let busy=false;
    function cleanup(){
      trigger?.classList.remove('asset-exit-pending');
      popup.close();popup.remove();
      if(trigger?.isConnected)trigger.focus();
    }
    popup.addEventListener('cancel',event=>{event.preventDefault();if(!busy)cleanup();});
    no.onclick=()=>{if(busy)return;cleanup();if(!discardOnly){discard();action?.();}};
    yes.onclick=async()=>{
      if(busy)return;
      if(discardOnly){cleanup();discard();return;}
      busy=true;yes.disabled=no.disabled=true;
      try{const saved=await save();cleanup();if(saved)action?.();}
      catch(error){cleanup();notice('Save failed: '+error.message,'error');}
    };
    popup.showModal();yes.focus();
  }
  async function showAttachment(path) {
    if (types.isImage(path)) { showImage(path); return; }
    activeCanvasEditor?.dispose?.();
    activeCanvasEditor = null;
    $('attachment-dialog-canvas-info').replaceChildren();
    $('attachment-dialog-canvas-info').hidden=true;
    activeBaseEditor?.dispose?.();
    activeBaseEditor = null;
    activeAssetSourceEditor?.dispose?.();
    activeAssetSourceEditor = null;
    const dialog = $('attachment-dialog');
    const viewer = $('attachment-dialog-viewer');
    viewer.querySelector('.wiki-canvas-viewer')?.dispose?.();
    viewer.querySelector('.wiki-bases-viewer')?.dispose?.();
    viewer.querySelector('.wiki-drawio-viewer')?.dispose?.();
    if (attachmentDialogURL) { URL.revokeObjectURL(attachmentDialogURL); attachmentDialogURL = null; }
    viewer.replaceChildren();
    dialog.classList.toggle('compact-media-dialog', ['audio','video'].includes(types.kind(path)));
    dialog.classList.toggle('canvas-dialog-open', types.kind(path) === 'canvas');
    dialog.classList.toggle('bases-dialog-open', types.kind(path) === 'base');
    dialog.classList.toggle('drawio-dialog-open', types.kind(path) === 'drawio');
    $('attachment-dialog-title').textContent = basename(path);
    $('attachment-dialog-path').textContent = path;
    const canvasInfo=$('attachment-dialog-canvas-info');
    canvasInfo.replaceChildren();canvasInfo.hidden=true;
    $('attachment-insert').hidden = false;
    $('attachment-insert').disabled = bridge.getMode() !== 'readwrite' || !activePath || operations.isBusy();
    $('attachment-insert').onclick = () => { if (insertAttachment(path)) dialog.close(); };
    const editCanvas = $('attachment-edit-canvas');
    editCanvas.hidden = types.kind(path) !== 'canvas' || bridge.getMode() !== 'readwrite';
    editCanvas.disabled = operations.isBusy();
    const editCanvasSource=$('attachment-edit-canvas-source');
    const editDrawioSource=$('attachment-edit-drawio-source');
    editCanvasSource.hidden=types.kind(path)!=='canvas'||bridge.getMode()!=='readwrite';
    editCanvasSource.disabled=operations.isBusy();
    editDrawioSource.hidden=types.kind(path)!=='drawio'||bridge.getMode()!=='readwrite';
    editDrawioSource.disabled=operations.isBusy();
    async function showStructuredSource(kind){
      if(activeAssetSourceEditor||operations.isBusy()||bridge.getMode()!=='readwrite')return;
      if(activeCanvasEditor?.isDirty){
        notice('Save or discard Canvas changes before editing the underlying JSON.','error');
        return;
      }
      const action=kind==='canvas'?editCanvasSource:editDrawioSource;
      action.disabled=true;
      try{
        const snapshot=await bridge.readAssetSnapshot(path);
        if(!dialog.open||$('attachment-dialog-path').textContent!==path)return;
        const source=snapshot.text.replace(/^\uFEFF/,'');
        const lineEnding=/\r\n/.test(source)?'\r\n':'\n';
        const editor=window.LocalWikiAssetSourceEditor.mount(source.replace(/\r\n?/g,'\n'),{
          kind,fingerprint:snapshot.fingerprint,
          closeButton:$('attachment-close'),
          confirmExit:confirmAttachmentExit,
          onSave:async(body,expected)=>{
            if(operations.isBusy())throw new Error('Finish the current wiki operation before saving source.');
            const content=(snapshot.hasBOM?'\uFEFF':'')+body.replace(/\n/g,lineEnding);
            return writeStructuredAsset(path,content,expected);
          },
          onPreview:async()=>{
            activeAssetSourceEditor?.dispose?.();activeAssetSourceEditor=null;
            const file=await bridge.readAsset(path);
            const display=await attachmentTextPreview(file,path);
            if(dialog.open&&$('attachment-dialog-path').textContent===path){
              viewer.replaceChildren(display);
              display.querySelector('.wiki-drawio-viewer')?.mountExternalBefore?.($('attachment-close'));
              editCanvas.hidden=kind!=='canvas';
              editCanvasSource.hidden=kind!=='canvas';
              editDrawioSource.hidden=kind!=='drawio';
              $('attachment-insert').hidden=false;
              $('attachment-insert').disabled=bridge.getMode()!=='readwrite'||!activePath||operations.isBusy();
            }else display.querySelector('.wiki-canvas-viewer,.wiki-drawio-viewer')?.dispose?.();
          },
          onClose:()=>dialog.close()
        });
        activeCanvasEditor?.dispose?.();activeCanvasEditor=null;
        activeAssetSourceEditor=editor;
        viewer.querySelector('.wiki-canvas-viewer,.wiki-drawio-viewer')?.dispose?.();
        viewer.replaceChildren(editor.root);
        $('attachment-insert').before(editor.previewButton,editor.discardButton,editor.saveButton);
        editCanvas.hidden=true;editCanvasSource.hidden=true;editDrawioSource.hidden=true;
        $('attachment-insert').hidden=true;
        $('attachment-insert').disabled=true;
      }catch(error){
        notice('Cannot edit source: '+error.message,'error');
      }finally{action.disabled=false;}
    }
    editCanvasSource.onclick=()=>void showStructuredSource('canvas');
    editDrawioSource.onclick=()=>void showStructuredSource('drawio');
    editCanvas.onclick = async () => {
      if (activeCanvasEditor || bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
      editCanvas.disabled = true;
      try {
        const snapshot = await bridge.readAssetSnapshot(path);
        if (!dialog.open || $('attachment-dialog-path').textContent !== path) return;
        const raw = JSON.parse(snapshot.text.replace(/^\uFEFF/,''));
        const canvasEditor = window.LocalWikiCanvasEditor.mount(raw, {
          fontIdentity:viewerFontIdentity(path),
          fingerprint:snapshot.fingerprint,
          confirmExit:confirmAttachmentExit,
          closeButton:$('attachment-close'),
          readImage:async target => {
            if (!bridge.hasAsset(target) || !types.isImage(target)) return null;
            const image=await bridge.readAsset(target);
            return image.size <= 8*1024*1024 ? image : null;
          },
          readNote:async target => {
            if (!bridge.hasFile(target) || !(/\.md$|\.markdown$/i.test(target))) return null;
            const note=await bridge.read(target);
            return note.text.slice(0,160000);
          },
          onSave:async (data,expected) => {
            if (operations.isBusy()) throw new Error('Finish the current wiki file operation before saving Canvas.');
            const content=(snapshot.hasBOM ? '\uFEFF' : '')+JSON.stringify(data,null,2)+'\n';
            return writeStructuredAsset(path,content,expected);
          },
          onPreview:async () => {
            activeCanvasEditor?.dispose?.();
            activeCanvasEditor=null;
            canvasInfo.replaceChildren();canvasInfo.hidden=true;
            const file=await bridge.readAsset(path);
            const display=await attachmentTextPreview(file,path);
            if (dialog.open && $('attachment-dialog-path').textContent===path) {
              viewer.replaceChildren(display);
              editCanvas.hidden=false;
              editCanvasSource.hidden=false;
              $('attachment-insert').hidden=false;
            } else display.querySelector('.wiki-canvas-viewer')?.dispose?.();
          },
          onClose:() => dialog.close()
        });
        viewer.querySelector('.wiki-canvas-viewer')?.dispose?.();
        activeCanvasEditor=canvasEditor;
        viewer.replaceChildren(canvasEditor.root);
        canvasInfo.replaceChildren();
        canvasInfo.hidden=true;
        $('attachment-insert').before(canvasEditor.previewButton);
        canvasEditor.mountStatus(dialog.querySelector('.dialog-actions'));
        editCanvas.hidden=true;
        editCanvasSource.hidden=true;
        $('attachment-insert').hidden=true;
      } catch (error) {
        viewer.textContent='Cannot edit Canvas: '+error.message+' The file has not been changed.';
      } finally { editCanvas.disabled=false; }
    };
    const editBase = $('attachment-edit-base');
    editBase.hidden = types.kind(path) !== 'base' || bridge.getMode() !== 'readwrite';
    editBase.disabled = operations.isBusy();
    editBase.onclick = async () => {
      if (activeBaseEditor || bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
      editBase.disabled = true;
      try {
        const snapshot = await bridge.readAssetSnapshot(path);
        if (!dialog.open || $('attachment-dialog-path').textContent !== path) return;
        const source = snapshot.text.replace(/^\uFEFF/,'');
        const lineEnding = /\r\n/.test(source) ? '\r\n' : '\n';
        const editor = window.LocalWikiBasesEditor.mount(source.replace(/\r\n?/g,'\n'), {
          fingerprint:snapshot.fingerprint,
          closeButton:$('attachment-close'),
          confirmExit:confirmAttachmentExit,
          onSave:async (content,expected) => {
            if (operations.isBusy()) throw new Error('Finish the current wiki operation before saving Bases.');
            const bytes=(snapshot.hasBOM ? '\uFEFF' : '')+content.replace(/\n/g,lineEnding);
            return writeStructuredAsset(path,bytes,expected);
          },
          onPreview:async () => {
            activeBaseEditor?.dispose?.();
            activeBaseEditor=null;
            const file=await bridge.readAsset(path);
            const display=await attachmentTextPreview(file,path,{expanded:true});
            if (dialog.open && $('attachment-dialog-path').textContent===path) {
              viewer.replaceChildren(display);
              display.querySelector('.bases-expanded-viewer')?.mountStatus?.(dialog.querySelector('.dialog-actions'));
              editBase.hidden=false;
              $('attachment-insert').hidden=false;
              $('attachment-insert').disabled=bridge.getMode()!=='readwrite' || !activePath || operations.isBusy();
            } else display.querySelector('.wiki-bases-viewer')?.dispose?.();
          },
          onClose:()=>dialog.close()
        });
        viewer.querySelector('.wiki-bases-viewer')?.dispose?.();
        activeBaseEditor=editor;
        viewer.replaceChildren(editor.root);
        $('attachment-insert').before(editor.previewButton,editor.discardButton,editor.saveButton);
        editBase.hidden=true;
        $('attachment-insert').hidden=true;
        $('attachment-insert').disabled=true;
      } catch(error) {
        viewer.querySelector('.wiki-bases-viewer')?.dispose?.();
        viewer.textContent='Cannot edit Base YAML: '+error.message+' The source file was not modified.';
      } finally { editBase.disabled=false; }
    };
    dialog.showModal();
    updateSelectionHeading();
    try {
      const file = await bridge.readAsset(path);
      if (!dialog.open || $('attachment-dialog-path').textContent !== path) return;
      if (['canvas','base','drawio'].includes(types.kind(path))) {
        const node = await attachmentTextPreview(file, path, {expanded:true});
        if (dialog.open && $('attachment-dialog-path').textContent === path) {
          viewer.replaceChildren(node);
          node.querySelector('.wiki-drawio-viewer')?.mountExternalBefore?.($('attachment-close'));
          node.querySelector('.bases-expanded-viewer')?.mountStatus?.(dialog.querySelector('.dialog-actions'));
        } else {
          node.querySelector('.wiki-canvas-viewer')?.dispose?.();
          node.querySelector('.wiki-bases-viewer')?.dispose?.();
          node.querySelector('.wiki-drawio-viewer')?.dispose?.();
        }
        return;
      }
      const url = URL.createObjectURL(file);
      if (!dialog.open || $('attachment-dialog-path').textContent !== path) { URL.revokeObjectURL(url); return; }
      attachmentDialogURL = url;
      const node = attachmentMedia(path, file, url);
      if (node) viewer.replaceChildren(node);
      else viewer.textContent = 'This file type has no built-in viewer.';
    } catch (error) {
      if (dialog.open) viewer.textContent = 'Unable to open attachment: ' + error.message;
    }
  }
  // Native modal backdrops retarget pointer events to the dialog itself.
  // Require both press and release on the backdrop, not on the dialog's
  // padding/content. A drag starting in Canvas, a table or a textarea must
  // not dismiss the editor when released outside.
  function closeOnBackdrop(dialog,requestClose){
    let pointer=null,released=false;
    const outside=event=>{
      const rect=dialog.getBoundingClientRect();
      return event.target===dialog&&(event.clientX<rect.left||event.clientX>=rect.right||
        event.clientY<rect.top||event.clientY>=rect.bottom);
    };
    dialog.addEventListener('pointerdown',event=>{
      pointer=event.isPrimary&&event.button===0&&outside(event)?event.pointerId:null;
      released=false;
    },true);
    dialog.addEventListener('pointerup',event=>{
      released=pointer!==null&&pointer===event.pointerId&&outside(event);
      pointer=null;
    },true);
    dialog.addEventListener('pointercancel',()=>{pointer=null;released=false;},true);
    dialog.addEventListener('close',()=>{pointer=null;released=false;});
    dialog.addEventListener('click',event=>{
      const dismiss=released&&event.button===0&&outside(event);
      released=false;
      if(!dismiss||!dialog.open)return;
      event.preventDefault();event.stopPropagation();
      requestClose();
    });
  }
  function requestAttachmentClose(){
    if(!($('attachment-dialog').open)||$('attachment-exit-confirm'))return;
    if (activeCanvasEditor && !activeCanvasEditor.requestClose()) return;
    if (activeBaseEditor && !activeBaseEditor.requestClose()) return;
    if (activeAssetSourceEditor && !activeAssetSourceEditor.requestClose()) return;
    $('attachment-dialog').close();
  }
  $('attachment-close').addEventListener('click',requestAttachmentClose);
  closeOnBackdrop($('attachment-dialog'),requestAttachmentClose);
  $('attachment-dialog').addEventListener('cancel', event => {
    event.preventDefault();
    requestAttachmentClose();
  });
  $('attachment-dialog').addEventListener('close', () => {
    activeCanvasEditor?.dispose?.();
    activeCanvasEditor = null;
    activeBaseEditor?.dispose?.();
    activeBaseEditor = null;
    activeAssetSourceEditor?.dispose?.();
    activeAssetSourceEditor = null;
    $('attachment-edit-canvas-source').hidden=true;
    $('attachment-edit-drawio-source').hidden=true;
    $('attachment-edit-base').hidden = true;
    $('attachment-edit-canvas').hidden = true;
    $('attachment-insert').hidden = false;
    $('attachment-dialog-viewer').querySelector('.wiki-canvas-viewer')?.dispose?.();
    $('attachment-dialog-viewer').querySelector('.wiki-bases-viewer')?.dispose?.();
    $('attachment-dialog-viewer').querySelector('.wiki-drawio-viewer')?.dispose?.();
    $('attachment-dialog-viewer').replaceChildren();
    $('attachment-dialog').classList.remove('canvas-dialog-open', 'bases-dialog-open', 'drawio-dialog-open','compact-media-dialog');
    if (attachmentDialogURL) { URL.revokeObjectURL(attachmentDialogURL); attachmentDialogURL = null; }
    updateSelectionHeading();
  });
  function showImage(path) {
    const dialog = $('image-dialog');
    const img = $('image-dialog-preview');
    if (imageDialogURL) { URL.revokeObjectURL(imageDialogURL); imageDialogURL = null; }
    $('image-dialog-path').textContent = path;
    $('image-dialog-title').textContent = basename(path);
    $('image-insert').disabled = bridge.getMode() !== 'readwrite' || !activePath || operations.isBusy();
    $('image-insert').onclick = () => {
      if (imageDialogURL === null || !activePath || bridge.getMode() !== 'readwrite') return;
      if (insertAttachment(path)) dialog.close();
    };
    bridge.readAsset(path).then(file => {
      if (!dialog.open || $('image-dialog-path').textContent !== path) return;
      imageDialogURL = URL.createObjectURL(file);
      img.src = imageDialogURL;
    }).catch(err => notice('Cannot display image: ' + err.message, 'error'));
    dialog.showModal();
    updateSelectionHeading();
  }
  $('image-dialog').addEventListener('close', () => {
    $('image-dialog-preview').removeAttribute('src');
    if (imageDialogURL) { URL.revokeObjectURL(imageDialogURL); imageDialogURL = null; }
    updateSelectionHeading();
  });
  $('image-close').addEventListener('click', () => $('image-dialog').close());
  closeOnBackdrop($('image-dialog'),()=> $('image-dialog').close());
  async function completeDraft(draft, value) {
    if (!inlineDraft || inlineDraft !== draft || draft.finished) return;
    draft.finished = true;
    inlineDraft = null;
    const trimmed = value.trim();
    if (!trimmed) { renderTree(); return; }
    if (draft.kind === 'file' && !confirmDiscard()) { renderTree(); return; }
    // Inline editor accepts a single filename. Paths are composed only from
    // the folder where the draft is visually placed, never from unchecked input.
    if (trimmed.includes('/') || trimmed.includes('\\')) {
      notice('Enter a name only. Create the parent folder first.', 'error');
      renderTree(); return;
    }
    const path = combinePath(draft.parent, trimmed);
    if (!beginOperation('create')) { renderTree(); return; }
    let created = null;
    try {
      if (draft.kind === 'file') created = await bridge.createFile(path);
      else created = await bridge.createDirectory(path);
      invalidateWikiIndex();
      expanded.add(draft.parent);
      if (draft.kind === 'directory') { expanded.add(created); selectedFolder = created; lastTreeSelection=created; }
      renderTree();
    } catch (err) { notice('Cannot create item: ' + err.message, 'error'); renderTree(); }
    finally { endOperation('create'); }
    if (created) {
      if (draft.kind === 'file') {
        clearEditor(); // Discard was explicitly confirmed before file creation.
        if (await selectFile(created)) notice('Note created: ' + created, 'success');
      } else notice('Folder created: ' + created, 'success');
    }
  }
  function existingTreeFolder(path, root=bridge.getTree()) {
    // A folder selected before deletion, refresh or workspace restoration
    // may no longer exist. Find its nearest surviving ancestor.
    let folder=root;
    const found=[];
    for(const segment of String(path||'').split('/').filter(Boolean)){
      const child=folder.children?.find(node=>node.kind==='directory'&&node.name===segment);
      if(!child)break;
      found.push(segment);folder=child;
    }
    return found.join('/');
  }
  function startDraft(kind) {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    // A previously scheduled tree click/read must not replace the new
    // inline input or reset its destination after the user starts creating.
    clearTimeout(treeClickTimer);treeClickTimer=null;
    operations.invalidateReads();
    if(inlineDraft)inlineDraft.finished=true;
    const folder = selectedFolder = existingTreeFolder(selectedFolder);
    inlineDraft = { parent: folder, kind, finished: false };
    ui.search.value = '';
    setSideTab('files');
    const parts = folder.split('/').filter(Boolean);
    for (let i = 0; i <= parts.length; i++) expanded.add(parts.slice(0, i).join('/'));
    renderTree();
  }
  function startInlineRename(node) {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy() || node.kind !== 'file') return;
    inlineDraft = { kind: 'rename', path: node.path, parent: parentPath(node.path), finished: false };
    ui.search.value = ''; setSideTab('files'); renderTree();
  }
  function makeNameInput(draft, parent) {
    const input = document.createElement('input');
    input.className = 'tree-name-input'; input.type = 'text'; input.spellcheck = false;
    input.setAttribute('aria-label', draft.kind === 'rename' ? 'Rename file' : 'New item name');
    input.value = draft.value ?? (draft.kind === 'rename' ? basename(draft.path) : (draft.kind === 'file' ? 'New note.md' : 'New folder'));
    input.addEventListener('input',()=>{draft.value=input.value;});
    let cancelled = false;
    input.addEventListener('click', event => event.stopPropagation());
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); cancelled = true; draft.finished = true; inlineDraft = null; renderTree(); }
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
    });
    input.addEventListener('blur', () => {
      if (cancelled || draft.finished || inlineDraft!==draft || draft.input!==input) return;
      if (draft.kind === 'rename') {
        draft.finished = true; inlineDraft = null;
        const next = input.value.trim();
        renderTree();
        if (next && next !== basename(draft.path)) {
          if (next.includes('/') || next.includes('\\')) notice('Inline renaming accepts only the filename.', 'error');
          else void renamePath(draft.path, combinePath(draft.parent, next));
        }
      } else void completeDraft(draft, input.value);
    });
    draft.input=input;
    parent.append(input);
    requestAnimationFrame(() => {
      if (!input.isConnected || inlineDraft!==draft || draft.input!==input) return;
      input.focus({preventScroll:true});
      const dot = input.value.lastIndexOf('.');
      const selection=draft.selection;
      input.setSelectionRange(selection?.[0]??0,selection?.[1]??(draft.kind !== 'directory' && dot > 0 ? dot : input.value.length));
      input.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  const floatingDelete = $('tree-delete-overlay');
  let deleteHover = null;
  function hideTreeDelete() { deleteHover = null; floatingDelete.hidden = true; }
  function positionTreeDelete() {
    if (!deleteHover || !deleteEnabled || operations.isBusy() || bridge.getMode() !== 'readwrite' || !deleteHover.row.isConnected) {
      hideTreeDelete(); return;
    }
    const row = deleteHover.row.getBoundingClientRect();
    const viewport = ui.tree.getBoundingClientRect();
    if (row.bottom <= viewport.top + 2 || row.top >= viewport.bottom - 2) {
      floatingDelete.hidden = true; return;
    }
    const panel = $('side-files').getBoundingClientRect();
    const top = Math.max(viewport.top+2, Math.min(row.top+row.height/2-13,viewport.bottom-28));
    floatingDelete.style.top = (top-panel.top)+'px';
    floatingDelete.setAttribute('aria-label',
      'Delete '+(deleteHover.kind === 'directory' ? 'folder ' : 'file ')+deleteHover.path);
    floatingDelete.hidden = false;
  }
  ui.tree.addEventListener('pointerover', event => {
    const row = event.target.closest('.tree-row');
    if (!row || !ui.tree.contains(row) || !row.dataset.deletePath) return;
    deleteHover = {row, path:row.dataset.deletePath, kind:row.dataset.deleteKind};
    positionTreeDelete();
  });
  ui.tree.addEventListener('focusin', event => {
    const row = event.target.closest('.tree-row');
    if (!row || !row.dataset.deletePath) return;
    deleteHover = {row, path:row.dataset.deletePath, kind:row.dataset.deleteKind};
    positionTreeDelete();
  });
  ui.tree.addEventListener('pointerleave', event => {
    if (event.relatedTarget !== floatingDelete && !floatingDelete.contains(event.relatedTarget)) hideTreeDelete();
  });
  ui.tree.addEventListener('scroll', positionTreeDelete, {passive:true});
  floatingDelete.addEventListener('pointerleave', event => {
    if (!ui.tree.contains(event.relatedTarget)) hideTreeDelete();
  });
  floatingDelete.addEventListener('click', event => {
    event.preventDefault();
    const selected=deleteHover;
    hideTreeDelete();
    if (selected && deleteEnabled && bridge.getMode() === 'readwrite') void deleteItem(selected.path,selected.kind);
  });
  // The sidebar names the selected item while the top bar names the wiki.
  // Keep the active note metadata separate from a selected folder/attachment
  // so choosing either does not silently change the open Markdown document.
  function updateSelectionHeading(){
    const other=$('selected-item');
    const root=bridge.getTree();
    function contains(node,path){
      if(node.path===path)return true;
      return node.kind==='directory'&&node.children.some(child=>contains(child,path));
    }
    // Modal attachment paths are transient display state, never the saved
    // tree selection. Closing a preview restores the underlying note/folder
    // without reloading it or disturbing its cursor, draft or scroll.
    const previewPath=$('image-dialog').open?$('image-dialog-path').textContent:
      $('attachment-dialog').open?$('attachment-dialog-path').textContent:null;
    const selected=previewPath??lastTreeSelection;
    if(selected!==null&&selected!==activePath&&bridge.getMode()!=='none'&&contains(root,selected)){
      other.textContent=selected||root.name;other.title=selected||root.name;
      other.hidden=false;ui.filename.hidden=true;
    }else{
      other.hidden=true;other.textContent='';other.removeAttribute('title');
      ui.filename.hidden=false;
    }
  }
  function revealTreeRowVertically(row,center=false){
    if(!row)return;
    const tree=ui.tree,rect=row.getBoundingClientRect(),bounds=tree.getBoundingClientRect();
    const top=bounds.top+tree.clientTop,bottom=top+tree.clientHeight;
    if(center)tree.scrollTop+=rect.top-top-(tree.clientHeight-rect.height)/2;
    else if(rect.top<top)tree.scrollTop+=rect.top-top;
    else if(rect.bottom>bottom)tree.scrollTop+=rect.bottom-bottom;
  }
  function renderTree() {
    const horizontal=ui.tree.scrollLeft;
    hideTreeDelete();
    const root = bridge.getTree();
    selectedFolder=existingTreeFolder(selectedFolder,root);
    // Rebuilding for Move, filtering or another tree refresh must not
    // implicitly commit or erase an active name field.
    if(inlineDraft){
      const input=inlineDraft.input;
      if(input?.isConnected){
        inlineDraft.value=input.value;
        inlineDraft.selection=[input.selectionStart,input.selectionEnd];
        inlineDraft.input=null;
      }
      if(inlineDraft.kind!=='rename'){
        inlineDraft.parent=existingTreeFolder(inlineDraft.parent,root);
        const parts=inlineDraft.parent.split('/').filter(Boolean);
        for(let i=0;i<=parts.length;i++)expanded.add(parts.slice(0,i).join('/'));
      }
    }
    const needle = inlineDraft?'':ui.search.value.trim().toLocaleLowerCase('cs');
    ui.tree.replaceChildren();
    const make = (node, parent) => {
      if (!filteredNode(node, needle)) return;
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'tree-row';
      if (node.kind === 'file' && node.path === activePath) row.classList.add('selected');
      if (node.kind === 'directory' && node.path && node.path === selectedFolder) row.classList.add('selected-folder');
      row.setAttribute('aria-label', node.path || node.name);
      const open = expanded.has(node.path) || Boolean(needle);
      const glyph = document.createElement('span');
      glyph.className = 'glyph ' + (node.kind === 'directory' ? 'glyph-folder' : node.kind === 'file' ? 'glyph-note' : 'glyph-asset');
      const icons = {image:'▧',audio:'♫',video:'▶',pdf:'▤',canvas:'◇',base:'▦',drawio:'⬡'};
      // Unicode folder/document glyphs make hierarchy clearer than stars
      // and triangles. Only the current Markdown note gets the edit glyph.
      // Other attachment-format icons are intentionally unchanged.
      glyph.textContent = node.kind === 'directory' ? (open ? '📂' : '📁') :
        node.kind === 'file' ? (node.path === activePath ? '📝' : '📘') :
        icons[node.kind] || '◆';
      const label = document.createElement('span'); label.textContent = node.name;
      row.append(glyph, label);
      const entry = document.createElement('div'); entry.className = 'tree-entry';
      entry.append(row);
      if (bridge.hasAsset(node.path)) row.classList.add('tree-attachment');
      // Native HTML5 DnD is enabled only in explicit move mode. The source
      // comes from this tree, never from untrusted external drops.
      if ((node.kind === 'file' || bridge.hasAsset(node.path) ||
           (node.kind === 'directory' && node.path)) &&
          moveEnabled && bridge.getMode() === 'readwrite') {
        row.draggable = true;
        row.classList.add('tree-draggable');
        row.title = 'Drag to a folder to move immediately' + (node.kind === 'file' ? ', or press M for a manual move' : '');
        row.addEventListener('dragstart', event => {
          if (!moveEnabled || operations.isBusy()) { event.preventDefault(); return; }
          draggedPath = node.path;
          draggedKind = node.kind;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', node.path);
          row.classList.add('tree-drag-source');
        });
        row.addEventListener('dragend', () => { draggedPath = null; draggedKind = null; clearDragHighlights(); });
        row.addEventListener('keydown', event => {
          if (event.key.toLowerCase() === 'm' && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault(); showMoveDialog(node.path);
          }
        });
      }
      if (node.kind === 'directory') {
        row.addEventListener('dragover', event => {
          if (!moveEnabled || !draggedPath ||
              !(bridge.hasFile(draggedPath) || bridge.hasAsset(draggedPath) || draggedKind === 'directory') ||
              operations.isBusy() || node.path === draggedPath ||
              node.path.startsWith(draggedPath+'/')) return;
          event.preventDefault(); event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
          clearDragHighlights(); row.classList.add('tree-drop-target');
        });
        row.addEventListener('dragleave', () => row.classList.remove('tree-drop-target'));
        row.addEventListener('drop', event => {
          if (!moveEnabled || !draggedPath ||
              !(bridge.hasFile(draggedPath) || bridge.hasAsset(draggedPath) || draggedKind === 'directory') ||
              operations.isBusy() || node.path === draggedPath ||
              node.path.startsWith(draggedPath+'/')) return;
          event.preventDefault(); event.stopPropagation();
          const source = draggedPath, sourceKind = draggedKind;
          draggedPath = null; draggedKind = null;
          clearDragHighlights();
          // Explicit move mode and a deliberate drop authorize the move.
          // Keep collision/external-change checks, but no confirm/modal for a drop.
          void renamePath(source, combinePath(node.path, basename(source)),
            { directDrop: true, sourceKind });
        });
      }
      // One shared trash action stays pinned to the visible tree viewport.
      row.dataset.deletePath = node.path || '';
      row.dataset.deleteKind = node.kind;
      parent.append(entry);
      if (node.kind === 'file') {
        row.addEventListener('click', event => {
          if (event.detail > 1) return;
          clearTimeout(treeClickTimer);
          lastTreeSelection = node.path;
          treeClickTimer = setTimeout(() => void selectFile(node.path), 265);
        });
        row.addEventListener('dblclick', event => {
          event.preventDefault(); clearTimeout(treeClickTimer); startInlineRename(node);
        });
      } else if (bridge.hasAsset(node.path)) {
        row.addEventListener('click', () => void showAttachment(node.path));
      } else {
        row.addEventListener('click', () => { selectedFolder = node.path; lastTreeSelection = node.path; if (open) expanded.delete(node.path); else expanded.add(node.path); renderTree(); });
        if (open) {
          const nested = document.createElement('div'); nested.className = 'tree-children';
          parent.append(nested); node.children.forEach(child => make(child, nested));
          if (inlineDraft && inlineDraft.parent === node.path && inlineDraft.kind !== 'rename') makeNameInput(inlineDraft, nested);
        }
      }
      if (inlineDraft && inlineDraft.kind === 'rename' && inlineDraft.path === node.path) {
        row.hidden = true;
        makeNameInput(inlineDraft, entry);
      }
    };
    make(root, ui.tree);
    ui.tree.scrollLeft=horizontal;
    const count = node => node.kind === 'file' ? 1 : node.kind === 'directory' ? node.children.reduce((n, child) => n + count(child), 0) : 0;
    ui.count.textContent = `${count(root)} .md · ${bridge.getAssetPaths().length} attachments`;
    ui.rootName.textContent = root.name;
    ui.rootName.title = root.name;
    ui.rootName.parentElement.title=root.name;
    updateSelectionHeading();
  }
  function setExpandedAll(expand) {
    if (bridge.getMode() === 'none') return;
    const directories = new Set(['']);
    if (expand) {
      const visit = node => {
        if (node.kind !== 'directory') return;
        directories.add(node.path);
        node.children.forEach(visit);
      };
      visit(bridge.getTree());
    }
    expanded = directories;
    renderTree();
    if (expand) {
      // Locate the selected file (or explicitly selected folder) inside the
      // expanded tree without changing the active document or editor focus.
      const selectedPath = lastTreeSelection || activePath || selectedFolder;
      requestAnimationFrame(() => {
        if (!selectedPath) return;
        const selected = Array.from(ui.tree.querySelectorAll('.tree-row'))
          .find(row => row.getAttribute('aria-label') === selectedPath);
        revealTreeRowVertically(selected,true);
      });
    }
  }
  function showScanProgress(progress) {
    notice(`Scanning folders… ${progress.directories} folders, ${progress.files} notes` +
      (progress.skipped ? ` · inaccessible folders: ${progress.skipped}` : '') + ' (please wait)');
  }
  function applyOpen(result, options = {}) {
    pluginHost?.emit('wiki:opened',{name:bridge.getTree().name,mode:result.mode});
    if(!options.preserveTree){workspaceReady=false;workspaceSnapshot='';workspacePositions=null;}
    operations.invalidateReads();
    if ($('image-dialog').open) $('image-dialog').close();
    const savedExpanded = options.preserveTree ? new Set(expanded) : new Set(['']);
    const savedFolder = options.preserveTree ? selectedFolder : '';
    const savedFilter = options.preserveTree ? ui.search.value : '';
    clearEditor(); inlineDraft = null;
    selectedFolder = savedFolder; expanded = savedExpanded; ui.search.value = savedFilter;
    if (!options.preserveTree) lastTreeSelection = null;
    if (!options.preserveTree) { navigationHistory.length=0;forwardHistory.length=0; }
    updateHistoryButtons();
    ui.mode.textContent = result.mode === 'readwrite' ? 'Read/write' : 'Read-only';
    ui.refresh.disabled = !bridge.getRootHandle();
    $('expand-all').disabled = false;
    $('collapse-all').disabled = false;
    ui.readonlyToggle.checked = result.mode === 'readonly';
    $('new-file').disabled = result.mode !== 'readwrite';
    $('new-folder').disabled = result.mode !== 'readwrite';
    draggedPath = null; draggedKind = null; moveEnabled = false; deleteEnabled = false;
    updateMoveModeUI(); updateDeleteModeUI();
    wikiIndex.invalidate(); indexPromise = null;
    $('fulltext-results').replaceChildren(); $('backlinks-results').replaceChildren();
    backlinksForPath = null;
    $('fulltext-status').textContent = 'The search index will be built on first use. No content leaves your computer.';
    renderTree();
    const skipped = result.scanInfo?.skipped || 0;
    if (skipped) {
      const sample = (result.scanInfo.skippedPaths || []).join(', ');
      notice(`Wiki opened, but ${skipped} subfolders could not be read` +
        (sample ? ` (e.g. ${sample})` : '') + '. These contents are not shown; other folders are available.', 'error');
    } else {
      notice(result.mode === 'readwrite'
        ? `Wiki opened with read/write access (${result.scanInfo?.files ?? '?'} notes). Edited notes are automatically saved every 5 seconds (Ctrl+S also works).`
        : 'Wiki opened read-only. Preview and links remain available.', 'success');
    }
  }
  async function openIndexIfPresent() {
    // Root index.md wins. A single nested index.md is a safe fallback for
    // vaults whose actual notes live one directory below the opened folder.
    // Ambiguous matches never cause an arbitrary note to be opened.
    if(activePath || editor.getValue())return false;
    const paths=bridge.getFilePaths();
    const name=path=>path.split('/').at(-1).toLocaleLowerCase('cs');
    const indexes=paths.filter(path=>name(path)==='index.md');
    const index=indexes.find(path=>!path.includes('/'))||
      (indexes.length===1?indexes[0]:null);
    return index && !operations.isBusy()?await selectFile(index):false;
  }
  function invalidateWikiIndex() {
    wikiIndex.invalidate(); indexPromise = null;
    $('fulltext-status').textContent = 'The full-text index will be rebuilt on the next search.';
    $('fulltext-results').replaceChildren();
    $('backlinks-results').replaceChildren();
    backlinksForPath = null;
  }
  let quickNoteCreation=null;
  async function createQuickNote() {
    if (activePath) return true;
    if (quickNoteCreation) return quickNoteCreation;
    if (bridge.getMode()!=='readwrite' || operations.isBusy() || !editor.getValue()) return false;
    // Acquire the normal mutation guard, but do not lock CodeMirror: people
    // should be able to continue typing while the local disk scan completes.
    if (!operations.acquire('create')) return false;
    redrawDirty(); updateMoveModeUI(); updateDeleteModeUI();
    quickNoteCreation=(async()=>{
      let path=null;
      try {
        const existing=new Set([...bridge.getFilePaths(),...bridge.getAssetPaths()]
          .map(name=>name.toLocaleLowerCase('cs')));
        // Always create in the wiki root, even when the tree currently
        // highlights a nested folder. Never overwrite an existing note.
        for(let n=1;n<=9999;n++){
          const candidate=n===1?'Untitled.md':'Untitled '+n+'.md';
          if(existing.has(candidate.toLocaleLowerCase('cs')))continue;
          path=await bridge.createFile(candidate);
          break;
        }
        if(!path)throw new Error('No unused Untitled note filename is available.');
        const snapshot=await bridge.read(path);
        // User text stays in CodeMirror unchanged (including edits made while
        // the file was being created). Only the file metadata is attached.
        activePath=path;
        originalText=snapshot.text.replace(/\r\n?/g,'\n');
        fingerprint=snapshot.fingerprint;
        hasBOM=Boolean(snapshot.hasBOM);
        lineEnding='\n';
        selectedFolder='';
        lastTreeSelection=path;
        ui.filename.textContent=path;
        ui.filename.title=path;
        ui.filename.parentElement.title=path;
        invalidateWikiIndex();
        renderTree();
        redrawDirty();
        renderPreview();
        updatePreviewExportEnabled();
        updateScrollSyncButton();
        notice('Created '+path+' in the wiki root. Your text is saved automatically.','success');
        return true;
      } catch(error) {
        // Do not clear the typed text if folder permissions, scanning or the
        // new-file operation fails. Save/new keystrokes can retry creation.
        notice('Could not create new note: '+error.message+'. Text remains in the editor.','error');
        return false;
      } finally {
        operations.release('create');
        redrawDirty();updateMoveModeUI();updateDeleteModeUI();
        editor.setReadOnly(bridge.getMode()!=='readwrite');
      }
    })();
    try {
      const created=await quickNoteCreation;
      if (created && isDirty()) await saveCurrent(true,true);
      return created;
    } finally {quickNoteCreation=null;}
  }
  async function createNew(kind) {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    if (kind === 'file' && !confirmDiscard()) return;
    const parent = activePath && activePath.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/') + 1) : '';
    const suggested = parent + (kind === 'file' ? 'New note.md' : 'New folder');
    const path = window.prompt(kind === 'file'
      ? 'Note path from wiki root, e.g. /knowledge/beer.md. You can confirm creation of missing folders next:'
      : 'New folder path from wiki root, e.g. /knowledge/new-folder:', suggested);
    if (path === null || !path.trim()) return;
    let createParents = false;
    try {
      const missing = await bridge.missingParents(path, kind);
      if (missing) {
        createParents = window.confirm('Folder "' + missing + '" does not exist.\n\n' +
          'Create missing folders inside this wiki and continue?');
        if (!createParents) { notice('Creation cancelled; no folders were created.'); return; }
      }
    } catch (error) { notice('Invalid path: ' + error.message, 'error'); return; }
    if (!beginOperation('create')) return;
    let createdPath = null;
    try {
      if (kind === 'file') {
        createdPath = await bridge.createFile(path, { createParents });
        invalidateWikiIndex();
        const segments = createdPath.split('/');
        for (let i = 1; i < segments.length; i++) expanded.add(segments.slice(0, i).join('/'));
      } else {
        const directory = await bridge.createDirectory(path, { createParents });
        invalidateWikiIndex();
        const segments = directory.split('/');
        for (let i = 1; i <= segments.length; i++) expanded.add(segments.slice(0, i).join('/'));
        renderTree();
        notice(`Folder created: ${directory}`, 'success');
      }
    } catch (err) { notice(`Cannot create item: ${err.message}`, 'error'); }
    finally { endOperation('create'); }
    if (createdPath) {
      clearEditor(); // User explicitly approved discarding old edits before creation.
      if (await selectFile(createdPath)) notice(`Note created: ${createdPath}. You can edit it now.`, 'success');
    }
  }
  function confirmDeletion(path, kind, snapshot, discardsCurrent) {
    const dialog = $('delete-dialog');
    const folder = kind === 'directory';
    const needsAck = folder && snapshot.files > 0;
    $('delete-dialog-title').textContent = folder ? 'Delete folder permanently?' : 'Delete note permanently?';
    $('delete-dialog-path').textContent = path;
    $('delete-dialog-message').textContent = folder
      ? 'This folder contains '+snapshot.files+' files and '+
        Math.max(0,snapshot.directories-1)+' subfolders, including possible non-Markdown data. This action cannot be undone.'
      : 'This note will be permanently removed from your wiki. This action cannot be undone.';
    $('delete-dialog-ack-group').hidden = !needsAck;
    $('delete-dialog-ack').checked = false;
    $('delete-dialog-confirm').disabled = needsAck;
    if (discardsCurrent) $('delete-dialog-message').textContent +=
      ' Unsaved changes in the selected note will also be lost.';
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'delete'), {once:true});
      dialog.showModal();
      requestAnimationFrame(() => $('delete-dialog-cancel').focus());
    });
  }
  $('delete-dialog-ack').addEventListener('change', () => {
    $('delete-dialog-confirm').disabled =
      !$('delete-dialog-ack-group').hidden && !$('delete-dialog-ack').checked;
  });
  $('delete-dialog-cancel').addEventListener('click', () => $('delete-dialog').close('cancel'));
  $('delete-dialog-confirm').addEventListener('click', () => {
    if (!$('delete-dialog-confirm').disabled) $('delete-dialog').close('delete');
  });
  async function deleteItem(path, kind) {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    // No native alert on deletion. The centered modal confirms the target.
    // Save unrelated dirty notes first; never discard source changes silently.
    const deletingOpen = activePath === path ||
      (kind === 'directory' && activePath?.startsWith(path + '/'));
    if (isDirty() && !deletingOpen && !await saveCurrent(true,true)) {
      notice('Deletion cancelled: the current note could not be saved.', 'error');
      return;
    }
    if (!beginOperation('delete')) return;
    try {
      const snapshot = await bridge.deletionSnapshot(path, kind);
      if (!await confirmDeletion(path, kind, snapshot, deletingOpen && isDirty())) {
        notice('Deletion cancelled.'); return;
      }
      await bridge.deleteEntry(path, kind, snapshot);
      invalidateWikiIndex();
      if (deletingOpen) clearEditor();
      if(lastTreeSelection===path||(kind==='directory'&&lastTreeSelection?.startsWith(path+'/')))lastTreeSelection=activePath;
      renderTree();
      notice(`Deleted: ${path}`, 'success');
    } catch (err) { notice('Deletion failed: ' + err.message, 'error'); }
    finally { endOperation('delete'); }
  }
  async function renamePath(oldPath, requested, options = {}) {
    if (!oldPath || bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    if (isDirty()) {
      notice('Save or discard unsaved changes before moving a file.', 'error'); return;
    }
    if (!requested || !requested.trim() || !beginOperation('rename')) return;
    updateMoveModeUI();
    let moved = null, summaryNotice = '';
    try {
      const movingFolder = options.sourceKind === 'directory';
      const movingImage = !movingFolder && bridge.hasAsset(oldPath);
      const newPath = movingFolder ? bridge.normalizeDirectoryDestination(requested) :
        movingImage ? bridge.normalizeAssetDestination(requested) : bridge.normalizeDestination(requested);
      if (newPath === oldPath) return;
      notice('Checking links across the wiki…');
      const snapshots = await window.LocalWikiMigration.snapshotAll(bridge);
      const plan = movingFolder
        ? window.LocalWikiMigration.planDirectory(snapshots, oldPath, newPath, bridge.getAssetPaths())
        : movingImage
          ? window.LocalWikiMigration.planAsset(snapshots, oldPath, newPath, bridge.getAssetPaths())
          : window.LocalWikiMigration.plan(snapshots, oldPath, newPath);
      // A transaction spanning multiple disk files is not available in the
      // browser; request explicit user confirmation with the computed scope.
      const examples = plan.changes.slice(0, 6).map(x => `• ${x.path} (${x.links})`).join('\n');
      const more = plan.affectedFiles > 6 ? `\n…and ${plan.affectedFiles - 6} more` : '';
      const summary = `Move ${oldPath} → ${newPath}?\n\n` +
        `Found ${plan.totalLinks} links to update across ${plan.affectedFiles} files.` +
        (examples ? `\n${examples}${more}` : '') +
        '\n\nOnly unambiguous Markdown and [[wiki]] links will be updated. ' +
        'Unsupported syntax is left unchanged. Multi-file operations are not atomic. ' +
        'Keep a backup of your wiki. Continue?';
      // Folder moves affect entire subtrees and arbitrary binary files.
      // Always confirm, even on direct drag and drop.
      if ((movingFolder || (!options.directDrop && plan.totalLinks > 0)) &&
          !window.confirm(summary)) { notice('Move cancelled.'); return; }
      const result = movingFolder
        ? await window.LocalWikiMigration.executeDirectory(bridge, plan, snapshots)
        : movingImage
          ? await window.LocalWikiMigration.executeAsset(bridge, plan, snapshots, await bridge.assetFingerprint(oldPath))
          : await window.LocalWikiMigration.execute(bridge, plan, snapshots);
      invalidateWikiIndex();
      for (const prefix of newPath.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))) expanded.add(prefix);
      moved = result.moved;
      if(lastTreeSelection===oldPath||(movingFolder&&lastTreeSelection?.startsWith(oldPath+'/')))
        lastTreeSelection=newPath+lastTreeSelection.slice(oldPath.length);
      if (movingFolder) {
        expanded = new Set(Array.from(expanded, p => p===oldPath||p.startsWith(oldPath+'/')
          ? newPath+p.slice(oldPath.length) : p));
        if (selectedFolder===oldPath||selectedFolder.startsWith(oldPath+'/'))
          selectedFolder=newPath+selectedFolder.slice(oldPath.length);
      }
      summaryNotice = `Moved: ${oldPath} → ${newPath}. Updated ${result.links} links in ${result.updated} documents.`;
    } catch (err) {
      notice(`Move failed: ${err.message}`, 'error');
      // Partial write errors may create a target copy. Re-scan in all cases.
      try {
        await bridge.refresh();
        invalidateWikiIndex(); renderTree();
        if (!activePath || !bridge.hasFile(activePath)) clearEditor();
      } catch (_) { /* Error message above is the authoritative status. */ }
    } finally {
      endOperation('rename');
      updateMoveModeUI();
    }
    if (moved) {
      // Re-read the active document even if another note was renamed: the link
      // migration may have changed its bytes, invalidating the fingerprint.
      const next = options.sourceKind === 'directory' && activePath?.startsWith(oldPath+'/')
        ? moved+activePath.slice(oldPath.length) : activePath === oldPath ? moved : activePath;
      clearEditor();
      if (next && bridge.hasFile(next)) await selectFile(next);
      notice(summaryNotice, 'success');
    }
  }
  function renameActive() { showMoveDialog(activePath); }
  $('move-cancel').addEventListener('click', () => $('move-dialog').close());
  $('move-form').addEventListener('submit', evt => {
    evt.preventDefault();
    const target = $('move-destination').value.trim();
    const source = pendingMovePath;
    $('move-dialog').close();
    if (source && target) void renamePath(source, target);
  });
  $('move-dialog').addEventListener('close', () => { pendingMovePath = null; });
  // Header menus must escape the horizontally scrollable header.
  function positionHeaderMenu(menu,anchor){
    if(menu.hidden)return;
    const rect=anchor.getBoundingClientRect();
    const viewportWidth=document.documentElement.clientWidth;
    const viewportHeight=document.documentElement.clientHeight;
    menu.style.maxHeight=Math.max(40,Math.min(320,viewportHeight-rect.bottom-12))+'px';
    menu.style.top=(rect.bottom+4)+'px';
    const width=menu.getBoundingClientRect().width;
    menu.style.left=Math.max(8,Math.min(rect.right-width,viewportWidth-width-8))+'px';
  }
  let previewExporting=false;
  function closePreviewExportMenu() {
    $('preview-export-options').hidden=true;
    $('preview-export-toggle').setAttribute('aria-expanded','false');
  }
  function updatePreviewExportEnabled() {
    const toggle=$('preview-export-toggle');
    toggle.disabled=!activePath || previewExporting;
    if (toggle.disabled) closePreviewExportMenu();
  }
  $('preview-export-toggle').addEventListener('click',()=>{
    if (previewExporting || !activePath) return;
    const menu=$('preview-export-options');
    menu.hidden=!menu.hidden;
    $('preview-export-toggle').setAttribute('aria-expanded',String(!menu.hidden));
    if (!menu.hidden){
      positionHeaderMenu(menu,$('preview-export-toggle'));
      $('preview-export-html').focus({preventScroll:true});
    }
  });
  document.addEventListener('pointerdown',event=>{
    if (!event.target.closest('.preview-export-menu')) closePreviewExportMenu();
  });
  $('preview-export-options').addEventListener('keydown',event=>{
    if (event.key==='Escape'){
      event.preventDefault();closePreviewExportMenu();$('preview-export-toggle').focus();
    }
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault();
      const buttons=Array.from($('preview-export-options').querySelectorAll('button'));
      const index=buttons.indexOf(document.activeElement);
      buttons[(index+(event.key==='ArrowDown'?1:buttons.length-1))%buttons.length].focus();
    }
  });
  async function exportRenderedPreview(kind,popup,path) {
    const exporter=window.LocalWikiPreviewExport;
    // A pending 3-second debounce must never produce an outdated export.
    if (renderTimer) renderPreview(true);
    await exporter.waitForReady(ui.preview,()=>$('render-status').textContent.includes('Rendering:'));
    if (!activePath || activePath!==path)
      throw new Error('The selected note changed during export. Please retry.');
    const html=await exporter.build(ui.preview,{title:basename(path),theme:'current',format:kind});
    if (kind==='html') {
      exporter.showHtmlPreview(html,popup,exporter.fileName(path,'html'),async href=>{
        // A live export preview can navigate the currently opened local wiki.
        // No script or opener dependency is placed in the downloaded HTML.
        const parsed=window.LocalWikiNavigation.splitTarget(href);
        const next=findDoc(href);
        if(next){
          if(!(await navigateTo(next)))return;
          await exportRenderedPreview('html',popup,next);
          if(parsed.anchor){
            const heading=window.LocalWikiNavigation.findHeading(popup.document.body,parsed.anchor);
            heading?.scrollIntoView({block:'start',behavior:'instant'});
          }
          popup.focus();
          return;
        }
        const asset=resolveAttachment(parsed.path||href,activePath,Boolean(parsed.isWiki));
        if(asset){await showAttachment(asset);return;}
        throw new Error('The linked file is not present in the opened wiki: '+href);
      });
      notice('HTML opened in a new tab. Use Download HTML there to save the standalone file.','success');
    } else {
      await window.LocalWikiPdfWriter.show(html,popup,exporter.fileName(path,'pdf'));
      notice('PDF ready in a separate tab. Use Download PDF to save it.','success');
    }
  }
  function startPreviewExport(kind) {
    closePreviewExportMenu();
    if (!activePath || previewExporting) return;
    const path=activePath;
    let popup=null;
    try {
      popup=window.LocalWikiPreviewExport.openPrintWindow(
        kind==='html'?'Preparing HTML preview…':'Preparing PDF preview…');
    } catch(error) {
      notice('Cannot open '+kind.toUpperCase()+' preview: '+error.message,'error');
      return;
    }
    previewExporting=true;updatePreviewExportEnabled();
    void exportRenderedPreview(kind,popup,path).catch(error=>{
      if (popup && !popup.closed) popup.close();
      notice('Preview export failed: '+error.message,'error');
    }).finally(()=>{previewExporting=false;updatePreviewExportEnabled();});
  }
  $('preview-export-html').addEventListener('click',()=>startPreviewExport('html'));
  $('preview-export-pdf').addEventListener('click',()=>startPreviewExport('pdf'));
  async function exportWholeWiki(){
    closePreviewExportMenu();
    if(previewExporting||!operations.acquire('wiki-html-export'))return;
    previewExporting=true;updatePreviewExportEnabled();
    const currentSource=activePath,currentText=editor.getValue();
    const context={current:()=>true,imageCache:new Map(),urls:[]};
    const host=document.createElement('iframe');host.setAttribute('aria-hidden','true');host.tabIndex=-1;
    host.style.cssText='position:fixed;left:-300vw;top:0;width:'+Math.max(900,ui.preview.clientWidth)+'px;height:1000px;border:0;pointer-events:none;';
    document.body.append(host);
    const doc=host.contentDocument;
    doc.open();doc.write('<!doctype html><html><head></head><body></body></html>');doc.close();
    Object.assign(doc.documentElement.dataset,document.documentElement.dataset);
    doc.documentElement.style.cssText=document.documentElement.style.cssText;
    const pending=[];
    for(const original of document.querySelectorAll('link[rel="stylesheet"],style')){
      const copy=original.cloneNode(true);
      if(copy.localName==='link'){
        copy.href=original.href;
        pending.push(new Promise((resolve,reject)=>{copy.onload=resolve;copy.onerror=()=>reject(new Error('Export stylesheet could not load.'));}));
      }
      doc.head.append(copy);
    }
    const preview=doc.createElement('div');preview.id='preview';preview.className=ui.preview.className;
    preview.style.cssText='display:block!important;width:100%!important;height:1000px!important;overflow:auto!important;';
    doc.body.append(preview);redrawDirty();
    try{
      await Promise.all(pending);
      const entries=await bridge.exportEntries();
      const blob=await window.LocalWikiHtmlExport.build({entries,
        onProgress:message=>notice(message,'info'),
        renderNote:async(path,file,mapLink)=>{
          const text=path===currentSource?currentText:new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
          const result=window.LocalWikiRender.render(text,preview);
          await loadImages(result.imageNodes,path,null,context);
          await loadAttachments(result.attachmentNodes,path,null,context);
          await pluginHost?.renderPreview(preview,{path,text,revision:null,dirty:path===currentSource&&isDirty()},{format:'html'});
          await window.LocalWikiPreviewExport.waitForReady(preview);
          try{return await window.LocalWikiPreviewExport.build(preview,{title:basename(path),mapLink});}
          finally{pluginHost?.clearPreview(preview);disposeStructured(preview);preview.replaceChildren();context.imageCache.clear();context.urls.forEach(url=>URL.revokeObjectURL(url));context.urls.length=0;}
        }});
      window.LocalWikiHtmlExport.download(blob,bridge.getTree().name);
      notice('Whole wiki exported to HTML ZIP. Extract it, then open index.html or any exported note.','success');
    }catch(error){notice('Wiki export failed: '+error.message,'error');}
    finally{
      pluginHost?.clearPreview(preview);disposeStructured(preview);host.remove();context.urls.forEach(url=>URL.revokeObjectURL(url));
      operations.release('wiki-html-export');previewExporting=false;updatePreviewExportEnabled();redrawDirty();
    }
  }
  $('preview-export-wiki').addEventListener('click',()=>void exportWholeWiki());
  let scrollSyncEnabled=safeStored('local-wiki-scroll-sync','off')==='on';
  let scrollSyncLock=false;
  // Programmatic scroll events may arrive after the frame lock is released.
  // Ignore only the exact written position, never a new user scroll.
  const scrollSyncEcho={editor:null,preview:null};
  function updateScrollSyncButton() {
    const toggle=$('scroll-sync-toggle');
    toggle.textContent='Scroll sync: '+(scrollSyncEnabled?'On':'Off');
    toggle.setAttribute('aria-pressed',String(scrollSyncEnabled));
    toggle.disabled=selectedMode!=='split'||!activePath;
    const split=$('view-split');
    split.classList.toggle('reveal-caret',selectedMode==='split'&&!scrollSyncEnabled&&Boolean(activePath));
    split.title=split.classList.contains('reveal-caret')?(lastPreviewClick?.path===activePath?'Click again to reveal the clicked Preview text in Editor':'Click again to reveal the editor caret in Preview'):'Side by side';
    toggle.title='Synchronize corresponding Markdown blocks in Side by side mode ('+
      (scrollSyncEnabled?'on':'off')+'). At the end of the editor, continue scrolling to read the remaining preview. It does not move your cursor or edit the note.';
  }
  // Map scroll positions between the original Markdown block starts and
  // their rendered DOM positions, using current geometry (not total-height
  // percentages). Source line handles survive insertions above an anchor
  // while auto-render is waiting; deleted lines are ignored.
  function scrollAnchors(info){
    const cm=editor.cm,root=ui.preview,bounds=root.getBoundingClientRect();
    const points=[{editor:0,preview:0}];
    for(const block of root.querySelectorAll(':scope > [data-source-line]')){
      if(!block.getClientRects().length)continue;
      const handle=syncSourceHandles.get(Number(block.dataset.sourceLine));
      const line=handle?cm.getLineNumber(handle):null;
      if(line===null||line===undefined)continue;
      const x=cm.heightAtLine(line,'local');
      const y=root.scrollTop+block.getBoundingClientRect().top-bounds.top-root.clientTop;
      const previous=points[points.length-1];
      if(x>previous.editor&&y>previous.preview)points.push({editor:x,preview:y});
    }
    const last=points[points.length-1];
    if(info.height>last.editor&&root.scrollHeight>last.preview)
      points.push({editor:info.height,preview:root.scrollHeight});
    return points;
  }
  function mappedScroll(points,origin,value){
    const target=origin==='editor'?'preview':'editor';
    let low=0,high=points.length-1;
    while(high-low>1){
      const mid=(low+high)>>1;
      if(points[mid][origin]<=value)low=mid;else high=mid;
    }
    const a=points[low],b=points[high];
    if(a===b)return a[target];
    const fraction=Math.max(0,Math.min(1,(value-a[origin])/(b[origin]-a[origin])));
    return a[target]+fraction*(b[target]-a[target]);
  }
  function scrollSyncActive(){
    return !themeScrollRestore&&!restoringWorkspace&&!returningHistory&&!resultNavigationBusy&&scrollSyncEnabled&&activePath&&selectedMode==='split';
  }
  function mappedPaneTop(info,origin,top){
    const targetMaximum=origin==='editor'?Math.max(0,ui.preview.scrollHeight-ui.preview.clientHeight):
      Math.max(0,info.height-info.clientHeight);
    const inset=16;
    // Do not jump to the opposite end just because the shorter pane has
    // reached its scroll limit. The remaining source lines may correspond
    // to several full screens of rendered attachments.
    // Map viewport tops rather than applying a discontinuous top=0
    // override. Both axes start at (0,0); the first segment interpolates
    // continuously even when a very tall attachment opens the document.
    const points=[{editor:0,preview:0}];
    for(const point of scrollAnchors(info).slice(1)){
      const x=Math.max(0,point.editor-inset),y=Math.max(0,point.preview-inset);
      const last=points.at(-1);
      if(x>last.editor&&y>last.preview)points.push({editor:x,preview:y});
    }
    const next=mappedScroll(points,origin,Math.max(0,top));
    return Math.max(0,Math.min(targetMaximum,next));
  }
  function writeSyncedTop(target,top){
    const current=target==='editor'?editor.cm.getScrollInfo().top:ui.preview.scrollTop;
    if(Math.abs(current-top)<.5)return;
    scrollSyncLock=true;
    scrollSyncEcho[target]=top;
    if(target==='editor')editor.cm.scrollTo(null,top);
    else ui.preview.scrollTop=top;
    scrollSyncEcho[target]=target==='editor'?editor.cm.getScrollInfo().top:ui.preview.scrollTop;
    requestAnimationFrame(()=>{scrollSyncLock=false;});
  }
  function synchronizeScroll(origin) {
    if(!scrollSyncActive())return;
    const top=origin==='editor'?editor.cm.getScrollInfo().top:ui.preview.scrollTop;
    const echo=scrollSyncEcho[origin];scrollSyncEcho[origin]=null;
    if(scrollSyncLock||echo!==null&&Math.abs(top-echo)<1)return;
    // Scrolls triggered by caret-preserving preview refresh are not user input.
    if(previewPosition?.manual)return;
    if(origin==='preview'&&previewPosition&&!previewPosition.userMoved)return;
    const info=editor.cm.getScrollInfo();
    writeSyncedTop(origin==='editor'?'preview':'editor',mappedPaneTop(info,origin,top));
  }
  // At the editor's bottom, the remaining attachment content has no
  // equivalent editor scrollbar travel. Transfer ordinary vertical wheel
  // movement to the preview at a 1:1 pixel rate. On reversing direction,
  // consume the extra preview travel before moving the source again.
  // Leave native editor scrolling, horizontal wheels and zoom gestures alone.
  editor.cm.getWrapperElement().addEventListener('wheel',event=>{
    if(!scrollSyncActive()||event.defaultPrevented||event.ctrlKey||event.metaKey||
       event.shiftKey||event.altKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const info=editor.cm.getScrollInfo();
    const maxEditor=Math.max(0,info.height-info.clientHeight);
    if(maxEditor-info.top>1)return;
    const maxPreview=Math.max(0,ui.preview.scrollHeight-ui.preview.clientHeight);
    const current=ui.preview.scrollTop;
    const boundary=mappedPaneTop(info,'editor',info.top);
    const unit=event.deltaMode===1?editor.cm.defaultTextHeight():
      event.deltaMode===2?ui.preview.clientHeight:1;
    const delta=event.deltaY*unit;
    if(delta>0&&current>=maxPreview-1||delta<0&&current<=boundary+1)return;
    const next=delta>0?Math.min(maxPreview,current+delta):Math.max(boundary,current+delta);
    if(Math.abs(next-current)<.5)return;
    event.preventDefault();event.stopPropagation();
    if(previewPosition)stopPreviewPositionTracking();
    writeSyncedTop('preview',next);
  },{passive:false,capture:true});
  // A single text click centers its line. Cancel the deferred action for
  // typing, double-click, dragging a selection or further scrolling.
  let clickCenterTimer=null;
  const cancelClickCenter=()=>{clearTimeout(clickCenterTimer);clickCenterTimer=null;};
  for(const pane of [editor.cm.getWrapperElement(),ui.preview]){
    for(const event of ['pointerdown','wheel','keydown','touchstart','dblclick'])
      pane.addEventListener(event,cancelClickCenter,{capture:true,passive:true});
  }
  // Keep a source line handle across redraws; use the rendered text near
  // the click to refine the mapped block's source line and column.
  function previewClickPosition(range){
    const cm=editor.cm;
    let block=range.startContainer.parentElement?.closest('[data-source-line]');
    while(block&&block.parentElement!==ui.preview)block=block.parentElement?.closest('[data-source-line]');
    if(!block)return null;
    const handle=syncSourceHandles.get(Number(block.dataset.sourceLine));
    const first=handle?cm.getLineNumber(handle):null;
    if(first==null)return null;
    let end=cm.lastLine()+1;
    for(let next=block.nextElementSibling;next;next=next.nextElementSibling){
      const h=syncSourceHandles.get(Number(next.dataset.sourceLine));
      const n=h?cm.getLineNumber(h):null;
      if(n!=null&&n>first){end=n;break;}
    }
    const prefix=range.cloneRange();prefix.selectNodeContents(block);
    prefix.setEnd(range.startContainer,range.startOffset);
    const breaks=block.matches('pre')?(prefix.toString().match(/\n/g)||[]).length+1:prefix.cloneContents().querySelectorAll('br').length;
    const node=range.startContainer,offset=range.startOffset;
    const word=node.data.slice(Math.max(0,offset-20),Math.min(node.length,offset+20));
    const localOffset=Math.min(offset,20);
    const guess=Math.min(end-1,first+breaks);
    let line=guess,ch=0;
    const candidates=[guess,...Array.from({length:Math.min(end-first,200)},(_,i)=>first+i).filter(n=>n!==guess)];
    if(word.trim()){
      for(const n of candidates){
        const raw=cm.getLine(n),at=raw.indexOf(word);
        if(at>=0){line=n;ch=at+localOffset;break;}
      }
    }
    return {path:activePath,handle:cm.getLineHandle(line),ch};
  }
  function revealPreviewClickInEditor(){
    const cm=editor.cm,target=lastPreviewClick;
    const line=target?.path===activePath&&target.handle?cm.getLineNumber(target.handle):null;
    if(line==null){lastPreviewClick=null;return false;}
    beginCenteredNavigation();
    const top=ui.preview.scrollTop,left=ui.preview.scrollLeft;
    const ch=Math.min(target.ch,cm.getLine(line).length);
    cm.focus();cm.setCursor(line,ch);centerEditorLine(line,ch);
    ui.preview.scrollTop=top;ui.preview.scrollLeft=left;
    return true;
  }
  function activateScrollEmbed(embed){
    if(activeScrollEmbed===embed)return;
    activeScrollEmbed?.classList.remove('wiki-scroll-active');
    activeScrollEmbed=embed;
    activeScrollEmbed?.classList.add('wiki-scroll-active');
  }
  const scrollEmbedSelector='.wiki-inline-pdf-scroll,.wiki-structured-embed:has(.wiki-bases-viewer)';
  document.addEventListener('pointerdown',event=>{
    const embed=event.target.closest?.(scrollEmbedSelector);
    activateScrollEmbed(embed&&ui.preview.contains(embed)?embed:null);
  },true);
  // A native PDF object handles its own events, so disable its hit
  // testing until activated. Bases can route the inactive wheel directly.
  ui.preview.addEventListener('wheel',event=>{
    if(event.ctrlKey||event.metaKey||event.shiftKey||!event.deltaY||Math.abs(event.deltaX)>Math.abs(event.deltaY))return;
    const embed=event.target.closest?.('.wiki-structured-embed:has(.wiki-bases-viewer)');
    if(!embed)return;
    const scale=event.deltaMode===1?16:event.deltaMode===2?ui.preview.clientHeight:1;
    if(embed===activeScrollEmbed){
      const area=event.target.closest('.bases-table-scroll');
      if(!area)return;
      const next=Math.max(0,Math.min(area.scrollHeight-area.clientHeight,area.scrollTop+event.deltaY*scale));
      if(Math.abs(next-area.scrollTop)<.5)return;
      // Route the active wheel into the actual table, even when a sticky
      // header or a nested cell is under the pointer.
      event.preventDefault();
      area.scrollTop=next;
      return;
    }
    event.preventDefault();
    ui.preview.scrollTop+=event.deltaY*scale;
  },{capture:true,passive:false});
  editor.cm.getWrapperElement().addEventListener('pointerdown',()=>{lastPreviewClick=null;updateScrollSyncButton();},true);
  editor.cm.getWrapperElement().addEventListener('keydown',()=>{lastPreviewClick=null;updateScrollSyncButton();},true);
  function queueClickCenter(action){
    cancelClickCenter();
    if(!autojumpToggle.checked)return;
    const path=activePath,sequence=renderSequence,mode=selectedMode;
    clickCenterTimer=setTimeout(()=>{
      clickCenterTimer=null;
      if(!autojumpToggle.checked||activePath!==path||renderSequence!==sequence||selectedMode!==mode||document.querySelector('dialog[open]'))return;
      action();
    },250);
  }
  editor.cm.getWrapperElement().addEventListener('click',event=>{
    if(!activePath||event.button!==0||event.detail!==1||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||
       !event.target.closest('.CodeMirror-code')||editor.cm.somethingSelected())return;
    const pos=editor.cm.getCursor();
    queueClickCenter(()=>{
      if(editor.cm.somethingSelected()||CodeMirror.cmpPos(pos,editor.cm.getCursor())!==0)return;
      beginCenteredNavigation();centerEditorLine(pos.line,pos.ch);syncCenteredMatch('editor',pos);
    });
  });
  ui.preview.addEventListener('click',event=>{
    if(!activePath||event.button!==0||event.detail!==1||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey||
       event.target.closest('a,button,input,label,select,textarea,summary,svg,math,img,video,audio,iframe,.wiki-structured-embed,.wiki-task-checkbox')||
       !window.getSelection()?.isCollapsed)return;
    let range=document.caretRangeFromPoint?.(event.clientX,event.clientY);
    if(!range&&document.caretPositionFromPoint){
      const pos=document.caretPositionFromPoint(event.clientX,event.clientY);
      if(pos){range=document.createRange();range.setStart(pos.offsetNode,pos.offset);range.collapse(true);}
    }
    if(!range||range.startContainer.nodeType!==Node.TEXT_NODE||!ui.preview.contains(range.startContainer))return;
    const rect=range.getBoundingClientRect();
    if(!rect.height||event.clientY<rect.top-2||event.clientY>rect.bottom+2)return;
    const target=previewClickPosition(range);
    lastPreviewClick=target;updateScrollSyncButton();
    queueClickCenter(()=>{
      if(!window.getSelection()?.isCollapsed||!range.startContainer.isConnected)return;
      beginCenteredNavigation();
      // A preview Autojump in split mode also establishes the editing
      // position at the end of the matched source line. Do not steal
      // focus or scroll the editor when Scroll sync is disabled.
      if(selectedMode==='split'&&target?.path===activePath&&target.handle){
        const cm=editor.cm,line=cm.getLineNumber(target.handle);
        if(line!=null){
          const pos={line,ch:cm.getLine(line).length};
          cm.setSelection(pos,pos,{scroll:false});
        }
      }
      centerPreviewRect(range.getBoundingClientRect());
      syncCenteredMatch('preview',range.getBoundingClientRect());
    });
  });
  editor.cm.on('scroll',()=>synchronizeScroll('editor'));
  ui.preview.addEventListener('scroll',()=>synchronizeScroll('preview'),{passive:true});
  $('scroll-sync-toggle').addEventListener('click',()=>{
    if($('scroll-sync-toggle').disabled)return;
    cancelManualPreviewRestore();
    scrollSyncEcho.editor=scrollSyncEcho.preview=null;
    // Changing the control must not count as either pane being scrolled.
    // Freeze both exact positions across focus, CSS and button layout updates.
    const editorTop=editor.cm.getScrollInfo().top;
    const previewTop=ui.preview.scrollTop;
    scrollSyncLock=true;
    scrollSyncEnabled=!scrollSyncEnabled;
    safeStore('local-wiki-scroll-sync',scrollSyncEnabled?'on':'off');
    updateScrollSyncButton();
    requestAnimationFrame(()=>{
      editor.cm.scrollTo(null,editorTop);
      ui.preview.scrollTop=previewTop;
      requestAnimationFrame(()=>{scrollSyncLock=false;});
    });
  });
  function revealCaretInPreview(){
    if(!activePath)return;
    beginCenteredNavigation();
    const cm=editor.cm,info=cm.getScrollInfo(),line=cm.getCursor().line;
    // Keep the source and caret where they are. Unlike continuous sync,
    // explicit navigation may open the folded callout or YAML properties
    // containing the caret, but must leave other disclosures untouched.
    const block=previewBlockAtLine(line);
    if(block?.matches('details.obsidian-callout,details.obsidian-properties')){
      block.open=true;
      // Measure after opening, otherwise the collapsed geometry maps the
      // source body into the following block. Reveal the summary even for
      // a disclosure taller than the viewport.
      centerPreviewElement(block.querySelector(':scope > summary')||block);
      return;
    }
    const points=scrollAnchors(info);
    const y=cm.heightAtLine(line,'local');
    const source=block?syncSourceHandles.get(Number(block.dataset.sourceLine)):null;
    if(source&&cm.getLineNumber(source)===line&&block.getBoundingClientRect().height<=ui.preview.clientHeight){
      centerPreviewElement(block);return;
    }
    const top=points.length>2?mappedScroll(points,'editor',y)-ui.preview.clientHeight*NAVIGATION_VIEWPORT_FRACTION:
      ui.preview.scrollTop;
    writeSyncedTop('preview',Math.max(0,Math.min(ui.preview.scrollHeight-ui.preview.clientHeight,top)));
  }
  function setView(mode) {
    if(mode!==selectedMode){themeScrollRestore=null;cancelManualPreviewRestore();scrollSyncEcho.editor=scrollSyncEcho.preview=null;}
    if(!restoringWorkspace&&workspaceReady&&mode!==selectedMode)persistWorkspace();
    if((mode==='preview'&&noteFind.active==='editor')||(mode==='edit'&&noteFind.active==='preview'))noteFind.close(false);
    selectedMode = mode; ui.grid.dataset.layout = mode;
    pluginHost?.emit('view:changed',{view:mode});
    for (const button of document.querySelectorAll('.view-switch button[data-view]')) {
      const active=button.dataset.view===mode;
      button.classList.toggle('active',active);
      button.setAttribute('aria-pressed',String(active));
    }
    closePreviewExportMenu();
    updateScrollSyncButton();
    applyDisplaySettings();
    redrawDirty();
  }
  function setSideTab(tab) {
    if(tab!==currentSideTab())clearArmedResult();
    for (const b of document.querySelectorAll('[data-side]')) b.classList.toggle('active', b.dataset.side === tab);
    for (const id of ['files','search','links','toc']) $(`side-${id}`).hidden = id !== tab;
    if (tab === 'toc') buildToc();
    if (tab === 'links') { buildOutlinks(); void doBacklinks(); }
    if (tab !== 'files') hideTreeDelete();
  }
  function clearArmedResult(){
    if(!armedResult)return;
    armedResult.classList.remove('result-armed');
    armedResult.removeAttribute('aria-pressed');
    armedResult=null;
  }
  function addResult(parent,path,detail,action){
    const row=document.createElement('button');row.type='button';row.className='result-item';
    const label=document.createElement('strong');label.textContent=path;
    const info=document.createElement('span');info.className='snippet';info.textContent=detail;
    const arrow=document.createElement('span');arrow.className='result-open-arrow';
    arrow.textContent='→';arrow.setAttribute('aria-hidden','true');
    row.append(label,info,arrow);
    row.addEventListener('click',async()=>{
      if(resultNavigationBusy||returningHistory)return;
      const external=action.destination()!==activePath;
      if(external&&armedResult===row){
        resultNavigationBusy=true;
        try{await action.open();}
        finally{resultNavigationBusy=false;updateHistoryButtons();}
        return;
      }
      clearArmedResult();
      if(external){
        armedResult=row;row.classList.add('result-armed');row.setAttribute('aria-pressed','true');
      }
      // A local occurrence can be revealed without opening any other note.
      if(action.locate)await action.locate();
    });
    row.title='Click to locate or select. Click again to open another note.';
    parent.append(row);
  }
  function buildOutlinks() {
    const area=$('outlinks-results');
    const outgoing=activePath?wikiIndex.outgoing(activePath,editor.getValue()):[];
    const signature=JSON.stringify([activePath,outgoing]);
    if(area.dataset.signature===signature&&area.childElementCount===outgoing.length)return;
    area.dataset.signature=signature;
    if(area.contains(armedResult))clearArmedResult();
    area.replaceChildren();
    for(const link of outgoing){
      addResult(area,link.target,'Line '+link.line+' · '+link.label,{
        destination:()=>link.target,
        locate:()=>goToLinkOccurrence(link),
        open:async()=>{if(await navigateTo(link.target))jumpToHeading(window.LocalWikiNavigation.splitTarget(link.href).anchor);}
      });
    }
  }
  function buildToc() {
    const target = $('toc'); target.replaceChildren();
    if (!activePath) { target.textContent = 'Open a note.'; return; }
    const headings = Array.from(ui.preview.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    if (!headings.length) { target.textContent = 'No headings in this note.'; return; }
    // Resolve heading positions once, in document order. The old lastLine
    // variable changed *on each click*, so navigating backwards could move
    // the source cursor to the wrong occurrence (or nowhere).
    const lines = editor.getValue().split('\n'), positions = [];
    let fence=null;
    for (let i=0;i<lines.length;i++) {
      const line=lines[i],mark=/^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (mark) {
        if (!fence) fence={char:mark[1][0],length:mark[1].length};
        else if(mark[1][0]===fence.char && mark[1].length>=fence.length) fence=null;
        continue;
      }
      if(fence) continue;
      const atx=/^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/.exec(line);
      if (atx) {
        positions.push({line:i,depth:atx[1].length,
          slug:window.LocalWikiNavigation.headingSlug(atx[2].replace(/[ \t]+#+[ \t]*$/,''))});
        continue;
      }
      if(i>0 && /^ {0,3}(=+|-+)[ \t]*$/.test(line) && lines[i-1].trim()) {
        positions.push({line:i-1,depth:line.trim()[0]==='='?1:2,
          slug:window.LocalWikiNavigation.headingSlug(lines[i-1])});
      }
    }
    const used=new Set();
    headings.forEach((h,index)=>{
      const depth=Number(h.tagName.slice(1));
      const slug=window.LocalWikiNavigation.headingSlug(h.textContent);
      const position=positions.findIndex((p,i)=>!used.has(i)&&p.depth===depth&&p.slug===slug);
      if(position>=0)used.add(position);
      const sourceLine=position>=0?positions[position].line:null;
      const button=document.createElement('button');button.className='toc-item';button.type='button';
      button.style.paddingLeft=`${8+(depth-1)*10}px`;
      button.textContent=h.textContent.trim();
      button.addEventListener('click',()=>{
        beginCenteredNavigation();
        // TOC navigation preserves the active layout. Preview-only scrolls
        // the reader; editor-only positions the caret; split updates both.
        if(selectedMode!=='edit')
          centerPreviewElement(h);
        if(selectedMode!=='preview'){
          if(sourceLine!==null){
            const ch=lines[sourceLine].search(/\S/);
            editor.cm.setCursor(sourceLine,Math.max(0,ch));
            editor.focus();
            centerEditorLine(sourceLine,0);
          } else {
            notice('This heading is generated by Markdown and has no exact source line.');
          }
        }
      });
      target.append(button);
    });
  }
  async function ensureIndex() {
    if (wikiIndex.isReady()) return true;
    if (indexPromise) return indexPromise;
    if (bridge.getMode() === 'none') { notice('Open a wiki folder first.', 'error'); return false; }
    const status = $('fulltext-status');
    indexPromise = wikiIndex.rebuild((done, total) => {
      status.textContent = `Indexing local wiki: ${done} / ${total} files…`;
    }).then(result => {
      if (result.stale) return false;
      status.textContent = `Ready: ${result.indexed} of ${result.total} files. The index is kept in browser memory only.`;
      return true;
    }).catch(err => {
      status.textContent = `Indexing failed: ${err.message}`;
      return false;
    }).finally(() => { indexPromise = null; });
    return indexPromise;
  }
  // Search results respect the user's view. In preview, locate a visible
  // occurrence without opening the editor; in edit/split navigate the source.
  function highlightPreviewQuery(query,line) {
    cancelManualPreviewRestore();
    ui.preview.querySelectorAll('mark.wiki-search-hit').forEach(mark => {
      mark.replaceWith(document.createTextNode(mark.textContent));
    });
    ui.preview.normalize();
    const term = String(query || '').trim().split(/\s+/)[0];
    if (!term) return false;
    const block=Number.isInteger(line)?previewBlockAtLine(line-1):null;
    const walker = document.createTreeWalker(block||ui.preview, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.parentElement || node.parentElement.closest('svg,script,style,.preview-placeholder')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode())) {
      const at = node.textContent.toLocaleLowerCase('cs').indexOf(term.toLocaleLowerCase('cs'));
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + term.length);
      const mark = document.createElement('mark'); mark.className = 'wiki-search-hit';
      range.surroundContents(mark);
      centerPreviewElement(mark);
      return true;
    }
    return false;
  }
  function previewBlockAtLine(line){
    let best=null,bestLine=-1;
    for(const block of ui.preview.querySelectorAll(':scope > [data-source-line]')){
      const handle=syncSourceHandles.get(Number(block.dataset.sourceLine));
      const n=handle?editor.cm.getLineNumber(handle):null;
      if(n!=null&&n<=line&&n>=bestLine){best=block;bestLine=n;}
    }
    return best;
  }
  async function openResult(path, line, query = '') {
    const opened = path===activePath||await navigateTo(path);
    if (!opened || activePath !== path) return;
    beginCenteredNavigation();
    if (selectedMode === 'preview') {
      if (!highlightPreviewQuery(query,line)) {
        centerPreviewElement(previewBlockAtLine(line-1));
        notice('The note is open in preview, but the exact term was not found in rendered Markdown (it may occur only in source syntax).');
      }
      return;
    }
    if (Number.isInteger(line)) {
      editor.cm.setCursor(Math.max(0, line - 1), 0);
      editor.focus();
      centerEditorLine(line-1,0);
    }
    if(selectedMode==='split'&&query&&!highlightPreviewQuery(query,line))
      centerPreviewElement(previewBlockAtLine(line-1));
  }
  async function doFulltext() {
    const query = $('fulltext-query').value.trim();
    if (!query) { $('fulltext-status').textContent = 'Enter a search term.'; return; }
    $('fulltext-run').disabled = true;
    try {
      if (!await ensureIndex()) return;
      const results = wikiIndex.search(query, 100);
      const area=$('fulltext-results');clearArmedResult();area.replaceChildren();
      for(const hit of results)addResult(area,`${hit.path}:${hit.line}`,hit.snippet,{
        destination:()=>hit.path,
        locate:()=>hit.path===activePath?openResult(hit.path,hit.line,query):undefined,
        open:()=>openResult(hit.path,hit.line,query)
      });
      // The results count already says '0 matches'; keep the panel clean.
      $('fulltext-status').textContent = `${results.length} matches (up to 3 per file, maximum 100 results).`;
    } finally { $('fulltext-run').disabled = false; }
  }
  function highlightLinkInPreview(link) {
    cancelManualPreviewRestore();
    ui.preview.querySelectorAll('a.wiki-link-location').forEach(a=>a.classList.remove('wiki-link-location'));
    const matches=Array.from(ui.preview.querySelectorAll('a')).filter(a=>
      findDoc(a.getAttribute('href')||'') === link.target);
    const found = matches[link.ordinal] || matches.find(a=>a.textContent.trim() === link.label);
    if (!found) return false;
    found.classList.add('wiki-link-location');
    centerPreviewElement(found);
    return true;
  }
  async function goToLinkOccurrence(link) {
    // Out-links locate the link in this note. In-links first open the source
    // note, then jump to the specific occurrence, even if it is repeated.
    if (!link || !bridge.hasFile(link.path)) return;
    const opened=link.path === activePath || await navigateTo(link.path);
    if (!opened || activePath !== link.path) return;
    beginCenteredNavigation();
    if (selectedMode !== 'preview') {
      const line=Math.max(0,link.line-1), ch=Math.max(0,link.column);
      editor.cm.setCursor(line,ch);
      editor.focus();
      centerEditorLine(line,ch);
    }
    if (selectedMode !== 'edit' && !highlightLinkInPreview(link)) {
      centerPreviewElement(previewBlockAtLine(link.line-1));
      notice('The source link is at line '+link.line+'; it has no rendered anchor in the preview.');
    }
  }
  async function doBacklinks() {
    const path=activePath;
    const area=$('backlinks-results');
    if(!path){area.replaceChildren();return;}
    if(backlinksForPath===path)return;
    const request=++backlinkRequest;
    if(area.contains(armedResult))clearArmedResult();
    area.replaceChildren();
    backlinksForPath = path;
    try {
      if (!await ensureIndex() || path !== activePath || request !== backlinkRequest) {
        if (backlinksForPath === path) backlinksForPath = null;
        return;
      }
      const refs = wikiIndex.incoming(path);
      refs.forEach(link=>addResult(area,link.path,'Line '+link.line+' · '+link.label,{
        destination:()=>link.path,
        locate:()=>link.path===activePath?goToLinkOccurrence(link):undefined,
        open:()=>goToLinkOccurrence(link)
      }));
    } catch (error) {
      if (request === backlinkRequest) {
        backlinksForPath = null; notice('Backlink lookup failed: '+error.message,'error');
      }
    }
  }
  document.querySelectorAll('[data-side]').forEach(b => b.addEventListener('click', () => setSideTab(b.dataset.side)));
  $('fulltext-run').addEventListener('click', () => void doFulltext());
  $('fulltext-query').addEventListener('keydown', e => { if (e.key === 'Enter') void doFulltext(); });
  // Remember the last folder automatically, but never prompt for permission
  // during page load. Chrome remains in full control of the permission grant.
  const recent = window.LocalWikiRecent;
  function captureWorkspace(){
    if(!workspacePositions||workspacePositions.path!==activePath)
      workspacePositions={path:activePath,editorTop:0,editorLeft:0,previewTop:0};
    const pos=workspacePositions;
    if(selectedMode!=='preview'){
      const scroll=editor.cm.getScrollInfo();
      pos.editorTop=scroll.top;pos.editorLeft=scroll.left;
    }
    if(selectedMode!=='edit')pos.previewTop=ui.preview.scrollTop;
    const cursor=editor.cm.getCursor();
    return {
      version:1,path:activePath,layout:selectedMode,readOnly:bridge.getMode()==='readonly',
      cursor:{line:cursor.line,ch:cursor.ch},editorTop:pos.editorTop,editorLeft:pos.editorLeft,
      previewTop:pos.previewTop,expanded:[...expanded],selectedFolder,lastTreeSelection,
      filter:ui.search.value,treeTop:ui.tree.scrollTop,
      side:document.querySelector('[data-side].active')?.dataset.side||'files'
    };
  }
  function persistWorkspace(){
    if(!workspaceReady||restoringWorkspace||!bridge.getRootHandle())return;
    if(operations.isBusy()&&operations.currentOperation()!=='save')return;
    const state=captureWorkspace(),serialized=JSON.stringify(state);
    if(serialized===workspaceSnapshot)return;
    recent.saveWorkspace(state);workspaceSnapshot=serialized;
  }
  function validScroll(value){return Number.isFinite(value)?Math.max(0,value):0;}
  async function restoreWorkspace(state){
    if(!state||state.version!==1){await openIndexIfPresent();return;}
    restoringWorkspace=true;
    try{
      if(['edit','split','preview'].includes(state.layout))setView(state.layout);
      if(Array.isArray(state.expanded)){
        expanded=new Set(state.expanded.filter(p=>typeof p==='string').slice(0,20000));expanded.add('');
      }
      if(typeof state.filter==='string')ui.search.value=state.filter;
      let opened=false;
      if(typeof state.path==='string'&&bridge.hasFile(state.path))
        opened=await selectFile(state.path);
      if(!opened&&state.path!==null)await openIndexIfPresent();
      if(typeof state.selectedFolder==='string')selectedFolder=state.selectedFolder;
      // Older versions persisted an attachment path after closing its modal.
      // Do not restore that stale selection instead of the active note.
      if(typeof state.lastTreeSelection==='string'&&!bridge.hasAsset(state.lastTreeSelection))
        lastTreeSelection=state.lastTreeSelection;
      renderTree();
      if(['files','search','links','toc'].includes(state.side))setSideTab(state.side);
      // Restore only the original document's offsets, never apply them to
      // the fallback index note if the original was deleted or moved.
      if(opened&&activePath===state.path){
        workspacePositions={path:activePath,editorTop:validScroll(state.editorTop),
          editorLeft:validScroll(state.editorLeft),previewTop:validScroll(state.previewTop)};
        if(state.cursor&&Number.isInteger(state.cursor.line)&&Number.isInteger(state.cursor.ch))
          editor.cm.setCursor({line:Math.max(0,Math.min(editor.cm.lastLine(),state.cursor.line)),
            ch:Math.max(0,state.cursor.ch)});
        await new Promise(resolve=>requestAnimationFrame(()=>{
          editor.refresh();
          editor.cm.scrollTo(workspacePositions.editorLeft,workspacePositions.editorTop);
          ui.preview.scrollTop=workspacePositions.previewTop;
          ui.tree.scrollTop=validScroll(state.treeTop);
          requestAnimationFrame(resolve);
        }));
        // Late loading media may increase preview height. Reapply the saved
        // offset while it is still clamped, but stop as soon as the user acts.
        const target=workspacePositions.previewTop, path=activePath;
        if(selectedMode!=='edit'&&ui.preview.scrollTop+1<target){
          let stopped=false;
          const stop=()=>{stopped=true;observer.disconnect();
            for(const event of ['wheel','pointerdown','touchstart','keydown'])ui.preview.removeEventListener(event,stop);};
          const observer=new MutationObserver(()=>{
            if(stopped||activePath!==path||selectedMode==='edit'){stop();return;}
            scrollSyncLock=true;ui.preview.scrollTop=target;
            requestAnimationFrame(()=>{scrollSyncLock=false;});
            if(ui.preview.scrollTop+1>=target)stop();
          });
          observer.observe(ui.preview,{subtree:true,childList:true,attributes:true,attributeFilter:['src','style','width','height']});
          for(const event of ['wheel','pointerdown','touchstart','keydown'])ui.preview.addEventListener(event,stop,{once:true});
          setTimeout(stop,4000);
        }
      }else ui.tree.scrollTop=validScroll(state.treeTop);
    }finally{restoringWorkspace=false;}
  }
  // Save periodically during use as well as on normal page exit; no note
  // contents or unsaved editor buffers are copied into browser storage.
  setInterval(persistWorkspace,750);
  window.addEventListener('pagehide',persistWorkspace);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)persistWorkspace();});
  async function rememberCurrent() {
    const handle = bridge.getRootHandle();
    if (!handle) return;
    try {
      const result=await recent.remember(handle);
      workspaceReady=true;workspaceSnapshot='';persistWorkspace();
      if(result?.historyError)notice('Wiki remembered, but recent history could not be updated: '+result.historyError.message,'error');
    }catch(err){
      workspaceReady=false;
      notice('Wiki opened, but remembering it failed: '+err.message+' ('+err.name+'). Browser storage or permissions may prevent automatic reopening.','error');
    }
  }
  const recentMenu=$('recent-folder-options');
  const recentToggle=$('recent-folder-toggle');
  let recentMenuRequest=0;
  function closeRecentFolderMenu(){
    recentMenu.hidden=true;recentToggle.setAttribute('aria-expanded','false');
    recentMenuRequest++;
  }
  async function showRecentFolderMenu(){
    if(!recentMenu.hidden){closeRecentFolderMenu();return;}
    const request=++recentMenuRequest;
    recentMenu.hidden=false;
    recentToggle.setAttribute('aria-expanded','true');
    recentMenu.replaceChildren();
    const loading=document.createElement('button');
    loading.type='button';loading.disabled=true;loading.textContent='Loading recent folders…';
    recentMenu.append(loading);
    positionHeaderMenu(recentMenu,recentToggle);
    try {
      let folders=[];
      try{folders=await recent.recentFolders();}
      catch(error){if(!bridge.getRootHandle()&&!pendingWikiRestore)throw error;}
      const current=bridge.getRootHandle()||pendingWikiRestore?.handle;
      if(current){
        // A restored tab may predate the recent-folders list: surface the
        // current wiki immediately even if its history record is absent.
        let found=false;
        for(const item of folders){
          try{found=typeof current.isSameEntry==='function'
            ?await current.isSameEntry(item.handle):current.name===item.name;}
          catch(_){found=current.name===item.name;}
          if(found)break;
        }
        if(!found)folders.unshift({name:current.name||'Current wiki',handle:current});
      }
      if(request!==recentMenuRequest)return;
      recentMenu.replaceChildren();
      if(!folders.length) {
        const none=document.createElement('button');
        none.type='button';none.disabled=true;none.textContent='No recent wiki folders';
        recentMenu.append(none);return;
      }
      for(const {name,handle} of folders){
        const item=document.createElement('button');
        item.type='button';item.setAttribute('role','menuitem');
        let alreadyOpen=false;
        if(current){
          try{alreadyOpen=typeof current.isSameEntry==='function'
            ?await current.isSameEntry(handle):current===handle;}
          catch(_){alreadyOpen=current===handle;}
        }
        item.textContent=name;
        item.title=alreadyOpen?name+' · already open':name;
        if(alreadyOpen)item.setAttribute('aria-current','true');
        item.addEventListener('click',async()=>{
          closeRecentFolderMenu();
          // Reloading the current wiki is intentional: the read-only toggle
          // may have changed since it was opened, so reuse the same handle
          // while requesting the currently selected permission mode.
          if(!confirmDiscard() || operations.isBusy())return;
          persistWorkspace();
          try {
            // Ask again if the browser revoked a previous folder grant.
            const pending=pendingWikiRestore;
            let state=null;
            if(pending){
              try{if(handle===pending.handle||await handle.isSameEntry?.(pending.handle))state=pending.state;}catch(_){}
            }
            const readOnly=state?.readOnly===true||ui.readonlyToggle.checked;
            const writable=!readOnly && await recent.ensurePermission(handle,true);
            const readable=writable || await recent.ensurePermission(handle,true,true);
            if(!readable){
              notice('Access to this wiki folder was not granted.','error');return;
            }
            if(!beginOperation('open'))return;
            let opened=false;
            try{
              applyOpen(await bridge.openExisting(handle,showScanProgress,!writable));
              opened=true;
            } finally {endOperation('open');}
            if(opened){
              pendingWikiRestore=null;
              await restoreWorkspace(state);
              await rememberCurrent();
            }
          }catch(error){
            notice('Cannot open recent wiki: '+error.message,'error');
          }
        });
        recentMenu.append(item);
      }
    }catch(error){
      if(request!==recentMenuRequest)return;
      recentMenu.replaceChildren();
      const message=document.createElement('button');
      message.type='button';message.disabled=true;message.textContent='Folder history unavailable';
      message.title=error.message;recentMenu.append(message);
    }finally{
      if(request===recentMenuRequest)positionHeaderMenu(recentMenu,recentToggle);
    }
  }
  // Follow the anchor during horizontal scroll, closing only when it is
  // clipped. This also handles keyboard focus that reveals a toolbar item.
  function updateHeaderMenus(){
    const bounds=document.querySelector('header.topbar').getBoundingClientRect();
    for(const [menu,anchor,close] of [
      [$('preview-export-options'),$('preview-export-toggle'),closePreviewExportMenu],
      [recentMenu,recentToggle,closeRecentFolderMenu]
    ]){
      if(menu.hidden)continue;
      const rect=anchor.getBoundingClientRect();
      if(rect.left<bounds.left-1||rect.right>bounds.right+1)close();
      else positionHeaderMenu(menu,anchor);
    }
  }
  // A real, always-visible overflow thumb for each whole toolbar, even
  // when the platform hides its native overlay scrollbars. Native scroll,
  // focus reveal and keyboard movement continue to use the same surface.
  function bindToolbarScroll(bar,track){
    const slider=track.querySelector('input');
    let frame=0;
    function update(){
      frame=0;
      const max=Math.max(0,bar.scrollWidth-bar.clientWidth);
      track.hidden=max<=1;
      slider.max=String(max);
      slider.value=String(Math.min(max,Math.max(0,bar.scrollLeft)));
      if(max>1){
        const width=track.clientWidth;
        slider.style.setProperty('--toolbar-scroll-thumb',Math.min(width,Math.max(24,width*bar.clientWidth/bar.scrollWidth))+'px');
        slider.setAttribute('aria-valuetext',Math.round(100*bar.scrollLeft/max)+'%');
      }
    }
    function queue(){if(!frame)frame=requestAnimationFrame(update);}
    slider.addEventListener('input',()=>{bar.scrollLeft=Number(slider.value);});
    bar.addEventListener('scroll',queue,{passive:true});
    window.addEventListener('resize',queue,{passive:true});
    if(window.ResizeObserver){
      const observer=new ResizeObserver(queue);
      observer.observe(bar);
      for(const child of bar.children)observer.observe(child);
    }
    const observer=new MutationObserver(queue);
    observer.observe(bar,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','class','style']});
    document.fonts?.ready.then(queue);
    queue();
  }
  bindToolbarScroll(document.querySelector('header.topbar'),$('topbar-scroll-track'));
  bindToolbarScroll(document.querySelector('.main-area>.format-toolbar'),$('format-scroll-track'));
  document.querySelector('header.topbar').addEventListener('scroll',updateHeaderMenus,{passive:true});
  window.addEventListener('resize',updateHeaderMenus,{passive:true});
  recentToggle.addEventListener('click',()=>void showRecentFolderMenu());
  recentMenu.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();closeRecentFolderMenu();recentToggle.focus();}
  });
  document.addEventListener('pointerdown',event=>{
    if(!event.target.closest('.wiki-folder-picker'))closeRecentFolderMenu();
  });
  async function restoreQuietly() {
    try {
      const handle = await recent.restoreHandle();
      if (!handle || bridge.getMode() !== 'none' || operations.isBusy()) return;
      const state=recent.readWorkspace();
      pendingWikiRestore={handle,state};
      const writable = state?.readOnly!==true && await recent.ensurePermission(handle, false);
      const readable = writable || await recent.ensurePermission(handle, false, true);
      if (!readable) {
        ui.readonlyToggle.checked=state?.readOnly===true;
        notice('The previous wiki is remembered. Use the recent-wiki dropdown to renew access and restore your workspace.');
        return;
      }
      if (!beginOperation('restore')) return;
      try { applyOpen(await bridge.openExisting(handle, showScanProgress, !writable)); }
      finally { endOperation('restore'); }
      pendingWikiRestore=null;
      await restoreWorkspace(state);
      await rememberCurrent();
    } catch (err) {
      notice('Automatic reopening of your wiki failed: ' + err.message, 'error');
    }
  }
  void restoreQuietly();
  ui.open.addEventListener('click', async () => {
    if (!confirmDiscard()) return;
    persistWorkspace();
    if(!beginOperation('open'))return;
    let opened=false,state=null;
    try {
      const result=await bridge.openWritable(showScanProgress, ui.readonlyToggle.checked);
      if(pendingWikiRestore){
        try{if(await bridge.getRootHandle()?.isSameEntry?.(pendingWikiRestore.handle))state=pendingWikiRestore.state;}catch(_){}
      }
      applyOpen(result);opened=true;pendingWikiRestore=null;
    } catch (err) {
      if (err.name !== 'AbortError') notice(`Could not open folder: ${err.message}`, 'error');
    } finally { endOperation('open'); }
    if(opened){await restoreWorkspace(state);await rememberCurrent();}
  });
  // Input fallback is retained only for browsers without File System Access API.
  ui.picker.addEventListener('change', () => {
    if (operations.isBusy()) { ui.picker.value = ''; return; }
    try { applyOpen(bridge.openReadOnly(ui.picker.files)); void openIndexIfPresent(); }
    catch (err) { notice(err.message, 'error'); }
    ui.picker.value = '';
  });
  ui.refresh.addEventListener('click', async () => {
    if (!confirmDiscard()) return;
    persistWorkspace();
    if(!beginOperation('refresh'))return;
    const old = activePath;
    let refreshed = false;
    try { applyOpen(await bridge.refresh(showScanProgress), { preserveTree: true }); refreshed = true; }
    catch (err) { notice(`Refresh failed: ${err.message}`, 'error'); }
    finally { endOperation('refresh'); }
    if (refreshed && old && bridge.hasFile(old)) await selectFile(old);
    else if (refreshed) await openIndexIfPresent();
  });
  // Mode switches do not submit an unfinished name merely by taking
  // pointer focus. Re-clicking a creation button starts a fresh draft.
  for(const button of document.querySelectorAll('.file-actions > button'))
    button.addEventListener('mousedown',event=>{
      if(event.button===0&&inlineDraft?.input===document.activeElement)event.preventDefault();
    });
  $('rename-file').addEventListener('click', event => {
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return;
    moveEnabled = !moveEnabled;
    draggedPath = null; draggedKind=null; clearDragHighlights();
    if(event.detail>0)event.currentTarget.blur();
    updateMoveModeUI(); renderTree();
    notice(moveEnabled
      ? 'Move mode enabled. Drag notes or attachments onto a folder. Unsaved edits and collisions still block moves.'
      : 'Move mode disabled. File dragging is off.');
  });
  $('new-file').addEventListener('click', () => startDraft('file'));
  $('new-folder').addEventListener('click', () => startDraft('directory'));
  editor.onChange(() => {
    queueMicrotask(()=>pluginHost?.emit('note:changed',{path:activePath,revision:pluginRevision}));
    lastPreviewClick=null;updateScrollSyncButton();
    redrawDirty();
    if (!activePath && bridge.getMode()==='readwrite' && !operations.isBusy() &&
        editor.getValue().length>0) {
      void createQuickNote();
    } else scheduleRender();
  });
  editor.cm.on('cursorActivity',updateSourceStats);
  document.querySelectorAll('[data-format]').forEach(button => button.addEventListener('click', () => editor.format(button.dataset.format)));
  // Local vault chooser for image, media, PDF, Canvas, Base and draw.io
  // toolbar buttons. Paths originate only from the scanned local file tree.
  const assetDialog=$('toolbar-asset-dialog');
  const assetSearch=$('toolbar-asset-search');
  const assetResults=$('toolbar-asset-results');
  let assetKind=null;
  const assetLabels={image:'images',video:'videos',audio:'audio files',
    pdf:'PDF documents',canvas:'JSON Canvas boards',base:'Obsidian Bases',drawio:'draw.io diagrams'};
  function renderAssetChoices() {
    const query=assetSearch.value.trim().toLocaleLowerCase();
    assetResults.replaceChildren();
    if (!assetKind) return;
    const all=bridge.getAssetPaths().filter(path=>types.kind(path)===assetKind);
    const matches=all.filter(path=>path.toLocaleLowerCase().includes(query)).sort((a,b)=>a.localeCompare(b));
    for (const path of matches.slice(0,160)) {
      const button=document.createElement('button');
      button.type='button';button.setAttribute('role','option');
      button.textContent=path;button.title='Insert '+path+' into the current Markdown note';
      button.addEventListener('click',()=>{
        if(insertAttachment(path)) assetDialog.close();
      });
      assetResults.append(button);
    }
    if (!matches.length) {
      const p=document.createElement('p');
      p.className='toolbar-asset-empty';
      p.textContent=all.length
        ? 'No matching '+assetLabels[assetKind]+'. Try another name or path.'
        : 'No '+assetLabels[assetKind]+' found in this wiki. Add a supported file to your local folder first.';
      assetResults.append(p);
    } else if (matches.length>160) {
      const p=document.createElement('p');
      p.className='toolbar-asset-empty';
      p.textContent='Showing the first 160 files. Narrow the search to find more.';
      assetResults.append(p);
    }
  }
  document.querySelectorAll('.format-toolbar [data-asset-kind]').forEach(button=>{
    button.addEventListener('click',()=>{
      if (!activePath || bridge.getMode()!=='readwrite' || operations.isBusy()) return;
      assetKind=button.dataset.assetKind;
      assetSearch.value='';
      $('toolbar-asset-title').textContent='Insert '+(assetLabels[assetKind]||'attachment');
      renderAssetChoices();
      assetDialog.showModal();
      assetSearch.focus();
    });
  });
  assetSearch.addEventListener('input',renderAssetChoices);
  $('toolbar-asset-close').addEventListener('click',()=>assetDialog.close());
  assetDialog.addEventListener('close',()=>{assetKind=null;});
  ui.search.addEventListener('input', renderTree);
  $('expand-all').addEventListener('click', () => setExpandedAll(true));
  $('collapse-all').addEventListener('click', () => setExpandedAll(false));
  function isCaretRevealAction(){
    return Boolean(activePath)&&selectedMode==='split'&&!scrollSyncEnabled;
  }
  // In one-shot reveal mode this is an editor command, not a layout
  // switch. Prevent the mouse press from blurring the visible caret.
  $('view-split').addEventListener('mousedown',event=>{
    if(event.button===0&&isCaretRevealAction()){
      event.preventDefault();
      cancelClickCenter();
    }
  });
  document.querySelectorAll('.view-switch button[data-view]').forEach(b => b.addEventListener('click', () => {
    if(b.dataset.view==='split'&&selectedMode==='split'&&!scrollSyncEnabled){
      if(isCaretRevealAction()){
        cancelClickCenter();
        if(revealPreviewClickInEditor())return;
        const cm=editor.cm,scroll=cm.getScrollInfo();
        // Restore actual input focus even if CodeMirror still reports its
        // cached focus flag as true during the button's pointer event.
        cm.focus();
        cm.scrollTo(scroll.left,scroll.top);
        revealCaretInPreview();
      }
      return;
    }
    setView(b.dataset.view);
  }));
  async function saveCurrent(automatic = false, force = false) {
    if (!activePath && editor.getValue()) return createQuickNote();
    if (!activePath || !isDirty()) return true;
    if (bridge.getMode() !== 'readwrite' || operations.isBusy()) return false;
    const path = activePath, savedText = editor.getValue();
    // Do not retry a failed autosave forever: the user must make another edit
    // or explicitly press Save. Manual save always remains available.
    if (automatic && !force && autosaveBlocked?.path === path && autosaveBlocked.text === savedText) return false;
    if (!beginOperation('save')) return false;
    // Capture write context before awaiting; later edits remain dirty.
    const expected = fingerprint, bom = hasBOM, eol = lineEnding;
    try {
      const result = await bridge.write(path, (bom ? '\uFEFF' : '') + savedText.replace(/\n/g, eol), expected);
      autosaveBlocked = null;
      if (activePath === path) {
        originalText = savedText;
        fingerprint = result.fingerprint;
        wikiIndex.update(path, savedText);
        pluginHost?.emit('note:saved',{path});
        // Autosave must be quiet; manual Save retains immediate feedback.
        if (!automatic) {
          notice(editor.getValue() === savedText
            ? `Saved to original file: ${path}`
            : `Saved an earlier version of ${path}. Newer edits still need saving.`, 'success');
        }
      }
      return activePath === path && editor.getValue() === savedText;
    } catch (err) {
      autosaveBlocked = { path, text: savedText };
      notice(`${automatic ? 'Autosave' : 'Save'} blocked: ${err.message} The text remains in the editor.`, 'error');
      return false;
    } finally { endOperation('save'); }
  }
  ui.save.addEventListener('click', () => { void saveCurrent(false); });
  setInterval(() => { void saveCurrent(true); }, AUTOSAVE_INTERVAL_MS);
  ui.preview.addEventListener('click', evt => {
    const a = evt.target.closest('a');
    if (!a || !ui.preview.contains(a)) return;
    const href = a.getAttribute('href') || '';
    const parsed = window.LocalWikiNavigation.splitTarget(href);
    const doc = findDoc(href);
    const attachment = resolveAttachment(parsed.path || href, activePath, Boolean(parsed.isWiki));
    if (doc) {
      evt.preventDefault();
      // Do not scroll if switching documents was cancelled due to unsaved text.
      void navigateTo(doc).then(opened => { if (opened) jumpToHeading(parsed.anchor); });
      return;
    }
    if (attachment) { evt.preventDefault(); void showAttachment(attachment); return; }
    if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
      evt.preventDefault(); window.open(href, '_blank', 'noopener,noreferrer'); return;
    }
    evt.preventDefault(); notice(`Cannot open link: ${href} (file not found in the wiki).`, 'error');
  });
  document.addEventListener('keydown',evt=>{
    if(document.querySelector('dialog[open]'))return;
    if(evt.key==='Escape'&&noteFind.active){evt.preventDefault();evt.stopPropagation();noteFind.close();return;}
    if((evt.ctrlKey||evt.metaKey)&&!evt.altKey&&evt.key.toLowerCase()==='f'&&activePath){
      evt.preventDefault();evt.stopPropagation();
      const target=evt.target;
      const kind=selectedMode==='preview'?'preview':selectedMode==='edit'?'editor':target.closest?.('.edit-pane')?'editor':target.closest?.('.preview-pane')?'preview':noteFind.lastPane;
      noteFind.open(kind);
    }else if(noteFind.active&&(evt.key==='F3'||((evt.ctrlKey||evt.metaKey)&&evt.key.toLowerCase()==='g'))){
      evt.preventDefault();evt.stopPropagation();noteFind.step(evt.shiftKey?-1:1);
    }
  },true);
  document.addEventListener('keydown', evt => {
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 'n') {
      evt.preventDefault(); if (!$('new-file').disabled) $('new-file').click();
    }
    if ((evt.ctrlKey || evt.metaKey) && evt.key.toLowerCase() === 's') {
      evt.preventDefault(); if (!ui.save.disabled) ui.save.click();
    }
  });
  window.addEventListener('beforeunload', evt => { persistWorkspace(); if (isDirty()) { evt.preventDefault(); evt.returnValue = ''; } });
  $('diag-api').textContent = `${location.protocol} · ${typeof window.showDirectoryPicker === 'function' ? 'File System API ✓' : 'File System API unavailable'}`;
  setView(selectedMode);
  updateHistoryButtons();
  updateRerenderUI();

  // Renderer diagnostics stay accessible even in the complete offline release.

  // Diagnostics reflect actual loaded UMD objects, not the existence of placeholder files.
  $('renderer-check').addEventListener('click', () => {
    const status = window.LocalWikiDiagrams.capabilities();
    const details = $('renderer-details'); details.replaceChildren();
    const items = [
      ['Markdown (marked)', !!window.marked],
      ['Math (KaTeX)', !!(window.katex && window.LocalWikiMathStyles)],
      ['Mermaid diagrams', status.mermaid],
      ['ABC music notation', status.abc]
    ];
    for (const [name, available] of items) {
      const row = document.createElement('p'); row.className = 'renderer-detail';
      row.textContent = `${available ? '✓' : '✕'} ${name}: ${available ? 'ready' : 'library missing'}`;
      details.appendChild(row);
    }
    const dialog = $('renderer-dialog');
    const ready = items.every(([,available])=>available);
    $('renderer-repair-tools').hidden = ready;
    $('renderer-ready-note').hidden = !ready;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open','');
  });
  // This exercises genuine UMD runtime behavior; a present script tag is not enough.
  $('renderer-smoke').addEventListener('click', async () => {
    const button = $('renderer-smoke');
    const output = $('renderer-smoke-result');
    if (button.disabled) return;
    button.disabled = true;
    output.textContent = 'Running local diagram and notation rendering test…';
    try {
      const result = await window.LocalWikiRendererSmoke.run();
      const symbols = { ok: '✓', missing: '–', failed: '✕' };
      output.replaceChildren();
      for (const [label, status] of [['Mermaid', result.mermaid], ['ABCjs', result.abc]]) {
        const row = document.createElement('p');
        row.textContent = `${symbols[status.status]} ${label}: ${status.message}`;
        output.appendChild(row);
      }
    } catch (error) { output.textContent = `Test failed: ${error.message}`; }
    finally { button.disabled = false; }
  });
  $('renderer-close').addEventListener('click', () => {
    const dialog = $('renderer-dialog');
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  });

  // Optional, explicit, one-time download; normal wiki browsing never uses the network.
  $('renderer-install').addEventListener('click', async () => {
    const btn = $('renderer-install');
    const status = $('renderer-install-status');
    if (btn.disabled) return;
    btn.disabled = true;
    status.textContent = 'Select the application folder containing index.html, not your wiki.';
    try {
      const result = await window.LocalWikiRendererInstaller.install({
        onProgress: message => { status.textContent = message; }
      });
      if (result.installed.length) {
        status.textContent = `Installed: ${result.installed.join(', ')}. Reload the page (Ctrl+R) to load the libraries. Internet access is no longer required.`;
        notice('Libraries were installed next to the application. Reload to use them offline.', 'success');
      } else status.textContent = 'Both libraries are bundled. If rendering is missing, reload the page.';
    } catch (err) {
      status.textContent = `Renderer installation failed: ${err.message || err}. Writes were limited to the selected application folder.`;
      notice('Renderer installation did not complete. Open Renderers for details.', 'error');
    } finally { btn.disabled = false; }
  });

  // Alternative to CDN/CORS downloads: choose already downloaded official
  // distribution files. No network access and no changes to wiki documents.
  const vendorFilesInput = $('renderer-local-files');
  const vendorFilesButton = $('renderer-install-local');
  vendorFilesInput.addEventListener('change', () => {
    const count = vendorFilesInput.files?.length || 0;
    vendorFilesButton.disabled = count === 0;
    $('renderer-install-status').textContent = count
      ? `Selected ${count} files. Click Install selected JS offline and choose the application folder, not your wiki.`
      : 'No files selected.';
  });
  vendorFilesButton.addEventListener('click', async () => {
    if (vendorFilesButton.disabled) return;
    const status = $('renderer-install-status');
    vendorFilesButton.disabled = true;
    try {
      const result = await window.LocalWikiRendererInstaller.installFromFiles({
        files: vendorFilesInput.files,
        onProgress: message => { status.textContent = message; }
      });
      status.textContent = result.installed.length
        ? `Libraries ${result.installed.join(', ')} saved. Reload the page (Ctrl+R). Internet is no longer needed.`
        : 'Libraries were already installed and verified; nothing was overwritten.';
      notice('Local renderer import completed.', 'success');
    } catch (error) {
      status.textContent = `Import did not complete: ${error?.message || error}`;
      notice('Renderer import failed. Wiki source files remain unchanged.', 'error');
    } finally { vendorFilesButton.disabled = !(vendorFilesInput.files?.length); }
  });

  $('diagnostics-export').addEventListener('click', () => {
    const report = window.LocalWikiDiagnostics.collect({
      mode: bridge.getMode(),
      count: bridge.getFilePaths().length,
      dirty: isDirty(),
      busy: operations.isBusy(),
      indexed: wikiIndex.indexedCount()
    });
    window.LocalWikiDiagnostics.download(report);
    notice('Diagnostic JSON is ready to download. No wiki content or filenames are included.', 'success');
  });

  function pluginContext(){
    return {wikiName:bridge.getTree().name,mode:bridge.getMode(),path:activePath,dirty:isDirty(),
      writable:Boolean(activePath)&&bridge.getMode()==='readwrite'&&!operations.isBusy()&&!editor.cm.getOption('readOnly'),
      busy:operations.isBusy(),hasSelection:editor.cm.somethingSelected(),theme:document.documentElement.dataset.theme,view:selectedMode};
  }
  function pluginNote(){return activePath?{path:activePath,text:editor.getValue(),revision:pluginRevision,dirty:isDirty()}:null;}
  function requestPluginPreview(){
    if(!pluginHost||pluginFrame||!lastPluginPreviewNote)return;
    if(!pluginHost.hasPreviewRenderers()){
      if(hadPluginPreview){hadPluginPreview=false;buildToc();noteFind.refreshPreview();}
      return;
    }
    pluginFrame=requestAnimationFrame(()=>{
      pluginFrame=0;const note=lastPluginPreviewNote;if(!note||note.path!==activePath)return;
      hadPluginPreview=true;
      void pluginHost.renderPreview(ui.preview,note,{format:'preview'}).then(()=>{if(note===lastPluginPreviewNote){buildToc();noteFind.refreshPreview();}});
    });
  }
  try{
    let storage;try{storage=localStorage;}catch(_){}
    pluginHost=window.LocalWikiPlugins.createHost({catalog:window.LocalWikiPluginCatalog||[],
      baseURL:new URL('assets/plugins/',document.baseURI).href,storage,storageKey:window.LocalWikiScope.storageKey,
      adapter:{getContext:pluginContext,getActiveNote:pluginNote,listNotes:()=>bridge.getFilePaths(),listAttachments:()=>bridge.getAssetPaths(),
        readNote:async path=>path===activePath?pluginNote():{path,text:(await bridge.read(path)).text,revision:null,dirty:false},
        readAttachment:path=>bridge.readAsset(path),notify:notice,requestPreview:requestPluginPreview,
        editorSnapshot:()=>{const note=pluginNote();return note?{...note,selection:{from:editor.cm.indexFromPos(editor.cm.getCursor('from')),to:editor.cm.indexFromPos(editor.cm.getCursor('to')),text:editor.cm.getSelection()}}:null;},
        edit:(kind,text,snapshot)=>{
          if(typeof text!=='string'||!snapshot||!pluginContext().writable)throw new Error('The active note is not writable.');
          if(snapshot.path!==activePath||snapshot.revision!==pluginRevision||snapshot.text!==editor.getValue())throw new Error('The note changed after the plugin snapshot. Retry the command.');
          const from=kind==='text'?0:snapshot.selection?.from,to=kind==='text'?editor.getValue().length:snapshot.selection?.to;
          if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<from||to>editor.getValue().length)throw new Error('Invalid plugin selection.');
          editor.cm.operation(()=>editor.cm.replaceRange(text,editor.cm.posFromIndex(from),editor.cm.posFromIndex(to),'+plugin'));editor.focus();
        }},onError:error=>notice('Plugin '+error.id+': '+error.message,'error')});
    pluginUI=window.LocalWikiPluginUI.mount({host:pluginHost,button:$('plugins-toggle'),menu:$('plugins-menu'),dialog:$('plugins-dialog'),list:$('plugins-list'),notice});
    void pluginHost.start();
    window.addEventListener('pagehide',event=>{if(!event.persisted){pluginHost.dispose();pluginUI.dispose();}});
  }catch(error){$('plugins-toggle').disabled=true;console.error('Plugin host:',error);}
  window.LocalWikiDebug = { bridge, editor, operations, wikiIndex, selectFile, renderPreview, findDoc, setSideTab, createNew, renameActive, showMoveDialog, updateMoveModeUI, pluginHost }; // For reproducible offline smoke tests.
})();
