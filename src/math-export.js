/* Shared offline KaTeX typesetting for live previews and static exports. */
(function(global){
  'use strict';
  const base=document.currentScript?.src||document.baseURI;
  let pending;
  async function library(){
    if(global.katex&&global.LocalWikiMathStyles)return global.katex;
    if(!pending)pending=Promise.all([
      ['katex','../vendor/katex/katex.min.js'],['LocalWikiMathStyles','../assets/math-export-styles.js']
    ].map(([name,path])=>global[name]?Promise.resolve():new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src=new URL(path,base).href;
      script.onload=()=>global[name]?resolve():reject(new Error('Bundled math export resource is unavailable.'));
      script.onerror=()=>reject(new Error('Bundled math export resource could not load.'));document.head.append(script);
    }))).then(()=>global.katex).catch(error=>{pending=null;throw error;});
    return pending;
  }
  function expression(element){
    if(element.dataset?.mathTex!==undefined)
      return {tex:element.dataset.mathTex,display:element.dataset.mathDisplay==='true'};
    const script=element.querySelector('script[type^="math/tex"]');
    if(script)return {tex:script.textContent,display:/mode\s*=\s*display/.test(script.type)};
    const source=element.textContent.trim();
    for(const [open,close,display] of [['$$','$$',true],['\\[','\\]',true],['\\(','\\)',false],['$','$',false]])
      if(source.startsWith(open)&&source.endsWith(close))return {tex:source.slice(open.length,-close.length),display};
    return null;
  }
  function markup(engine,item){
    return engine.renderToString(item.tex,{displayMode:item.display,output:'htmlAndMathml',
      throwOnError:false,trust:false,strict:'ignore',maxExpand:1000,maxSize:50});
  }
  function renderLive(container){
    if(!global.katex||!global.LocalWikiMathStyles)return;
    const doc=container.ownerDocument||document;
    if(!doc.getElementById('local-wiki-katex-styles')){
      const style=doc.createElement('style');style.id='local-wiki-katex-styles';
      style.textContent=global.LocalWikiMathStyles;doc.head.append(style);
    }
    for(const element of container.querySelectorAll('.math-expression')){
      const item=expression(element);if(!item)continue;
      element.dataset.mathTex=item.tex;
      element.dataset.mathDisplay=String(item.display);
      element.innerHTML=markup(global.katex,item);
    }
  }
  async function render(source,copy){
    const originals=Array.from(source.querySelectorAll('.math-expression'));
    if(!originals.length)return '';
    const engine=await library(),copies=copy.querySelectorAll('.math-expression');
    for(const [index,element] of originals.entries()){
      const item=expression(element),target=copies[index];if(!item||!target)continue;
      const rendered=markup(engine,item);
      // TeX is handled only by the bundled parser with unsafe HTML/URL commands
      // disabled. No source HTML is inserted into the exported document.
      target.innerHTML=rendered;
      delete target.dataset.mathTex;
      for(const key of ['width','height','min-width','max-width','min-height','max-height','position','left','right','top','bottom','transform','overflow-x','overflow-y'])target.style.removeProperty(key);
      target.style.display=item.display?'block':'inline';
      target.classList.add('wiki-export-math');
      target.dataset.mathDisplay=String(item.display);
    }
    return global.LocalWikiMathStyles;
  }
  global.LocalWikiMathExport={render,expression,renderLive};
})(window);
