"""Chromium smoke: StackEdit reading mode and complete offline Markdown/asset toolbar."""
from pathlib import Path
from urllib.parse import urlsplit,unquote
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
def serve(route):
    uri=urlsplit(route.request.url)
    path=(ROOT/unquote(uri.path).lstrip('/')).resolve()
    if uri.netloc!='wiki-stackedit-mode.test' or not path.is_relative_to(ROOT) or not path.is_file():
        route.fulfill(status=404,body='Not found');return
    mime='text/css' if path.suffix=='.css' else 'application/javascript' if path.suffix=='.js' else 'text/html'
    route.fulfill(status=200,content_type=mime,body=path.read_bytes())

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1480,'height':950})
    page.set_default_timeout(16000)
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.route('**/*',serve)
    html=(ROOT/'index.html').read_text(encoding='utf-8').replace(
        '<head>','<head><base href="https://wiki-stackedit-mode.test/">',1)
    page.set_content(html,wait_until='load')
    page.evaluate("""() => {
      function file(name,body){return {kind:'file',name,body,lastModified:100,
        async getFile(){return new File([this.body],name,{lastModified:this.lastModified})},
        async createWritable(){let next;return{
          write:async value=>{next=value},
          close:async()=>{this.body=next;this.lastModified++},
          abort:async()=>{}
        }}};
      }
      const names=[
        file('Note.md','# Heading\\n\\nThis is a readable page.\\n\\n> Ordinary quotation.\\n\\n> [!NOTE] Note\\n> Example note.\\n\\n> [!WARNING]- Warning\\n> Hidden warning.\\n\\n> [!TIP] Tip\\n> Example tip.'),
        file('photo.png','PNG'),
        file('movie.mp4','MP4'),
        file('sound.wav','WAV'),
        file('paper.pdf','PDF'),
        file('board.canvas','{"nodes":[],"edges":[]}'),
        file('example.base','views:\\n  - type: table\\n    name: All'),
        file('flow.drawio','<mxfile><diagram/></mxfile>')
      ];
      const entries=new Map(names.map(f=>[f.name,f]));
      window.mockWiki={kind:'directory',name:'Wiki',entries,
        async *values(){yield* entries.values()},
        async getFileHandle(name){return entries.get(name)}
      };
      window.showDirectoryPicker=async()=>window.mockWiki;
    }""")
    assert page.locator('#theme-select option[value="stackedit"]').count()==1
    page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#root-name').textContent==='Wiki'")
    page.locator('.tree-row[aria-label="Note.md"]').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='Note.md'")
    page.locator('#theme-select').select_option('stackedit')
    assert page.locator('html').get_attribute('data-theme')=='stackedit'
    assert page.locator('#preview').evaluate('(el)=>getComputedStyle(el).fontSize')=='18px'
    assert page.locator('.edit-pane .CodeMirror').evaluate('(el)=>getComputedStyle(el).fontSize')=='18px'
    page.wait_for_function("document.querySelectorAll('#preview .obsidian-callout').length===3")
    assert page.locator('#preview').evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(243, 243, 243)'
    quote_style="el=>{const s=getComputedStyle(el);return [s.backgroundColor,s.color,s.borderLeftColor,s.borderLeftWidth,s.borderRadius,s.fontSize]}"
    expected=['rgba(0, 0, 0, 0)','rgb(121, 121, 121)','rgb(218, 218, 218)','5px','0px','18px']
    for box in page.locator('#preview :is(blockquote,.obsidian-callout)').all():
        assert box.evaluate(quote_style)==expected,box.evaluate(quote_style)
    warning=page.locator('#preview details.obsidian-callout--warning')
    assert not warning.evaluate('(el)=>el.open')
    warning.locator('summary').click()
    assert warning.evaluate('(el)=>el.open')
    warning.locator('summary').click()
    assert not warning.evaluate('(el)=>el.open')
    # The current-theme HTML export retains the same paper and neutral notes.
    exported=page.evaluate("() => window.LocalWikiPreviewExport.build(document.querySelector('#preview'),{theme:'current'})")
    standalone=browser.new_page(viewport={'width':1480,'height':950})
    standalone.set_content(exported,wait_until='load')
    assert standalone.locator('main').evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(243, 243, 243)'
    for box in standalone.locator('main :is(blockquote,.obsidian-callout)').all():
        assert box.evaluate(quote_style)==expected,box.evaluate(quote_style)
    standalone.close()
    assert page.locator('.format-toolbar').evaluate('(el)=>getComputedStyle(el).flexWrap')=='nowrap'
    assert page.locator('.format-toolbar').evaluate('(el)=>el.scrollHeight')<=40
    assert page.locator('.format-toolbar button[data-asset-kind]').count()==7
    page.locator('#theme-select').select_option('dark')
    assert page.locator('html').get_attribute('data-theme')=='dark'
    assert page.locator('#preview .obsidian-callout--warning').evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(77, 59, 30)'
    page.locator('#theme-select').select_option('light')
    assert page.locator('#preview .obsidian-callout--warning').evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(255, 248, 229)'
    page.locator('#theme-select').select_option('stackedit')

    # Source syntax highlighting follows the StackEdit screenshot:
    # markers remain visible, the text carries the formatting.
    page.locator('#view-edit').click()
    source='# Synchronization\n\n## Delete a file\n\nClick the **Remove** button, *italic*, ~~deleted~~ and `code`.\n\n> Quoted text\n\n[Link](https://example.org)'
    page.evaluate("value=>window.LocalWikiDebug.editor.cm.setValue(value)",source)
    cm=page.locator('.edit-pane .CodeMirror')
    cm.locator('.cm-formatting-strong').first.wait_for()
    style="el=>{const s=getComputedStyle(el);return [s.color,s.fontWeight,s.fontStyle,s.textDecorationLine]}"
    for marker_type in ('strong','header','em','strikethrough','quote','code','link'):
        token=cm.locator('.cm-formatting-'+marker_type).first
        assert token.evaluate(style)==['rgb(181, 181, 181)','400','normal','none'],marker_type
    assert cm.locator('.cm-strong:not(.cm-formatting)',has_text='Remove').evaluate(style)[:2]==['rgb(51, 51, 51)','700']
    assert cm.locator('.cm-em:not(.cm-formatting)').first.evaluate(style)[2]=='italic'
    inline_code=cm.locator('.cm-comment:not(.cm-formatting)',has_text='code').first
    assert inline_code.evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(238, 238, 238)'
    assert cm.locator('.cm-formatting-code').first.evaluate('(el)=>getComputedStyle(el).backgroundColor')=='rgb(238, 238, 238)'
    assert cm.locator('.cm-strikethrough:not(.cm-formatting)').first.evaluate(style)[3]=='line-through'
    assert cm.locator('.cm-header-1:not(.cm-formatting)').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='36px'
    assert cm.locator('.cm-header-2:not(.cm-formatting)').first.evaluate('(el)=>getComputedStyle(el).fontSize')=='27px'
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')==source
    page.locator('#theme-select').select_option('dark')
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getOption("mode")')=='gfm'
    page.locator('#theme-select').select_option('stackedit')
    assert page.evaluate('window.LocalWikiDebug.editor.cm.getOption("mode").highlightFormatting') is True
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')==source
    # A link token may also be a list or quote token; all link text
    # and destinations must use the same blue even in those contexts.
    link_source='- [List link](#Heading)\\n- [[Wiki link]]\\n\\n> [Quoted link](Note.md)\\n\\n[Plain link](https://example.org)'
    page.evaluate("value=>window.LocalWikiDebug.editor.cm.setValue(value)",link_source)
    for label in ('List link','Wiki link','Quoted link','Plain link'):
        token=cm.locator('.cm-link:not(.cm-formatting)',has_text=label).first
        assert token.evaluate('(el)=>getComputedStyle(el).color')=='rgb(12, 147, 228)',label
    assert cm.locator('.cm-url:not(.cm-formatting)').count()>0
    for url in cm.locator('.cm-url:not(.cm-formatting)').all():
        assert url.evaluate('(el)=>getComputedStyle(el).color')=='rgb(12, 147, 228)'
    # Tables use a single monospaced font; body prose retains Lato.
    table_source='Ordinary prose\n\n| Wide | **Name** |\n| ---- | -------- |\n| iii  | `code`   |\n\nAfter table'
    page.evaluate("value=>window.LocalWikiDebug.editor.cm.setValue(value)",table_source)
    rows=cm.locator('pre.wiki-source-table')
    rows.first.wait_for()
    assert rows.count()==3
    for line in rows.all():
        assert 'Roboto Mono' in line.evaluate('(el)=>getComputedStyle(el).fontFamily')
        assert line.evaluate('(el)=>getComputedStyle(el).fontSize')=='18px'
        assert line.evaluate("(el)=>[...el.querySelectorAll('span')].every(s=>{const c=getComputedStyle(s);return c.fontSize==='18px'&&c.fontWeight==='400'&&c.fontFamily.includes('Roboto Mono')})")
    assert 'Lato' in cm.locator('pre.CodeMirror-line',has_text='Ordinary prose').evaluate('(el)=>getComputedStyle(el).fontFamily')
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')==table_source
    page.locator('#theme-select').select_option('dark')
    assert rows.count()==0
    page.locator('#theme-select').select_option('stackedit')
    rows.first.wait_for()
    assert rows.count()==3
    page.locator('#view-split').click()

    page.evaluate("""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.setValue('Line one\\nLine two');
      cm.setSelection({line:0,ch:0},{line:1,ch:8});
    }""")
    page.locator('[data-format="ordered"]').click()
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')=='1. Line one\n2. Line two'
    page.evaluate("""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.setValue('Item');
      cm.setCursor({line:0,ch:0});
    }""")
    page.locator('[data-format="checklist"]').click()
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')=='- [ ] Item'
    page.locator('[data-format="quote"]').click()
    assert '> ' in page.evaluate('window.LocalWikiDebug.editor.getValue()')
    page.evaluate("""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.setValue('word');
      cm.setSelection({line:0,ch:0},{line:0,ch:4});
    }""")
    page.locator('[data-format="strike"]').click()
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')=='~~word~~'
    page.evaluate("""() => {
      const cm=window.LocalWikiDebug.editor.cm;cm.setValue('');cm.setCursor({line:0,ch:0});
    }""")
    page.locator('[data-format="table"]').click()
    assert '| Column 1 | Column 2 |' in page.evaluate('window.LocalWikiDebug.editor.getValue()')
    page.locator('[data-format="code-block"]').click()
    assert '\u0060\u0060\u0060text' in page.evaluate('window.LocalWikiDebug.editor.getValue()')
    page.locator('[data-format="mermaid"]').click()
    assert 'graph TD' in page.evaluate('window.LocalWikiDebug.editor.getValue()')
    page.locator('[data-format="abc"]').click()
    assert 'T:New tune' in page.evaluate('window.LocalWikiDebug.editor.getValue()')
    page.evaluate("""() => {
      const cm=window.LocalWikiDebug.editor.cm;
      cm.setValue('E=mc^2');
      cm.setSelection({line:0,ch:0},{line:0,ch:6});
    }""")
    page.locator('[data-format="math"]').click()
    assert page.evaluate('window.LocalWikiDebug.editor.getValue()')=='$E=mc^2$'

    for kind,filename in [('image','photo.png'),('video','movie.mp4'),('audio','sound.wav'),
                          ('pdf','paper.pdf'),('canvas','board.canvas'),('base','example.base'),
                          ('drawio','flow.drawio')]:
        page.locator(f'.format-toolbar button[data-asset-kind="{kind}"]').click()
        assert page.locator('#toolbar-asset-dialog').is_visible(),kind
        assert page.locator('#toolbar-asset-results button').count()==1,kind
        assert page.locator('#toolbar-asset-results button').inner_text()==filename
        page.locator('#toolbar-asset-results button').click()
        assert not page.locator('#toolbar-asset-dialog').is_visible()
        source=page.evaluate('window.LocalWikiDebug.editor.getValue()')
        if kind=='image':assert '![photo](photo.png)' in source,source
        else:assert '![[{}]]'.format(filename) in source,source
    page.locator('.format-toolbar button[data-asset-kind="audio"]').click()
    page.locator('#toolbar-asset-search').fill('nonexistent')
    assert page.locator('#toolbar-asset-results button').count()==0
    assert 'No matching' in page.locator('#toolbar-asset-results').inner_text()
    page.locator('#toolbar-asset-close').click()
    assert not errors,errors
    print('PASS: StackEdit theme, single-row toolbar, Markdown formatting and seven safe attachment pickers')
    browser.close()
