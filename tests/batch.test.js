const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const crypto = require('node:crypto').webcrypto
const {createHash} = require('node:crypto')
const {TextEncoder} = require('node:util')
const src = fs.readFileSync(__dirname + '/../src/cinderbox-probe.js','utf8')
const token = 'T'.repeat(43), KEY = 'CinderboxUSF03PendingManifestV1'
const entries = n => Array.from({length:n},(_,i)=>({mod:{gameDomain:'stardewvalley',modId:String(i+1)},file:{id:String(i+3)}}))
const items = n => entries(n).map(e=>e.mod.modId+':'+e.file.id)
const digest = ids => createHash('sha256').update('cb-usf3\nstardewvalley\n'+ids.join('\n')+'\n').digest('hex')
function fixture(options={}) {
  const storage = options.storage || new Map([['CinderboxUSF02ProbeSessionV1',{token,expires:Date.now()+60000}]])
  const native = options.native || new Map()
  const calls=[], alerts=[], menus={}
  const context=vm.createContext({crypto,TextEncoder,Date,Error,Uint8Array,confirm:()=>options.confirm!==false,
    alert:s=>alerts.push(s), GM_getValue:(k,d)=>storage.get(k)??d, GM_setValue:(k,v)=>storage.set(k,v),
    GM_deleteValue:k=>storage.delete(k), GM_registerMenuCommand:(n,cb)=>menus[n]=cb,
    GM_xmlhttpRequest:r=>{
      calls.push(r)
      assert.equal(r.anonymous,true); assert.equal(r.redirect,'error')
      assert.equal(r.headers.Authorization,'Bearer '+token)
      assert.match(r.headers['X-CB-Nonce'],/^[a-f0-9]{32}$/)
      const id=r.headers['X-CB-Batch'], op=r.url.split('/').pop()
      let b=native.get(id)
      let offset=0, page=[]
      if(op==='begin') {
        if(!b) {b={total:Number(r.headers['X-CB-Total']),items:[],registered:false}; native.set(id,b)}
      } else if(op==='page') {
        offset=Number(r.headers['X-CB-Offset']); page=r.headers['X-CB-Items'].split(',')
        assert.equal(offset,b.items.length)
        assert(page.length<=20); b.items.push(...page)
        if(options.dropPage===offset) return r.ontimeout()
      } else if(op==='status') {
        offset=Number(r.headers['X-CB-Offset']); page=b.items.slice(offset,offset+20)
      } else if(op==='commit') {
        assert.equal(digest(b.items),id); assert.equal(b.items.length,b.total); b.registered=true
      } else assert.fail('unexpected operation '+op)
      const response={protocol:'cb-usf3',game:'stardewvalley',batch:id,total:b.total,received:b.items.length,
        state:b.registered?'REGISTERED':'STAGING',offset,items:page.join(',')}
      if(options.corrupt===op) response.batch='bad'
      r.onload({status:200,finalUrl:r.url,responseText:JSON.stringify(response)})
    }})
  vm.runInContext(src + '\nthis.api = CINDERBOX_USF',context)
  return {register:context.api.registerSelection,api:context.api,storage,native,calls,alerts,menus}
}
test('register a complete 45-file snapshot in pages; stable ID and no bucket mutation',async()=>{
  const f=fixture(), list=entries(45), before=JSON.stringify(list)
  const receipt=await f.register(list)
  const id=digest(items(45)), b=f.native.get(id)
  assert.equal(b.registered,true); assert.deepEqual(b.items,items(45))
  assert.equal(JSON.stringify(list),before); assert(!f.storage.has(KEY))
  assert.equal(receipt.received,45)
  assert.deepEqual(f.calls.map(c=>c.url.split('/').pop()),['begin','page','page','page','commit'])
  assert.equal(new Set(f.calls.map(c=>c.headers['X-CB-Nonce'])).size,5)
  await f.register(list)
  assert.equal(f.native.size,1); assert.equal(f.native.get(id).items.length,45)
  assert.deepEqual(f.calls.slice(5).map(c=>c.url.split('/').pop()),['begin','status','status','status','commit'])
})
test('lost page acknowledgement resumes same manifest after browser reload',async()=>{
  const f=fixture({dropPage:20})
  await assert.rejects(f.register(entries(45)),/timed out/); assert(f.storage.has(KEY))
  assert.equal(f.native.get(digest(items(45))).items.length,40)
  const reopened=fixture({storage:f.storage,native:f.native})
  assert.equal((await reopened.api.resumeBatch()).received,45); assert(!f.storage.has(KEY))
  assert.equal(f.native.size,1)
})
test('mixed games, duplicate IDs, oversized list and bad ack fail closed',async()=>{
  const f=fixture()
  const mixed=entries(2); mixed[1].mod.gameDomain='skyrim'
  for(const invalid of [mixed,[entries(1)[0],entries(1)[0]],entries(501),[]]) await assert.rejects(f.register(invalid))
  assert.equal(f.calls.length,0)
  const corrupted=fixture({corrupt:'page'}); await assert.rejects(corrupted.register(entries(2)),/Invalid batch acknowledgement/); assert(corrupted.storage.has(KEY))
  assert(!corrupted.native.get(digest(items(2))).registered)
})
