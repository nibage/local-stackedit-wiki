"""Offline Chromium smoke: temporary Bases filters, sort and column resizing."""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent

def serve(route):
    parsed=urlsplit(route.request.url)
    path=(ROOT/unquote(parsed.path).lstrip('/')).resolve()
    if parsed.netloc!='wiki-base-filter.test' or not path.is_relative_to(ROOT) or not path.is_file():
        route.fulfill(status=404,body='Not found')
        return
    mime='text/css' if path.suffix=='.css' else 'application/javascript' if path.suffix=='.js' else 'text/html'
    route.fulfill(status=200,content_type=mime,body=path.read_bytes())

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1400,'height':900})
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(15000)
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text(encoding='utf-8').replace(
        '<head>','<head><base href="https://wiki-base-filter.test/">',1)
    page.set_content(html,wait_until='load')
    page.evaluate("""() => {
      function file(name,body){return {name,kind:'file',body,lastModified:100,
        async getFile(){return new File([this.body],name,{lastModified:this.lastModified})},
        async createWritable(){throw Error('The viewer must not write')}
      }}
      const base='views:\\n  - type: table\\n    name: All\\n    order:\\n      - file.name\\n      - status\\n      - score\\n  - type: table\\n    name: Again\\n    order:\\n      - file.name\\n      - status\\n';
      const entries=new Map([
        file('example.base',base),
        file('second.base',base),
        file('One.md','---\\nstatus: done\\nscore: 8\\n---\\n# One'),
        file('Two.md','---\\nstatus: planned\\nscore: 3\\n---\\n# Two'),
        file('Three.md','---\\nstatus: done\\nscore: 6\\n---\\n# Three')
      ].map(f=>[f.name,f]));
      window.mockWiki={name:'Wiki',kind:'directory',entries,
        async *values(){yield* entries.values()},
        async getFileHandle(name){return entries.get(name)}
      };
      window.showDirectoryPicker=async()=>window.mockWiki;
    }""")
    page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#root-name').textContent==='Wiki'")
    original=page.evaluate("window.mockWiki.entries.get('example.base').body")
    page.locator('.tree-row[aria-label="example.base"]').click()
    page.wait_for_function("document.querySelector('#attachment-dialog .bases-table tbody tr')!==null")
    assert page.locator('#attachment-dialog .bases-table tbody tr').count()==3
    # View tabs and temporary filter tools share a horizontal header, with
    # the font controls on the right, with no unnecessary divider.
    tabs=page.locator('#attachment-dialog .bases-controls-row .bases-tabs').bounding_box()
    tools=page.locator('#attachment-dialog .bases-controls-row .bases-toolbar').bounding_box()
    assert abs(tabs['y']-tools['y'])<10,(tabs,tools)
    assert tools['x']>=tabs['x']+tabs['width']-1,(tabs,tools)
    assert page.locator('#attachment-dialog .bases-controls-row .bases-toolbar').evaluate(
      '(el)=>getComputedStyle(el).borderLeftWidth')=='0px'
    filter_panel=page.locator('#attachment-dialog .bases-filter-panel')
    filter_toggle=page.locator('#attachment-dialog .bases-filter-toggle')
    assert filter_panel.is_visible()
    assert filter_toggle.count()==0
    assert page.locator('#attachment-dialog .bases-intro').count()==0
    status=page.locator('#attachment-dialog .dialog-actions .bases-status')
    assert status.inner_text()=='Showing 3 of 3 matching Markdown notes (scanned 3).'
    assert filter_panel.locator('.bases-filter-note').count()==0
    assert filter_panel.locator('.bases-add-filter').get_attribute('title')=='Filters here affect only this table session. They are not saved into the .base file or Markdown notes.'
    assert filter_panel.locator('.bases-filter-footer > .bases-reset').count()==1
    assert page.locator('#attachment-dialog .bases-toolbar .bases-reset').count()==0
    assert status.bounding_box()['y']>page.locator('#attachment-dialog .bases-table-scroll').bounding_box()['y']
    assert status.bounding_box()['x']<page.locator('#attachment-edit-base').bounding_box()['x']
    negate=page.locator('#attachment-dialog .bases-filter-negate')
    checkbox=negate.locator('input[type="checkbox"]')
    label=negate.locator('span')
    assert abs(checkbox.bounding_box()['y']-label.bounding_box()['y'])<8
    assert checkbox.bounding_box()['x'] < label.bounding_box()['x']
    assert checkbox.bounding_box()['width']<=20
    page.locator('#attachment-dialog .bases-add-filter').click()
    page.locator('#attachment-dialog .bases-filter-key').select_option('status')
    page.locator('#attachment-dialog .bases-filter-value').fill('done')
    assert page.locator('#attachment-dialog .bases-table tbody tr').count()==2
    assert filter_panel.is_visible()
    assert status.inner_text()=='Showing 2 of 2 matching Markdown notes (scanned 3).'
    page.locator('#attachment-dialog .bases-filter-combination').select_option('or')
    page.locator('#attachment-dialog .bases-add-filter').click()
    page.locator('#attachment-dialog .bases-filter-key').nth(1).select_option('score')
    page.locator('#attachment-dialog .bases-filter-operator').nth(1).select_option('less')
    page.locator('#attachment-dialog .bases-filter-value').nth(1).fill('5')
    assert page.locator('#attachment-dialog .bases-table tbody tr').count()==3

    # New conditions go below existing ones; only the list and table scroll.
    dialog=page.locator('#attachment-dialog')
    frame=dialog.bounding_box()
    for _ in range(6):
        page.locator('#attachment-dialog .bases-add-filter').click()
    rules=page.locator('#attachment-dialog .bases-filter-list')
    assert rules.locator('.bases-filter-rule').count()==8
    assert rules.locator('.bases-filter-key').first.input_value()=='status'
    assert rules.locator('.bases-filter-key').nth(1).input_value()=='score'
    assert rules.evaluate('(el)=>el.scrollHeight>el.clientHeight && el.scrollTop>0')
    assert rules.locator('.bases-filter-rule').last.bounding_box()['y']>rules.locator('.bases-filter-rule').first.bounding_box()['y']
    assert dialog.bounding_box()==frame
    assert page.locator('#attachment-dialog-viewer').evaluate('(el)=>el.scrollHeight<=el.clientHeight+1')
    assert page.locator('#attachment-dialog .bases-filter-footer').bounding_box()['y']<rules.bounding_box()['y']
    # Header sort cycles asc/desc; widths are adjustable via keyboard.
    heading=page.locator('#attachment-dialog .bases-sortable-heading').first
    heading.click()
    assert heading.get_attribute('aria-sort')=='ascending'
    grip=page.locator('#attachment-dialog .bases-column-grip').first
    before=page.locator('#attachment-dialog .bases-table col').first.get_attribute('style')
    grip.focus()
    grip.press('ArrowRight')
    after=page.locator('#attachment-dialog .bases-table col').first.get_attribute('style')
    assert before!=after,(before,after)
    page.locator('#attachment-dialog .bases-reset').click()
    assert page.locator('#attachment-dialog .bases-table tbody tr').count()==3
    assert page.locator('#attachment-dialog .bases-filter-rule').count()==0
    assert filter_panel.is_visible()
    page.locator('#attachment-dialog .bases-tab').nth(1).click()
    assert page.locator('#attachment-dialog .bases-table tbody tr').count()==3
    assert page.evaluate("window.mockWiki.entries.get('example.base').body") == original
    # Header stays glued to the *vertical table scroller*, including in
    # StackEdit mode. A second outer dialog scroller used to break sticky.
    page.locator('#theme-select').select_option('stackedit')
    area=page.locator('#attachment-dialog .bases-table-scroll')
    area.evaluate("(el)=>el.style.maxHeight='72px'")
    assert area.evaluate('(el)=>el.scrollHeight>el.clientHeight')
    header=page.locator('#attachment-dialog .bases-sortable-heading').first
    start=header.bounding_box()
    first_row=page.locator('#attachment-dialog .bases-table tbody tr').first.bounding_box()
    area.evaluate("(el)=>el.scrollTop=56")
    page.wait_for_timeout(120)
    now=header.bounding_box()
    moved_row=page.locator('#attachment-dialog .bases-table tbody tr').first.bounding_box()
    assert abs(start['y']-now['y'])<=2,(start,now)
    assert moved_row['y']<first_row['y']-10,(first_row,moved_row)
    assert header.evaluate('(el)=>getComputedStyle(el).position')=='sticky'
    opaque=header.evaluate("""el=>{
      const cs=getComputedStyle(el),bg=cs.backgroundColor;
      return {background:bg,border:cs.borderBottomWidth,
        borderColor:cs.borderBottomColor,shadow:cs.boxShadow};
    }""")
    assert opaque['background']=='rgb(246, 246, 246)',opaque
    assert opaque['border']=='0px',opaque
    assert 'inset' in opaque['shadow'],opaque
    separator=header.evaluate("""el=>{const s=getComputedStyle(el,'::after');return [s.height,s.backgroundColor,s.position,s.bottom]}""")
    assert separator==['2px','rgb(188, 188, 188)','absolute','0px'],separator
    area.evaluate('(el)=>el.scrollTop=0')
    assert header.evaluate("el=>getComputedStyle(el,'::after').backgroundColor")==separator[1]
    area.evaluate('(el)=>el.scrollTop=56')
    assert header.evaluate("el=>getComputedStyle(el,'::after').backgroundColor")==separator[1]
    page.locator('#theme-select').select_option('light')
    light=header.evaluate('el=>({bg:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderBottomWidth})')
    assert light['bg']=='rgb(238, 243, 248)' and light['border']=='0px',light
    assert header.evaluate("el=>getComputedStyle(el,'::after').backgroundColor")=='rgb(174, 187, 200)'
    page.locator('#attachment-close').click()
    page.evaluate("""() => {
      const note=window.mockWiki.entries.get('Three.md');
      note.body+='\\n\\n![[example.base]]';
      note.lastModified++;
    }""")
    page.locator('.tree-row[aria-label="Three.md"]').click()
    inline=page.locator('#preview .wiki-bases-viewer .bases-table thead th').first
    inline.wait_for()
    inline_view=page.locator('#preview .wiki-bases-viewer')
    assert inline_view.locator('.bases-intro,.bases-filter-toggle').count()==0
    assert inline_view.locator('.bases-filter-panel').is_visible()
    assert inline_view.locator('.bases-filter-note').count()==0
    assert inline_view.locator('.bases-add-filter').get_attribute('title')=='Filters here affect only this table session. They are not saved into the .base file or Markdown notes.'
    assert inline_view.locator('.bases-toolbar').evaluate('(el)=>getComputedStyle(el).borderLeftWidth')=='0px'
    assert inline_view.locator('.bases-filter-footer > .bases-reset').count()==1
    assert inline_view.locator('.bases-toolbar .bases-reset').count()==0
    assert not inline_view.locator('.bases-filter-list').is_visible()
    assert inline_view.locator('.bases-status').bounding_box()['y']>=inline_view.locator('.bases-table-scroll').bounding_box()['y']
    inline_view.locator('.bases-add-filter').click()
    assert inline_view.locator('.bases-filter-rule').count()==1
    # Keep attachment controls at their original compact font sizes even
    # when the document text grows.
    page.locator('#workspace-text-size').select_option('default')
    selectors=('.bases-tab','.bases-add-filter','.bases-filter-key','.bases-status','.viewer-font-size')
    original_sizes={s:inline_view.locator(s).first.evaluate('(el)=>getComputedStyle(el).fontSize') for s in selectors}
    page.locator('#workspace-text-size').select_option('20')
    assert page.locator('#preview').evaluate('(el)=>getComputedStyle(el).fontSize')=='20px'
    for selector in selectors:
        assert inline_view.locator(selector).first.evaluate('(el)=>getComputedStyle(el).fontSize')==original_sizes[selector],selector
    assert inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='20px'
    assert inline_view.locator('.bases-open-note').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='20px'
    inline_view.locator('.viewer-font-size').select_option('16')
    assert inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='16px'
    inline_view.locator('.viewer-font-size').select_option('global')
    assert inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='20px'
    page.locator('#workspace-text-size').select_option('default')
    # A local override follows the same attachment into its full preview.
    inline_view.locator('.viewer-font-all').uncheck()
    inline_view.locator('.viewer-font-size').select_option('15')
    inline_view.locator('.viewer-font-family').select_option('serif')
    assert 'Georgia' in inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontFamily')
    assert inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='15px'
    page.locator('.tree-row[aria-label="second.base"]').click()
    second=page.locator('#attachment-dialog .wiki-bases-viewer')
    second.locator('.bases-table td').first.wait_for()
    assert second.locator('.viewer-font-size').input_value()=='global'
    assert second.locator('.viewer-font-all').is_checked()
    second.locator('.viewer-font-size').select_option('17')
    assert inline_view.locator('.viewer-font-size').input_value()=='17'
    assert inline_view.locator('.viewer-font-all').is_checked()
    page.locator('#attachment-close').click()
    inline_view.locator('.viewer-font-all').uncheck()
    inline_view.locator('.viewer-font-size').select_option('15')
    page.locator('.tree-row[aria-label="example.base"]').click()
    modal=page.locator('#attachment-dialog .wiki-bases-viewer')
    modal.locator('.bases-table td').first.wait_for()
    assert modal.locator('.viewer-font-size').input_value()=='15'
    assert modal.locator('.viewer-font-family').input_value()=='default'
    assert not modal.locator('.viewer-font-all').is_checked()
    page.locator('#attachment-close').click()
    # Screen export preserves the chosen cell and note-name font sizes.
    exported=page.evaluate("() => window.LocalWikiPreviewExport.build(document.querySelector('#preview'),{theme:'current'})")
    standalone=browser.new_page(viewport={'width':1400,'height':900})
    standalone.set_content(exported,wait_until='load')
    for selector in ('.bases-table td','.wiki-export-base-note','.bases-heading-label'):
        assert standalone.locator(selector).first.evaluate('(el)=>getComputedStyle(el).fontSize')=='15px',selector
    assert standalone.locator('.viewer-font-controls').count()==0
    standalone.close()
    # Real inline Bases exports have the font picker beside the generic type label,
    # and adjusting the export leaves the live wiki preference unchanged.
    with page.expect_popup() as base_popup:
        page.evaluate("""html=>{
          const popup=window.open('','_blank');
          window.LocalWikiPreviewExport.showHtmlPreview(html,popup,'Bases.html');
        }""",exported)
    html_preview=base_popup.value
    header=html_preview.locator('.wiki-export-structured:has(.wiki-bases-viewer) .wiki-html-attachment-header').first
    assert header.locator('.wiki-export-attachment-label').inner_text()=='Bases'
    assert 'example.base' not in header.inner_text()
    assert header.locator('select').count()==2
    font=header.get_by_role('combobox',name='Bases export font size')
    font.select_option('21')
    assert html_preview.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='21px'
    assert inline_view.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='15px'
    html_preview.close()
    inline_view.locator('.viewer-font-all').check()
    inline_view.locator('.viewer-font-size').select_option('global')
    inline_scroll=page.locator('#preview .bases-table-scroll')
    assert inline_scroll.evaluate('(el)=>getComputedStyle(el).maxHeight')=='525px'
    assert abs(inline_scroll.bounding_box()['width']-inline_view.bounding_box()['width'])<=1
    inline_scroll.evaluate("(el)=>{el.style.maxHeight='60px';el.scrollTop=45;}")
    assert inline.evaluate("(el)=>getComputedStyle(el).backgroundColor")=='rgb(238, 243, 248)'
    assert inline.evaluate("(el)=>getComputedStyle(el).borderBottomWidth")=='0px'
    page.locator('#theme-select').select_option('stackedit')
    assert inline.evaluate("(el)=>getComputedStyle(el).backgroundColor")=='rgb(246, 246, 246)'
    assert inline.evaluate("el=>getComputedStyle(el,'::after').backgroundColor")=='rgb(188, 188, 188)'
    assert inline.evaluate("el=>getComputedStyle(el,'::after').height")=='2px'
    assert inline.evaluate("(el)=>getComputedStyle(el).borderBottomWidth")=='0px'
    assert not errors,errors
    browser.close()
    print('PASS: Bases temporary filters, sort, widths, multi-view and no source writes')
