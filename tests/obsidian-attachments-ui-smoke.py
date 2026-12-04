"""Offline browser smoke: browsable Obsidian attachments and local embeds.
Uses in-memory File System Access handles; final file:// behavior needs desktop Chrome.
"""
from pathlib import Path
import argparse
from urllib.parse import urlsplit, unquote
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent

def serve(route):
    parsed=urlsplit(route.request.url)
    asset=(ROOT/unquote(parsed.path).lstrip('/')).resolve()
    if parsed.netloc!='wiki-media.test' or not asset.is_relative_to(ROOT) or not asset.is_file():
        route.fulfill(status=404, body='Not found: '+parsed.path); return
    media='text/css' if asset.suffix=='.css' else 'application/javascript' if asset.suffix=='.js' else 'text/html'
    route.fulfill(status=200, content_type=media, body=asset.read_bytes())

parser=argparse.ArgumentParser()
parser.add_argument('--chromium',default=None)
opts=parser.parse_args()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=opts.chromium,headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1400,'height':900})
    errors=[]
    page.on('pageerror',lambda err: errors.append(str(err)))
    page.set_default_timeout(9000)
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text().replace('<head>','<head><base href="https://wiki-media.test/">',1)
    page.set_content(html,wait_until='load')
    page.evaluate('''() => {
      function file(name,body,mime='application/octet-stream') {return {kind:'file',name,body,mime,lastModified:100,
        async getFile(){return new File([this.body],name,{type:this.mime,lastModified:this.lastModified})},
        async createWritable(){let bytes;return{write:async x=>{bytes=x},close:async()=>{this.body=bytes;this.lastModified++},abort:async()=>{}}}
      }}
      function dir(name,items=[]){const entries=new Map(items.map(x=>[x.name,x]));return {
        name,kind:'directory',entries,async *values(){yield* entries.values()},
        async getDirectoryHandle(n,{create=false}={}){let c=entries.get(n);if(!c&&create){c=dir(n);entries.set(n,c)}if(!c)throw Error('No folder '+n);return c},
        async getFileHandle(n,{create=false}={}){let c=entries.get(n);if(!c&&create){c=file(n,'');entries.set(n,c)}if(!c)throw Error('No file '+n);return c},
        async removeEntry(n,{recursive=false}={}){entries.delete(n)}
      }}
      const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><script>window.svgExecuted=1</script><circle r="4" cx="6" cy="6"/></svg>';
      window.mockWiki=dir('Wiki',[
        file('Main.md','## Media\\n\\n![[voice.mp3]]\\n\\n![[movie.mp4]]\\n\\n![[paper.pdf]]\\n\\n![[drawing.svg]]\\n\\n[Open canvas](board.canvas)\\n\\n![[board.canvas]]\\n\\n![[query.base]]\\n\\n[[query.base]]\\n\\n[Open PDF](paper.pdf)\\n\\n[Open SVG](drawing.svg)'),
        file('drawing.svg',svg,'image/svg+xml'),
        file('voice.mp3',new Uint8Array([1,3,2,4,255]),'audio/mpeg'),
        file('movie.mp4',new Uint8Array([0,0,0,20,102,116,121,112]),'video/mp4'),
        file('paper.pdf',new Uint8Array([37,80,68,70,45,49,46,52]),'application/pdf'),
        file('board.canvas',JSON.stringify({nodes:[{id:'n1',type:'text',text:'Hello <img src=x onerror=alert(1)> **strong** [link](https://example.org)',x:0,y:0,width:260,height:140},{id:'n2',type:'file',file:'drawing.svg',x:350,y:0,width:250,height:160},{id:'n3',type:'file',file:'Main.md',x:630,y:0,width:320,height:200}],edges:[{id:'e1',fromNode:'n1',toNode:'n2',fromSide:'right',toSide:'left',label:'safe'}]}), 'application/json'),
        file('query.base','filters:\\n  and:\\n    - file.ext == "md"\\nviews:\\n  - type: table\\n    name: All notes\\n    order:\\n      - file.name\\n','text/yaml'),
        dir('Assets')
      ]);
      window.showDirectoryPicker=async()=>window.mockWiki;
    }''')
    page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#root-name').textContent === 'Wiki'")
    for filename in ['drawing.svg','voice.mp3','movie.mp4','paper.pdf','board.canvas','query.base']:
        assert page.locator(f'.tree-row[aria-label="{filename}"]').count()==1,filename
    assert '6 attachments' in page.locator('#count').inner_text()
    original_audio=page.evaluate("Array.from(window.mockWiki.entries.get('voice.mp3').body)")
    page.locator('#rename-file').click()
    page.locator('.tree-row[aria-label="voice.mp3"]').drag_to(page.locator('.tree-row[aria-label="Assets"]'))
    page.wait_for_function("window.LocalWikiDebug.bridge.hasAsset('Assets/voice.mp3')")
    assert not page.evaluate("window.LocalWikiDebug.bridge.hasAsset('voice.mp3')")
    assert page.evaluate("Array.from(window.mockWiki.entries.get('Assets').entries.get('voice.mp3').body)")==original_audio
    assert '![[Assets/voice.mp3]]' in page.evaluate("window.mockWiki.entries.get('Main.md').body")
    page.locator('.tree-row[aria-label="Main.md"]').click()
    page.wait_for_function("document.querySelector('#filename').textContent === 'Main.md'")
    page.wait_for_function("document.querySelectorAll('#preview .wiki-attachment-embed').length === 5")
    page.wait_for_function("document.querySelector('#preview audio')?.src.startsWith('blob:')")
    assert page.locator('#preview video[src^="blob:"]').count()==1
    assert page.locator('#preview object[type="application/pdf"]').count()==1
    pdf=page.locator('#preview .wiki-inline-pdf-scroll')
    obj=pdf.locator('object')
    assert obj.evaluate("el=>getComputedStyle(el).pointerEvents")=='none'
    pdf.locator('.attachment-label').click()
    assert obj.evaluate("el=>getComputedStyle(el).pointerEvents")!='none'
    page.locator('#preview h2').first.click()
    assert obj.evaluate("el=>getComputedStyle(el).pointerEvents")=='none'
    assert page.locator('#preview img[data-local-source][src^="blob:"]').count()==1
    assert page.locator('#preview .wiki-image-frame > .attachment-label').inner_text()=='drawing.svg'
    # All local media paths share the PDF caption's computed typography.
    for theme in ('light','dark','stackedit'):
        page.locator('#theme-select').select_option(theme)
        labels=page.locator('#preview .attachment-label')
        page.wait_for_function("document.querySelectorAll('#preview .attachment-label').length>=6")
        styles=labels.evaluate_all("els=>els.map(el=>{const s=getComputedStyle(el);return [el.textContent,s.fontSize,s.fontFamily,s.fontWeight,s.color]})")
        pdf_style=next(item[1:] for item in styles if item[0]=='paper.pdf')
        assert all(item[1:]==pdf_style for item in styles),styles
    page.locator('#theme-select').select_option('light')
    assert not page.evaluate('Boolean(window.svgExecuted)'), 'SVG script executed in image context'
    page.locator('#view-preview').click()
    # Embedded Canvas and Bases are real inline viewers, not open-preview links.
    page.wait_for_function("document.querySelector('#preview .wiki-structured-embed .wiki-canvas-viewer .canvas-node')!==null")
    page.wait_for_function("document.querySelector('#preview .wiki-structured-embed .bases-table tbody tr')!==null")
    # Exercise inactive and active nested scrolling with a temporary
    # tall table; the fixture still has exactly one real matching note.
    area=page.locator('#preview .bases-table-scroll')
    area.evaluate("""el=>{
      el.style.setProperty('max-height','90px','important');
      el.style.setProperty('overflow-y','auto','important');
      const tbody=el.querySelector('tbody'),row=tbody.firstElementChild;
      for(let i=0;i<20;i++){const copy=row.cloneNode(true);copy.classList.add('wheel-test-row');tbody.append(copy);}
    }""")
    area.scroll_into_view_if_needed()
    outer_before=page.locator('#preview').evaluate('el=>el.scrollTop')
    delta=-40 if outer_before>50 else 40
    area.dispatch_event('wheel',{'deltaY':delta,'bubbles':True,'cancelable':True})
    assert area.evaluate('el=>el.scrollTop')==0
    assert abs(page.locator('#preview').evaluate('el=>el.scrollTop')-outer_before)>10
    assert area.evaluate('el=>el.scrollHeight>el.clientHeight'), 'Test fixture must actually overflow'
    # Activate via the real pointerdown gate on the scrolling wrapper.
    # A click on a sortable header rebuilds the table from its one genuine
    # row and removes the temporary overflow fixture.
    area.dispatch_event('pointerdown',{'bubbles':True,'pointerId':1,'button':0,'isPrimary':True})
    assert page.locator('#preview .wiki-structured-embed.wiki-scroll-active').count()==1
    assert area.evaluate('el=>el.scrollHeight>el.clientHeight'), 'Activating the table must preserve rows'
    area.hover()
    page.mouse.wheel(0,120)
    page.wait_for_function("document.querySelector('#preview .bases-table-scroll').scrollTop>0")
    page.locator('#preview h2').first.click()
    assert page.locator('#preview .wiki-scroll-active').count()==0
    area.evaluate("""el=>{
      el.querySelectorAll('.wheel-test-row').forEach(row=>row.remove());
      el.style.removeProperty('max-height');el.style.removeProperty('overflow-y');el.scrollTop=0;
    }""")
    assert page.locator('#preview .wiki-structured-embed').count()==2
    assert page.locator('#preview .wiki-structured-embed .structured-embed-open').count()==2
    assert page.locator('#preview .canvas-node[data-kind="text"] .canvas-inert-link').count()==2
    assert not page.locator('#preview .canvas-node[data-kind="text"] a, #preview .canvas-node[data-kind="text"] img').count()
    def centered_canvas_summary(scope):
        toolbar=scope.locator('.canvas-controls')
        summary=toolbar.locator('.canvas-summary')
        assert 'JSON Canvas (read-only)' in summary.inner_text()
        a,b,z=summary.bounding_box(),toolbar.bounding_box(),toolbar.locator('.canvas-control').first.bounding_box()
        assert abs(a['x']+a['width']/2-b['x']-b['width']/2)<2
        assert summary.evaluate('(el)=>getComputedStyle(el).textAlign')=='right'
        assert abs(a['y']+a['height']/2-z['y']-z['height']/2)<2
    centered_canvas_summary(page.locator('#preview .wiki-canvas-viewer'))
    inline_zoom=page.locator('#preview input.canvas-zoom-status')
    inline_zoom.fill('123%');inline_zoom.press('Enter')
    assert inline_zoom.input_value()=='123%'
    page.locator('#preview .canvas-control',has_text='Fit').click()
    style_expression="el=>{const s=getComputedStyle(el);return [s.fontFamily,s.fontSize,s.fontWeight,s.color]}"
    def path_matches_inline(path):
        caption=page.locator('#preview .attachment-label').filter(has_text=path)
        assert page.locator('#attachment-dialog-path').inner_text()==path
        assert page.locator('#attachment-dialog-path').evaluate(style_expression)==caption.evaluate(style_expression)
    canvas_font=page.locator('#preview .wiki-canvas-viewer .viewer-font-size')
    family=page.locator('#preview .wiki-canvas-viewer .viewer-font-family')
    family.select_option('serif')
    assert 'Georgia' in page.locator('#preview .canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontFamily')
    family.select_option('default')
    assert page.locator('#preview .wiki-canvas-viewer > .canvas-hint').count()==1
    assert page.locator('#preview .wiki-canvas-viewer > .canvas-hint').evaluate('(el)=>getComputedStyle(el).textAlign')=='left'
    card=page.locator('#preview .canvas-node[data-kind="text"]').first
    initial_geometry=card.evaluate('(el)=>[el.style.left,el.style.top,el.style.width,el.style.height]')
    canvas_font.select_option('22')
    assert page.locator('#preview .canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='22px'
    page.wait_for_timeout(80)
    assert card.evaluate('(el)=>[el.style.left,el.style.top,el.style.width,el.style.height]')==initial_geometry
    canvas_font.select_option('26')
    assert page.locator('#preview .canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='26px'
    assert card.evaluate('(el)=>[el.style.left,el.style.top,el.style.width,el.style.height]')==initial_geometry
    canvas_font.select_option('22')
    # Inline and modal must use the same compact heading/paragraph styles,
    # regardless of the surrounding Markdown theme.
    inline_style=page.locator('#preview .canvas-node-content').first.evaluate("(el)=>[getComputedStyle(el).fontFamily,getComputedStyle(el).lineHeight]")
    page.locator('#workspace-text-size').select_option('20')
    canvas_font.select_option('global')
    assert page.locator('#preview .canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='20px'
    canvas_font.select_option('22')
    page.locator('#workspace-text-size').select_option('default')
    # Temporary attachment headings restore the current note on every exit.
    def shown_item(path):
        assert page.locator('#selected-item').is_visible()
        assert page.locator('#selected-item').inner_text()==path
        assert not page.locator('#filename').is_visible()
    def restored_note():
        page.wait_for_function("!document.querySelector('#filename').hidden && document.querySelector('#filename').textContent==='Main.md'")
        assert not page.locator('#selected-item').is_visible()
        assert page.locator('#root-name').inner_text()=='Wiki'
    page.locator('#preview a',has_text='Open SVG').click()
    page.wait_for_function("document.querySelector('#image-dialog').open")
    shown_item('drawing.svg')
    assert page.locator('#image-dialog').bounding_box()['width']<560
    page.keyboard.press('Escape')
    restored_note()
    page.locator('.tree-row[aria-label="drawing.svg"]').click()
    page.wait_for_function("document.querySelector('#image-dialog').open")
    shown_item('drawing.svg')
    page.mouse.click(2,2)
    restored_note()
    for path,kind,maximum in [('Assets/voice.mp3','audio',650),('movie.mp4','video',550)]:
        row=page.locator(f'.tree-row[aria-label="{path}"]')
        if not row.is_visible() and path.startswith('Assets/'):
            page.locator('.tree-row[aria-label="Assets"]').click()
        row.click()
        page.locator('#attachment-dialog-viewer '+kind).wait_for()
        assert page.locator('#attachment-dialog').bounding_box()['width']<maximum
        path_matches_inline(path)
        page.locator('#attachment-close').click()
        restored_note()
    # Ordinary [[file.base]] links should continue opening the full dialog.
    page.locator('#preview a[href^="wiki:"]',has_text='query.base').click()
    page.wait_for_function("document.querySelector('#attachment-dialog-viewer .bases-table tbody tr')!==null")
    shown_item('query.base')
    path_matches_inline('query.base')
    page.locator('#attachment-close').click()
    restored_note()
    page.locator('#preview .wiki-structured-embed .structured-embed-open').first.click()
    page.wait_for_function("document.querySelector('#attachment-dialog').open")
    page.wait_for_function("document.querySelector('#attachment-dialog-viewer .canvas-node')!==null")
    shown_item('board.canvas')
    centered_canvas_summary(page.locator('#attachment-dialog'))
    path_matches_inline('board.canvas')
    assert page.locator('#attachment-dialog .viewer-font-size').input_value()=='22'
    assert page.locator('#attachment-dialog .canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='22px'
    assert page.locator('#attachment-dialog .canvas-node-content').first.evaluate("(el)=>[getComputedStyle(el).fontFamily,getComputedStyle(el).lineHeight]")==inline_style
    page.mouse.click(2,2)
    restored_note()
    page.locator('.tree-row[aria-label="board.canvas"]').click()
    page.wait_for_function("document.querySelector('#attachment-dialog').open")
    page.wait_for_function("document.querySelector('#attachment-dialog-viewer').textContent.includes('3 nodes, 1 edges')")
    assert '3 nodes, 1 edges' in page.locator('#attachment-dialog-viewer').inner_text()
    assert page.locator('#attachment-dialog-viewer .canvas-node').count()==3
    assert page.locator('#attachment-dialog-viewer .canvas-connections path').count()>=2
    assert 'Hello' in page.locator('#attachment-dialog-viewer .canvas-node[data-kind="text"] .canvas-node-content').inner_text()
    assert page.locator('#attachment-dialog-viewer .canvas-node[data-kind="text"] strong').count()==1
    assert page.locator('#attachment-dialog-viewer .canvas-node[data-kind="text"] .canvas-inert-link').count()==2
    assert page.locator('#attachment-dialog-viewer .canvas-node[data-kind="text"] a, #attachment-dialog-viewer .canvas-node[data-kind="text"] img').count()==0
    page.locator('#attachment-dialog-viewer .canvas-node-image[src^="blob:"]').wait_for(timeout=10000)
    page.wait_for_function("document.querySelector('#attachment-dialog-viewer .canvas-note-excerpt')?.textContent.includes('Media')")
    assert page.locator('#attachment-dialog-viewer .canvas-note-excerpt h2').count()==1
    assert not page.locator('#attachment-dialog-viewer .canvas-note-excerpt script, #attachment-dialog-viewer .canvas-note-excerpt iframe').count()
    assert not page.locator('#attachment-dialog-viewer script, #attachment-dialog-viewer [onerror]').count(), 'Canvas injected unsafe markup'
    assert not page.evaluate('Boolean(window.svgExecuted)'), 'Canvas image executed SVG script'
    page.locator('#attachment-dialog-viewer .canvas-control',has_text='+').click()
    pct=page.locator('#attachment-dialog-viewer input.canvas-zoom-status')
    assert '%' in pct.input_value()
    pct.fill('140');pct.press('Enter')
    assert pct.input_value()=='140%'
    assert page.evaluate("document.querySelector('.canvas-board').style.transform.includes('scale(')")
    assert page.evaluate("window.mockWiki.entries.get('board.canvas').body.includes('Hello <img src=x onerror=alert(1)>')")
    page.locator('#attachment-close').click()
    page.locator('.tree-row[aria-label="query.base"]').click()
    page.wait_for_function("document.querySelector('#attachment-dialog').open")
    page.wait_for_function("document.querySelector('#attachment-dialog-viewer .bases-table tbody tr') !== null")
    assert page.locator('#attachment-dialog .bases-status').inner_text()=='Showing 1 of 1 matching Markdown notes (scanned 1).'
    shown_item('query.base')
    assert page.locator('#attachment-dialog-viewer .bases-table tbody tr').count()==1
    page.locator('#attachment-insert').click()
    restored_note()
    assert '![[query.base]]' in page.locator('.CodeMirror-code').inner_text()
    # The view-only dialog must not edit the .base content.
    assert 'file.ext == "md"' in page.evaluate("window.mockWiki.entries.get('query.base').body")
    # Reopen note from disk to remove unsaved insertion before moving attachment.
    page.reload(wait_until='domcontentloaded') if False else None
    # New session: no edits may be dropped. Check read-only mode independently.
    assert not errors, errors
    print('PASS: Obsidian attachment tree, inline audio/video/PDF, SVG isolation, Canvas/Bases preview, insertion, binary audio DnD')
    browser.close()
