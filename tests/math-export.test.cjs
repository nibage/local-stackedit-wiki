const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
test('offline KaTeX script/styles match verified package provenance and contain every font',()=>{
  const record=JSON.parse(fs.readFileSync(path.join(root,'vendor/katex/SOURCE.json')));
  for(const [file,hash] of [[record.path,record.sha512],[record.styles_path,record.styles_sha512]])
    assert.equal(crypto.createHash('sha512').update(fs.readFileSync(path.join(root,file))).digest('base64'),hash);
  const window={};vm.runInNewContext(fs.readFileSync(path.join(root,record.styles_path),'utf8'),{window});
  const css=window.LocalWikiMathStyles;
  const fonts=[...css.matchAll(/data:font\/woff2;base64,([A-Za-z0-9+/=]+)/g)];
  assert.equal(fonts.length,20);assert.equal(css.split('{').length,css.split('}').length);
  for(const face of fonts)assert.equal(Buffer.from(face[1],'base64').subarray(0,4).toString(),'wOF2');
  assert.ok(!/url\((?!data:)/.test(css));assert.ok(record.npm_tarball_integrity.startsWith('sha512-'));
});
test('math export reads original TeX and display mode instead of flattened MathML text',()=>{
  const window={};vm.runInNewContext(fs.readFileSync(path.join(root,'src/math-export.js'),'utf8'),{window,document:{currentScript:{src:'file:///wiki/src/math-export.js'}}});
  const e=window.LocalWikiMathExport.expression;
  const native={querySelector:()=>({type:'math/tex; mode=display',textContent:'\\frac{1}{2}'}),textContent:'1 2'};
  assert.equal(e(native).tex,'\\frac{1}{2}');assert.equal(e(native).display,true);
  const raw={querySelector:()=>null,textContent:'$x_1$'};
  assert.equal(e(raw).tex,'x_1');assert.equal(e(raw).display,false);
});
