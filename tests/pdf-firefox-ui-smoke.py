"""Verify the generated PDF in Firefox's actual built-in PDF.js viewer."""
from pathlib import Path
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

server=ThreadingHTTPServer(('127.0.0.1',0),partial(QuietHandler,directory=str(ROOT)))
Thread(target=server.serve_forever,daemon=True).start()
try:
    with sync_playwright() as pw:
        browser=pw.firefox.launch(headless=True,firefox_user_prefs={'pdfjs.disabled':False,'pdfjs.enableScripting':False})
        page=browser.new_page(viewport={'width':1300,'height':1000});page.set_default_timeout(60000)
        page.goto(f'http://127.0.0.1:{server.server_port}/dist/pdf-qa/stackedit.pdf')
        page.wait_for_function("window.PDFViewerApplication?.pdfDocument&&document.querySelector('.page[data-page-number=\"1\"] .textLayer span')")
        result=page.evaluate("""async()=>{
          const app=PDFViewerApplication,pdf=app.pdfDocument,first=await pdf.getPage(1);
          const annotations=(await first.getAnnotations()).filter(a=>a.dest);
          const layer=document.querySelector('.page[data-page-number="1"]');
          const text=[...layer.querySelectorAll('.textLayer span')].filter(el=>!el.querySelector('span'));
          const czech=text.find(el=>el.textContent.includes('Příliš'));
          if(!czech)throw new Error('Czech note text missing from Firefox text layer.');
          const range=document.createRange();range.selectNodeContents(czech);
          const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
          const selected=selection.toString();selection.removeAllRanges();
          const link=layer.querySelector('[data-annotation-id="'+annotations[0].id+'"] a');
          if(!link)throw new Error('Firefox did not create the internal link.');
          const word=text.find(el=>el.textContent.includes('Go to chapter')),a=link.getBoundingClientRect(),b=word.getBoundingClientRect();
          if(Math.abs(a.top-b.top)>8||b.left<a.left-2||b.right>a.right+2)throw new Error('Firefox link rectangle is offset from its text: '+JSON.stringify({a:a.toJSON(),b:b.toJSON()}));
          const destination=await pdf.getPageIndex(annotations[0].dest[0])+1;
          return {selected,destination,id:annotations[0].id,count:annotations.length};
        }""")
        assert 'Příliš' in result['selected'],result
        assert result['count']==2,result
        page.locator('.page[data-page-number="1"] [data-annotation-id="'+result['id']+'"] a').click()
        page.wait_for_function('(n)=>PDFViewerApplication.page===n',arg=result['destination'])
        print('PASS: native Firefox PDF viewer selects Unicode text, positions link overlays over text, and follows chapter destinations')
        browser.close()
finally:
    server.shutdown();server.server_close()
