const {test}=require('node:test')
const assert=require('node:assert/strict')
const {webcrypto,createHash}=require('node:crypto')
const {TextEncoder}=require('node:util')
const fs=require('node:fs'),vm=require('node:vm')
const code=fs.readFileSync(__dirname+'/../src/cinderbox-probe.js','utf8')
const items=['1:2','3:4'], id=createHash('sha256').update('cb-usf3\nstardewvalley\n'+items.join('\n')+'\n').digest('hex')
function fixture({corrupt,choice='UP 2',confirm=true,refuse=false}={}) {
  const menus={},calls=[],alerts=[],storage=new Map([
    ['CinderboxUSF02ProbeSessionV1',{token:'T'.repeat(43),expires:Date.now()+60000}],
    ['CinderboxUSF06ActiveManifestV1',{id,items}]
  ])
  const sample=()=>({protocol:'cb-usf6',batch:id,revision:12,paused:false,total:2,offset:0,requested:false,diagnostic_version:1,installed:0,discarded:0,unverified:0,
    counts:{READY:2,SUBMITTING:0,ADMITTED:0,REVIEW:0,COMPLETE:0,BLOCKED:0,PAUSED:0,CANCELLED:0,FAILED:0},
    rows:items.map((item,index)=>({index,item,state:'READY',rank:index,attempts:0,received:0,bytes:0,reason:"AWAITING_LINK",retryable:false}))})
  const context=vm.createContext({crypto:webcrypto,TextEncoder,URL,Date,Error,Uint8Array,
    GM_getValue:(k,d)=>storage.get(k)??d,GM_setValue:(k,v)=>storage.set(k,v),GM_deleteValue:k=>storage.delete(k),
    GM_registerMenuCommand:(name,handler)=>menus[name]=handler,prompt:q=>q.startsWith('Batch status page')?'1':choice,
    confirm:()=>confirm,alert:x=>alerts.push(x),
    GM_xmlhttpRequest:r=>{
      calls.push(r);let body=sample()
      if(r.url.endsWith('/status')&&corrupt)corrupt(body)
      if(r.url.endsWith('/control')){body.revision++;body.rows[0].rank=1;body.rows[1].rank=0}
      r.onload({status:refuse&&r.url.endsWith('/control')?409:200,finalUrl:r.url,responseText:JSON.stringify(body)})
    }
  })
  vm.runInContext(code+'\nthis.api=CINDERBOX_USF',context)
  return {api:context.api,run:async()=>{const r=await context.api.status(0);return context.api.control(r,'UP',1)},calls,alerts}
}
test('management sends exact observed revision, batch and immutable index',async()=>{
  const f=fixture();const response=await f.run()
  assert.equal(f.calls.length,2)
  const h=f.calls[1].headers
  assert.equal(h['X-CB-Batch'],id);assert.equal(h['X-CB-Revision'],'12')
  assert.equal(h['X-CB-Index'],'1');assert.equal(h['X-CB-Action'],'UP')
  assert.equal(response.revision,13)
})
test('invalid identities, counts, ranks, or unconfirmed actions never mutate',async()=>{
  for(const corrupt of [b=>{b.batch='a'.repeat(64)}, b=>{b.rows[1].item='9:9'}, b=>{b.counts.READY=3},b=>{b.rows[1].rank=0},b=>{b.installed=1},b=>{b.rows[0].reason="INSTALL_CONFIRMED"}]) {
    const f=fixture({corrupt});await assert.rejects(f.run(),/Invalid batch management acknowledgement/);assert.equal(f.calls.length,1)
  }
  const no=fixture();await assert.rejects(no.api.control({},'UP',1));assert.equal(no.calls.length,0)
  const stale=fixture({refuse:true});await assert.rejects(stale.run(),/Local HTTP 409/);assert.equal(stale.calls.length,2)
})

test('a validated snapshot is immutable and one-use even if a control is refused',async()=>{
  const f=fixture({refuse:true})
  const r=await f.api.status(0)
  assert(Object.isFrozen(r)&&Object.isFrozen(r.rows)&&Object.isFrozen(r.rows[0]))
  await assert.rejects(f.api.control(r,'UP',1),/Local HTTP 409/)
  await assert.rejects(f.api.control(r,'UP',1),/Invalid batch management input/)
  assert.equal(f.calls.length,2)
})
