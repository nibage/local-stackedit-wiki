/* Offline editor adapter. CodeMirror 5 (MIT) is used as a temporary Markdown editing surface.
 * It can be replaced by StackEdit/cledit without changing the file-system bridge. */
(function (global) {
  'use strict';
  function make(textarea) {
    if (!global.CodeMirror) throw new Error('Offline CodeMirror editor is missing.');
    const cm = global.CodeMirror.fromTextArea(textarea, {
      mode: 'gfm', lineNumbers: true, lineWrapping: true, indentUnit: 2,
      tabSize: 2, indentWithTabs: false, readOnly: true,
      autofocus: false, viewportMargin: 12,
      extraKeys: {
        'Ctrl-B': () => format('bold'), 'Cmd-B': () => format('bold'),
        'Ctrl-I': () => format('italic'), 'Cmd-I': () => format('italic'),
        'Ctrl-F': editor => editor.execCommand('find'),
        'Cmd-F': editor => editor.execCommand('find'),
        'Tab': editor => editor.replaceSelection('  ', 'end'),
        'Shift-Tab': editor => editor.execCommand('indentLess')
      }
    });
    let suppressed = false;
    const listeners = new Set();
    let tableStyling=false,tableTimer=null,tableLines=new Set();
    const tableClass='wiki-source-table';
    function updateTableLines(){
      clearTimeout(tableTimer);tableTimer=null;
      const next=new Set();
      if(tableStyling&&global.marked?.lexer){
        try{
          const source=cm.getValue('\n');
          const body=global.LocalWikiRender?.extractFrontmatter(source).body??source;
          const normalized=body.replace(/^( *)(\t+)/gm,(_,spaces,tabs)=>spaces+'    '.repeat(tabs.length));
          const tokens=global.marked.lexer(normalized,{gfm:true,breaks:true});
          let offset=0,line=source.split('\n').length-body.split('\n').length;
          for(const token of tokens){
            const raw=token.raw||'';
            const found=normalized.indexOf(raw,offset);
            const start=found>=0?found:offset;
            line+=(normalized.slice(offset,start).match(/\n/g)||[]).length;
            if(token.type==='table'){
              const end=line+(raw.trimEnd().match(/\n/g)||[]).length;
              for(let n=line;n<=end&&n<=cm.lastLine();n++)
                if(n>=cm.firstLine())next.add(cm.getLineHandle(n));
            }
            offset=start+raw.length;line+=(raw.match(/\n/g)||[]).length;
          }
        }catch(_){/* Editing remains available if tokenization fails. */}
      }
      cm.operation(()=>{
        for(const handle of tableLines)
          if(!next.has(handle)&&cm.getLineNumber(handle)!=null)cm.removeLineClass(handle,'text',tableClass);
        for(const handle of next)
          if(!tableLines.has(handle))cm.addLineClass(handle,'text',tableClass);
        tableLines=next;
      });
    }
    function queueTableLines(){
      if(!tableStyling)return;
      clearTimeout(tableTimer);tableTimer=setTimeout(updateTableLines,100);
    }
    cm.on('change', () => {
      queueTableLines();
      if (!suppressed) for (const listener of listeners) listener();
    });
    function wrap(prefix, suffix = prefix, placeholder = 'text') {
      const content = cm.getSelection() || placeholder;
      const from = cm.getCursor('from');
      cm.replaceSelection(prefix + content + suffix, 'around');
      cm.setSelection({ line: from.line, ch: from.ch + prefix.length },
        { line: from.line, ch: from.ch + prefix.length + content.length });
      cm.focus();
    }
    function prefixLine(prefix) {
      cm.operation(() => {
        const from = cm.getCursor('from'), to = cm.getCursor('to');
        for (let line = to.line; line >= from.line; line--) {
          if (line === to.line && to.ch === 0 && line > from.line) continue;
          cm.replaceRange(prefix, { line, ch: 0 });
        }
      });
      cm.focus();
    }
    function orderedLines() {
      cm.operation(() => {
        const from=cm.getCursor('from'),to=cm.getCursor('to');
        const last=to.ch===0 && to.line>from.line ? to.line-1 : to.line;
        for(let line=last;line>=from.line;line--)
          cm.replaceRange((line-from.line+1)+'. ',{line,ch:0});
      });
      cm.focus();
    }
    function insertBlock(text) {
      const from=cm.getCursor('from'),to=cm.getCursor('to');
      const before=cm.getLine(from.line).slice(0,from.ch);
      const after=cm.getLine(to.line).slice(to.ch);
      const lead=before.trim()?'\n\n':'';
      const tail=after.trim()?'\n\n':'\n';
      cm.replaceSelection(lead+text+tail,'end');
      cm.focus();
    }
    function format(type) {
      if (cm.getOption('readOnly')) return;
      if (type === 'bold') wrap('**', '**', 'bold text');
      else if (type === 'italic') wrap('*', '*', 'italic text');
      else if (type === 'strike') wrap('~~', '~~', 'strikethrough');
      else if (type === 'code') wrap('`', '`', 'code');
      else if (type === 'link') wrap('[', '](path/to/note.md)', 'link text');
      else if (type === 'heading') prefixLine('## ');
      else if (type === 'list') prefixLine('- ');
      else if (type === 'ordered') orderedLines();
      else if (type === 'checklist') prefixLine('- [ ] ');
      else if (type === 'quote') prefixLine('> ');
      else if (type === 'code-block') insertBlock('```text\n'+(cm.getSelection()||'code')+'\n```');
      else if (type === 'table') insertBlock('| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |');
      else if (type === 'math') wrap('$', '$', 'E=mc^2');
      else if (type === 'mermaid') insertBlock('```mermaid\ngraph TD\n  A --> B\n```');
      else if (type === 'abc') insertBlock('```abc\nX:1\nT:New tune\nM:4/4\nK:C\nC D E F | G A B c |\n```');
      else if (type === 'undo') cm.undo();
      else if (type === 'redo') cm.redo();
    }
    return {
      getValue: () => cm.getValue('\n'),
      setValue: value => { suppressed = true; try { cm.setValue(value); cm.clearHistory(); } finally { suppressed = false; } },
      setReadOnly: value => cm.setOption('readOnly', Boolean(value)),
      // CodeMirror's GFM mode can distinguish Markdown delimiters from
      // their content. Opt in only for StackEdit; other themes keep GFM.
      setFormattingHighlight: enabled => {
        const mode=cm.getOption('mode');
        if(Boolean(mode?.highlightFormatting)!==Boolean(enabled))
          cm.setOption('mode',enabled?{name:'gfm',highlightFormatting:true}:'gfm');
        if(tableStyling!==Boolean(enabled)){
          tableStyling=Boolean(enabled);updateTableLines();
        }
      },
      onChange: fn => listeners.add(fn),
      refresh: () => cm.refresh(),
      focus: () => cm.focus(),
      format,
      cm
    };
  }
  global.LocalWikiEditor = { make };
})(window);
