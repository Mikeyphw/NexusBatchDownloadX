// Real loopback test with a synthetic admission adapter; no Nexus/network downloads.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {webcrypto}=require('node:crypto')
const {TextEncoder}=require('node:util')
const fs=require('node:fs'),vm=require('node:vm'),http=require('node:http')
const java=spawn('java',['-cp',process.argv[2],'UserscriptBatchFixtureServer','downloads'],{stdio:['pipe','pipe','inherit']})
const timer=setTimeout(()=>{java.kill();process.exitCode=1},20000)
;(async()=>{
 const rl=createInterface({input:java.stdout})
 const code=await new Promise((res,rej)=>{rl.once('line',res);java.once('error',rej);java.once('exit',()=>rej(new Error('Fixture exited')))})
 assert.match(code,/^[0-9]{9}$/)
 const store=new Map(),menus={},alerts=[],requests=[],resolved=[]
 let managementChoice=""
 const context=vm.createContext({crypto:webcrypto,TextEncoder,URL,Date,Error,Uint8Array,
  setTimeout:(cb)=>{cb()},prompt:(q)=>q.includes('one-time code')?code:q.startsWith('Batch status page')?'1':q.includes('Commands:')?managementChoice:'2',confirm:()=>true,alert:s=>alerts.push(s),
  GM_getValue:(k,d)=>store.get(k)??d,GM_setValue:(k,v)=>store.set(k,v),GM_deleteValue:k=>store.delete(k),
  GM_registerMenuCommand:(k,v)=>menus[k]=v,
  GM_xmlhttpRequest:r=>{
   requests.push(r.url)
   const req=http.request(r.url,{method:r.method,headers:r.headers},res=>{
    let body='';res.setEncoding('utf8');res.on('data',c=>body+=c)
    res.on('end',()=>r.onload({status:res.statusCode,finalUrl:r.url,responseText:body}))
   })
   req.on('error',()=>r.onerror());req.setTimeout(5000,()=>{req.destroy();r.ontimeout()});req.end()
  }})
 vm.runInContext(fs.readFileSync(__dirname+'/../src/cinderbox-probe.js','utf8')+
    '\nthis.api = CINDERBOX_USF',context)
 assert.equal((await context.api.pair(code)).pings,1)
 const entries=[1,2,3].map(i=>({mod:{gameDomain:'stardewvalley',modId:String(i)},file:{id:String(i+10)}}))
 const resolver=async e=>{
   resolved.push(e.mod.modId+':'+e.file.id)
   assert.equal(requests.at(-1),'http://127.0.0.1:38473/usf4/next')
   return {url:'nxm://stardewvalley/mods/'+e.mod.modId+'/files/'+e.file.id+'?key=synthetic&expires='+Math.floor(Date.now()/1000+300)}
 }
 await assert.rejects(context.api.startDownloads(entries,resolver,2),/Local HTTP 409/);assert.equal(resolved.length,0)
 assert.equal((await context.api.registerSelection(entries)).received,3)
 // Cancel a live pre-allocation claim while the resolver is running.
 const stopped=await context.api.startDownloads(entries,async e=>{
   context.api.stop()
   return {url:'nxm://stardewvalley/mods/'+e.mod.modId+'/files/'+e.file.id+'?key=synthetic&expires='+Math.floor(Date.now()/1000+300)}
 },2)
 assert.equal(stopped.state,'STOPPED')
 assert(requests.at(-1).endsWith('/usf4/release'))
 assert.equal(requests.filter(x=>x.endsWith('/usf4/submit')).length,0)
 assert.equal((await context.api.startDownloads(entries,resolver,2)).review,3)
 assert.deepEqual(resolved,['1:11','2:12','3:13'])
 assert.equal((await context.api.startDownloads(entries,resolver,2)).review,3)
 assert.equal(resolved.length,3)
 // USF06 operations are authenticated; native state remains authoritative after download completion.
 let snapshot=await context.api.status(0)
 snapshot=await context.api.control(snapshot,'PAUSE_BATCH');assert.equal(snapshot.paused,true)
 snapshot=await context.api.control(snapshot,'RESUME_BATCH');assert.equal(snapshot.paused,false)
 await assert.rejects(context.api.control(snapshot,'CANCEL',0),/Local HTTP 409/)
 assert.equal(resolved.length,3)
 assert(requests.some(x=>x.endsWith('/usf6/status'))&&requests.some(x=>x.endsWith('/usf6/control')))
 assert(!JSON.stringify([...store.entries()]).includes('synthetic'))
 assert.equal(await context.api.revoke(),true)
 console.log('USF04/06 Java/JavaScript real socket: registered-only, exact NXM, native acknowledgement, no duplicate, status, pause/resume, review refusal, revoke PASS')
})().catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{clearTimeout(timer);java.stdin.end('\n')})
