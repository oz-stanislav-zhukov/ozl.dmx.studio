'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const ts = require(path.join(root, 'web', 'node_modules', 'typescript'));

function load(file, hook) {
  const source = fs.readFileSync(file, 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022}
  }).outputText;
  const module = {exports:{}};
  function requireLocal(name) { assert.equal(name,'./engineCover'); assert.ok(hook); return hook; }
  new Function('require','module','exports',code)(requireLocal,module,module.exports);
  return module.exports;
}
const before = load(path.join(__dirname,'preimage-cover.ts'));
const beforeBadge = load(path.join(__dirname,'preimage-badge.ts'), before);
const after = load(path.join(root,'web/src/services/engineCover.ts'));
const afterBadge = load(path.join(root,'web/src/services/engineKeyInk.ts'), after);
// Color families documented by the user photo, not sampled/claimed native RGB.
const references = {
  '2A':[164,178], '3A':[72,89], '3B':[83,101], '5A':[14,32],
  '5B':[16,30], '8A':[254,283], '10A':[194,210], '10B':[216,237],
};
const families = [];
for(let n=1;n<=12;n++) for(const a of ['A','B']){
  const key=n+a;
  const prev=before.coverPalette(key,'sample track');
  const next=after.coverPalette(key,'sample track');
  const badge=afterBadge.engineKeyInk(key);
  assert.equal(badge,beforeBadge.engineKeyInk(key),'existing drawing of badge changed for '+key);
  assert.equal(next.pattern,prev.pattern,'pattern '+key);
  assert.equal(next.angle,prev.angle,'title texture '+key);
  assert.equal(next.camelot,key);
  assert.equal(badge,next.light,'not one data source '+key);
  if(!references[key]) assert.deepEqual(next,prev,'unverified key made up or changed: '+key);
  else{
    const [lo,hi]=references[key], h=color=>Number(/^hsl\((\d+(?:\.\d+)?) /.exec(color)?.[1]);
    assert.ok(h(next.color)>=lo&&h(next.color)<=hi,'wrong middle hue '+key);
    assert.equal(h(next.color),h(next.shade),'dark shade switched hue '+key);
    families.push([key,h(next.color)]);
  }
}
for(const unknown of [undefined,null,'','C# minor','0A','05A','13B','8C','5а','url(https://dummy.invalid)']){
  assert.deepEqual(after.coverPalette(unknown),before.coverPalette(null));
  assert.equal(afterBadge.engineKeyInk(unknown),undefined);
}
for(const key of Object.keys(references)){
  const a=after.coverPalette(' '+key.toLowerCase()+' ','alpha one'), b=after.coverPalette(key,'alpha two');
  assert.equal(a.camelot,key);
  assert.equal(a.light,b.light);assert.equal(a.color,b.color);assert.equal(a.shade,b.shade);
  assert.equal(a.pattern,b.pattern);assert.equal(a.angle,after.coverPalette(key,'alpha one').angle);
}
assert.match(before.coverPalette('10A').color,/^hsl\(250 /);
assert.notEqual(after.coverPalette('10A').color,after.coverPalette('10B').color);
assert.ok(new Set(Object.keys(references).map(k=>after.coverPalette(k).color)).size===Object.keys(references).length);
console.log('PASS 24 keys: eight previously established badge families shared with gradient; other 16 palettes byte-identical; raw unknown neutral; no pattern/angle or badge ink changes.');
console.log(JSON.stringify(families));
