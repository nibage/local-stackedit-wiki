"""Back button in shared toolbar, link tree expansion, manual/auto preview render."""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
def serve(route):
    u=urlsplit(route.request.url)
    p=(ROOT/unquote(u.path).lstrip('/')).resolve()
    if u.netloc!='wiki-auto-render.test' or not p.is_relative_to(ROOT) or not p.is_file():
        route.fulfill(status=404,body='Not found');return
    mime='text/css' if p.suffix=='.css' else 'application/javascript' if p.suffix=='.js' else 'text/html'
    route.fulfill(status=200,content_type=mime,body=p.read_bytes())

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    # The toolbar deliberately clips overflow rather than scrolling. Use a
    # sufficiently wide desktop viewport when exercising every control.
    page=browser.new_page(viewport={'width':2048,'height':960})
    page.set_default_timeout(13000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text(encoding='utf-8').replace('<head>',
        '<head><base href="https://wiki-auto-render.test/">',1)
    page.set_content(html,wait_until='load')
    page.evaluate(r"""() => {
      function file(name,text){return {kind:'file',name,text,lastModified:50,
        async getFile(){return new File([this.text],name,{type:'text/markdown',lastModified:this.lastModified})},
        async createWritable(){let next;return{
          write:async data=>{next=data},
          close:async()=>{this.text=next;this.lastModified++},abort:async()=>{}
        }}
      }}
      const inner=new Map([file('Other.md','# Other note\n\n## Deep section\n\nSecond note')].map(f=>[f.name,f]));
      const docs={kind:'directory',name:'Docs',entries:inner,
        async *values(){yield* inner.values()},
        async getFileHandle(n){return inner.get(n)}
      };
      const home=file('Home.md','# Home\n\n[Open other](Docs/Other.md)\n\nText.');
      const entries=new Map([[home.name,home],['Docs',docs]]);
      window.mockWiki={kind:'directory',name:'Wiki',entries,
        async *values(){yield* entries.values()},
        async getFileHandle(n){return entries.get(n)},
        async getDirectoryHandle(n){return entries.get(n)}
      };
      window.showDirectoryPicker=async()=>window.mockWiki;
    }""")
    assert page.locator('#toolbar-back').is_disabled()
    assert page.locator('#auto-rerender-toggle').is_checked()
    assert page.locator('#rerender-status').inner_text()=='Auto re-render 3s'
    page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#root-name').textContent==='Wiki'")
    page.locator('.tree-row[aria-label="Home.md"]').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='Home.md'")
    page.locator('#view-preview').click()
    page.locator('#preview a',has_text='Open other').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='Docs/Other.md'")
    assert page.locator('#editor-grid').get_attribute('data-layout')=='preview'
    assert page.locator('#side-files').is_visible()
    assert page.locator('.tree-row[aria-label="Docs/Other.md"]').is_visible()
    assert 'selected' in (page.locator('.tree-row[aria-label="Docs/Other.md"]').get_attribute('class') or '')
    assert page.locator('#toolbar-back').is_enabled()
    assert page.locator('.topbar .history-switch #toolbar-back').is_visible()
    assert page.locator('#toolbar-forward').is_disabled()
    page.locator('#toolbar-back').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='Home.md'")
    assert page.locator('#toolbar-back').is_disabled()
    assert page.locator('#editor-grid').get_attribute('data-layout')=='preview'

    page.locator('#view-edit').click()
    assert page.locator('#render-now').is_enabled()
    page.locator('#auto-rerender-toggle').uncheck()
    assert page.locator('#rerender-status').inner_text()=='Auto re-render: Off'
    page.evaluate(r"""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.replaceRange('\n\n## Rendered manually\n\nNew paragraph.',{line:cm.lastLine(),ch:cm.getLine(cm.lastLine()).length});
    }""")
    assert 'Rendered manually' not in page.locator('#preview').inner_text()
    page.wait_for_timeout(3300)
    assert 'Rendered manually' not in page.locator('#preview').inner_text()
    assert 'Preview paused' in page.locator('#render-status').inner_text()
    page.locator('#render-now').click()
    page.wait_for_function("document.querySelector('#preview').textContent.includes('Rendered manually')")
    assert page.locator('#filename').inner_text()=='Home.md'
    # Manual Render must preserve a reading position unrelated to the
    # caret, even while the layout above it grows after the redraw.
    page.evaluate(r"""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      const text=Array.from({length:100},(_,i)=>'## Section '+i+'\n\nParagraph '+i+' with sample content.').join('\n\n');
      cm.setValue(text);cm.setCursor(0,0);
    }""")
    page.locator('#render-now').click()
    page.locator('#view-preview').click()
    page.wait_for_function("document.querySelectorAll('#preview h2').length===100")
    position=page.evaluate("""() => {
      const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Section 62');
      p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-24;
      return h.getBoundingClientRect().top-p.getBoundingClientRect().top;
    }""")
    page.locator('#render-now').click()
    offset="()=>{const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Section 62');return h.getBoundingClientRect().top-p.getBoundingClientRect().top}"
    page.wait_for_function("target=>Math.abs(("+offset+")()-target)<2",arg=position)
    # Simulate a delayed image/diagram gaining height above the reading anchor.
    page.evaluate("document.querySelector('#preview p').style.minHeight='900px'")
    page.wait_for_function("target=>Math.abs(("+offset+")()-target)<2",arg=position)
    # A user wheel/pointer event must cancel the restoration; later layout
    # changes may not jump back to Section 62.
    page.locator('#preview').dispatch_event('wheel',{'deltaY':-100})
    page.evaluate("document.querySelector('#preview').scrollTop=0")
    page.evaluate("document.querySelector('#preview p').style.minHeight='1100px'")
    page.wait_for_timeout(200)
    assert page.locator('#preview').evaluate('(el)=>el.scrollTop')<2
    # Remove the artificial delayed-height fixture before comparing raw
    # scroll offsets in a subsequent render of unchanged source.
    page.evaluate("document.querySelector('#preview p').style.removeProperty('min-height')")
    # Repeat in Side by side with synchronization on: render-induced
    # scroll events may not drag the editor away from its own position.
    page.locator('#view-split').click()
    if page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')!='true':
        page.locator('#scroll-sync-toggle').click()
    # The toggle restores both offsets over two frames. Use genuine
    # wheel input only after this transition has completed.
    page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))")
    page.locator('.edit-pane .CodeMirror').hover()
    page.mouse.wheel(0,900)
    page.wait_for_function("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
      return cm.getScrollInfo().top>0&&p.scrollTop>0;
    }""")
    page.wait_for_timeout(200)
    editor_top=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    preview_top=page.locator('#preview').evaluate('(el)=>el.scrollTop')
    assert editor_top>0 and preview_top>0
    page.locator('#render-now').click()
    page.wait_for_timeout(150)
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-editor_top)<2
    assert abs(page.locator('#preview').evaluate('(el)=>el.scrollTop')-preview_top)<2
    page.locator('#scroll-sync-toggle').click()
    page.locator('#view-edit').click()
    # Re-enable automatic previews and exercise the actual 3s debounce.
    page.locator('#auto-rerender-toggle').check()
    page.evaluate(r"""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.replaceRange('\n\n## Rendered automatically',{line:cm.lastLine(),ch:cm.getLine(cm.lastLine()).length});
    }""")
    page.wait_for_function("document.querySelector('#preview').textContent.includes('Rendered automatically')",timeout=6000)
    assert page.locator('#rerender-status').inner_text()=='Auto re-render 3s'
    # Keep a reading position independent of a caret far away during auto-render.
    page.locator('#view-split').click()
    page.evaluate("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
      cm.setCursor(0,0);
      cm.scrollTo(null,cm.heightAtLine(100,'local'));
      const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Section 62');
      p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-24;
      cm.replaceRange('Updated ',{line:0,ch:0});
    }""")
    editor_before=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    anchor_before=page.evaluate(offset)
    page.wait_for_function("document.querySelector('#preview').textContent.includes('Updated')")
    page.wait_for_timeout(150)
    assert abs(page.evaluate(offset)-anchor_before)<3
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-editor_before)<3
    assert page.locator('#view-split').evaluate('el=>el.classList.contains("reveal-caret")')
    # Actual editor input must resume sync after automatic rendering.
    page.locator('#scroll-sync-toggle').click()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.replaceRange(' again',{line:0,ch:7})")
    page.wait_for_function("document.querySelector('#preview').textContent.includes('Updated again')")
    editor_before=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    preview_before=page.locator('#preview').evaluate('el=>el.scrollTop')
    page.locator('.edit-pane .CodeMirror').hover()
    page.mouse.wheel(0,160)
    page.wait_for_function("old=>window.LocalWikiDebug.editor.cm.getScrollInfo().top>old+10",arg=editor_before)
    page.wait_for_function("old=>Math.abs(document.querySelector('#preview').scrollTop-old)>10",arg=preview_before)
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='true'
    page.locator('#scroll-sync-toggle').click()
    # Collapsing keeps the selected tab and restores the expanded width.
    sidebar=page.locator('.sidebar')
    width=sidebar.bounding_box()['width']
    page.locator('#sidebar-collapse').click()
    assert sidebar.bounding_box()['width']<=25
    assert page.locator('.main-area').bounding_box()['width']>1400
    assert page.locator('#sidebar-collapse').is_visible()
    page.locator('#sidebar-collapse').click()
    assert abs(sidebar.bounding_box()['width']-width)<2
    # Preview clicks modify the precise original character, not another
    # identical task, and support independent undo.
    page.evaluate(r"""()=>{
      window.LocalWikiDebug.editor.cm.setValue('# Tasks\n\n- [ ] repeat\n- [ ] repeat\n  - [x] nested\n\n> - [ ] quoted\n\n```md\n- [ ] literal\n```');
    }""")
    page.locator('#render-now').click()
    inputs=page.locator('#preview .wiki-task-checkbox input')
    assert inputs.count()==4
    inputs.nth(1).check()
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getLine(2)')=='- [ ] repeat'
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getLine(3)')=='- [x] repeat'
    inputs.nth(2).uncheck()
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getLine(4)')=='  - [ ] nested'
    inputs.nth(3).check()
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getLine(6)')=='> - [x] quoted'
    page.evaluate('window.LocalWikiDebug.editor.cm.undo()')
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getLine(6)')=='> - [ ] quoted'
    page.locator('#render-now').click()
    assert not inputs.nth(3).is_checked()
    html=page.evaluate("()=>window.LocalWikiPreviewExport.build(document.querySelector('#preview'),{theme:'current'})")
    assert '☑' in html and '☐' in html
    # Locking CodeMirror (as during a guarded file operation) also
    # disables all live task controls immediately.
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.setOption('readOnly',true)")
    assert inputs.first.is_disabled()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.setOption('readOnly',false)")
    assert inputs.first.is_enabled()
    assert not errors,errors
    print('PASS: history toolbar Back, expanded selected tree route, and manual/automatic 3-second preview')
    browser.close()
