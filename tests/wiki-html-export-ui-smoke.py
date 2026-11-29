"""Whole-wiki ZIP: real UI, recursive conversion, binary copies and file:// navigation."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
from base64 import b64decode
import io, zipfile, tempfile
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parent.parent
def serve(route):
    url=urlsplit(route.request.url)
    if url.scheme=='file': route.continue_(); return
    path=(ROOT/unquote(url.path).lstrip('/')).resolve()
    if url.netloc!='wiki-zip.test' or not path.is_relative_to(ROOT) or not path.is_file(): route.abort(); return
    mime={'.css':'text/css','.js':'application/javascript','.html':'text/html'}.get(path.suffix,'application/octet-stream')
    route.fulfill(content_type=mime,body=path.read_bytes())

with sync_playwright() as pw, tempfile.TemporaryDirectory() as temp:
    browser=pw.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':1500,'height':950})
    page.set_default_timeout(60000);page.route('**/*',serve)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.goto((ROOT/'index.html').as_uri())
    page.evaluate("""() => {
      const files={
        'index.md':'# Wiki\\n\\n## Úvod\\n\\n[Next](Folder/%C4%8Cl%C3%A1nek.md#Sekce%20dva)\\n\\n[[Folder/Článek#Sekce dva|Wiki next]]\\n\\n[Data](Files/data.bin)\\n\\n[[Unique]]',
        'Folder/Článek.md':'# Článek\\n\\n## Sekce dva\\n\\n[Back](../index.md#Úvod)\\n\\n[Self](#Sekce%20dva)\\n\\n[[Unique]]',
        'Other/Unique.markdown':'# Unique\\n\\nOffline destination.',
        'Files/data.bin':new Uint8Array([0,1,2,128,255]),
        '.git/config':'excluded', '.obsidian/settings.json':'excluded'
      };
      const directory=name=>({kind:'directory',name,entries:new Map(),async *values(){yield* this.entries.values()},async getFileHandle(n){return this.entries.get(n)},async getDirectoryHandle(n){return this.entries.get(n)}});
      const root=directory('Wiki');root.entries.set('Empty',directory('Empty'));
      window.fixtureFiles=files;
      for(const [path,body] of Object.entries(files)){
        const parts=path.split('/');let dir=root;
        for(const part of parts.slice(0,-1)){if(!dir.entries.has(part))dir.entries.set(part,directory(part));dir=dir.entries.get(part);}
        const name=parts.at(-1);dir.entries.set(name,{kind:'file',name,async getFile(){return new File([body],name,{lastModified:1})},async createWritable(){throw new Error('Export must not write to source');}});
      }
      window.showDirectoryPicker=async()=>root;
      window.LocalWikiHtmlExport.download=async(blob,name)=>{let binary='';for(const b of new Uint8Array(await blob.arrayBuffer()))binary+=String.fromCharCode(b);window.exportedZip={data:btoa(binary),name};};
    }""")
    page.locator('#read-only-toggle').check();page.locator('#open-folder').click()
    page.wait_for_function("document.querySelector('#filename').textContent==='index.md'")
    page.evaluate("LocalWikiDebug.editor.setValue(LocalWikiDebug.editor.getValue()+'\\n\\nUnsaved export text.')")
    page.locator('#preview-export-toggle').click();page.locator('#preview-export-wiki').click()
    page.wait_for_function('window.exportedZip')
    result=page.evaluate('window.exportedZip')
    archive=zipfile.ZipFile(io.BytesIO(b64decode(result['data'])))
    names=set(archive.namelist())
    assert {'index.html','Folder/Článek.html','Other/Unique.html','Files/data.bin','Empty/','_wiki-export/fonts.css'}<=names,names
    assert not any(name.endswith(('.md','.markdown')) or name.startswith(('.git/','.obsidian/')) for name in names),names
    assert archive.read('Files/data.bin')==bytes([0,1,2,128,255])
    index=archive.read('index.html').decode();child=archive.read('Folder/Článek.html').decode()
    assert 'Unsaved export text.' in index and 'data:font/woff' not in index
    assert 'Folder/%C4%8Cl%C3%A1nek.html#sekce-dva' in index,index[-4000:]
    assert '../index.html#uvod' in child and 'id="sekce-dva"' in child
    assert '../Other/Unique.html' in child
    assert page.locator('#filename').text_content()=='index.md'
    assert page.evaluate('LocalWikiDebug.editor.getValue().includes("Unsaved export text.")')
    assert not page.evaluate('LocalWikiDebug.operations.isBusy()')
    archive.extractall(temp)
    exported=browser.new_page();exported.route('http**://**/*',lambda route:route.abort())
    exported.goto((Path(temp)/'index.html').as_uri())
    exported.get_by_role('link',name='Next',exact=True).click()
    assert unquote(exported.url).endswith('/Folder/Článek.html#sekce-dva'),exported.url
    assert exported.locator('#sekce-dva').count()==1
    exported.get_by_role('link',name='Back',exact=True).click()
    assert exported.url.endswith('/index.html#uvod'),exported.url
    assert not errors,errors
    # Conflicts must fail before a partial ZIP can be downloaded.
    conflict=page.evaluate("""async()=>{try{await LocalWikiHtmlExport.build({entries:[{path:'a.md'},{path:'a.html'}],renderNote:()=>''});return false;}catch(e){return /overwrite/.test(e.message);}}""")
    assert conflict
    print('PASS: whole-wiki ZIP, read-only source preservation, Unicode folders/links, anchors, binary attachments and offline file navigation')
    browser.close()
