import assert from 'node:assert/strict'
import test from 'node:test'
import { engineSystem, batteryIcon, statusPercent } from '../web/src/services/engineSystem.ts'
const s={available:true,ageMs:250,batteryPercent:86,batteryCharging:true,cpuPercent:22.8,memoryTotalBytes:2000,memoryAvailableBytes:700}
test('trusted system input: actual charge, calculated RAM busy, rounded CPU and charging icon',()=>{
 const actual=engineSystem(s,true,50)
 assert.deepEqual(actual,{battery:86,charging:true,cpu:23,ram:65})
 assert.equal(batteryIcon(actual),'battery-charging');assert.equal(statusPercent(actual.ram),'65%')
})
test('battery unsupported is not 100%; zero, empty and full are not conflated',()=>{
 assert.equal(batteryIcon(engineSystem({...s,batteryCharging:undefined,batteryPercent:undefined},true,0)),'battery')
 assert.equal(batteryIcon(engineSystem({...s,batteryCharging:false,batteryPercent:0},true,0)),'battery')
 assert.equal(batteryIcon(engineSystem({...s,batteryCharging:false,batteryPercent:50},true,0)),'battery-half')
 assert.equal(batteryIcon(engineSystem({...s,batteryCharging:false,batteryPercent:100},true,0)),'battery-full')
 assert.equal(statusPercent(engineSystem({...s,batteryPercent:0,cpuPercent:0},true,0).battery),'0%')
 assert.equal(statusPercent(engineSystem({...s,batteryPercent:undefined},true,0).battery),'—')
})
test('missing, invalid, disconnected and stale stats never render numeric values',()=>{
 const missing={battery:null,charging:null,cpu:null,ram:null}
 assert.deepEqual(engineSystem(null,true,0),missing)
 assert.deepEqual(engineSystem(s,false,0),missing)
 assert.deepEqual(engineSystem(s,true,5900),missing)
 assert.deepEqual(engineSystem({...s,available:false},true,0),missing)
 assert.deepEqual(engineSystem({...s,batteryPercent:300,batteryCharging:undefined,cpuPercent:Infinity,memoryAvailableBytes:5000},true,0),missing)
 assert.equal(engineSystem({...s,memoryTotalBytes:0},true,0).ram,null)
 assert.equal(engineSystem({...s,memoryAvailableBytes:0},true,0).ram,100)
})
