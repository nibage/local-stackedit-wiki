/* Offline, read-only whole-wiki HTML export. ZIP paths mirror the wiki root. */
(function(global){
  'use strict';
  const MAX_BYTES=512*1024*1024;
  const markdown=/\.(md|markdown)$/i;
  const htmlPath=path=>path.replace(markdown,'.html');
  const encodePath=path=>path.split('/').map(encodeURIComponent).join('/');
  function relative(from,to){
    const a=from.split('/').slice(0,-1),b=to.split('/');
    while(a.length&&b.length&&a[0]===b[0]){a.shift();b.shift();}
    return [...a.map(()=>'..'),...b].join('/');
  }
  function pathIsSafe(path){
    return typeof path==='string'&&path.length>0&&!/^[\/\\]|[\\\x00-\x1f]/.test(path)&&
      !path.split('/').some(part=>part==='.'||part==='..')&&!/^[a-z][a-z\d+.-]*:/i.test(path);
  }
  function linkMapper(source,notes,assets){
    const fs=global.LocalWikiFS,nav=global.LocalWikiNavigation;
    const all=new Set([...notes,...assets]);
    function resolve(target,isWiki){
      let decoded;try{decoded=decodeURIComponent(target);}catch(_){decoded=target;}
      if(!decoded)return source;
      if(/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(decoded))return null;
      const candidates=[decoded];
      if(!/\.[^/]+$/.test(decoded))candidates.push(decoded+'.md',decoded+'.markdown');
      for(const path of candidates){
        const relative=fs.relativePath(source,path);
        if(relative&&all.has(relative))return relative;
        if(isWiki){
          const root=path.replace(/^\//,'');
          const exact=[...all].find(p=>p.toLowerCase()===root.toLowerCase());
          if(exact)return exact;
          if(!root.includes('/')){
            const matches=[...all].filter(p=>p.split('/').pop().toLowerCase()===root.toLowerCase());
            if(matches.length===1)return matches[0];
          }
        }
      }
      return null;
    }
    return href=>{
      if(/^(?:https?:\/\/|mailto:|#)/i.test(href))return href;
      const parsed=nav.splitTarget(href),q=parsed.isWiki?-1:parsed.path.indexOf('?');
      const path=q<0?parsed.path:parsed.path.slice(0,q),query=q<0?'':parsed.path.slice(q);
      const target=resolve(path,parsed.isWiki);if(!target)return null;
      let anchor=parsed.anchor;
      if(anchor&&markdown.test(target)&&!/^wiki-(?:export-)?heading-\d+$/.test(anchor))anchor=nav.headingSlug(anchor);
      const destination=markdown.test(target)?htmlPath(target):target;
      return encodePath(relative(htmlPath(source),destination))+query+(anchor==null?'':'#'+encodeURIComponent(anchor));
    };
  }
  let library;
  async function zipEngine(){
    if(global.fflate)return global.fflate;
    if(!library)library=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src=new URL('../vendor/fflate/fflate.js',scriptUrl).href;
      script.onload=()=>global.fflate?resolve(global.fflate):reject(new Error('ZIP engine unavailable.'));
      script.onerror=()=>reject(new Error('Bundled ZIP engine could not load.'));document.head.append(script);
    }).catch(error=>{library=null;throw error;});
    return library;
  }
  const scriptUrl=typeof document!=='undefined'?(document.currentScript?.src||document.baseURI):'';
  async function build({entries,renderNote,onProgress=()=>{}}){
    const zipLib=await zipEngine(),notes=new Set(entries.filter(e=>markdown.test(e.path)&&!e.directory).map(e=>e.path));
    const assets=new Set(entries.filter(e=>!e.directory&&!markdown.test(e.path)).map(e=>e.path));
    const paths=new Set();
    for(const entry of entries){
      if(!pathIsSafe(entry.path))throw new Error('Unsafe export path: '+entry.path);
      const dest=markdown.test(entry.path)&&!entry.directory?htmlPath(entry.path):entry.path;
      const key=dest.toLowerCase().replace(/\/$/,'');
      if(paths.has(key))throw new Error('Two wiki entries would overwrite the same ZIP path: '+dest);
      paths.add(key);
    }
    let folder='_wiki-export';while(entries.some(e=>e.path.split('/')[0].toLowerCase()===folder.toLowerCase()))folder+='_';
    const fontPath=folder+'/fonts.css',chunks=[];let total=0,output=0,failure;
    const zip=new zipLib.Zip((error,chunk)=>{
      if(error){failure=error;return;}
      output+=chunk.length;if(output>MAX_BYTES){failure=new Error('ZIP exceeds the 512 MB export limit.');return;}
      chunks.push(chunk);
    });
    function add(path,bytes){
      total+=bytes.length;if(total>MAX_BYTES)throw new Error('Wiki export exceeds the 512 MB limit.');
      const file=new zipLib.ZipDeflate(path,{level:6});zip.add(file);file.push(bytes,true);
      if(failure)throw failure;
    }
    const encoder=new TextEncoder();
    try{
      if(global.LocalWikiFontStyles)add(fontPath,encoder.encode(global.LocalWikiFontStyles));
      for(const [i,entry] of entries.entries()){
        onProgress('Exporting '+(i+1)+' / '+entries.length+': '+entry.path);
        if(entry.directory)add(entry.path,new Uint8Array());
        else if(markdown.test(entry.path)){
          let html=await renderNote(entry.path,entry.file,linkMapper(entry.path,notes,assets));
          if(global.LocalWikiFontStyles){
            html=html.replace(global.LocalWikiFontStyles,'');
            html=html.replace('</head>','<link rel="stylesheet" href="'+encodePath(relative(htmlPath(entry.path),fontPath))+'"></head>');
          }
          add(htmlPath(entry.path),encoder.encode(html));
        }else{
          if(entry.file.size>MAX_BYTES-total)throw new Error('Wiki export exceeds the 512 MB limit.');
          add(entry.path,new Uint8Array(await entry.file.arrayBuffer()));
        }
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      zip.end();if(failure)throw failure;
      return new Blob(chunks,{type:'application/zip'});
    }catch(error){zip.terminate();throw error;}
  }
  function download(blob,name){
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=(name||'wiki').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'-html.zip';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  global.LocalWikiHtmlExport={build,download,linkMapper,relative,htmlPath,pathIsSafe};
})(typeof window!=='undefined'?window:globalThis);
