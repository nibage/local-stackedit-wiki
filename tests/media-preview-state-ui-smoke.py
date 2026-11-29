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
        'index.md':'# Media\n\n![[Attachments/example.canvas]]\n![[Attachments/example.drawio]]\n![icon](Attachments/icon.svg)\n\n```abc\nX:1\nT:Example\nM:4/4\nL:1/4\nK:C\nC D E F | G A B c |\n```',
        **{f'Attachments/{name}':(ROOT/'demo-wiki/Attachments'/name).read_text(encoding='utf-8') for name in ['example.canvas','example.drawio','icon.svg']}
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
    result=page.evaluate("""async()=>{
      const preview=document.querySelector('#preview');
      const live=[...preview.querySelectorAll('.canvas-viewport,.drawio-viewport')].map(view=>({width:view.clientWidth,height:view.clientHeight,
        matrix:[...new DOMMatrix(getComputedStyle(view.firstElementChild).transform).toFloat64Array()]}));
      const html=await LocalWikiPreviewExport.build(preview,{format:'pdf'});
      let cameras;
      await LocalWikiPdfWriter.build(html,{onProgress:()=>{
        if(cameras)return;
        const doc=[...document.querySelectorAll('iframe')].at(-1).contentDocument;
        cameras=[...doc.querySelectorAll('.wiki-export-camera')].map(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,
          matrix:[...new DOMMatrix(doc.defaultView.getComputedStyle(el.firstElementChild).transform).toFloat64Array()]}));
      }});
      return {live,cameras,currentPage:html.includes('Database'),before:LocalWikiDebug.editor.getValue()};
    }""")
    assert result['currentPage'] and len(result['cameras'])==2,result
    for live,exported in zip(result['live'],result['cameras']):
        ratio=exported['width']/live['width']
        assert abs(exported['height']-live['height']*ratio)<1,(live,exported)
        for i in [0,5,12,13]: assert abs(exported['matrix'][i]-live['matrix'][i]*ratio)<.03,(live,exported)
    assert result['before']==files['index.md']
    print('PASS: standalone SVG frame and music are centered; PDF preserves current Canvas/draw.io zoom, pan and selected page')
    browser.close()
