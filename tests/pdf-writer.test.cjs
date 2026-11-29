'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
function api(){
  const window={};
  vm.runInNewContext(fs.readFileSync(path.join(root,'src/pdf-export.js'),'utf8'),{
    window,document:{currentScript:{src:'file:///wiki/src/pdf-export.js'}}
  });return window.LocalWikiPdfWriter;
}
test('pagination breaks between adjacent rows without retreating through earlier rows',()=>{
  const writer=api();
  assert.equal(writer.chooseCut(0,100,[[0,20],[20,50],[50,110]]),50);
  assert.equal(writer.chooseCut(50,100,[[0,20],[20,50],[50,110]]),100);
  assert.equal(writer.chooseCut(0,120,[[0,20],[20,50],[50,110]]),120);
  assert.equal(writer.chooseCut(0,100,[[70,90],[70,115]]),70);
});
test('the bundled PDF writer matches its versioned provenance',()=>{
  const record=JSON.parse(fs.readFileSync(path.join(root,'vendor/pdf-lib/SOURCE.json'),'utf8'));
  assert.equal(record.version,'1.17.1');
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,record.path))).digest('hex'),record.sha256);
  assert.ok(fs.existsSync(path.join(root,'vendor/pdf-lib/LICENSE.md')));
});
test('all six StackEdit WOFF font faces are embedded for offline export',()=>{
  const css=fs.readFileSync(path.join(root,'assets/stackedit-fonts.css'),'utf8');
  const faces=[...css.matchAll(/data:font\/woff;base64,([A-Za-z0-9+/=]+)/g)];
  assert.equal(faces.length,6);
  for(const face of faces){const bytes=Buffer.from(face[1],'base64');assert.equal(bytes.subarray(0,4).toString(),'wOFF');assert.ok(bytes.length>19000);}
});
