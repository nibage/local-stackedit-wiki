/* Self-contained offline export of the rendered preview, without reinterpreting Markdown. */
(function (global) {
  'use strict';
  const MAX_RESOURCE_BYTES = 32 * 1024 * 1024;
  const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
  const RESOURCE_ATTRS = ['src','data','poster','href','xlink:href'];
  const REMOVE = [
    'script','iframe','frame','frameset','form','input','textarea','select',
    'button','link','meta','base','.diagram-export','.structured-embed-open','.viewer-font-controls',
    '.bases-toolbar','.bases-filter-panel'
  ].join(',');
  // The standalone exported HTML cannot refer back to assets/ CSS.
  // These rules match assets/preview-media-centering.css without changing
  // prose or table-cell alignment.
  const CENTER_MEDIA_STYLES =
    // Renderers may snapshot a narrower onscreen parent even when the HTML
    // export body has a wider reading column. Center in the *export* column,
    // not in that stale parent width.
    '.wiki-export-preview :is(.visualization,.wiki-attachment-embed,.wiki-bases-viewer,'+
    '.wiki-canvas-viewer,.wiki-drawio-viewer) {'+
    'box-sizing:border-box!important;width:100%!important;max-width:100%!important;}'+
    '.wiki-export-preview .visualization > svg,'+
    '.wiki-export-preview .wiki-drawio-viewer > svg,'+
    '.wiki-export-preview .wiki-export-pdf-pages > img {'+
    'display:block!important;max-width:100%!important;height:auto!important;'+
    'margin-left:auto!important;margin-right:auto!important;}'+
    '.wiki-export-preview p:has(> img:only-child) > img:only-child {'+
    'display:block!important;max-width:100%!important;height:auto!important;'+
    'margin-left:auto!important;margin-right:auto!important;}'+
    '.wiki-export-preview table:not(.bases-table) {'+
    'box-sizing:border-box!important;min-width:0!important;'+
    'width:max-content!important;max-width:100%!important;'+
    'margin-left:auto!important;margin-right:auto!important;overflow-x:auto!important;}'+
    '.wiki-export-preview .wiki-attachment-embed > :is(img,audio,video,object) {'+
    'display:block!important;max-width:100%!important;'+
    'margin-left:auto!important;margin-right:auto!important;}'+
    '.wiki-export-preview[data-centered="false"] :is(.visualization > svg,table:not(.bases-table)) {margin-left:0!important;margin-right:auto!important;}'+
    '.wiki-export-preview .wiki-export-math .katex{font-size:1em;}'+
    '.wiki-export-preview[data-centered="false"] :is(.wiki-export-math[data-math-display="true"],.katex-display,.katex-display > .katex){text-align:left!important;margin-left:0!important;margin-right:auto!important;}'+
    '.wiki-export-preview[data-centered="false"] math[display="block"]:not(.katex-mathml math){width:max-content!important;max-width:100%!important;margin-left:0!important;margin-right:auto!important;}'+
    '.wiki-export-preview .wiki-attachment-embed > video {height:auto!important;}'+
    '.wiki-export-preview :is(.wiki-export-structured,.wiki-export-static-graph,'+
    '.wiki-export-pdf-pages) {margin-left:auto!important;margin-right:auto!important;}'+
    '.wiki-export-preview :is(.canvas-viewport,.drawio-viewport,.bases-table-scroll) {'+
    'margin-left:auto!important;margin-right:auto!important;}';
  // Flow layout must be intrinsic to the exported column, not the live
  // scroller. These rules also apply inside the offline PDF compositor.
  const DOCUMENT_FLOW_STYLES = `
    .wiki-export-preview .visualization {
      display:flow-root!important;position:relative!important;box-sizing:border-box!important;
      width:100%!important;min-width:0!important;max-width:100%!important;
      height:auto!important;min-height:0!important;max-height:none!important;
      margin:16px 0!important;overflow:visible!important;
    }
    .wiki-export-preview .visualization > svg {
      display:block!important;height:auto!important;min-height:0!important;max-height:none!important;
    }
    .wiki-export-preview :is(blockquote,.obsidian-callout):not(.canvas-node *) {
      box-sizing:border-box!important;width:auto!important;min-width:0!important;max-width:100%!important;
      height:auto!important;min-height:0!important;max-height:none!important;
      white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;
    }
    .wiki-export-preview :is(blockquote,.obsidian-callout) :is(p,summary,.obsidian-callout-title):not(.canvas-node *) {
      box-sizing:border-box!important;width:auto!important;min-width:0!important;max-width:100%!important;
      height:auto!important;min-height:0!important;max-height:none!important;
      white-space:normal!important;overflow:visible!important;overflow-wrap:anywhere!important;
    }
    .wiki-export-preview .wiki-export-math[data-math-display="true"] {
      display:block!important;box-sizing:border-box!important;width:100%!important;
      height:auto!important;min-height:0!important;max-height:none!important;
      padding:.8em 0!important;margin:0!important;overflow:visible!important;
      text-align:center!important;
    }
    .wiki-export-preview .wiki-export-math[data-math-display="true"] > .katex-display {
      display:block!important;margin:0!important;text-align:center!important;
    }
    .wiki-export-preview .wiki-export-math[data-math-display="true"] .katex-display > .katex {
      text-align:center!important;
    }
    .wiki-export-preview[data-centered="false"] .wiki-export-math[data-math-display="true"],
    .wiki-export-preview[data-centered="false"] .wiki-export-math[data-math-display="true"] :is(.katex-display,.katex-display > .katex) {
      text-align:left!important;
    }
    .wiki-export-preview .wiki-export-structured:has(.bases-table) {
      display:flow-root!important;min-height:0!important;max-height:none!important;
      height:auto!important;margin-block:1.15em!important;overflow:visible!important;
    }
    .wiki-export-preview table:not(.bases-table):not(.canvas-node *) {
      margin-block:1em!important;
    }
    .wiki-export-preview :is(table,.wiki-export-structured:has(.bases-table)) + :is(ul,ol,p,h1,h2,h3,h4,h5,h6,blockquote,.obsidian-callout,section) {
      margin-top:1em!important;
    }
    .wiki-export-preview[data-export-theme="stackedit"] details.obsidian-properties:not(.wiki-export-camera *) {
      background:transparent!important;border:0!important;border-left:5px solid #dadada!important;
      border-radius:0!important;box-sizing:border-box!important;padding:0 1.5em!important;margin:1.25em 0!important;
    }
    .wiki-export-preview[data-export-theme="stackedit"] details.obsidian-properties:not(.wiki-export-camera *) > :is(summary,pre) {
      background:transparent!important;padding:0!important;border-radius:0!important;
    }
    .wiki-export-preview[data-export-theme="stackedit"] details.obsidian-properties:not(.wiki-export-camera *) > pre {
      margin:.5em 0 0!important;
    }
    .wiki-export-preview[data-export-theme="dark"] .visualization-mermaid :is(.messageText,.loopText) {
      fill:#e7edf5!important;stroke:none!important;
    }
    .wiki-export-preview[data-export-theme="dark"] .visualization-mermaid :is(.actor-line,.messageLine0,.messageLine1,.loopLine) {
      stroke:#aab6c5!important;
    }
    .wiki-export-preview[data-export-theme="dark"] .visualization-mermaid marker :is(path,polygon) {
      fill:#aab6c5!important;stroke:#aab6c5!important;
    }
  `;
  // A standalone screen document must use its own responsive reading
  // column, not the live preview's captured pixel dimensions.
  const SCREEN_STYLES = `@media screen {
    .wiki-export-preview {
      display:block!important;box-sizing:border-box!important;width:100%!important;
      max-width:var(--export-column-width)!important;min-width:0!important;
      padding-inline:24px!important;margin-inline:auto!important;
    }
    .wiki-export-preview[data-centered="false"] {margin-left:0!important;margin-right:auto!important;}
    .wiki-export-preview > :is(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,details,nav,hr,section,div) {
      box-sizing:border-box!important;min-width:0!important;max-width:100%!important;width:auto!important;
    }
    .wiki-export-preview > :is(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,details,nav) {
      height:auto!important;min-height:0!important;
    }
    .wiki-export-preview :is(.wiki-export-structured,.wiki-attachment-embed,.wiki-export-image-frame,
      .wiki-export-pdf-pages) {
      display:block!important;box-sizing:border-box!important;width:100%!important;
      max-width:100%!important;min-width:0!important;height:auto!important;
      min-height:0!important;max-height:none!important;margin:14px 0!important;overflow:visible!important;
    }
    .wiki-export-preview :is(.wiki-export-structured,.wiki-attachment-embed,.wiki-export-image-frame) {
      padding:10px!important;border:1px solid var(--export-frame-line)!important;
      border-radius:8px!important;background:var(--export-frame-bg)!important;
    }
    .wiki-export-preview :is(.wiki-export-attachment-label,.wiki-attachment-embed > .attachment-label) {
      display:block!important;box-sizing:border-box!important;width:auto!important;height:auto!important;
      min-height:0!important;max-width:100%!important;margin:0 0 8px!important;padding:0!important;
      color:var(--export-frame-label)!important;font-size:.85em!important;font-weight:400!important;
      overflow-wrap:anywhere!important;white-space:normal!important;
    }
    .wiki-export-preview .wiki-export-pdf-pages > img {
      width:100%!important;max-width:100%!important;height:auto!important;margin:0 0 12px!important;
    }
    .wiki-export-preview .wiki-export-image-frame > img {
      display:block!important;max-width:100%!important;height:auto!important;margin:0 auto!important;
    }
    .wiki-export-preview .wiki-drawio-viewer > svg {margin:0 auto!important;}
    .wiki-export-preview :is(.visualization > svg,.wiki-drawio-viewer > svg) {
      --export-screen-media-width:min(100%,calc(var(--export-natural-media-width,100%) * var(--export-diagram-growth,var(--export-media-scale,1)) * var(--export-diagram-adjustment,1)));
      --export-screen-media-height:auto;
    }
    .wiki-export-preview :is(.wiki-export-image-frame > img,.wiki-attachment-embed > img,.wiki-attachment-embed > video,.wiki-attachment-embed > audio){
      width:min(100%,calc(var(--export-natural-media-width,100%) * var(--export-media-scale,1)))!important;
    }
    .wiki-export-preview .wiki-attachment-embed > video{height:auto!important;}
    .wiki-export-preview .wiki-export-base-note {font-size:inherit;}
    .wiki-export-preview details.obsidian-properties :is(summary,pre):not(.wiki-export-camera *) {
      width:auto!important;max-width:100%!important;min-width:0!important;
    }
    .wiki-export-preview pre code {
      display:block!important;max-width:100%!important;min-width:0!important;
      white-space:pre-wrap!important;overflow-wrap:anywhere!important;word-break:break-word!important;
    }
    .wiki-export-preview .wiki-bases-viewer,.wiki-export-preview .bases-table-scroll {
      display:block!important;box-sizing:border-box!important;width:100%!important;
      max-width:100%!important;min-width:0!important;height:auto!important;
      min-height:0!important;max-height:none!important;
    }
    .wiki-export-preview .bases-table-scroll {--export-base-overflow:auto;}
    .wiki-export-preview .bases-table {
      --export-base-layout:fixed;display:table!important;box-sizing:border-box!important;
      width:100%!important;min-width:0!important;max-width:100%!important;
    }
    .wiki-export-preview .bases-table :is(th,td) {
      box-sizing:border-box!important;width:auto!important;min-width:0!important;max-width:none!important;
      height:auto!important;white-space:normal!important;overflow-wrap:anywhere!important;
      word-break:break-word!important;position:static!important;text-overflow:clip!important;overflow:visible!important;
    }
    .wiki-export-preview .bases-table :is(th,td) :is(span,a,code,strong,em) {
      width:auto!important;max-width:100%!important;min-width:0!important;white-space:normal!important;
      overflow-wrap:anywhere!important;word-break:break-word!important;position:static!important;
    }
    .wiki-export-preview .bases-warnings,.wiki-export-preview .bases-warning {
      box-sizing:border-box!important;width:auto!important;max-width:100%!important;height:auto!important;min-height:0!important;
    }
    .wiki-export-preview .bases-column-grip {display:none!important;}
    .wiki-export-preview table:not(.bases-table) {
      display:block!important;min-width:0!important;max-width:100%!important;overflow-x:auto!important;
      height:auto!important;min-height:0!important;max-height:none!important;overflow-y:visible!important;
    }
    @supports (transform:scale(tan(atan2(100px,200px)))) and (width:1cqw) {
      .wiki-export-preview .wiki-canvas-viewer {container-type:inline-size;}
      .wiki-export-preview .wiki-export-static-graph:not(.wiki-export-camera) {
        --export-graph-screen-width:min(100%,calc(var(--export-graph-width) * var(--export-diagram-growth,var(--export-media-scale,1)) * var(--export-diagram-adjustment,1) * var(--export-canvas-font-scale,1)));
        --export-graph-screen-height:auto;--export-graph-overflow:hidden;
        aspect-ratio:var(--export-graph-ratio);
        --export-responsive-scale:min(calc(var(--export-graph-scale) * var(--export-diagram-growth,var(--export-media-scale,1)) * var(--export-diagram-adjustment,1) * var(--export-canvas-font-scale,1)),tan(atan2(100cqw,var(--export-board-width))));
      }
    }
    .wiki-export-preview .wiki-drawio-viewer > svg[data-export-diagram-size="fit"] {
      --export-screen-media-width:100%;
    }
    @supports (transform:scale(tan(atan2(100px,200px)))) and (width:1cqw) {
      .wiki-export-preview .wiki-export-static-graph[data-export-diagram-size="fit"] {
        --export-graph-screen-width:100%;
        --export-responsive-scale:tan(atan2(100cqw,var(--export-board-width)));
      }
    }
    /* Export-only font overrides must take precedence over the computed
       inline styles copied from the original viewer. Bases and draw.io
       change text only; Canvas scales its complete graph instead. */
    .wiki-export-preview .bases-table[data-export-content-font],
    .wiki-export-preview .bases-table[data-export-content-font] :is(th,td,th *,td *) {
      font-size:var(--export-content-font)!important;line-height:1.4!important;
    }
    /* Canvas deliberately retains its original internal typography and
       layout. Font changes scale the complete coordinate system above,
       so neither Markdown line breaks nor card scroll extents change. */
    .wiki-export-preview .wiki-drawio-viewer > svg[data-export-content-font] :is(text,tspan) {
      font-size:var(--export-content-font)!important;
    }
    .wiki-export-preview .wiki-export-static-graph[data-export-content-font] :is(.canvas-node-content,.canvas-note-excerpt,.canvas-edge-label) {
      font-size:var(--export-content-font)!important;
    }
    .wiki-export-preview .wiki-export-static-graph[data-export-content-font] :is(.canvas-node-content,.canvas-note-excerpt) * {font-size:inherit!important;}
    .wiki-export-preview [data-export-content-family] :is(.canvas-node-content,.canvas-note-excerpt,.canvas-edge-label,text,tspan,th,td),
    .wiki-export-preview [data-export-content-family] :is(.canvas-node-content,.canvas-note-excerpt,th,td) * {
      font-family:var(--export-content-family)!important;
    }
    @media(max-width:550px){.wiki-export-preview{padding-inline:12px!important;}}
  }`;
  // Print only: use the full A4 reading area while retaining a comfortable
  // editorial type size. HTML exports keep their unchanged screen layout.
  const PRINT_STYLES = `@page { size:A4; margin:10mm 11mm 12mm; }
@media print {
  html,body {
    background:#fff!important;color:#2b3035!important;
    font-family:Arial,"Helvetica Neue",Helvetica,sans-serif!important;
    -webkit-print-color-adjust:exact;print-color-adjust:exact;
  }
  .wiki-export-preview {
    display:block!important;box-sizing:border-box!important;
    width:100%!important;max-width:100%!important;
    min-height:0!important;height:auto!important;overflow:visible!important;
    margin:0 auto!important;padding:0!important;flex:none!important;
    background:#fff!important;color:#2b3035!important;
    font-family:Arial,"Helvetica Neue",Helvetica,sans-serif!important;
    font-size:16px!important;line-height:1.47!important;
  }
  .wiki-export-preview p,.wiki-export-preview h1,.wiki-export-preview h2,
  .wiki-export-preview h3,.wiki-export-preview h4,.wiki-export-preview h5,
  .wiki-export-preview h6,.wiki-export-preview ul,.wiki-export-preview ol,
  .wiki-export-preview li,.wiki-export-preview blockquote,
  .wiki-export-preview pre,.wiki-export-preview details {
    box-sizing:border-box!important;min-width:0!important;
    width:auto!important;max-width:100%!important;
  }
  .wiki-export-preview p,.wiki-export-preview li,.wiki-export-preview blockquote {
    font-size:16px!important;line-height:1.47!important;letter-spacing:normal!important;
  }
  .wiki-export-preview p {margin:0 0 .62em!important;orphans:3;widows:3;}
  .wiki-export-preview ul,.wiki-export-preview ol {
    padding-left:1.5em!important;margin:.22em 0 .72em!important;
  }
  .wiki-export-preview li { margin:.08em 0!important; }
  .wiki-export-preview h1,.wiki-export-preview h2,.wiki-export-preview h3,
  .wiki-export-preview h4,.wiki-export-preview h5,.wiki-export-preview h6 {
    font-family:Arial,"Helvetica Neue",Helvetica,sans-serif!important;
    color:#292e34!important;font-weight:700!important;line-height:1.22!important;
    border:0!important;border-bottom:1px solid #c9d0d8!important;
    padding:0 0 .19em!important;margin:.95em 0 .4em!important;
    break-after:avoid-page!important;page-break-after:avoid!important;
  }
  .wiki-export-preview h1 {font-size:27px!important;}
  .wiki-export-preview h2 {font-size:21px!important;}
  .wiki-export-preview h3 {font-size:18px!important;}
  .wiki-export-preview h4,.wiki-export-preview h5,.wiki-export-preview h6 {font-size:16px!important;}
  .wiki-export-preview>h1:first-child,.wiki-export-preview>h2:first-child {
    margin-top:0!important;
  }
  .wiki-export-preview hr {
    border:0!important;border-top:1px solid #c9d0d8!important;
    margin:.75em 0!important;box-shadow:none!important;
  }
  .wiki-export-preview a[href] {
    color:#1675aa!important;text-decoration:underline!important;
    overflow-wrap:anywhere!important;
  }
  .wiki-export-preview blockquote {
    color:#555!important;background:transparent!important;
    border-left:3px solid #cfd5da!important;
    padding:.1em .8em!important;margin:.4em 0 .65em!important;
  }
  .wiki-export-preview pre,.wiki-export-preview pre code {
    max-width:100%!important;white-space:pre-wrap!important;
    overflow-wrap:anywhere!important;word-break:break-word!important;
    overflow:visible!important;
    font-size:12px!important;line-height:1.4!important;
  }
  .wiki-export-preview pre {
    padding:8px 11px!important;margin:.4em 0 .75em!important;
    background:#f6f7f8!important;border:1px solid #e1e4e7!important;
  }
  .wiki-export-preview table {
    display:table!important;box-sizing:border-box!important;
    width:100%!important;max-width:100%!important;min-width:0!important;
    table-layout:auto!important;border-collapse:collapse!important;
    overflow:visible!important;break-inside:auto!important;
  }
  /* Center narrow Markdown tables, but keep wide tables within printable
     width and preserve repeated headings/row pagination on multiple pages. */
  .wiki-export-preview table:not(.bases-table) {
    box-sizing:border-box!important;min-width:0!important;
    width:fit-content!important;max-width:100%!important;
    margin-left:auto!important;margin-right:auto!important;
  }
  /* A nested no-wrap span can force a whole table wider than A4, even when
     td itself wraps. Printable tables must be allowed to break long content. */
  .wiki-export-preview table:not(.bases-table) :is(span,code,a,strong,em) {
    white-space:normal!important;overflow-wrap:anywhere!important;
    word-break:break-word!important;
  }
  .wiki-export-preview .bases-table {
    width:100%!important;margin-left:auto!important;margin-right:auto!important;
  }
  .wiki-export-preview thead {display:table-header-group!important;}
  .wiki-export-preview tfoot {display:table-footer-group!important;}
  .wiki-export-preview tr {break-inside:avoid-page!important;page-break-inside:avoid!important;}
  .wiki-export-preview th,.wiki-export-preview td {
    position:static!important;white-space:normal!important;
    max-width:none!important;overflow:visible!important;
    overflow-wrap:anywhere!important;word-break:break-word!important;
    padding:5px 8px!important;line-height:1.4!important;
    font-size:12px!important;vertical-align:top!important;
    border-bottom:1px solid #dfe4e8!important;
  }
  .wiki-export-preview th {
    background:#f1f3f5!important;color:#292e34!important;font-weight:700!important;
  }
  .wiki-export-preview .visualization,
  .wiki-export-preview .wiki-export-static-graph,
  .wiki-export-preview .wiki-export-structured,
  .wiki-export-preview .wiki-drawio-viewer,
  .wiki-export-preview .wiki-export-pdf-pages img {
    box-sizing:border-box!important;max-width:100%!important;
    overflow:visible!important;break-inside:avoid-page!important;
    page-break-inside:avoid!important;
  }
  .wiki-export-preview img,.wiki-export-preview svg {
    display:inline-block;max-width:100%!important;
    max-height:245mm!important;object-fit:contain!important;
    break-inside:avoid-page!important;page-break-inside:avoid!important;
  }
  .wiki-export-preview .wiki-export-pdf-pages img {display:block!important;margin:0 auto 8px!important;}
  .wiki-export-preview .wiki-bases-viewer,.wiki-export-preview .bases-table-scroll {
    height:auto!important;min-height:0!important;max-height:none!important;
    overflow:visible!important;
  }
  .wiki-export-preview .wiki-drawio-viewer svg,
  .wiki-export-preview .visualization svg {overflow:visible!important;}
  .wiki-export-preview .canvas-node {box-sizing:border-box!important;}
  .wiki-export-preview .MathJax_MathML {max-width:100%!important;}
}`;
  // Computed CSS retains the current theme and syntax highlighting, without
  // requiring relative stylesheets or active scripts in the exported document.
  const STYLES = [
    'display','position','box-sizing','visibility','opacity','color','background-color','background-image',
    'background-size','background-position','background-repeat','background-origin','background-clip',
    'font-family','font-size','font-weight','font-style','font-variant','font-variant-ligatures','font-kerning','font-synthesis','font-feature-settings','text-rendering','-webkit-font-smoothing','-moz-osx-font-smoothing','line-height','letter-spacing','word-spacing',
    'text-align','text-transform','text-decoration','text-decoration-color','text-shadow','white-space',
    'overflow-wrap','word-break','vertical-align','list-style-type','list-style-position',
    'margin-top','margin-right','margin-bottom','margin-left',
    'padding-top','padding-right','padding-bottom','padding-left',
    'border-top','border-right','border-bottom','border-left','border-radius',
    'width','height','min-width','max-width','min-height','max-height',
    'overflow-x','overflow-y','flex','flex-direction','flex-wrap','align-items','justify-content',
    'gap','column-gap','row-gap','grid-template-columns','grid-template-rows','grid-column','grid-row',
    'transform','transform-origin','left','right','top','bottom','z-index','box-shadow',
    'border-collapse','border-spacing','table-layout','object-fit','aspect-ratio',
    'fill','fill-opacity','stroke','stroke-opacity','stroke-width','stroke-dasharray','stroke-linecap','stroke-linejoin',
    'text-anchor','paint-order','clip-path'
  ];
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g,character=>({
      '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
    })[character]);
  }
  function validTitle(title) {
    return String(title || 'Wiki preview').replace(/[\u0000-\u001f]/g,'').slice(0,160);
  }
  function fileName(path,extension) {
    let name = String(path || 'preview').split(/[\\/]/).pop().replace(/\.(?:md|markdown)$/i,'');
    name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().replace(/[.\s]+$/g,'');
    return (name.slice(0,110) || 'preview')+'.'+extension;
  }
  function isLocalResource(url) {
    return /^(?:blob:|data:)/i.test(url);
  }
  function isTrustedInlineReference(url) {
    return /^#[A-Za-z][\w.:-]*$/.test(url);
  }
  async function toDataUrl(url, budget) {
    if (/^data:/i.test(url)) {
      const approx = Math.ceil(url.length * .75);
      if (approx > MAX_RESOURCE_BYTES || budget.bytes+approx>MAX_TOTAL_BYTES)
        throw new Error('Embedded image or media exceeds the 32 MB per-file / 64 MB total export limit.');
      budget.bytes+=approx;
      return url;
    }
    if (!/^blob:/i.test(url)) throw new Error('A preview resource is not a local Blob and cannot be safely embedded.');
    const response=await fetch(url);
    if (!response.ok) throw new Error('A local preview resource could not be read for export.');
    const blob=await response.blob();
    if (blob.size>MAX_RESOURCE_BYTES || budget.bytes+blob.size>MAX_TOTAL_BYTES)
      throw new Error('The preview contains media exceeding the 32 MB per-file / 64 MB total export limit.');
    budget.bytes+=blob.size;
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error('Could not encode a local preview resource.'));
      reader.readAsDataURL(blob);
    });
  }
  async function themeSnapshot(preview,theme,format) {
    // Create an off-screen same-origin document with the actual light-theme
    // stylesheets. Never change the application's selected theme or print dark
    // inline CSS values. No scripts are copied, no external hosts are allowed.
    const frame=document.createElement('iframe');
    frame.setAttribute('aria-hidden','true');
    frame.tabIndex=-1;
    frame.style.cssText='position:fixed;left:-200vw;top:0;opacity:0;'+
      'pointer-events:none;border:0;height:950px;width:'+
      Math.max(760,preview.clientWidth||900)+'px;';
    document.body.append(frame);
    try {
      const doc=frame.contentDocument;
      doc.documentElement.dataset.theme=theme==='light'?'light':
        (document.documentElement.dataset.theme||'light');
      for(const key of ['centered','wikiTextSize','wikiFont','lineNumbers'])
        if(document.documentElement.dataset[key]!==undefined)
          doc.documentElement.dataset[key]=document.documentElement.dataset[key];
      for(const key of ['--wiki-user-text-size','--wiki-global-preview-size','--wiki-global-preview-family','--wiki-user-font-family']){
        const size=document.documentElement.style.getPropertyValue(key);
        if(size)doc.documentElement.style.setProperty(key,size);
      }
      const pending=[];
      for(const original of document.querySelectorAll('link[rel="stylesheet"],style')) {
        if (original.localName==='link') {
          // Mirror existing loaded CSSOM rules first. This is synchronous and
          // also works when the app is opened via file:// or setContent().
          try {
            const rules=Array.from(original.sheet?.cssRules||[]);
            if (rules.length) {
              const inline=doc.createElement('style');
              inline.textContent=rules.map(rule=>rule.cssText).join('\n');
              doc.head.append(inline);
              continue;
            }
          } catch (_) { /* Fall back to the original bundle-relative CSS link. */ }
          const relative=original.getAttribute('href')||'';
          // Only bundle-local relative stylesheets: never follow external URLs.
          if (!relative)continue;
          let uri,base;
          try {base=new URL(document.baseURI);uri=new URL(relative,base);}catch(_){continue;}
          const allowed=uri.protocol==='file:'&&base.protocol==='file:'||
            uri.origin===base.origin&&/^https?:$/.test(uri.protocol);
          // Plugin stylesheets use absolute local URLs. Permit only resources
          // under this application's directory, including on opaque file://.
          if(!allowed||!uri.href.startsWith(new URL('./',base).href))continue;
          const sheet=doc.createElement('link');
          sheet.rel='stylesheet';sheet.href=uri.href;
          pending.push(new Promise(resolve=>{
            sheet.addEventListener('load',resolve,{once:true});
            sheet.addEventListener('error',resolve,{once:true});
          }));
          doc.head.append(sheet);
        } else {
          const style=doc.createElement('style');
          style.textContent=original.textContent;
          doc.head.append(style);
        }
      }
      // The print copy must be light even if a stylesheet cannot be cloned.
      // Force only the main preview palette, leaving light-theme typography,
      // diagrams and syntax styles inherited from the copied offline CSS.
      if(theme==='light'){
        const lightPalette=doc.createElement('style');
        lightPalette.textContent=':root[data-theme="light"]{color-scheme:light;'+
          '--panel:#fff;--panel-alt:#f7f8fa;--text:#252c34;--muted:#677182;--line:#d9dde2;}'+
          '[data-theme="light"] .markdown-preview{background:#fff!important;'+
          'color:#252c34!important;}';
        doc.head.append(lightPalette);
      }
      const wrapper=doc.createElement('section');
      wrapper.className='pane preview-pane';
      const light=doc.importNode(preview,true);
      // Measure YAML in the expanded state used by every export, not the
      // closed live disclosure's zero-height descendants.
      for(const details of light.querySelectorAll('details.obsidian-properties:not(.canvas-node *),'+
        (format==='pdf'?'details.obsidian-callout:not(.canvas-node *)':'details.obsidian-properties:not(.canvas-node *)')))
        details.open=true;
      // PDF plug-ins are unnecessary in a measurement copy and can keep its
      // load/font-ready lifecycle pending indefinitely, especially on file://.
      for(const object of light.querySelectorAll('object'))object.type='application/x-wiki-export-placeholder';
      wrapper.append(light);doc.body.append(wrapper);
      // CSS is loaded from the same offline bundle, not the network.
      await Promise.race([Promise.all(pending),new Promise(resolve=>setTimeout(resolve,2500))]);
      await Promise.all(Array.from(doc.fonts).filter(face=>/Lato|Roboto Mono/.test(face.family)).map(face=>face.load()));
      await doc.fonts.ready;
      await Promise.all(Array.from(doc.images).map(img=>img.decode().catch(()=>{})));
      return {node:light,frame};
    } catch(error) {
      frame.remove();
      throw error;
    }
  }
  function copyStyle(source,target,captured=null) {
    if (!source || !target || source.nodeType!==1 || target.nodeType!==1) return;
    const css=captured||source.ownerDocument.defaultView.getComputedStyle(source);
    // MathML's UA display values are context-dependent. Serializing computed
    // `block math` on each mrow/mi/mfrac destroys its native mathematical layout.
    if(source.namespaceURI==='http://www.w3.org/1998/Math/MathML'){
      if(source.localName==='math'){
        target.style.color=css.color;target.style.fontSize=css.fontSize;
      }
      return;
    }
    for(const name of STYLES) {
      const value=css.getPropertyValue(name);
      if (!value || value==='initial' || value==='normal' && name==='background-image') continue;
      // CSS URL sources should never cause a network fetch from exported HTML.
      if (/\burl\(\s*["']?(?!(?:#|data:))/i.test(value)) continue;
      target.style.setProperty(name,value,captured?'important':'');
    }
    // SVG graphs contain their own inline geometry and marker definitions.
  }
  // Keep safe wiki-relative document paths in exported standalone HTML.
  // The old filter deleted all paths except http/mailto/#, silently turning
  // Markdown hyperlinks into ordinary, unclickable text. A relative target
  // only resolves if the corresponding file is available next to the HTML.
  function safeDocumentHref(href) {
    const value=String(href||'').trim();
    if(!value || /[\\\x00-\x1f\x7f]/.test(value))return false;
    if (/^(?:https?:\/\/|mailto:|#)/i.test(value))return true;
    if(value.startsWith('//')||value.startsWith('/')||value.startsWith('\\'))return false;
    if(/^[a-z][a-z0-9+.-]*:/i.test(value))return false;
    return true; // relative Markdown, documents, safe query/fragment paths
  }
  function cleanUrls(element) {
    Array.from(element.attributes).forEach(attribute=>{
      const name=attribute.name.toLowerCase();
      if (name.startsWith('on') || name==='srcset' || name==='formaction' ||
          name==='autofocus' || name==='autoplay' || name==='contenteditable')
        element.removeAttribute(attribute.name);
    });
    if (element.matches('a')) {
      const href=element.getAttribute('href')||'';
      if (!safeDocumentHref(href)) element.removeAttribute('href');
      element.setAttribute('rel','noopener noreferrer');
      element.removeAttribute('target');
    }
  }
  async function inlineMedia(original,copy,budget,cache) {
    const tags=['img','audio','video','source','object','image'];
    if (!tags.includes(original.localName)) return;
    for (const attribute of RESOURCE_ATTRS) {
      if (!original.hasAttribute(attribute)) continue;
      const raw=original.getAttribute(attribute);
      if (!raw) continue;
      // HTML image/video sources and SVG image links must be vault-local Blobs
      // or already embedded data. Never fetch http(s), file paths or javascript:.
      const isMedia = attribute==='src' || attribute==='data' || attribute==='poster' ||
        (original.localName==='image' && attribute.endsWith('href'));
      if (!isMedia) continue;
      const resolved=original[attribute] && typeof original[attribute]==='string' ?
        original[attribute] : raw;
      const candidate=isLocalResource(raw)?raw:resolved;
      if (!isLocalResource(candidate)) {
        copy.removeAttribute(attribute);
        continue;
      }
      let data=cache.get(candidate);
      if (!data) {data=await toDataUrl(candidate,budget);cache.set(candidate,data);}
      copy.setAttribute(attribute,data);
    }
    if (copy.localName==='audio' || copy.localName==='video') {
      copy.removeAttribute('autoplay');copy.removeAttribute('loop');
      copy.removeAttribute('preload');
    }
  }
  // Exported copies have no wiki app to navigate links. Preserve safe
  // external URLs, and translate within-note heading links to PDF/HTML #ids.
  function normalizeDocumentLinks(root,title,mapLink) {
    const headings=Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    // The editor assigns stable wiki-heading-* ids, which print to PDF as
    // actual internal destinations. Keep those ids rather than text-only TOC.
    headings.forEach((heading,index)=>{
      if(!heading.id) heading.id='wiki-export-heading-'+index;
    });
    function normalized(value) {
      try {value=decodeURIComponent(value);}catch(_){}
      return String(value).replace(/^#+/,'').normalize('NFC').trim().toLocaleLowerCase()
        .replace(/[\s_-]+/g,' ');
    }
    function toHeading(fragment) {
      const existing=Array.from(root.querySelectorAll('[id],a[name]')).find(node=>
        node.id===fragment||node.getAttribute('name')===fragment);
      if(existing)return existing.id||existing.getAttribute('name');
      const heading=global.LocalWikiNavigation?.findHeading(root,fragment);
      if(heading)return heading.id;
      const wanted=normalized(fragment);
      return headings.find(node=>normalized(node.id)===wanted ||
        normalized(node.textContent)===wanted)?.id || null;
    }
    for(const anchor of root.querySelectorAll('a[href]')) {
      const raw=anchor.getAttribute('href')||'';
      const rewritten=mapLink?.(raw);
      if(rewritten&&!raw.startsWith('#')){anchor.setAttribute('href',rewritten);continue;}
      let target=null;
      if (raw.startsWith('#')) target=toHeading(raw.slice(1));
      if (/^wiki:/i.test(raw) || /^[^:#?]+\.md(?:arkdown)?#/i.test(raw)) {
        let spec=/^wiki:/i.test(raw)?raw.slice(5):raw;
        try {spec=decodeURIComponent(spec);}catch(_){}
        const split=spec.indexOf('#');
        const file=split>=0?spec.slice(0,split):spec;
        const section=split>=0?spec.slice(split+1):'';
        const page=String(title).replace(/\.(?:md|markdown)$/i,'');
        const name=file.split('/').pop().replace(/\.(?:md|markdown)$/i,'');
        if (section && (!file || normalized(name)===normalized(page)))
          target=toHeading(section);
      }
      const mapped=!target&&mapLink?.(raw);
      if (target) anchor.setAttribute('href','#'+target);
      else if(mapped)anchor.setAttribute('href',mapped);
      else if (raw.startsWith('#') || /^wiki:/i.test(raw)) anchor.removeAttribute('href');
      // Other wiki-relative Markdown hrefs are intentionally retained; PDF
      // within-document destinations above still use stable heading IDs.
    }
  }

  function flattenVisualsForDocument(cloned,theme,layoutWidth,visualMetrics,liveVisible=false,cameras=[]) {
    // HTML exports retain adjustable, fully fitted graphs. PDF instead
    // freezes the user's actual visible camera, then fits that whole viewport
    // proportionally to the printable page without changing its composition.
    const maxWidth=theme==='light'?620:Math.max(760,layoutWidth||900);
    const maxHeight=theme==='light'?950:Infinity;
    const fit=(width,height)=>{
      const w=Number.isFinite(width)&&width>0?width:650;
      const h=Number.isFinite(height)&&height>0?height:400;
      return Math.min(1,maxWidth/w,maxHeight/h);
    };
    // Preserve the actual onscreen scale, not a second automatic fit.
    // Hidden Editor-only previews use a natural document fit instead.
    // Narrow standalone windows can still shrink to show the full graph.
    function screenScale(board,fallback){
      if(theme!=='current'||!liveVisible||!board)return fallback;
      try{
        const matrix=new DOMMatrixReadOnly(board.style.transform||'none');
        const zoom=Math.hypot(matrix.a,matrix.b);
        return Number.isFinite(zoom)&&zoom>0?Math.min(4,zoom):fallback;
      }catch(_){return fallback;}
    }
    const drawioZoom=new WeakMap();
    // PDF captures the actual viewport/camera, including the selected page,
    // zoom and pan, rather than fitting the full board a second time.
    for(const [index,viewer] of Array.from(cloned.querySelectorAll('.wiki-canvas-viewer,.wiki-drawio-viewer')).entries()){
      const camera=cameras[index],board=viewer.querySelector('.canvas-board,.drawio-board');
      const viewport=viewer.querySelector('.canvas-viewport,.drawio-viewport');
      if(!camera||!board||!viewport)continue;
      const outer=cloned.ownerDocument.createElement('div');
      outer.className='wiki-export-static-graph wiki-export-camera';
      outer.dataset.cameraWidth=String(camera.width);outer.dataset.cameraHeight=String(camera.height);
      outer.dataset.cameraTransform=camera.transform;
      outer.style.cssText='position:relative!important;box-sizing:border-box!important;display:block!important;width:'+camera.width+'px!important;height:'+camera.height+'px!important;min-height:0!important;max-height:none!important;overflow:hidden!important;margin:0 auto!important;';
      // Keep the entire original viewport, including the background grid,
      // borders, clipped cards, selected draw.io page and exact board offset.
      // Scale this fixed-size viewport as a unit, never reflow its contents.
      viewport.classList.add('wiki-export-camera-viewport');
      for(const [key,value] of Object.entries({
        position:'absolute',display:'block','box-sizing':'border-box',
        width:camera.width+'px',height:camera.height+'px',
        'min-width':'0','min-height':'0','max-width':'none','max-height':'none',
        margin:'0',left:'0',top:'0',right:'auto',bottom:'auto',
        overflow:'hidden',transform:'none','transform-origin':'0 0'
      }))viewport.style.setProperty(key,value,'important');
      board.style.setProperty('position','absolute','important');
      board.style.setProperty('inset','0 auto auto 0','important');
      board.style.setProperty('transform',camera.transform,'important');
      board.style.setProperty('transform-origin','0 0','important');
      board.classList.add('wiki-export-board');outer.append(viewport);viewer.replaceChildren(outer);
      viewer.classList.add('wiki-export-camera-viewer');
      viewer.style.cssText='display:block!important;width:100%!important;height:auto!important;overflow:visible!important;';
    }
    for(const viewer of cloned.querySelectorAll('.wiki-canvas-viewer')){
      if(viewer.classList.contains('wiki-export-camera-viewer'))continue;
      const board=viewer.querySelector('.canvas-board');
      if(!board)continue;
      const w=parseFloat(board.style.width)||850,h=parseFloat(board.style.height)||500;
      const scale=fit(w,h),screen=screenScale(board,scale);
      const outer=cloned.ownerDocument.createElement('div');
      outer.className='wiki-export-static-graph';
      outer.style.cssText='position:relative!important;box-sizing:border-box!important;'+
        'width:var(--export-graph-screen-width,'+Math.ceil(w*scale)+'px)!important;max-width:100%!important;'+
        'height:var(--export-graph-screen-height,'+Math.ceil(h*scale)+'px)!important;min-height:0!important;'+
        'overflow:var(--export-graph-overflow,visible)!important;display:block!important;margin:0 auto 12px!important;';
      outer.style.setProperty('--export-graph-width',Math.ceil(w*screen)+'px');
      if(liveVisible&&theme==='current')outer.style.setProperty('--export-diagram-growth','1');
      outer.style.setProperty('--export-graph-ratio',w+' / '+h);
      outer.style.setProperty('--export-graph-scale',String(screen));
      outer.style.setProperty('--export-board-width',w+'px');
      board.style.setProperty('position','absolute','important');
      board.style.setProperty('top','0','important');
      board.style.setProperty('left','0','important');
      board.style.setProperty('transform','scale(var(--export-responsive-scale,'+scale+'))','important');
      board.style.setProperty('transform-origin','0 0','important');
      board.classList.add('wiki-export-board');
      outer.append(board);
      viewer.replaceChildren(outer);
      viewer.style.cssText='display:block!important;width:100%!important;'+
        'max-width:100%!important;height:auto!important;min-height:0!important;'+
        'overflow:visible!important;break-inside:avoid;';
    }
    // draw.io uses a direct native SVG already. Export the current page SVG
    // without toolbar, viewport clipping or its interactive transform.
    for(const viewer of cloned.querySelectorAll('.wiki-drawio-viewer')){
      if(viewer.classList.contains('wiki-export-camera-viewer'))continue;
      const svg=viewer.querySelector('.drawio-board svg');
      if(!svg)continue;
      drawioZoom.set(svg,screenScale(svg.parentElement,0));
      viewer.replaceChildren(svg);
      viewer.style.cssText='display:block!important;max-width:100%!important;'+
        'width:100%!important;height:auto!important;overflow:visible!important;';
    }
    let diagramIndex=0;
    for(const svg of cloned.querySelectorAll(
      '.visualization svg, .wiki-drawio-viewer>svg')){
      // Do not alter Canvas connection-layer coordinates; scaling the entire
      // board retains pixel-perfect card positions and arrow endpoints.
      if(svg.closest('.wiki-export-static-graph'))continue;
      const box=svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number)||[];
      const pixels=value=>/^\s*\d+(?:\.\d+)?(?:px)?\s*$/i.test(value||'')?parseFloat(value):0;
      // Mermaid often writes width="100%". parseFloat("100%") == 100 is
      // NOT 100 actual pixels: it made diagrams tiny in HTML/PDF exports.
      // Measure the rendered preview SVG in the laid-out snapshot instead.
      const measured=svg.closest('.visualization')?visualMetrics[diagramIndex++]:null;
      const w=measured?.width||pixels(svg.getAttribute('width'))||box[2]||
        pixels(svg.style.width)||650;
      const h=measured?.height||pixels(svg.getAttribute('height'))||box[3]||
        pixels(svg.style.height)||400;
      const scale=fit(w,h);
      if(!svg.hasAttribute('viewBox')&&w>0&&h>0)
        svg.setAttribute('viewBox','0 0 '+w+' '+h);
      svg.setAttribute('width',String(Math.ceil(w*scale)));
      svg.setAttribute('height',String(Math.ceil(h*scale)));
      svg.style.setProperty('display','block','important');
      svg.style.setProperty('--export-natural-media-width',Math.ceil(w*(drawioZoom.get(svg)||scale))+'px');
      if(drawioZoom.has(svg)&&liveVisible&&theme==='current')svg.style.setProperty('--export-diagram-growth','1');
      svg.style.setProperty('width','var(--export-screen-media-width,'+Math.ceil(w*scale)+'px)','important');
      svg.style.setProperty('height','var(--export-screen-media-height,'+Math.ceil(h*scale)+'px)','important');
      svg.style.setProperty('max-width','100%','important');
      svg.style.setProperty('min-height','0','important');
      svg.style.setProperty('max-height','none','important');
      if(box.length===4&&box[2]>0&&box[3]>0)
        svg.style.setProperty('aspect-ratio',box[2]+' / '+box[3],'important');
      else svg.style.setProperty('aspect-ratio',w+' / '+h,'important');
      svg.style.setProperty('overflow','visible','important');
      svg.style.setProperty('margin','0 auto 12px','important');
    }
    for(const area of cloned.querySelectorAll('.bases-table-scroll')){
      // The viewer itself inherits the *clipped onscreen viewport height*
      // (e.g. 513px for a 1525px table). Growing just the table causes later
      // Canvas/draw.io embeds to overlap its rows in standalone HTML.
      const viewer=area.closest('.wiki-bases-viewer');
      if(viewer) {
        viewer.style.setProperty('height','auto','important');
        viewer.style.setProperty('min-height','0','important');
        viewer.style.setProperty('max-height','none','important');
        viewer.style.setProperty('overflow','visible','important');
      }
      for(const [key,value] of Object.entries({
        display:'block',width:'100%','min-width':'0','max-width':'100%',
        height:'auto','min-height':'0','max-height':'none',
        overflow:'var(--export-base-overflow,visible)'
      }))area.style.setProperty(key,value,'important');
      for(const table of area.querySelectorAll('.bases-table')){
        const font=table.style.fontSize;
        table.style.cssText='width:100%!important;min-width:0!important;'+
          'max-width:100%!important;table-layout:var(--export-base-layout,auto)!important;';
        if(font)table.style.fontSize=font;
        table.querySelectorAll('col').forEach(col=>col.removeAttribute('style'));
      }
    }
  }
  async function build(preview,{title='Wiki preview',theme='current',format='html',mapLink}={}) {
    await Promise.all(Array.from(document.fonts).filter(face=>/Lato|Roboto Mono/.test(face.family)).map(face=>face.load()));
    await document.fonts.ready;
    if (!preview || !preview.isConnected) throw new Error('No rendered preview is available.');
    // Always copy from a genuinely laid-out offscreen document, even in
    // Editor-only mode where the onscreen preview's width/height are zero.
    // This also avoids inheriting clipped scroll/viewport geometry.
    // Capture the live typography synchronously, before offscreen styles
    // load or the user can change the font/selection. Export screen CSS
    // sizes as actual pixels; print retains its independent typography.
    const live=[preview,...preview.querySelectorAll('*')];
    const typography=['font-family','font-size','font-weight','font-style','font-variant','font-variant-ligatures','line-height','letter-spacing','word-spacing'];
    const liveVisible=preview.getBoundingClientRect().width>0&&preview.getBoundingClientRect().height>0;
    const captureCamera=format==='pdf'&&theme==='current'&&liveVisible;
    const cameras=captureCamera?
      Array.from(preview.querySelectorAll('.wiki-canvas-viewer,.wiki-drawio-viewer')).map(viewer=>{
        const viewport=viewer.querySelector('.canvas-viewport,.drawio-viewport');
        const board=viewer.querySelector('.canvas-board,.drawio-board');
        const rect=viewport?.getBoundingClientRect();
        return rect?.width&&rect.height&&board?{width:rect.width,height:rect.height,
          transform:getComputedStyle(board).transform}:null;
      }):[];
    const liveStyles=theme==='current'?live.map(el=>{
      const style=el.ownerDocument.defaultView.getComputedStyle(el);
      // Only PDF cameras need exact used geometry from the live viewport.
      // Capture it now, before the asynchronous offscreen layout can alter
      // responsive card wrapping or resolve a different font/label width.
      const camera=captureCamera&&el.closest('.canvas-viewport,.drawio-viewport')?
        Object.fromEntries([...new Set([...STYLES,'clip-path','stroke-opacity'])].map(key=>[key,style.getPropertyValue(key)])):null;
      return {tag:el.localName,values:typography.map(key=>style.getPropertyValue(key)),camera,
        transform:el.matches('.canvas-board,.drawio-board')?style.transform:null};
    }):[];
    const livePreviewStyle=preview.ownerDocument.defaultView.getComputedStyle(preview);
    const liveWidth=preview.clientWidth;
    const liveInnerWidth=liveWidth-(parseFloat(livePreviewStyle.paddingLeft)||0)-(parseFloat(livePreviewStyle.paddingRight)||0);
    const snapshot=await themeSnapshot(preview,theme,format);
    const source=snapshot.node;
    try {
    const visualMetrics=Array.from(source.querySelectorAll('.visualization svg')).map(svg=>{
      const rect=svg.getBoundingClientRect();
      return {width:rect.width,height:rect.height};
    });
    const layoutWidth=Math.max(760,source.clientWidth||900);
    const cloned=source.cloneNode(true);
    normalizeDocumentLinks(cloned,title,mapLink);
    const originals=[source,...source.querySelectorAll('*')];
    const copies=[cloned,...cloned.querySelectorAll('*')];
    const budget={bytes:0},cache=new Map();
    for(let i=0;i<originals.length;i++){
      const original=originals[i],copy=copies[i];
      if (!original || !copy || original.nodeType!==1 || copy.nodeType!==1) continue;
      cleanUrls(copy);
      // Do not clone an untrusted stylesheet into a standalone HTML document.
      if (copy.localName!=='style'){
        const actual=liveStyles[i];
        const captured=actual?.tag===original.localName&&liveStyles.length===originals.length?actual.camera:null;
        copyStyle(original,copy,captured?{getPropertyValue:key=>captured[key]||'',color:captured.color,fontSize:captured['font-size']}:null);
        // The offscreen snapshot has a different viewport width and may
        // resolve responsive font sizes differently from the visible app.
        if(actual?.tag===original.localName&&liveStyles.length===originals.length&&
          original.namespaceURI!=='http://www.w3.org/1998/Math/MathML'){
          typography.forEach((key,j)=>{
            if(actual.values[j])copy.style.setProperty(key,actual.values[j],captured?'important':'');
          });
          if(liveVisible&&actual.transform)copy.style.setProperty('transform',actual.transform,captured?'important':'');
        }
      }
      await inlineMedia(original,copy,budget,cache);
      if(original.matches('img,audio,video')&&!original.closest('.wiki-canvas-viewer,.wiki-export-pdf-pages')){
        const natural=parseFloat(original.ownerDocument.defaultView.getComputedStyle(original).width);
        if(Number.isFinite(natural)&&natural>0)copy.style.setProperty('--export-natural-media-width',natural+'px');
      }
    }
    // Preserve pixels for genuine HTML canvas-based diagrams; HTML cloneNode
    // alone never copies a <canvas> bitmap. No external image requests.
    const originalCanvases=source.querySelectorAll('canvas');
    const exportedCanvases=cloned.querySelectorAll('canvas');
    for(let i=0;i<originalCanvases.length;i++){
      try {
        const original=originalCanvases[i],copy=exportedCanvases[i];
        if(!copy||!original.width||!original.height)continue;
        const img=cloned.ownerDocument.createElement('img');
        img.setAttribute('src',original.toDataURL('image/png'));
        img.setAttribute('alt','Rendered diagram');
        img.style.cssText=copy.style.cssText;
        copy.replaceWith(img);
      }catch(_){ /* Keep the non-raster canvas fallback if extraction is blocked. */ }
    }
    const mathStyles=global.LocalWikiMathExport?await global.LocalWikiMathExport.render(source,cloned):'';
    // Snapshot height constraints from the live scroller must not clip
    // ordinary document tables. Keep the captured Canvas camera intact.
    for(const table of cloned.querySelectorAll('table')){
      if(table.closest('.canvas-node'))continue;
      for(const element of [table,...table.querySelectorAll('thead,tbody,tfoot,tr,th,td')]){
        element.style.setProperty('height','auto','important');
        element.style.setProperty('min-height','0','important');
        element.style.setProperty('max-height','none','important');
        element.style.setProperty('overflow-y','visible','important');
      }
    }
    flattenVisualsForDocument(cloned,theme,layoutWidth,visualMetrics,liveVisible,cameras);
    if(global.LocalWikiPdfExport)
      await global.LocalWikiPdfExport.render(cloned,budget,{maxBytes:MAX_TOTAL_BYTES,originalPages:format==='pdf'});
    // The live Markdown renderer nests structured attachment <span>s inside
    // <p>s. Its snapshot copied a fixed, scroll-viewport-sized height to BOTH
    // elements. Simply removing the grey span is not enough: the leftover <p>
    // stays ~580px tall and pushes the actual SVG below an empty rectangle.
    // Rebuild these as real block-level elements, never <p><section> (invalid
    // HTML which the standalone browser would silently reparent).
    for(const embed of Array.from(cloned.querySelectorAll('.wiki-structured-embed'))) {
      const visual=embed.querySelector('.wiki-canvas-viewer,.wiki-drawio-viewer,.wiki-bases-viewer');
      if(!visual)continue;
      const clean=cloned.ownerDocument.createElement('section');
      clean.className='wiki-export-structured';
      clean.style.cssText='display:block;position:relative;box-sizing:border-box;'+
        'width:100%;max-width:100%;margin:14px auto;padding:0;'+
        'background:transparent;border:0;height:auto;min-height:0;overflow:visible;';
      const path=embed.querySelector('.attachment-label')?.textContent?.trim();
      if(path){
        const label=cloned.ownerDocument.createElement('span');
        label.className='wiki-export-attachment-label';label.textContent=path;
        clean.append(label);
      }
      clean.append(visual);
      const paragraph=embed.parentElement;
      if(paragraph?.localName==='p') {
        const before=paragraph.cloneNode(false),after=paragraph.cloneNode(false);
        before.style.setProperty('height','auto','important');
        after.style.setProperty('height','auto','important');
        let passed=false;
        for(const node of Array.from(paragraph.childNodes)){
          if(node===embed){passed=true;continue;}
          (passed?after:before).append(node);
        }
        const meaningful=element=>element.children.length>0 ||
          Boolean(element.textContent.trim());
        const replacements=[];
        if(meaningful(before))replacements.push(before);
        replacements.push(clean);
        if(meaningful(after))replacements.push(after);
        paragraph.replaceWith(...replacements);
      } else {
        embed.replaceWith(clean);
      }
    }
    // Standalone image paragraphs get the same media frame, but inline
    // icons and images inside prose or structured viewers stay untouched.
    for(const paragraph of cloned.querySelectorAll('p')){
      const img=paragraph.querySelector(':scope > img');
      const existing=paragraph.querySelector(':scope > .attachment-label');
      const standalone=img&&Array.from(paragraph.childNodes).every(node=>
        node===img||node===existing||(node.nodeType===3&&!node.textContent.trim()));
      if(!standalone||paragraph.closest('.wiki-export-structured,.wiki-attachment-embed,.visualization'))continue;
      paragraph.classList.add('wiki-export-image-frame');
      const path=img.getAttribute('title');
      if(existing){existing.className='wiki-export-attachment-label';}
      else if(path&&img.hasAttribute('data-local-source')){
        const label=cloned.ownerDocument.createElement('span');
        label.className='wiki-export-attachment-label';label.textContent=path;
        paragraph.prepend(label);
      }
    }
    // YAML is visible by default in both HTML and PDF. Native disclosure
    // remains interactive in the exported HTML; the live note is unchanged.
    for(const details of cloned.querySelectorAll('details.obsidian-properties:not(.wiki-export-camera *)')){
      details.open=true;
      for(const key of ['height','max-height','min-height','overflow','overflow-x','overflow-y'])
        details.style.removeProperty(key);
      details.style.setProperty('height','auto','important');
      details.style.setProperty('overflow','visible','important');
      const summary=details.querySelector(':scope > summary');
      if(summary){
        summary.style.setProperty('display','list-item','important');
        summary.style.setProperty('height','auto','important');
        summary.style.setProperty('overflow','visible','important');
        summary.style.setProperty('cursor','pointer','important');
      }
      for(const content of details.querySelectorAll('pre')){
        content.style.setProperty('display','block','important');
        content.style.setProperty('height','auto','important');
        content.style.setProperty('max-height','none','important');
        content.style.setProperty('overflow','visible','important');
        content.style.setProperty('white-space','pre-wrap','important');
      }
    }
    // PDF is a complete reading copy. Expand folded document callouts,
    // but do not change the prepared camera or the live note.
    if(format==='pdf')for(const details of cloned.querySelectorAll('details.obsidian-callout:not(.wiki-export-camera *)')){
      details.open=true;
      for(const el of [details,...details.children]){
        for(const key of ['height','min-height','max-height','overflow','overflow-x','overflow-y'])el.style.removeProperty(key);
      }
    }
    // Bases uses buttons for interactive row navigation. Removing every
    // button from a standalone document erased the corresponding note names.
    // Keep their plain, non-interactive labels in exported tables.
    for(const button of cloned.querySelectorAll('.bases-open-note')){
      const href=mapLink?.('wiki:'+encodeURIComponent(button.title));
      const label=cloned.ownerDocument.createElement(href?'a':'span');
      if(href)label.setAttribute('href',href);
      label.className='wiki-export-base-note';
      label.textContent=button.textContent;
      for(const key of typography){
        const value=button.style.getPropertyValue(key);
        if(value)label.style.setProperty(key,value);
      }
      button.replaceWith(label);
    }
    if (theme==='light') {
      // Explicit final guarantee for the native PDF document, independent of
      // the source theme or any user-configured stylesheet load delays.
      cloned.style.setProperty('background-color','#fff','important');
      cloned.style.setProperty('color','#252c34','important');
    }
    for(const warning of cloned.querySelectorAll('.wiki-bases-viewer .bases-warnings > .bases-warning')){
      if(/^Showing first \d+ matches\.$/.test(warning.textContent.trim()))warning.remove();
    }
    for(const warnings of cloned.querySelectorAll('.bases-warnings')){
      if(!warnings.children.length)warnings.remove();
    }
    // Attachment path captions are live-only, not document content.
    cloned.querySelectorAll('.attachment-label,.wiki-export-attachment-label').forEach(node=>node.remove());
    // Task controls are interactive only in the live wiki. Preserve the
    // current state as static text before removing form controls in exports.
    for(const box of cloned.querySelectorAll('.wiki-task-checkbox')){
      const input=box.querySelector('input[type="checkbox"]');
      if(!input)continue;
      const checked=input.checked;
      box.textContent=checked?'☑':'☐';box.setAttribute('role','checkbox');
      box.setAttribute('aria-checked',String(checked));box.setAttribute('aria-disabled','true');
    }
    cloned.querySelectorAll(REMOVE+',.drawio-tabs,.drawio-controls,.drawio-summary,'+
      '.bases-tabs,.bases-intro,.bases-status,.structured-embed-header,'+
      '.canvas-controls,.canvas-summary,.canvas-hint,.drawio-hint,.bases-controls-row,.bases-column-grip').forEach(node=>node.remove());
    // Drop captured widths/heights from normal document blocks, including
    // nested prose inside quotes, callouts and list items. Retain the
    // exact geometry of SVG internals, Canvas cards and media viewports.
    for(const el of cloned.querySelectorAll('p,h1,h2,h3,h4,h5,h6,ul,ol,li,blockquote,pre,details,summary,nav,hr,section,div')){
      if(el.hidden||el.namespaceURI!=='http://www.w3.org/1999/xhtml'||
        el.closest('svg,.katex,.wiki-export-static-graph,.wiki-export-camera,.wiki-canvas-viewer,.wiki-drawio-viewer,.wiki-attachment-embed,.wiki-export-image-frame'))continue;
      for(const key of ['width','height','min-width','max-width','min-height','max-height','overflow','overflow-x','overflow-y'])
        el.style.removeProperty(key);
      // Explicitly allow wrapping of prose that was measured at a wider
      // viewport; keep the whitespace semantics of fenced code.
      if(el.matches('p,li,blockquote,summary,.obsidian-callout,.obsidian-callout-title')){
        el.style.setProperty('white-space','normal','important');
        el.style.setProperty('overflow-wrap','anywhere','important');
      }
    }
    for(const table of cloned.querySelectorAll('table')){
      if(table.closest('.canvas-node'))continue;
      for(const el of [table,...table.querySelectorAll('thead,tbody,tfoot,tr,th,td')]){
        for(const key of ['width','min-width','max-width','height','min-height','max-height','overflow','overflow-x','overflow-y','top','bottom','left','right'])
          el.style.removeProperty(key);
        el.style.setProperty('position','static','important');
        el.style.setProperty('overflow','visible','important');
        if(el.matches('th,td')){
          el.style.setProperty('white-space','normal','important');
          el.style.setProperty('overflow-wrap','anywhere','important');
        }
      }
      // Tables may use the responsive CSS below rather than the live
      // block/scroll layout. Preserve all rows and native table semantics.
      table.style.removeProperty('display');
      table.querySelectorAll('col').forEach(col=>col.removeAttribute('style'));
    }
    // Reject remaining references that would require an external resource, while
    // preserving anchors, gradient markers and SVG clip-path IDs.
    for (const element of cloned.querySelectorAll('*')) {
      Array.from(element.attributes).forEach(attribute=>{
        const attr=attribute.name.toLowerCase(),value=attribute.value;
        if (attr.startsWith('on') || attr==='srcset' || attr==='autoplay') element.removeAttribute(attribute.name);
        if (RESOURCE_ATTRS.includes(attr) &&
            (attr!=='href' || element.localName!=='a') &&
            !isLocalResource(value) && !isTrustedInlineReference(value))
          element.removeAttribute(attribute.name);
      });
    }
    const renderedStyle=source.ownerDocument.defaultView.getComputedStyle(source);
    const color=renderedStyle.color || '#222';
    const background=renderedStyle.backgroundColor || '#fff';
    const width=Math.max(760,Math.round(source.clientWidth || source.getBoundingClientRect().width || 900));
    const innerWidth=theme==='current'&&liveVisible&&liveInnerWidth>0?liveInnerWidth:
      Math.max(1,width-(parseFloat(renderedStyle.paddingLeft)||0)-(parseFloat(renderedStyle.paddingRight)||0));
    // Scale the reading column relative to the selected theme's normal size.
    // Measure default in the offscreen snapshot; never change live settings.
    const selectedSize=parseFloat(theme==='current'?liveStyles[0]?.values[1]:renderedStyle.fontSize)||14;
    const sourceRoot=source.ownerDocument.documentElement;
    const previousSize=sourceRoot.dataset.wikiTextSize;
    sourceRoot.dataset.wikiTextSize='default';
    const defaultSize=parseFloat(source.ownerDocument.defaultView.getComputedStyle(source).fontSize)||14;
    if(previousSize===undefined)delete sourceRoot.dataset.wikiTextSize;
    else sourceRoot.dataset.wikiTextSize=previousSize;
    const expansion=Math.max(1,selectedSize/defaultSize);
    const centered=source.ownerDocument.documentElement.dataset.centered!=='false';
    const rootStyle=source.ownerDocument.defaultView.getComputedStyle(source.ownerDocument.documentElement);
    for(const key of ['width','min-width','max-width','margin-left','margin-right','padding-left','padding-right'])
      cloned.style.removeProperty(key);
    if(theme==='current')cloned.style.setProperty('font-size',selectedSize+'px');
    cloned.style.setProperty('--export-column-width',Math.round(innerWidth*expansion+48)+'px');
    cloned.style.setProperty('--export-media-scale',String(expansion));
    cloned.style.setProperty('--export-frame-line',rootStyle.getPropertyValue('--line').trim()||'#d9dde2');
    cloned.style.setProperty('--export-frame-bg',rootStyle.getPropertyValue('--panel-alt').trim()||background);
    cloned.style.setProperty('--export-frame-label',rootStyle.getPropertyValue('--muted').trim()||color);
    const name=validTitle(title);
    // Stable readable fragments also let separately exported wiki pages link
    // to headings without needing the destination document at export time.
    const slugs=new Map(),ids=new Set(Array.from(cloned.querySelectorAll('[id]'),el=>el.id));
    for(const heading of cloned.querySelectorAll('h1,h2,h3,h4,h5,h6')){
      const slug=global.LocalWikiNavigation?.headingSlug(heading.textContent);
      if(!slug)continue;
      const count=slugs.get(slug)||0;slugs.set(slug,count+1);
      const id=slug+(count?'-'+count:'');if(ids.has(id))continue;
      const alias=cloned.ownerDocument.createElement('span');alias.id=id;
      alias.setAttribute('aria-hidden','true');heading.prepend(alias);ids.add(id);
    }
    // Inline style snapshot is self-contained; no libraries, fonts, network or
    // scripts are referenced. Print-specific rules only remove viewport clipping.
    const fontStyles=global.LocalWikiFontStyles||Array.from(document.styleSheets).flatMap(sheet=>{
      try{return Array.from(sheet.cssRules).filter(rule=>rule.type===5&&/data:font\//.test(rule.cssText)).map(rule=>rule.cssText);}
      catch(_){return [];}
    }).join('\n');
    const stackedit=document.documentElement.dataset.theme==='stackedit'&&theme==='current';
    const headingRules=stackedit?'.wiki-export-preview :is(h1,h2)::after{content:"";display:block;position:relative;top:.33em;border-bottom:1px solid rgba(128,128,128,.33);}':'';
    const html='<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'+
      '<meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<meta name="referrer" content="no-referrer">'+
      '<title>'+escapeHtml(name)+'</title>\n<style>'+
      fontStyles+mathStyles+headingRules+
      'html{--export-accent:'+(rootStyle.getPropertyValue('--accent').trim()||'#bd3c39')+';background:'+background+';color:'+color+';-webkit-text-size-adjust:100%;text-size-adjust:100%;}'+
      'body{margin:0;padding:0;background:'+background+';color:'+color+';'+
      'font-family:system-ui,-apple-system,Segoe UI,Arial,sans-serif;-webkit-font-smoothing:'+renderedStyle.getPropertyValue('-webkit-font-smoothing')+';}'+
      '.wiki-export-preview{margin:0 auto;max-width:100%;width:'+width+'px;'+
      'height:auto!important;min-height:0!important;overflow:visible!important;flex:none!important;}'+
      '.wiki-export-preview .visualization{overflow:visible!important;}'+
      '.wiki-export-preview .wiki-export-structured{background:transparent;'+
      'border:0;padding:0;overflow:visible;}'+
      '.wiki-export-preview details.obsidian-properties:not(.wiki-export-camera *){height:auto!important;'+
      'max-height:none!important;overflow:visible!important;}'+
      '.wiki-export-preview details.obsidian-properties>summary:not(.wiki-export-camera *){display:list-item!important;'+
      'height:auto!important;overflow:visible!important;cursor:pointer!important;}'+
      '.wiki-export-preview details.obsidian-properties pre:not(.wiki-export-camera *){display:block!important;'+
      'height:auto!important;max-height:none!important;white-space:pre-wrap!important;'+
      'overflow:visible!important;}'+
      '.wiki-export-preview .wiki-bases-viewer{height:auto!important;'+
      'max-height:none!important;min-height:0!important;overflow:visible!important;}'+
      '.wiki-export-preview .wiki-export-pdf-pages{height:auto!important;'+
      'max-height:none!important;overflow:visible!important;}'+
      'img,svg{max-width:100%;}'+
      CENTER_MEDIA_STYLES+
      SCREEN_STYLES+
      DOCUMENT_FLOW_STYLES+
      PRINT_STYLES+
      '</style></head><body>\n'+
      '<main class="wiki-export-preview markdown-preview" data-export-theme="'+escapeHtml(sourceRoot.dataset.theme||'light')+'" data-centered="'+centered+'" style="'+escapeHtml(cloned.style.cssText)+'">'+cloned.innerHTML+
      '</main>\n</body></html>';
    return html;
    } finally {snapshot.frame.remove();}
  }
  function waitForReady(preview,isPending=()=>false) {
    return new Promise((resolve,reject)=>{
      let quietSince=Date.now(),done=false;
      const observer=new MutationObserver(()=>{quietSince=Date.now();});
      const cleanup=()=>{if(done)return;done=true;observer.disconnect();clearInterval(timer);};
      const timer=setInterval(()=>{
        if (!preview.isConnected){cleanup();reject(new Error('The preview was closed during export.'));return;}
        const images=Array.from(preview.querySelectorAll('img'));
        const loading=images.some(image=>image.getAttribute('src') && !image.complete);
        const visualPending=!!preview.querySelector('[data-export-pending="true"],.drawio-loading,.canvas-note-loading');
        if (!loading && !visualPending && !isPending() && Date.now()-quietSince>=400) {
          cleanup();resolve();return;
        }
        if (Date.now()-start>=10000){
          cleanup();reject(new Error('The preview is still rendering. Wait for diagrams and images to finish, then try again.'));
        }
      },100);
      const start=Date.now();
      observer.observe(preview,{subtree:true,childList:true,attributes:true,
        attributeFilter:['src','style','width','height']});
    });
  }
  function downloadHtml(html,filename) {
    const blob=new Blob([html],{type:'text/html;charset=utf-8'});
    const url=URL.createObjectURL(blob);
    const link=document.createElement('a');
    link.href=url;link.download=filename;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),15000);
  }
  function openPrintWindow(title='Preparing PDF preview…') {
    // Must open synchronously from the real click, before asynchronous
    // image/diagram serialization, to avoid browser popup blocking.
    const popup=global.open('','_blank');
    if (!popup) throw new Error('The browser blocked the preview window. Allow this popup and try again.');
    popup.document.open();
    popup.document.write('<!doctype html><html><head><title>'+escapeHtml(title)+'</title></head>'+
      '<body><p>Preparing the local document preview…</p></body></html>');
    popup.document.close();
    return popup;
  }
  function showHtmlPreview(html,popup,filename,onLocalLink) {
    if (!popup || popup.closed) throw new Error('The HTML preview tab was closed.');
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    // This toolbar exists only in the preview tab, not in the downloadable
    // standalone HTML. Download is a user-triggered link to a local Blob.
    const doc=popup.document;
    // Chromium can assign a different browser zoom to an about:blank tab
    // than to the local file:// application. Match apparent CSS-pixel size
    // in the live preview only; the downloaded file keeps true CSS pixels.
    const main=doc.querySelector('main.wiki-export-preview');
    function matchPreviewZoom(){
      if(!main||popup.closed)return;
      const ratio=global.devicePixelRatio/popup.devicePixelRatio;
      if(Number.isFinite(ratio)&&ratio>=0.25&&ratio<=5)
        main.style.zoom=String(ratio);
    }
    matchPreviewZoom();
    // A deliberate later zoom in the export tab remains under user control.
    const toolbar=doc.createElement('nav');
    toolbar.setAttribute('aria-label','HTML preview actions');
    toolbar.className='wiki-html-preview-toolbar';
    const save=doc.createElement('a');
    save.textContent='Download HTML';
    save.download=filename;
    let downloadUrl=popup.URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
    save.href=downloadUrl;
    const close=doc.createElement('button');
    close.type='button';close.textContent='Close preview';
    close.addEventListener('click',()=>popup.close());
    toolbar.append(save,close);
    const style=doc.createElement('style');
    style.textContent='.wiki-html-preview-toolbar{position:sticky;top:0;z-index:10000;'+
      'display:flex;gap:10px;align-items:center;justify-content:flex-end;'+
      'padding:9px 16px;background:#f5f7f9;color:#252c34;border-bottom:1px solid #d9dde2;'+
      'font:13px system-ui,Arial,sans-serif}'+
      '.wiki-html-preview-toolbar a,.wiki-html-preview-toolbar button{'+
      'display:inline-flex;align-items:center;padding:7px 12px;'+
      'border:1px solid var(--export-accent,#bd3c39);border-radius:6px;background:#fff;'+
      'color:inherit;text-decoration:none;cursor:pointer;font:inherit}'+
      '.wiki-html-attachment-header{display:flex;align-items:center;justify-content:space-between;'+
      'flex-wrap:wrap;gap:6px 12px;margin:0 0 8px;min-width:0;}'+
      '.wiki-export-preview .wiki-html-attachment-header>.wiki-export-attachment-label{'+
      'flex:1 1 160px;min-width:0;margin:0!important;}'+
      '.wiki-html-diagram-controls{display:flex;justify-content:flex-end;align-items:center;'+
      'flex:0 1 auto;flex-wrap:wrap;gap:8px;margin:0 0 0 auto;padding:0;'+
      'font:12px/1.3 system-ui,Arial,sans-serif;color:inherit;}'+
      '.wiki-html-diagram-controls label{display:inline-flex;align-items:center;gap:5px;margin:0;font:inherit;white-space:nowrap;}'+
      '.wiki-html-diagram-controls select{color-scheme:light;color:#243140;background:#f8f8f8;font:inherit;padding:4px 6px;border:1px solid #87909b;'+
      'border-radius:5px;}'+
      '.wiki-html-diagram-controls option{background:#f8f8f8;color:#243140;}'+
      '@media print{.wiki-html-preview-toolbar,.wiki-html-diagram-controls{display:none!important}}';
    doc.head.append(style);
    doc.body.prepend(toolbar);
    // Each attachment has its own export-only typography; graph scale is
    // independent. The main preview's typography is never changed.
    const attachmentSelector='.wiki-export-static-graph,.wiki-drawio-viewer > svg,.bases-table';
    const attachments=Array.from(main?.querySelectorAll(attachmentSelector)||[]);
    const sizes=['original','50','75','90','110','125','150','175','200','fit'];
    const fonts=['original','global',...Array.from({length:15},(_,i)=>String(i+12))];
    const globalFont=main?popup.getComputedStyle(main).fontSize:'14px';
    let downloadDocument=null,downloadAttachments=null;
    function setDiagramSize(diagram,value){
      if(value==='original'){
        diagram.removeAttribute('data-export-diagram-size');
        diagram.style.removeProperty('--export-diagram-adjustment');
      }else{
        diagram.setAttribute('data-export-diagram-size',value);
        if(value==='fit')diagram.style.removeProperty('--export-diagram-adjustment');
        else diagram.style.setProperty('--export-diagram-adjustment',String(Number(value)/100));
      }
    }
    function setContentFont(target,value){
      if(value==='original'){
        target.removeAttribute('data-export-content-font');
        target.style.removeProperty('--export-content-font');
        target.style.removeProperty('--export-canvas-font-scale');
      }else{
        const size=value==='global'?globalFont:value+'px';
        target.setAttribute('data-export-content-font',value);
        target.style.removeProperty('--export-canvas-font-scale');
        target.style.setProperty('--export-content-font',size);
      }
    }
    const families={original:'',global:main?popup.getComputedStyle(main).fontFamily:'system-ui',
      lato:'Lato,"Helvetica Neue",Helvetica,sans-serif',system:'system-ui,sans-serif',
      serif:'Georgia,"Times New Roman",serif',mono:'"Roboto Mono",monospace'};
    function setContentFamily(target,value){
      if(value==='original'){target.removeAttribute('data-export-content-family');target.style.removeProperty('--export-content-family');}
      else {target.setAttribute('data-export-content-family',value);target.style.setProperty('--export-content-family',families[value]);}
    }
    function updateDownload(index,apply,value){
      // Modify a detached copy of the ORIGINAL exported HTML, not the live
      // tab (which has controls, navigation handlers and a zoom override).
      if(!downloadDocument){
        downloadDocument=new popup.DOMParser().parseFromString(html,'text/html');
        downloadAttachments=downloadDocument.querySelectorAll(attachmentSelector);
      }
      const target=downloadAttachments[index];
      if(!target)return;
      apply(target,value);
      const content='<!doctype html>\n'+downloadDocument.documentElement.outerHTML;
      const previous=downloadUrl;
      downloadUrl=popup.URL.createObjectURL(new Blob([content],{type:'text/html;charset=utf-8'}));
      save.href=downloadUrl;
      popup.URL.revokeObjectURL(previous);
    }
    attachments.forEach((target,index)=>{
      const isBase=target.matches('.bases-table');
      const name=isBase?'Bases':target.matches('svg')?'draw.io':'Canvas';
      const frame=target.closest('.wiki-export-structured');
      const controls=doc.createElement('div');
      controls.className='wiki-html-diagram-controls';
      function picker(caption,kind,values,format,attribute,apply){
        const label=doc.createElement('label');
        label.textContent=caption+' ';
        const select=doc.createElement('select');
        select.className=kind==='size'?'wiki-html-diagram-size':kind==='family'?'wiki-html-attachment-family':'wiki-html-attachment-font';
        select.setAttribute('aria-label',name+' export '+(kind==='size'?'size':kind==='family'?'font family':'font size'));
        select.title=kind==='size'?'Scale this entire diagram, or fit the available width':
          'Change only the attachment text; Original restores the exported font sizes';
        for(const value of values){
          const option=doc.createElement('option');
          option.value=value;option.textContent=format(value);select.append(option);
        }
        select.value=target.getAttribute(attribute)||'original';
        select.addEventListener('change',()=>{
          if(!values.includes(select.value))return;
          apply(target,select.value);
          updateDownload(index,apply,select.value);
        });
        label.append(select);controls.append(label);
      }
      if(!isBase)picker('Graph size','size',sizes,
        value=>value==='original'?'Original':value==='fit'?'Fit width':value+'%',
        'data-export-diagram-size',setDiagramSize);
      picker('Font size','font',fonts,
        value=>value==='original'?'Original':value==='global'?'Global':value+' px',
        'data-export-content-font',setContentFont);
      picker('Font','family',Object.keys(families),
        value=>({original:'Original',global:'Global',lato:'Lato',system:'System',serif:'Serif',mono:'Roboto Mono'})[value],
        'data-export-content-family',setContentFamily);

      // Add a generic attachment type beside the preview-only controls.
      // No filename is included in the exported document or download.
      const holder=frame||target.parentElement;
      const header=doc.createElement('div');header.className='wiki-html-attachment-header';
      const title=doc.createElement('span');
      title.textContent=name;
      title.classList.add('wiki-export-attachment-label');
      header.append(title,controls);
      if(frame)holder.prepend(header);
      else holder.insertBefore(header,target);
    });
    // Only the live HTML preview tab can ask its opener to show another wiki
    // note. Downloaded HTML stays script-free and fully standalone. Relative
    // destinations still work there if the user keeps files alongside it.
    if(typeof onLocalLink==='function'){
      doc.body.addEventListener('click',event=>{
        const anchor=event.target.closest?.('a[href]');
        if(!anchor || !doc.body.contains(anchor))return;
        const href=anchor.getAttribute('href')||'';
        if(!safeDocumentHref(href)||href.startsWith('#')||
          /^(?:https?:\/\/|mailto:)/i.test(href))return;
        event.preventDefault();
        Promise.resolve().then(()=>onLocalLink(href)).catch(error=>{
          // Browser preview remains available even if a linked note is missing.
          const message=doc.createElement('span');
          message.setAttribute('role','status');
          message.textContent='Cannot open linked wiki note: '+error.message;
          toolbar.append(message);
        });
      });
    }
    popup.focus();
  }
  // A ready PDF preview is opened in its own tab without immediately running
  // window.print(). Chromium's modal print dialog can suspend other tabs in
  // the same browser process: the user invokes it only when they choose.
  async function showPdfPreview(html,popup) {
    if (!popup || popup.closed) throw new Error('The PDF preview tab was closed.');
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    const doc=popup.document;
    const controls=doc.createElement('nav');
    controls.className='wiki-pdf-preview-toolbar';
    controls.setAttribute('aria-label','PDF export actions');
    const message=doc.createElement('span');
    message.textContent='A4 print preview · ready to save as PDF';
    const print=doc.createElement('button');
    print.type='button';print.textContent='Print / Save PDF';
    const close=doc.createElement('button');
    close.type='button';close.textContent='Close preview';
    close.addEventListener('click',()=>popup.close());
    controls.append(message,print,close);
    print.disabled=true;
    message.textContent='Preparing PDF preview images…';
    const styles=doc.createElement('style');
    styles.textContent='.wiki-pdf-preview-toolbar{position:sticky;top:0;z-index:10000;'+
      'display:flex;gap:10px;align-items:center;justify-content:flex-end;'+
      'padding:10px 15px;background:#f5f7f9;border-bottom:1px solid #d9dde2;'+
      'font:13px system-ui,Arial,sans-serif;color:#2b3035}'+
      '.wiki-pdf-preview-toolbar span{margin-right:auto}'+
      '.wiki-pdf-preview-toolbar button{padding:7px 12px;border:1px solid var(--export-accent,#bd3c39);'+
      'border-radius:6px;background:#fff;color:#26382c;font:inherit;cursor:pointer}'+
      '@media print{.wiki-pdf-preview-toolbar{display:none!important}}';
    doc.head.append(styles);
    doc.body.prepend(controls);
    // Wait for all inline images and fonts before enabling print. This retains
    // the old export's readiness guarantee without blocking the opener tab.
    const images=Array.from(doc.images);
    await Promise.all(images.map(img=>img.complete?Promise.resolve():
      new Promise(resolve=>{
        img.addEventListener('load',resolve,{once:true});
        img.addEventListener('error',resolve,{once:true});
      })));
    try{await doc.fonts.ready;}catch(_){}
    await new Promise(resolve=>popup.requestAnimationFrame(()=>
      popup.requestAnimationFrame(resolve)));
    if(popup.closed)return;
    print.disabled=false;
    message.textContent='A4 print preview · ready to save as PDF';
    print.addEventListener('click',()=>{
      if(!popup.closed){popup.focus();popup.print();}
    });
    // The print dialog is deliberately NOT auto-opened; keep the original
    // StackEdit tab interactive during PDF preparation and review.
    popup.focus();
  }
  async function printHtml(html,popup) {
    if (!popup || popup.closed) throw new Error('The PDF print window was closed.');
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    // Loaded local data images/SVG and native fonts must be ready before print.
    const images=Array.from(popup.document.images);
    await Promise.all(images.map(img=>img.complete?Promise.resolve():
      new Promise(resolve=>{
        img.addEventListener('load',resolve,{once:true});
        img.addEventListener('error',resolve,{once:true});
      })));
    try {await popup.document.fonts.ready;} catch(_){}
    // Chrome captures print layout at the start of print(); allow two layout
    // frames for intrinsic SVG dimensions and static Canvas graph sizing.
    await new Promise(resolve=>popup.requestAnimationFrame(()=>
      popup.requestAnimationFrame(resolve)));
    if (!popup.closed){popup.focus();popup.print();}
  }
  global.LocalWikiPreviewExport={build,downloadHtml,openPrintWindow,showHtmlPreview,showPdfPreview,printHtml,waitForReady,fileName,escapeHtml};
})(window);
