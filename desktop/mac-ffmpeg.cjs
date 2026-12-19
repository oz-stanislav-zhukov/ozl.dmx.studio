'use strict'
// Build-time only. Pack one verified native CLI outside app.asar per target.
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const version='9.0.2'
const builds={
  arm64:{
    integrity:'PhoVSG3pUti6ZlCcftQjfnrqkIt8TIfjuvj7N3yrTe0HucA7K/tEVGfRfDdnQ+YsiekvKdpfh2a3/9bepuCcvw==',
    sha:'2e11c6f90993cdb79fff84d3f90044d28316b310e75b3e030cfc9a54f2c9d384',cpu:0x100000c
  },
  x64:{
    integrity:'8iBwGbha0ewEF7dtWyrjXmi/V+PiR2srVLA57C0N+hsRhkk1+lA7quVW8cdemHOjp3clgICJS/r0+NToK1B3Ow==',
    sha:'b25689cf2211c0582d317e849912769a1f1c93904fe102c485b5364a425633d1',cpu:0x1000007
  }
}
function archive(arch,cache) {
  if(!Object.hasOwn(builds,arch)) throw Error('Unknown FFmpeg architecture')
  const name='seankit-ffmpeg-darwin-'+arch+'-'+version+'.tgz'
  const bundled=path.join(__dirname,'vendor',name)
  const file=fs.existsSync(bundled)?bundled:path.join(cache,name)
  if(!fs.existsSync(file)) {
    fs.mkdirSync(cache,{recursive:true})
    const windows=process.platform==='win32'
    const args=['pack','--ignore-scripts','--silent','@seankit/ffmpeg-darwin-'+arch+'@'+version]
    execFileSync(windows?'cmd.exe':'npm',windows?['/d','/c','npm.cmd',...args]:args,{cwd:cache,windowsHide:true})
  }
  const digest=createHash('sha512').update(fs.readFileSync(file)).digest('base64')
  if(digest!==builds[arch].integrity) throw Error('FFmpeg archive integrity mismatch: '+arch)
  return file
}
function stage(arch,folder,cache=path.join(__dirname,'.work','ffmpeg')) {
  const file=archive(arch,cache)
  const dir=path.join(folder,'ffmpeg')
  fs.mkdirSync(dir,{recursive:true})
  for(const entry of ['bin/ffmpeg','LICENSE','BUILDINFO.json','README.md']) {
    const data=execFileSync('tar',['-xOf',file,'package/'+entry],{maxBuffer:110*1024*1024,windowsHide:true})
    const output=path.join(dir,path.basename(entry))
    if(entry==='bin/ffmpeg') {
      if(createHash('sha256').update(data).digest('hex')!==builds[arch].sha ||
        data.readUInt32LE(0)!==0xfeedfacf || data.readUInt32LE(4)!==builds[arch].cpu)
        throw Error('FFmpeg executable mismatch: '+arch)
    }
    fs.writeFileSync(output,data)
  }
  const exe=path.join(dir,'ffmpeg')
  fs.chmodSync(exe,0o755)
  if(process.platform==='darwin' && process.arch===arch) {
    const encoders=execFileSync(exe,['-hide_banner','-encoders'],{encoding:'utf8'})
    if(!encoders.includes('libmp3lame')) throw Error('Missing MP3 encoder')
  }
  return {from:dir,to:'ffmpeg'}
}
module.exports={stage,archive}
if(require.main===module) {
  for(const arch of Object.keys(builds)) console.log(archive(arch,path.join(__dirname,'.work','ffmpeg')))
}
