import {action} from './api'
export class FlashLease{
 private held=false
 private generation=0
 private timer:ReturnType<typeof setTimeout>|undefined
 private chain:Promise<unknown>=Promise.resolve()
 private allowed:()=>boolean
 private report:(error:unknown)=>void
 constructor(allowed:()=>boolean,report:(error:unknown)=>void){this.allowed=allowed;this.report=report}
 begin(){if(this.held||!this.allowed())return;this.held=true;this.pulse(++this.generation)}
 private pulse(generation:number){this.chain=this.chain.catch(()=>{}).then(async()=>{if(!this.held||generation!==this.generation||!this.allowed()){this.end();return}try{await action({action:'flash',held:true});if(this.held&&generation===this.generation)this.timer=setTimeout(()=>this.pulse(generation),150)}catch(error){this.end();this.report(error)}})}
 end(){if(!this.held)return;this.held=false;++this.generation;clearTimeout(this.timer);this.chain=this.chain.catch(()=>{}).then(()=>action({action:'flash',held:false},true)).catch(this.report)}
}
