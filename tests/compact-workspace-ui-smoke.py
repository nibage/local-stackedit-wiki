"""Chromium regression: compact shared chrome, centered writing, footer stats and scroll sync."""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
def serve(route):
    uri=urlsplit(route.request.url)
    path=(ROOT/unquote(uri.path).lstrip('/')).resolve()
    if uri.netloc!='wiki-compact.test' or not path.is_relative_to(ROOT) or not path.is_file():
        route.fulfill(status=404,body='Not found');return
    mime='text/css' if path.suffix=='.css' else 'application/javascript' if path.suffix=='.js' else 'text/html'
    route.fulfill(status=200,content_type=mime,body=path.read_bytes())

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    context=browser.new_context(viewport={'width':1880,'height':1000})
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(16000)
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text(encoding='utf-8').replace(
        '<head>','<head><base href="https://wiki-compact.test/">',1)
    page.set_content(html,wait_until='load')
    page.evaluate("""() => {
      const source='# A centred heading\\n\\n'+Array.from({length:165},(_,i)=>
        '## Paragraph '+i+'\\n\\nA moderately long line of text with words '+i+
        ' and a second sentence about a wiki document that should remain readable.').join('\\n\\n');
      const note={kind:'file',name:'Guide.md',body:source,lastModified:100,
        async getFile(){return new File([this.body],'Guide.md',{type:'text/markdown',lastModified:this.lastModified})},
        async createWritable(){let next;return{
          write:async value=>{next=value},
          close:async()=>{this.body=next;this.lastModified++},
          abort:async()=>{}
        }}
      };
      const entries=new Map([[note.name,note]]);
      window.showDirectoryPicker=async()=>({kind:'directory',name:'Wiki',entries,
        async *values(){yield* entries.values()},
        async getFileHandle(name){return entries.get(name)}
      });
    }""")
    # A single top-level header includes both app identity and file controls.
    assert page.locator('header.topbar .brand').count()==1
    assert page.locator('header.topbar .editor-bar #view-preview').count()==1
    assert page.locator('main.main-area>.editor-bar').count()==0
    assert page.locator('main.main-area>.format-toolbar').count()==1
    assert page.locator('.edit-pane>.format-toolbar').count()==0
    assert page.locator('.edit-pane .pane-title').count()==0
    assert page.locator('.preview-pane .pane-title').count()==0
    assert page.locator('.format-toolbar #scroll-sync-toggle').count()==1
    assert page.locator('.format-toolbar #autojump-toggle').count()==1
    assert not page.locator('#autojump-toggle').is_checked()
    header=page.locator('.topbar').bounding_box()
    assert header['height']<=75,header
    positions=page.evaluate("""() => ({
      brand:document.querySelector('.topbar .brand').getBoundingClientRect().toJSON(),
      controls:document.querySelector('.topbar .editor-bar').getBoundingClientRect().toJSON(),
      tools:document.querySelector('.format-toolbar').getBoundingClientRect().toJSON(),
      header:document.querySelector('.topbar').getBoundingClientRect().toJSON(),
      footer:document.querySelector('.statusbar').getBoundingClientRect().toJSON()
    })""")
    assert abs(positions['brand']['y']-positions['controls']['y'])<20,positions
    assert positions['tools']['y']>=positions['header']['bottom']-1,positions
    assert positions['footer']['height']<=30,positions

    page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#root-name').textContent==='Wiki'")
    page.locator('.tree-row[aria-label="Guide.md"]').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='Guide.md'")
    page.wait_for_function("document.querySelector('#preview h2')")
    # All ordinary workspace buttons use the same theme hover palette.
    original_theme=page.locator('#theme-select').input_value()
    for theme in ['light','dark','stackedit']:
        page.locator('#theme-select').select_option(theme)
        for selector in ['#expand-all','#collapse-all','[data-side="files"]','[data-side="search"]',
                         '#refresh','#view-split','#view-preview','#view-edit','[data-format="bold"]']:
            button=page.locator(selector)
            if not button.is_enabled(): continue
            button.hover()
            assert button.evaluate("""el=>{
              const active=el.matches('.active,[aria-pressed="true"],[aria-expanded="true"]');
              const sample=document.createElement('span');
              sample.style.backgroundColor='color-mix(in srgb,var(--accent) '+(active?28:18)+'%,var(--panel-alt))';
              el.append(sample);
              const expected=getComputedStyle(sample).backgroundColor;sample.remove();
              return getComputedStyle(el).backgroundColor===expected;
            }"""),(theme,selector)
    page.locator('#theme-select').select_option(original_theme)
    page.mouse.move(0,0)
    # Note-local find is shared by both panes, with exact counts and Go to.
    page.locator('#view-edit').click()
    # Long unwrapped source lines must not push the reading column offscreen.
    page.evaluate("""()=>{
      const cm=window.LocalWikiDebug.editor.cm;
      window.originalEditorSource=cm.getValue();
      cm.setValue('short visible line\\n'+'X'.repeat(5000));
    }""")
    page.locator('#center-content-toggle').check()
    page.locator('#line-numbers-toggle').uncheck()
    page.locator('#line-wrap-toggle').uncheck()
    page.wait_for_function("""()=>{
      const cm=window.LocalWikiDebug.editor.cm;
      cm.scrollTo(0,0);
      const p=cm.charCoords({line:0,ch:0},'page'),b=cm.getWrapperElement().getBoundingClientRect();
      return p.left>=b.left && p.left<b.left+b.width*.5;
    }""")
    # The actual text column and wrapped visual rows must be identical
    # with and without the native gutter, on wide and narrower panes.
    def source_geometry():
        page.evaluate("()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))")
        return page.evaluate("""()=>{
          const cm=window.LocalWikiDebug.editor.cm;
          cm.scrollTo(0,0);
          const root=cm.getWrapperElement(),line=root.querySelector('.CodeMirror-line');
          const style=getComputedStyle(line),rect=line.getBoundingClientRect();
          return {left:cm.charCoords({line:0,ch:0},'page').left,
            width:rect.width-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
            wrapHeight:cm.charCoords({line:1,ch:4999},'local').top-cm.charCoords({line:1,ch:0},'local').top};
        }""")
    for viewport_width in [1880,1100]:
        page.set_viewport_size({'width':viewport_width,'height':1000})
        for theme,target in [('stackedit',990),('dark',920)]:
            page.locator('#theme-select').select_option(theme)
            page.locator('#line-wrap-toggle').uncheck()
            page.locator('#line-numbers-toggle').uncheck()
            no_wrap=source_geometry()
            page.locator('#line-wrap-toggle').check()
            no_numbers=source_geometry()
            page.locator('#line-numbers-toggle').check()
            numbers=source_geometry()
            assert abs(no_numbers['left']-numbers['left'])<2,(no_numbers,numbers)
            assert abs(no_numbers['width']-numbers['width'])<2,(no_numbers,numbers)
            assert abs(no_numbers['wrapHeight']-numbers['wrapHeight'])<2,(no_numbers,numbers)
            assert abs(no_wrap['left']-numbers['left'])<2,(no_wrap,numbers)
            assert numbers['wrapHeight']>0
            if viewport_width==1880:
                assert abs(numbers['width']-target)<3,(theme,numbers)
    page.set_viewport_size({'width':1880,'height':1000})
    page.locator('#theme-select').select_option('stackedit')
    page.locator('#line-wrap-toggle').check()
    page.locator('#line-numbers-toggle').check()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.setValue(window.originalEditorSource)")
    page.locator('#render-now').click()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.focus()")
    page.keyboard.press('Control+f')
    bar=page.locator('.edit-pane .note-find-bar')
    assert bar.is_visible()
    # Go to line must work before entering any search query and may
    # address a line number greater than the total number of matches.
    bar.locator('.note-find-query').fill('')
    assert bar.locator('.note-find-number').is_enabled()
    assert bar.locator('.note-find-go').is_enabled()
    assert bar.locator('.note-find-goto-label').inner_text().startswith('Go to line')
    bar.locator('.note-find-number').fill('242')
    bar.locator('.note-find-number').press('Enter')
    assert page.evaluate("window.LocalWikiDebug.editor.cm.getCursor().line")==241
    assert bar.locator('.note-find-count').inner_text()=='0 / 0'
    assert bar.locator('.note-find-number').input_value()=='242'
    page.wait_for_function("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,info=cm.getScrollInfo(),r=cm.charCoords(cm.getCursor('from'),'local');
      return Math.abs((r.top+r.bottom)/2-info.top-info.clientHeight*.25)<4;
    }""")
    bar.locator('.note-find-query').fill('Paragraph')
    assert bar.locator('.note-find-count').inner_text().endswith('/ 165')
    bar.locator('.note-find-number').fill('333')
    bar.locator('.note-find-go').click()
    assert page.evaluate("window.LocalWikiDebug.editor.cm.getCursor().line")==332
    current=int(bar.locator('.note-find-count').inner_text().split('/')[0])
    bar.locator('.note-find-next').click()
    assert bar.locator('.note-find-count').inner_text()==f'{current+1} / 165'
    bar.locator('.note-find-prev').click()
    assert bar.locator('.note-find-count').inner_text()==f'{current} / 165'
    assert bar.locator('.note-find-number').input_value()=='333'
    before=page.evaluate("window.LocalWikiDebug.editor.cm.getCursor()")
    for invalid in ['99999','0','-1','1.5','']:
        bar.locator('.note-find-number').fill(invalid)
        bar.locator('.note-find-number').press('Enter')
        bar.locator('.note-find-go').click()
        assert page.evaluate("window.LocalWikiDebug.editor.cm.getCursor()")==before
        assert bar.locator('.note-find-number').get_attribute('aria-invalid')=='false'
    # Explicit regex mode, including invalid patterns and captures.
    original=page.evaluate("window.LocalWikiDebug.editor.getValue()")
    bar.locator('.note-find-regex').check()
    bar.locator('.note-find-query').fill('.*')
    assert int(bar.locator('.note-find-count').inner_text().split('/')[1])>165
    bar.locator('.note-find-dot').check()
    assert bar.locator('.note-find-count').inner_text()=='1 / 1'
    bar.locator('.note-find-dot').uncheck()
    bar.locator('.note-find-query').fill('^$')
    assert int(bar.locator('.note-find-count').inner_text().split('/')[1])>0
    bar.locator('.note-find-query').fill('paragraph')
    assert bar.locator('.note-find-count').inner_text().endswith('/ 165')
    bar.locator('.note-find-case').check()
    assert bar.locator('.note-find-count').inner_text()=='0 / 0'
    bar.locator('.note-find-case').uncheck()
    bar.locator('.note-find-query').fill(r'Paragraph (4[0-9])\b')
    assert bar.locator('.note-find-count').inner_text().endswith('/ 10')
    bar.locator('.note-find-query').fill('[')
    assert bar.locator('.note-find-query').get_attribute('aria-invalid')=='true'
    bar.locator('.note-find-query').fill(r'Paragraph (4[0-9])\b')
    # Line 1 is before all ten matching headings.
    bar.locator('.note-find-number').fill('1')
    bar.locator('.note-find-go').click()
    assert bar.locator('.note-find-count').inner_text()=='1 / 10'
    bar.locator('.note-find-replace-toggle').click()
    # Search and replacement occupy the same compact column in both layouts.
    for view in ['edit','split','edit']:
        page.locator('#view-'+view).click()
        query_box=bar.locator('.note-find-query').bounding_box()
        replacement_box=bar.locator('.note-find-replacement').bounding_box()
        assert abs(query_box['x']-replacement_box['x'])<1
        assert abs(query_box['width']-replacement_box['width'])<1
        assert abs(query_box['height']-replacement_box['height'])<1
        assert query_box['width']<=136
        assert replacement_box['y']>query_box['y']
    bar.locator('.note-find-replacement').fill(r'Section \1')
    bar.locator('.note-find-replacement').press('Enter')
    assert '## Section 40' in page.evaluate("window.LocalWikiDebug.editor.getValue()")
    assert bar.locator('.note-find-count').inner_text().endswith('/ 9')
    page.once('dialog',lambda dialog:dialog.accept())
    bar.locator('.note-find-replace-all').click()
    assert '## Section 49' in page.evaluate("window.LocalWikiDebug.editor.getValue()")
    assert bar.locator('.note-find-count').inner_text()=='0 / 0'
    page.evaluate("()=>{const cm=window.LocalWikiDebug.editor.cm;cm.undo();cm.undo();}")
    assert page.evaluate("window.LocalWikiDebug.editor.getValue()")==original
    bar.locator('.note-find-regex').uncheck()
    bar.locator('.note-find-query').fill('Paragraph')
    page.keyboard.press('Escape')
    assert bar.count()==0
    page.locator('#render-now').click()
    page.locator('#view-preview').click()
    page.keyboard.press('Control+f')
    bar=page.locator('.preview-pane .note-find-bar')
    bar.locator('.note-find-query').fill('Paragraph')
    assert bar.locator('.note-find-count').inner_text().endswith('/ 165')
    bar.locator('.note-find-next').click()
    assert bar.locator('.note-find-count').inner_text()=='2 / 165'
    # Go from preview to source, then reopen preview search.
    bar.locator('.note-find-number').fill('222')
    bar.locator('.note-find-go').click()
    assert page.locator('.edit-pane .note-find-bar').is_visible()
    assert page.evaluate("window.LocalWikiDebug.editor.cm.getCursor().line")==221
    page.locator('#view-preview').click()
    page.keyboard.press('Control+f')
    bar=page.locator('.preview-pane .note-find-bar')
    bar.locator('.note-find-query').fill('Paragraph')
    bar.locator('.note-find-next').click()
    assert page.evaluate("CSS.highlights.get('wiki-find-current').size")==1
    page.wait_for_function("""()=>{const p=document.querySelector('#preview'),r=[...CSS.highlights.get('wiki-find-current')][0].getBoundingClientRect(),b=p.getBoundingClientRect();return Math.abs(r.top+r.height/2-b.top-p.clientHeight*.25)<4;}""")
    bar.locator('.note-find-regex').check()
    bar.locator('.note-find-query').fill(r'Paragraph (9[0-9])\b')
    assert bar.locator('.note-find-count').inner_text().endswith('/ 10')
    bar.locator('.note-find-replace-toggle').click()
    source_bar=page.locator('.edit-pane .note-find-bar')
    assert source_bar.is_visible()
    assert source_bar.locator('.note-find-regex').is_checked()
    assert source_bar.locator('.note-find-replace-row').is_visible()
    assert source_bar.locator('.note-find-query').input_value()==r'Paragraph (9[0-9])\b'
    assert page.evaluate("!CSS.highlights.has('wiki-find-all')")
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.setOption('readOnly',true)")
    assert source_bar.locator('.note-find-replace-one').is_disabled()
    assert source_bar.locator('.note-find-replace-all').is_disabled()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.setOption('readOnly',false)")
    source_bar.locator('.note-find-close').click()
    assert source_bar.count()==0
    page.locator('#view-edit').click()
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.scrollTo(0,0)")
    page.locator('#theme-select').select_option('stackedit')
    # Reader remains centered on large viewport and has an authoring-width
    # source column; line numbers must be actually visible, not only enabled.
    page.locator('#view-edit').click()
    width=page.locator('.CodeMirror-lines').evaluate('(e)=>e.getBoundingClientRect().toJSON()')
    cm=page.locator('.edit-pane .CodeMirror').evaluate('(e)=>e.getBoundingClientRect().toJSON()')
    # The CodeMirror line container now fills its scroller, fixing floating
    # line numbers. The Markdown text alone is inset to the centered article.
    # CodeMirror also keeps hidden measurement nodes. Wait for a real
    # rendered pre inside the visible line list and the async layout update.
    live_line=page.locator('.edit-pane .CodeMirror-code pre.CodeMirror-line:visible').first
    live_line.wait_for(state='visible')
    page.wait_for_function("""()=>{
      const cm=window.LocalWikiDebug.editor.cm;
      const line=cm.getWrapperElement().querySelector('.CodeMirror-code pre.CodeMirror-line');
      return line && line.getBoundingClientRect().width>0 &&
        Number.isFinite(parseFloat(getComputedStyle(line).paddingLeft)) &&
        parseFloat(getComputedStyle(line).paddingLeft)>200;
    }""")
    source=live_line.evaluate("""el=>({
      padding:parseFloat(getComputedStyle(el).paddingLeft),
      x:el.getBoundingClientRect().x
    })""")
    assert width['width']>1400,(width,cm)
    assert source['padding']>200,source
    assert abs(source['x']+source['padding']+495-
               (cm['x']+cm['width']/2))<85,(source,cm)
    gutter=page.locator('.CodeMirror-linenumber').first
    gutter.wait_for(state='attached')
    assert gutter.evaluate('(el)=>getComputedStyle(el).visibility')=='visible'
    assert gutter.evaluate('(el)=>getComputedStyle(el).color')=='rgb(105, 105, 105)'
    assert gutter.bounding_box()['width']>=12,gutter.bounding_box()
    assert gutter.inner_text().strip().isdigit(),'Line numbers are not rendered as text'
    number_box=gutter.bounding_box()
    assert number_box['x']>=0 and number_box['x']+number_box['width']<1880,number_box
    page.locator('#view-preview').click()
    article=page.locator('#preview').evaluate("""el=>({
      width:el.clientWidth,
      padLeft:parseFloat(getComputedStyle(el).paddingLeft),
      padRight:parseFloat(getComputedStyle(el).paddingRight),
      font:getComputedStyle(el).fontSize
    })""")
    assert article['font']=='18px',article
    assert abs(article['padLeft']-article['padRight'])<=2,article
    assert 980<=article['width']-article['padLeft']-article['padRight']<=995,article
    page.locator('#theme-select').select_option('dark')
    dark=page.locator('#preview').evaluate("""el=>({
      width:el.clientWidth,padLeft:parseFloat(getComputedStyle(el).paddingLeft),
      padRight:parseFloat(getComputedStyle(el).paddingRight)
    })""")
    assert abs(dark['padLeft']-dark['padRight'])<=2,dark
    assert 875<=dark['width']-dark['padLeft']-dark['padRight']<=925,dark
    page.locator('#theme-select').select_option('light')
    light=page.locator('#preview').evaluate("""el=>({
      padLeft:parseFloat(getComputedStyle(el).paddingLeft),
      padRight:parseFloat(getComputedStyle(el).paddingRight)
    })""")
    assert abs(light['padLeft']-light['padRight'])<=2,light

    page.locator('#view-split').click()
    assert page.locator('#scroll-sync-toggle').is_enabled()
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='false'
    assert 'Markdown ' in page.locator('#stats').inner_text()
    assert ' bytes' in page.locator('#stats').inner_text()
    assert ' words' in page.locator('#stats').inner_text()
    assert ' lines' in page.locator('#stats').inner_text()
    assert 'Ln ' in page.locator('#stats').inner_text()
    assert 'Col ' in page.locator('#stats').inner_text()
    assert 'HTML ' in page.locator('#html-stats').inner_text()
    assert ' paragraphs' in page.locator('#html-stats').inner_text()
    assert 'Ctrl+F search' in page.locator('#editor-shortcuts').inner_text()
    assert 'Autosave 5s' in page.locator('#editor-shortcuts').inner_text()
    assert page.locator('#save-status').count()==1
    assert page.locator('#render-status').count()==1
    # Selection/caret activity drives Ln, Col without editing the source.
    page.evaluate("""() => window.LocalWikiDebug.editor.cm.setCursor({line:4,ch:3})""")
    page.wait_for_function("document.querySelector('#stats').textContent.includes('Ln 5, Col 3')")
    page.wait_for_function("document.querySelector('#preview').scrollHeight > document.querySelector('#preview').clientHeight")
    assert page.evaluate("""() => {
      const a=window.LocalWikiDebug.editor.cm.getScrollInfo();
      const b=document.querySelector('#preview');
      return a.height>a.clientHeight && b.scrollHeight>b.clientHeight
    }""")
    page.locator('#scroll-sync-toggle').click()
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='true'
    # Deliberately distort the two scroll ranges: the source is unchanged
    # but a large rendered attachment/paragraph above the target grows.
    page.evaluate("document.querySelector('#preview p').style.minHeight='1800px'")
    # Toggling synchronization deliberately preserves both scroll positions
    # across two animation frames. Do not inject a synthetic scroll during
    # that transition or while the browser is applying the tall paragraph.
    def settle_scroll_layout():
        page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))")
    settle_scroll_layout()
    def heading_alignment(section,origin):
        page.evaluate("""({section,origin})=>{
          const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
          const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph '+section);
          const line=Number(h.dataset.sourceLine);
          if(origin==='editor')cm.scrollTo(null,cm.heightAtLine(line,'local')-16);
          else p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientTop-16;
        }""",{'section':section,'origin':origin})
        # Assert the same source/preview anchor alignment as before.
        # Include actual coordinates on failure to distinguish a mapping
        # regression from a stale scroll or a virtualized line measurement.
        try:
            page.wait_for_function("""section=>{
              const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
              const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph '+section);
              return Math.abs(cm.heightAtLine(Number(h.dataset.sourceLine),'local')-cm.getScrollInfo().top-16)<5 &&
                Math.abs(h.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientTop-16)<5;
            }""",arg=section)
        except Exception as error:
            geometry=page.evaluate("""section=>{
              const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
              const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph '+section);
              return {line:Number(h.dataset.sourceLine),sourceTop:cm.heightAtLine(Number(h.dataset.sourceLine),'local'),
                editor:cm.getScrollInfo(),previewTop:p.scrollTop,
                headingInset:h.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientTop,
                previewHeight:p.scrollHeight,pressed:document.querySelector('#scroll-sync-toggle').getAttribute('aria-pressed')};
            }""",section)
            raise AssertionError((section,origin,geometry)) from error
        settle_scroll_layout()
    heading_alignment(75,'editor')
    heading_alignment(29,'preview')
    # A tall first paragraph used to make the hard top=0 override snap
    # the opposite pane. Compare two near-top editor positions.
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.scrollTo(null,2)")
    page.wait_for_timeout(120)
    top_before=page.locator('#preview').evaluate('el=>el.scrollTop')
    page.evaluate("()=>window.LocalWikiDebug.editor.cm.scrollTo(null,0)")
    page.wait_for_timeout(120)
    assert page.locator('#preview').evaluate('el=>el.scrollTop')<2
    assert top_before<150,top_before
    # Reproduce a document with multiple very tall embeds near the end.
    # The editor reaches its bottom while the preview still has several
    # screens to read. Reaching that boundary must not snap to the end.
    page.evaluate("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
      const headings=[...p.querySelectorAll('h2')];
      for(const h of headings.slice(-8))h.nextElementSibling.style.minHeight='900px';
      const info=cm.getScrollInfo();
      cm.scrollTo(null,info.height-info.clientHeight-2);
    }""")
    page.wait_for_timeout(120)
    before=page.locator('#preview').evaluate('el=>el.scrollTop')
    page.evaluate("()=>{const cm=window.LocalWikiDebug.editor.cm,i=cm.getScrollInfo();cm.scrollTo(null,i.height-i.clientHeight)}")
    page.wait_for_timeout(120)
    after=page.locator('#preview').evaluate('el=>el.scrollTop')
    assert abs(after-before)<150,(before,after)
    assert page.locator('#preview').evaluate('el=>el.scrollHeight-el.clientHeight-el.scrollTop')>900
    end_editor=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    # Actual wheel input in the editor continues reading the preview
    # smoothly, without moving the caret or snapping back on event echo.
    caret=page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')
    page.locator('.edit-pane .CodeMirror').hover()
    for _ in range(3):
        previous=page.locator('#preview').evaluate('el=>el.scrollTop')
        page.mouse.wheel(0,120)
        page.wait_for_timeout(100)
        current=page.locator('#preview').evaluate('el=>el.scrollTop')
        assert 115<=current-previous<=125,(previous,current)
        assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-end_editor)<2
    previous=page.locator('#preview').evaluate('el=>el.scrollTop')
    page.mouse.wheel(0,-120)
    page.wait_for_timeout(120)
    assert abs(page.locator('#preview').evaluate('el=>el.scrollTop')-previous+120)<5
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-end_editor)<2
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')==caret
    # Re-clicking the already active split mode with synchronization off
    # jumps only the preview to the caret's source line.
    page.locator('#scroll-sync-toggle').click()
    page.evaluate("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
      const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 75');
      cm.setCursor(Number(h.dataset.sourceLine),3);
      cm.focus();
      p.scrollTop=0;
    }""")
    caret=page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')
    editor_top=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    page.locator('#view-split').click()
    page.wait_for_function("""()=>{
      const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 75');
      const r=h.getBoundingClientRect();return Math.abs(r.top+r.height/2-p.getBoundingClientRect().top-p.clientHeight*.25)<5;
    }""")
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')==caret
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-editor_top)<2
    assert page.evaluate('window.LocalWikiDebug.editor.cm.hasFocus()')
    assert page.evaluate("document.activeElement===window.LocalWikiDebug.editor.cm.getInputField()")
    assert page.locator('.edit-pane .CodeMirror').evaluate("el=>el.classList.contains('CodeMirror-focused')")
    # Keyboard activation should return focus to the same caret too.
    page.locator('#view-split').focus()
    page.keyboard.press('Enter')
    assert page.evaluate('window.LocalWikiDebug.editor.cm.hasFocus()')
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')==caret
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-editor_top)<2
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='false'
    # A click in the rendered document reverses the one-shot reveal.
    h=page.locator('#preview h2',has_text='Paragraph 75')
    # Autojump defaults off; clicking still records the source position.
    page.evaluate("""()=>{
      const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 75');
      p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientHeight*.65;
    }""")
    before_click=page.locator('#preview').evaluate('el=>el.scrollTop')
    before_editor=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    before_caret=page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')
    h.click(position={'x':40,'y':10})
    page.wait_for_timeout(350)
    assert abs(page.locator('#preview').evaluate('el=>el.scrollTop')-before_click)<2
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-before_editor)<2
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')==before_caret
    clicked_line=int(h.get_attribute('data-source-line'))
    preview_top=page.locator('#preview').evaluate('el=>el.scrollTop')
    page.locator('#view-split').click()
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor().line')==clicked_line
    assert page.evaluate('window.LocalWikiDebug.editor.cm.hasFocus()')
    assert abs(page.locator('#preview').evaluate('el=>el.scrollTop')-preview_top)<2
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='false'
    # Opt in to automatic positioning: the clicked heading should move
    # to the upper quarter and set the source caret to the line end,
    # without dragging the unsynchronized source or stealing focus.
    jump=page.locator('#autojump-toggle')
    jump.check()
    page.evaluate("""()=>{
      const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 75');
      p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-p.clientHeight*.65;
    }""")
    before_editor=page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')
    h.click(position={'x':40,'y':10})
    page.wait_for_function("""()=>{
      const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 75'),r=h.getBoundingClientRect();
      return Math.abs(r.top+r.height/2-p.getBoundingClientRect().top-p.clientHeight*.25)<15;
    }""")
    assert abs(page.evaluate('window.LocalWikiDebug.editor.cm.getScrollInfo().top')-before_editor)<2
    at_line_end="""line=>{
      const cm=window.LocalWikiDebug.editor.cm,pos=cm.getCursor();
      return pos.line===line&&pos.ch===cm.getLine(line).length;
    }"""
    page.wait_for_function(at_line_end,arg=clicked_line)
    assert not page.evaluate('window.LocalWikiDebug.editor.cm.hasFocus()')
    # Scroll sync on: clicking a different visible heading moves the
    # caret to its line end as well as running the synchronized jump.
    page.locator('#scroll-sync-toggle').click()
    page.wait_for_timeout(100)
    h2=page.locator('#preview h2',has_text='Paragraph 36')
    h2.scroll_into_view_if_needed()
    page.wait_for_timeout(100)
    h2.click(position={'x':40,'y':10})
    page.wait_for_function(at_line_end,arg=int(h2.get_attribute('data-source-line')))
    assert not page.evaluate('window.LocalWikiDebug.editor.cm.hasFocus()')
    page.locator('#scroll-sync-toggle').click()
    jump.uncheck()
    # Changing typography must preserve the visible source line and the
    # preview's independent reading block with sync disabled.
    page.evaluate("""()=>{
      const cm=window.LocalWikiDebug.editor.cm,p=document.querySelector('#preview');
      const h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 36');
      cm.scrollTo(null,cm.heightAtLine(260,'local')+3);
      p.scrollTop+=h.getBoundingClientRect().top-p.getBoundingClientRect().top-20;
    }""")
    page.wait_for_timeout(100)
    line_expr="()=>{const cm=window.LocalWikiDebug.editor.cm;return cm.lineAtHeight(cm.getScrollInfo().top,'local')}"
    offset_expr="()=>{const p=document.querySelector('#preview'),h=[...p.querySelectorAll('h2')].find(el=>el.textContent==='Paragraph 36');return h.getBoundingClientRect().top-p.getBoundingClientRect().top}"
    line_before=page.evaluate(line_expr)
    offset_before=page.evaluate(offset_expr)
    for theme in ['dark','stackedit','light','stackedit']:
        page.locator('#theme-select').select_option(theme)
        page.wait_for_timeout(150)
        assert abs(page.evaluate(line_expr)-line_before)<=1
        assert abs(page.evaluate(offset_expr)-offset_before)<5
    # Preserve the typed newline across all themes without changing
    # paragraphs, fenced code or consecutive standalone attachments.
    for theme in ['light','dark','stackedit']:
        page.locator('#theme-select').select_option(theme)
        result=page.evaluate(r"""()=>{
          const host=document.createElement('div');
          window.LocalWikiRender.render('---\nstatus: done\n---\n# First\n\nslovo\npo\nslovu\nenter\n\n![[a.canvas]]\n![[b.drawio]]\n![image](c.svg)\n\n> [!NOTE] Note\n> Text\n\n# Last',host);
          return {breaks:host.querySelector('p').querySelectorAll('br').length,
            text:host.querySelector('p').textContent,
            headings:[...host.querySelectorAll('h1')].map(e=>Number(e.dataset.sourceLine)),
            embeds:[...host.querySelectorAll('p')].filter(e=>e.querySelector('[data-local-attachment],img')).map(e=>Number(e.dataset.sourceLine)),
            callout:Number(host.querySelector('.obsidian-callout').dataset.sourceLine)};
        }""")
        assert result['breaks']==3,result
        assert result['headings']==[3,17],result
        assert result['embeds']==[10,11,12],result
        assert result['callout']==14,result
        tasks=page.evaluate(r"""()=>{
          const host=document.createElement('div');
          window.LocalWikiRender.render('- [ ] item\n- [x] done\n\n<input type="text" onfocus="alert(1)">',host);
          return {states:[...host.querySelectorAll('.wiki-task-checkbox')].map(e=>[e.textContent,e.getAttribute('aria-checked')]),
            inputs:host.querySelectorAll('input').length};
        }""")
        assert tasks['states']==[['☐','false'],['☑','true']],tasks
        assert tasks['inputs']==0,tasks
    assert page.locator('#scroll-sync-toggle').get_attribute('aria-pressed')=='false'
    page.locator('#view-edit').click()
    assert page.locator('#scroll-sync-toggle').is_disabled()
    assert page.locator('.format-toolbar').is_visible()
    # On a narrow viewport the entire row scrolls, not its subgroups.
    page.set_viewport_size({'width':800,'height':900})
    for selector,track_id in [('header.topbar','#topbar-scroll-track'),('.main-area>.format-toolbar','#format-scroll-track')]:
        bar=page.locator(selector)
        track=page.locator(track_id)
        slider=track.locator('input')
        assert bar.evaluate("el=>getComputedStyle(el).overflowX")=='auto'
        assert bar.evaluate("el=>el.scrollWidth>el.clientWidth")
        track.wait_for(state='visible')
        assert track.bounding_box()['height']>=8
        slider.focus()
        slider.press('End')
        page.wait_for_function("s=>{const el=document.querySelector(s);return el.scrollLeft>0&&Math.abs(el.scrollLeft-(el.scrollWidth-el.clientWidth))<2}",arg=selector)
        slider.press('Home')
        page.wait_for_function("s=>document.querySelector(s).scrollLeft===0",arg=selector)
        assert bar.evaluate("el=>{el.scrollLeft=el.scrollWidth;return el.scrollLeft>0}")
        page.wait_for_function("s=>Number(document.querySelector(s+' input').value)>0",arg=track_id)
        bar.evaluate("el=>{el.scrollLeft=0;}")
    page.locator('#auto-rerender-toggle').scroll_into_view_if_needed()
    assert page.locator('.format-toolbar').evaluate("el=>el.scrollLeft>0")
    assert page.locator('.format-tools').evaluate("el=>el.scrollLeft")==0
    assert page.locator('.workspace-display-controls').evaluate("el=>el.scrollLeft")==0
    # The export menu is visible below the scrollable header, not clipped.
    page.locator('#preview-export-toggle').click()
    menu=page.locator('#preview-export-options')
    assert menu.is_visible()
    assert menu.evaluate("el=>{const r=el.getBoundingClientRect(),h=document.querySelector('header.topbar').getBoundingClientRect();return r.top>=h.top&&r.bottom>h.bottom&&r.left>=0&&r.right<=innerWidth&&document.elementFromPoint(r.left+r.width/2,r.bottom-12)?.closest('#preview-export-options')===el;}")
    menu.locator('#preview-export-html').press('Escape')
    page.locator('#recent-folder-toggle').click()
    recent=page.locator('#recent-folder-options')
    assert recent.is_visible()
    assert recent.evaluate("el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&document.elementFromPoint(r.left+r.width/2,r.top+12)?.closest('#recent-folder-options')===el;}")
    page.locator('#recent-folder-toggle').click()
    # Explicit Side by side reveal expands only the disclosure containing
    # the editor caret; it does not change Markdown or open other callouts.
    page.set_viewport_size({'width':1880,'height':1000})
    page.locator('#view-split').click()
    folded_source='---\nstatus: done\n---\n\n# Start\n\n'+('\n\n'.join('Before '+str(i) for i in range(35)))+'\n\n> [!NOTE]- First folded note\n> First hidden body\n\n> [!TIP]- Target folded note\n> Target hidden body\n\n'+('\n\n'.join('After '+str(i) for i in range(35)))
    page.evaluate("source=>window.LocalWikiDebug.editor.cm.setValue(source)",folded_source)
    page.locator('#render-now').click()
    target=page.locator('#preview details.obsidian-callout',has_text='Target folded note')
    first=page.locator('#preview details.obsidian-callout',has_text='First folded note')
    assert not target.evaluate('el=>el.open')
    line=folded_source.splitlines().index('> Target hidden body')
    page.evaluate("line=>{const cm=window.LocalWikiDebug.editor.cm;cm.focus();cm.setCursor(line,3)}",line)
    page.keyboard.press('End')
    caret=page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')
    page.locator('#view-split').click()
    assert target.evaluate('el=>el.open')
    assert not first.evaluate('el=>el.open')
    assert target.locator('p').is_visible()
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getCursor()')==caret
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getValue()')==folded_source
    page.evaluate("()=>{const cm=window.LocalWikiDebug.editor.cm;cm.focus();cm.setCursor(1,2)}")
    page.keyboard.press('End')
    page.locator('#view-split').click()
    assert page.locator('#preview details.obsidian-properties').evaluate('el=>el.open')
    assert not errors,errors
    print('PASS: shared compact chrome, centered themes, StackEdit line numbers, source/HTML stats, two-way scroll sync')
    context.close()
    browser.close()
