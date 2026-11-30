"""Exercise plugin installation/API lifecycle and exports through the actual file:// app."""
from pathlib import Path
from urllib.parse import unquote,urlsplit
from base64 import b64decode
import io,json,zipfile,re
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
catalog=[json.loads((ROOT/f'assets/plugins/{name}/plugin.json').read_text()) for name in ['note-tools','reading-info']]
catalog.append({'id':'broken-example','name':'Broken example','version':'1.0.0','apiVersion':1,'entry':'plugin.js','permissions':[]})

with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1560,'height':1000});page.set_default_timeout(30000)
    requests=[];external=[];errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    def serve(route):
        url=route.request.url;requests.append(url)
        if url.startswith(('http:','https:')):external.append(url);route.abort();return
        if url.endswith('/assets/plugins/registry.js'):
            route.fulfill(content_type='application/javascript',body='window.LocalWikiPluginCatalog='+json.dumps(catalog)+';');return
        if '/broken-example/plugin.js' in url:route.abort();return
        if url.endswith('/plugin.js') and '/assets/plugins/' in url:
            plugin=unquote(urlsplit(url).path).split('/')[-2]
            code=(ROOT/f'assets/plugins/{plugin}/plugin.js').read_text(encoding='utf-8')
            code=code.replace('activate(api){',"activate(api){window.testPluginAPIs=window.testPluginAPIs||{};window.testPluginAPIs[api.id]=api;",1)
            route.fulfill(content_type='application/javascript',body=code);return
        route.continue_()
    page.route('**/*',serve);page.goto((ROOT/'index.html').as_uri())
    page.wait_for_function('window.LocalWikiDebug?.pluginHost')
    assert not any('/assets/plugins/' in url and url.endswith('/plugin.js') for url in requests),requests
    assert all(not p['enabled'] for p in page.evaluate('LocalWikiDebug.pluginHost.list()'))
    page.evaluate("""()=>{
      const file=(name,body)=>({kind:'file',name,body,lastModified:1,writes:0,
        async getFile(){return new File([this.body],this.name,{type:'text/markdown',lastModified:this.lastModified})},
        async createWritable(){let content;return {write:async text=>content=text,close:async()=>{this.body=content;this.lastModified++;this.writes++},abort:async()=>{}}}});
      const root={kind:'directory',name:'Plugin wiki',entries:new Map(),async *values(){yield* this.entries.values()},async getFileHandle(name){return this.entries.get(name)}};
      root.entries.set('index.md',file('index.md','# First\\n\\nAlpha beta gamma.'));
      root.entries.set('Other.md',file('Other.md','# Other\\n\\nA much longer second note with several more words for the reader.'));
      window.pluginWiki=root;window.showDirectoryPicker=async()=>root;
    }""")
    page.locator('#open-folder').click();page.wait_for_function("document.querySelector('#filename').textContent==='index.md'")
    page.locator('#plugins-toggle').click();page.get_by_role('menuitem',name='Manage plugins…').click()
    assert page.locator('.plugin-enable').first.evaluate("el=>{const a=el.querySelector('input').getBoundingClientRect(),b=el.querySelector('strong').getBoundingClientRect();return a.width<25&&Math.abs(a.y+a.height/2-b.y-b.height/2)<3}")
    page.get_by_role('checkbox',name='Enable Note tools').check()
    page.wait_for_function("LocalWikiDebug.pluginHost.list().find(p=>p.id==='note-tools').status==='enabled'")
    page.get_by_role('checkbox',name='Enable Reading info').check()
    page.wait_for_function("document.querySelector('#preview .plugin-reading-info')")
    prefix=page.locator('[data-plugin-field="note-tools:prefix"]');prefix.fill('Stamp: ');prefix.dispatch_event('change')
    page.get_by_role('checkbox',name='Enable Broken example').check()
    page.wait_for_function("LocalWikiDebug.pluginHost.list().find(p=>p.id==='broken-example').status==='error'")
    assert page.locator('[data-plugin-id="broken-example"] .plugin-error').is_visible()
    assert page.locator('#preview .plugin-reading-info').count()==1
    page.locator('[data-plugins-close]').click()
    page.evaluate("LocalWikiDebug.editor.cm.setSelection({line:2,ch:0},{line:2,ch:5})")
    page.locator('#plugins-toggle').click();page.get_by_role('menuitem',name='Uppercase selection').click()
    assert 'ALPHA' in page.evaluate('LocalWikiDebug.editor.getValue()')
    page.evaluate('LocalWikiDebug.editor.cm.undo()')
    assert 'Alpha' in page.evaluate('LocalWikiDebug.editor.getValue()')
    history=page.evaluate("""()=>{
      const api=testPluginAPIs['note-tools'],before=LocalWikiDebug.editor.getValue();
      api.editor.replaceText(before+' First command.',api.editor.snapshot());
      api.editor.replaceText(before+' Second command.',api.editor.snapshot());
      LocalWikiDebug.editor.cm.undo();const one=LocalWikiDebug.editor.getValue();
      LocalWikiDebug.editor.cm.undo();return {one,original:LocalWikiDebug.editor.getValue(),before};
    }""")
    assert history['one']==history['before']+' First command.' and history['original']==history['before'],history
    page.locator('#plugins-toggle').click();page.get_by_role('menuitem',name='Insert timestamp').click()
    assert 'Stamp: ' in page.evaluate('LocalWikiDebug.editor.getValue()')
    # Plugin writes use the buffer; normal Save must still refuse an external edit.
    page.evaluate("pluginWiki.entries.get('index.md').body+='\\nExternal change';pluginWiki.entries.get('index.md').lastModified++")
    page.locator('#save').click();page.wait_for_function("document.querySelector('#notice').textContent.includes('blocked')")
    assert 'Stamp: ' in page.evaluate('LocalWikiDebug.editor.getValue()')
    assert page.evaluate("pluginWiki.entries.get('index.md').writes")==0
    guarded=page.evaluate("""()=>{
      const api=testPluginAPIs['note-tools'],snapshot=api.editor.snapshot();
      LocalWikiDebug.editor.cm.replaceRange('New text ',{line:0,ch:0});
      let stale=false,readonly=false,busy=false;
      try{api.editor.replaceText('BAD',snapshot)}catch(e){stale=/changed/.test(e.message)}
      const current=api.editor.snapshot();LocalWikiDebug.editor.cm.setOption('readOnly',true);
      try{api.editor.replaceText('BAD',current)}catch(e){readonly=/writable/.test(e.message)}
      LocalWikiDebug.editor.cm.setOption('readOnly',false);LocalWikiDebug.operations.acquire('plugin-test');
      try{api.editor.replaceText('BAD',current)}catch(e){busy=/writable/.test(e.message)}
      LocalWikiDebug.operations.release('plugin-test');return {stale,readonly,busy};
    }""")
    assert all(guarded.values()),guarded
    page.on('dialog',lambda dialog:dialog.accept())
    page.locator('#read-only-toggle').check();page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#mode').textContent==='Read-only'")
    page.wait_for_function("document.querySelector('#preview .plugin-reading-info')")
    page.locator('#plugins-toggle').click()
    assert page.get_by_role('menuitem',name='Insert timestamp').is_disabled()
    page.keyboard.press('Escape')
    # A paused preview's plugin blocks keep the same rendered snapshot.
    footer=page.locator('#preview .plugin-reading-info').inner_text()
    page.locator('#auto-rerender-toggle').uncheck()
    page.evaluate("LocalWikiDebug.editor.setValue(LocalWikiDebug.editor.getValue()+' many extra unpublished words')")
    page.evaluate("testPluginAPIs['reading-info'].preview.refresh()")
    page.wait_for_timeout(60)
    assert page.locator('#preview .plugin-reading-info').inner_text()==footer
    exported=page.evaluate("async()=>await LocalWikiPreviewExport.build(document.querySelector('#preview'),{title:'Plugin note'})")
    assert 'plugin-reading-info' in exported and 'words' in exported
    probe=browser.new_page();probe.route('http**://**/*',lambda route:route.abort());probe.set_content(exported)
    assert probe.locator('.plugin-reading-info').evaluate("el=>getComputedStyle(el).borderTopStyle==='solid'"),'Plugin CSS was lost on file:// export'
    assert '<script' not in exported.lower()
    page.add_script_tag(url=(ROOT/'vendor/pdfjs/pdf.min.js').as_uri())
    page.add_script_tag(url=(ROOT/'vendor/pdfjs/pdf.worker.min.js').as_uri())
    pdf_text=page.evaluate("""async()=>{
      const html=await LocalWikiPreviewExport.build(document.querySelector('#preview'),{format:'pdf'});
      const bytes=await LocalWikiPdfWriter.build(html);
      const pdf=await pdfjsLib.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true}).promise;
      const first=await pdf.getPage(1);const text=(await first.getTextContent()).items.map(item=>item.str||'').join(' ');
      await pdf.destroy();return text;
    }""")
    assert 'words' in pdf_text and 'min read' in pdf_text,pdf_text
    # Whole-wiki export runs hooks for each source note, not the active note only.
    page.evaluate("""()=>{LocalWikiHtmlExport.download=async blob=>{let binary='';for(const b of new Uint8Array(await blob.arrayBuffer()))binary+=String.fromCharCode(b);window.pluginZip=btoa(binary);};} """)
    page.locator('#preview-export-toggle').click();page.locator('#preview-export-wiki').click();page.wait_for_function('window.pluginZip')
    archive=zipfile.ZipFile(io.BytesIO(b64decode(page.evaluate('window.pluginZip'))))
    assert 'plugin-reading-info' in archive.read('index.html').decode()
    assert 'plugin-reading-info' in archive.read('Other.html').decode()
    count=lambda name:re.search(r'<aside[^>]*class="plugin-reading-info"[^>]*>([^<]+)</aside>',archive.read(name).decode()).group(1)
    assert count('index.html')!=count('Other.html'),[count('index.html'),count('Other.html')]
    page.locator('#plugins-toggle').click();page.get_by_role('menuitem',name='Manage plugins…').click()
    page.get_by_role('checkbox',name='Enable Reading info').uncheck()
    page.wait_for_function("!document.querySelector('#preview .wiki-plugin-block')")
    assert not page.evaluate("[...document.querySelectorAll('link')].some(el=>el.href.endsWith('/reading-info/style.css'))")
    page.get_by_role('checkbox',name='Enable Reading info').check();page.wait_for_function("document.querySelector('#preview .plugin-reading-info')")
    assert page.locator('#preview .plugin-reading-info').count()==1
    page.locator('[data-plugins-close]').click()
    page.reload();page.wait_for_function("LocalWikiDebug.pluginHost.list().filter(p=>p.status==='enabled').length===2")
    assert page.evaluate("testPluginAPIs['note-tools'].settings.get('prefix')")=='Stamp: '
    assert not external,external
    assert not errors,errors
    print('PASS: file:// plugins default disabled, UI commands/settings, failed-plugin isolation, stale/read-only/busy edit guards, Save conflict, lifecycle cleanup, persistence and HTML/whole-wiki exports')
    browser.close()
