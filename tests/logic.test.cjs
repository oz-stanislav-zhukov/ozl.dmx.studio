const assert=require('node:assert/strict'),fs=require('node:fs');
const {ClockCursor}=require('./logic-js/clock.js');
const {defaultConfig}=require('./logic-js/defaults.js');
const {buildConfig,validateConfig,validatePatch,profileDefinition}=require('./logic-js/configuration.js');
const cursor=new ClockCursor();
for(const bpm of [120,145,180]){cursor.update({source:'deck',deck:1,playing:true,bpm,beat:0},0,0);for(let i=0;i<3;i++)assert.equal(cursor.view((i+.1)*60000/bpm).beat,i+1)}
cursor.update({source:'deck',deck:2,playing:false,bpm:128,beat:3},0,0);assert.equal(cursor.view(1000).beat,4);assert.equal(cursor.view(1600).stale,true);cursor.clear();assert.equal(cursor.view(0).beat,null);
const profile=JSON.parse(fs.readFileSync('profiles/mini-spider-15ch.json','utf8'));profileDefinition(profile);
const baseline={...defaultConfig(),customProfiles:{[profile.name]:profile},patch:[{profile:profile.name,universe:1,address:1}],unknown:{value:1}};
const status={running:false,config:{...baseline,unknown:{value:2},future:'preserve'},profiles:{[profile.name]:profile.channels.map(c=>c.source)},capabilities:{customProfiles:1,audioReactive:1}};
const draft=structuredClone(baseline);draft.intensity=50;const merged=buildConfig(status,draft,baseline);assert.equal(merged.unknown.value,2);assert.equal(merged.future,'preserve');assert.equal(merged.intensity,50);
assert.throws(()=>validatePatch([...baseline.patch,...baseline.patch],new Map([[profile.name,15]])),/Overlapping/);assert.throws(()=>validateConfig({...baseline,audioGain:NaN},status),/audioGain/);
assert.throws(()=>profileDefinition({...profile,channels:[{source:'constant',value:256}]}),/Constant/);
const older={...status,config:defaultConfig(),capabilities:{}};delete older.config.musicMode;delete older.config.audioGain;delete older.config.audioGateDB;delete older.config.audioSensitivity;const compatible=buildConfig(older,defaultConfig(),defaultConfig());assert.equal(compatible.musicMode,undefined);
console.log('Logic checks passed: tempo/pause/stale, unknown config fields, profile overlap, numeric validation, old-helper compatibility.');
