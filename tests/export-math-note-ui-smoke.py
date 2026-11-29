"""Shared live and exported KaTeX; YAML/table/media regressions."""
from pathlib import Path
from base64 import b64decode
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parent.parent
OUT=ROOT/'dist/math-qa';OUT.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1600,'height':1000});page.set_default_timeout(60000)
    network=[];page.route('http**://**/*',lambda r:(network.append(r.request.url),r.abort()))
    page.goto((ROOT/'index.html').as_uri())
    note='---\nstatus: in-progress\ncategory: example\npriority: 3\n---\n# Export regression\n\nInline $E=mc^2$ and $x_1+y_2=3$.\n\n$$\n\\int_0^1 x^2\\,dx=\\frac{1}{3}\n$$\n\n```yaml\nstatus: in-progress\ncategory: example\npriority: 3\n```\n\n| Name | Value |\n| --- | --- |\n'+''.join(f'| ROW-{i:02d} | A readable table cell. |\n' for i in range(40))+'\n```mermaid\ngraph TD\nA[Note] --> B{Open it?}\n```\n\n```mermaid\nsequenceDiagram\nparticipant A as User\nparticipant B as Wiki\nA->>B: Open a document\n```'
    page.evaluate("""note=>{
      document.documentElement.dataset.theme='stackedit';
      LocalWikiRender.render(note,document.querySelector('#preview'));
      document.querySelector('#preview details').open=true;
    }""",note)
    page.wait_for_function("document.querySelector('#preview .katex-html')&&document.querySelectorAll('#preview .visualization svg').length===2")
    page.evaluate('async()=>{await document.fonts.ready;}')
    assert page.locator('#preview .katex-html').count()==3
    assert page.evaluate("!window.MathJax")
    measure="""root=>{
      const display=root.querySelector('.katex-display');
      const art=display.querySelector('.katex-html .base').getBoundingClientRect();
      return art.left-display.getBoundingClientRect().left;
    }"""
    page.evaluate("()=>document.documentElement.dataset.centered='true'")
    assert page.locator('#preview').evaluate(measure)>20
    page.evaluate("()=>document.documentElement.dataset.centered='false'")
    assert abs(page.locator('#preview').evaluate(measure))<3
    left_html=page.evaluate("async()=>await LocalWikiPreviewExport.build(document.querySelector('#preview'),{title:'Left aligned math'})")
    left_pdf_html=page.evaluate("async()=>await LocalWikiPreviewExport.build(document.querySelector('#preview'),{format:'pdf'})")
    page.evaluate("()=>document.documentElement.dataset.centered='true'")
    typography=page.evaluate("""()=>{
      const style=el=>{const c=getComputedStyle(el);return [c.fontFamily,c.fontSize,c.lineHeight,c.fontWeight]};
      return {yaml:style(document.querySelector('#preview .obsidian-properties pre')),code:style(document.querySelector('#preview pre>code')),
        actors:[...document.querySelectorAll('#preview text.actor')].map(style)};
    }""")
    assert typography['yaml']==typography['code'],typography
    assert all(actor[1]=='18px' and actor[3]=='700' and 'trebuchet' in actor[0] for actor in typography['actors']),typography
    page.evaluate("""()=>{
      const table=document.querySelector('#preview table');table.style.cssText='height:84px;max-height:84px;overflow:auto';table.scrollTop=120;
      const frame=document.createElement('div');frame.className='wiki-attachment-embed';
      const label=document.createElement('span');label.className='attachment-label';label.textContent='Attachments/icon.svg';
      const img=document.createElement('img');img.width=120;img.height=60;
      img.src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="blue"/></svg>');
      frame.append(label,img);document.querySelector('#preview').append(frame);
    }""")
    html=page.evaluate("async()=>await LocalWikiPreviewExport.build(document.querySelector('#preview'),{title:'Regression.md'})")
    (OUT/'regression.html').write_text(html,encoding='utf-8')
    target=browser.new_page(viewport={'width':1300,'height':1000})
    target.route('http**://**/*',lambda r:(network.append(r.request.url),r.abort()))
    target.set_content(html,wait_until='load')
    target.evaluate('async()=>{await document.fonts.ready}')
    geometry=target.evaluate("""()=>{
      const table=document.querySelector('table'),last=table.querySelector('tbody tr:last-child'),math=document.querySelector('.katex-display');
      const rect=el=>el.getBoundingClientRect().toJSON();
      return {table:rect(table),last:rect(last),scroll:table.scrollHeight,client:table.clientHeight,
        math:rect(math.querySelector('.katex-html')),semantic:rect(math.querySelector('.katex-mathml')),
        font:getComputedStyle(math.querySelector('.mord.mathnormal')).fontFamily,
        faces:[...document.fonts].filter(f=>f.family.includes('KaTeX')).length,
        labels:document.querySelectorAll('.attachment-label,.wiki-export-attachment-label').length};
    }""")
    assert geometry['faces']==20 and 'KaTeX' in geometry['font'],geometry
    assert geometry['semantic']['width']<=1 and geometry['math']['width']>50 and geometry['math']['height']>25,geometry
    assert geometry['scroll']<=geometry['client']+1 and geometry['last']['bottom']<=geometry['table']['bottom']+1,geometry
    assert geometry['labels']==0,geometry
    assert target.locator('.katex-error').count()==0
    target.locator('.wiki-export-math[data-math-display="true"]').screenshot(path=str(OUT/'math-html.png'))
    result=page.evaluate("""async()=>{
      const html=await LocalWikiPreviewExport.build(document.querySelector('#preview'),{format:'pdf'});
      const bytes=await LocalWikiPdfWriter.build(html);let binary='';for(const b of bytes)binary+=String.fromCharCode(b);return btoa(binary);
    }""")
    (OUT/'regression.pdf').write_bytes(b64decode(result))
    for left in (left_html,left_pdf_html):
        target.set_content(left,wait_until='load')
        target.evaluate('async()=>{await document.fonts.ready}')
        assert target.locator('.wiki-export-preview').get_attribute('data-centered')=='false'
        assert abs(target.locator('.wiki-export-preview').evaluate(measure))<3
    firefox=pw.firefox.launch(headless=True)
    ff=firefox.new_page();ff.route('http**://**/*',lambda r:(network.append(r.request.url),r.abort()))
    ff.set_content(html,wait_until='load');ff.evaluate('async()=>{await document.fonts.ready}')
    assert ff.locator('.katex-html').count()==3
    assert ff.locator('.katex-display .katex-mathml').evaluate('(el)=>el.getBoundingClientRect().width<=1')
    assert ff.locator('.katex-display .katex-html').evaluate('(el)=>el.getBoundingClientRect().height>25')
    assert not network,network
    print('PASS: offline KaTeX in Chromium/Firefox, matching YAML typography, full scroll-free table, hidden attachment paths and bold sequence actors')
    firefox.close()
    browser.close()
