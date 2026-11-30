/* Offline PDF compositor. Chromium paints the same self-contained preview into
 * high-resolution page images; pdf-lib assembles pages and real link annotations.
 * Attached PDFs are copied as original pages, retaining their vectors and size.
 * No print dialog, server, CDN, or source-file modification is involved. */
(function(global){
  'use strict';
  const scriptUrl=document.currentScript?.src||document.baseURI;
  const PAGE={width:210*96/25.4,height:297*96/25.4,margin:12*96/25.4};
  const PT=.75,BLEED=3,MAX_PAGES=400,MAX_BYTES=192*1024*1024;
  let loading,fontkitLoading;
  async function textEngine(){
    if(global.fontkit)return global.fontkit;
    if(!fontkitLoading)fontkitLoading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL('../vendor/fontkit/fontkit.umd.min.js',scriptUrl).href;
      script.onload=()=>global.fontkit?resolve(global.fontkit):reject(new Error('PDF text engine is unavailable.'));
      script.onerror=()=>reject(new Error('Bundled PDF text engine could not load.'));
      document.head.append(script);
    }).catch(error=>{fontkitLoading=null;throw error;});
    return fontkitLoading;
  }
  async function library(){
    if(global.PDFLib)return global.PDFLib;
    if(!loading)loading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL('../vendor/pdf-lib/dist/pdf-lib.min.js',scriptUrl).href;
      script.onload=()=>global.PDFLib?resolve(global.PDFLib):reject(new Error('PDF writer is unavailable.'));
      script.onerror=()=>reject(new Error('Bundled PDF writer could not load.'));
      document.head.append(script);
    }).catch(error=>{loading=null;throw error;});
    return loading;
  }
  const LAYOUT=`
    html,body{margin:0!important;padding:0!important;width:100%!important;overflow:visible!important;}
    .wiki-export-preview{display:flow-root!important;box-sizing:border-box!important;width:100%!important;
      max-width:100%!important;padding:0!important;margin:0!important;
      --export-media-scale:1!important;--export-diagram-growth:1!important;}
    .wiki-export-preview > :is(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,section,div,nav,details){
      width:auto!important;max-width:100%!important;min-width:0!important;height:auto!important;}
    .wiki-export-preview :is(pre,pre code){white-space:pre-wrap!important;overflow-wrap:anywhere!important;overflow:visible!important;}
    /* The custom PDF renderer uses a screen viewport, not @media print.
       Match or exceed the screen table selector specificity. Otherwise a
       Markdown table stays display:block with a native vertical scrollbar. */
    .wiki-export-preview table:not(.bases-table):not(.canvas-node *){
      display:table!important;width:fit-content!important;max-width:100%!important;
      min-width:0!important;table-layout:auto!important;overflow:visible!important;
      margin:1em auto!important;
    }
    .wiki-export-preview[data-centered="false"] table:not(.bases-table):not(.canvas-node *){margin-left:0!important;margin-right:auto!important;}
    .wiki-export-preview .bases-table{display:table!important;width:100%!important;min-width:0!important;max-width:100%!important;table-layout:fixed!important;overflow:visible!important;margin:0!important;}
    /* Every row owns its complete bottom border, even at a page break.
       Do not print the live scroll viewport's redundant rounded frame. */
    .wiki-export-preview table:not(.canvas-node *) {
      box-sizing:border-box!important;border-collapse:separate!important;border-spacing:0!important;
      border:0!important;border-radius:0!important;box-shadow:none!important;
    }
    .wiki-export-preview table:not(.canvas-node *) :is(th,td) {
      box-sizing:border-box!important;border:0!important;
      border-left:1px solid var(--export-frame-line,#d9dde2)!important;
      border-bottom:1px solid var(--export-frame-line,#d9dde2)!important;
      box-shadow:none!important;border-radius:0!important;transform:none!important;
    }
    .wiki-export-preview table:not(.canvas-node *) :is(th,td):last-child {
      border-right:1px solid var(--export-frame-line,#d9dde2)!important;
    }
    .wiki-export-preview table:not(.canvas-node *) > :first-child > tr:first-child > :is(th,td),
    .wiki-export-preview table:not(.canvas-node *) > thead > tr:first-child > :is(th,td) {
      border-top:1px solid var(--export-frame-line,#d9dde2)!important;
    }
    .wiki-export-preview :is(.wiki-export-structured:has(.bases-table),.wiki-bases-viewer,.bases-table-scroll) {
      border:0!important;border-radius:0!important;padding:0!important;box-shadow:none!important;
      background:transparent!important;
    }
    .wiki-export-preview .wiki-export-structured:has(.bases-table) {
      display:flow-root!important;margin-block:1.15em!important;
    }
    .wiki-export-preview :is(table,.wiki-export-structured:has(.bases-table)) + :is(ul,ol,p,h1,h2,h3,h4,h5,h6,blockquote,.obsidian-callout,section) {
      margin-top:1em!important;
    }
    .wiki-export-preview :is(table,thead,tbody,tfoot,tr,th,td):not(.canvas-node *){
      height:auto!important;min-height:0!important;max-height:none!important;position:static!important;overflow:visible!important;
    }
    .wiki-export-preview :is(th,td):not(.canvas-node *){
      min-width:0!important;width:auto!important;max-width:none!important;
      overflow-wrap:anywhere!important;word-break:break-word!important;white-space:normal!important;
    }
    .wiki-export-preview :is(th,td) :is(span,a,code,strong,em):not(.canvas-node *){
      width:auto!important;min-width:0!important;max-width:100%!important;
      white-space:normal!important;overflow-wrap:anywhere!important;word-break:break-word!important;
    }
    .wiki-export-preview thead:not(.canvas-node *){display:table-header-group!important;}
    .wiki-export-preview tbody:not(.canvas-node *){display:table-row-group!important;}
    .wiki-export-preview tfoot:not(.canvas-node *){display:table-footer-group!important;}
    .wiki-export-preview tr:not(.canvas-node *){display:table-row!important;}
    .wiki-export-preview :is(th,td):not(.canvas-node *){display:table-cell!important;}
    .wiki-export-preview :is(.bases-table-scroll,.wiki-bases-viewer){
      display:block!important;box-sizing:border-box!important;width:100%!important;min-width:0!important;max-width:100%!important;
      overflow:visible!important;height:auto!important;min-height:0!important;max-height:none!important;
      --export-base-overflow:visible;
    }
    .wiki-export-preview:not([data-centered="false"]) math[display="block"]:not(.katex-mathml math){text-align:center!important;margin-inline:auto!important;}
    .wiki-export-preview[data-centered="false"] :is(.katex-display,.katex-display > .katex){text-align:left!important;margin-left:0!important;margin-right:auto!important;}
    .wiki-export-preview :is(.wiki-export-original-pdf,.page-break-after){break-after:page;}
    .wiki-export-original-pdf{display:block!important;box-sizing:border-box!important;height:0!important;min-height:0!important;max-height:0!important;margin:0!important;padding:0!important;border:0!important;overflow:hidden!important;}
    .wiki-export-preview > :first-child{margin-top:0!important;}
  `;
  function decode(data){return Uint8Array.from(atob(data.slice(data.indexOf(',')+1)),c=>c.charCodeAt(0));}
  function rectOf(el,root){
    const r=el.getBoundingClientRect(),base=root.getBoundingClientRect();
    return {x:r.left-base.left,y:r.top-base.top,width:r.width,height:r.height};
  }
  // Protect text baselines, table rows and complete figures whenever they fit.
  // Oversized text blocks flow across pages; ordinary figures stay together.
  function intervals(root,height){
    const result=[],ink=[],rows=[],doc=root.ownerDocument,base=root.getBoundingClientRect();
    const visible=el=>{
      const css=doc.defaultView.getComputedStyle(el);
      return css.display!=='none'&&css.visibility==='visible'&&css.opacity!=='0'&&el.getClientRects().length;
    };
    const add=(top,bottom,protect=true)=>{
      if(bottom<=top)return;
      ink.push([top,bottom]);
      if(protect&&bottom-top<height)result.push([top,bottom]);
    };
    const walker=doc.createTreeWalker(root,4);
    while(walker.nextNode()){
      const node=walker.currentNode;
      if(!node.textContent.trim()||node.parentElement.closest('svg,math,style,.wiki-pdf-media-slot,.katex-mathml')||!visible(node.parentElement))continue;
      const range=doc.createRange();range.selectNodeContents(node);
      for(const r of range.getClientRects())if(r.width>0&&r.height>0)
        add(r.top-base.top,r.bottom-base.top);
    }
    // Inline code's painted background includes padding/borders outside
    // the text Range. Protect each actual line fragment, not just its glyphs.
    for(const el of root.querySelectorAll('code:not(pre code),kbd,samp,mark')){
      if(el.closest('.wiki-pdf-media-slot,.canvas-node')||!visible(el))continue;
      for(const r of el.getClientRects())if(r.width>0&&r.height>0)
        add(r.top-base.top,r.bottom-base.top);
    }
    for(const el of root.querySelectorAll('tr,h1,h2,h3,h4,h5,h6,img,svg,hr,math[display="block"],.wiki-export-math[data-math-display="true"],.wiki-export-static-graph,.MathJax_Display,.visualization,.wiki-export-structured,.wiki-attachment-embed,.wiki-export-image-frame,.wiki-pdf-media-slot,blockquote,.obsidian-callout')){
      if(el.parentElement.closest('.wiki-pdf-media-slot,.canvas-node')||!visible(el))continue;
      if(el.closest('svg')!==el&&el.closest('svg'))continue;
      const r=rectOf(el,root);
      // A long table's surrounding frame is not itself content; otherwise
      // its trailing padding could produce an empty note sheet before a PDF.
      if(el.matches('.wiki-export-structured')&&el.querySelector('.bases-table')){
        if(r.height>0&&r.height<height)result.push([r.y,r.y+r.height]);
      }else if(r.width>0)add(r.y,r.y+r.height);
      if(/^H[1-6]$/.test(el.tagName)&&el.nextElementSibling){
        const n=rectOf(el.nextElementSibling,root);
        const bottom=n.y+Math.min(n.height,parseFloat(doc.defaultView.getComputedStyle(el.nextElementSibling).lineHeight)*2||40);
        if(bottom-r.y<height)result.push([r.y,bottom]);
      }
    }
    for(const table of root.querySelectorAll('table')){
      if(table.closest('.wiki-pdf-media-slot,.canvas-node')||!visible(table))continue;
      for(const row of table.rows){
        if(!visible(row))continue;
        const r=rectOf(row,root);
        if(r.height>0)rows.push([r.y,r.y+r.height]);
      }
      const frame=table.closest('.wiki-export-structured')||table;
      const first=table.querySelector('tbody tr'),last=table.querySelector('tbody tr:last-child');
      const outer=rectOf(frame,root);
      if(first){const r=rectOf(first,root);if(r.y+r.height-outer.y<height)
        result.push([outer.y,r.y+r.height]);}
      if(last){const r=rectOf(last,root);if(outer.y+outer.height-r.y<height)
        result.push([r.y,outer.y+outer.height]);}
    }
    return {protectedRanges:result,ink,rows};
  }
  function chooseCut(start,end,protectedRanges,rows=[]){
    let cut=end;
    for(let pass=0;pass<protectedRanges.length+1;pass++){
      const previous=cut;
      for(const [top,bottom] of protectedRanges)
        if(top<cut-.1&&bottom>cut+.1&&top>start+.5)cut=Math.min(cut,top);
      if(cut===previous)break;
    }
    // Rows are hard boundaries. Never silently cut a cell in half.
    for(let pass=0;pass<=rows.length;pass++){
      const row=rows.find(([top,bottom])=>top<cut-.05&&bottom>cut+.05);
      if(!row)return cut;
      if(row[0]>start+.05){cut=row[0];continue;}
      if(row[1]<=end+.05)return Math.min(end,row[1]);
      throw new Error('A table row is taller than the available PDF page. Reduce its font size or shorten the cell text, then export again.');
    }
    throw new Error('Could not find a complete table-row boundary for PDF export.');
  }
  function linksAndTargets(root){
    const targets=new Map(),links=[];
    for(const el of root.querySelectorAll('[id],a[name]')){
      const name=el.id||el.getAttribute('name');
      if(name&&!targets.has(name))targets.set(name,rectOf(el,root));
    }
    const base=root.getBoundingClientRect();
    for(const el of root.querySelectorAll('a[href]')){
      const href=el.getAttribute('href');
      if(!/^(#|https?:\/\/|mailto:)/i.test(href))continue;
      const range=root.ownerDocument.createRange();range.selectNodeContents(el);
      const rects=Array.from(range.getClientRects());
      for(const r of rects.length?rects:el.getClientRects())if(r.width&&r.height)
        links.push({href,x:r.left-base.left,y:r.top-base.top,width:r.width,height:r.height});
    }
    return {targets,links};
  }
  function textGeometry(root){
    const doc=root.ownerDocument,base=root.getBoundingClientRect(),items=[];
    const walker=doc.createTreeWalker(root,4),range=doc.createRange();
    while(walker.nextNode()){
      const node=walker.currentNode,parent=node.parentElement;
      if(!node.textContent.trim()||parent.closest('style,script,.wiki-export-original-pdf,.katex-mathml'))continue;
      const css=doc.defaultView.getComputedStyle(parent);
      if(css.visibility!=='visible'||css.display==='none'||css.opacity==='0')continue;
      const clips=[];
      for(let el=parent;el&&el!==root;el=el.parentElement){
        const style=doc.defaultView.getComputedStyle(el);
        if(/hidden|clip|auto|scroll/.test(style.overflowX+' '+style.overflowY))clips.push(el.getBoundingClientRect());
      }
      let previous=null;
      function add(text,r){
        if(!text.trim()||r.width<.1||r.height<.1)return;
        // Do not expose text hidden outside the current diagram viewport/card.
        if(clips.some(c=>r.right<=c.left||r.left>=c.right||r.bottom<=c.top||r.top>=c.bottom))return;
        if(previous&&Math.abs(previous.y-(r.top-base.top))<.5&&
          r.left-base.left>=previous.x&&Math.abs(r.left-base.left-previous.x-previous.width)<2){
          previous.text+=text;previous.width=r.right-base.left-previous.x;return;
        }
        previous={text,x:r.left-base.left,y:r.top-base.top,width:r.width,height:r.height};items.push(previous);
      }
      for(const match of node.textContent.matchAll(/\S+\s*/gu)){
        range.setStart(node,match.index);range.setEnd(node,match.index+match[0].length);
        const rects=Array.from(range.getClientRects()).filter(r=>r.width&&r.height);
        if(rects.length===1){add(match[0].replace(/\s+/g,' '),rects[0]);continue;}
        let offset=match.index,run=null;
        for(const character of match[0]){
          range.setStart(node,offset);offset+=character.length;range.setEnd(node,offset);
          const r=range.getBoundingClientRect();
          if(run&&Math.abs(run.top-r.top)<.5&&r.left>=run.left-.5){run.text+=character;run.right=r.right;run.width=run.right-run.left;}
          else{if(run)add(run.text,run);run={text:character,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};}
        }
        if(run)add(run.text,run);
      }
    }
    return items;
  }
  async function addTextLayer(pdf,entries,items,lib){
    if(!items.length)return;
    const engine=await textEngine();pdf.registerFontkit(engine);
    const data=global.LocalWikiFontStyles?.match(/base64,([A-Za-z0-9+/=]+)/)?.[1];
    if(!data)throw new Error('Bundled font for searchable PDF text is missing.');
    const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    const font=await pdf.embedFont(bytes,{subset:true,features:{liga:false}});
    const supported=new Set(font.getCharacterSet()),metrics=engine.create(bytes);
    const ascent=metrics.ascent/metrics.unitsPerEm,descent=metrics.descent/metrics.unitsPerEm;
    for(const entry of entries){
      const key=entry.page.node.newFontDictionary(font.name,font.ref);
      const segments=[];
      if(entry.header)for(const item of items)if(item.y>=entry.header.y-.1&&item.y+item.height<=entry.header.y+entry.header.height+.1)
        segments.push({...item,y:entry.start-entry.headerHeight+item.y-entry.header.y});
      segments.push(...items.filter(item=>item.y+item.height/2>=entry.start-.1&&item.y+item.height/2<entry.end));
      for(const item of segments){
        const text=Array.from(item.text,c=>supported.has(c.codePointAt(0))?c:' ').join('');
        const width=font.widthOfTextAtSize(text,1);if(width<=0)continue;
        const size=item.height*PT/(ascent-descent);
        const x=(PAGE.margin+item.x)*PT;
        const y=(PAGE.height-PAGE.margin-entry.headerHeight-(item.y-entry.start)-item.height)*PT-descent*size;
        entry.page.pushOperators(lib.pushGraphicsState(),
          lib.PDFOperator.of('BDC',[lib.PDFName.of('Span'),pdf.context.obj({ActualText:lib.PDFHexString.fromText(item.text)})]),
          lib.beginText(),lib.setFontAndSize(key,size),lib.setTextRenderingMode(lib.TextRenderingMode.Invisible),
          lib.setTextMatrix(item.width*PT/(width*size),0,0,1,x,y),lib.showText(font.encodeText(text)),lib.endText(),
          lib.PDFOperator.of('EMC'),lib.popGraphicsState());
      }
    }
  }
  async function paint(doc,root,start,height,css,background,scale,visibleStart=start,visibleEnd=start+height){
    const width=PAGE.width-2*PAGE.margin;
    const copy=root.cloneNode(true);
    // Keep the identical normal-flow formatting context as measurement.
    // Absolutely positioning tables changes native table sizing and margins.
    // Translate the whole reading surface, not individual document blocks.
    copy.style.setProperty('position','relative','important');
    copy.style.setProperty('width',root.getBoundingClientRect().width+'px','important');
    copy.style.setProperty('height','auto','important');
    const sourceTables=[...root.querySelectorAll('table:not(.canvas-node *)')];
    const targetTables=[...copy.querySelectorAll('table:not(.canvas-node *)')];
    // Freeze the table's column and row geometry for foreignObject painting.
    // Font metric or automatic table sizing differences must not move any
    // painted row away from the pagination boundary measured in the iframe.
    sourceTables.forEach((table,index)=>{
      const target=targetTables[index];
      const rect=table.getBoundingClientRect();
      if(!target||!rect.width||!rect.height)return;
      const rows=[...table.rows];
      const first=rows.find(row=>row.cells.length&&[...row.cells].every(cell=>cell.colSpan===1));
      if(first&&rows.every(row=>row.cells.length===first.cells.length&&[...row.cells].every(cell=>cell.colSpan===1))){
        const group=doc.createElement('colgroup');
        for(const cell of first.cells){
          const col=doc.createElement('col');
          col.style.setProperty('width',cell.getBoundingClientRect().width+'px','important');
          group.append(col);
        }
        target.querySelectorAll(':scope > colgroup').forEach(el=>el.remove());
        target.prepend(group);
        target.style.setProperty('table-layout','fixed','important');
        target.style.setProperty('width',rect.width+'px','important');
      }
      rows.forEach((row,i)=>{
        const cloned=target.rows[i];
        if(!cloned)return;
        cloned.style.setProperty('height',row.getBoundingClientRect().height+'px','important');
        [...row.cells].forEach((cell,j)=>{
          if(cloned.cells[j])cloned.cells[j].style.setProperty('height',cell.getBoundingClientRect().height+'px','important');
        });
      });
    });
    const slots=root.querySelectorAll('.wiki-pdf-media-slot'),copies=copy.querySelectorAll('.wiki-pdf-media-slot');
    slots.forEach((slot,index)=>{
      const r=rectOf(slot,root);
      if(r.y>=visibleEnd-.1||r.y+r.height<=visibleStart+.1)copies[index].style.setProperty('visibility','hidden','important');
    });
    copy.style.setProperty('transform','translateY('+(-start)+'px)','important');
    copy.style.setProperty('transform-origin','top left','important');
    const wrapper=doc.createElement('div');
    wrapper.setAttribute('xmlns','http://www.w3.org/1999/xhtml');
    // A constant viewport prevents vh/media-query/container layout from changing
    // between measurement and the painting of a short page fragment.
    const viewportHeight=doc.defaultView.innerHeight||1200;
    wrapper.style.cssText='display:flow-root;width:'+root.getBoundingClientRect().width+'px;height:'+viewportHeight+'px;overflow:hidden;background:'+background;
    const style=doc.createElement('style');style.textContent=css;wrapper.append(style,copy);
    const xml=new XMLSerializer().serializeToString(wrapper);
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+viewportHeight+'">'+
      '<foreignObject width="100%" height="100%">'+xml+'</foreignObject></svg>';
    const img=new Image();
    // A data URL keeps foreignObject canvas output origin-clean on file:// too.
    img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
    await img.decode();
    const canvas=document.createElement('canvas');
    canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
    const context=canvas.getContext('2d',{alpha:false});
    context.fillStyle=background;context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(img,0,0,width,height,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    canvas.width=0;canvas.height=0;
    if(!blob)throw new Error('PDF page could not be rendered.');
    return new Uint8Array(await blob.arrayBuffer());
  }
  function addLinks(pdf,entries,geometry,lib){
    const {PDFName,PDFString}=lib;
    const locate=y=>entries.find(e=>e.kind==='note'&&y>=e.start-.001&&y<e.end-.001);
    for(const link of geometry.links){
      for(const entry of entries){
        if(entry.kind!=='note'||link.y+link.height<=entry.start||link.y>=entry.end)continue;
        const top=Math.max(link.y,entry.start),bottom=Math.min(link.y+link.height,entry.end);
        const left=Math.max(0,link.x),right=Math.min(PAGE.width-2*PAGE.margin,link.x+link.width);
        if(right<=left)continue;
        const annotation={Type:'Annot',Subtype:'Link',Border:[0,0,0],
          F:4,Rect:[(PAGE.margin+left)*PT,(PAGE.height-PAGE.margin-entry.headerHeight-(bottom-entry.start))*PT,
            (PAGE.margin+right)*PT,(PAGE.height-PAGE.margin-entry.headerHeight-(top-entry.start))*PT]};
        if(link.href.startsWith('#')){
          let id;try{id=decodeURIComponent(link.href.slice(1));}catch(_){id=link.href.slice(1);}
          const target=geometry.targets.get(id),destination=target&&locate(target.y);
          if(!destination)continue;
          annotation.Dest=[destination.page.ref,PDFName.of('XYZ'),(PAGE.margin+Math.max(0,target.x))*PT,
            (PAGE.height-PAGE.margin-destination.headerHeight-(target.y-destination.start))*PT,0];
        }else annotation.A={S:'URI',URI:PDFString.of(link.href)};
        entry.page.node.addAnnot(pdf.context.register(pdf.context.obj(annotation)));
      }
    }
  }
  function repairCopiedLinks(source,pages,lib){
    const {PDFName,PDFArray,PDFDict,PDFString,PDFHexString,PDFNumber}=lib;
    const key=PDFName.of;
    function named(name){
      const old=source.catalog.lookupMaybe(key('Dests'),PDFDict);
      const direct=old?.lookup(key(name));
      if(direct)return direct instanceof PDFDict?direct.lookup(key('D')):direct;
      const names=source.catalog.lookupMaybe(key('Names'),PDFDict);
      function walk(tree){
        if(!tree)return;
        const pairs=tree.lookupMaybe(key('Names'),PDFArray);
        for(let i=0;i<(pairs?.size()||0);i+=2){
          if(pairs.lookup(i).decodeText()===name){
            const value=pairs.lookup(i+1);return value instanceof PDFDict?value.lookup(key('D')):value;
          }
        }
        const kids=tree.lookupMaybe(key('Kids'),PDFArray);
        for(let i=0;i<(kids?.size()||0);i++){const found=walk(kids.lookup(i));if(found)return found;}
      }
      return walk(names?.lookupMaybe(key('Dests'),PDFDict));
    }
    function remap(value){
      if(value instanceof PDFName||value instanceof PDFString||value instanceof PDFHexString)value=named(value.decodeText());
      if(!(value instanceof PDFArray))return;
      const ref=value.get(0),index=ref instanceof PDFNumber?ref.asNumber():
        source.getPages().findIndex(page=>page.ref.toString()===ref.toString());
      if(index<0||!pages[index])return;
      const dest=pages[index].doc.context.obj([]);dest.push(pages[index].ref);
      for(let j=1;j<value.size();j++)dest.push(value.get(j));
      return dest;
    }
    source.getPages().forEach((original,index)=>{
      const from=original.node.Annots(),to=pages[index].node.Annots();
      for(let i=0;i<(from?.size()||0);i++){
        const src=source.context.lookup(from.get(i)),copy=pages[index].doc.context.lookup(to.get(i));
        const direct=src.lookup(key('Dest'));
        if(direct){const dest=remap(direct);if(dest)copy.set(key('Dest'),dest);}
        const action=src.lookupMaybe(key('A'),PDFDict);
        if(action?.get(key('S'))?.toString()==='/GoTo'){
          const dest=remap(action.lookup(key('D')));
          if(dest)copy.lookup(key('A')).set(key('D'),dest);
        }
      }
    });
  }
  async function build(html,{title='Wiki preview',scale=3,onProgress=()=>{}}={}){
    const lib=await library();
    const frame=document.createElement('iframe');
    frame.setAttribute('aria-hidden','true');frame.tabIndex=-1;
    frame.style.cssText='position:fixed;left:-300vw;top:0;border:0;pointer-events:none;width:'+
      (PAGE.width-2*PAGE.margin)+'px;height:1200px;';
    document.body.append(frame);
    try{
      const doc=frame.contentDocument;doc.open();doc.write(html);doc.close();
      const style=doc.createElement('style');style.textContent=LAYOUT;doc.head.append(style);
      const root=doc.querySelector('.wiki-export-preview');
      if(!root)throw new Error('Rendered document is missing.');
      await Promise.all(Array.from(doc.fonts).filter(face=>/Lato|Roboto Mono/.test(face.family)).map(face=>face.load()));
      await doc.fonts.ready;
      await Promise.all(Array.from(doc.images).map(img=>img.decode().catch(()=>{})));
      const contentHeight=PAGE.height-2*PAGE.margin;
      for(const math of root.querySelectorAll('.wiki-export-math[data-math-display="true"]')){
        const art=math.querySelector('.katex-html'),rect=art?.getBoundingClientRect();
        if(!rect)continue;
        const ratio=Math.min(1,(PAGE.width-2*PAGE.margin)/Math.max(1,rect.width),contentHeight/Math.max(1,rect.height));
        if(ratio<1)math.style.setProperty('font-size',parseFloat(doc.defaultView.getComputedStyle(math).fontSize)*ratio+'px','important');
      }
      for(const math of root.querySelectorAll('math[display="block"]:not(.katex-mathml math)')){
        const children=Array.from(math.children).map(child=>child.getBoundingClientRect());
        const width=children.length?Math.max(...children.map(r=>r.right))-Math.min(...children.map(r=>r.left)):0;
        const ratio=Math.min(1,(PAGE.width-2*PAGE.margin)/Math.max(1,width),contentHeight/Math.max(1,math.getBoundingClientRect().height));
        if(ratio<1)math.style.setProperty('font-size',parseFloat(doc.defaultView.getComputedStyle(math).fontSize)*ratio+'px','important');
      }
      // Freeze responsive artwork before measuring complete, atomic figures.
      // They remain in normal flow, moving to the next page only if needed.
      for(const camera of root.querySelectorAll('.wiki-export-camera')){
        const css=doc.defaultView.getComputedStyle(camera.parentElement);
        const available=camera.parentElement.clientWidth-(parseFloat(css.paddingLeft)||0)-(parseFloat(css.paddingRight)||0);
        const width=+camera.dataset.cameraWidth,height=+camera.dataset.cameraHeight;
        const ratio=Math.min(1,available/width);
        camera.style.setProperty('width',width*ratio+'px','important');
        camera.style.setProperty('height',height*ratio+'px','important');
        // Scale the frozen viewport, not just its board: the frame, grid,
        // crop, pan, zoom and font sizes all retain their relative positions.
        const viewport=camera.querySelector(':scope > .wiki-export-camera-viewport');
        if(viewport)viewport.style.setProperty('transform','scale('+ratio+')','important');
        else camera.firstElementChild.style.setProperty('transform','scale('+ratio+') '+camera.dataset.cameraTransform,'important');
      }
      for(const graph of root.querySelectorAll('.wiki-export-static-graph')){
        const board=graph.querySelector('.wiki-export-board,.canvas-board');
        if(board&&!graph.classList.contains('wiki-export-camera'))
          board.style.setProperty('transform',doc.defaultView.getComputedStyle(board).transform,'important');
        const r=graph.getBoundingClientRect();
        graph.style.setProperty('width',r.width+'px','important');
        graph.style.setProperty('height',r.height+'px','important');
        graph.style.setProperty('aspect-ratio','auto','important');
      }
      for(const art of root.querySelectorAll('.visualization > svg,.wiki-drawio-viewer > svg,.wiki-export-image-frame > img,.wiki-attachment-embed > img')){
        const r=art.getBoundingClientRect();
        if(r.width&&r.height){art.style.setProperty('width',r.width+'px','important');art.style.setProperty('height',r.height+'px','important');}
      }
      const mediaSelector='.wiki-export-structured,.wiki-attachment-embed,.wiki-export-image-frame,.visualization';
      const media=Array.from(root.querySelectorAll(mediaSelector)).filter(el=>
        !el.querySelector('.bases-table,.wiki-export-original-pdf')&&!el.parentElement.closest(mediaSelector));
      for(let el of media){
        const heading=el.previousElementSibling;
        if(heading&&/^H[1-6]$/.test(heading.tagName)){
          const figure=doc.createElement('div');figure.className='wiki-pdf-figure';
          figure.style.cssText='display:flow-root!important;width:100%!important;';
          heading.before(figure);figure.append(heading,el);
          heading.style.setProperty('margin-top','0','important');el=figure;
        }
        const slot=doc.createElement('div');slot.className='wiki-pdf-media-slot';
        el.before(slot);slot.append(el);
        slot.style.cssText='position:relative!important;width:100%!important;margin:0!important;padding:0!important;';
        el.style.setProperty('margin','0','important');
        const r=el.getBoundingClientRect();
        const artwork=el.querySelector('.wiki-export-static-graph,.wiki-drawio-viewer > svg,svg,img');
        const bottom=Math.max(r.bottom,artwork?.getBoundingClientRect().bottom||r.bottom);
        const height=Math.max(1,bottom-r.top),width=Math.max(1,r.width);
        const factor=Math.min(1,(PAGE.width-2*PAGE.margin)/width,(contentHeight-2*BLEED-2)/height);
        el.style.setProperty('width',width+'px','important');
        el.style.setProperty('position','absolute','important');
        el.style.setProperty('left',((PAGE.width-2*PAGE.margin-width*factor)/2)+'px','important');
        el.style.setProperty('top',BLEED+'px','important');
        el.style.setProperty('transform','scale('+factor+')','important');
        el.style.setProperty('transform-origin','top left','important');
        slot.style.setProperty('height',(height*factor+2*BLEED)+'px','important');
        slot.style.setProperty('min-height',(height*factor+2*BLEED)+'px','important');
      }
      for(const el of root.querySelectorAll('svg,.wiki-export-static-graph')){
        if(el.closest('.wiki-pdf-media-slot'))continue;
        if(el.closest('.wiki-export-static-graph')!==el&&el.closest('.wiki-export-static-graph'))continue;
        if(el.parentElement.closest('svg'))continue;
        const r=el.getBoundingClientRect();
        if(r.height>contentHeight){
          const ratio=(contentHeight-4)/r.height;
          el.style.setProperty('width',r.width*ratio+'px','important');
          el.style.setProperty('height',r.height*ratio+'px','important');
          if(el.matches('.wiki-export-static-graph')){
            const board=el.firstElementChild;
            const transform=doc.defaultView.getComputedStyle(board).transform;
            board.style.setProperty('transform',transform+' scale('+ratio+')','important');
          }
        }
      }
      // Source PDFs become ordered zero-height boundaries; their bytes must
      // never enter the SVG page painter or be rasterized a second time.
      const originals=Array.from(root.querySelectorAll('.wiki-export-original-pdf')).map(el=>{
        const record={kind:'pdf',start:rectOf(el,root).y,data:el.dataset.pdf};
        el.removeAttribute('data-pdf');return record;
      });
      const geometry=linksAndTargets(root),text=textGeometry(root);
      const {protectedRanges:ranges,ink,rows}=intervals(root,contentHeight);
      const tables=Array.from(root.querySelectorAll('table')).filter(table=>!table.closest('.canvas-node,.wiki-pdf-media-slot')).map(table=>({
        rect:rectOf(table,root),head:table.querySelector('thead')&&rectOf(table.querySelector('thead'),root)
      })).filter(table=>table.head?.height>0&&table.head.height<contentHeight/3);
      const forced=Array.from(root.querySelectorAll('.page-break-after')).map(el=>{
        const r=rectOf(el,root);return {kind:'break',start:r.y+r.height};
      });
      const end=Math.max(root.scrollHeight,root.getBoundingClientRect().height);
      const boundaries=[...originals,...forced,{kind:'end',start:end}].sort((a,b)=>a.start-b.start);
      const plan=[];let start=0;
      for(const boundary of boundaries){
        while(start<boundary.start-.5){
          const continuation=tables.find(table=>start>=table.head.y+table.head.height-.1&&
            start<table.rect.y+table.rect.height-.5);
          const header=continuation?.head,headerHeight=header?.height||0;
          const limit=Math.min(start+contentHeight-headerHeight,boundary.start);
          const stop=chooseCut(start,limit,ranges,rows);
          if(stop<=start+.05)throw new Error('PDF pagination did not advance at a table boundary.');
          if(ink.some(([top,bottom])=>Math.min(bottom,stop)-Math.max(top,start)>.5))
            plan.push({kind:'note',start,end:stop,header,headerHeight});
          start=stop;
          if(plan.length>MAX_PAGES)throw new Error('PDF exceeds the '+MAX_PAGES+' page limit.');
        }
        if(boundary.kind==='pdf')plan.push(boundary);
        start=boundary.start;
      }
      const css=Array.from(doc.querySelectorAll('style')).map(el=>el.textContent).join('\n');
      const background=doc.defaultView.getComputedStyle(root).backgroundColor;
      const pdf=await lib.PDFDocument.create();pdf.setTitle(title);pdf.setCreator('Local StackEdit Wiki');
      const entries=[];let byteCount=0;
      for(let index=0;index<plan.length;index++){
        const item=plan[index];onProgress('Rendering PDF '+(index+1)+' / '+plan.length,
          {kind:item.kind,start:item.start,end:item.end});
        if(item.kind==='pdf'){
          let source;
          try{source=await lib.PDFDocument.load(decode(item.data));}
          catch(_){throw new Error('An attached PDF is encrypted or unreadable. Export stopped; no pages were omitted.');}
          if(pdf.getPageCount()+source.getPageCount()>MAX_PAGES)throw new Error('PDF exceeds the '+MAX_PAGES+' page limit.');
          const pages=await pdf.copyPages(source,source.getPageIndices());
          for(const page of pages)pdf.addPage(page);
          repairCopiedLinks(source,pages,lib);
        }else{
          // Rasterize exactly the allocated page interval. Painting bleed
          // from the next/previous page showed fragments of adjacent text
          // and table rows in the otherwise empty page margins.
          const bytes=await paint(doc,root,item.start,item.end-item.start,css,background,
            Math.max(1,Math.min(3,scale)),item.start,item.end);
          byteCount+=bytes.length;
          if(byteCount>MAX_BYTES)throw new Error('PDF exceeds the export size limit. Try a shorter note.');
          const image=await pdf.embedPng(bytes),page=pdf.addPage([PAGE.width*PT,PAGE.height*PT]);
          const colors=background.match(/[\d.]+/g)||[255,255,255];
          page.drawRectangle({x:0,y:0,width:PAGE.width*PT,height:PAGE.height*PT,
            color:lib.rgb(+colors[0]/255,+colors[1]/255,+colors[2]/255)});
          page.drawImage(image,{x:PAGE.margin*PT,y:(PAGE.height-PAGE.margin-item.headerHeight-(item.end-item.start))*PT,
            width:(PAGE.width-2*PAGE.margin)*PT,height:(item.end-item.start)*PT});
          if(item.header){
            // Repaint a table's own themed header on continuation pages.
            // The body has already reserved its height before pagination.
            const headerBytes=await paint(doc,root,item.header.y,item.header.height,css,background,Math.max(1,Math.min(3,scale)));
            byteCount+=headerBytes.length;
            if(byteCount>MAX_BYTES)throw new Error('PDF exceeds the export size limit. Try a shorter note.');
            const headerImage=await pdf.embedPng(headerBytes);
            page.drawImage(headerImage,{x:PAGE.margin*PT,y:(PAGE.height-PAGE.margin-item.headerHeight)*PT,
              width:(PAGE.width-2*PAGE.margin)*PT,height:item.headerHeight*PT});
          }
          entries.push({...item,page});
        }
        if(pdf.getPageCount()>MAX_PAGES)throw new Error('PDF exceeds the '+MAX_PAGES+' page limit.');
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(!pdf.getPageCount())pdf.addPage([PAGE.width*PT,PAGE.height*PT]);
      addLinks(pdf,entries,geometry,lib);
      await addTextLayer(pdf,entries,text,lib);
      onProgress('Finishing PDF…');return await pdf.save();
    }finally{frame.remove();}
  }
  async function show(html,popup,filename){
    if(!popup||popup.closed)throw new Error('The PDF tab was closed.');
    popup.document.body.textContent='Preparing PDF…';
    const bytes=await build(html,{title:filename.replace(/\.pdf$/i,''),onProgress:message=>{
      if(popup.closed)throw new Error('The PDF tab was closed.');
      popup.document.body.textContent=message;
    }});
    if(popup.closed)throw new Error('The PDF tab was closed.');
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
    const doc=popup.document;doc.body.replaceChildren();
    doc.title=filename;doc.body.style.cssText='margin:0;height:100vh;display:flex;flex-direction:column;background:#303030';
    const actions=doc.createElement('nav');actions.style.cssText='padding:12px;background:#f5f5f5;font:14px system-ui;display:flex;gap:20px;align-items:center';
    const download=doc.createElement('a');download.href=url;download.download=filename;download.textContent='Download PDF';
    download.style.color=getComputedStyle(document.documentElement).getPropertyValue('--accent');
    const status=doc.createElement('span');status.textContent='PDF ready · links included';
    const viewer=doc.createElement('iframe');viewer.title='Exported PDF';viewer.src=url;
    viewer.style.cssText='border:0;width:100%;flex:1';actions.append(download,status);doc.body.append(actions,viewer);
    // Revoke when the preview closes or navigates, after the native PDF viewer
    // and explicit download have finished using the same Blob.
    popup.addEventListener('pagehide',()=>URL.revokeObjectURL(url),{once:true});popup.focus();
    return bytes;
  }
  global.LocalWikiPdfWriter={build,show,chooseCut,PAGE};
})(window);
