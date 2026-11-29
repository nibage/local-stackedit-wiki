const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
function api(){
  const window={},context={window,globalThis:window};
  for(const file of ['file-system','navigation','wiki-html-export'])
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/'+file+'.js'),'utf8'),context);
  return window.LocalWikiHtmlExport;
}
test('wiki links preserve folders, encoded names, aliases and heading fragments',()=>{
  const e=api(),map=e.linkMapper('Folder/Start.md',new Set(['Folder/Start.md','index.md','Notes/Článek.md','One/Duplicate.md','Two/Duplicate.md']),new Set(['Files/data.bin']));
  assert.equal(map('../index.md#Hello%20world'),'../index.html#hello-world');
  assert.equal(map('wiki:'+encodeURIComponent('Článek#Sekce dva')),'../Notes/%C4%8Cl%C3%A1nek.html#sekce-dva');
  assert.equal(map('wiki:'+encodeURIComponent('Duplicate')),null);
  assert.equal(map('../Files/data.bin'),'../Files/data.bin');
  assert.equal(map('https://example.com/a?q=1#x'),'https://example.com/a?q=1#x');
  assert.equal(map('#repeat-1'),'#repeat-1');
  assert.equal(map('javascript:alert(1)'),null);
  assert.equal(map('../../outside.md'),null);
});
test('ZIP paths cannot escape the root; Markdown names retain their hierarchy',()=>{
  const e=api();
  for(const p of ['../bad','/bad','C:/bad','Folder/../bad','a\\b'])assert.equal(e.pathIsSafe(p),false,p);
  assert.equal(e.pathIsSafe('Články/Empty/'),true);
  assert.equal(e.htmlPath('a/b.MARKDOWN'),'a/b.html');
});
test('vendored ZIP and font engines match their pinned provenance',()=>{
  for(const folder of ['fflate','fontkit']){
    const record=JSON.parse(fs.readFileSync(path.join(__dirname,'../vendor',folder,'SOURCE.json')));
    const bytes=fs.readFileSync(path.join(__dirname,'..',record.path));
    assert.equal(crypto.createHash('sha512').update(bytes).digest('base64'),record.sha512);
    assert.ok(record.npm_tarball_integrity.startsWith('sha512-'));
  }
});
