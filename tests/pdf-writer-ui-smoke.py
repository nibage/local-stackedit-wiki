"""Inspect actual offline PDF bytes: themes, pagination, original pages and links."""
from pathlib import Path
from base64 import b64encode, b64decode
from urllib.parse import urlsplit, unquote
import os
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = Path(os.environ.get('PDF_TEST_OUTPUT', ROOT / 'dist/pdf-qa'))
OUT.mkdir(parents=True, exist_ok=True)


def serve(route):
    url = urlsplit(route.request.url)
    path = (ROOT / unquote(url.path).lstrip('/')).resolve()
    if url.netloc != 'wiki-pdf.test' or not path.is_relative_to(ROOT) or not path.is_file():
        route.abort()
        return
    types = {'.css': 'text/css', '.js': 'application/javascript', '.html': 'text/html'}
    route.fulfill(content_type=types.get(path.suffix, 'application/octet-stream'), body=path.read_bytes())


with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, args=['--no-sandbox'],
                                 **({'executable_path': os.environ['CHROMIUM_EXECUTABLE']} if os.environ.get('CHROMIUM_EXECUTABLE') else {}))
    page = browser.new_page(viewport={'width': 1400, 'height': 1000})
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.goto('https://wiki-pdf.test/index.html')
    page.evaluate("""() => {
      const preview=document.querySelector('#preview');
      document.documentElement.dataset.theme='stackedit';
      preview.innerHTML='<h1>Offline PDF export</h1><p><a href="#chapter">Go to chapter</a> · '+
        '<a href="https://example.com/">External link</a> · <a href="#chapter-after-the-table">Slug destination</a></p><p>Lato regular, <b>bold</b>, <i>italic</i>. '+
        'Příliš žluťoučký kůň. Ελληνικά. Clean and readable.</p><blockquote>A quiet note.</blockquote>'+
        '<pre><code>const example = 42;</code></pre>'+
        '<math display="block" xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mn>1</mn><mn>2</mn></mfrac><mo>+</mo><mi>x</mi><mo>=</mo><mn>3</mn></math>'+
        '<table><thead><tr><th>Item</th><th>Description</th></tr></thead><tbody>'+
        Array.from({length:45},(_,i)=>'<tr><td>Row '+i+'</td><td>A readable table cell with longer text.</td></tr>').join('')+
        '</tbody></table><ol><li>First list after table</li><li>Second list after table</li></ol>'+
        '<details class="obsidian-callout obsidian-callout--warning"><summary class="obsidian-callout-title">Folded warning</summary><p>Hidden warning body must print.</p></details>'+
        '<details class="obsidian-callout obsidian-callout--note"><summary class="obsidian-callout-title">Folded note</summary><p>Hidden note body must print.</p></details>'+
        '<h2 id="chapter">Chapter after the table</h2><p>Destination text.</p>'+
        '<div class="visualization"><svg xmlns="http://www.w3.org/2000/svg" width="500" height="160" viewBox="0 0 500 160">'+
        '<rect width="500" height="160" rx="12" fill="#cceeff"/><text x="160" y="85">Centered diagram</text></svg></div>';
    }""")
    # Build a synthetic attachment with mixed media boxes, rotation, blank pages
    # and a real internal PDF link. This detects wrapping/rasterization/reordering.
    page.add_script_tag(url='https://wiki-pdf.test/vendor/pdf-lib/dist/pdf-lib.min.js')
    page.add_script_tag(url='https://wiki-pdf.test/vendor/pdfjs/pdf.min.js')
    page.add_script_tag(url='https://wiki-pdf.test/vendor/pdfjs/pdf.worker.min.js')
    attachment = page.evaluate("""async () => {
      const {PDFDocument,PDFName}=PDFLib,doc=await PDFDocument.create();
      const first=doc.addPage([350,220]);first.drawText('Original landscape page',{x:20,y:160,size:15});
      const second=doc.addPage([250,400]);second.setRotation(PDFLib.degrees(90));
      second.drawText('Original rotated page',{x:20,y:300,size:15});
      first.node.addAnnot(doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',
        Rect:[20,150,250,180],Border:[0,0,0],Dest:[second.ref,PDFName.of('Fit')]})));
      doc.catalog.set(PDFName.of('Names'),doc.context.obj({Dests:{Names:[PDFLib.PDFString.of('first-page'),{D:[first.ref,PDFName.of('Fit')]}]}}));
      second.node.addAnnot(doc.context.register(doc.context.obj({Type:'Annot',Subtype:'Link',
        Rect:[20,280,230,320],Border:[0,0,0],A:{S:'GoTo',D:PDFLib.PDFString.of('first-page')}})));
      doc.addPage([200,200]);
      return await doc.saveAsBase64({dataUri:true});
    }""")
    page.evaluate("""data => {
      const preview=document.querySelector('#preview');
      const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="2500"><rect width="600" height="2500" fill="#89cdef"/><rect y="2300" width="600" height="200" fill="#00cc44"/><text x="20" y="2450">BOTTOM OF COMPLETE MEDIA</text></svg>');
      const frame=document.createElement('div');frame.className='wiki-structured-embed';
      const source='views:\\n  - type: table\\n    name: Example\\n    order:\\n      - file.name\\n      - note.description';
      const rows=Array.from({length:42},(_,i)=>LocalWikiBases.fileData('Base-'+i+'.md',
        {description:i%4===0?'Long text that wraps across multiple lines. '.repeat(5):'Short value.'}));
      frame.append(LocalWikiBases.render(source,rows));
      preview.append(frame);
      preview.insertAdjacentHTML('beforeend','<p>First paragraph after Base</p><p><img src="'+image+'" alt="Tall attachment" width="600" height="2500"></p>');
      preview.insertAdjacentHTML('beforeend','<p><span class="wiki-attachment-embed"><object type="application/x-test-pdf" data="'+data+'"></object></span></p>'+
        '<h2 id="after-pdf">After original PDF</h2><p><a href="#chapter">Back to chapter</a></p>');
    }""", attachment)
    results = {}
    for theme, size in [('stackedit',18),('light',22),('dark',16)]:
        result = page.evaluate("""async ({theme,size}) => {
          document.documentElement.dataset.theme=theme;
          document.documentElement.dataset.centered=String(theme!=='dark');
          const font=document.querySelector('#workspace-font');
          font.value=theme==='light'?'serif':theme==='dark'?'mono':'default';
          font.dispatchEvent(new Event('change'));
          document.documentElement.dataset.wikiTextSize=String(size);
          document.documentElement.style.setProperty('--wiki-user-text-size',size+'px');
          const preview=document.querySelector('#preview');
          await document.fonts.ready;
          const html=await LocalWikiPreviewExport.build(preview,{title:'Test.md',format:'pdf'});
          const liveFolded=[...preview.querySelectorAll('details.obsidian-callout')].every(el=>!el.open);
          let mathLayout,media=[],tableGeometry=[],expanded=false;const plan=[];
          const bytes=await LocalWikiPdfWriter.build(html,{title:'Theme '+theme,onProgress:(message,item)=>{
            if(item)plan.push(item);
            if(mathLayout)return;
            const doc=[...document.querySelectorAll('iframe')].at(-1).contentDocument;
            media=[...doc.querySelectorAll('.wiki-pdf-media-slot')].map(el=>({y:el.getBoundingClientRect().y,height:el.getBoundingClientRect().height}));
            const root=doc.querySelector('.wiki-export-preview'),base=root.getBoundingClientRect();
            expanded=[...root.querySelectorAll('details.obsidian-callout')].every(el=>el.open&&el.querySelector('p').getBoundingClientRect().height>0);
            tableGeometry=[...root.querySelectorAll('table')].map(table=>{
              const rect=table.getBoundingClientRect(),css=doc.defaultView.getComputedStyle(table);
              const frame=table.closest('.wiki-export-structured')||table;
              const next=frame.nextElementSibling;
              const cell=table.rows[table.rows.length-1].cells[0],cellStyle=doc.defaultView.getComputedStyle(cell);
              return {display:css.display,overflow:css.overflowY,bottom:rect.bottom-base.top,
                frameBottom:frame.getBoundingClientRect().bottom-base.top,
                gap:next?next.getBoundingClientRect().top-rect.bottom:null,
                bottomBorder:parseFloat(cellStyle.borderBottomWidth),
                rows:[...table.querySelectorAll('tr')].map(row=>{
                  const r=row.getBoundingClientRect();return {top:r.top-base.top,bottom:r.bottom-base.top};
                })};
            });
            const math=doc.querySelector('math'),fraction=math.querySelector('mfrac').getBoundingClientRect();
            const plus=math.querySelector('mo').getBoundingClientRect();
            mathLayout={fractionRight:fraction.right,plusX:plus.x,plusY:plus.y,fractionY:fraction.y,fractionBottom:fraction.bottom};
          }});
          // Inspect painted pixels of every note page, not just the PDF header.
          const rendered=await pdfjsLib.getDocument({data:bytes.slice(),isEvalSupported:false,useSystemFonts:true}).promise;
          const ink=[],text=[],artwork=[],linkPixels=[],destinations=[],marginInk=[];
          for(let n=1;n<=rendered.numPages;n++){
            const p=await rendered.getPage(n),viewport=p.getViewport({scale:.5});
            const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            const ctx=canvas.getContext('2d');await p.render({canvasContext:ctx,viewport}).promise;
            const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
            const base=[...pixels.slice(0,3)];let different=0;
            for(let i=0;i<pixels.length;i+=4)if(base.some((b,j)=>Math.abs(b-pixels[i+j])>35))different++;
            let blue=0,green=0;
            for(let i=0;i<pixels.length;i+=4){if(pixels[i+2]>200&&pixels[i+1]>170&&pixels[i]<170)blue++;if(pixels[i]<40&&pixels[i+1]>170&&pixels[i+2]<100)green++;}
            // Generated A4 pages must never paint neighboring page text
            // into their outer margins, even when a row ends at a cut.
            let outside=0;
            if(Math.abs(p.view[2]-595.28)<1&&Math.abs(p.view[3]-841.89)<1){
              const strip=Math.floor(12*72/25.4*.5)-2;
              for(let y=0;y<canvas.height;y++)if(y<strip||y>=canvas.height-strip)
                for(let x=2;x<canvas.width-2;x++){
                  const i=(y*canvas.width+x)*4;
                  if(base.some((b,j)=>Math.abs(b-pixels[i+j])>35))outside++;
                }
            }
            marginInk.push(outside);
            for(const annotation of await p.getAnnotations()){
              if(annotation.subtype!=='Link')continue;
              if(annotation.dest)destinations.push(annotation.dest);
              if(n!==1)continue;
              const box=viewport.convertToViewportRectangle(annotation.rect);
              const left=Math.max(0,Math.floor(Math.min(box[0],box[2]))),right=Math.min(canvas.width,Math.ceil(Math.max(box[0],box[2])));
              const top=Math.max(0,Math.floor(Math.min(box[1],box[3]))),bottom=Math.min(canvas.height,Math.ceil(Math.max(box[1],box[3])));
              let colored=0;
              for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
                const i=(y*canvas.width+x)*4;
                if(Math.max(...pixels.slice(i,i+3))-Math.min(...pixels.slice(i,i+3))>55)colored++;
              }
              linkPixels.push(colored);
            }
            artwork.push({blue,green});ink.push(different);canvas.width=0;canvas.height=0;
            text.push((await p.getTextContent()).items.map(item=>item.str||'').join(' '));
          }
          await rendered.destroy();
          const doc=await PDFLib.PDFDocument.load(bytes);
          const pages=doc.getPages().map(p=>({width:p.getWidth(),height:p.getHeight(),rotation:p.getRotation().angle}));
          const links=[];
          for(const [index,p] of doc.getPages().entries()){
            const annots=p.node.Annots();
            for(let i=0;i<(annots?.size()||0);i++){
              const annot=doc.context.lookup(annots.get(i));
              const action=annot.lookup(PDFLib.PDFName.of('A'));
              const dest=annot.lookup(PDFLib.PDFName.of('Dest'))||
                (action?.get(PDFLib.PDFName.of('S'))?.toString()==='/GoTo'&&action.lookup(PDFLib.PDFName.of('D')));
              if(dest){const ref=dest.get(0);links.push({from:index,to:doc.getPages().findIndex(p=>p.ref.toString()===ref.toString())});}
            }
          }
          let binary='';for(const b of bytes)binary+=String.fromCharCode(b);
          return {data:btoa(binary),pages,links,ink,text,artwork,linkPixels,destinations,mathLayout,media,tableGeometry,marginInk,plan,expanded,liveFolded,htmlSize:html.length,
            font:getComputedStyle(preview).fontFamily,size:getComputedStyle(preview).fontSize};
        }""", {'theme':theme,'size':size})
        (OUT / f'{theme}.pdf').write_bytes(b64decode(result.pop('data')))
        assert result['size'] == f'{size}px', result
        first_text=' '.join(result['text'][0].split())
        assert 'Offline PDF export' in first_text, result['text']
        assert 'Příliš žluťoučký kůň.' in first_text, result['text'][0]
        assert 'Ελληνικά.' in first_text, result['text'][0]
        assert len(result['linkPixels'])==3 and all(pixels>2 for pixels in result['linkPixels']), result['linkPixels']
        assert all(isinstance(dest[2],(float,int)) and isinstance(dest[3],(float,int)) for dest in result['destinations'] if dest[1]['name']=='XYZ'),result['destinations']
        assert ('Lato' if theme=='stackedit' else 'Georgia' if theme=='light' else 'Roboto Mono') in result['font'], result
        assert any(colors['blue']>50 and colors['green']>10 for colors in result['artwork']), result['artwork']
        math = result['mathLayout']
        assert all(ink==0 for ink in result['marginInk']),result['marginInk']
        assert result['expanded'] and result['liveFolded'],result
        assert len(result['tableGeometry'])==2,result['tableGeometry']
        for table in result['tableGeometry']:
            assert table['display']=='table' and table['overflow']=='visible',table
            assert table['rows'][-1]['bottom']<=table['bottom']+1,table
            assert table['frameBottom']>=table['bottom']-1 and table['bottomBorder']>=1,table
            assert table['gap'] is not None and table['gap']>=8,table
            for row in table['rows']:
                assert not any(entry['kind']=='note' and row['top']+.1<entry['end']<row['bottom']-.1 for entry in result['plan']),(row,result['plan'])
        printed=' '.join(' '.join(result['text']).split())
        for phrase in ['First list after table','Second list after table','Hidden warning body must print.','Hidden note body must print.','First paragraph after Base','Base-41']:
            assert phrase in printed,phrase
        for medium in result['media']:
            containing=[entry for entry in result['plan'] if entry['kind']=='note' and entry['start']<=medium['y']+1 and entry['end']>=medium['y']+medium['height']-1]
            assert len(containing)==1, (medium,result['plan'])
        assert math['plusX'] >= math['fractionRight']-1, math
        assert math['fractionY'] <= math['plusY'] <= math['fractionBottom'], math
        original = [i for i,p in enumerate(result['pages']) if p['width'] == 350]
        assert len(original) == 1, result
        assert len(result['pages']) < 22, result
        first = original[0]
        assert 'Original landscape page' in result['text'][first], result
        assert 'Original rotated page' in result['text'][first+1], result
        assert all(ink > 50 for i,ink in enumerate(result['ink']) if i != first+2), result
        assert result['pages'][first+1] == {'width':250,'height':400,'rotation':90}, result
        assert result['pages'][first+2] == {'width':200,'height':200,'rotation':0}, result
        assert first > 0 and first+3 < len(result['pages']), result
        assert all(link['to'] >= 0 for link in result['links']), result
        assert {'from':first,'to':first+1} in result['links'], result
        assert {'from':first+1,'to':first} in result['links'], result
        assert any(link['from'] == 0 and 0 < link['to'] < first for link in result['links']), result
        results[theme] = result
    # The actual deployment is file://, so also exercise that origin with all
    # network access blocked. Data-URL fonts and the page painter must work there.
    page.unroute('**/*', serve)
    page.route('http**://**/*', lambda route: route.abort())
    page.goto((ROOT / 'index.html').as_uri())
    local = page.evaluate("""async () => {
      const preview=document.querySelector('#preview');
      document.documentElement.dataset.theme='stackedit';preview.innerHTML='<h1>Offline file export</h1><p>Runs without a server.</p>';
      const html=await LocalWikiPreviewExport.build(preview,{format:'pdf'});
      if(html.split('data:font/woff;base64,').length-1!==6)throw new Error('Bundled fonts were lost on file://');
      const measure=el=>{const range=el.ownerDocument.createRange();range.selectNodeContents(el);return range.getBoundingClientRect().width;};
      const originalWidth=measure(preview.querySelector('h1'));
      const probe=document.createElement('iframe');probe.style.cssText='position:fixed;left:-300vw;width:1200px';document.body.append(probe);
      probe.contentDocument.open();probe.contentDocument.write(html);probe.contentDocument.close();
      await Promise.all([...probe.contentDocument.fonts].map(face=>face.load()));
      const exportedWidth=measure(probe.contentDocument.querySelector('h1'));probe.remove();
      if(Math.abs(originalWidth-exportedWidth)>.1)throw new Error('Export selected a different font face on file://');
      const bytes=await LocalWikiPdfWriter.build(html);
      let rejected=false;
      try{await LocalWikiPdfWriter.build(html.replace('</main>',
        '<section class="wiki-export-original-pdf" data-pdf="data:application/pdf;base64,YmFk"></section></main>'));}
      catch(error){rejected=/unreadable/.test(error.message);}
      return {signature:String.fromCharCode(...bytes.slice(0,4)),length:bytes.length,rejected};
    }""")
    assert local['signature']=='%PDF' and local['length']>3000 and local['rejected'], local
    assert not errors, errors
    print('PASS: offline PDF themes, chosen font sizes, original mixed PDF pages, rotation, blank page and internal links', {key: len(value['pages']) for key,value in results.items()})
    browser.close()
