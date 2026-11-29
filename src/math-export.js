/* Static offline KaTeX export, matching StackEdit's math typesetter. */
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
    const script=element.querySelector('script[type^="math/tex"]');
    if(script)return {tex:script.textContent,display:/mode\s*=\s*display/.test(script.type)};
    const source=element.textContent.trim();
    for(const [open,close,display] of [['$$','$$',true],['\\[','\\]',true],['\\(','\\)',false],['$','$',false]])
      if(source.startsWith(open)&&source.endsWith(close))return {tex:source.slice(open.length,-close.length),display};
    return null;
  }
  async function render(source,copy){
    const originals=Array.from(source.querySelectorAll('.math-expression'));
    if(!originals.length)return '';
    const engine=await library(),copies=copy.querySelectorAll('.math-expression');
    for(const [index,element] of originals.entries()){
      const item=expression(element),target=copies[index];if(!item||!target)continue;
      const markup=engine.renderToString(item.tex,{displayMode:item.display,output:'htmlAndMathml',
        throwOnError:false,trust:false,strict:'ignore',maxExpand:1000,maxSize:50});
      // TeX is handled only by the bundled parser with unsafe HTML/URL commands
      // disabled. No source HTML is inserted into the exported document.
      target.innerHTML=markup;
      for(const key of ['width','height','min-width','max-width','min-height','max-height','position','left','right','top','bottom','transform','overflow-x','overflow-y'])target.style.removeProperty(key);
      target.style.display=item.display?'block':'inline';
      target.classList.add('wiki-export-math');
      target.dataset.mathDisplay=String(item.display);
    }
    return global.LocalWikiMathStyles;
  }
  global.LocalWikiMathExport={render,expression};
})(window);
