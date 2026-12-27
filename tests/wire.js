// Optional cross-repository socket qualification: node tests/wire.js <fixture-classes>
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {webcrypto}=require('node:crypto')
const {TextEncoder}=require('node:util')
const fs=require('node:fs'), vm=require('node:vm'), http=require('node:http')
const java=spawn('java',['-cp',process.argv[2],'UserscriptBatchFixtureServer'],{stdio:['pipe','pipe','inherit']})
const timer=setTimeout(()=>{ java.kill(); process.exitCode=1 },20000)
;(async()=>{
  const rl=createInterface({input:java.stdout})
  const code=await new Promise((resolve,reject)=>{
    rl.once('line',resolve); java.once('error',reject); java.once('exit',()=>reject(new Error('Fixture exited')))
  })
  assert.match(code,/^[0-9]{9}$/)
  const store=new Map(), menus={}, alerts=[]
  const context=vm.createContext({crypto:webcrypto,TextEncoder,Date,Error,Uint8Array,
    prompt:()=>code,confirm:()=>true,alert:s=>alerts.push(s),
    GM_getValue:(k,d)=>store.get(k)??d,GM_setValue:(k,v)=>store.set(k,v),GM_deleteValue:k=>store.delete(k),
    GM_registerMenuCommand:(k,v)=>menus[k]=v,
    GM_xmlhttpRequest:r=>{
      const req=http.request(r.url,{method:r.method,headers:r.headers},res=>{
        let body='';res.setEncoding('utf8');res.on('data',c=>body+=c)
        res.on('end',()=>r.onload({status:res.statusCode,finalUrl:r.url,responseText:body}))
      })
      req.on('error',()=>r.onerror());req.setTimeout(5000,()=>{req.destroy();r.ontimeout()});req.end()
    }})
  vm.runInContext(fs.readFileSync(__dirname+'/../src/cinderbox-probe.js','utf8')+'\nthis.api = CINDERBOX_USF',context)
  assert.equal((await context.api.pair(code)).pings,1)
  const list=Array.from({length:45},(_,i)=>({mod:{gameDomain:'stardewvalley',modId:String(i+1)},file:{id:String(i+2)}}))
  assert.equal((await context.api.registerSelection(list)).received,45)
  assert.equal((await context.api.registerSelection(list)).received,45)
  assert.equal(await context.api.revoke(),true)
  console.log('Cross-repository Java/JavaScript real socket handshake, 45-item registration, replay, revoke PASS')
})().catch(e=>{ console.error(e.message);process.exitCode=1 }).finally(()=>{ clearTimeout(timer);java.stdin.end('\n') })
