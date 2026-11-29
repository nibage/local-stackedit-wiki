const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const text = fs.readFileSync(path.join(__dirname, '../src/renderer.js'),'utf8');
const w = {};
vm.runInNewContext(text, { window:w, console }, { filename:'renderer.js' });
const { prepareSource, convertWikiLinks } = w.LocalWikiRender;
test('markdown wiki odkazy včetně aliasu', () => {
  assert.match(convertWikiLinks('[[Python]]'), /\[Python\]\(wiki:Python\)/);
  assert.match(convertWikiLinks('[[Python|Programování]]'), /\[Programování\]\(wiki:Python\)/);
});
test('matematiku chrání před interpretací Markdown syntaxe', () => {
  const r = prepareSource('Rovnice $x_1 + y_2 = 0$ a \\(z_3\\).\n\n$$\na^2+b^2=c^2\n$$');
  assert.equal(r.expressions.length,3);
  assert.ok(r.expressions.some(x => x.formula === '$x_1 + y_2 = 0$'));
  assert.ok(!r.prepared.includes('x_1'));
  assert.equal(r.expressions[2].formula,'$$\na^2+b^2=c^2\n$$');
});
test('neinterpretuje wiki ani math bloky uvnitř fenced code a inline code', () => {
  const r=prepareSource('`$x$ [[Page]]`\n```abc\n[[Page]] $x$\n```\n[[Page]]');
  assert.equal(r.expressions.length,0);
  assert.match(r.prepared, /`\$x\$ \[\[Page\]\]`/);
  assert.match(r.prepared, /```abc\n\[\[Page\]\] \$x\$\n```/);
  assert.match(r.prepared, /\[Page\]\(wiki:Page\)/);
});

test('native math blackboard letters preserve the mathematical Unicode glyphs', () => {
  const local={};
  vm.runInNewContext(text.replace('  global.LocalWikiRender = { render,','  global.LocalWikiRender = { normalizeDoubleStruck, render,'),{window:local,console});
  const nodes=['N','R','Az9','α'].map(textContent=>({textContent,variant:'double-struck',setAttribute(k,v){this.variant=v;}}));
  local.LocalWikiRender.normalizeDoubleStruck({querySelectorAll:()=>nodes});
  assert.equal(nodes[0].textContent,'ℕ');
  assert.equal(nodes[1].textContent,'ℝ');
  assert.equal(nodes[2].textContent,'𝔸𝕫𝟡');
  assert.equal(nodes[0].variant,'normal');
  assert.equal(nodes[3].textContent,'α');
});

test('task mapping matches nested tasks, rejects ambiguous raw lines and retains exact source column',()=>{
  const w={};vm.runInNewContext(text.replace('  global.LocalWikiRender = { render,','  global.LocalWikiRender = { taskLocations, render,'),{window:w,console});
  const task=(raw,checked,tokens=[])=>({task:true,raw,checked,tokens});
  const token={type:'list',items:[task('- [ ] repeat',false,[{type:'list',items:[task('- [x] nested',true)]}]),task('- [ ] repeat',false)]};
  const lines=['- [ ] repeat','  - [x] nested','- [ ] repeat'];
  const result=w.LocalWikiRender.taskLocations(token,lines.join('\n'),0,[0,1,2],lines);
  assert.equal(JSON.stringify(result.map(x=>[x.line,x.ch,x.checked])),JSON.stringify([[0,3,false],[1,5,true],[2,3,false]]));
  assert.equal(w.LocalWikiRender.taskLocations(token,lines.concat('- [ ] literal').join('\n'),0,[0,1,2,3],lines.concat('- [ ] literal')).length,0);
});
