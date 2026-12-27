const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const crypto = require('node:crypto').webcrypto
const source = fs.readFileSync(__dirname + '/../src/cinderbox-probe.js', 'utf8')
const token = 'T'.repeat(43), challenge = 'C'.repeat(32)
function fixture(responder, input = '123456789') {
  const calls = [], menus = {}, alerts = [], storage = new Map()
  vm.runInNewContext(source, {crypto, Date, Error, Uint8Array,
    GM_registerMenuCommand: (name, cb) => menus[name] = cb,
    GM_getValue: (k, d) => storage.get(k) ?? d,
    GM_setValue: (k,v) => storage.set(k,v), GM_deleteValue: k => storage.delete(k),
    prompt: () => input, alert: s => alerts.push(s),
    GM_xmlhttpRequest: r => { calls.push(r); responder(r) }
  })
  return {calls,menus,alerts,storage}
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
  await f.menus['Cinderbox: Pair & test']()
  await f.menus['Cinderbox: Test connection']()
  assert.match(f.alerts[1],/reply #2/)
  assert.notEqual(f.calls[2].headers['X-CB-Nonce'], f.calls[3].headers['X-CB-Nonce'])
  await f.menus['Cinderbox: Revoke connection']()
  assert.equal(f.storage.size,0)
})
test('wrong endpoint, cancellation and invalid code never send secrets', async () => {
  const f=fixture(r=>r.onload({status:200,finalUrl:'http://example.com/',responseText:'{}'}))
  await f.menus['Cinderbox: Pair & test']()
  assert.equal(f.calls.length,1)
  assert.equal(f.storage.size,0)
  for (const code of [null,'bad']) {
    const g=fixture(r=>ok(r,{protocol:'cb-usf2',challenge}),code)
    await g.menus['Cinderbox: Pair & test']()
    assert.equal(g.calls.length,1)
  }
})
test('unauthorized invalidates local session and failure has no secret', async () => {
  const f=fixture(r=>r.onload({status:401,finalUrl:r.url,responseText:'{}'}))
  f.storage.set('CinderboxUSF02ProbeSessionV1',{token,expires:Date.now()+60000})
  await f.menus['Cinderbox: Test connection']()
  assert.equal(f.storage.size,0)
  assert(!f.alerts[0].includes(token))
})
