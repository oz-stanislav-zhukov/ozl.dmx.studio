'use strict'
const assert=require('node:assert/strict'), fs=require('node:fs'),path=require('node:path')
const stage=path.resolve(__dirname,'..')
const root=fs.realpathSync(process.argv[2])
const asar=require(path.join(stage,'desktop/node_modules/@electron/asar'))
const fuses=require(path.join(stage,'desktop/node_modules/@electron/fuses'))
async function run(){
 const bundle=path.join(root,'resources/app.asar'), names=asar.listPackage(bundle).map(x=>x.replace(/^[/\\]+/,'')).sort()
 const allowed=['main.cjs','bridge.cjs','policy.cjs','preload.cjs','caption.css','ny27.cjs','ny27-now-playing.cjs','ny27-admin-vault.cjs','ny27-admin-access.cjs','ny27-orders.cjs','ny27-publisher-key.cjs','package.json'].sort()
 assert.deepEqual(names,allowed)
 for(const name of allowed){
  const bytes=asar.extractFile(bundle,name)
  if(name==='package.json'){const pkg=JSON.parse(bytes);assert.equal(pkg.version,'0.6.19');assert.equal(pkg.main,'main.cjs')}
  else assert.deepEqual(bytes,fs.readFileSync(path.join(stage,'desktop',name)))
 }
 const cfg=await fuses.getCurrentFuseWire(path.join(root,'ozl.dmx.studio.exe'))
 assert.equal(cfg.version,'1')
 for(const key of [0,2,3])assert.equal(cfg[key],48)
 for(const key of [4,5])assert.equal(cfg[key],49)
 fs.writeFileSync(path.join(__dirname,'history-fuses.json'),JSON.stringify({runAsNode:false,nodeOptions:false,nodeCliInspect:false,embeddedAsarIntegrity:true,onlyLoadAppFromAsar:true,asarSourceByteEquality:true},null,2))
 console.log('ASAR exact 12-entry allowlist and byte equality verified, Electron fuses OK')
}
run().catch(e=>{console.error(e);process.exitCode=1})
