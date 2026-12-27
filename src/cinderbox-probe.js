/*
 * NexusBatchDownloadX USF02 transport probe, modified 2026-12-26.
 * GPL-3.0-or-later. No interaction with upstream download logic.
 */
;(function () {
  'use strict'
  const BASE = 'http://127.0.0.1:38473/usf2/'
  const KEY = 'CinderboxUSF02ProbeSessionV1'
  const PROTOCOL = 'cb-usf2'
  let busy = false
  const fail = msg => { throw new Error(msg) }
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
    n => n.toString(16).padStart(2, '0')).join('')
  function request(route, method, headers = {}) {
    return new Promise((resolve, reject) => {
      const url = BASE + route
      GM_xmlhttpRequest({
        url, method, headers, anonymous: true, redirect: 'error', timeout: 5000,
        onload: r => {
          if (r.finalUrl !== url) return reject(new Error('Unexpected endpoint'))
          if (r.status !== 200) return reject(new Error('Local HTTP ' + Number(r.status)))
          if (typeof r.responseText !== 'string' || r.responseText.length > 1024)
            return reject(new Error('Invalid response'))
          try { resolve(JSON.parse(r.responseText)) }
          catch (_) { reject(new Error('Invalid response')) }
        },
        onerror: () => reject(new Error('Local connection failed')),
        ontimeout: () => reject(new Error('Local connection timed out')),
        onabort: () => reject(new Error('Local connection aborted'))
      })
    })
  }
  function session() {
    const s = GM_getValue(KEY, null)
    if (!s || typeof s.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(s.token)
        || !Number.isSafeInteger(s.expires) || s.expires <= Date.now()
        || s.expires > Date.now() + 600000) {
      GM_deleteValue(KEY)
      fail('No live session; start a fresh test in Cinderbox')
    }
    return s
  }
  async function authorized(route, method) {
    const s = session(), n = nonce()
    try {
      const r = await request(route, method, { Authorization: 'Bearer ' + s.token, 'X-CB-Nonce': n })
      if (route === 'ping' && (r.protocol !== PROTOCOL || r.nonce !== n ||
          !Number.isSafeInteger(r.pings) || r.pings < 1 || r.pings > 64)) fail('Invalid proof')
      if (route === 'revoke' && r.revoked !== true) fail('Revocation not confirmed')
      return r
    } catch (e) {
      if (e.message === 'Local HTTP 401' && GM_getValue(KEY, null)?.token === s.token)
        GM_deleteValue(KEY)
      throw e
    }
  }
  async function pair() {
    const hello = await request('hello', 'GET')
    if (hello.protocol !== PROTOCOL || typeof hello.challenge !== 'string' ||
        !/^[A-Za-z0-9_-]{32}$/.test(hello.challenge)) fail('Unexpected local service')
    const code = prompt('Cinderbox one-time code (9 digits). Only enter the code shown in the app.')
    if (code === null) return null
    if (!/^[0-9]{9}$/.test(code)) fail('Code must be exactly 9 digits')
    const r = await request('pair', 'POST', { 'X-CB-Code': code, 'X-CB-Challenge': hello.challenge })
    if (r.protocol !== PROTOCOL || typeof r.token !== 'string' ||
        !/^[A-Za-z0-9_-]{43}$/.test(r.token) || !Number.isSafeInteger(r.ttl_ms) ||
        r.ttl_ms <= 0 || r.ttl_ms > 600000) fail('Invalid pairing response')
    GM_setValue(KEY, { token: r.token, expires: Date.now() + r.ttl_ms })
    return authorized('ping', 'GET')
  }
  function command(action, success) {
    return async () => {
      if (busy) return
      busy = true
      try {
        const result = await action()
        if (result !== null) alert(success(result))
      } catch (e) {
        const message = e instanceof Error ? e.message : ''
        const allowed = /^(Local HTTP [0-9]{3}|Local connection (failed|timed out|aborted)|Unexpected endpoint|Invalid response|No live session; start a fresh test in Cinderbox|Invalid proof|Revocation not confirmed|Unexpected local service|Code must be exactly 9 digits|Invalid pairing response)$/
        alert('Cinderbox test failed: ' + (allowed.test(message) ? message : 'Local request unavailable') +
          '. Check the app window and Tampermonkey permission for 127.0.0.1.')
      } finally { busy = false }
    }
  }
  if (typeof GM_registerMenuCommand !== 'function') return
  GM_registerMenuCommand('Cinderbox: Pair & test', command(pair,
    r => 'Cinderbox authenticated reply #' + r.pings + '. No mod action performed.'))
  GM_registerMenuCommand('Cinderbox: Test connection', command(() => authorized('ping', 'GET'),
    r => 'Cinderbox authenticated reply #' + r.pings + '. No mod action performed.'))
  GM_registerMenuCommand('Cinderbox: Revoke connection', command(async () => {
    await authorized('revoke', 'POST')
    GM_deleteValue(KEY)
    return true
  }, () => 'Cinderbox confirmed revocation.'))
  GM_registerMenuCommand('Cinderbox: Forget local session', () => {
    GM_deleteValue(KEY)
    alert('Local session forgotten. Stop the test in Cinderbox to revoke its token.')
  })
})()
