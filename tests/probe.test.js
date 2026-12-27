const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const crypto = require('node:crypto').webcrypto
const source = fs.readFileSync(__dirname + '/../src/cinderbox-probe.js', 'utf8')
const token = 'T'.repeat(43), challenge = 'C'.repeat(32)
function fixture(responder, input = '123456789') {
  const calls = [], menus = {}, alerts = [], storage = new Map()
  const context=vm.createContext( {crypto, Date, Error, Uint8Array, TextEncoder, btoa, setTimeout:fn=>setImmediate(fn),
    GM_registerMenuCommand: (name, cb) => menus[name] = cb,
    GM_getValue: (k, d) => storage.get(k) ?? d,
    GM_setValue: (k,v) => storage.set(k,v), GM_deleteValue: k => storage.delete(k),
    prompt: () => input, alert: s => alerts.push(s),
    GM_xmlhttpRequest: r => { calls.push(r); responder(r) }
  })
  vm.runInContext(source+'\nthis.api=CINDERBOX_USF',context)
  return {calls,menus,alerts,storage,api:context.api}
}
function ok(r,v) { r.onload({status:200,finalUrl:r.url,responseText:JSON.stringify(v)}) }
test('manual handshake, fresh nonces, revocation; no background calls', async () => {
  let pings = 0
  const f = fixture(r => {
    assert.equal(r.anonymous,true); assert.equal(r.redirect,'error')
    assert.match(r.url,/^http:\/\/127\.0\.0\.1:38473\/usf2\//)
    if (r.url.endsWith('/hello')) ok(r,{protocol:'cb-usf2',challenge})
    else if (r.url.endsWith('/pair')) {
      assert.equal(r.headers['X-CB-Code'],'123456789')
      assert.equal(r.headers['X-CB-Challenge'],challenge)
      ok(r,{protocol:'cb-usf2',token,ttl_ms:60000})
    } else {
      assert.equal(r.headers.Authorization,'Bearer '+token)
      if (r.url.endsWith('/ping')) ok(r,{protocol:'cb-usf2',nonce:r.headers['X-CB-Nonce'],pings:++pings})
      else ok(r,{revoked:true})
    }
  })
  assert.equal(f.calls.length,0)
  await f.api.pair('123456789')
  assert.equal((await f.api.test()).pings,2)
  assert.notEqual(f.calls[2].headers['X-CB-Nonce'], f.calls[3].headers['X-CB-Nonce'])
  await f.api.revoke()
  assert.equal(f.storage.size,0)
})
test('wrong endpoint, cancellation and invalid code never send secrets', async () => {
  const f=fixture(r=>r.onload({status:200,finalUrl:'http://example.com/',responseText:'{}'}))
  await assert.rejects(f.api.pair('123456789'),/Unexpected endpoint/)
  assert.equal(f.calls.length,1)
  assert.equal(f.storage.size,0)
  for (const code of [null,'bad']) {
    const g=fixture(r=>ok(r,{protocol:'cb-usf2',challenge}),code)
    await assert.rejects(g.api.pair(code),/Code must be exactly 9 digits/)
    assert.equal(g.calls.length,0)
  }
})
test('unauthorized invalidates local session and failure has no secret', async () => {
  const f=fixture(r=>r.onload({status:401,finalUrl:r.url,responseText:'{}'}))
  f.storage.set('CinderboxUSF02ProbeSessionV1',{token,expires:Date.now()+60000})
  await assert.rejects(f.api.test(),/Local HTTP 401/)
  assert.equal(f.storage.size,0)
  assert(!f.api.safeError(new Error(token)).includes(token))
})
test('remembered browser reconnects after native restart; proof is not the grant', async () => {
  const grant='G'.repeat(43), fresh='N'.repeat(43)
  let stale=false, reconnects=0
  const f=fixture(r=>{
    if(r.url.endsWith('/hello'))ok(r,{protocol:'cb-usf2',challenge,remembered:true})
    else if(r.url.endsWith('/pair'))ok(r,{protocol:'cb-usf2',token,ttl_ms:60000,grant})
    else if(r.url.endsWith('/reconnect-hello'))ok(r,{protocol:'cb-usf2',challenge})
    else if(r.url.endsWith('/reconnect')){
      assert.equal(r.headers['X-CB-Grant'],undefined)
      assert.equal(r.headers['X-CB-Challenge'],challenge)
      assert.equal(r.headers['X-CB-Proof'],require('node:crypto').createHmac('sha256',
        require('node:crypto').createHash('sha256').update(grant).digest()).update('cb-usf09-reconnect:'+challenge).digest('base64url'))
      reconnects++;ok(r,{protocol:'cb-usf2',token:fresh,ttl_ms:60000})
    } else if(r.url.endsWith('/revoke'))ok(r,{revoked:true})
    else if(stale&&r.headers.Authorization==='Bearer '+token)r.onload({status:401,finalUrl:r.url,responseText:'{}'})
    else ok(r,{protocol:'cb-usf2',nonce:r.headers['X-CB-Nonce'],pings:1})
  })
  await f.api.pair('123456789');assert.equal(f.api.connection().remembered,true)
  stale=true;await f.api.test();assert.equal(reconnects,1)
  f.storage.delete('CinderboxUSF02ProbeSessionV1')
  await f.api.test();assert.equal(reconnects,2)
  await f.api.revoke();assert.equal(f.storage.size,0)
})
test('cold wake is synchronous and credential-free, then authenticates; warm path stays in browser',async()=>{
  const grant='G'.repeat(43), launches=[]
  let ready=false, failures=0
  const f=fixture(r=>{
    if(!ready){failures++;ready=true;r.onerror();return}
    if(r.url.endsWith('/reconnect-hello'))ok(r,{protocol:'cb-usf2',challenge})
    else if(r.url.endsWith('/reconnect')){
      assert.equal(r.headers['X-CB-Grant'],undefined)
      ok(r,{protocol:'cb-usf2',token,ttl_ms:60000})
    }else if(r.url.endsWith('/ping'))ok(r,{protocol:'cb-usf2',nonce:r.headers['X-CB-Nonce'],pings:1})
    else assert.fail('unexpected mutation')
  })
  f.storage.set('CinderboxUSF09RememberedBrowserV1',grant)
  const pending=f.api.prepareConnection(uri=>launches.push(uri))
  assert.deepEqual(launches,['cinderbox-companion://userscript/connect'])
  await pending
  assert.equal(failures,1)
  await f.api.prepareConnection(uri=>launches.push(uri))
  assert.equal(launches.length,1)
  assert(f.calls.every(r=>!r.url.includes(grant)))
})
test('wake does not retry rejected trust, and unavailable startup is bounded',async()=>{
  const grant='G'.repeat(43), key='CinderboxUSF09RememberedBrowserV1'
  const r=fixture(q=>q.onload({status:403,finalUrl:q.url,responseText:'{}'}))
  r.storage.set(key,grant)
  let launches=0
  await assert.rejects(r.api.prepareConnection(()=>launches++),/Local HTTP 403/)
  assert.equal(launches,1);assert.equal(r.calls.length,1)
  const f=fixture(q=>q.onerror())
  f.storage.set(key,grant)
  await assert.rejects(f.api.prepareConnection(()=>launches++),/Cinderbox did not connect/)
  assert.equal(launches,2);assert.equal(f.calls.length,12)
})
