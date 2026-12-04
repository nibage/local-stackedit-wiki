"""Real viewers: centered standalone SVG/music and PDF camera/font fidelity."""
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1600,'height':1000});page.set_default_timeout(60000)
    page.route('http**://**/*',lambda route:route.abort())
    page.goto((ROOT/'index.html').as_uri())
    files={
        'index.md':'# Media\n\n![[Attachments/example.canvas]]\n![[Attachments/example.drawio]]\n![[Attachments/example.base]]\n![icon](Attachments/icon.svg)\n\n```abc\nX:1\nT:Example\nM:4/4\nL:1/4\nK:C\nC D E F | G A B c |\n```',
        **{f'Attachments/{name}':(ROOT/'demo-wiki/Attachments'/name).read_text(encoding='utf-8') for name in ['example.canvas','example.drawio','example.base','Bases-YAML-Example.md','Bases-Record-Done.md','icon.svg']}
    }
    page.evaluate("""files=>{
      const dir=name=>({kind:'directory',name,entries:new Map(),async *values(){yield* this.entries.values()},async getFileHandle(n){return this.entries.get(n)},async getDirectoryHandle(n){return this.entries.get(n)}});
      const root=dir('Media');
      for(const [path,body] of Object.entries(files)){
        const parts=path.split('/');let folder=root;
        for(const part of parts.slice(0,-1)){if(!folder.entries.has(part))folder.entries.set(part,dir(part));folder=folder.entries.get(part);}
        const name=parts.at(-1);folder.entries.set(name,{kind:'file',name,async getFile(){return new File([body],name,{type:name.endsWith('.svg')?'image/svg+xml':'text/plain',lastModified:1})}});
      }
      window.showDirectoryPicker=async()=>root;
    }""",files)
    page.locator('#read-only-toggle').check();page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#preview .drawio-board svg')&&document.querySelector('#preview .visualization-abc svg')")
    page.locator('#view-preview').click()
    page.wait_for_function("""()=>document.querySelector('#preview .canvas-note-excerpt .canvas-note-properties pre')&&
      document.querySelector('#preview .bases-table')&&document.querySelector('#preview .drawio-board svg')?.textContent.includes('Note properties (YAML)')""")
    inline=page.locator('#preview .canvas-node-content .canvas-note-properties')
    linked=page.locator('#preview .canvas-note-excerpt .canvas-note-properties')
    assert inline.evaluate('el=>el.open') and linked.evaluate('el=>el.open')
    assert 'status: in-progress' in inline.locator('pre').text_content()
    assert 'status: done' in linked.locator('pre').text_content()
    page.locator('#preview .bases-tab',has_text='Example properties').click()
    assert 'Visible YAML note in Bases preview' in page.locator('#preview .bases-table').inner_text()
    page.wait_for_timeout(150)
    icon=page.locator('#preview p.wiki-image-frame > img')
    box=icon.bounding_box();parent=icon.locator('..').bounding_box()
    assert abs(box['x']+box['width']/2-parent['x']-parent['width']/2)<2,(box,parent)
    assert icon.locator('..').locator(':scope > .attachment-label').text_content()=='Attachments/icon.svg'
    captions=page.locator('#preview .attachment-label').evaluate_all("els=>els.map(el=>{const c=getComputedStyle(el);return [c.fontFamily,c.fontSize,c.fontWeight,c.fontStyle].join('|')})")
    assert len(set(captions))==1 and '|400|' in captions[0],captions
    for selector in ['.canvas-summary','.drawio-summary']:
        assert page.locator('#preview '+selector).evaluate('(el)=>getComputedStyle(el).textAlign')=='right'
    music=page.locator('#preview .visualization-abc svg').evaluate("""svg=>{
      const box=svg.querySelector('.abcjs-staff-wrapper').getBBox();
      return {center:box.x+box.width/2,width:svg.viewBox.baseVal.width};
    }""")
    assert abs(music['center']-music['width']/2)<2,music
    # Verify live alignment with the same actual SVG, not a mock.
    center=page.locator('#center-content-toggle')
    center.uncheck()
    assert page.locator('html').get_attribute('data-centered')=='false'
    assert page.locator('#preview .visualization-abc svg').evaluate('el=>getComputedStyle(el).marginLeft')=='0px'
    center.check()
    assert page.locator('html').get_attribute('data-centered')=='true'
    page.locator('#preview .wiki-canvas-viewer .canvas-control',has_text='100%').click()
    page.locator('#preview .wiki-canvas-viewer .canvas-control',has_text='+').click()
    page.locator('#preview .wiki-drawio-viewer .drawio-tab').nth(1).click()
    page.wait_for_function("document.querySelector('#preview .drawio-board svg')?.textContent.includes('Database')")
    page.locator('#preview .wiki-drawio-viewer .drawio-control',has_text='100%').click()
    page.locator('#preview .wiki-drawio-viewer .drawio-control',has_text='+').click()
    # Use different font choices and real pointer drags, not merely the
    # auto-fit transform or a synthetic camera.
    for kind,family,size in [('canvas','serif','19'),('drawio','mono','23')]:
        page.locator('#preview .'+kind+'-font-family').select_option(family)
        page.locator('#preview .'+kind+'-font-size').select_option(size)
        view=page.locator('#preview .'+kind+'-viewport')
        view.scroll_into_view_if_needed()
        before=view.evaluate("el=>getComputedStyle(el.firstElementChild).transform")
        point=view.evaluate("""el=>{
          const r=el.getBoundingClientRect();
          for(let y=r.top+12;y<Math.min(r.bottom-50,innerHeight-50);y+=25){
            if(y<12)continue;
            for(let x=r.left+12;x<Math.min(r.right-50,innerWidth-50);x+=25){
              const hit=document.elementFromPoint(x,y);
              if(hit&&el.contains(hit)&&!hit.closest('.canvas-node,text,.canvas-connections > path'))return {x,y};
            }
          }
          return null;
        }""")
        assert point,kind
        page.mouse.move(point['x'],point['y'])
        page.mouse.down()
        page.mouse.move(point['x']+34,point['y']+22,steps=5)
        page.mouse.up()
        assert view.evaluate("el=>getComputedStyle(el.firstElementChild).transform")!=before
    result=page.evaluate("""async()=>{
      const preview=document.querySelector('#preview');
      const capture=view=>{
        const board=view.querySelector('.canvas-board,.drawio-board');
        const rect=view.getBoundingClientRect();
        const text=[...board.querySelectorAll('.canvas-node-content,.drawio-label,.drawio-edge-label')];
        return {width:rect.width,height:rect.height,
          matrix:[...new DOMMatrix(view.ownerDocument.defaultView.getComputedStyle(board).transform).toFloat64Array()],
          text:text.map(el=>{const c=view.ownerDocument.defaultView.getComputedStyle(el);return [el.textContent,c.fontFamily,c.fontSize,c.lineHeight]}),
          background:view.ownerDocument.defaultView.getComputedStyle(view).backgroundColor};
      };
      const live=[...preview.querySelectorAll('.canvas-viewport,.drawio-viewport')].map(capture);
      const html=await LocalWikiPreviewExport.build(preview,{format:'pdf'});
      let cameras;
      await LocalWikiPdfWriter.build(html,{onProgress:()=>{
        if(cameras)return;
        const doc=[...document.querySelectorAll('iframe')].at(-1).contentDocument;
        cameras=[...doc.querySelectorAll('.wiki-export-camera')].map(el=>{
          const viewport=el.querySelector('.wiki-export-camera-viewport');
          const state=capture(viewport),outer=el.getBoundingClientRect();
          return {...state,width:outer.width,height:outer.height,
            innerWidth:parseFloat(doc.defaultView.getComputedStyle(viewport).width),
            innerHeight:parseFloat(doc.defaultView.getComputedStyle(viewport).height),
            viewportScale:new DOMMatrix(doc.defaultView.getComputedStyle(viewport).transform).a,
            overflow:doc.defaultView.getComputedStyle(viewport).overflow};
        });
      }});
      return {live,cameras,currentPage:html.includes('Database'),before:LocalWikiDebug.editor.getValue()};
    }""")
    assert result['currentPage'] and len(result['cameras'])==2,result
    for live,exported in zip(result['live'],result['cameras']):
        ratio=exported['width']/live['width']
        assert abs(exported['height']-live['height']*ratio)<1,(live,exported)
        assert abs(exported['innerWidth']-live['width'])<.1,(live,exported)
        assert abs(exported['innerHeight']-live['height'])<.1,(live,exported)
        assert abs(exported['viewportScale']-ratio)<.01,(live,exported)
        assert exported['overflow']=='hidden'
        for i in [0,5,12,13]: assert abs(exported['matrix'][i]-live['matrix'][i])<.03,(live,exported)
        assert exported['text']==live['text'] and exported['text'],(live,exported)
        assert exported['background']==live['background'],(live,exported)
    assert any('Georgia' in text[1] and text[2]=='19px' for text in result['live'][0]['text'])
    assert any('Roboto Mono' in text[1] and text[2]=='23px' for text in result['live'][1]['text'])
    assert result['before']==files['index.md']
    print('PASS: standalone SVG frame and music are centered; PDF preserves current Canvas/draw.io zoom, pan and selected page')
    browser.close()
