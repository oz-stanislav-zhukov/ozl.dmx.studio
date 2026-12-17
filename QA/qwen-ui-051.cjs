const fs=require('fs'),path=require('path'),cp=require('child_process');
const root='F:/DJ Work/ozl.dmx.studio', donor='F:/Work/ozl.dj.studio/web', skills='F:/DJ Work/.agents/skills';
const run='F:/DJ Work/ozl.dmx.studio/QA/qwen4/ui-051';fs.mkdirSync(run,{recursive:true});
const read=p=>fs.readFileSync(p,'utf8');
const rules=read(skills+'/web-ui-compact/SKILL.md')+'\n'+read(skills+'/ozl-ui-standard/SKILL.md');
const seeded=['App.vue','app/MenuBar.vue','app/ActivityRail.vue','app/SidebarTree.vue','app/ShowToolbar.vue','app/FixtureInspector.vue','shared/ui/UISelect.vue','shared/ui/UIContextMenu.vue','shared/ui/interactions.ts','stores/appearance.ts','styles/_shell.scss','styles/_sidebar.scss','styles/_controls.scss','styles/_overlays.scss','main.ts'].map(p=>'FILE '+p+'\n'+read(root+'/web/src/'+p)).join('\n\n');
let messages=[{role:'system',content:rules},{role:'user',content:read(root+'/QA/qwen-ui-051-task.md')+'\n'+seeded}];
const fn=(name,props,required)=>({type:'function',function:{name,description:name,parameters:{type:'object',properties:props,required}}});
const tools=[fn('read_file',{path:{type:'string'},start:{type:'integer'},lines:{type:'integer'}},['path']),fn('write_file',{path:{type:'string'},content:{type:'string'}},['path','content']),fn('list_files',{path:{type:'string'}},['path'])];
function resolved(p,write=false){const q=path.resolve(p),norm=q.replaceAll('\\','/').toLowerCase(),base=root.toLowerCase()+'/';if(!write){if(![root,donor,skills].some(r=>norm.startsWith(r.toLowerCase()+'/')))throw Error('outside read roots');return q}if(!norm.startsWith(base))throw Error('outside project');let rel=norm.slice(base.length);const helper=/^controller-helper\/dmx-studio\/(feature|profiles|performance|performance_test)\.go$/.test(rel);const profile=/^(profiles|internal\/profiles\/builtin)\/[^/]+\.json$/.test(rel);const ui=rel.startsWith('web/src/')&&!['web/src/services/api.ts','web/src/services/clock.ts','web/src/services/flash.ts','web/src/stores/show.ts'].includes(rel);if(!helper&&!profile&&!ui)throw Error('outside assigned write scope');return q}
async function main(){for(let i=0;i<18;i++){
 fs.writeFileSync(run+'/request.json',JSON.stringify({messages,tools,tool_choice:'auto'}));
 await new Promise((resolve,reject)=>{let p=cp.spawn('pwsh',['-NoProfile','-File','F:/DJ Work/.agents/qwen4/Invoke-WebResearchStep.ps1','-RunDirectory',run],{windowsHide:true,stdio:['ignore','ignore','pipe']});let err='';p.stderr.on('data',d=>err+=d);p.on('exit',c=>c?reject(Error('step '+c+' '+err)):resolve())});
 let r=JSON.parse(read(run+'/response.json'));fs.writeFileSync(run+'/round-'+i+'.json',JSON.stringify(r)); console.log('Qwen round',i,r.finish_reason,'tools',r.message.tool_calls?.length||0);
 const m=r.message;if(!m.tool_calls?.length){fs.writeFileSync(run+'/answer.md',m.content||'');if(!m.content)throw Error('Empty Qwen response');console.log(m.content);return}
 messages.push(m);
 for(const t of m.tool_calls){let result;try{const a=JSON.parse(t.function.arguments);let p=resolved(a.path,t.function.name==='write_file');if(t.function.name==='read_file'){let lines=read(p).split('\n');let start=Math.max(0,(a.start||1)-1);result=lines.slice(start,start+Math.min(a.lines||220,350)).map((v,n)=>(start+n+1)+': '+v).join('\n')}else if(t.function.name==='list_files'){result=fs.readdirSync(p,{withFileTypes:true}).map(d=>(d.isDirectory()?'DIR ':'FILE ')+d.name).join('\n')}else{fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,a.content);result='WROTE '+p+' '+a.content.split('\n').length+' lines';console.log(result)}}catch(e){result='ERROR '+e.message}messages.push({role:'tool',tool_call_id:t.id,content:result});}
 fs.writeFileSync(run+'/messages.json',JSON.stringify(messages));
 }throw Error('round budget reached')}
main().catch(e=>{console.error(e.message);process.exitCode=1});
