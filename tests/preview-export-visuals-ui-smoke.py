"""Offline export regression: SVG, Canvas, draw.io, wide tables and A4 print geometry.

All visual elements are fully rendered DOM (as they are in the live preview).
The test exports from Editor-only, where the actual preview is display:none.
"""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright
from base64 import b64decode

ROOT=Path(__file__).resolve().parent.parent
def serve(route):
    url=urlsplit(route.request.url)
    path=(ROOT/unquote(url.path).lstrip('/')).resolve()
    if url.netloc!='wiki-export-visuals.test' or not path.is_relative_to(ROOT) or not path.is_file():
        route.fulfill(status=404,body='Not found');return
    mime='text/css' if path.suffix=='.css' else 'application/javascript' if path.suffix=='.js' else 'text/html'
    route.fulfill(status=200,content_type=mime,body=path.read_bytes())

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1500,'height':960})
    page.set_default_timeout(16000)
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text(encoding='utf-8').replace(
        '<head>','<head><base href="https://wiki-export-visuals.test/">',1)
    page.set_content(html,wait_until='load')
    page.locator('#theme-select').select_option('dark')
    page.locator('#view-edit').click()
    # A connected preview element with the same classes/structure as the
    # app's renderer, deliberately hidden by the Editor-only layout.
    page.evaluate(r"""() => {
      const preview=document.querySelector('#preview');
      const diagram='<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="360" viewBox="0 0 1250 360">'+
        '<rect x="0" y="0" width="1250" height="360" fill="#dbedf7" stroke="#225588" stroke-width="5"/>'+
        '<text x="30" y="150" font-size="46" fill="#123456">Mermaid drawn node</text></svg>';
      const abc='<svg xmlns="http://www.w3.org/2000/svg" width="900" height="160" viewBox="0 0 900 160">'+
        '<path d="M25 60 L875 60 M25 80 L875 80" stroke="black" stroke-width="4"/>'+
        '<text x="60" y="120" font-size="32">ABC score</text></svg>';
      const drawing='<svg class="drawio-graph" xmlns="http://www.w3.org/2000/svg"'+
        ' width="1400" height="460" viewBox="0 0 1400 460">'+
        '<rect x="35" y="30" width="1300" height="390" fill="#d8edf8" stroke="#226688" stroke-width="4"/>'+
        '<text x="50" y="180" font-size="54">draw.io diagram</text></svg>';
      const note='A very long multi-paragraph document. '.repeat(90);
      preview.innerHTML='<h1>Graphical export test</h1>'+
        '<details class="obsidian-properties"><summary>Properties</summary>'+
        '<pre>category: demo\nstatus: ready</pre></details>'+
        '<nav><a href="#after-all-graphical-content">Jump to section</a></nav>'+
        '<p>'+note+'</p><div class="visualization visualization-mermaid">'+diagram+'</div>'+
        '<div class="visualization visualization-abc">'+abc+'</div>'+
        '<div class="wiki-attachment-embed wiki-structured-embed">'+
          '<div class="structured-embed-header"><span class="attachment-label">Attachments/example.canvas</span>Interactive grey wrapper</div>'+
          '<div class="structured-embed-body"><div class="wiki-canvas-viewer">'+
          '<div class="canvas-viewport"><div class="canvas-board"'+
          ' style="width:1900px;height:1250px;transform:translate(-120px,-60px) scale(0.45)">'+
            '<svg class="canvas-connections" xmlns="http://www.w3.org/2000/svg"'+
            ' width="1900" height="1250" viewBox="0 0 1900 1250">'+
              '<path d="M110 100 L850 300" stroke="#555" stroke-width="5" fill="none"/>'+
            '</svg><div class="canvas-cards">'+
              '<div class="canvas-node" data-kind="text"'+
              ' style="position:absolute;top:80px;left:110px;width:430px;height:240px">'+
              '<div class="canvas-node-content">Visible Canvas card title</div></div>'+
              '<div class="canvas-node" data-kind="text"'+
              ' style="position:absolute;top:300px;left:850px;width:450px;height:250px">'+
              '<div class="canvas-node-content">Second Canvas card</div></div>'+
            '</div></div></div></div></div></div>'+
        '<div class="wiki-drawio-viewer"><div class="drawio-viewport">'+
          '<div class="drawio-board" style="width:1400px;height:460px;transform:translate(-10px,0px) scale(0.45)">'+
            drawing+'</div></div></div>'+
        '<div class="bases-table-scroll" style="width:500px;overflow:auto;max-height:90px">'+
          '<table class="bases-table" style="table-layout:fixed;min-width:1150px;width:1150px">'+
          '<colgroup><col style="width:350px"><col style="width:450px"><col style="width:350px"></colgroup>'+
          '<thead><tr><th>Very long heading</th><th>Another column</th><th>Third column</th></tr></thead>'+
          '<tbody><tr><td><button class="bases-open-note">Record Alpha</button></td>'+
          '<td>'+('Text that must wrap '.repeat(8))+'</td><td>Right column</td></tr></tbody></table></div>'+
        '<pre><code>'+('averyverylongunbrokentoken'.repeat(30))+'</code></pre>'+
        '<h2>After all graphical content</h2><p>Last paragraph is not clipped.</p>';
      // Recreate the REAL renderer DOM (as found in Bases-Zaznam-Hotovo.html):
      // fixed-height <p><span class="wiki-structured-embed">...</span></p>
      // with nested <div>s. Building nodes instead of parsing HTML is
      // important because a string parser would silently reparent <div>s.
      const details=preview.querySelector('details.obsidian-properties');
      details.style.height='36px'; // recorded CLOSED computed height
      details.querySelector('pre').style.height='83px';
      const canvasEmbed=preview.querySelector('.wiki-structured-embed');
      const canvasSpan=document.createElement('span');
      canvasSpan.className=canvasEmbed.className;
      canvasSpan.style.cssText='display:block;height:583px;background:#f7f8fa;';
      while(canvasEmbed.firstChild)canvasSpan.append(canvasEmbed.firstChild);
      const canvasParagraph=document.createElement('p');
      canvasParagraph.style.cssText='height:583px;margin:18px 0;';
      canvasEmbed.replaceWith(canvasParagraph);
      canvasParagraph.append('Text before canvas ',canvasSpan,' text after canvas');
      const drawio=preview.querySelector('.wiki-drawio-viewer');
      const drawioParagraph=document.createElement('p');
      drawioParagraph.style.cssText='height:583px;margin:18px 0;';
      const drawioSpan=document.createElement('span');
      drawioSpan.className='wiki-attachment-embed wiki-structured-embed';
      drawioSpan.style.cssText='display:block;height:583px;background:#f7f8fa;';
      const drawioHeader=document.createElement('div');
      drawioHeader.className='structured-embed-header';
      const drawioLabel=document.createElement('span');
      drawioLabel.className='attachment-label';drawioLabel.textContent='Attachments/example.drawio';
      drawioHeader.append(drawioLabel);
      const drawioBody=document.createElement('div');
      drawioBody.className='structured-embed-body';
      const drawioInner=document.createElement('div');
      drawio.replaceWith(drawioParagraph);
      drawioInner.append(drawio);drawioBody.append(drawioInner);
      drawioSpan.append(drawioHeader,drawioBody);
      drawioParagraph.append(drawioSpan);
    }""")
    assert page.locator('#preview').evaluate('(el)=>getComputedStyle(el).display')=='none' or \
        page.locator('.preview-pane').evaluate('(el)=>getComputedStyle(el).display')=='none'
    exporter='window.LocalWikiPreviewExport.build(document.querySelector("#preview"),'
    dark=page.evaluate(f"""() => {exporter}{{title:'Graphs.md',theme:'current'}})""")
    light=page.evaluate(f"""() => {exporter}{{title:'Graphs.md',theme:'light'}})""")
    for text in [dark,light]:
        assert '<script' not in text.lower()
        assert 'Mermaid drawn node' in text
        assert 'ABC score' in text
        assert 'Visible Canvas card title' in text
        assert 'draw.io diagram' in text
        assert 'After all graphical content' in text
        assert 'href="#wiki-export-heading-1"' in text
        assert 'Record Alpha' in text
        assert 'bases-open-note' not in text
        assert 'wiki-export-static-graph' in text
        assert 'Interactive grey wrapper' not in text
        # The standalone stylesheet now contains a valid selector for audio
        # attachment wrappers. Assert absence of *elements*, not CSS text.
        assert text.count('wiki-export-structured')>=2
        assert 'Text before canvas' in text and 'text after canvas' in text
        assert '<summary' in text
        assert 'height: 583px' not in text and 'height:583px' not in text
        assert 'scale(' in text
        assert 'translate(-120px,-60px)' not in text
        assert 'blob:' not in text
    html_page=browser.new_page(viewport={'width':1400,'height':900})
    unexpected=[]
    html_page.route('**/*',lambda route:(unexpected.append(route.request.url),route.abort()))
    html_page.set_content(dark,wait_until='load')
    assert html_page.locator('main').bounding_box()['width']>=760
    assert html_page.locator('.visualization svg').count()==2
    assert html_page.locator('.wiki-export-static-graph .canvas-node').count()==2
    assert html_page.locator('.wiki-attachment-embed').count()==0
    disclosure=html_page.locator('details.obsidian-properties')
    assert not disclosure.evaluate('(el)=>el.open')
    disclosure.locator('summary').click()
    assert disclosure.evaluate('(el)=>el.open')
    assert disclosure.locator('pre').bounding_box()['height']>20
    # Opening YAML must increase the native details height AND push the
    # heading down: the original fixed 36px panel overlapped the heading.
    detail_box=disclosure.bounding_box()
    next_element_top=disclosure.evaluate('(el)=>el.nextElementSibling.getBoundingClientRect().top')
    assert detail_box['height']>100,detail_box
    assert next_element_top>=detail_box['y']+detail_box['height'],(detail_box,next_element_top)
    assert html_page.locator('p:has(.wiki-export-structured)').count()==0
    assert html_page.locator('.wiki-export-structured').count()==2
    drawio_box=html_page.locator('.wiki-export-structured:has(.wiki-drawio-viewer)').bounding_box()
    svg_box=html_page.locator('.wiki-drawio-viewer > svg').bounding_box()
    assert drawio_box['height']<svg_box['height']+70,(drawio_box,svg_box)
    assert abs(drawio_box['y']-svg_box['y'])<60,(drawio_box,svg_box)
    graph=html_page.locator('.wiki-export-static-graph').bounding_box()
    main=html_page.locator('main').bounding_box()
    assert abs(graph['x']+graph['width']/2-main['x']-main['width']/2)<18,(graph,main)
    assert html_page.locator('.wiki-drawio-viewer>svg').count()==1
    assert html_page.locator('.visualization-mermaid svg').bounding_box()['width']>=500
    html_page.locator('nav a[href="#wiki-export-heading-1"]').click()
    assert html_page.evaluate('location.hash')=='#wiki-export-heading-1'
    for selector in ['.visualization-mermaid svg','.visualization-abc svg',
                     '.wiki-export-static-graph','.wiki-drawio-viewer>svg']:
        assert html_page.locator(selector).bounding_box()['height']>25,selector
    assert not unexpected,unexpected
    html_page.set_viewport_size({'width':650,'height':900})
    canvas_frame=html_page.locator('.wiki-export-structured:has(.wiki-canvas-viewer)').bounding_box()
    graph=html_page.locator('.wiki-export-static-graph').bounding_box()
    assert graph['width']<=canvas_frame['width']-18,(graph,canvas_frame)
    assert graph['height']>25
    board=html_page.locator('.wiki-export-board').bounding_box()
    assert board['width']<=graph['width']+2 and board['height']<=graph['height']+2,(board,graph)
    html_page.close()

    # Each graph has independent export-only sizing controls. Downloads
    # retain the geometry changes, not the preview UI or its zoom override.
    with page.expect_popup() as popup_info:
        page.evaluate("""html=>{
          const popup=window.open('','_blank');
          window.LocalWikiPreviewExport.showHtmlPreview(html,popup,'Graphs.html');
        }""",dark)
    live_html=popup_info.value
    live_html.set_viewport_size({'width':1400,'height':900})
    canvas_control=live_html.get_by_role('combobox',name='Canvas export size')
    drawio_control=live_html.get_by_role('combobox',name='draw.io export size')
    canvas_font=live_html.get_by_role('combobox',name='Canvas export font size')
    drawio_font=live_html.get_by_role('combobox',name='draw.io export font size')
    bases_font=live_html.get_by_role('combobox',name='Bases export font size')
    for kind in ('canvas','drawio'):
        header=live_html.locator('.wiki-export-structured:has(.wiki-'+kind+'-viewer) .wiki-html-attachment-header')
        title=header.locator('.wiki-export-attachment-label')
        assert title.inner_text()=='Attachments/example.'+kind
        center=lambda loc:loc.bounding_box()['y']+loc.bounding_box()['height']/2
        for select in header.locator('select').all():
            assert abs(center(title)-center(select))<2
        assert header.locator('select').count()==2
    assert bases_font.is_visible()
    graph=live_html.locator('.wiki-export-static-graph')
    svg=live_html.locator('.wiki-drawio-viewer > svg')
    original_graph=graph.bounding_box()['width']
    original_svg=svg.bounding_box()['width']
    original_text=live_html.locator('main h1').evaluate('(el)=>getComputedStyle(el).fontSize')
    canvas_control.select_option('50')
    assert graph.bounding_box()['width']<original_graph*0.8
    assert abs(svg.bounding_box()['width']-original_svg)<1
    drawio_control.select_option('75')
    assert svg.bounding_box()['width']<original_svg*0.9
    canvas_control.select_option('fit')
    assert abs(graph.bounding_box()['width']-live_html.locator('.wiki-canvas-viewer').bounding_box()['width'])<2
    assert live_html.locator('main h1').evaluate('(el)=>getComputedStyle(el).fontSize')==original_text
    canvas_text=graph.locator('.canvas-node-content').first
    drawio_text=svg.locator('text').first
    base_text=live_html.locator('.bases-table td').first
    original_canvas_font=canvas_text.evaluate('(el)=>getComputedStyle(el).fontSize')
    original_drawio_font=drawio_text.evaluate('(el)=>getComputedStyle(el).fontSize')
    # Proportional font changes preserve the original internal layout.
    # Start below Fit width so a larger font can visibly enlarge the board.
    canvas_control.select_option('50')
    card=graph.locator('.canvas-node').first
    initial_card=card.bounding_box()
    initial_graph=graph.bounding_box()
    metrics=lambda:canvas_text.evaluate('(el)=>[el.clientWidth,el.clientHeight,el.scrollWidth,el.scrollHeight]')
    initial_metrics=metrics()
    ref=float(original_canvas_font.removesuffix('px'))
    canvas_font.select_option('19')
    factor=19/ref
    assert abs(float(graph.evaluate("el=>el.style.getPropertyValue('--export-canvas-font-scale')"))-factor)<0.001
    assert canvas_text.evaluate('(el)=>getComputedStyle(el).fontSize')==original_canvas_font
    assert drawio_text.evaluate('(el)=>getComputedStyle(el).fontSize')==original_drawio_font
    # Fonts, card geometry and edge coordinates are transformed together.
    assert abs(card.bounding_box()['width']/initial_card['width']-factor)<0.02
    assert abs(card.bounding_box()['height']/initial_card['height']-factor)<0.02
    assert metrics()==initial_metrics
    assert abs(graph.bounding_box()['width']/initial_graph['width']-factor)<0.02
    canvas_font.select_option('original')
    assert abs(card.bounding_box()['width']-initial_card['width'])<1
    assert graph.evaluate("el=>el.style.getPropertyValue('--export-canvas-font-scale')")==''
    canvas_font.select_option('19')
    assert metrics()==initial_metrics
    canvas_control.select_option('fit')
    assert abs(graph.bounding_box()['width']-live_html.locator('.wiki-canvas-viewer').bounding_box()['width'])<2
    drawio_font.select_option('23')
    assert drawio_text.evaluate('(el)=>getComputedStyle(el).fontSize')=='23px'
    bases_font.select_option('global')
    assert base_text.evaluate('(el)=>getComputedStyle(el).fontSize')==live_html.locator('main').evaluate('(el)=>getComputedStyle(el).fontSize')
    bases_font.select_option('17')
    assert base_text.evaluate('(el)=>getComputedStyle(el).fontSize')=='17px'
    assert live_html.locator('.wiki-export-base-note').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='17px'
    assert live_html.locator('main h1').evaluate('(el)=>getComputedStyle(el).fontSize')==original_text
    adjusted=live_html.evaluate("async()=>await (await fetch(document.querySelector('.wiki-html-preview-toolbar a').href)).text()")
    assert '<script' not in adjusted.lower()
    assert 'wiki-html-diagram-controls' not in adjusted
    downloaded=browser.new_page(viewport={'width':1400,'height':900})
    downloaded.set_content(adjusted,wait_until='load')
    assert downloaded.locator('.wiki-export-static-graph').get_attribute('data-export-diagram-size')=='fit'
    assert downloaded.locator('.wiki-drawio-viewer > svg').get_attribute('data-export-diagram-size')=='75'
    assert downloaded.locator('.wiki-html-diagram-size,.wiki-html-attachment-font,.wiki-html-attachment-header').count()==0
    assert downloaded.locator('.canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')==original_canvas_font
    assert abs(float(downloaded.locator('.wiki-export-static-graph').evaluate("el=>el.style.getPropertyValue('--export-canvas-font-scale')"))-factor)<0.001
    assert downloaded.locator('.canvas-node-content').first.evaluate('(el)=>[el.clientWidth,el.clientHeight,el.scrollWidth,el.scrollHeight]')==initial_metrics
    assert downloaded.locator('.wiki-drawio-viewer > svg text').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='23px'
    assert downloaded.locator('.bases-table td').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='17px'
    assert downloaded.locator('main h1').evaluate('(el)=>getComputedStyle(el).fontSize')==original_text
    downloaded.close()
    live_html.close()

    # Larger global text grows the standalone reading column and diagram
    # geometry together, while still fitting a narrow browser viewport.
    page.locator('#workspace-text-size').select_option('default')
    normal=page.evaluate(f"""() => {exporter}{{title:'Graphs.md',theme:'current'}})""")
    page.locator('#workspace-text-size').select_option('26')
    # Explicit viewer sizes must survive the offscreen export snapshot.
    page.evaluate("""() => {
      document.querySelector('#preview .wiki-canvas-viewer').style.setProperty('--viewer-content-size','19px');
      document.querySelector('#preview .drawio-graph text').style.fontSize='21px';
    }""")
    larger=page.evaluate(f"""() => {exporter}{{title:'Graphs.md',theme:'current'}})""")
    wide=browser.new_page(viewport={'width':2400,'height':1000})
    wide.route('**/*',lambda route:route.abort())
    wide.set_content(normal,wait_until='load')
    original_width=wide.locator('main').bounding_box()['width']
    original_graph=wide.locator('.wiki-export-static-graph').bounding_box()['width']
    wide.set_content(larger,wait_until='load')
    assert wide.locator('main').bounding_box()['width']>original_width
    assert wide.locator('.wiki-export-static-graph').bounding_box()['width']>original_graph
    assert wide.locator('.canvas-node-content').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='19px'
    assert wide.locator('.drawio-graph text').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='21px'
    assert wide.locator('main').evaluate('(el)=>getComputedStyle(el).fontSize')=='26px'
    wide.set_viewport_size({'width':650,'height':900})
    assert wide.evaluate('document.documentElement.scrollWidth<=window.innerWidth+2')
    wide.close()
    # With a visible preview, preserve the actual board zoom instead of
    # multiplying it by the global font expansion a second time.
    page.evaluate("""() => {
      const preview=document.querySelector('#preview');
      preview.style.setProperty('display','block','important');
      preview.style.setProperty('width','1200px','important');
      preview.style.setProperty('height','700px','important');
      const pane=preview.closest('.preview-pane');
      pane.style.setProperty('display','block','important');
      preview.querySelector('.canvas-board').style.transform='scale(0.35)';
    }""")
    visible=page.evaluate(f"""() => {exporter}{{title:'Graphs.md',theme:'current'}})""")
    wide=browser.new_page(viewport={'width':2400,'height':1000})
    wide.set_content(visible,wait_until='load')
    assert abs(wide.locator('.wiki-export-board').evaluate("el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).a")-0.35)<0.01
    wide.close()
    page.locator('#workspace-text-size').select_option('default')

    printed=browser.new_page(viewport={'width':1440,'height':960})
    printed.route('**/*',lambda route:route.abort())
    printed.set_content(light,wait_until='load')
    printed.emulate_media(media='print')
    assert printed.locator('main').evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(255, 255, 255)'
    dims=printed.evaluate("""() => {
      const main=document.querySelector('main'),rect=main.getBoundingClientRect();
      return {main:rect.toJSON(),scroll:document.documentElement.scrollWidth,
        items:[...document.querySelectorAll('.visualization svg,.wiki-export-static-graph,.wiki-drawio-viewer>svg,.bases-table')]
          .map(el=>({name:el.className?.baseVal||el.className,
            rect:el.getBoundingClientRect().toJSON()}))}
    }""")
    for item in dims['items']:
        rect=item['rect']
        assert rect['width']>10 and rect['height']>10,item
        assert rect['right']<=dims['main']['right']+5,(item,dims['main'])
        assert rect['left']>=dims['main']['left']-5,(item,dims['main'])
    assert printed.locator('.visualization-mermaid svg').bounding_box()['width']>=400
    assert dims['scroll']<=1445,dims
    assert printed.locator('.bases-table').evaluate('(el)=>getComputedStyle(el).tableLayout')=='auto'
    assert printed.locator('pre code').last.locator('..').evaluate('(el)=>getComputedStyle(el).whiteSpace')=='pre-wrap'
    pdf=printed.pdf(print_background=True,format='A4',prefer_css_page_size=True)
    assert pdf.startswith(b'%PDF') and len(pdf)>4000,len(pdf)
    # The direct offline PDF writer must also accept the full hidden preview,
    # including real Canvas DOM geometry, Bases, draw.io, SVG and code blocks.
    composed=page.evaluate("""async()=>{
      const html=await LocalWikiPreviewExport.build(document.querySelector('#preview'),{format:'pdf'});
      const bytes=await LocalWikiPdfWriter.build(html);
      const doc=await PDFLib.PDFDocument.load(bytes);
      let s='';for(const b of bytes)s+=String.fromCharCode(b);
      return {data:btoa(s),pages:doc.getPageCount()};
    }""")
    assert 1 <= composed['pages'] <= 30, composed['pages']
    output=ROOT/'dist/pdf-qa';output.mkdir(parents=True,exist_ok=True)
    (output/'rich-attachments.pdf').write_bytes(b64decode(composed['data']))
    assert not errors,errors
    print('PASS: hidden Editor preview exports nonempty Mermaid, ABC, Canvas and draw.io, with unclipped A4 content')
    browser.close()
