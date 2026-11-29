/* Local Wiki Markdown renderer – offline, conservative HTML sanitation. */
(function (global) {
  'use strict';
  const ALLOWED = new Set('A BLOCKQUOTE BR CODE DEL DETAILS DIV EM H1 H2 H3 H4 H5 H6 HR I IMG KBD LI OL P PRE S SPAN STRONG SUB SUMMARY SUP TABLE TBODY TD TH THEAD TR U UL'.split(' '));
  const REMOVE = new Set('SCRIPT STYLE IFRAME OBJECT EMBED FORM BUTTON INPUT SELECT TEXTAREA META LINK BASE SVG MATH'.split(' '));
  const ALLOWED_CODE_CLASSES = /^language-[a-z\d_+.-]+$/i;
  const MATH_MARKER = 'LOCALWIKIMATHBLOCK';
  const OBSIDIAN_IMAGE = /\.(?:png|jpe?g|gif|webp|bmp|avif|svg)$/i;
  const OBSIDIAN_MEDIA = /\.(?:flac|m4a|mp3|ogg|wav|webm|3gp|mkv|mov|mp4|ogv|pdf|canvas|base|drawio)$/i;
  const CALLOUT_LABELS = { note: 'Note', abstract: 'Summary', info: 'Info', todo: 'Todo', tip: 'Tip', success: 'Success', question: 'Question', warning: 'Warning', failure: 'Failure', danger: 'Danger', bug: 'Bug', example: 'Example', quote: 'Quote' }; 
  const tokenCounter = () => Math.floor(Math.random() * 1000000000).toString(36);
  function convertWikiLinks(line) {
    return line.replace(/(?<!!)\[\[([^\]\n]+)\]\]/g, (all, inner) => {
      const pipe = inner.indexOf('|');
      const title = (pipe >= 0 ? inner.slice(0, pipe) : inner).trim();
      const caption = (pipe >= 0 ? inner.slice(pipe + 1) : title).trim().replace(/[\[\]]/g, '');
      if (!title) return all;
      return `[${caption.replace(/[\\[\]()]/g, '\\$&')}](wiki:${encodeURIComponent(title)})`;
    });
  }
  function extractFrontmatter(source) {
    const normalized = String(source).replace(/\r\n?/g, '\n');
    if (!normalized.startsWith('---\n')) return { body: normalized, frontmatter: null };
    const lines = normalized.split('\n');
    // Only recognize a properly terminated YAML header at the very beginning.
    const closing = lines.findIndex((line, i) => i > 0 && i < 300 && /^(?:---|\.\.)\s*$/.test(line));
    if (closing < 1) return { body: normalized, frontmatter: null };
    return { body: lines.slice(closing + 1).join('\n'), frontmatter: lines.slice(1, closing).join('\n') };
  }
  function convertEmbeds(piece) {
    return piece.replace(/!\[\[([^\]\n]+)\]\]/g, (original, inner) => {
      const segments = inner.split('|');
      const target = segments.shift().trim();
      if (!OBSIDIAN_IMAGE.test(target)) {
        // Render attachments as locally resolved placeholders, never remote media.
        // Markdown-note transclusions are intentionally not supported.
        if (!OBSIDIAN_MEDIA.test(target)) return original;
        const caption = (segments[0] || target.split('/').pop()).replace(/[\\[\]()]/g, '\\$&');
        return `[${caption}](<obsidian-attachment:${encodeURIComponent(target)}>)`;
      }
      const option = (segments[0] || '').trim();
      const widthMatch = /^(\d{2,4})(?:x\d{2,4})?$/.exec(option);
      const width = widthMatch && Number(widthMatch[1]) >= 32 && Number(widthMatch[1]) <= 1600 ? Number(widthMatch[1]) : null;
      const caption = (width ? segments.slice(1).join(' | ') : segments.join(' | ')).trim() || target.split('/').pop();
      const safeCaption = caption.replace(/[\\[\]()]/g, '\\$&');
      return `![${safeCaption}](<obsidian-asset:${encodeURIComponent(target)}${width ? `?width=${width}` : ''}>)`;
    });
  }
  function prepareSource(source) {
    const expressions = [];
    const nonce = tokenCounter();
    const remember = (formula) => { const name = `${MATH_MARKER}${nonce}X${expressions.length}END`; expressions.push({ name, formula }); return name; };
    const { body, frontmatter } = extractFrontmatter(source);
    const lines = body.split('\n');
    let fence = null, mathBlock = null;
    const out = [], sourceLines=[];
    const sourceOffset=String(source).replace(/\r\n?/g,'\n').split('\n').length-lines.length;
    let mathStart=0;
    function emit(value,sourceLine){out.push(value);sourceLines.push(sourceOffset+sourceLine);}
    for (let i=0;i<lines.length;i++) {
      const line=lines[i];
      const fenceStart = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        emit(line,i);
        if (fenceStart && fenceStart[1][0] === fence[0] && fenceStart[1].length >= fence.length) fence = null;
        continue;
      }
      if (fenceStart) { fence = fenceStart[1]; emit(line,i); continue; }
      if (mathBlock !== null) {
        mathBlock.push(line);
        if (line.includes('$$')) {
          emit('',mathStart);emit(remember(mathBlock.join('\n')),mathStart);emit('',i);
          mathBlock = null;
        }
        continue;
      }
      if (/^\s*\$\$/.test(line) && (line.match(/\$\$/g) || []).length === 1) { mathBlock = [line];mathStart=i; continue; }
      if (/^\s*\$\$[\s\S]*\$\$\s*$/.test(line)) { emit('',i);emit(remember(line),i);emit('',i); continue; }
      // Recognized Obsidian callout headers become separate blockquote paragraphs.
      const callout = /^ {0,3}>\s*\[!([a-z][a-z0-9_-]*)\]([+-])?(?:[ \t]+.*)?$/i.exec(line);
      if (callout && CALLOUT_LABELS[callout[1].toLowerCase()]) { emit(line,i);emit('>',i); continue; }
      // Inline code is deliberately excluded from wiki and math expansion.
      const spans = line.split(/(`+[^`]*`+)/g);
      const v = spans.map(span => {
        if (/^`/.test(span)) return span;
        let piece = span;
        piece = piece.replace(/\\\[[\s\S]*?\\\]/g, match => remember(match));
        piece = piece.replace(/\\\([\s\S]*?\\\)/g, match => remember(match));
        piece = piece.replace(/(?<![\\\w$])\$(?!\s)([^\n$]*?[^\s\\])\$(?!\d)/g, match => remember(match));
        return convertWikiLinks(convertEmbeds(piece));
      }).join('');
      emit(v,i);
    }
    if (mathBlock) mathBlock.forEach((line,j)=>emit(line,mathStart+j));
    return { prepared: out.join('\n'), expressions, frontmatter, sourceLines };
  }
  function sanitize(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    function clean(node) {
      if (node.nodeType === Node.COMMENT_NODE) { node.remove(); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName;
      // Marked emits disabled inputs for GFM tasks. Convert only those
      // inside a list item into inert, export-safe text. Never retain an
      // input element, arbitrary attributes, event handlers or form state.
      if(tag==='INPUT'&&node.getAttribute('type')?.toLowerCase()==='checkbox'&&
         node.hasAttribute('disabled')&&node.parentElement?.closest('li')){
        const checked=node.hasAttribute('checked');
        const box=document.createElement('span');
        box.className='wiki-task-checkbox';
        box.setAttribute('role','checkbox');
        box.setAttribute('aria-checked',String(checked));
        box.setAttribute('aria-disabled','true');
        box.textContent=checked?'☑':'☐';
        node.replaceWith(box);
        return;
      }
      if (REMOVE.has(tag)) { node.remove(); return; }
      if (!ALLOWED.has(tag)) {
        const fragment = document.createDocumentFragment();
        while (node.firstChild) fragment.appendChild(node.firstChild);
        Array.from(fragment.childNodes).forEach(clean);
        node.replaceWith(fragment);
        return;
      }
      for (const attr of Array.from(node.attributes)) {
        if (tag === 'A' && attr.name === 'href') continue;
        if (tag === 'IMG' && (attr.name === 'src' || attr.name === 'alt' || attr.name === 'title')) continue;
        if (tag === 'CODE' && attr.name === 'class' && attr.value.split(/\s+/).every(x => ALLOWED_CODE_CLASSES.test(x))) continue;
        if (tag === 'OL' && attr.name === 'start' && /^\d+$/.test(attr.value)) continue;
        if (tag === 'TH' && attr.name === 'scope' && /^(col|row)$/.test(attr.value)) continue;
        node.removeAttribute(attr.name);
      }
      if (tag === 'A') {
        const href = node.getAttribute('href') || '';
        if (/^\s*(javascript|data|vbscript|file|blob):/i.test(href) || href.startsWith('//')) node.removeAttribute('href');
      }
      if (tag === 'IMG') {
        node.dataset.localSource = node.getAttribute('src') || '';
        node.removeAttribute('src');
      }
      Array.from(node.childNodes).forEach(clean);
    }
    Array.from(template.content.childNodes).forEach(clean);
    return template.content;
  }
  function markAttachments(fragment) {
    const nodes = [];
    for (const link of fragment.querySelectorAll('a[href^="obsidian-attachment:"]')) {
      const original = link.getAttribute('href');
      const placeholder = document.createElement('span');
      placeholder.className = 'wiki-attachment-embed';
      placeholder.dataset.localAttachment = original.slice('obsidian-attachment:'.length);
      placeholder.textContent = 'Loading attachment: ' + link.textContent;
      link.replaceWith(placeholder);
      nodes.push(placeholder);
    }
    return nodes;
  }
  function restoreMath(fragment, expressions) {
    if (!expressions.length) return;
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    for (const textNode of textNodes) {
      const text = textNode.nodeValue;
      const hits = expressions.filter(e => text.includes(e.name));
      if (!hits.length) continue;
      const replace = document.createDocumentFragment();
      let rest = text;
      while (rest) {
        let earliest = null, pos = Infinity;
        for (const e of hits) { const p = rest.indexOf(e.name); if (p >= 0 && p < pos) { pos = p; earliest = e; } }
        if (!earliest) { replace.appendChild(document.createTextNode(rest)); break; }
        if (pos) replace.appendChild(document.createTextNode(rest.slice(0, pos)));
        const math = document.createElement('span');
        math.className = 'math-expression'; math.textContent = earliest.formula;
        math.dataset.mathDisplay=String(/^(?:\$\$|\\\[)/.test(earliest.formula.trim()));
        replace.appendChild(math);
        rest = rest.slice(pos + earliest.name.length);
      }
      textNode.replaceWith(replace);
    }
  }
  function enhanceCallouts(fragment) {
    let count = 0;
    fragment.querySelectorAll('blockquote').forEach(blockquote => {
      const head = blockquote.firstElementChild;
      if (!head || head.tagName !== 'P') return;
      const matched = /^\[!([a-z][a-z0-9_-]*)\]([+-])?(?:[ \t]+(.*))?$/i.exec(head.textContent.trim());
      if (!matched) return;
      const type = matched[1].toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(CALLOUT_LABELS, type)) return;
      const isFold = matched[2] === '+' || matched[2] === '-';
      const outer = document.createElement(isFold ? 'details' : 'div');
      outer.className = `obsidian-callout obsidian-callout--${type}`;
      if(blockquote.dataset.sourceLine!==undefined)outer.dataset.sourceLine=blockquote.dataset.sourceLine;
      if (isFold && matched[2] === '+') outer.open = true;
      const heading = document.createElement(isFold ? 'summary' : 'div');
      heading.className = 'obsidian-callout-title';
      heading.textContent = matched[3] || CALLOUT_LABELS[type];
      outer.appendChild(heading);
      head.remove();
      while (blockquote.firstChild) outer.appendChild(blockquote.firstChild);
      blockquote.replaceWith(outer);
      count++;
    });
    return count;
  }
  function prependFrontmatter(fragment, frontmatter) {
    if (frontmatter === null) return false;
    const details = document.createElement('details');
    details.className = 'obsidian-properties';
    details.dataset.sourceLine='0';
    const summary = document.createElement('summary');
    summary.textContent = 'Note properties (YAML)';
    const pre = document.createElement('pre');
    pre.textContent = frontmatter;
    details.append(summary, pre);
    fragment.prepend(details);
    return true;
  }
  // Chromium's native MathML implements mathvariant="normal", but older
  // MathJax 2 output can rely on legacy variant fonts for blackboard bold.
  // Emit the equivalent Unicode mathematical letters in the rendered DOM,
  // not in the Markdown or MathJax's underlying TeX source.
  function normalizeDoubleStruck(container){
    const special={C:0x2102,H:0x210D,N:0x2115,P:0x2119,Q:0x211A,R:0x211D,Z:0x2124};
    for(const node of container.querySelectorAll('math :is(mi,mn)[mathvariant="double-struck"]')){
      const value=node.textContent;
      if(!/^[A-Za-z0-9]+$/.test(value))continue;
      node.textContent=Array.from(value,ch=>{
        const cp=ch.codePointAt(0);
        return String.fromCodePoint(special[ch]??(cp>=97?0x1D552+cp-97:cp>=65?0x1D538+cp-65:0x1D7D8+cp-48));
      }).join('');
      node.setAttribute('mathvariant','normal');
    }
  }
  // Match actual GFM task tokens to exact Markdown lines. A raw HTML
  // checkbox is never editable; ambiguous mappings fail closed.
  const TASK_LINE=/^(?:(?:[ \t]*>[ \t]*)+)?[ \t]*(?:[-+*]|\d+[.)])[ \t]+\[([ xX])\](?=[ \t]|$)/;
  function taskLocations(token,raw,preparedLine,sourceLines,originalLines){
    const tasks=[];
    function walk(node){
      if(node.type==='list'){
        for(const item of node.items){
          if(item.task)tasks.push(item);
          for(const child of item.tokens||[])walk(child);
        }
      }else if(node.type==='blockquote'){
        for(const child of node.tokens||[])walk(child);
      }
    }
    walk(token);
    if(!tasks.length)return [];
    const candidates=[];
    raw.split('\n').forEach((value,i)=>{
      const match=TASK_LINE.exec(value);
      if(!match)return;
      const line=sourceLines[preparedLine+i],original=originalLines[line];
      const actual=typeof original==='string'?TASK_LINE.exec(original):null;
      if(!actual)return;
      candidates.push({line,ch:actual[0].lastIndexOf('[')+1,checked:actual[1].toLowerCase()==='x',
        text:value.replace(/^(?:[ \t]*>[ \t]*)+/,'').trim()});
    });
    if(candidates.length!==tasks.length)return [];
    return candidates.every((location,i)=>{
      const item=tasks[i];
      return Boolean(item.checked)===location.checked&&String(item.raw||'').split('\n')[0].trim()===location.text;
    })?candidates:[];
  }
  function render(text, container, options = {}) {
    if (!global.marked || typeof global.marked.parse !== 'function') throw new Error('Offline marked.js library is missing.');
    const { prepared, expressions, frontmatter, sourceLines } = prepareSource(text);
    const config={...global.marked.getDefaults(),gfm:true,breaks:true,headerIds:false,mangle:false};
    // Lex the entire document once (including reference link definitions),
    // then record the original source line of each top-level rendered block.
    // Marked expands leading tabs; mirror that preprocessing for raw offsets.
    const normalized=prepared.replace(/^( *)(\t+)/gm,(_,spaces,tabs)=>spaces+'    '.repeat(tabs.length));
    const tokens=global.marked.lexer(normalized,config);
    const originalLines=String(text).replace(/\r\n?/g,'\n').split('\n');
    const fragment=document.createDocumentFragment();
    let offset=0,preparedLine=0;
    for(const token of tokens){
      const raw=token.raw||'';
      // Some reference definitions are consumed without emitting a token.
      const found=normalized.indexOf(raw,offset);
      const start=found>=0?found:offset;
      preparedLine+=(normalized.slice(offset,start).match(/\n/g)||[]).length;
      const line=sourceLines[preparedLine];
      const count=(raw.match(/\n/g)||[]).length;
      const endLine=preparedLine+(raw.trimEnd().match(/\n/g)||[]).length;
      if(token.type!=='space'){
        const tasks=taskLocations(token,raw,preparedLine,sourceLines,originalLines);
        const block=sanitize(global.marked.parser([token],config));
        const boxes=Array.from(block.querySelectorAll('.wiki-task-checkbox'));
        if(tasks.length===boxes.length)boxes.forEach((box,i)=>{
          box.dataset.taskLine=String(tasks[i].line);box.dataset.taskCh=String(tasks[i].ch);
        });
        for(const element of block.children){
          if(line!==undefined)element.dataset.sourceLine=String(line);
          // Keep the individual lines of adjacent standalone embeds so
          // each gets its own scroll anchor after splitting the paragraph.
          if(token.type==='paragraph')element.dataset.sourceLines=JSON.stringify(
            sourceLines.slice(preparedLine,endLine+1));
        }
        fragment.append(block);
      }
      offset=start+raw.length;preparedLine+=count;
    }
    const attachmentNodes = markAttachments(fragment);
    // Adjacent standalone embeds share a Markdown paragraph when there is no
    // blank line. Give each block its own holder so images are centered even
    // between Canvas/draw.io/PDF embeds; inline images in prose stay inline.
    for(const paragraph of Array.from(fragment.querySelectorAll('p'))){
      const nodes=Array.from(paragraph.childNodes).filter(node=>node.nodeType===3?node.textContent.trim():node.nodeName!=='BR');
      if(!nodes.length||!nodes.every(node=>node.nodeType===1&&
        (node.localName==='img'||node.classList.contains('wiki-attachment-embed'))))continue;
      const mapped=JSON.parse(paragraph.dataset.sourceLines||'[]');
      const blocks=nodes.map((node,i)=>{
        const block=document.createElement('p');
        if(paragraph.dataset.sourceLine!==undefined)block.dataset.sourceLine=String(mapped.length===nodes.length?mapped[i]:paragraph.dataset.sourceLine);
        if(node.localName==='img')block.className='wiki-image-frame';
        block.append(node);return block;
      });
      paragraph.replaceWith(...blocks);
    }
    fragment.querySelectorAll('[data-source-lines]').forEach(el=>delete el.dataset.sourceLines);
    restoreMath(fragment, expressions);
    const callouts = enhanceCallouts(fragment);
    const properties = prependFrontmatter(fragment, frontmatter);
    const allCode = Array.from(fragment.querySelectorAll('pre > code'));
    allCode.forEach(code => {
      if (/\blanguage-(?:mermaid|abc)\b/.test(code.className)) {
        const warn = document.createElement('div');
        warn.className = 'unsupported';
        if(code.parentNode.dataset.sourceLine!==undefined)warn.dataset.sourceLine=code.parentNode.dataset.sourceLine;
        warn.textContent = code.className.includes('mermaid')
          ? 'Mermaid is missing. See docs/RENDERERS.md. Source content is preserved.'
          : 'ABCjs is missing. See docs/RENDERERS.md. Source content is preserved.';
        code.parentNode.before(warn);
      }
    });
    let idx = 0;
    fragment.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach(h => { h.id = `wiki-heading-${idx++}`; });
    container.replaceChildren(fragment);
    // Syntax highlighting runs on already sanitized DOM. Prism only processes
    // explicitly labeled code blocks; unknown languages stay plain text.
    if (global.Prism) {
      for (const code of container.querySelectorAll('pre > code[class*="language-"]')) {
        if (/\blanguage-(?:mermaid|abc)\b/i.test(code.className)) continue;
        const language = /\blanguage-([a-z\d_+.-]+)/i.exec(code.className)?.[1];
        if (language && global.Prism.languages[language]) global.Prism.highlightElement(code);
      }
    }
    const diagrams = global.LocalWikiDiagrams ? global.LocalWikiDiagrams.enhance(container, options.onDiagramUpdate) : { ready: 0, missing: 0 };
    if (expressions.length && global.MathJax && global.MathJax.Hub) {
      try { global.MathJax.Hub.Queue(['Typeset', global.MathJax.Hub, container],()=>normalizeDoubleStruck(container)); }
      catch (err) { console.warn('MathJax:', err); }
    }
    return { imageNodes: Array.from(container.querySelectorAll('img[data-local-source]')), attachmentNodes, headings: idx, expressions: expressions.length, callouts, properties, diagrams };
  }
  global.LocalWikiRender = { render, sanitize, prepareSource, convertWikiLinks, convertEmbeds, extractFrontmatter };
})(window);
