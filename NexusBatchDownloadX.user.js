// ==UserScript==
// @name        Nexus Batch Download X
// @description Batch-download Nexus mods from listings, search results, profiles and collections. Tick mods to build a list, then save them into a folder (one per mod, with pictures and a searchable page), as one zip, through your browser, or to your mod manager. Warns about missing requirements. Includes Nexus No Wait ++ for single mod pages.
// @version     2.6.0.11
// @namespace   https://github.com/Mikeyphw/NexusBatchDownloadX
// @author      Batch features: generated companion · No Wait++ module: Torkelicious (https://github.com/torkelicious/nexus-no-wait-pp)
// @license     GPL-3.0-or-later
// @match       https://*.nexusmods.com/*
// @run-at      document-idle
// @grant       GM_getValue
// @grant       GM_setValue
// @grant       GM_addValueChangeListener
// @grant       GM.xmlHttpRequest
// @grant       GM_xmlhttpRequest
// @grant       GM_info
// @grant       GM_addStyle
// @grant       GM_registerMenuCommand
// @grant       GM_setClipboard
// @grant       GM_download
// @grant       unsafeWindow
// @connect     nexusmods.com
// @connect     *.nexusmods.com
// @connect     api.nexusmods.com
// @connect     api-router.nexusmods.com
// @connect     next.nexusmods.com
// @connect     staticstats.nexusmods.com
// @connect     files.nexus-cdn.com
// @connect     *.nexus-cdn.com
// @connect     github.com
// @connect     raw.githubusercontent.com
// @grant       GM_deleteValue
// @connect     127.0.0.1
// @downloadURL https://github.com/Mikeyphw/NexusBatchDownloadX/releases/latest/download/NexusBatchDownloadX.user.js
// @updateURL   https://github.com/Mikeyphw/NexusBatchDownloadX/releases/latest/download/NexusBatchDownloadX.meta.js
// ==/UserScript==
;(function () {
'use strict'
/*
 * NexusBatchDownloadX USF02–08 transport, registration and native download orchestration, modified 2026-12-26.
 * GPL-3.0-or-later. No interaction with upstream download logic.
 */
const CINDERBOX_USF = (function () {
  'use strict'
  const BASE = 'http://127.0.0.1:38473/'
  const WAKE_URI = 'cinderbox-companion://userscript/connect'
  let lastProof = null
  const BATCH_KEY = 'CinderboxUSF03PendingManifestV1'
  const RUN_KEY = 'CinderboxUSF06ActiveManifestV1'
  const BATCH_PROTOCOL = 'cb-usf3'
  const GAME = 'stardewvalley'
  const MAX = 500, PAGE = 20
  const KEY = 'CinderboxUSF02ProbeSessionV1'
  const PROTOCOL = 'cb-usf2'
  const GRANT = 'CinderboxUSF09RememberedBrowserV1'
  let renewing = null, generation = 0
  const validSecret = x => typeof x === 'string' && /^[A-Za-z0-9_-]{43}$/.test(x)
  const remembered = () => validSecret(GM_getValue(GRANT,null))
  let busy = false
  let stopRequested = false, orchestrating = false, managing = false
  const fail = msg => { throw new Error(msg) }
  const nonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
    n => n.toString(16).padStart(2, '0')).join('')
  function request(route, method, headers = {}) {
    return new Promise((resolve, reject) => {
      const url = BASE + ((route.startsWith("usf3/") || route.startsWith("usf4/") || route.startsWith("usf6/")) ? route : "usf2/" + route)
      GM_xmlhttpRequest({
        url, method, headers, anonymous: true, redirect: 'error', timeout: 5000,
        onload: r => {
          if (r.finalUrl !== url) return reject(new Error('Unexpected endpoint'))
          if (r.status !== 200) return reject(new Error('Local HTTP ' + Number(r.status)))
          if (typeof r.responseText !== 'string' || r.responseText.length > (route.startsWith("usf6/") ? 8192 : 1024))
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
  function saveToken(r) {
    if (r.protocol !== PROTOCOL || !validSecret(r.token) || !Number.isSafeInteger(r.ttl_ms) ||
        r.ttl_ms <= 0 || r.ttl_ms > 600000) fail('Invalid pairing response')
    GM_setValue(KEY, { token:r.token, expires:Date.now()+r.ttl_ms })
  }
  async function reconnect() {
    if (!remembered()) return session()
    if (!renewing) {
      const grant = GM_getValue(GRANT,null), epoch = generation
      renewing = (async () => {
        const hello = await request('reconnect-hello','GET')
        if (hello.protocol !== PROTOCOL || !/^[A-Za-z0-9_-]{32}$/.test(hello.challenge)) fail('Unexpected local service')
        // The durable grant never travels over loopback after enrollment.
        const encoder = new TextEncoder()
        const hash = await crypto.subtle.digest('SHA-256',encoder.encode(grant))
        const key = await crypto.subtle.importKey('raw',hash,{name:'HMAC',hash:'SHA-256'},false,['sign'])
        const bytes = new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode('cb-usf09-reconnect:'+hello.challenge)))
        const proof = btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')
        const r = await request('reconnect','POST',{'X-CB-Challenge':hello.challenge,'X-CB-Proof':proof})
        if (epoch !== generation || GM_getValue(GRANT,null) !== grant) fail('Connection revoked')
        saveToken(r)
        return session()
      })().finally(()=>{ renewing=null })
    }
    return renewing
  }
  async function liveSession() {
    try { return session() } catch (e) { if (!remembered()) throw e; return reconnect() }
  }
  async function authorized(route, method, extra = {}, retry = true) {
    const s = await liveSession(), n = nonce()
    try {
      const r = await request(route, method, { ...extra, Authorization: 'Bearer ' + s.token, 'X-CB-Nonce': n })
      if (route === 'ping' && (r.protocol !== PROTOCOL || r.nonce !== n ||
          !Number.isSafeInteger(r.pings) || r.pings < 1 || r.pings > 64)) fail('Invalid proof')
      if (route === 'revoke' && r.revoked !== true) fail('Revocation not confirmed')
      return r
    } catch (e) {
      if (e.message === 'Local HTTP 401') {
        if (GM_getValue(KEY, null)?.token === s.token) GM_deleteValue(KEY)
        // Explicit authentication refusal precedes dispatch. Never retry a timeout or unknown outcome.
        if (retry && remembered()) return authorized(route,method,extra,false)
      }
      throw e
    }
  }
  async function pair(code) {
    if (typeof code !== 'string' || !/^[0-9]{9}$/.test(code)) fail('Code must be exactly 9 digits')
    const hello = await request('hello', 'GET')
    if (hello.protocol !== PROTOCOL || typeof hello.challenge !== 'string' ||
        !/^[A-Za-z0-9_-]{32}$/.test(hello.challenge)) fail('Unexpected local service')
    const r = await request('pair', 'POST', { 'X-CB-Code': code, 'X-CB-Challenge': hello.challenge })
    if (hello.remembered === true && !validSecret(r.grant)) fail('Invalid pairing response')
    saveToken(r)
    if (hello.remembered === true) GM_setValue(GRANT,r.grant)
    else GM_deleteValue(GRANT)
    return test()
  }
  function validateItems(items) {
    if (!Array.isArray(items) || items.length < 1 || items.length > MAX ||
        !items.every(x => typeof x === 'string' && /^[1-9][0-9]{0,11}:[1-9][0-9]{0,11}$/.test(x)) ||
        new Set(items).size !== items.length) fail('Invalid Stardew Valley batch (1–500 unique exact files)')
    return items
  }
  async function manifest(items) {
    validateItems(items)
    const bytes = new TextEncoder().encode(BATCH_PROTOCOL + '\n' + GAME + '\n' + items.join('\n') + '\n')
    const hash = await crypto.subtle.digest('SHA-256', bytes)
    return { id: Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join(''), items: [...items] }
  }
  function selection(entries) {
    if (!Array.isArray(entries) || entries.some(e => e?.mod?.gameDomain !== GAME)) fail('Only a Stardew Valley list can be registered')
    return validateItems(entries.map(e => String(e.mod.modId) + ':' + String(e?.file?.id)))
  }
  async function batchRequest(m, route, method, extra = {}) {
    const r = await authorized('usf3/' + route, method, { 'X-CB-Batch': m.id, ...extra })
    if (!r || r.protocol !== BATCH_PROTOCOL || r.game !== GAME || r.batch !== m.id ||
        r.total !== m.items.length || !Number.isInteger(r.received) || r.received < 0 || r.received > r.total ||
        !Number.isInteger(r.offset) || r.offset < 0 || r.offset > r.received ||
        typeof r.items !== 'string' || !['STAGING','REGISTERED'].includes(r.state) ||
        (r.state === 'REGISTERED' && r.received !== r.total)) fail('Invalid batch acknowledgement')
    return r
  }
  async function register(m) {
    await liveSession()
    const initial = await batchRequest(m, 'begin', 'POST', { 'X-CB-Total': String(m.items.length) })
    if (initial.offset !== 0 || initial.items !== '') fail('Invalid batch acknowledgement')
    // Authenticate any previously accepted prefix before resuming. No implicit downloads.
    for (let offset = 0; offset < initial.received; offset += PAGE) {
      const ack = await batchRequest(m, 'status', 'GET', { 'X-CB-Offset': String(offset) })
      const expected = m.items.slice(offset, Math.min(offset + PAGE, ack.received)).join(',')
      if (ack.offset !== offset || ack.received < initial.received || ack.items !== expected)
        fail('Invalid batch acknowledgement')
    }
    for (let offset = initial.received; offset < m.items.length; offset += PAGE) {
      const page = m.items.slice(offset, offset + PAGE)
      const ack = await batchRequest(m, 'page', 'POST', { 'X-CB-Offset': String(offset), 'X-CB-Items': page.join(',') })
      if (ack.offset !== offset || ack.items !== page.join(',') || ack.received < offset + page.length)
        fail('Invalid batch acknowledgement')
    }
    const receipt = await batchRequest(m, 'commit', 'POST')
    if (receipt.state !== 'REGISTERED' || receipt.received !== m.items.length ||
        receipt.offset !== 0 || receipt.items !== '') fail('Invalid batch acknowledgement')
    if (GM_getValue(BATCH_KEY, null)?.id === m.id) GM_deleteValue(BATCH_KEY)
    return receipt
  }
  async function registerSelection(entries) {
    const m = await manifest(selection(entries))
    const pending = GM_getValue(BATCH_KEY, null)
    if (pending && pending.id !== m.id) fail('Another batch is pending; resume it first')
    await liveSession()
    GM_setValue(BATCH_KEY, m)
    if (GM_getValue(BATCH_KEY, null)?.id !== m.id) fail('Another batch is pending; resume it first')
    return register(m)
  }
  async function resumeBatch() {
    const pending = GM_getValue(BATCH_KEY, null)
    if (!pending) fail('No pending batch')
    const m = await manifest(pending.items)
    if (m.id !== pending.id) fail('Invalid saved batch')
    return register(m)
  }
  const receiptText = r => 'Cinderbox registered ' + r.received + '/' + r.total +
    ' files. Batch ' + r.batch.slice(0,12) + '… . No download or installation started.'
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function orchestrationRequest(m, route, method, extra = {}) {
    const r = await authorized('usf4/' + route, method, { 'X-CB-Batch': m.id, ...extra })
    if (!r || r.protocol !== 'cb-usf4' || r.batch !== m.id || r.total !== m.items.length ||
        !['READY','CLAIM','WAIT','DONE','BLOCKED'].includes(r.state) ||
        !['active','complete','review','blocked'].every(k => Number.isInteger(r[k]) && r[k]>=0 && r[k]<=r.total) ||
        r.active+r.complete+r.review+r.blocked+(r.cancelled??0)+(r.held??0)>r.total ||
        !['cancelled','held'].every(k=>r[k]===undefined||(Number.isInteger(r[k])&&r[k]>=0&&r[k]<=r.total)) ||
        !Number.isInteger(r.wait_ms) || r.wait_ms<0 || r.wait_ms>30000 ||
        (r.state==='CLAIM' ? (!Number.isInteger(r.index)||r.index<0||r.index>=r.total||
          r.item!==m.items[r.index]||typeof r.claim!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(r.claim))
          : (r.index!==-1||r.item!==''||r.claim!==''))) fail('Invalid orchestration acknowledgement')
    return r
  }
  function exactLink(raw,item) {
    if (typeof raw!=='string'||raw.length>2048||!/^nxm:\/\//.test(raw)||!/^[!-~]+$/.test(raw)) return false
    try {
      const url=new URL(raw), [mod,file]=item.split(':')
      return url.protocol==='nxm:' && url.hostname==='stardewvalley' && !url.username && !url.password &&
        !url.port && !url.hash && url.pathname==='/mods/'+mod+'/files/'+file &&
        url.searchParams.getAll('key').length===1 && !!url.searchParams.get('key') &&
        url.searchParams.getAll('expires').length===1 && /^\d{1,12}$/.test(url.searchParams.get('expires')) &&
        Number(url.searchParams.get('expires'))>Date.now()/1000
    } catch (_) { return false }
  }
  async function startDownloads(entries, resolveLink, slots, onProgress = () => {}) {
    const m=await manifest(selection(entries))
    if(typeof resolveLink!=='function') fail('Resolver unavailable')
    if(!/^[1-4]$/.test(String(slots))) fail('Choose 1–4 native jobs')
    if(orchestrating) fail('A Cinderbox run is already active')
    stopRequested=false;orchestrating=true
    try {
      const initial=await orchestrationRequest(m,'start','POST',{'X-CB-Slots':String(slots)})
      if(initial.state!=='READY') fail('Invalid orchestration acknowledgement')
      GM_setValue(RUN_KEY,m)
      const report = r => { try { onProgress({batch:r.batch,state:r.state,total:r.total,active:r.active,
        review:r.review,complete:r.complete,blocked:r.blocked,cancelled:r.cancelled??0,held:r.held??0}) } catch (_) {} }
      report(initial)
      let last=initial
      while(!stopRequested) {
        last=await orchestrationRequest(m,'next','POST')
        report(last)
        if(last.state==='DONE'||last.state==='BLOCKED') return last
        if(last.state==='WAIT') { await delay(Math.max(1000,last.wait_ms));continue }
        if(last.state!=='CLAIM') fail('Invalid orchestration acknowledgement')
        const headers={'X-CB-Claim':last.claim,'X-CB-Index':String(last.index)}
        const release=async()=>{try{await orchestrationRequest(m,'release','POST',headers)}catch(_){/* bounded lease expires; never replay a handoff */}}
        if(stopRequested) {await release();break}
        // Only a native claim is authority to ask the existing resolver for this exact file.
        // No direct file URL, API key, cookies or bulk credential cache is used.
        let res
        try { res=await resolveLink(entries[last.index]) } catch (_) { res={error:'network'} }
        if(stopRequested) {await release();break}
        try {
        if(!exactLink(res?.url,last.item)) {
          const reason=res?.error==='rate-limited' ? 'RATE_LIMITED'
            : ['cloudflare-challenge','http-401','http-403'].includes(res?.error) ? 'AUTH_REQUIRED'
            : res?.error==='no-nxm' ? 'NO_NXM' : 'RETRY'
          last=await orchestrationRequest(m,'fail','POST',{...headers,'X-CB-Reason':reason})
        } else {
          const raw=res.url
          last=await orchestrationRequest(m,'submit','POST',{...headers,'X-CB-Link-A':raw.slice(0,700),
            'X-CB-Link-B':raw.slice(700,1400),'X-CB-Link-C':raw.slice(1400)})
        }
        } catch (e) {
          if (e.message !== 'Local HTTP 409') throw e
          // Native control or lease expiry invalidated this claim before allocation. Discard link.
        }
        report(last)
        // The original list and download history remain untouched. Wait between fresh provider requests.
        await delay(2500)
      }
      return {...last,state:'STOPPED'}
    } finally {orchestrating=false}
  }
  async function currentManifest() {
    const saved=GM_getValue(RUN_KEY,null)
    if(!saved) fail('No active batch snapshot; start the registered batch first')
    const m=await manifest(saved.items)
    if(m.id!==saved.id) fail('Invalid saved batch')
    return m
  }
  async function managementRequest(m,offset,action=null,index=null,revision=null) {
    const headers={'X-CB-Batch':m.id,'X-CB-Offset':String(offset)}
    if(action!==null) Object.assign(headers,{'X-CB-Action':action,'X-CB-Index':String(index),'X-CB-Revision':String(revision)})
    const r=await authorized(action===null?'usf6/status':'usf6/control',action===null?'GET':'POST',headers)
    const safeInt=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max
    const reasons=['AWAITING_LINK','RETRY_DELAY','RATE_LIMITED','AUTH_REQUIRED','NO_NXM','ADMISSION_BUSY','DUPLICATE','ADMISSION_REFUSED','RESOLVING','QUEUED','TRANSFERRING','VALIDATING','INSTALLING','AWAITING_REVIEW','INSTALL_CONFIRMED','COMPLETION_UNVERIFIED','DISCARDED','CANCELLED','TRANSFER_FAILED','INTERRUPTED','VERIFY_REQUIRED','TRACKING_UNAVAILABLE','IDENTITY_MISMATCH','MISSING_RECEIPT','PAUSED','CANCELLED_PENDING','OUTCOME_UNAVAILABLE','UNKNOWN']
    const states=['READY','SUBMITTING','ADMITTED','REVIEW','COMPLETE','BLOCKED','PAUSED','CANCELLED','FAILED']
    if(!r||r.protocol!=='cb-usf6'||r.batch!==m.id||r.total!==m.items.length||r.offset!==offset||
      !safeInt(r.revision)||typeof r.paused!=='boolean'||typeof r.requested!=='boolean'||
      (action===null?r.requested:r.revision<=revision)||
      !r.counts||Object.keys(r.counts).length!==states.length||!states.every(k=>safeInt(r.counts[k],r.total))||states.reduce((n,k)=>n+r.counts[k],0)!==r.total||
      r.diagnostic_version!==1||!safeInt(r.installed,r.counts.COMPLETE)||!safeInt(r.unverified,r.counts.COMPLETE)||
      r.installed+r.unverified!==r.counts.COMPLETE||!safeInt(r.discarded,r.counts.CANCELLED)||
      !Array.isArray(r.rows)||r.rows.length!==Math.min(20,m.items.length-offset)||
      new Set(r.rows.map(x=>x?.rank)).size!==r.rows.length||
      !r.rows.every((x,i)=>x&&x.index===offset+i&&x.item===m.items[x.index]&&states.includes(x.state)&&
        safeInt(x.rank,m.items.length-1)&&safeInt(x.attempts,3)&&safeInt(x.received)&&safeInt(x.bytes)&&
        reasons.includes(x.reason)&&typeof x.retryable==='boolean'&&
        (x.state==='COMPLETE'?['INSTALL_CONFIRMED','COMPLETION_UNVERIFIED'].includes(x.reason):!['INSTALL_CONFIRMED','COMPLETION_UNVERIFIED'].includes(x.reason))&&
        (x.reason!=='DISCARDED'||x.state==='CANCELLED')&&(!x.retryable||['FAILED','BLOCKED','CANCELLED'].includes(x.state)))) fail('Invalid batch management acknowledgement')
    return r
  }
  const snapshots = new WeakMap()
  async function status(offset = 0) {
    const m = await currentManifest()
    if (!Number.isInteger(offset)||offset<0||offset>=m.items.length) fail('Invalid batch management input')
    const result = await managementRequest(m,offset)
    snapshots.set(result,{m,offset,revision:result.revision})
    // Freeze exact rows and counts so callers cannot change identity or eligible actions.
    result.rows.forEach(Object.freeze);Object.freeze(result.rows);Object.freeze(result.counts)
    return Object.freeze(result)
  }
  async function control(snapshot,action,index=0) {
    const binding=snapshots.get(snapshot)
    if(!binding)fail('Invalid batch management input')
    const m=await currentManifest()
    if(m.id!==binding.m.id)fail('Invalid batch management input')
    const all=['PAUSE_BATCH','RESUME_BATCH','CANCEL_PENDING','PAUSE','RESUME','CANCEL','RETRY','UP','DOWN']
    if(!all.includes(action)||!Number.isInteger(index))fail('Invalid batch management input')
    const batchAction=all.slice(0,3).includes(action)
    const row=snapshot.rows.find(x=>x.index===index)
    if(!batchAction&&(!row||(action==='RETRY'&&!row.retryable)))fail('Invalid batch management input')
    snapshots.delete(snapshot) // one local intent; refresh after a refusal or lost acknowledgement
    const result=await managementRequest(m,binding.offset,action,batchAction?0:index,binding.revision)
    snapshots.set(result,{m,offset:result.offset,revision:result.revision})
    result.rows.forEach(Object.freeze);Object.freeze(result.rows);Object.freeze(result.counts)
    return Object.freeze(result)
  }
  async function test() {
    try {
      const result = await authorized('ping','GET')
      lastProof = Date.now()
      return result
    } catch(e) { lastProof=null;throw e }
  }
  const offline = e => /^Local connection (failed|timed out)$/.test(e?.message)
  function openApp(launch) {
    if (typeof launch !== 'function') fail('Cinderbox launch unavailable')
    // Fixed URI only: never append a grant, token, batch or provider link.
    launch(WAKE_URI)
  }
  async function waitForWake(epoch) {
    // Bounded read-only health checks. No command is dispatched until authentication.
    // On returning from Android's app switch, try once even if timers were suspended.
    for (let attempt=0;attempt<12;attempt++) {
      if (epoch!==generation || !remembered()) fail('Connection revoked')
      try { return await test() }
      catch (e) {
        if (!offline(e)) throw e
        if (attempt===11) fail('Cinderbox did not connect; open the app and return to Nexus')
        await delay(500)
      }
    }
  }
  function prepareConnection(launch) {
    if (!remembered()) return Promise.resolve(null) // legacy temporary sessions
    const epoch = generation
    if (lastProof===null || Date.now()-lastProof>60000) {
      // Unknown/cold process: launch synchronously in the trusted click, not
      // after a failed async HTTP call that may lose Firefox user activation.
      openApp(launch)
      return waitForWake(epoch)
    }
    return test().catch(e=>{
      if (!offline(e)) throw e
      // A recently verified process may have died. The caller exposes a
      // trusted retry button if the browser rejects an asynchronous launch.
      if (epoch!==generation || !remembered()) fail('Connection revoked')
      openApp(launch)
      return waitForWake(epoch)
    })
  }
  async function revoke() { await authorized('revoke','POST'); forgetSession();return true }
  function connection() {
    try { const s=session();return {paired:true,remembered:remembered(),seconds:Math.max(0,Math.ceil((s.expires-Date.now())/1000))} }
    catch (_) {return {paired:false,remembered:remembered(),seconds:0}}
  }
  function saved() {
    const pending=GM_getValue(BATCH_KEY,null),run=GM_getValue(RUN_KEY,null)
    const summary=x=>x&&typeof x.id==='string'&&/^[0-9a-f]{64}$/.test(x.id)&&Array.isArray(x.items)&&
      x.items.length>0&&x.items.length<=MAX?{id:x.id,total:x.items.length}:null
    return {pending:summary(pending),run:summary(run),running:orchestrating}
  }
  const stop=()=>{stopRequested=true}
  function forgetSession(){stop();lastProof=null;generation++;GM_deleteValue(KEY);GM_deleteValue(GRANT)}
  function forgetPending(){if(orchestrating)fail('A Cinderbox run is already active');GM_deleteValue(BATCH_KEY)}
  const safeError=e=>{
    const message=e instanceof Error?e.message:''
    return /^(Local HTTP [0-9]{3}|Local connection (failed|timed out|aborted)|Unexpected endpoint|Invalid response|No live session; start a fresh test in Cinderbox|Invalid proof|Revocation not confirmed|Unexpected local service|Code must be exactly 9 digits|Invalid pairing response|Connection revoked|Cinderbox launch unavailable|Cinderbox did not connect; open the app and return to Nexus|Invalid Stardew Valley batch \(1–500 unique exact files\)|Only a Stardew Valley list can be registered|Invalid batch acknowledgement|Another batch is pending; resume it first|No pending batch|Invalid saved batch|Invalid orchestration acknowledgement|Resolver unavailable|Choose 1–4 native jobs|No active batch snapshot; start the registered batch first|Invalid batch management (input|acknowledgement)|A Cinderbox run is already active)$/.test(message)?message:'Local request unavailable'
  }
  return Object.freeze({pair,test,openApp,prepareConnection,revoke,connection,saved,registerSelection,resumeBatch,startDownloads,status,control,stop,forgetSession,forgetPending,safeError})
})()

/* NexusBatchDownloadX USF08 first-party Cinderbox panel; GPL-3.0-or-later. */
const CINDERBOX_PANEL = (() => {
  'use strict'
  const api = CINDERBOX_USF, SLOT_KEY = 'CinderboxUSF08SlotsV1'
  let current = null, busy = false, starting = false, startGeneration = 0, lastProgress = null, message = ''
  const launch = uri => window.location.assign(uri)
  const prepare = () => api.prepareConnection(launch)
  const slots = () => /^[1-4]$/.test(String(GM_getValue(SLOT_KEY,1))) ? Number(GM_getValue(SLOT_KEY,1)) : 1
  function setSlots(value) { if (/^[1-4]$/.test(String(value))) GM_setValue(SLOT_KEY,Number(value)) }
  const node = (tag, text='', cls='') => {
    const el=document.createElement(tag)
    if(cls)el.className=cls
    if(text)el.textContent=text
    return el
  }
  const line = (text,cls='nbd-field-hint') => node('div',text,cls)
  function button(label,key,fn,{kind='ghost',disabled=false}={}) {
    const b=node('button',label,'nbd-btn nbd-'+kind)
    b.type='button';b.disabled=disabled;b.dataset.cbKey=key
    b.addEventListener('click',event=>{
      if(!event.isTrusted||b.disabled||!b.isConnected)return
      event.preventDefault();event.stopPropagation()
      fn()
    })
    return b
  }
  function group(...children) {const el=node('div','','nbd-cb-actions');el.append(...children);return el}
  function section(parent,title) {parent.append(node('div',title,'nbd-section-title'))}
  function slotsSelect() {
    const select=node('select');select.dataset.cbKey='slots';select.setAttribute('aria-label','Maximum in-flight native jobs')
    for(let i=1;i<=4;i++){const opt=node('option',String(i));opt.value=String(i);select.append(opt)}
    select.value=String(slots())
    select.addEventListener('change',e=>{if(e.isTrusted&&select.isConnected){setSlots(select.value);renderCurrent()}})
    return select
  }
  function renderCurrent() {
    const state=current
    if(!state||state.panel.closed)return
    if(state.panel.pointerDown){state.panel.deferred=()=>{if(current===state)renderCurrent()};return}
    render(state)
  }
  function resultMessage(r) {
    return 'Registered '+r.received+'/'+r.total+' files · '+r.batch.slice(0,12)+'…'
  }
  async function action(task,success) {
    if(busy)return
    busy=true;message='Working…';renderCurrent()
    try {
      const result=await task()
      if(result!==null)message=success(result)
      else message=''
    }catch(e){message=api.safeError(e)+'. Check Cinderbox and refresh before repeating.'}
    finally {busy=false;renderCurrent()}
  }
  function ask(state,text,fn) {
    if(state!==current||state.panel.closed)return
    state.confirmation={text,fn};renderCurrent()
  }
  function render(state) {
    const {panel:p,context}=state
    if(p.closed)return
    const active=p.body.contains(document.activeElement)?document.activeElement.dataset.cbKey:null
    const scroll=p.body.scrollTop
    const conn=api.connection(), saved=api.saved(), entries=context.entries()
    const connected=conn.paired||conn.remembered
    const activeRun=starting||saved.running, blocked=busy||activeRun||!context.canStart()
    if(state.snapshot && state.snapshot.batch!==saved.run?.id){state.snapshot=null;state.offset=0}
    if(saved.run && state.offset>=saved.run.total)state.offset=0
    p.body.replaceChildren()
    if (context.exportZip) {
      const exportable=entries.some(e=>e.mod.gameDomain==='stardewvalley')
      p.body.append(line('Download the selected mods together, then import the ZIP or ZIP parts in Cinderbox. No pairing required.'),
        group(button('Download ZIP for Cinderbox','export-zip',()=>context.exportZip(),{kind:'primary',disabled:busy||activeRun||!exportable||!context.canStart()})))
    }
    // Native pairing secret is entered only in browser chrome, not in page DOM.
    section(p.body,'Optional direct connection')
    p.body.append(line(conn.remembered?'Direct connection remembered · opens Cinderbox when needed':conn.paired?'Paired locally · '+Math.ceil(conn.seconds/60)+' min remaining':'Not connected. Enable direct connection in Cinderbox once.'))
    p.body.append(group(
      button(conn.remembered?'Reconnect':'Pair once & test','pair',()=>{
        if (conn.remembered) return action(async()=>{return (await prepare())??api.test()},r=>'Connection authenticated · reply #'+r.pings)
        const code=window.prompt('Enter the 9-digit one-time code shown in Cinderbox. The code is not stored in this page.')
        if(code===null)return
        action(()=>api.pair(code),r=>'Connection authenticated · reply #'+r.pings)
      },{kind:'primary',disabled:busy||activeRun}),
      button('Test connection','test',()=>action(async()=>{return (await prepare())??api.test()},r=>'Connection authenticated · reply #'+r.pings),{disabled:!connected||busy}),
      button('Open Cinderbox','open-app',()=>{try{api.openApp(launch);message='Return to Nexus to continue.'}catch(e){message=api.safeError(e)}renderCurrent()},{disabled:busy||activeRun}),
      button('Revoke','revoke',()=>ask(state,'Revoke browser access? Direct connection will require authorization again. Previously admitted native downloads are not cancelled.',()=>action(api.revoke,()=>{state.snapshot=null;return 'Connection revoked.'})),{disabled:!connected||busy}),
      button('Forget connection','forget-session',()=>ask(state,'Forget this browser connection? Revoke access in Cinderbox too if you want to remove native trust.',()=>{api.forgetSession();state.snapshot=null;message='Local session forgotten.';renderCurrent()}),{disabled:!connected||busy})
    ))
    section(p.body,'Download list')
    p.body.append(line(entries.length+' selected exact files · registered batches do not change your download list.'))
    p.body.append(group(
      button('Register list','register',()=>{
        const frozen=context.entries()
        ask(state,'Register '+frozen.length+' exact files? No download or installation will start.',()=>{
          if(!context.canStart()){message='Stop the other download run first.';renderCurrent();return}
          action(async()=>{await prepare();return api.registerSelection(frozen)},resultMessage)
        })
      },{disabled:blocked||!connected||!entries.length,kind:'primary'}),
      button('Resume registration','resume-registration',()=>action(async()=>{await prepare();return api.resumeBatch()},resultMessage),{disabled:blocked||!connected||!saved.pending}),
      button('Forget pending snapshot','forget-pending',()=>ask(state,'Forget the pending browser snapshot? Native registration remains.',()=>action(()=>{api.forgetPending();return true},()=> 'Pending browser snapshot forgotten.')),{disabled:blocked||!saved.pending})
    ))
    if(saved.pending)p.body.append(line('Pending registration: '+saved.pending.id.slice(0,12)+'… · '+saved.pending.total+' files'))
    const slotRow=node('div','','nbd-cb-slots')
    slotRow.append(node('label','Maximum in-flight native jobs'),slotsSelect())
    p.body.append(slotRow,line('Native archive transfers remain serial. Every archive requires approval in Cinderbox.'))
    function begin(registerFirst) {
      const frozen=context.entries(), limit=slots()
      const verb=registerFirst?'Register and download ':'Start '
      ask(state,verb+frozen.length+' exact files with '+limit+' in-flight native jobs? Every archive still needs approval.',()=>{
        if(starting||busy||!context.canStart()){message='Stop the other download run first.';renderCurrent();return}
        const attempt=++startGeneration
        starting=true;lastProgress=null;state.snapshot=null;state.offset=0;message='Connecting to Cinderbox…';renderCurrent()
        let connection
        try {connection=prepare()} catch(e){connection=Promise.reject(e)}
        Promise.resolve(connection).then(async()=>{
          if(attempt!==startGeneration)return null
          if(!context.canStart())throw new Error('A Cinderbox run is already active')
          if(registerFirst)await api.registerSelection(frozen)
          if(attempt!==startGeneration)return null
          if(!context.canStart())throw new Error('A Cinderbox run is already active')
          message='Starting native handoffs…';renderCurrent()
          return context.start(frozen,limit,r=>{lastProgress=r;renderCurrent()})
        }).then(r=>{if(r)message='Batch '+r.state.toLowerCase()+'. Refresh native status for installation outcomes.'})
          .catch(e=>{message=api.safeError(e)+'. Inspect native state before repeating.'})
          .finally(()=>{starting=false;renderCurrent()})
      })
    }
    p.body.append(group(
      button('Download with Cinderbox','download',()=>begin(true),{kind:'primary',disabled:blocked||!connected||!entries.length}),
      button('Start registered downloads','start',()=>begin(false),{disabled:blocked||!connected||!entries.length}),
      button('Stop requesting links','stop',()=>{startGeneration++;api.stop();message='Stopping new link requests; admitted transfers continue.';renderCurrent()},{kind:'danger',disabled:!activeRun})
    ))
    if(lastProgress)p.body.append(line(lastProgress.state+' · '+lastProgress.review+' awaiting review · '+lastProgress.active+' in flight · '+lastProgress.blocked+' blocked','nbd-note'))
    section(p.body,'Native batch')
    if(saved.run)p.body.append(line('Batch '+saved.run.id.slice(0,12)+'… · '+saved.run.total+' files'))
    else p.body.append(line('Start a registered batch to view its native status.'))
    p.body.append(group(button('Refresh status','refresh',()=>action(async()=>{
      await prepare();const result=await api.status(state.offset);state.snapshot=result;return result
    },()=> 'Native status refreshed.'),{disabled:busy||!connected||!saved.run})))
    // If this page belongs to a previous run, never present its controls.
    const snapshot=state.snapshot?.batch===saved.run?.id?state.snapshot:null
    if(snapshot) {
      p.body.append(line(snapshot.installed+' confirmed installations · '+snapshot.discarded+' discarded · '+snapshot.unverified+' unverified completions','nbd-note'))
      p.body.append(line(Object.entries(snapshot.counts).filter(([,n])=>n>0).map(([k,n])=>n+' '+k.toLowerCase()).join(' · ')))
      const doControl=(name,index)=>ask(state,
        name==='CANCEL_PENDING'?'Cancel only unallocated files? Admitted jobs and reviews remain.':
        name.replaceAll('_',' ').toLowerCase()+(name.endsWith('BATCH')?' handoffs for this batch?':' for '+snapshot.rows.find(x=>x.index===index)?.item+'?'),
        ()=>action(async()=>{await prepare();const result=await api.control(snapshot,name,index);state.snapshot=result;return result},
          r=>r.requested?'Native transfer action requested; refresh to verify.':'Batch state saved.'))
      p.body.append(group(
        button(snapshot.paused?'Resume handoffs':'Pause handoffs','pause-batch',()=>doControl(snapshot.paused?'RESUME_BATCH':'PAUSE_BATCH',0),{disabled:busy||!connected}),
        button('Cancel pending','cancel-pending',()=>doControl('CANCEL_PENDING',0),{disabled:busy||!connected,kind:'danger'})
      ))
      for(const row of snapshot.rows) {
        const item=node('article','','nbd-cb-row')
        const title=node('strong',(row.index+1)+'. '+row.item+' · '+row.state.toLowerCase())
        item.append(title,line(row.reason.replaceAll('_',' ').toLowerCase()+' · priority '+(row.rank+1)))
        if(row.bytes>0) {
          const progress=node('progress');progress.max=row.bytes;progress.value=Math.min(row.received,row.bytes)
          progress.setAttribute('aria-label','Transfer progress for '+row.item)
          item.append(progress,line(Math.floor(progress.value/progress.max*100)+'% · '+row.received+' / '+row.bytes+' bytes'))
        }
        const controls=[]
        const add=(name,label,kind='ghost')=>controls.push(button(label,name+'-'+row.index,()=>doControl(name,row.index),{kind,disabled:busy||!connected}))
        if(row.state==='READY') {add('UP','Up');add('DOWN','Down')}
        if(row.state==='ADMITTED')add('PAUSE','Pause')
        if(row.state==='PAUSED')add('RESUME','Resume')
        if(['READY','ADMITTED','PAUSED'].includes(row.state))add('CANCEL','Cancel','danger')
        if(row.retryable)add('RETRY','Retry')
        if(controls.length)item.append(group(...controls))
        p.body.append(item)
      }
      const page=(offset)=>action(async()=>{await prepare();const result=await api.status(offset);state.offset=offset;state.snapshot=result;return result},()=> 'Native status refreshed.')
      p.body.append(group(
        button('Previous','prev',()=>page(Math.max(0,state.offset-20)),{disabled:busy||state.offset===0||!connected}),
        line((state.offset+1)+'–'+Math.min(state.offset+20,snapshot.total)+' / '+snapshot.total),
        button('Next','next',()=>page(state.offset+20),{disabled:busy||state.offset+20>=snapshot.total||!connected})
      ))
    }
    if(state.confirmation) {
      const confirm=state.confirmation
      const box=node('div','','nbd-cb-confirm nbd-note')
      box.append(line(confirm.text),group(
        button('Confirm','confirm',()=>{if(state.confirmation!==confirm)return;state.confirmation=null;confirm.fn();renderCurrent()},{kind:'primary',disabled:busy}),
        button('Back','abort',()=>{state.confirmation=null;renderCurrent()})
      ))
      p.body.prepend(box)
    }
    // Keep confirmation and feedback in the sticky panel toolbar/footer, not alerts.
    p.footer.replaceChildren()
    const feedback=line(message||'','nbd-cb-feedback')
    feedback.setAttribute('role','status')
    p.footer.append(feedback,button('Close','close',()=>context.close()))
    p.body.scrollTop=scroll
    if(active)p.body.querySelectorAll('[data-cb-key]').forEach(el=>{if(el.dataset.cbKey===active)el.focus({preventScroll:true})})
    if(state.confirmation)p.body.querySelector('.nbd-cb-confirm')?.scrollIntoView({block:'nearest'})
  }
  function mount(panel,context) {
    current={panel,context,offset:0,snapshot:null,confirmation:null}
    panel.body.classList.add('nbd-cb')
    render(current)
    // Explicit panel opening may check an already remembered connection;
    // no launch, mutation, or pairing occurs during this read-only preflight.
    if(api.connection().remembered)api.test().catch(()=>{})
  }
  return Object.freeze({mount,slots,setSlots})
})()



/*
 * Two parts in one script:
 *
 *  1. Nexus No Wait ++ v2.2.10 by Torkelicious, GPL-3.0-or-later
 *     https://github.com/torkelicious/nexus-no-wait-pp
 *     Handles individual mod pages. Its logic is unchanged apart from small hooks that route
 *     errors to the shared notifications, record started downloads, and expose its settings
 *     to the combined Settings window.
 *
 *  2. Nexus Batch Download: download list, mod-card checkboxes, file picker, collections,
 *     requirements, the download queue, and saving into a folder, a zip or a mod manager.
 *
 * If you also have the standalone "Nexus No Wait ++" installed, disable it to avoid double handling.
 */

;(function () {
  'use strict'

  const HOOKS = { notify: null, onStarted: null }

  /* =====================================================================
   * Part 1: Nexus No Wait ++ (bundled)
   * ===================================================================== */
  const NNW_VERSION = '2.2.10'
  const NNW = (function () {
    'use strict'

    // config / state
    const CONFIG_KEY = 'NexusNoWaitPP'
    const AUDIO_CACHE_KEY = 'NexusNoWaitPP_ErrorSoundCache'
    const ERROR_RETRY_KEY = 'NexusNoWaitPP_ErrorPageRetry'
    const ERROR_RETRY_DELAYS = [30000, 60000, 120000]
    const DEFAULTS = { AutoStartDownload: true, AutoCloseTab: true, VpnMode: false, ChallengeRetry: true, SkipRequirements: true, ShowAlertsOnError: true, PlayErrorSound: true, ErrorSoundUrl: 'https://github.com/torkelicious/nexus-no-wait-pp/raw/cf4fdca1cde74a173ac115e95eb1c8ffeb19a4ae/errorsound.mp3', HandleArchivedFiles: true, DownloadButtonColor: false, OverrideFileNames: false, ForceModManagerDownload: false, CloseTabDelay: 2000, RequestTimeout: 30000, RequestMethod: 'gm' }

    function loadConfig() {
        try {
            let raw = typeof GM_getValue === 'function' ? GM_getValue(CONFIG_KEY, null) : null
            if (typeof raw === 'string') raw = JSON.parse(raw)
            const parsed = { ...DEFAULTS, ...(raw || {}) }
            logEvent('debug', 'config:load', { activeConfig: parsed })
            return parsed
        } catch (e) {
            Logger.warn('Failed to load config, using defaults', e)
            return { ...DEFAULTS }
        }
    }

    function cleanResetConfig() {
        logEvent('info', 'config:reset-requested')
        Object.assign(cfg, DEFAULTS)
        if (typeof GM_setValue === 'function') GM_setValue(CONFIG_KEY, JSON.stringify(cfg))
        location.reload()
    }

    // logging
    const Logger = ['debug', 'info', 'warn', 'error'].reduce((o, lvl) => {
        o[lvl] = (...a) => console[lvl](`[NexusNoWait++ v${NNW_VERSION} (bundled)]`, ...a)
        return o
    }, {})
    const logEvent = (level, event, data = {}) => Logger[level](event, data)

    let cfg = loadConfig()

    // prevent duplicate actions & state tracking
    const processing = new WeakSet(),
        handledArchive = new WeakSet(),
        handledForceNmm = new WeakSet(),
        attachedSlowDl = new WeakSet()
    const autoFiredIds = new Set()
    let nnwSettingDefs = []
    let errorRetryTimer = null,
        errorRetryUrl = null
    let listenersAttached = false,
        errorAudioPlayer = null,
        domObserver = null,
        domUpdateTimeout = null

    // network setup
    const gmXmlHttpRequest = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null
    if (!gmXmlHttpRequest) Logger.error('No GM XHR API available. Script may not function correctly.')

    // native fetch runs in-page
    // only usable same-origin since GitHub assets etc would hit CORS
    async function fetchRequest(url, opts = {}) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), opts.timeout ?? cfg.RequestTimeout)
        try {
            const res = await fetch(url, { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.data || undefined, credentials: 'include', redirect: 'follow', signal: controller.signal })
            const text = await res.text()
            let headers = ''
            res.headers.forEach((v, k) => (headers += `${k}: ${v}\n`))
            return { text, finalUrl: res.url, headers, status: res.status }
        } catch (e) {
            const timedOut = e?.name === 'AbortError'
            logEvent(timedOut ? 'warn' : 'error', timedOut ? 'network:timeout' : 'network:fetch-failed', { url, e: String(e) })
            return { text: '', finalUrl: '', headers: '', status: 0 }
        } finally {
            clearTimeout(timer)
        }
    }

    function isSameOrigin(url) {
        try {
            return new URL(url, location.href).hostname === location.hostname
        } catch {
            return false
        }
    }

    // background request via the userscript manager
    function gmXhr(url, opts = {}) {
        return new Promise(resolve => {
            if (!gmXmlHttpRequest) return resolve({ text: '', finalUrl: '', headers: '', status: 0 })
            const done = r => resolve({ text: r?.responseText || '', finalUrl: r?.finalUrl || '', headers: r?.responseHeaders || '', status: r?.status || 0 })
            gmXmlHttpRequest({
                method: opts.method || 'GET',
                ...opts,
                url,
                timeout: opts.timeout ?? cfg.RequestTimeout,
                headers: opts.headers || {},
                data: opts.data || null,
                onload: done,
                onerror: e => {
                    logEvent('error', 'network:failed', { url, e })
                    done()
                },
                ontimeout: () => {
                    logEvent('warn', 'network:timeout', { url })
                    done()
                }
            })
        })
    }

    function gmRequest(url, opts = {}) {
        if (cfg.RequestMethod === 'fetch' && isSameOrigin(url)) return fetchRequest(url, opts)
        return gmXhr(url, opts).then(res => {
            // kind of a last ditch fallback;
            // users can get a cf-mitigated: challenge back. then retry the same request once in-page
            if (cfg.ChallengeRetry && res?.status !== 0 && isSameOrigin(url) && isCloudflareChallenge(res)) {
                logEvent('warn', 'network:challenge-retry', { url })
                const headers = { ...(opts.headers || {}) }
                delete headers.Origin
                delete headers.Referer
                return fetchRequest(url, { ...opts, headers })
            }
            return res
        })
    }

    function isCloudflareChallenge(res) {
        if (!res) return false
        // cf-mitigated identifies a challenge; cf-ray/server only identify Cloudflare.
        if (/(?:^|\r?\n)cf-mitigated:[\t ]*challenge[\t ]*(?:\r?\n|$)/i.test(res.headers || '')) return true

        const text = String(res.text || '').trim()
        if (!text) return false
        // Filenames and other JSON data may contain challenge-like words.
        try {
            JSON.parse(text)
            return false
        } catch {}

        // Passive JS detection and embedded Turnstile widgets also appear on normal pages.
        return /cf-chl-interstitial|id\s*=\s*["']challenge-form["']|cf-browser-verification|window\._cf_chl_opt|challenge-platform\/h\/[\w-]+\/orchestrate\//i.test(text) || /<title\b[^>]*>\s*(?:just a moment[.!\u2026]*|attention required!?\s*(?:\||[-\u2013\u2014])?\s*cloudflare)\s*<\/title>/i.test(text)
    }

    // audio setup
    function initAudioPlayer(src) {
        errorAudioPlayer = new Audio(src)
        errorAudioPlayer.preload = 'auto'
        errorAudioPlayer.load()
    }

    function setupAudio() {
        if (!cfg.PlayErrorSound || !cfg.ErrorSoundUrl || errorAudioPlayer) return
        const cached = typeof GM_getValue === 'function' ? GM_getValue(AUDIO_CACHE_KEY, null) : null
        if (cached) return initAudioPlayer(cached)

        if (!gmXmlHttpRequest) return initAudioPlayer(cfg.ErrorSoundUrl)
        gmXmlHttpRequest({
            method: 'GET',
            url: cfg.ErrorSoundUrl,
            responseType: 'blob',
            onload: res => {
                if (res.status >= 200 && res.status < 300 && res.response) {
                    const reader = new FileReader()
                    reader.onloadend = () => {
                        if (typeof GM_setValue === 'function') GM_setValue(AUDIO_CACHE_KEY, reader.result)
                        initAudioPlayer(reader.result)
                    }
                    reader.readAsDataURL(res.response)
                } else initAudioPlayer(cfg.ErrorSoundUrl)
            },
            onerror: () => initAudioPlayer(cfg.ErrorSoundUrl),
            ontimeout: () => initAudioPlayer(cfg.ErrorSoundUrl)
        })
    }

    const playErrorSound = () => {
        if (errorAudioPlayer) {
            errorAudioPlayer.currentTime = 0
            errorAudioPlayer.play().catch(e => Logger.warn('Audio err:', e))
        }
    }

    // DOM & parsing utils
    const escapeAttr = str => String(str).replace(/[&"'<>]/g, m => ({ '&': '&amp;', '"': '&quot;', "'": '&#39;', '<': '&lt;', '>': '&gt;' })[m])
    const sanitizeFilename = name => (name ? String(name).replace(/\\/g, '/').split('/').pop().replace(/^\.+/, '').trim() || 'nexus_download' : name)
    const appendNmmParam = href => (!href || href.includes('nmm=1') ? href : `${href}${href.includes('?') ? '&' : '?'}nmm=1`)
    const isModPage = () => /\/mods\/\d+/.test(location.pathname)
    const REQUIREMENTS_URL_PATTERN = /ModRequirementsPopUp|tab=requirements/i
    const isRequirementsUrl = href => REQUIREMENTS_URL_PATTERN.test(href)

    function isNMMDownload(el, href = '') {
        if (href && (/^nxm:\/\//i.test(href) || href.includes('nmm=1') || href.includes('&nmm=1'))) return true
        if (!el) return false
        if (el.dataset?.nnwppIsNmm !== undefined) return el.dataset.nnwppIsNmm === '1'
        if (el.id === 'action-vortex' || el.id === 'action-nmm') return true
        return /(vortex|mod manager|manager download)/i.test((el.textContent || el.getAttribute('aria-label') || '').toLowerCase())
    }

    function getGameId(el = null) {
        const numeric = v => (/^\d+$/.test(String(v ?? '')) ? String(v) : null)
        // nearest clicked host container
        for (let n = el; n; n = n instanceof ShadowRoot ? n.host : n.parentNode) {
            if (n.tagName === 'MOD-DOWNLOAD-BUTTONS' || n.tagName === 'MOD-FILE-DOWNLOAD') {
                const id = numeric(n.getAttribute('game-id'))
                if (id) return id
            }
        }
        // page section container
        const sectionId = numeric(document.getElementById('section')?.dataset?.gameId)
        if (sectionId) return sectionId
        // one unique numeric game id anywhere in the DOM
        const ids = [...new Set(Array.from(document.querySelectorAll('[data-game-id], [game-id]'), n => numeric(n.dataset?.gameId || n.getAttribute('game-id'))).filter(Boolean))]
        if (ids.length === 1) return ids[0]
        // inline scripts
        for (const script of document.querySelectorAll('script')) {
            const m = script.textContent.match(/(?:game_id|gameId)\s*[:=]\s*["']?(\d+)/)
            if (m) return m[1]
        }
        Logger.warn('getGameId: no numeric game id found on page')
        return null
    }

    function decodeDownloadUrlValue(value) {
        return String(value || '')
            .replace(/\\\//g, '/')
            .replace(/&amp;|\\u0026/g, '&')
            .trim()
    }

    function parseDownloadURLFromResponse(text, isNMM) {
        if (!text) return null
        const raw = String(text)
        try {
            const j = JSON.parse(raw)
            const values = isNMM ? [j?.vortexDownloadUrl, j?.nmmDownloadUrl, j?.url, j?.data?.url, j?.downloadUrl] : [j?.downloadUrl, j?.url, j?.data?.url]
            const url = values
                .filter(v => typeof v === 'string')
                .map(decodeDownloadUrlValue)
                .find(v => isUsableDownloadUrl(v, isNMM))
            if (url) return { url }
        } catch {}
        for (const re of [/id=["']dl_link["'][^>]*value=["']([^"']+)["']/i, /data-download-url=["']([^"']+)["']/i, /const\s+downloadUrl\s*=\s*["']([^"']+)["']/i]) {
            const m = raw.match(re)
            if (m) {
                const url = decodeDownloadUrlValue(m[1])
                if (isUsableDownloadUrl(url, isNMM)) return { url }
            }
        }
        return null
    }

    function parseDownloadLink(text) {
        if (!text) return null
        const m = String(text)
            .replace(/&amp;/g, '&')
            .replace(/\\\//g, '/')
            .match(/nxm:\/\/[^\s"'<>]+/i)
        if (!m || !m[0].includes('?')) return null
        const p = new URLSearchParams(m[0].slice(m[0].indexOf('?') + 1))
        return p.has('key') && p.has('expires') && p.has('user_id') ? m[0] : null
    }

    function isUsableDownloadUrl(url, isNMM = null) {
        if (!url) return false
        const s = String(url)
        if (/^nxm:\/\//i.test(s)) return isNMM !== false && !!parseDownloadLink(s)
        let u
        try {
            u = new URL(s, location.href)
        } catch {
            return false
        }
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return false
        const h = u.hostname
        if (/(^|\.)nexus-cdn\.com$/.test(h)) return isNMM !== true
        if (/(^|\.)nexusmods\.com$/.test(h)) {
            const nmm = u.searchParams.get('nmm')
            if ((isNMM === false && nmm === '1') || (isNMM === true && nmm === '0')) return false
            return u.pathname.startsWith('/api/files/') || u.searchParams.has('file_id') || isRequirementsUrl(s) || (u.searchParams.has('expires') && u.searchParams.has('user_id'))
        }
        logEvent('debug', 'url:rejected', { url: s })
        return false
    }

    function getFilenameFromHead(h) {
        if (!h) return null
        if (typeof h === 'object') h = h['content-disposition'] || h['Content-Disposition'] || ''
        const m = String(h).match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/i)
        return m?.[1] ? m[1].replace(/['"]/g, '').trim() : null
    }

    // requirements detection
    function readRequirementsFlag(el) {
        if (!el?.getAttribute) return null
        let saw = false,
            has = false,
            err = false
        const check = (attr, isDep) => {
            const val = el.getAttribute(attr)
            if (val == null) return
            saw = true
            try {
                const p = JSON.parse(val)
                if (Array.isArray(p) && (isDep ? p.some(g => g?.files?.length > 0) : p.length > 0)) has = true
            } catch {
                err = true
            }
        }
        check('requirements', false)
        check('dependencies', true)
        if (!saw) return false
        if (has) return true
        return err ? null : false
    }

    function detectRequirements(elements) {
        let defFalse = false,
            candidate = false
        for (const el of elements) {
            if (!el) continue
            candidate = true
            const flag = readRequirementsFlag(el)
            if (flag === true) return { hasRequirements: true, unknown: false }
            if (flag === false) defFalse = true
        }
        return { hasRequirements: false, unknown: !defFalse && candidate }
    }

    // download resolution
    async function getDownloadUrl({ fileId, gameId, isNMM, href }) {
        if (!fileId && !href) return { url: null, error: 'Missing fileId' }
        if (href && /^nxm:\/\//i.test(href)) return parseDownloadLink(href) ? { url: href } : { url: null, error: 'Invalid nxm link' }

        const extract = r => {
            const candidates = [r.headers.match(/Location:\s*(nxm:\/\/[^\s]+)/i)?.[1], parseDownloadURLFromResponse(r.text, isNMM)?.url, parseDownloadLink(r.text), parseDownloadLink(r.finalUrl)]
            const link = candidates.find(url => isUsableDownloadUrl(url, isNMM)) || null
            if (!link && candidates.some(Boolean)) logEvent('debug', 'download:link-rejected', { candidates: candidates.filter(Boolean) })
            return link
        }

        if (href?.includes('/api/files/')) {
            const target = isNMM ? appendNmmParam(href) : href
            const res = await gmRequest(target, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
            if (isCloudflareChallenge(res)) return { url: null, error: 'cloudflare-challenge', blockedUrl: target }
            // a followed redirect is only trusted if it points at a download location
            let absolute = null
            try {
                absolute = new URL(target, location.href).href
            } catch {}
            const link = (res.finalUrl !== target && res.finalUrl !== absolute && isUsableDownloadUrl(res.finalUrl, isNMM) ? res.finalUrl : null) || extract(res)
            if (link) return { url: link }
        }

        let isDirectFile = false
        try {
            isDirectFile = /(^|\.)nexus-cdn\.com$/i.test(new URL(href, location.href).hostname)
        } catch {}
        if (isNMM && href && !isDirectFile) {
            const target = appendNmmParam(href)
            const res = await gmRequest(target, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
            if (isCloudflareChallenge(res)) return { url: null, error: 'cloudflare-challenge', blockedUrl: target }
            let link = extract(res)
            if (!link && isRequirementsUrl(target)) {
                const rm = res.text.match(/href=["']([^"']*?file_id[^"']*?)["']/i)
                if (rm) {
                    const followUp = await gmRequest(rm[1])
                    if (isCloudflareChallenge(followUp)) return { url: null, error: 'cloudflare-challenge', blockedUrl: rm[1] }
                    link = extract(followUp)
                }
            }
            if (link) return { url: link }
        }

        if (fileId) {
            const spoof = `https://www.nexusmods.com${location.pathname}?tab=files&file_id=${fileId}`
            if (gameId && /^\d+$/.test(String(gameId))) {
                logEvent('debug', 'download:generate', { fileId, gameId, isNMM })
                const res = await gmRequest('/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl', { method: 'POST', data: `fid=${encodeURIComponent(fileId)}&game_id=${encodeURIComponent(gameId)}${isNMM ? '&nmm=1' : ''}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Origin: 'https://www.nexusmods.com', Referer: href || spoof } })
                if (isCloudflareChallenge(res)) return { url: null, error: 'cloudflare-challenge', blockedUrl: href || spoof }
                const link = extract(res)
                if (link) return { url: link }
            } else {
                logEvent('warn', 'download:generate-skipped', { fileId, reason: 'no numeric game_id found on page' })
            }

            const pageRes = await gmRequest(href || spoof)
            if (isCloudflareChallenge(pageRes)) return { url: null, error: 'cloudflare-challenge', blockedUrl: href || spoof }
            const pageLink = extract(pageRes)
            if (pageLink) return { url: pageLink }
        }
        return { url: null, error: 'Could not resolve file link (are you logged in?)' }
    }

    async function normalizeDownloadUrl(url, isNMM) {
        if (!url || /^nxm:\/\//i.test(url)) return url
        if (url.includes('nexusmods.com') && url.includes('file_id=')) {
            try {
                const fileId = new URL(url, location.href).searchParams.get('file_id')
                if (fileId) return (await getDownloadUrl({ fileId, gameId: getGameId(), isNMM, href: url }))?.url || url
            } catch {}
        }
        return url
    }

    async function scrapeDeepDownloadLink(pageUrl, isNMM, fileId) {
        const expectedFileId = String(fileId || extractFileId(pageUrl) || '')
        // A files page can contain links for several files; never select the first one blindly.
        if (!/^[1-9]\d*$/.test(expectedFileId)) return null
        try {
            const res = await gmRequest(pageUrl)
            const re = /(?:main-file|file)=(["'])(.*?)\1/gi
            let m
            while ((m = re.exec(res.text)) !== null) {
                try {
                    const u = m[2]
                        .replace(/&quot;/g, '"')
                        .replace(/&amp;/g, '&')
                        .replace(/&#34;/g, '"')
                    const fd = JSON.parse(u)
                    const values = isNMM ? [fd.vortexDownloadUrl, fd.nmmDownloadUrl, fd.downloadUrl] : [fd.downloadUrl]
                    for (const value of values) {
                        if (typeof value !== 'string') continue
                        const dl = decodeDownloadUrlValue(value)
                        const metadataFileId = String(fd.id ?? fd.fileId ?? extractFileId(dl) ?? '')
                        if (metadataFileId === expectedFileId && isUsableDownloadUrl(dl, isNMM)) return dl
                    }
                } catch (e) {}
            }
            // An arbitrary CDN link does not prove which file (or download mode) it belongs to.
            return null
        } catch {
            return null
        }
    }

    // button state & execution
    function setButtonState(btn, state, msg) {
        if (!btn) return
        const txtEl = btn.querySelector('span.flex-label, span') || btn
        const sc = { waiting: { text: 'Please Wait...', color: 'orange' }, downloading: { text: 'Downloading!', color: 'green' }, error: { text: msg || 'Error', color: 'red' } }
        if (txtEl && btn.dataset?.nnwppOrigText === undefined) {
            btn.dataset.nnwppOrigText = txtEl.innerText
            btn.dataset.nnwppOrigColor = btn.style.color || ''
        }
        if (txtEl) txtEl.innerText = (sc[state] || sc.error).text
        if (cfg.DownloadButtonColor) btn.style.color = (sc[state] || sc.error).color
    }

    function restoreButtonState(btn, delay = 4000) {
        if (!btn?.dataset?.nnwppOrigText) return
        setTimeout(() => {
            const txtEl = btn.querySelector('span.flex-label, span') || btn
            if (txtEl) txtEl.innerText = btn.dataset.nnwppOrigText
            if (cfg.DownloadButtonColor) btn.style.color = btn.dataset.nnwppOrigColor || ''
        }, delay)
    }

    function handleError(btn, error) {
        const msg = { 'cloudflare-challenge': 'Nexus is showing a security check (Cloudflare) instead of the real response. Disable your VPN or clear it manually in a normal tab.' }[error] || error
        if (btn) setButtonState(btn, 'error', msg)
        Logger.error('Download Error:', msg)
        if (cfg.PlayErrorSound) playErrorSound()
        if (cfg.ShowAlertsOnError) HOOKS.notify ? HOOKS.notify(`Download error: ${msg}`, 'error') : alert(`Download error: ${msg}`)
    }

    // standalone error template
    const isNexusErrorPage = () => document.querySelector('body > h1')?.textContent.trim() === 'Something went wrong.' && [...document.querySelectorAll('body > div > p')].some(p => p.textContent.trim() === 'There seems to be an error. Please try again later.') && !!document.querySelector('a[href="https://nexusmods.statuspage.io/"], a[href="https://status.nexusmods.com"], a[href="https://status.nexusmods.com/"]')

    function cancelErrorPageRetry(reset = false) {
        clearTimeout(errorRetryTimer)
        errorRetryTimer = errorRetryUrl = null
        document.getElementById('nnwpp-error-recovery')?.remove()
        if (reset === true) {
            try {
                sessionStorage.removeItem(ERROR_RETRY_KEY)
            } catch {}
        }
    }

    function showErrorPageRetryStatus(message) {
        let notice = document.getElementById('nnwpp-error-recovery')
        if (!notice) {
            document.body.insertAdjacentHTML('beforeend', '<p id="nnwpp-error-recovery" role="status" style="margin:24px auto;padding:12px;max-width:640px;color:#fff;background:#29292e;border:1px solid #da8e35;line-height:1.5;"></p>')
            notice = document.getElementById('nnwpp-error-recovery')
        }
        if (notice.textContent !== message) notice.textContent = message
        return true
    }

    function recoverDownloadErrorPage() {
        const url = location.href,
            fileId = new URLSearchParams(location.search).get('file_id')
        if (!cfg.AutoStartDownload || !isModPage() || !/^[1-9]\d*$/.test(fileId || '') || !isNexusErrorPage()) {
            cancelErrorPageRetry(!!document.querySelector('mod-file-download'))
            return false
        }
        if (errorRetryUrl === url) return true
        cancelErrorPageRetry()
        errorRetryUrl = url

        const save = attempts => sessionStorage.setItem(ERROR_RETRY_KEY, JSON.stringify({ url, attempts }))
        const fail = e => {
            Logger.warn('Error-page recovery stopped:', e)
            return showErrorPageRetryStatus('NNW++: Automatic recovery stopped because the retry count could not be saved. Please reload manually.')
        }
        let attempts
        try {
            const stored = JSON.parse(sessionStorage.getItem(ERROR_RETRY_KEY) || 'null')
            attempts = stored?.url === url ? stored.attempts : 0
            if (!Number.isInteger(attempts) || attempts < 0) throw new Error('Invalid retry count')
            save(attempts)
        } catch (e) {
            return fail(e)
        }

        if (attempts >= ERROR_RETRY_DELAYS.length) return showErrorPageRetryStatus('NNW++: Nexus still shows an error after 3 automatic reloads. Automatic recovery has stopped; please try again later.')
        const delay = ERROR_RETRY_DELAYS[attempts]
        showErrorPageRetryStatus(`NNW++: Nexus returned an error. Reloading in ${delay / 1000} seconds (attempt ${attempts + 1}/${ERROR_RETRY_DELAYS.length}).`)
        errorRetryTimer = setTimeout(() => {
            errorRetryTimer = null
            if (!cfg.AutoStartDownload || location.href !== url || !isNexusErrorPage()) return cancelErrorPageRetry()
            try {
                save(attempts + 1)
            } catch (e) {
                return fail(e)
            }
            location.reload()
        }, delay)
        return true
    }

    function isDownloadHandoffUrl(url) {
        if (!isUsableDownloadUrl(url) || isRequirementsUrl(url)) return false
        if (/^nxm:\/\//i.test(url)) return true
        const target = new URL(url, location.href)
        return /(^|\.)nexus-cdn\.com$/.test(target.hostname) || target.pathname.startsWith('/api/files/') || (target.searchParams.has('expires') && target.searchParams.has('user_id'))
    }

    async function startDownloadFlow({ btn, fileId, isNMM, href, isAutoStart = false }) {
        if (btn) setButtonState(btn, 'waiting')
        logEvent('debug', isAutoStart ? 'download:auto-start' : 'download:start', { fileId, isNMM, href })
        const gameId = getGameId(btn)

        const { url, error, blockedUrl } = await getDownloadUrl({ fileId, gameId, isNMM, href })
        if (error) {
            if (cfg.VpnMode) {
                const fallbackUrl = blockedUrl || href || `https://www.nexusmods.com${location.pathname}?tab=files&file_id=${fileId}${isNMM ? '&nmm=1' : ''}`
                logEvent('info', 'Error encountered in VPN Mode. doing direct redirect.', { error, fallbackUrl })
                if (btn) setButtonState(btn, 'downloading')
                location.assign(fallbackUrl)
                if (btn) restoreButtonState(btn)
                return false
            }
            handleError(btn || null, error)
            return false
        }
        if (btn) setButtonState(btn, 'downloading')
        let finalUrl = await normalizeDownloadUrl(url, isNMM)
        if (!finalUrl) {
            if (cfg.VpnMode) {
                const fallbackUrl = href || `https://www.nexusmods.com${location.pathname}?tab=files&file_id=${fileId}${isNMM ? '&nmm=1' : ''}`
                logEvent('info', 'Normalization failed in VPN Mode. Going to:', { fallbackUrl })
                location.assign(fallbackUrl)
                if (btn) restoreButtonState(btn)
                return false
            }
            handleError(btn || null, 'Failed to resolve download URL')
            return false
        }

        if (isRequirementsUrl(finalUrl) && !cfg.SkipRequirements) {
            logEvent('info', 'Halting flow: File has requirements & SkipRequirements is false', { finalUrl })
            location.assign(finalUrl)
            return false
        }

        if (cfg.SkipRequirements && !/^nxm:\/\//i.test(finalUrl) && finalUrl.includes('nexusmods.com') && (finalUrl.includes('file_id=') || /\/files\/\d+/i.test(finalUrl)) && !finalUrl.includes('GenerateDownloadUrl') && !finalUrl.includes('nexus-cdn.com')) {
            const dl = await scrapeDeepDownloadLink(finalUrl, isNMM, fileId || extractFileId(href || finalUrl))
            if (dl) finalUrl = dl.includes('/api/files/') || dl.includes('GenerateDownloadUrl') ? (await getDownloadUrl({ href: dl, fileId: fileId || extractFileId(dl), gameId, isNMM }))?.url || dl : dl
        }

        if (!isDownloadHandoffUrl(finalUrl)) {
            location.assign(finalUrl)
            if (btn) restoreButtonState(btn)
            return false
        }

        if (cfg.OverrideFileNames && typeof GM_download === 'function' && !isNMM && !/^nxm:\/\//i.test(finalUrl)) {
            const modId = location.pathname.match(/\/mods\/(\d+)/)?.[1]
            if (modId) {
                let name = sanitizeFilename(decodeURIComponent(finalUrl.split('/').pop().split('?')[0])) || 'nexus_download'
                if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name) || !name.includes('.')) {
                    try {
                        const h = await gmRequest(finalUrl, { method: 'HEAD' })
                        const rName = sanitizeFilename(getFilenameFromHead(h.headers))
                        if (rName) name = rName
                        else throw new Error('No real name')
                    } catch (err) {
                        logEvent('warn', 'download: override fallback', err)
                        location.assign(finalUrl)
                        if (btn) restoreButtonState(btn)
                        return true
                    }
                }
                const ext = name.lastIndexOf('.'),
                    idRegex = new RegExp(`(^|[^0-9])${modId}([^0-9]|$)`)
                let nName = idRegex.test(name) ? name : ext !== -1 ? `${name.substring(0, ext)}-${modId}${name.substring(ext)}` : `${name}-${modId}`
                HOOKS.onStarted && HOOKS.onStarted({ fileId: fileId || extractFileId(href || ''), isNMM })
                return new Promise(resolve => {
                    const finish = started => {
                        if (btn) restoreButtonState(btn)
                        resolve(started)
                    }
                    const fallback = () => {
                        location.assign(finalUrl)
                        finish(false)
                    }
                    GM_download({ url: finalUrl, name: nName, saveAs: false, onload: () => finish(true), onerror: fallback, ontimeout: fallback })
                })
            }
        }
        HOOKS.onStarted && HOOKS.onStarted({ fileId: fileId || extractFileId(href || '') || extractFileId(finalUrl), isNMM })
        location.assign(finalUrl)
        if (btn) restoreButtonState(btn)
        return true
    }

    // click interception
    const isDownloadHref = href => isRequirementsUrl(href) || ['tab=files&file_id=', 'file_id=', '/api/files/', 'nxm://'].some(p => href.toLowerCase().includes(p.toLowerCase()))

    function extractFileId(href) {
        try {
            if (/^nxm:\/\//i.test(href)) {
                const m = href.match(/^nxm:\/\/[^?#]*\/files\/([1-9]\d*)(?:[?#]|\/?$)/i)
                if (m) return m[1]
                const q = new URLSearchParams(href.slice(href.indexOf('?') + 1))
                return q.get('file_id') || q.get('id') || null
            }
            const u = new URL(href, location.href)
            return u.searchParams.get('id') || u.searchParams.get('file_id') || u.pathname.match(/\/api\/files\/(\d+)/)?.[1] || u.pathname.match(/\/files\/(\d+)(?:\.json)?$/)?.[1] || null
        } catch {
            return null
        }
    }

    function attachClickInterceptor() {
        document.body.addEventListener(
            'click',
            async event => {
                if (!isModPage() || !event.isTrusted || event.defaultPrevented) return
                const path = event.composedPath ? event.composedPath() : [event.target]
                const el = path.find(n => n?.tagName === 'A' || n?.tagName === 'BUTTON') || event.target.closest('a,button')
                if (!el || el.closest('.pagination, .comment-container, .comment-content, .forum-post, .search-results, #nnwpp-btn, .nbd-ui')) return

                const href = el.getAttribute('href') || el.href || ''
                if (el.classList.contains('popup-btn-ajax') && !isRequirementsUrl(href)) return
                if (href.includes('tab=files') && !href.includes('file_id=')) return

                const isNMM = isNMMDownload(el, href)
                if (el.dataset?.nnwppIsNmm === undefined) el.dataset.nnwppIsNmm = isNMM ? '1' : '0'

                let fileId = extractFileId(href),
                    secureApiUrl = null
                let modal = path.find(n => n?.tagName === 'MOD-DOWNLOAD-MODAL') || path.find(n => n?.shadowRoot?.querySelector('mod-download-modal'))?.shadowRoot.querySelector('mod-download-modal') || path.find(n => ['MOD-DOWNLOAD-BUTTONS', 'MOD-FILE-DOWNLOAD'].includes(n?.tagName))?.querySelector('mod-download-modal')

                if (modal) {
                    try {
                        const fd = JSON.parse(modal.getAttribute('file') || '{}')
                        const candidate = isNMM ? fd.vortexDownloadUrl || fd.downloadUrl : fd.downloadUrl
                        // a direct nexus-cdn.com link is not a resolvable endpoint
                        try {
                            if (candidate && !/(^|\.)nexus-cdn\.com$/i.test(new URL(candidate, location.href).hostname)) secureApiUrl = candidate
                        } catch (e) {}
                    } catch (e) {}
                }

                const hostContainer = path.find(n => ['MOD-DOWNLOAD-BUTTONS', 'MOD-FILE-DOWNLOAD'].includes(n?.tagName))
                if (!secureApiUrl && hostContainer) {
                    try {
                        const fd = JSON.parse(hostContainer.getAttribute(hostContainer.tagName === 'MOD-DOWNLOAD-BUTTONS' ? 'main-file' : 'file') || '{}')
                        if (fd.id && !fileId) fileId = fd.id.toString()
                    } catch (e) {}
                }

                const { hasRequirements: reqAlert, unknown: reqUnknown } = detectRequirements([modal, hostContainer])
                const reqHref = isRequirementsUrl(href)

                if (!(fileId || secureApiUrl || isDownloadHref(href) || (modal && (isNMM || (el.textContent || '').toLowerCase().includes('manual'))))) return
                if ((reqAlert || reqHref || reqUnknown) && !cfg.SkipRequirements) return logEvent('info', 'Yielding to native UI: Requirements active/unknown')
                if (processing.has(el) || (el.textContent || '').toLowerCase().includes('slow download')) return

                processing.add(el)
                event.preventDefault()
                event.stopImmediatePropagation()
                try {
                    await startDownloadFlow({ btn: el, fileId: secureApiUrl ? null : fileId, isNMM, href: secureApiUrl || href || `https://www.nexusmods.com${location.pathname}?tab=files&file_id=${fileId}` })
                } catch (e) {
                    handleError(el, String(e))
                } finally {
                    processing.delete(el)
                }
            },
            true
        )
    }

    function interceptRequirementsTab() {
        document.body.addEventListener(
            'click',
            e => {
                if (!e.isTrusted || e.defaultPrevented || !cfg.SkipRequirements) return
                const link = e.composedPath ? e.composedPath().find(n => n?.tagName === 'A') : e.target.closest('a')
                if (!link?.href?.includes('tab=requirements')) return
                e.preventDefault()
                e.stopImmediatePropagation()
                location.replace(link.href.replace('tab=requirements', 'tab=files'))
            },
            true
        )
    }

    // features
    async function runAutoDownload(options) {
        const pageUrl = location.href
        try {
            if (!(await startDownloadFlow({ ...options, isAutoStart: true })) || location.href !== pageUrl) return
            cancelErrorPageRetry(true)
            if (cfg.AutoCloseTab) setTimeout(() => cfg.AutoCloseTab && cfg.AutoStartDownload && location.href === pageUrl && !isNexusErrorPage() && window.close(), cfg.CloseTabDelay)
        } catch (e) {
            handleError(options.btn || null, String(e))
        }
    }

    async function autoStartDownload() {
        if (!cfg.AutoStartDownload || !isModPage() || (location.search.includes('tab=files') && !location.pathname.includes('/files/')) || document.querySelector('mod-file-download')) return
        const fileId = new URLSearchParams(location.search).get('file_id')
        if (!fileId || autoFiredIds.has(fileId)) return
        autoFiredIds.add(fileId)

        const pageUrl = location.href
        await new Promise(r => setTimeout(r, 200))
        if (!cfg.AutoStartDownload || location.href !== pageUrl || isNexusErrorPage()) {
            autoFiredIds.delete(fileId)
            return
        }
        await runAutoDownload({ fileId, isNMM: isNMMDownload(null, location.search), href: pageUrl })
    }

    function setupSlowDownloadIntercept() {
        const fid = new URLSearchParams(location.search).get('file_id')
        if (!fid) return
        let slowBtn = null
        for (const host of document.querySelectorAll('mod-file-download')) {
            const root = host.shadowRoot
            if (!root) continue
            slowBtn = root.querySelector('#slowDownloadButton') || [...root.querySelectorAll('button')].find(b => (b.textContent || '').toLowerCase().includes('slow download'))
            if (slowBtn) break
        }
        if (!slowBtn || attachedSlowDl.has(slowBtn)) return
        attachedSlowDl.add(slowBtn)

        const isNMM = isNMMDownload(slowBtn, location.search)
        slowBtn.addEventListener('click', async e => {
            e.preventDefault()
            e.stopImmediatePropagation()
            await startDownloadFlow({ btn: slowBtn, fileId: fid, isNMM, href: location.href })
        })

        if (cfg.AutoStartDownload && !autoFiredIds.has(fid)) {
            autoFiredIds.add(fid)
            runAutoDownload({ btn: slowBtn, fileId: fid, isNMM, href: location.href })
        }
    }

    function archivedFileHandler() {
        if (!cfg.HandleArchivedFiles || !isModPage()) return
        const url = location.href
        if (url.includes('tab=files') && !url.includes('category=archived')) {
            const footer = document.querySelector('#files-tab-footer')
            if (footer && !handledArchive.has(footer)) {
                handledArchive.add(footer)
                footer.querySelector('p')?.style.setProperty('display', 'none')
                if (!Array.from(footer.querySelectorAll('a.btn.inline-flex .flex-label')).some(el => el.textContent.trim() === 'File archive')) {
                    footer.insertAdjacentHTML('beforeend', `<a class="btn inline-flex" data-archived-btn="true" href="${escapeAttr(url)}&category=archived" style="background:#da8e35;color:#fff;margin-left:8px;"><span class="flex-label">File archive</span></a>`)
                }
            }
        }
        if (!url.includes('category=archived')) return
        document.querySelectorAll('.file-expander-header').forEach(h => {
            const fileId = h?.dataset?.id
            if (!fileId) return
            // nearest following sibling box without crossing into the next file
            let box = null
            for (let n = h.nextElementSibling; n && !n.classList?.contains('file-expander-header'); n = n.nextElementSibling) {
                if (n.classList?.contains('accordion-downloads')) {
                    box = n
                    break
                }
                if (!n.querySelector?.('.file-expander-header')) {
                    const nested = n.querySelector?.('.accordion-downloads')
                    if (nested) {
                        box = nested
                        break
                    }
                }
            }
            // grouped markup
            if (!box && h.parentElement && h.parentElement.querySelectorAll(':scope > .file-expander-header').length === 1) {
                box = h.parentElement.querySelector('.accordion-downloads')
            }
            if (!box || box.querySelector('p') || h.querySelector('.icon-tickunsafe')) return
            if (box.querySelector('a[data-nnwpp-archived]')) return // already injected
            const safeBase = escapeAttr(`${location.origin}${location.pathname}`)
            box.innerHTML = `<a data-nnwpp-archived class="btn inline-flex" href="${safeBase}?tab=files&file_id=${fileId}&nmm=1"><span class="flex-label">Mod manager download</span></a> <a data-nnwpp-archived class="btn inline-flex" href="${safeBase}?tab=files&file_id=${fileId}"><span class="flex-label">Manual download</span></a>`
        })
    }

    function forceModManagerHandler() {
        if (!cfg.ForceModManagerDownload || !isModPage()) return
        document.querySelectorAll('a[href*="file_id="]:not([href*="nmm=1"]), a.btn[href*="tab=files"]:not([href*="nmm=1"])').forEach(link => {
            if (handledForceNmm.has(link) || !(link.textContent || link.getAttribute('aria-label') || '').toLowerCase().includes('manual')) return
            let sArea = link.parentElement,
                hasMan = false
            for (let i = 0; i < 3 && sArea; i++, sArea = sArea.parentElement) {
                if (Array.from(sArea.querySelectorAll('a, button')).some(el => el !== link && (el.href?.includes('nmm=1') || /manager|vortex/i.test(el.textContent || el.getAttribute('aria-label') || '')))) {
                    hasMan = true
                    break
                }
            }
            handledForceNmm.add(link)
            if (hasMan) return
            const isLi = link.parentElement?.tagName === 'LI',
                node = isLi ? link.parentElement : link
            const clone = node.cloneNode(true),
                ml = isLi ? clone.querySelector('a') : clone
            if (ml.href?.includes('file_id=')) ml.href = appendNmmParam(ml.href)
            const lbl = ml.querySelector('.flex-label') || ml
            lbl.textContent = (link.textContent || '').toLowerCase().includes('download') ? '(NNW++) Mod manager download' : '(NNW++) Mod manager'
            node.parentNode.insertBefore(clone, node)
        })
    }

    // Settings UI
    function SettingsUI() {
        const SETTING_UI = (nnwSettingDefs = [
            { key: 'AutoStartDownload', label: 'Auto Start Download on file_id= URLs', type: 'bool', description: 'Automatically start downloads when visiting file download pages (URLs containing file_id=)' },
            { key: 'AutoCloseTab', label: 'Auto-Close Tab After AutoStartDownload', type: 'bool', description: 'Auto-close may be unreliable due to browser permissions.', showIf: () => cfg.AutoStartDownload },
            { key: 'VpnMode', label: 'VPN Mode (Fallback Redirect)', type: 'bool', description: 'If a background request hits Cloudflare etc, redirect your browser directly to the link so you can solve the challenge naturally.' },
            {
                key: 'RequestMethod',
                label: 'Download Request Method',
                type: 'select',
                options: [
                    { value: 'gm', label: 'GM XHR (Default)' },
                    { value: 'fetch', label: 'Native Fetch (Experimental)' }
                ],
                description: "How the script talks to Nexus to resolve download links. Native Fetch uses your browser's own network stack instead of a background request, which may fix Cloudflare-challenge/VPN-related errors for some users. Only applies to nexusmods.com requests."
            },
            { key: 'ChallengeRetry', label: 'Auto-Retry Challenges In-Page', type: 'bool', description: "If a background request hits a Cloudflare challenge, silently retry it once in-page so your browser's own clearance applies. Fixes most VPN-related download errors without changing any other settings." },
            { key: 'SkipRequirements', label: 'Skip Requirements PopUp/Tab', type: 'bool', description: 'Skip the requirements popup/page and proceed directly to download' },
            { key: 'ShowAlertsOnError', label: 'Show Alert Messages on Errors', type: 'bool', description: 'Display error messages as browser popup alerts' },
            { key: 'PlayErrorSound', label: 'Play Error Sound', type: 'bool', description: 'Play an error sound when download errors occur' },
            { key: 'OverrideFileNames', label: 'Append Mod ID to Filenames (Manual Downloads)', type: 'bool', description: 'Restores the Mod ID to downloaded files. Note: Your browser may prompt you for download permissions the first time, and it may take longer to initate downloads.' },
            { key: 'ForceModManagerDownload', label: 'Generate mod manager download buttons for manual-only downloads', type: 'bool', description: "Inject mod-manager download buttons on files that don't have any." },
            { key: 'HandleArchivedFiles', label: 'Generate download buttons for Archived Files', type: 'bool', description: 'Enable handling of archived files.' },
            { key: 'DownloadButtonColor', label: 'Color Download Buttons by Status', type: 'bool', description: 'Tint the download button orange/green/red to reflect waiting/downloading/error status. Disable to keep the native button color and only change the text.' },
            { key: 'RequestTimeout', label: 'Request Timeout', type: 'number', description: 'Maximum time to wait for server responses before timing out (in milliseconds)' },
            { key: 'CloseTabDelay', label: 'Auto-Close Tab Delay', type: 'number', description: 'Delay before automatically closing the tab after download starts (in milliseconds)', showIf: () => cfg.AutoStartDownload && cfg.AutoCloseTab },
            { key: 'ErrorSoundUrl', label: 'Error Sound URL', type: 'text', description: 'URL of the custom sound file to play for error alerts', showIf: () => cfg.PlayErrorSound }
        ])

        const STYLES = {
            modal: "position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);background:#2f2f2f;color:#dadada;padding:25px;border-radius:4px;z-index:2147483647;min-width:300px;max-width:90%;max-height:90vh;overflow-y:auto;font-family:'Inter','Helvetica Neue', Helvetica, Arial, sans-serif;",
            backdrop: 'position:fixed;top:0;left:0;width:100vw;height:100vh;background:rgba(0,0,0,0.5);z-index:2147483646;',
            section: 'background:#363636;padding:15px;border-radius:4px;margin-bottom:15px;',
            sectionHeader: 'color:#da8e35;margin:0 0 10px 0;font-size:16px;font-weight:500;',
            input: 'background:#2f2f2f;border:1px solid #444;color:#dadada;border-radius:3px;padding:5px;',
            row: 'margin-bottom:10px;',
            label: 'display:flex;align-items:center;gap:8px;',
            btnObj: { primary: 'padding:8px 15px;border:none;background:#da8e35;color:white;border-radius:3px;cursor:pointer;', secondary: 'padding:8px 15px;border:1px solid #da8e35;background:transparent;color:#da8e35;border-radius:3px;cursor:pointer;', closeX: 'position:absolute;top:10px;right:10px;background:transparent;border:none;color:#fff;font-size:18px;cursor:pointer;line-height:1;padding:5px;' }
        }

        function save() {
            try {
                GM_setValue(CONFIG_KEY, JSON.stringify(cfg))
                logEvent('debug', 'config:saved')
            } catch (e) {
                Logger.error('Failed to save config:', e)
            }
        }

        let activeModal = null,
            activeBackdrop = null
        const closeModal = () => {
            activeModal?.remove()
            activeModal = null
            activeBackdrop?.remove()
            activeBackdrop = null
            document.removeEventListener('keydown', onSettingsKeyDown)
        }
        const onSettingsKeyDown = event => {
            if (event.key === 'Escape') closeModal()
        }

        function showSettingsModal() {
            cfg = loadConfig()
            closeModal()
            const backdrop = document.createElement('div')
            backdrop.style.cssText = STYLES.backdrop
            backdrop.onclick = closeModal
            document.body.appendChild(backdrop)
            activeBackdrop = backdrop
            const modal = document.createElement('div')
            modal.style.cssText = STYLES.modal
            const build = setting => {
                const display = !setting.showIf || setting.showIf() ? 'block' : 'none'
                const desc = escapeAttr(setting.description || '')
                if (setting.type === 'bool') {
                    return `<div style="${STYLES.row}display:${display}"><label title="${desc}" style="${STYLES.label}cursor:pointer;"><input type="checkbox" data-setting="${setting.key}" ${cfg[setting.key] ? 'checked' : ''}><span>${setting.label}</span></label></div>`
                } else if (setting.type === 'number') {
                    const step = setting.key === 'CloseTabDelay' ? 100 : 1
                    return `<div style="${STYLES.row}display:${display}"><label title="${desc}" style="${STYLES.label}"><span>${setting.label}:</span><input type="number" value="${escapeAttr(cfg[setting.key])}" min="0" step="${step}" data-setting="${setting.key}" style="${STYLES.input}width:120px;"></label></div>`
                } else if (setting.type === 'text') {
                    return `<div style="${STYLES.row}display:${display}"><label title="${desc}" style="${STYLES.label}flex-direction:column;align-items:stretch;gap:4px;"><span style="font-size:0.9em;color:#aaa;">${setting.label}:</span><input type="text" value="${escapeAttr(cfg[setting.key])}" data-setting="${setting.key}" style="${STYLES.input}width:95%;"></label></div>`
                } else if (setting.type === 'select') {
                    const opts = (setting.options || []).map(o => `<option value="${escapeAttr(o.value)}" ${cfg[setting.key] === o.value ? 'selected' : ''}>${escapeAttr(o.label)}</option>`).join('')
                    return `<div style="${STYLES.row}display:${display}"><label title="${desc}" style="${STYLES.label}"><span>${setting.label}:</span><select data-setting="${setting.key}" style="${STYLES.input}width:220px;">${opts}</select></label></div>`
                }
                return ''
            }

            modal.innerHTML = `<style>a:hover { text-decoration: underline !important; }</style>
        <button id="closeSettingsX" style="${STYLES.btnObj.closeX}">×</button>
        <h3 style="${STYLES.sectionHeader}margin-top:0;">NexusNoWait++ Settings</h3>
        <div style="${STYLES.section}"><h4 style="${STYLES.sectionHeader}">Features</h4>${SETTING_UI.filter(u => u.type !== 'number')
            .map(build)
            .join('')}</div>
        <div style="${STYLES.section}"><h4 style="${STYLES.sectionHeader}">Timing</h4>${SETTING_UI.filter(u => u.type === 'number')
            .map(build)
            .join('')}</div>
        <div style="display:flex;justify-content:center;gap:10px;margin-top:20px;"><button id="resetSettings" style="${STYLES.btnObj.secondary}">Reset Settings</button><button id="closeSettings" style="${STYLES.btnObj.primary}">Save & Close</button></div>
        <div style="text-align:center;margin-top:10px;color:#888;font-size:11px;">Some changed settings may require a page reload to take effect.</div>
        <div style="text-align:center;margin-top:12px;color:#666;font-size:12px;">v${NNW_VERSION} by Torkelicious (bundled)</div>
        <div style="text-align:center;margin-top:6px;color:#666;font-size:10px;"><a href="https://github.com/torkelicious/nexus-no-wait-pp/" target="_blank" style="color:#666;">This software is open-source and licensed under the GPLv3</a></div>`

            const updateVisibility = () => {
                for (const setting of SETTING_UI) {
                    if (!setting.showIf) continue
                    const row = modal.querySelector(`[data-setting="${setting.key}"]`)?.closest('div')
                    if (row) row.style.display = setting.showIf() ? 'block' : 'none'
                }
            }

            const update = element => {
                const key = element.getAttribute('data-setting')
                if (!key) return
                let value = element.type === 'checkbox' ? element.checked : element.type === 'number' ? parseInt(element.value, 10) : element.value
                if (typeof value === 'number' && isNaN(value)) return (element.value = cfg[key])
                if (cfg[key] !== value) {
                    cfg[key] = value
                    save()
                }
                updateVisibility()
            }

            modal.addEventListener('change', e => {
                if (e.target?.hasAttribute('data-setting')) update(e.target)
            })
            modal.addEventListener('input', e => {
                if (['number', 'text'].includes(e.target.type) && e.target?.hasAttribute('data-setting')) update(e.target)
            })
            modal.querySelector('#closeSettingsX').addEventListener('click', closeModal)
            modal.querySelector('#closeSettings').addEventListener('click', closeModal)
            modal.querySelector('#resetSettings').addEventListener('click', () => {
                cleanResetConfig()
                closeModal()
            })
            document.body.appendChild(modal)
            activeModal = modal
            updateVisibility()
            document.addEventListener('keydown', onSettingsKeyDown)
        }
        return showSettingsModal // menu entry is provided by the unified Settings window
    }

    // initialization
    function handleDomUpdates() {
        if (recoverDownloadErrorPage()) return
        autoStartDownload()
        archivedFileHandler()
        forceModManagerHandler()
        setupSlowDownloadIntercept()
    }

    function main() {
        if (!listenersAttached) {
            setupAudio()
            SettingsUI()
            attachClickInterceptor()
            interceptRequirementsTab()
            domObserver = new MutationObserver(() => {
                if (domUpdateTimeout) clearTimeout(domUpdateTimeout)
                domUpdateTimeout = setTimeout(handleDomUpdates, 150)
            })
            domObserver.observe(document.body, { childList: true, subtree: true })
            listenersAttached = true
        }
        handleDomUpdates()
        logEvent('info', 'init', { url: location.href })
    }

    let lastUrl = location.href
    const originalPushState = history.pushState,
        originalReplaceState = history.replaceState
    const onNavigate = () => {
        if (location.href !== lastUrl) {
            lastUrl = location.href
            main()
        }
    }

    history.pushState = function (...args) {
        originalPushState.apply(this, args)
        onNavigate()
    }
    history.replaceState = function (...args) {
        originalReplaceState.apply(this, args)
        onNavigate()
    }
    window.addEventListener('popstate', onNavigate)
    window.addEventListener('pagehide', cancelErrorPageRetry)
    window.addEventListener('pageshow', handleDomUpdates)

    main()

    return {
        version: NNW_VERSION,
        getDownloadUrl,
        parseDownloadURLFromResponse,
        isUsableDownloadUrl,
        isCloudflareChallenge,
        settings: {
            defs: () => nnwSettingDefs,
            get: k => cfg[k],
            set: (k, v) => {
                cfg[k] = v
                try {
                    GM_setValue(CONFIG_KEY, JSON.stringify(cfg))
                } catch (e) {
                    Logger.error('Failed to save config:', e)
                }
            },
            reset: () => cleanResetConfig()
        }
    }
  })()

  /* =====================================================================
   * Part 2: Nexus Batch Download
   * ===================================================================== */
  ;(function () {
    'use strict'
    // The batch UI only belongs in the top window. Download links that point at a Nexus page are opened
    // in hidden iframes; No Wait++ handles those, and a second copy of this part would fight over storage.
    if (window.top !== window.self) {
      // nobody can see an alert from a hidden iframe, so No Wait++ errors there just go to the console
      HOOKS.notify = msg => console.warn('[NexusBatch] (download frame)', msg)
      return
    }

    /* =====================================================================
     * Constants & config
     * ===================================================================== */
    const VERSION = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '2.6.0'
    const HANDLER = (typeof GM_info !== 'undefined' && GM_info.scriptHandler) || ''
    const ORIGIN = 'https://www.nexusmods.com'
    const GENERATE_ENDPOINT = ORIGIN + '/Core/Libs/Common/Managers/Downloads?GenerateDownloadUrl'
    const GQL_ENDPOINTS = ['https://api.nexusmods.com/v2/graphql', 'https://api-router.nexusmods.com/graphql', 'https://next.nexusmods.com/api/graphql']
    const KEYS = {
      cfg: 'NexusBatchDownload',
      bucket: 'NexusBatchDownload.bucket',
      selected: 'NexusBatchDownload.selected', // legacy (v1.x), cleared on boot
      history: 'NexusBatchDownload.history',
      ui: 'NexusBatchDownload.ui',
      gameIds: 'NexusBatchDownload.gameIds',
      lock: 'NexusBatchDownload.runLock'
    }
    const CATS = [
      { id: 'main', label: 'Main files', short: 'Main', match: 'main files' },
      { id: 'update', label: 'Update files', short: 'Update', match: 'update files' },
      { id: 'optional', label: 'Optional files', short: 'Optional', match: 'optional files' },
      { id: 'misc', label: 'Miscellaneous files', short: 'Misc', match: 'miscellaneous files' },
      { id: 'old', label: 'Old versions', short: 'Old version', match: 'old files' }
    ]
    const PICKER_CATS = ['main', 'update', 'optional', 'misc'] // categories shown in the mod file picker
    const GQL_CATEGORY = { 1: 'main', 2: 'update', 3: 'optional', 4: 'old', 5: 'misc', 6: 'old', 7: 'old' }
    const catLabel = id => (CATS.find(c => c.id === id) || {}).short || ''
    const KNOWN_CATEGORIES = ['main files', 'update files', 'optional files', 'miscellaneous files', 'old files', 'archived files']
    const HISTORY_CAP = 5000
    const STALL_MS = 60000 // a transfer with no new data for this long is restarted
    const MOD_LINK_RE = /\/mods\/\d+(?:[/?#]|$)/
    const PACE = [
      { value: 1500, label: 'Fast (1.5 s between files)' },
      { value: 2500, label: 'Normal (2.5 s, recommended)' },
      { value: 5000, label: 'Gentle (5 s)' }
    ]
    const ZIP_SIZES = [
      { value: 1024, label: '1 GB' },
      { value: 2048, label: '2 GB (recommended)' },
      { value: 4096, label: '4 GB' }
    ]

    // Saving straight into a folder needs the File System Access API (Chrome, Edge, Opera and other
    // Chromium browsers). Depending on the script manager it may only be visible on the page’s window.
    const pickerHost = (() => {
      try {
        if (typeof window.showDirectoryPicker === 'function') return window
        if (typeof unsafeWindow !== 'undefined' && typeof unsafeWindow.showDirectoryPicker === 'function') return unsafeWindow
      } catch {}
      return null
    })()
    const FOLDER_OK = !!pickerHost && window.isSecureContext !== false

    const DEFAULTS = {
      SaveMode: '', // '' (ask the first time) | folder | zip | browser | nxm (mod manager)
      Parallel: 2,
      ZipPartMB: 2048,
      PerFileDelay: 2500,
      Retries: 2,
      RemoveAfterDownload: true,
      MainPreselect: 'all', // all | newest | none
      PreselectOptional: false,
      SkipDownloaded: true,
      ShowDownloadCounts: true,
      FetchConcurrency: 2,
      FetchDelay: 600,
      CardControls: 'always', // hover | always
      TitleProgress: true,
      WarnOnLeave: true,
      RequestTimeout: 30000,
      ModFolders: true, // folder and zip modes: one folder per mod
      Pictures: 'few', // few | all | main | none
      ModInfo: true, // a "Mod info.html" page in each mod's folder
      Catalog: true, // a searchable "Mods.html" next to the mod folders
      CheckRequirements: true, // after ticking a mod, say which other mods it needs
      cfgVersion: 3
    }
    const PICTURE_LIMIT = 50
    const PICTURE_FEW = 5

    const Log = ['debug', 'info', 'warn', 'error'].reduce((o, l) => {
      o[l] = (...a) => console[l](`[NexusBatch v${VERSION}]`, ...a)
      return o
    }, {})

    /* =====================================================================
     * Storage (GM values, JSON-encoded)
     * ===================================================================== */
    const store = {
      get(k, d) {
        try {
          const v = typeof GM_getValue === 'function' ? GM_getValue(k, null) : null
          if (v == null) return d
          return typeof v === 'string' ? JSON.parse(v) : v
        } catch (e) {
          Log.warn('read failed', k, e)
          return d
        }
      },
      set(k, v) {
        try {
          if (typeof GM_setValue === 'function') GM_setValue(k, JSON.stringify(v))
        } catch (e) {
          Log.error('write failed', k, e)
        }
      }
    }

    // Folder handles can’t go into GM storage, so the chosen folder is kept in IndexedDB.
    const idb = (() => {
      let dbp = null
      const open = () =>
        (dbp =
          dbp ||
          new Promise((res, rej) => {
            const r = indexedDB.open('NexusBatchDownload', 1)
            r.onupgradeneeded = () => r.result.createObjectStore('kv')
            r.onsuccess = () => res(r.result)
            r.onerror = () => rej(r.error)
          }).catch(e => {
            dbp = null
            throw e
          }))
      const tx = (mode, fn) =>
        open().then(
          db =>
            new Promise((res, rej) => {
              const t = db.transaction('kv', mode)
              const req = fn(t.objectStore('kv'))
              t.oncomplete = () => res(req.result)
              t.onerror = t.onabort = () => rej(t.error)
            })
        )
      return {
        get: k => tx('readonly', s => s.get(k)).catch(() => null),
        set: (k, v) => tx('readwrite', s => s.put(v, k)).catch(e => Log.warn('idb write failed', e))
      }
    })()

    function loadConfig() {
      const raw = store.get(KEYS.cfg, {}) || {}
      const c = { ...DEFAULTS, ...raw }
      // migrate v1.4/1.5 settings
      if (raw.MainPreselect === undefined && raw.PreselectMain === false) c.MainPreselect = 'none'
      delete c.PreselectMain
      delete c.ShowAlertsOnError
      // v2: card checkboxes are always visible by default (hover-only was hard to discover)
      if (!raw.cfgVersion || raw.cfgVersion < 2) {
        c.CardControls = 'always'
      }
      // v3: a few pictures per mod rather than only the main one
      if (!raw.cfgVersion || raw.cfgVersion < 3) {
        if (c.Pictures === 'main') c.Pictures = 'few'
        c.cfgVersion = 3
        store.set(KEYS.cfg, c)
      }
      return sanitizeConfig(c)
    }
    // guard against hand-edited or corrupted values
    function sanitizeConfig(c) {
      const num = (k, lo, hi) => {
        const v = Number(c[k])
        c[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : DEFAULTS[k]
      }
      num('PerFileDelay', 500, 600000)
      num('Retries', 0, 5)
      num('FetchConcurrency', 1, 4)
      num('FetchDelay', 0, 60000)
      num('RequestTimeout', 5000, 300000)
      num('Parallel', 1, 4)
      if (!ZIP_SIZES.some(o => o.value === c.ZipPartMB)) c.ZipPartMB = DEFAULTS.ZipPartMB
      if (!['', 'folder', 'zip', 'browser', 'nxm'].includes(c.SaveMode) || (c.SaveMode === 'folder' && !FOLDER_OK)) c.SaveMode = ''
      if (!['few', 'all', 'main', 'none'].includes(c.Pictures)) c.Pictures = DEFAULTS.Pictures
      if (!['all', 'newest', 'none'].includes(c.MainPreselect)) c.MainPreselect = DEFAULTS.MainPreselect
      if (!['hover', 'always'].includes(c.CardControls)) c.CardControls = DEFAULTS.CardControls
      for (const k of ['RemoveAfterDownload', 'PreselectOptional', 'SkipDownloaded', 'ShowDownloadCounts', 'TitleProgress', 'WarnOnLeave', 'ModFolders', 'ModInfo', 'Catalog', 'CheckRequirements']) c[k] = !!c[k]
      return c
    }
    let cfg = loadConfig()
    const saveConfig = () => store.set(KEYS.cfg, cfg)

    const UI_DEFAULTS = { collapsed: false, collapsedMod: false, collapsedCollection: false, multiHintShown: false, nxmHintShown: false, helpSeen: false, advancedOpen: false, folderName: '' }
    const ui = { ...UI_DEFAULTS, ...(store.get(KEYS.ui, {}) || {}) }
    delete ui.hiddenCats
    const saveUi = () => store.set(KEYS.ui, ui)

    const gameIds = store.get(KEYS.gameIds, {}) || {}
    function rememberGameId(domain, id) {
      if (!domain || !id || gameIds[domain] === String(id)) return
      gameIds[domain] = String(id)
      store.set(KEYS.gameIds, gameIds)
    }

    /* =====================================================================
     * Small utils
     * ===================================================================== */
    // Browsers throttle chained timers in background tabs (Chrome: about once a minute after 5 minutes hidden),
    // which would slow a long download run to a crawl. Timers inside a Web Worker aren’t throttled that way,
    // so waits go through a tiny worker, with plain setTimeout as the fallback if the site blocks workers.
    const sleep = (() => {
      let worker = null
      let seq = 0
      const waiting = new Map()
      try {
        const url = URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)'], { type: 'text/javascript' }))
        worker = new Worker(url)
        worker.onmessage = e => {
          const done = waiting.get(e.data)
          waiting.delete(e.data)
          if (done) done()
        }
        worker.onerror = () => {
          worker = null
          for (const done of waiting.values()) done()
          waiting.clear()
        }
      } catch {
        worker = null
      }
      return ms =>
        new Promise(resolve => {
          if (!worker) return setTimeout(resolve, ms)
          const id = ++seq
          waiting.set(id, resolve)
          worker.postMessage({ id, ms: Math.max(0, ms) })
        })
    })()
    const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim()
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
    const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || one + 's'}`
    // "a", "a and b", "a, b and c"
    const listJoin = (a, word = 'and') => (a.length < 2 ? String(a[0] ?? '') : `${a.slice(0, -1).join(', ')} ${word} ${a[a.length - 1]}`)
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v | 0))
    // a status line wraps only after a "·", and a number stays with its word ("12 KB", "2 mods")
    const glueLine = s =>
      String(s ?? '')
        .replace(/(\d) (?=\S)/g, '$1 ')
        .replace(/ · /g, ' · ')

    function debounce(fn, ms) {
      let t = null
      const d = (...a) => {
        clearTimeout(t)
        t = setTimeout(() => {
          t = null
          fn(...a)
        }, ms)
      }
      d.flush = () => {
        if (t) {
          clearTimeout(t)
          t = null
          fn()
        }
      }
      return d
    }

    function parseSizeToKB(s) {
      const m = String(s || '').match(/([\d][\d.,]*)\s*([KMGT])B/i)
      if (!m) return 0
      const n = parseFloat(m[1].replace(/,/g, ''))
      return Math.round(n * { K: 1, M: 1024, G: 1048576, T: 1073741824 }[m[2].toUpperCase()])
    }
    function fmtSize(kb) {
      if (!kb) return ''
      const trim = s => s.replace(/\.0$/, '')
      if (kb >= 1048576) return trim((kb / 1048576).toFixed(kb >= 10485760 ? 0 : 1)) + ' GB'
      if (kb >= 1024) return trim((kb / 1024).toFixed(kb >= 102400 ? 0 : 1)) + ' MB'
      return Math.max(1, Math.round(kb)) + ' KB'
    }
    const fmtBytes = b => fmtSize(b / 1024) || '0 KB'
    function fmtCount(n) {
      if (!n && n !== 0) return ''
      if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M'
      if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
      return String(n)
    }
    function fmtDate(ts) {
      if (!ts) return ''
      try {
        return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
      } catch {
        return ''
      }
    }
    function relTime(ts) {
      const s = Math.max(0, (Date.now() - ts) / 1000)
      if (s < 90) return 'just now'
      if (s < 3600) return Math.round(s / 60) + ' min ago'
      if (s < 86400) return Math.round(s / 3600) + ' h ago'
      if (s < 86400 * 45) return Math.round(s / 86400) + ' d ago'
      return fmtDate(ts)
    }

    // File names that are safe on Windows, macOS and Linux, and accepted by the folder API.
    function splitExt(n) {
      const i = n.lastIndexOf('.')
      return i > 0 && n.length - i <= 10 ? [n.slice(0, i), n.slice(i)] : [n, '']
    }
    function safeName(n) {
      const s = String(n || '')
        .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[. ]+$/, '')
      let [stem, ext] = splitExt(s)
      if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = '_' + stem
      if (stem.length > 160) stem = stem.slice(0, 160).trim()
      return stem ? stem + ext : 'nexus-file' + ext
    }
    const isRandomName = n => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(n)
    function nameFromUrl(u) {
      try {
        const n = decodeURIComponent(new URL(u).pathname.split('/').pop() || '')
        return /\.[a-z0-9]{1,8}$/i.test(n) && !isRandomName(n) ? n : ''
      } catch {
        return ''
      }
    }
    // the archive name Nexus shows in "Preview file contents" (a random id for newer uploads, so ignored then)
    const archiveName = s => {
      const n = norm(String(s || '').split('/').pop())
      return n && !isRandomName(n) && /\.[a-z0-9]{1,8}$/i.test(n) ? n : ''
    }
    function nameFromDisposition(h) {
      if (!h) return ''
      const star = /filename\*\s*=\s*(?:[\w-]+'[^']*')?([^;]+)/i.exec(h)
      if (star) {
        try {
          return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''))
        } catch {}
      }
      const m = /filename\s*=\s*(?:"([^"]*)"|([^;]+))/i.exec(h)
      return m ? (m[1] ?? m[2]).trim() : ''
    }
    // Newer Nexus uploads are stored under a random id with no name or extension, so the link alone
    // doesn't say what the file is. The first bytes do.
    const KNOWN_EXT_RE = /\.(zip|7z|rar|exe|msi|tar|gz|tgz|xz|bz2|zst|esp|esm|esl|bsa|ba2|pak|ucas|utoc|dll|asi|ini|txt|json|xml|png|jpe?g|webp|gif|dds|pdf|mp3|ogg|wav|mp4|lua|cfg|toml|ya?ml|fomod|omod|bin)$/i
    function sniffExt(bytes) {
      const b = bytes || []
      const is = (...sig) => sig.every((v, i) => b[i] === v)
      if (is(0x50, 0x4b) && [3, 5, 7].includes(b[2])) return '.zip'
      if (is(0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c)) return '.7z'
      if (is(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07)) return '.rar'
      if (is(0x4d, 0x5a)) return '.exe'
      if (is(0x1f, 0x8b)) return '.gz'
      return ''
    }
    // adds the real extension when the name has none (or only a version-like ".2" that splitExt would take)
    const withExt = (name, ext) => (ext && !KNOWN_EXT_RE.test(name) ? name + ext : name)
    // "name.zip", "name (2).zip", ... unique within one zip or one run (case-insensitive, like Windows)
    function uniqueIn(taken, name) {
      const [stem, ext] = splitExt(name)
      let n = name
      for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${stem} (${i})${ext}`
      taken.add(n.toLowerCase())
      return n
    }

    const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`
    const ICON = {
      check: svg('<path d="M20 6 9 17l-5-5"/>'),
      x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
      gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
      min: svg('<path d="m6 9 6 6 6-6"/>'),
      chev: svg('<path d="m6 9 6 6 6-6"/>'),
      up: svg('<path d="m18 15-6-6-6 6"/>'),
      download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>'),
      list: svg('<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>'),
      files: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>'),
      search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
      alert: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>'),
      circle: svg('<circle cx="12" cy="12" r="7"/>'),
      dash: svg('<path d="M8 12h8"/>'),
      plus: svg('<path d="M12 5v14M5 12h14"/>'),
      copy: svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
      pause: svg('<path d="M10 4H6v16h4zM18 4h-4v16h4z"/>'),
      play: svg('<path d="m6 3 14 9-14 9z"/>'),
      stop: svg('<rect x="5" y="5" width="14" height="14" rx="2"/>'),
      retry: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
      help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>'),
      box: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
      stack: svg('<path d="m12 2 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>'),
      link: svg('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>'),
      trash: svg('<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>'),
      edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>'),
      folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
      zip: svg('<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>'),
      more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
      upload: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>')
    }

    /* =====================================================================
     * Network
     * ===================================================================== */
    const gmXhr = typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null
    // the classic API returns an object with abort(), which large transfers need
    const gmXhrAbortable = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : gmXhr
    // Tampermonkey and ScriptCat can hand over a response as a stream, so big files never sit in memory.
    // Switched off for the session if the manager turns out not to support it.
    let gmStreamOk = /tampermonkey|scriptcat/i.test(HANDLER)

    function gmRequest(url, opts = {}) {
      return new Promise(resolve => {
        if (!gmXhr) return resolve({ text: '', finalUrl: '', headers: '', status: 0 })
        const done = r => resolve({ text: r?.responseText || '', finalUrl: r?.finalUrl || '', headers: r?.responseHeaders || '', status: r?.status || 0 })
        try {
          gmXhr({
            method: 'GET',
            ...opts,
            url,
            timeout: opts.timeout ?? cfg.RequestTimeout,
            headers: opts.headers || {},
            onload: done,
            onerror: e => {
              Log.warn('request failed', url, e)
              done()
            },
            ontimeout: () => {
              Log.warn('request timeout', url)
              done()
            }
          })
        } catch (e) {
          Log.warn('request threw', url, e)
          done()
        }
      })
    }

    /* =====================================================================
     * Mod / page helpers
     * ===================================================================== */
    const modKey = mod => `${mod.gameDomain}|${mod.modId}`
    const fileKey = (mod, fid) => `${mod.gameDomain}|${mod.modId}|${fid}`
    const modKeyOfFileKey = k => k.slice(0, k.lastIndexOf('|'))
    const pickMod = m => ({ gameDomain: m.gameDomain, modId: String(m.modId), baseUrl: m.baseUrl, name: m.name })

    function parseModFromHref(href, fallbackName) {
      let abs
      try {
        abs = new URL(href, location.origin)
      } catch {
        return null
      }
      const m = abs.pathname.match(/\/(?:games\/)?([^/?#]+)\/mods\/(\d+)/)
      if (!m) return null
      const base = abs.pathname.match(/^(.*\/mods\/\d+)/)
      return { gameDomain: m[1].toLowerCase(), modId: m[2], baseUrl: abs.origin + (base ? base[1] : abs.pathname), name: fallbackName || `Mod ${m[2]}` }
    }

    function collectionFromUrl() {
      const m = location.pathname.match(/^\/(?:games\/)?([^/]+)\/collections\/([a-z0-9]{4,16})(?:\/revisions\/(\d+))?(?:\/|$)/i)
      if (!m || m[1] === 'games') return null
      return { gameDomain: m[1].toLowerCase(), slug: m[2].toLowerCase(), revision: m[3] ? parseInt(m[3], 10) : null }
    }
    const isCollectionPage = () => !!collectionFromUrl()
    // checkboxes go on the collection’s Mods tab only, so links in descriptions and comments are left alone
    const isCollectionModsTab = () => isCollectionPage() && (/\/collections\/[^/]+(?:\/revisions\/\d+)?\/mods\/?$/i.test(location.pathname) || document.querySelectorAll('[data-e2eid="mod-tile"]').length > 0)
    const isModPage = () => /\/mods\/\d+/.test(location.pathname)
    function isListingPage() {
      if (isModPage() || isCollectionPage()) return false
      const p = location.pathname.replace(/\/$/, '')
      if (p === '/mods' || /^\/games\/[^/]+\/mods$/.test(p) || /^\/profile\/[^/]+\/mods$/.test(p) || /^\/[^/]+\/mods$/.test(p)) return true
      // any other page that shows a grid of mod tiles (game home, search, tracking centre...)
      return document.querySelectorAll('[data-e2eid="mod-tile"]').length >= 2
    }
    function pageType() {
      if (isCollectionPage()) return 'collection'
      if (isModPage()) return 'mod'
      if (isListingPage()) return 'listing'
      return 'other'
    }
    // the page type only changes on navigation or DOM changes, both of which reset this cache
    let pageTypeCache = null
    const getPageType = () => pageTypeCache || (pageTypeCache = pageType())
    function currentMod() {
      const name = norm(document.querySelector('#pagetitle h1, main h1, h1')?.textContent) || norm(document.title.split(/\s+at\s+|\s+-\s+/)[0])
      return parseModFromHref(location.href, name)
    }
    function pageGameId() {
      const el = document.querySelector('#section[data-game-id], [data-game-id]')
      const v = el && el.getAttribute('data-game-id')
      return /^\d+$/.test(v || '') ? v : ''
    }

    /* =====================================================================
     * State: download list ("bucket"), adding queue, history
     * Persisted and synced across tabs.
     * ===================================================================== */
    const listeners = []
    const pendingKinds = new Set()
    let emitTimer = null
    function emit(kind) {
      pendingKinds.add(kind)
      if (emitTimer) return
      // setTimeout rather than rAF so updates (and the tab-title progress) still happen in background tabs
      emitTimer = setTimeout(() => {
        emitTimer = null
        const kinds = new Set(pendingKinds)
        pendingKinds.clear()
        for (const fn of listeners) {
          try {
            fn(kinds)
          } catch (e) {
            Log.error('listener failed', e)
          }
        }
      }, 16)
    }

    const bucket = new Map() // fileKey -> entry {mod, gameId, file, addedAt}
    const dlHistory = new Map() // fileKey -> ts (insertion ordered, oldest first)
    const historyMods = new Set()

    // Per-mod file counts and total size, rebuilt lazily after any change. Card syncing asks for these
    // once per card on every update, so caching turns that from O(cards x list) into O(list).
    let bstats = null
    function bucketStats() {
      if (!bstats) {
        const mods = new Map()
        let kb = 0
        for (const [k, e] of bucket) {
          const mk = modKeyOfFileKey(k)
          mods.set(mk, (mods.get(mk) || 0) + 1)
          kb += e.file.sizeKB || 0
        }
        bstats = { mods, kb }
      }
      return bstats
    }
    const bucketCountForMod = mk => bucketStats().mods.get(mk) || 0
    const bucketSizeKB = () => bucketStats().kb
    const bucketModCount = () => bucketStats().mods.size

    function loadBucket() {
      bucket.clear()
      bstats = null
      const d = store.get(KEYS.bucket, null)
      if (d && Array.isArray(d.entries))
        for (const e of d.entries) {
          if (!e || !e.mod || !e.mod.modId || !e.file || !e.file.id) continue
          e.mod.gameDomain = String(e.mod.gameDomain || '').toLowerCase()
          bucket.set(fileKey(e.mod, e.file.id), e)
        }
    }
    const saveBucket = debounce(() => store.set(KEYS.bucket, { v: 2, entries: [...bucket.values()] }), 200)
    function bucketChanged() {
      bstats = null
      saveBucket()
      emit('bucket')
    }

    function loadHistory() {
      dlHistory.clear()
      historyMods.clear()
      const d = store.get(KEYS.history, {}) || {}
      for (const [k, ts] of Object.entries(d).sort((a, b) => a[1] - b[1])) {
        dlHistory.set(k, ts)
        historyMods.add(modKeyOfFileKey(k))
      }
    }
    const saveHistory = debounce(() => store.set(KEYS.history, Object.fromEntries(dlHistory)), 300)

    function recordHistory(key) {
      dlHistory.delete(key)
      dlHistory.set(key, Date.now())
      while (dlHistory.size > HISTORY_CAP) dlHistory.delete(dlHistory.keys().next().value)
      historyMods.add(modKeyOfFileKey(key))
      saveHistory()
      emit('history')
    }
    function clearHistory() {
      dlHistory.clear()
      historyMods.clear()
      saveHistory()
      emit('history')
    }

    function makeEntry(mod, gameId, file) {
      return {
        mod: pickMod(mod),
        gameId: gameId ? String(gameId) : '',
        file: { id: String(file.id), name: file.name || `File ${file.id}`, version: file.version || '', sizeKB: file.sizeKB || 0, date: file.date || 0, cat: file.cat || '', optional: !!file.optional, fromCollection: file.fromCollection || '', ...(file.archive ? { archive: file.archive } : {}) },
        addedAt: Date.now()
      }
    }
    function addToBucket(mod, gameId, file) {
      const k = fileKey(mod, file.id)
      const prev = bucket.get(k)
      const e = makeEntry(mod, gameId || (prev && prev.gameId), file)
      if (prev) e.addedAt = prev.addedAt
      bucket.set(k, e)
      bucketChanged()
    }
    function putEntries(entries) {
      for (const e of entries) bucket.set(fileKey(e.mod, e.file.id), e)
      bucketChanged()
    }
    function removeFromBucket(key) {
      if (!bucket.delete(key)) return
      bucketChanged()
    }
    function takeModFromBucket(mk) {
      const out = []
      const pre = mk + '|'
      for (const [k, e] of [...bucket])
        if (k.startsWith(pre)) {
          out.push(e)
          bucket.delete(k)
        }
      if (out.length) bucketChanged()
      return out
    }
    function emptyBucket() {
      bucket.clear()
      bucketChanged()
    }

    // Keep tabs in sync (Tampermonkey + Violentmonkey support this)
    if (typeof GM_addValueChangeListener === 'function') {
      const onRemote = (fn, kind) => (_k, _o, _n, remote) => {
        if (!remote) return
        fn()
        emit(kind)
      }
      GM_addValueChangeListener(KEYS.bucket, onRemote(loadBucket, 'bucket'))
      GM_addValueChangeListener(KEYS.history, onRemote(loadHistory, 'history'))
    }

    /* =====================================================================
     * Files tab: fetch + parse
     * ===================================================================== */
    function extractGameId(html, domain) {
      return (html.match(/data-game-id=["'](\d+)["']/i) || [])[1] || (html.match(/"game_?id"\s*:\s*(\d+)/i) || [])[1] || (html.match(/[?&]game_id=(\d+)/i) || [])[1] || gameIds[domain] || ''
    }
    const catOf = name => (CATS.find(c => c.match === norm(name).toLowerCase()) || {}).id || null

    const fileCache = new Map() // modKey -> Promise<{gameId, categories, error}>
    function resolveModFiles(mod, { fresh = false } = {}) {
      const k = modKey(mod)
      if (fresh) fileCache.delete(k)
      if (!fileCache.has(k)) {
        const p = doResolveModFiles(mod).then(
          r => {
            if (r.error) fileCache.delete(k) // don’t cache failures, allow retry
            return r
          },
          e => {
            fileCache.delete(k)
            throw e
          }
        )
        fileCache.set(k, p)
      }
      return fileCache.get(k)
    }

    async function doResolveModFiles(mod) {
      const opts = { headers: { 'X-Requested-With': 'XMLHttpRequest' } }
      let res = await gmRequest(`${mod.baseUrl}?tab=files`, opts)
      if (!res.text) {
        const alt = mod.baseUrl.includes('/games/') ? mod.baseUrl.replace('/games/', '/') : mod.baseUrl.replace(/(\.com)\//, '$1/games/')
        if (alt !== mod.baseUrl) res = await gmRequest(`${alt}?tab=files`, opts)
      }
      if (NNW.isCloudflareChallenge(res)) return { gameId: '', categories: [], error: 'cloudflare' }
      const html = res.text || ''
      if (!html) return { gameId: '', categories: [], error: 'network' }

      const gameId = extractGameId(html, mod.gameDomain)
      if (gameId) rememberGameId(mod.gameDomain, gameId)

      const extra = { gallery: [], descs: {} }
      let categories = parseFilesTab(html, extra)
      if (!categories.some(c => c.files.length) && gameId) {
        const w = (await gmRequest(`${ORIGIN}/Core/Libs/Common/Widgets/ModFilesTab?id=${encodeURIComponent(mod.modId)}&game_id=${encodeURIComponent(gameId)}`, opts)).text || ''
        const wc = parseFilesTab(w)
        if (wc.some(c => c.files.length)) categories = wc
      }
      categories = categories
        .map(c => ({ ...c, cat: catOf(c.name) }))
        .filter(c => c.cat && PICKER_CATS.includes(c.cat))
        .map(c => ({ ...c, files: c.files.map(f => ({ ...f, cat: c.cat })) }))
      return { gameId, categories, gallery: extra.gallery, descs: extra.descs, name: modNameFromHtml(html), error: categories.some(c => c.files.length) ? null : 'nofiles' }
    }
    // the mod's name as its page shows it (for mods added from a bare link)
    function modNameFromHtml(html) {
      const raw = (html.match(/id="pagetitle"[\s\S]{0,600}?<h1[^>]*>([\s\S]*?)<\/h1>/i) || html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || ''
      const txt = norm(new DOMParser().parseFromString(raw, 'text/html').body.textContent)
      const i = txt.lastIndexOf(' at ')
      return i > 0 && /Nexus/.test(txt.slice(i)) ? txt.slice(0, i) : txt
    }

    function parseFilesTab(html, extra) {
      if (!html) return []
      let doc
      try {
        doc = new DOMParser().parseFromString(html, 'text/html')
      } catch {
        return []
      }
      if (extra) extra.gallery = parseGallery(doc)
      const headers = doc.querySelectorAll('dt.file-expander-header[data-id]')
      if (!headers.length) return parseFilesTabHeuristic(doc)
      const order = []
      const cats = new Map()
      for (const dt of headers) {
        const section = dt.closest('.files-tabs, [id^="file-container-"], .tabbed-section')
        let name = norm(section?.querySelector('.file-category-header h2, h2')?.textContent || '')
        if (!name) {
          const m = (section?.id || '').match(/file-container-(.+)/)
          name = m ? m[1].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'Files'
        }
        if (!cats.has(name)) {
          cats.set(name, [])
          order.push(name)
        }
        cats.get(name).push(extractFileFromDt(dt))
        if (extra) {
          const dd = dt.nextElementSibling && dt.nextElementSibling.tagName === 'DD' ? dt.nextElementSibling : null
          const d = fileDescBb(dd && dd.querySelector('.files-description'))
          if (d) extra.descs[dt.getAttribute('data-id')] = d
        }
      }
      return order.map(name => ({ name, files: cats.get(name) }))
    }

    function extractFileFromDt(dt) {
      const id = dt.getAttribute('data-id')
      const name = norm(dt.getAttribute('data-name')) || norm(dt.querySelector('p')?.textContent) || `File ${id}`
      const version = norm(dt.getAttribute('data-version')) || norm(dt.querySelector('.stat-version .stat')?.textContent)
      const sizeKB = parseInt(dt.getAttribute('data-size') || '', 10) || parseSizeToKB(dt.querySelector('.stat-filesize .stat')?.textContent)
      const rawDate = parseInt(dt.getAttribute('data-date') || '', 10)
      const date = rawDate ? (rawDate > 1e12 ? rawDate : rawDate * 1000) : Date.parse(norm(dt.querySelector('.stat-uploaddate .stat')?.textContent)) || 0
      const dd = dt.nextElementSibling && dt.nextElementSibling.tagName === 'DD' ? dt.nextElementSibling : null
      const f = { id, name, version, sizeKB: sizeKB || 0, date }
      const archive = archiveName(dd?.querySelector('.btn-ajax-content-preview[data-url]')?.getAttribute('data-url'))
      if (archive) f.archive = archive
      const deps = parseDependencies(dd?.querySelector('mod-download-modal[dependencies]')?.getAttribute('dependencies'))
      if (deps.length) f.deps = deps
      return f
    }
    // The download popup lists what each file needs as groups; files inside one group are alternatives
    // (for example a Steam and a GOG build). uid = game id * 2^32 + file id.
    function parseDependencies(raw) {
      if (!raw) return []
      let groups
      try {
        groups = JSON.parse(raw)
      } catch {
        return []
      }
      const out = []
      for (const g of Array.isArray(groups) ? groups : []) {
        const alts = []
        for (const x of (g && g.files) || []) {
          const uid = Number(x && x.uid)
          const mod = x && x.mod && parseModFromHref(String(x.mod.url || ''), norm(x.mod.name))
          if (!uid || !mod) continue
          alts.push({ mod: pickMod(mod), gameId: String(Math.floor(uid / 4294967296) || ''), file: { id: String(uid % 4294967296), name: norm(x.name) || `File ${uid % 4294967296}`, version: norm(x.version) } })
        }
        if (alts.length) out.push(alts)
      }
      return out
    }
    function parseGallery(doc) {
      const out = []
      for (const li of doc.querySelectorAll('#sidebargallery li.thumb[data-src], #sidebargallery [data-src]')) {
        const u = li.getAttribute('data-src')
        if (u && /^https:\/\/[^/]*nexusmods\.com\//i.test(u) && !out.includes(u)) out.push(u)
      }
      return out
    }

    // Fallback parser if Nexus ever changes the files-tab markup.
    function parseFilesTabHeuristic(doc) {
      const cats = []
      let current = null
      const seen = new Set()
      for (const el of doc.querySelectorAll('h1,h2,h3,h4,h5,[data-id]')) {
        const txt = norm(el.textContent).toLowerCase()
        if (/^h[1-5]$/i.test(el.tagName) && KNOWN_CATEGORIES.includes(txt)) {
          current = { name: norm(el.textContent), files: [] }
          cats.push(current)
          continue
        }
        const id = el.getAttribute && el.getAttribute('data-id')
        if (id && /^\d+$/.test(id) && !seen.has(id) && isFileEntry(el)) {
          seen.add(id)
          if (!current) {
            current = { name: 'Main files', files: [] }
            cats.push(current)
          }
          const t = rowText(el)
          current.files.push({
            id,
            name: extractName(el, id, t),
            version: (grab(/Version\s*([0-9][\w.+-]*)/i, t) || grab(/\bv\.?\s*([0-9][\w.+-]*)\b/i, t)).replace(/\s+/g, ''),
            sizeKB: parseSizeToKB(grab(/File\s*size\s*([\d][\d.,]*\s*[KMGT]B)/i, t) || grab(/\b([\d][\d.,]*\s*[KMGT]B)\b/i, t)),
            date: 0
          })
        }
      }
      return cats
    }
    function isFileEntry(el) {
      if (el.className && /file-expander|file-header|accordion/i.test(String(el.className))) return true
      if (el.querySelector && el.querySelector('a[href*="file_id="], a[href*="/api/files/"]')) return true
      return /manual download|mod manager download/i.test(el.textContent || '')
    }
    function rowText(el) {
      let t = el.textContent || ''
      if (el.nextElementSibling) t += ' ' + (el.nextElementSibling.textContent || '')
      return norm(t)
    }
    function grab(re, t) {
      const m = t.match(re)
      return m ? norm(m[1]) : ''
    }
    function extractName(el, id, full) {
      for (const sel of ['[data-name]', '[class*="file-name" i]', '[class*="filename" i]']) {
        const c = el.querySelector(sel)
        const v = c && (c.getAttribute('data-name') || norm(c.textContent))
        if (goodName(v)) return v
      }
      for (const sel of ['h2', 'h3', 'h4', 'strong', 'a:not(.btn)']) {
        const v = norm(el.querySelector(sel)?.textContent)
        if (goodName(v)) return v
      }
      const lead = norm(full.split(/\s*(?:Downloaded|Date uploaded|Uploaded|File size|Unique DLs|Total DLs|Version|Manual download|Mod manager download|Preview file contents)/i)[0])
      return goodName(lead) ? lead : `File ${id}`
    }
    const goodName = t => t && t.length > 1 && t.length < 200 && !KNOWN_CATEGORIES.includes(t.toLowerCase()) && !/^file \d+$/i.test(t)

    // Which files ticking a mod adds automatically.
    function defaultFilesFor(mod, categories, { ignoreHistory = false } = {}) {
      const out = []
      for (const c of categories) {
        if (c.cat === 'main') {
          if (cfg.MainPreselect === 'all') out.push(...c.files)
          else if (cfg.MainPreselect === 'newest' && c.files.length) out.push(c.files.reduce((a, b) => ((b.date || 0) > (a.date || 0) ? b : a)))
        } else if (c.cat === 'optional' && cfg.PreselectOptional) out.push(...c.files)
      }
      return cfg.SkipDownloaded && !ignoreHistory ? out.filter(f => !dlHistory.has(fileKey(mod, f.id))) : out
    }

    /* =====================================================================
     * Collections (Nexus GraphQL API)
     * ===================================================================== */
    let gqlEndpoint = null
    async function gql(query, variables) {
      const eps = gqlEndpoint ? [gqlEndpoint, ...GQL_ENDPOINTS.filter(e => e !== gqlEndpoint)] : GQL_ENDPOINTS
      let netError = 'network'
      for (const ep of eps) {
        const res = await gmRequest(ep, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          data: JSON.stringify({ query, variables })
        })
        if (!res.text) continue
        if (NNW.isCloudflareChallenge(res)) {
          netError = 'cloudflare'
          continue
        }
        let j
        try {
          j = JSON.parse(res.text)
        } catch {
          netError = 'api'
          continue
        }
        if (!j || (j.data === undefined && !j.errors)) {
          netError = 'api'
          continue
        }
        gqlEndpoint = ep
        return { data: j.data || null, errors: j.errors || null }
      }
      return { data: null, errors: null, netError }
    }

    // Richest query first; if Nexus rejects a field we fall back to the long-standing minimal one.
    const COLLECTION_QUERIES = [
      `query NbdCollectionFiles($slug: String!, $revision: Int, $viewAdultContent: Boolean) {
        collectionRevision(slug: $slug, revision: $revision, viewAdultContent: $viewAdultContent) {
          revisionNumber
          modFiles { fileId optional file { fileId name version size sizeInBytes date categoryId mod { modId name game { id domainName } } } }
          externalResources { id name resourceType resourceUrl optional }
        }
      }`,
      `query NbdCollectionFilesMin($slug: String!, $revision: Int, $viewAdultContent: Boolean) {
        collectionRevision(slug: $slug, revision: $revision, viewAdultContent: $viewAdultContent) {
          modFiles { fileId optional file { fileId name size sizeInBytes version mod { modId name game { domainName } } } }
          externalResources { id name resourceType resourceUrl }
        }
      }`
    ]
    const COLLECTION_NAME_QUERY = `query NbdCollectionName($slug: String!) { collection(slug: $slug, viewAdultContent: true) { name game { id domainName } } }`

    const collectionCache = new Map()
    function loadCollection(target, { fresh = false } = {}) {
      const k = `${target.slug}@${target.revision || 'latest'}`
      if (fresh) collectionCache.delete(k)
      if (!collectionCache.has(k)) {
        const p = doLoadCollection(target)
          .catch(e => {
            Log.error('collection load failed', e)
            return { error: 'api', detail: String(e) }
          })
          .then(r => {
            if (r.error) collectionCache.delete(k)
            return r
          })
        collectionCache.set(k, p)
      }
      // keep the bar in step with whichever load finished last (page open, picker or a tick), cached or not
      return collectionCache.get(k).then(r => {
        if (coll.key === k && coll.data !== r) {
          coll.status = r.error ? 'error' : 'ready'
          coll.data = r
          emit('collection')
        }
        return r
      })
    }

    async function doLoadCollection(target) {
      const base = { slug: target.slug }
      if (target.revision) base.revision = target.revision
      let rev = null
      let lastErr = ''
      // try each query with adult content allowed, then without (in case the API refuses that flag when logged out)
      const attempts = []
      for (const q of COLLECTION_QUERIES) attempts.push([q, { ...base, viewAdultContent: true }])
      attempts.push([COLLECTION_QUERIES[COLLECTION_QUERIES.length - 1], { ...base, viewAdultContent: false }])
      for (const [q, vars] of attempts) {
        const r = await gql(q, vars)
        if (r.netError) return { error: r.netError }
        rev = r.data && r.data.collectionRevision
        if (rev && Array.isArray(rev.modFiles)) break
        lastErr = r.errors ? r.errors.map(e => e && e.message).join('; ') : 'not found'
        Log.warn('collection query rejected', lastErr)
        rev = null
      }
      if (!rev) return { error: /not.?found|could not find|does not exist|no collection/i.test(lastErr) ? 'notfound' : 'api', detail: lastErr }

      let name = norm(document.querySelector('main h1, h1')?.textContent)
      try {
        const n = await gql(COLLECTION_NAME_QUERY, { slug: target.slug })
        const c = n.data && n.data.collection
        if (c && c.name) name = norm(c.name)
        if (c && c.game && c.game.id && c.game.domainName) rememberGameId(c.game.domainName, c.game.id)
      } catch {}

      const fallbackGameId = gameIds[target.gameDomain] || pageGameId()
      const files = []
      const seen = new Set()
      for (const mf of rev.modFiles) {
        const f = mf && mf.file
        if (!f || !f.mod || f.mod.modId == null) continue
        const domain = String((f.mod.game && f.mod.game.domainName) || target.gameDomain).toLowerCase()
        const gid = f.mod.game && f.mod.game.id ? String(f.mod.game.id) : domain === target.gameDomain ? fallbackGameId : gameIds[domain] || ''
        if (gid) rememberGameId(domain, gid)
        const mod = { gameDomain: domain, modId: String(f.mod.modId), baseUrl: `${ORIGIN}/${domain}/mods/${f.mod.modId}`, name: norm(f.mod.name) || `Mod ${f.mod.modId}` }
        const id = String(mf.fileId || f.fileId || '')
        if (!id) continue
        const key = fileKey(mod, id)
        if (seen.has(key)) continue
        seen.add(key)
        const bytes = Number(f.sizeInBytes)
        const sizeKB = bytes > 0 ? Math.round(bytes / 1024) : Number(f.size) || 0
        const rawDate = Number(f.date) || 0
        files.push({
          key,
          mod,
          gameId: gid,
          file: { id, name: norm(f.name) || `File ${id}`, version: norm(f.version), sizeKB, date: rawDate ? (rawDate > 1e12 ? rawDate : rawDate * 1000) : 0, cat: GQL_CATEGORY[f.categoryId] || '', optional: !!mf.optional, fromCollection: name || `Collection ${target.slug}` }
        })
      }
      const external = (rev.externalResources || [])
        .filter(r => r && (r.resourceUrl || r.name))
        .map(r => ({ name: norm(r.name) || 'External file', url: r.resourceUrl || '', type: String(r.resourceType || '').toLowerCase(), optional: !!r.optional }))
      return { error: files.length ? null : 'empty', name: name || `Collection ${target.slug}`, revision: rev.revisionNumber || target.revision || null, files, external }
    }

    /* =====================================================================
     * Download counts (Nexus public stats CSVs): lazy, never blocks the UI.
     * The per-file CSV can be very large for big games, so we keep the raw
     * text and look ids up on demand instead of building a map of every row.
     * ===================================================================== */
    const csvCache = new Map()
    function getCsv(url) {
      if (!csvCache.has(url)) {
        csvCache.set(
          url,
          gmRequest(url, { timeout: Math.max(cfg.RequestTimeout, 60000) })
            .then(r => {
              const t = r.text || ''
              return !t || /<html/i.test(t.slice(0, 400)) ? null : t
            })
            .catch(() => null)
        )
      }
      return csvCache.get(url)
    }
    function csvLookup(text, id) {
      id = String(id)
      let i = text.startsWith(id + ',') ? 0 : text.indexOf('\n' + id + ',')
      if (i < 0) return null
      if (i > 0) i += 1
      const end = text.indexOf('\n', i)
      const p = text.slice(i, end < 0 ? undefined : end).split(',')
      const a = parseInt(p[1], 10) || 0
      const b = parseInt(p[2], 10) || 0
      return { total: Math.max(a, b), unique: Math.min(a, b) } // total >= unique; column order varies
    }
    async function statsFor(kind, gameId, id) {
      if (!gameId || !cfg.ShowDownloadCounts) return null
      const t = await getCsv(`https://staticstats.nexusmods.com/live_download_counts/${kind}/${gameId}.csv`)
      return t ? csvLookup(t, id) : null
    }

    /* =====================================================================
     * Download resolution
     * ===================================================================== */
    // nxm: true asks for a mod-manager link (nxm://…) instead of a file link
    async function resolveDownloadUrl(entry, { nxm = false } = {}) {
      const { mod, file } = entry
      let gameId = entry.gameId || gameIds[mod.gameDomain] || ''
      if (!gameId) {
        try {
          gameId = (await resolveModFiles(mod)).gameId || ''
          if (gameId) entry.gameId = gameId
        } catch {}
      }
      if (gameId) {
        try {
          const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(cfg.RequestTimeout) : undefined
          const r = await fetch(GENERATE_ENDPOINT, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
            body: `fid=${encodeURIComponent(file.id)}&game_id=${encodeURIComponent(gameId)}${nxm ? '&nmm=1' : ''}`,
            signal
          })
          if (r.status === 429) return { url: null, error: 'rate-limited' }
          const ex = NNW.parseDownloadURLFromResponse(await r.text(), nxm)
          if (ex && NNW.isUsableDownloadUrl(ex.url, nxm) && (!nxm || /^nxm:\/\//i.test(ex.url))) return { url: ex.url }
        } catch (e) {
          Log.debug('in-page request failed, falling back', e)
        }
      }
      // Fallback: No Wait++ resolver (GM request, then scraping the file page)
      try {
        const res = await NNW.getDownloadUrl({ fileId: file.id, gameId: gameId || null, isNMM: nxm, href: `${mod.baseUrl}?tab=files&file_id=${encodeURIComponent(file.id)}${nxm ? '&nmm=1' : ''}` })
        if (nxm && res && res.url && !/^nxm:\/\//i.test(res.url)) return { url: null, error: 'no-nxm' }
        return res && res.url ? { url: res.url } : { url: null, error: (res && res.error) || 'unresolved' }
      } catch (e) {
        return { url: null, error: String(e) }
      }
    }

    function humanError(err) {
      const s = String(err || '')
      if (/^http-\d+$/.test(s)) return `Nexus refused the download (error ${s.slice(5)}). The link may have expired.`
      return (
        {
          'rate-limited': 'Nexus is limiting requests. Try a slower download pace.',
          'no-nxm': 'Nexus didn’t give a mod manager link for this file. Try your browser’s downloads instead.',
          'cloudflare-challenge': 'Nexus security check',
          unresolved: 'No download link. Are you logged in?',
          'Could not resolve file link (are you logged in?)': 'No download link. Are you logged in?',
          network: "Couldn’t download the file.",
          stalled: 'The download stopped responding.',
          incomplete: 'The download ended before the whole file arrived.',
          'not-a-file': 'Nexus sent a web page instead of the file.',
          'folder-lost': "Couldn’t save into the folder. It may have been moved or deleted, or permission was taken away.",
          'disk-full': 'There is not enough free disk space.',
          memory: 'The browser ran out of memory building the zip. Choose a smaller zip size in Settings, or save into a folder.'
        }[s] ||
        s ||
        'Unknown error'
      )
    }

    function triggerBrowserDownload(url) {
      const ifr = document.createElement('iframe')
      ifr.className = 'nbd-ui nbd-dl-frame'
      ifr.style.display = 'none'
      ifr.src = url
      document.body.appendChild(ifr)
      setTimeout(() => ifr.remove(), 90000)
    }

    // Links on the CDN (and signed file links on Nexus file hosts) are the file itself and can be fetched
    // directly. Links back to a Nexus page (rare fallbacks) need the browser, so those go through a normal download.
    function isFileUrl(u) {
      try {
        const x = new URL(u)
        if (!/^https?:$/.test(x.protocol)) return false
        if (/(^|\.)nexus-cdn\.com$/i.test(x.hostname)) return true
        if (/(^|\.)nexusmods\.com$/i.test(x.hostname)) {
          if (/^(www|next|api|api-router|users|forums|staticstats)\./i.test(x.hostname) || x.hostname === 'nexusmods.com') return false
          return /^\/cdn\//i.test(x.pathname) || (x.searchParams.has('md5') && x.searchParams.has('expires'))
        }
        return true
      } catch {
        return false
      }
    }

    /* =====================================================================
     * Zip writer. Store-only (no compression): mod archives are already
     * compressed, so this is fast and needs no library. Zip64 is used
     * automatically once an archive goes past 4 GB.
     * ===================================================================== */
    const CRC_TABLE = (() => {
      const t = new Int32Array(256)
      for (let n = 0; n < 256; n++) {
        let c = n
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        t[n] = c
      }
      return t
    })()
    function crc32(crc, bytes) {
      let c = ~crc
      for (let i = 0, n = bytes.length; i < n; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8)
      return ~c >>> 0
    }
    const U32 = 0xffffffff
    const ZIP_ENC = new TextEncoder()
    function set64(v, o, n) {
      v.setUint32(o, n % 4294967296, true)
      v.setUint32(o + 4, Math.floor(n / 4294967296), true)
    }
    function dosStamp(d) {
      return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }
    }
    // e: {nameBytes, size, crc, offset, time, date}
    function zipLocalHeader(e, force64) {
      const big = force64 || e.size >= U32
      const nl = e.nameBytes.length
      const b = new Uint8Array(30 + nl + (big ? 20 : 0))
      const v = new DataView(b.buffer)
      v.setUint32(0, 0x04034b50, true)
      v.setUint16(4, big ? 45 : 20, true)
      v.setUint16(6, 0x0800, true) // UTF-8 names
      v.setUint16(8, 0, true) // stored
      v.setUint16(10, e.time, true)
      v.setUint16(12, e.date, true)
      v.setUint32(14, e.crc, true)
      v.setUint32(18, big ? U32 : e.size, true)
      v.setUint32(22, big ? U32 : e.size, true)
      v.setUint16(26, nl, true)
      v.setUint16(28, big ? 20 : 0, true)
      b.set(e.nameBytes, 30)
      if (big) {
        const o = 30 + nl
        v.setUint16(o, 1, true)
        v.setUint16(o + 2, 16, true)
        set64(v, o + 4, e.size)
        set64(v, o + 12, e.size)
      }
      return b
    }
    // central directory + end records for entries whose data ends at cdOffset
    function zipCentral(entries, cdOffset, force64) {
      const chunks = []
      let cdSize = 0
      for (const e of entries) {
        const bigSize = force64 || e.size >= U32
        const bigOff = force64 || e.offset >= U32
        const xl = (bigSize ? 16 : 0) + (bigOff ? 8 : 0)
        const nl = e.nameBytes.length
        const b = new Uint8Array(46 + nl + (xl ? 4 + xl : 0))
        const v = new DataView(b.buffer)
        v.setUint32(0, 0x02014b50, true)
        v.setUint16(4, 45, true)
        v.setUint16(6, xl ? 45 : 20, true)
        v.setUint16(8, 0x0800, true)
        v.setUint16(10, 0, true)
        v.setUint16(12, e.time, true)
        v.setUint16(14, e.date, true)
        v.setUint32(16, e.crc, true)
        v.setUint32(20, bigSize ? U32 : e.size, true)
        v.setUint32(24, bigSize ? U32 : e.size, true)
        v.setUint16(28, nl, true)
        v.setUint16(30, xl ? 4 + xl : 0, true)
        v.setUint32(42, bigOff ? U32 : e.offset, true)
        b.set(e.nameBytes, 46)
        if (xl) {
          let o = 46 + nl
          v.setUint16(o, 1, true)
          v.setUint16(o + 2, xl, true)
          o += 4
          if (bigSize) {
            set64(v, o, e.size)
            set64(v, o + 8, e.size)
            o += 16
          }
          if (bigOff) set64(v, o, e.offset)
        }
        chunks.push(b)
        cdSize += b.length
      }
      const n = entries.length
      const need64 = force64 || n >= 0xffff || cdSize >= U32 || cdOffset >= U32
      if (need64) {
        const z = new Uint8Array(56 + 20)
        const v = new DataView(z.buffer)
        v.setUint32(0, 0x06064b50, true)
        set64(v, 4, 44)
        v.setUint16(12, 45, true)
        v.setUint16(14, 45, true)
        set64(v, 24, n)
        set64(v, 32, n)
        set64(v, 40, cdSize)
        set64(v, 48, cdOffset)
        v.setUint32(56, 0x07064b50, true)
        set64(v, 64, cdOffset + cdSize)
        v.setUint32(72, 1, true)
        chunks.push(z)
      }
      const end = new Uint8Array(22)
      const v = new DataView(end.buffer)
      v.setUint32(0, 0x06054b50, true)
      v.setUint16(8, Math.min(n, 0xffff), true)
      v.setUint16(10, Math.min(n, 0xffff), true)
      v.setUint32(12, need64 ? U32 : cdSize, true)
      v.setUint32(16, need64 ? U32 : cdOffset, true)
      chunks.push(end)
      return new Blob(chunks)
    }
    // Collects finished files and saves a zip once it reaches `limit` bytes, and once more at the end.
    // item is the run item for a downloaded file, or null for extras (pictures, info pages).
    // beforeFlush(items, partNo) may return [{name, bytes}] to add last (the catalog for that part).
    function createZipWriter({ baseName, limit, numbered, save, onSaved, beforeFlush }) {
      const stamp = dosStamp(new Date())
      let parts = []
      let entries = []
      let items = []
      let taken = new Set()
      let offset = 0
      let partNo = 0
      let hasFile = false
      const put = (name, blob, crc, item) => {
        const e = { nameBytes: ZIP_ENC.encode(uniqueIn(taken, name)), size: blob.size, crc, offset, time: stamp.time, date: stamp.date }
        const head = zipLocalHeader(e)
        parts.push(head, blob)
        offset += head.length + blob.size
        entries.push(e)
        if (item) items.push(item)
      }
      const w = {
        get part() {
          return partNo + 1
        },
        add(name, blob, crc, item) {
          if (item && hasFile && offset + blob.size + 1024 > limit) w.flush()
          if (item) hasFile = true
          put(name, blob, crc, item)
        },
        flush() {
          if (!entries.length) return
          if (beforeFlush && items.length) {
            for (const x of beforeFlush(items, partNo + 1) || []) {
              const bytes = x.bytes instanceof Uint8Array ? x.bytes : ZIP_ENC.encode(String(x.bytes))
              put(x.name, new Blob([bytes]), crc32(0, bytes), null)
            }
          }
          const blob = new Blob([...parts, zipCentral(entries, offset)], { type: 'application/zip' })
          partNo++
          const name = `${baseName}${numbered || partNo > 1 ? ` part ${partNo}` : ''}.zip`
          const done = items
          parts = []
          entries = []
          items = []
          taken = new Set()
          offset = 0
          hasFile = false
          save(blob, name)
          onSaved(done, name)
        }
      }
      return w
    }

    function saveBlob(blob, name) {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.className = 'nbd-ui'
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      // the browser reads the blob while saving, so it’s only released well afterwards
      setTimeout(() => URL.revokeObjectURL(url), 600000)
    }

    async function crcOfBlob(blob) {
      const r = blob.stream().getReader()
      let c = 0
      for (;;) {
        const { done, value } = await r.read()
        if (done) return c
        c = crc32(c, value)
      }
    }

    /* =====================================================================
     * Saving into a folder (File System Access API)
     * ===================================================================== */
    async function getFolder({ pick = false } = {}) {
      if (!FOLDER_OK) return null
      if (!pick) {
        const h = await idb.get('dir')
        if (h && typeof h.queryPermission === 'function') {
          try {
            let perm = await h.queryPermission({ mode: 'readwrite' })
            if (perm === 'prompt') perm = await h.requestPermission({ mode: 'readwrite' })
            if (perm === 'granted') return rememberFolder(h, false)
          } catch (e) {
            Log.debug('stored folder not usable', e)
          }
        }
      }
      try {
        const h = await pickerHost.showDirectoryPicker({ id: 'nexus-batch-download', mode: 'readwrite', startIn: 'downloads' })
        return rememberFolder(h, true)
      } catch (e) {
        if (!e || e.name !== 'AbortError') Log.warn('folder picker failed', e)
        return null
      }
    }
    function rememberFolder(h, persist) {
      if (persist) idb.set('dir', h)
      if (ui.folderName !== h.name) {
        ui.folderName = h.name
        saveUi()
      }
      return h
    }
    // size of a file in the folder, -1 if it isn’t there, -2 if a subfolder has that name
    async function sizeInFolder(dir, name) {
      try {
        return (await (await dir.getFileHandle(name)).getFile()).size
      } catch (e) {
        return e && e.name === 'TypeMismatchError' ? -2 : -1
      }
    }
    // A free name for this file, or {same:true} when an identical-sized copy is already there.
    // Names are reserved per folder (path) for the run, so two files saving at once never collide.
    const resKey = (path, n) => `${path}/${n}`.toLowerCase()
    async function freeName(dir, name, size, path = '') {
      const [stem, ext] = splitExt(name)
      for (let i = 1; i < 100; i++) {
        const n = i === 1 ? name : `${stem} (${i})${ext}`
        if (run.reserved.has(resKey(path, n))) continue
        const have = await sizeInFolder(dir, n)
        if (size && have === size) return { name: n, same: true }
        if (have === -1) {
          run.reserved.add(resKey(path, n))
          return { name: n }
        }
      }
      const n = `${stem} (${Date.now()})${ext}`
      run.reserved.add(resKey(path, n))
      return { name: n }
    }

    /* ---------- one folder per mod (folder and zip modes) ---------- */
    const libraryOn = () => cfg.ModFolders && (run.mode === 'folder' || run.mode === 'zip')
    const joinPath = (path, name) => (path ? `${path}/${name}` : name)
    // "SkyUI (12604)"; with mods from several games in one run, inside a folder per game
    function modFolderPath(mod) {
      const own = safeName(`${norm(mod.name) || 'Mod'} (${mod.modId})`)
      return run.multiGame ? `${safeName(mod.gameDomain)}/${own}` : own
    }
    async function dirAt(path, create) {
      let d = run.dir
      if (path) for (const seg of path.split('/')) d = await d.getDirectoryHandle(seg, { create })
      return d
    }
    // the mod's folder, created once per run (several of its files may finish at the same moment)
    async function modDir(mod) {
      if (!libraryOn()) return { dir: run.dir, path: '' }
      const path = modFolderPath(mod)
      const k = path.toLowerCase()
      if (!run.subdirs.has(k)) {
        const p = dirAt(path, true)
        p.catch(() => run.subdirs.delete(k))
        run.subdirs.set(k, p)
      }
      return { dir: await run.subdirs.get(k), path }
    }
    // Already saved by an earlier run? Looks in the mod's folder, then at the top (where versions
    // before 2.5 saved everything). tolerance: sizes from the files tab are rounded to the KB.
    async function alreadySaved(e, name, size, tolerance) {
      if (run.mode !== 'folder' || !size || !name) return ''
      const near = have => have >= 0 && Math.abs(have - size) <= tolerance
      const sizeAt = async path => {
        try {
          return await sizeInFolder(await dirAt(path, false), name)
        } catch {
          return -1
        }
      }
      const path = libraryOn() ? modFolderPath(e.mod) : ''
      if (near(await sizeAt(path))) return joinPath(path, name)
      if (path && near(await sizeAt(''))) return name
      return ''
    }
    // Content-Disposition is hidden from in-page requests, so ask for the headers on their own.
    async function headName(url) {
      if (!gmXhr) return ''
      const r = await gmRequest(url, { method: 'HEAD', timeout: 15000 })
      return r.status >= 200 && r.status < 400 ? nameFromDisposition((String(r.headers).match(/^content-disposition:\s*(.+)$/im) || [])[1]) : ''
    }
    // First bytes of the download (to tell a .zip from a .7z), without losing them for the save.
    async function peekHead(src, signal) {
      if (src.blob) return new Uint8Array(await src.blob.slice(0, 16).arrayBuffer())
      if (!src.stream) return new Uint8Array(0)
      const reader = src.stream.getReader()
      const cancel = () => reader.cancel().catch(() => {})
      signal.addEventListener('abort', cancel, { once: true })
      let first = null
      let ended = false
      try {
        while (!first && !ended) {
          const r = await reader.read()
          if (r.done) ended = true
          else if (r.value && r.value.byteLength) first = toBytes(r.value)
        }
      } finally {
        signal.removeEventListener('abort', cancel)
      }
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      src.stream = new ReadableStream({
        start(c) {
          if (first) c.enqueue(first)
          if (ended) c.close()
        },
        async pull(c) {
          const r = await reader.read()
          if (r.done) c.close()
          else c.enqueue(r.value)
        },
        cancel(why) {
          return reader.cancel(why)
        }
      })
      return first ? first.subarray(0, 16) : new Uint8Array(0)
    }

    /* =====================================================================
     * Fetching file bytes (folder and zip modes)
     * ===================================================================== */
    const corsBlocked = new Set() // CDN hosts that refused an in-page fetch this session

    function looksLikePage(bytes) {
      const head = new TextDecoder().decode(bytes.subarray(0, 256)).trimStart().toLowerCase()
      return head.startsWith('<!doctype') || head.startsWith('<html') || (head.startsWith('<?xml') && head.includes('<error'))
    }
    async function sniffBlob(blob) {
      if (looksLikePage(new Uint8Array(await blob.slice(0, 256).arrayBuffer()))) throw new Error('not-a-file')
    }
    const toBytes = v => (v instanceof Uint8Array ? v : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v))
    function joinChunks(list, len) {
      if (list.length === 1) return list[0]
      const out = new Uint8Array(len)
      let o = 0
      for (const c of list) {
        out.set(c, o)
        o += c.length
      }
      return out
    }

    // Opens the download. Resolves to {stream|blob, size, name} or {error}.
    // 1) a normal in-page fetch: streams, and works whenever the CDN allows cross-origin reads
    // 2) the script manager’s request, which ignores CORS (streamed where supported, otherwise a blob)
    async function openTransfer(url, signal, it) {
      let host = ''
      try {
        host = new URL(url).host
      } catch {}
      if (!corsBlocked.has(host)) {
        let r = null
        try {
          r = await fetch(url, { credentials: 'omit', cache: 'no-store', signal })
        } catch (e) {
          if (signal.aborted) throw e
          corsBlocked.add(host)
        }
        if (r) {
          if (!r.ok) {
            r.body?.cancel().catch(() => {})
            return { error: `http-${r.status}` }
          }
          if (/text\/html/i.test(r.headers.get('content-type') || '')) {
            r.body?.cancel().catch(() => {})
            return { error: 'not-a-file' }
          }
          return { stream: r.body, size: Number(r.headers.get('content-length')) || 0, name: nameFromDisposition(r.headers.get('content-disposition')) || nameFromUrl(r.url) }
        }
      }
      return gmOpen(url, signal, it)
    }

    function gmOpen(url, signal, it) {
      return new Promise(resolve => {
        if (!gmXhrAbortable) return resolve({ error: 'network' })
        const useStream = gmStreamOk
        let done = false
        let req = null
        const finish = v => {
          if (!done) {
            done = true
            resolve(v)
          }
        }
        const meta = r => {
          const h = String((r && r.responseHeaders) || '')
          return {
            size: Number((h.match(/^content-length:\s*(\d+)/im) || [])[1]) || 0,
            name: nameFromDisposition((h.match(/^content-disposition:\s*(.+)$/im) || [])[1]) || nameFromUrl((r && r.finalUrl) || url),
            html: /^content-type:\s*text\/html/im.test(h)
          }
        }
        const abort = () => {
          try {
            req && req.abort && req.abort()
          } catch {}
        }
        const isStream = x => x && typeof x.getReader === 'function'
        const isBlob = x => x && typeof x.arrayBuffer === 'function' && typeof x.size === 'number'
        try {
          req = gmXhrAbortable({
            method: 'GET',
            url,
            responseType: useStream ? 'stream' : 'blob',
            onloadstart: r => {
              if (!useStream || !r || !isStream(r.response)) return
              if (r.status >= 400) {
                abort()
                return finish({ error: `http-${r.status}` })
              }
              const m = meta(r)
              if (m.html) {
                abort()
                return finish({ error: 'not-a-file' })
              }
              finish({ stream: r.response, size: m.size, name: m.name, abort })
            },
            onprogress: r => {
              if (useStream || !it || !r) return
              it.loaded = r.loaded || 0
              if (r.lengthComputable && r.total > 0) it.total = r.total
              it.lastAt = Date.now()
              tickProgress()
            },
            onload: r => {
              if (done) return
              if (r.status >= 400) return finish({ error: `http-${r.status}` })
              const m = meta(r)
              if (m.html) return finish({ error: 'not-a-file' })
              if (isBlob(r.response)) return finish({ blob: r.response, size: m.size, name: m.name })
              if (isStream(r.response)) return finish({ stream: r.response, size: m.size, name: m.name, abort })
              // the manager ignored responseType 'stream': use blobs from now on and retry
              if (useStream) gmStreamOk = false
              finish({ error: 'network' })
            },
            onerror: () => finish({ error: 'network' }),
            ontimeout: () => finish({ error: 'stalled' }),
            onabort: () => finish({ error: 'cancelled' })
          })
        } catch (e) {
          Log.warn('transfer request threw', e)
          return finish({ error: 'network' })
        }
        signal.addEventListener(
          'abort',
          () => {
            abort()
            finish({ error: signal.reason === 'stalled' ? 'stalled' : 'cancelled' })
          },
          { once: true }
        )
      })
    }

    // Reads a stream to the end in ~4 MB batches, keeping progress up to date.
    async function drain(src, sink, it, signal) {
      const reader = src.stream.getReader()
      const stop = () => {
        reader.cancel().catch(() => {})
        try {
          src.abort && src.abort()
        } catch {}
      }
      signal.addEventListener('abort', stop, { once: true })
      const buf = []
      let bufLen = 0
      let first = true
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
          if (done) break
          if (!value || !value.byteLength) continue
          const chunk = toBytes(value)
          if (first) {
            first = false
            if (looksLikePage(chunk)) throw new Error('not-a-file')
          }
          it.loaded += chunk.length
          it.lastAt = Date.now()
          tickProgress()
          buf.push(chunk)
          bufLen += chunk.length
          if (bufLen >= 4194304) {
            const out = joinChunks(buf, bufLen)
            buf.length = 0
            bufLen = 0
            await sink(out)
          }
        }
        if (bufLen) await sink(joinChunks(buf, bufLen))
        if (src.size && it.loaded < src.size) throw new Error('incomplete')
      } catch (e) {
        stop()
        throw e
      } finally {
        signal.removeEventListener('abort', stop)
      }
    }

    async function writeFile(dir, name, src, it, signal, path = '') {
      const fh = await dir.getFileHandle(name, { create: true })
      let w = null
      try {
        w = await fh.createWritable()
        if (src.blob) {
          await sniffBlob(src.blob)
          if (src.size && src.blob.size < src.size) throw new Error('incomplete')
          it.busy = true
          await w.write(src.blob)
        } else await drain(src, c => w.write(c), it, signal)
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        it.busy = true // closing runs the browser’s safety scan, which can take a while on big files
        await w.close()
      } catch (e) {
        if (w) await w.abort().catch(() => {})
        await dir.removeEntry(name).catch(() => {}) // don’t leave an empty file that a later run would trip over
        run.reserved.delete(resKey(path, name)) // a retry may use the same name again
        throw e
      } finally {
        it.busy = false
      }
    }

    async function collect(src, it, signal) {
      if (src.blob) {
        await sniffBlob(src.blob)
        if (src.size && src.blob.size < src.size) throw new Error('incomplete')
        it.busy = true
        try {
          return { blob: src.blob, crc: await crcOfBlob(src.blob) }
        } finally {
          it.busy = false
        }
      }
      let crc = 0
      const parts = []
      await drain(
        src,
        c => {
          crc = crc32(crc, c)
          parts.push(new Blob([c]))
        },
        it,
        signal
      )
      return { blob: new Blob(parts), crc }
    }

    // One attempt at getting a file into the folder or the zip.
    // The file's name, best source first: the server's Content-Disposition, the link, the archive name
    // the files tab shows, the headers asked for on their own, and last "<title>-<mod>-<file>". Whatever
    // it is, it gets the extension the first bytes show when it has none.
    async function transferOnce(it, url, signal) {
      const e = it.entry
      const known = nameFromUrl(url) || e.file.archive || ''
      const expect = (e.file.sizeKB || 0) * 1024
      if (run.mode === 'zip' && expect > run.zipLimit) return { error: 'too-big' }
      // already in the folder from an earlier run? Skip it without downloading again.
      if (known && expect) {
        const hit = await alreadySaved(e, safeName(known), expect, 2048)
        if (hit) return { ok: true, name: hit, existed: true }
      }
      const src = await openTransfer(url, signal, it)
      if (src.error) return src
      if (src.size) it.total = src.size
      const drop = () => {
        try {
          if (src.stream) src.stream.cancel().catch(() => {})
          if (src.abort) src.abort()
        } catch {}
      }
      if (run.mode === 'zip' && it.total > run.zipLimit) {
        drop()
        return { error: 'too-big' }
      }
      let raw = src.name || known
      if (!raw) raw = await headName(url)
      if (signal.aborted) {
        drop()
        throw new DOMException('Aborted', 'AbortError')
      }
      const head = await peekHead(src, signal)
      const name = safeName(withExt(raw || `${e.file.name}-${e.mod.modId}-${e.file.id}`, sniffExt(head)))
      if (run.mode === 'folder') {
        const hit = await alreadySaved(e, name, src.size, 0)
        if (hit) {
          drop()
          return { ok: true, name: hit, existed: true }
        }
        const { dir, path } = await modDir(e.mod)
        const free = await freeName(dir, name, src.size, path)
        if (free.same) {
          drop()
          return { ok: true, name: joinPath(path, free.name), existed: true }
        }
        await writeFile(dir, free.name, src, it, signal, path)
        return { ok: true, name: joinPath(path, free.name) }
      }
      const { blob, crc } = await collect(src, it, signal)
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      return { ok: true, name: libraryOn() ? joinPath(modFolderPath(e.mod), name) : name, blob, crc }
    }

    function classify(e, signal) {
      if (signal && signal.aborted) return signal.reason === 'stalled' ? 'stalled' : 'cancelled'
      const n = e && e.name
      const m = String((e && e.message) || e || '')
      if (m === 'not-a-file' || m === 'incomplete') return m
      if (n === 'QuotaExceededError') return 'disk-full'
      if (run.mode === 'folder' && (n === 'NotFoundError' || n === 'NotAllowedError')) return 'folder-lost'
      if (run.mode === 'folder' && (n === 'SecurityError' || (n === 'TypeError' && /name/i.test(m)))) return 'blocked-name'
      if (run.mode === 'zip' && (n === 'RangeError' || n === 'NotReadableError' || /memory/i.test(m))) return 'memory'
      Log.warn('transfer failed', e)
      return 'network'
    }
    const FATAL = new Set(['folder-lost', 'disk-full', 'memory'])

    /* =====================================================================
     * Mod details (Nexus API), pictures, "Mod info.html" and the "Mods.html" catalog.
     * Folder and zip modes only. Everything here is best effort: a failure never fails a download.
     * ===================================================================== */
    const MOD_FIELDS = 'modId name author summary version pictureUrl thumbnailUrl adultContent uploader { name } game { id domainName }'
    const MOD_REQ_FIELDS = 'modRequirements { nexusRequirements { nodes { modId modName url externalRequirement notes gameId } } }'
    const CATALOG_NAME = 'Mods.html'
    const INFO_NAME = 'Mod info.html'
    const CATALOG_RE = /<script type="application\/json" id="nbd-catalog">([\s\S]*?)<\/script>/
    const nexusUrl = u => (/^https:\/\/[^/]*nexusmods\.com\//i.test(String(u || '')) ? String(u) : '')
    const webUrl = u => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '')

    const detailsCache = new Map() // modKey -> Promise<details|null>
    const detailsDone = new Map() // modKey -> details, for code that can't wait
    const detailsQueue = []
    let detailsTimer = null
    let detailsReqOk = true // off for the session if Nexus rejects the requirements fields
    // Requests are batched: mods asked for within a moment of each other share one API call.
    function modDetails(mod) {
      const k = modKey(mod)
      if (!detailsCache.has(k)) {
        const p = new Promise(resolve => detailsQueue.push({ mod, resolve }))
        detailsCache.set(k, p)
        p.then(d => (d ? detailsDone.set(k, d) : detailsCache.delete(k))) // a failure may be asked again later
        if (!detailsTimer) detailsTimer = setTimeout(flushDetails, 40)
      }
      return detailsCache.get(k)
    }
    async function flushDetails() {
      detailsTimer = null
      const batch = detailsQueue.splice(0, 25)
      if (detailsQueue.length) detailsTimer = setTimeout(flushDetails, 40)
      const ok = batch.filter(b => /^[a-z0-9_-]+$/i.test(b.mod.gameDomain) && /^\d+$/.test(b.mod.modId))
      let nodes = []
      if (ok.length) {
        const ids = ok.map(b => `{gameDomain: "${b.mod.gameDomain}", modId: ${b.mod.modId}}`).join(', ')
        const q = fields => `query NbdModDetails { legacyModsByDomain(ids: [${ids}]) { nodes { ${fields} } } }`
        try {
          let r = await gql(q(detailsReqOk ? `${MOD_FIELDS} ${MOD_REQ_FIELDS}` : MOD_FIELDS))
          if (detailsReqOk && !(r.data && r.data.legacyModsByDomain) && r.errors) {
            detailsReqOk = false
            r = await gql(q(MOD_FIELDS))
          }
          nodes = (r.data && r.data.legacyModsByDomain && r.data.legacyModsByDomain.nodes) || []
        } catch (e) {
          Log.warn('mod details failed', e)
        }
      }
      for (const b of batch) {
        const n = nodes.find(x => x && String(x.modId) === b.mod.modId && (!x.game || !x.game.domainName || String(x.game.domainName).toLowerCase() === b.mod.gameDomain))
        b.resolve(n ? shapeDetails(n, b.mod) : null)
      }
    }
    function shapeDetails(n, mod) {
      const reqs = ((n.modRequirements && n.modRequirements.nexusRequirements && n.modRequirements.nexusRequirements.nodes) || []).filter(Boolean).map(r => {
        const external = !!r.externalRequirement
        const onNexus = !external && r.modId && String(r.modId) !== '0'
        const url = webUrl(r.url) || (onNexus && (!r.gameId || !n.game || String(r.gameId) === String(n.game.id)) ? `${ORIGIN}/${mod.gameDomain}/mods/${r.modId}` : '')
        return { name: norm(r.modName) || 'Unnamed requirement', url, external, modId: onNexus ? String(r.modId) : '', notes: norm(r.notes) }
      })
      return { name: norm(n.name), author: norm(n.author) || norm(n.uploader && n.uploader.name), summary: String(n.summary || '').trim(), version: norm(n.version), picture: nexusUrl(n.pictureUrl), thumb: nexusUrl(n.thumbnailUrl), requirements: reqs }
    }

    const ABOUT_FIELDS = 'modId description downloads endorsements updatedAt category game { domainName }'
    const aboutCache = new Map() // modKey -> Promise<about|null>
    const aboutQueue = []
    let aboutTimer = null
    function modAbout(mod) {
      const k = modKey(mod)
      if (!aboutCache.has(k)) {
        const p = new Promise(resolve => aboutQueue.push({ mod, resolve }))
        aboutCache.set(k, p)
        p.then(d => d || aboutCache.delete(k))
        if (!aboutTimer) aboutTimer = setTimeout(flushAbout, 40)
      }
      return aboutCache.get(k)
    }
    async function flushAbout() {
      aboutTimer = null
      const batch = aboutQueue.splice(0, 10)
      if (aboutQueue.length) aboutTimer = setTimeout(flushAbout, 40)
      const ok = batch.filter(b => /^[a-z0-9_-]+$/i.test(b.mod.gameDomain) && /^\d+$/.test(b.mod.modId))
      let nodes = []
      if (ok.length) {
        const ids = ok.map(b => `{gameDomain: "${b.mod.gameDomain}", modId: ${b.mod.modId}}`).join(', ')
        try {
          const r = await gql(`query NbdModAbout { legacyModsByDomain(ids: [${ids}]) { nodes { ${ABOUT_FIELDS} } } }`)
          nodes = (r.data && r.data.legacyModsByDomain && r.data.legacyModsByDomain.nodes) || []
        } catch (e) {
          Log.warn('mod descriptions failed', e)
        }
      }
      for (const b of batch) {
        const n = nodes.find(x => x && String(x.modId) === b.mod.modId && (!x.game || !x.game.domainName || String(x.game.domainName).toLowerCase() === b.mod.gameDomain))
        b.resolve(n ? { about: String(n.description || ''), downloads: Number(n.downloads) || 0, endorsements: Number(n.endorsements) || 0, updatedAt: String(n.updatedAt || ''), category: norm(n.category) } : null)
      }
    }

    function gmBlob(url) {
      return new Promise(resolve => {
        if (!gmXhr) return resolve(null)
        try {
          gmXhr({
            method: 'GET',
            url,
            responseType: 'blob',
            timeout: cfg.RequestTimeout,
            onload: r => resolve(r && r.status >= 200 && r.status < 300 && r.response && typeof r.response.size === 'number' && r.response.size > 0 ? r.response : null),
            onerror: () => resolve(null),
            ontimeout: () => resolve(null)
          })
        } catch {
          resolve(null)
        }
      })
    }
    const PIC_EXTS = ['.jpg', '.png', '.webp', '.gif', '.jpeg']
    function picExt(url, blob) {
      const m = String(url).split(/[?#]/)[0].match(/\.(jpe?g|png|webp|gif)$/i)
      if (m) return m[0].toLowerCase()
      return { 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[blob && blob.type] || '.jpg'
    }
    const PIC_COUNT = { few: PICTURE_FEW, all: PICTURE_LIMIT, main: 1, none: 0 }
    const PIC_DIR = 'Pictures'
    // the main picture first, then the gallery in Nexus's order; total = how many the mod has in all
    async function pictureUrls(mod, details) {
      const want = PIC_COUNT[cfg.Pictures] || 0
      if (!want) return { urls: [], total: 0 }
      const list = []
      if (details && details.picture) list.push(details.picture)
      try {
        list.push(...((await resolveModFiles(mod)).gallery || []))
      } catch {}
      const seen = new Set()
      const all = list.filter(u => {
        const t = u.split(/[?#]/)[0].split('/').pop().toLowerCase()
        if (seen.has(t)) return false
        seen.add(t)
        return true
      })
      return { urls: all.slice(0, want), total: all.length }
    }
    function picDir(mod) {
      const p = joinPath(modFolderPath(mod), PIC_DIR)
      const k = p.toLowerCase()
      if (!run.subdirs.has(k)) {
        const d = modDir(mod).then(() => dirAt(p, true))
        d.catch(() => run.subdirs.delete(k))
        run.subdirs.set(k, d)
      }
      return run.subdirs.get(k)
    }
    async function writeBlob(dir, name, blob) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
      try {
        await w.write(blob)
        await w.close()
      } catch (e) {
        await w.abort().catch(() => {})
        throw e
      }
    }

    // What this run saved, per mod, for the info pages and the catalog.
    function recordCatalog(it) {
      if (run.mode !== 'folder' && run.mode !== 'zip') return
      const e = it.entry
      const mk = modKey(e.mod)
      if (!run.catalog.has(mk)) run.catalog.set(mk, { mod: e.mod, files: [], pictures: [] })
      run.catalog.get(mk).files.push({ fileId: e.file.id, name: e.file.name, version: e.file.version || '', sizeKB: e.file.sizeKB || 0, savedAs: it.savedAs, savedAt: Date.now(), part: run.zip ? run.zip.part : 0 })
      if (cfg.Catalog || libraryOn()) {
        modDetails(e.mod)
        modAbout(e.mod) // asked for now, so the pages don't wait for it at the end
      }
      if (libraryOn() && cfg.Pictures !== 'none' && !run.extras.has(mk)) run.extras.set(mk, savePictures(e.mod).catch(err => Log.warn('pictures failed', e.mod.name, err)))
    }
    async function savePictures(mod) {
      const { urls, total } = await pictureUrls(mod, await modDetails(mod))
      const rec = run.catalog.get(modKey(mod))
      rec.pictureCount = total
      const path = joinPath(modFolderPath(mod), PIC_DIR)
      const got = []
      const one = async i => {
        const base = String(i + 1).padStart(2, '0')
        if (run.mode === 'folder') {
          const dir = await picDir(mod)
          let have = ''
          for (const x of PIC_EXTS) if (!have && (await sizeInFolder(dir, base + x)) > 0) have = base + x
          if (!have) {
            const blob = await gmBlob(urls[i])
            if (!blob || !run.dir || run.fatal) return
            have = base + picExt(urls[i], blob)
            await writeBlob(dir, have, blob)
          }
          got[i] = { path: joinPath(path, have), part: 0 }
        } else {
          const blob = await gmBlob(urls[i])
          if (!blob || !run.zip) return
          const crc = await crcOfBlob(blob)
          if (!run.zip || run.fatal) return
          const name = joinPath(path, base + picExt(urls[i], blob))
          run.zip.add(name, blob, crc, null)
          got[i] = { path: name, part: run.zip.part }
        }
      }
      let next = 0
      const worker = async () => {
        while (next < urls.length && !run.fatal) await one(next++).catch(err => Log.warn('picture failed', err))
      }
      await Promise.all([worker(), worker(), worker()])
      rec.pictures.push(...got.filter(Boolean))
    }
    // waits for pictures and details still on their way (each has its own timeout)
    async function libraryReady() {
      await Promise.allSettled([...run.extras.values()])
      await Promise.allSettled(
        [...run.catalog.values()].map(async r => {
          await modDetails(r.mod)
          r.about = await modAbout(r.mod)
          if (cfg.ModInfo) r.fileDescs = ((await resolveModFiles(r.mod).catch(() => null)) || {}).descs || {}
        })
      )
    }
    // what a mod's own page shows on top of its catalog record (kept out of Mods.html, which stays small)
    function infoRecord(rec, r) {
      const descs = (r && r.fileDescs) || {}
      return { ...rec, about: (r && r.about && r.about.about) || '', files: (rec.files || []).map(f => ({ ...f, desc: descs[f.fileId] || '' })) }
    }
    // part: only what went into that zip part (0 = everything)
    function catalogRecord(mk, part) {
      const r = run.catalog.get(mk)
      const d = detailsDone.get(mk) || {}
      const strip = ({ part: _p, ...f }) => f
      return {
        key: mk,
        game: r.mod.gameDomain,
        modId: r.mod.modId,
        name: d.name || r.mod.name,
        url: r.mod.baseUrl,
        author: d.author || '',
        version: d.version || '',
        summary: d.summary || '',
        category: (r.about && r.about.category) || '',
        endorsements: (r.about && r.about.endorsements) || 0,
        downloads: (r.about && r.about.downloads) || 0,
        updatedAt: (r.about && r.about.updatedAt) || '',
        pictureCount: r.pictureCount || 0,
        text: r.about ? bbToText(r.about.about) : '',
        folder: libraryOn() ? modFolderPath(r.mod) : '',
        info: !!(cfg.ModInfo && libraryOn()),
        pictures: r.pictures.filter(p => !part || p.part === part).map(p => p.path),
        remotePicture: d.thumb || d.picture || '',
        requirements: d.requirements || [],
        files: r.files.filter(f => !part || f.part === part).map(strip),
        savedAt: Date.now()
      }
    }
    async function readCatalog(dir) {
      try {
        const text = await (await (await dir.getFileHandle(CATALOG_NAME)).getFile()).text()
        const m = text.match(CATALOG_RE)
        const d = m ? JSON.parse(m[1]) : null
        return d && Array.isArray(d.mods) ? d.mods.filter(x => x && x.key && Array.isArray(x.files)) : []
      } catch {
        return []
      }
    }
    // a mod saved again keeps its earlier files and picks up the new ones
    function mergeCatalog(prev, next) {
      const map = new Map(prev.map(m => [m.key, m]))
      for (const n of next) {
        const o = map.get(n.key)
        if (!o) {
          map.set(n.key, n)
          continue
        }
        const files = new Map((o.files || []).map(f => [String(f.savedAs).toLowerCase(), f]))
        for (const f of n.files) files.set(String(f.savedAs).toLowerCase(), f)
        const fresh = Object.fromEntries(Object.entries(n).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length)))
        map.set(n.key, { ...o, ...fresh, files: [...files.values()], pictures: n.pictures.length ? n.pictures : o.pictures || [] })
      }
      return [...map.values()]
    }
    // Folder mode, at the end of a run: info page per mod, then the catalog (merged with the one already there).
    async function finishLibrary() {
      if (run.mode !== 'folder' || !run.dir || !run.catalog.size) return
      await libraryReady()
      const current = [...run.catalog.keys()].map(mk => catalogRecord(mk, 0))
      const recs = mergeCatalog(await readCatalog(run.dir), current)
      const batch = current.filter(r=>r.game==='stardewvalley')
      if (batch.length) {
        try {
          // Read existing inert catalog, retaining only known data; current paths win.
          let previous=[]
          try {
            const data=JSON.parse(await (await (await run.dir.getFileHandle('cinderbox-batch.json')).getFile()).text())
            if(data.app==='Cinderbox Companion Batch' && data.v===1 && Array.isArray(data.mods))
              previous=data.mods.filter(r=>r.game==='stardewvalley' && Array.isArray(r.files))
          } catch {}
          const merged = new Map()
          for(const r of [...previous,...batch]){
            const key=String(r.modId)
            const old=merged.get(key)
            const files=new Map((old?.files||[]).map(f=>[f.savedAs,f]))
            for(const f of r.files)files.set(f.savedAs,f)
            merged.set(key,{...old,...r,files:[...files.values()]})
          }
          await writeBlob(run.dir,'cinderbox-batch.json',new Blob([cinderboxCatalog([...merged.values()])],{type:'application/json'}))
        } catch(e){ Log.warn('Cinderbox catalog save failed',e) }
      }
      if (cfg.ModInfo && libraryOn())
        for (const [mk, r] of run.catalog) {
          const rec = recs.find(x => x.key === mk)
          try {
            await writeBlob((await modDir(r.mod)).dir, INFO_NAME, new Blob([modInfoHtml(infoRecord(rec, r))], { type: 'text/html' }))
          } catch (e) {
            Log.warn('mod info page failed', e)
          }
        }
      if (cfg.Catalog) {
        try {
          await writeBlob(run.dir, CATALOG_NAME, new Blob([catalogHtml(recs)], { type: 'text/html' }))
          run.catalogSaved = true
        } catch (e) {
          Log.warn('catalog failed', e)
        }
      }
    }
    // Zip mode: each part gets the info pages and a catalog for the mods inside it.
    function cinderboxCatalog(records) {
      // Only stable metadata and local file paths. Do not export NXM links, keys, cookies or tokens.
      const mods = records.map(r => ({
        game:r.game, modId:String(r.modId), name:String(r.name||'').slice(0,200),
        author:String(r.author||'').slice(0,200), summary:String(r.summary||'').slice(0,1000),
        text:String(r.text||'').slice(0,4000), category:String(r.category||'').slice(0,100),
        pictures:(r.pictures||[]).slice(0,1),
        files:r.files.map(f=>({fileId:String(f.fileId),savedAs:String(f.savedAs),version:String(f.version||'').slice(0,80)}))
      })).filter(r=>r.files.length)
      return JSON.stringify({app:'Cinderbox Companion Batch',v:1,mods})
    }
    function zipExtras(items, part) {
      const mks = [...new Set(items.map(i => modKey(i.entry.mod)))].filter(mk => run.catalog.has(mk))
      const recs = mks.map(mk => catalogRecord(mk, part))
      const out = []
      const batch = recs.filter(r => r.game === 'stardewvalley')
      if (batch.length) out.push({ name: 'cinderbox-batch.json', bytes: cinderboxCatalog(batch) })
      if (cfg.ModInfo && libraryOn()) for (const r of recs) out.push({ name: `${r.folder}/${INFO_NAME}`, bytes: modInfoHtml(infoRecord(r, run.catalog.get(r.key))) })
      if (cfg.Catalog && recs.length) {
        out.push({ name: CATALOG_NAME, bytes: catalogHtml(recs) })
        run.catalogSaved = true
      }
      return out
    }

    /* Nexus mod descriptions are BBCode mixed with <br /> line breaks and the odd stray HTML tag. Everything is
     * escaped first; only the tags below turn back into HTML, and links and pictures must be http(s). */
    const BB_TAGS = 'b|i|u|s|strike|sup|sub|center|right|left|justify|indent|size|color|colour|font|highlight|background|glow|shadow|url|email|img|quote|spoiler|code|youtube|heading|h[1-3]|table|tr|td|th|list|ul|ol'
    const BB_BLOCK = '(?:<\\/?(?:ul|ol|li|div|blockquote|pre|details|summary|table|tr|td|th|h3|h4)\\b[^>]*>|<hr>)'
    function decodeEntities(s) {
      const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
      return s.replace(/&(#\d{1,7}|#x[\da-f]{1,6}|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
        if (e[0] !== '#') return named[e.toLowerCase()]
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
        return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
      })
    }
    function bbUrl(raw) {
      const u = String(raw || '')
        .trim()
        .replace(/^(&quot;|&#39;)|(&quot;|&#39;)$/g, '')
      if (/^www\.[^\s<>"'`]+$/i.test(u)) return 'https://' + u
      return /^https?:\/\/[^\s<>"'`]+$/i.test(u) ? u : ''
    }
    function bbToHtml(src) {
      let s = String(src || '')
        .replace(/\r/g, '')
        .replace(/\n?<br\s*\/?>/gi, '\n')
        .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '') // scripts and styles go whole
        .replace(/<\/?[a-z][^>]*>/gi, '') // other stray HTML tags go, their text stays
      s = esc(decodeEntities(s))
      // bare web addresses become links (not ones already inside a tag)
      s = s.replace(/(^|[\s(])(https?:\/\/[^\s<[\]]*[^\s<[\].,;:!?)])/gi, '$1[url]$2[/url]')
      const pair = (tag, fn) => {
        const re = new RegExp(`\\[(${tag})(?:[= ]([^\\]]*))?\\]([\\s\\S]*?)\\[\\/\\1\\]`, 'gi')
        for (let i = 0; i < 8; i++) {
          const n = s.replace(re, (m, t, a, b) => fn(b, a || '', t.toLowerCase()))
          if (n === s) break
          s = n
        }
      }
      pair('code', b => `<pre><code>${b.replace(/\[/g, '&#91;').replace(/^\n|\n$/g, '')}</code></pre>`)
      pair('img', b => {
        const u = bbUrl(b)
        return u ? `<img src="${u}" alt="" loading="lazy" decoding="async">` : ''
      })
      pair('youtube', b => {
        const id = (b.match(/(?:v=|youtu\.be\/|embed\/|^)\s*([\w-]{6,20})/) || [])[1]
        return id ? `<a class="yt" href="https://www.youtube.com/watch?v=${id}" target="_blank" rel="noopener nofollow"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="" loading="lazy"><span>Watch on YouTube</span></a>` : ''
      })
      pair('url', (b, a) => {
        const u = bbUrl(a || b.replace(/<[^>]*>/g, ''))
        return u ? `<a href="${u}" target="_blank" rel="noopener nofollow">${b}</a>` : b
      })
      pair('b|strong', b => `<strong>${b}</strong>`)
      pair('i|em', b => `<em>${b}</em>`)
      pair('u', b => `<u>${b}</u>`)
      pair('s|strike', b => `<s>${b}</s>`)
      pair('sup|sub', (b, a, t) => `<${t}>${b}</${t}>`)
      pair('center|right|left|justify|indent', (b, a, t) => `<div class="bb-${t}">${b}</div>`)
      pair('size', (b, a) => {
        const n = parseInt(a, 10) || 3
        const k = n <= 7 ? Math.max(1, n) : n >= 28 ? 7 : n >= 22 ? 6 : n >= 18 ? 5 : n >= 15 ? 4 : n >= 12 ? 3 : 2
        return `<span class="bb-size${k}">${b}</span>`
      })
      // authors' colours and fonts are left out: they are picked for Nexus's dark page and often unreadable here
      pair('color|colour|font|highlight|background|glow|shadow|email', b => b)
      pair('quote', (b, a) => `<blockquote>${a ? `<cite>${a.replace(/^(&quot;)|(&quot;)$/g, '')}</cite>` : ''}${b}</blockquote>`)
      pair('spoiler', (b, a) => `<details><summary>${a || 'Spoiler'}</summary><div>${b}</div></details>`)
      pair('heading|h1|h2', b => `<h3>${b}</h3>`)
      pair('h3', b => `<h4>${b}</h4>`)
      pair('table', b => `<div class="bb-table"><table>${b}</table></div>`)
      pair('tr|td|th', (b, a, t) => `<${t}>${b}</${t}>`)
      const stack = []
      s = s.replace(/\[(\/?)(list|ul|ol)(=[^\]]*)?\]/gi, (m, close, t, a) => {
        if (close) return stack.length ? `</${stack.pop()}>` : ''
        const tag = /^ol$/i.test(t) || (a && !/^=(disc|circle|square)$/i.test(a)) ? 'ol' : 'ul'
        stack.push(tag)
        return `<${tag}>`
      })
      s += stack.reverse().map(t => `</${t}>`).join('')
      s = s.replace(/\[\*\]/g, '<li>').replace(/\[\/\*\]/g, '</li>')
      s = s.replace(/\[(hr|line)\]/gi, '<hr>')
      // a known tag left without its partner is dropped; anything else in brackets stays as written
      s = s.replace(new RegExp(`\\[\\/?(?:${BB_TAGS})(?:[= ][^\\]]*)?\\]`, 'gi'), '')
      // line breaks; one is dropped on each side of a block, so lists and centred lines don't gain gaps
      s = s.replace(/\n/g, '<br>')
      s = s.replace(new RegExp(`<br>(${BB_BLOCK})`, 'g'), '$1').replace(new RegExp(`(${BB_BLOCK})<br>`, 'g'), '$1')
      return s.replace(/^(<br>)+|(<br>)+$/g, '')
    }
    // plain words of a description, for searching the catalog
    const bbToText = src =>
      decodeEntities(
        String(src || '')
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\[\/?[a-z*][^\]]{0,80}\]/gi, ' ')
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1500)
    // a file's description from the files tab, kept as BBCode so it goes through the same renderer
    function fileDescBb(el) {
      if (!el) return ''
      const walk = n =>
        [...n.childNodes]
          .map(c => {
            if (c.nodeType === 3) return c.nodeValue.replace(/\s+/g, ' ')
            if (c.nodeType !== 1) return ''
            const t = c.tagName
            if (t === 'BR') return '\n'
            if (t === 'A' && /^https?:\/\//i.test(c.getAttribute('href') || '')) return `[url=${c.getAttribute('href')}]${walk(c)}[/url]`
            if (t === 'SCRIPT' || t === 'STYLE') return ''
            return /^(P|DIV|LI|H\d)$/.test(t) ? `${walk(c)}\n` : walk(c)
          })
          .join('')
      return walk(el)
        .replace(/[ \t]*\n[ \t]*/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
        .slice(0, 3000)
    }

    const relHref = p =>
      String(p)
        .split('/')
        .map(encodeURIComponent)
        .join('/')
    const PAGE_CSS = `:root{color-scheme:light dark;--bg:#f6f6f4;--card:#fff;--text:#1d1d1f;--muted:#5d5d66;--line:#e3e3e0;--soft:#ededea;--accent:#b8651b;--accent-ink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--card:#1d1d21;--text:#ececef;--muted:#a2a2ab;--line:#2f2f35;--soft:#25252a;--accent:#e9a35a;--accent-ink:#1b1206}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent);text-underline-offset:2px}main,header,footer{max-width:1180px;margin:0 auto;padding:0 20px}
h1{font-size:30px;margin:0 0 6px;line-height:1.18;letter-spacing:-.01em;text-wrap:balance}h2{font-size:17px;margin:0 0 12px;line-height:1.3}
.muted{color:var(--muted)}p{text-wrap:pretty}[hidden]{display:none!important}
.btn{display:inline-flex;align-items:center;gap:8px;min-height:40px;padding:0 16px;border-radius:10px;background:var(--accent);color:var(--accent-ink);text-decoration:none;font-weight:600;transition:filter .15s}
.btn:hover{filter:brightness(1.08)}.btn:focus-visible,a:focus-visible,button:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (max-width:520px){main,header,footer{padding:0 14px}h1{font-size:25px}}`
    // runs inside each "Mod info.html": the picture viewer, and web pictures that can't load are hidden
    const INFO_JS = `(function () {
  var links = Array.prototype.slice.call(document.querySelectorAll('a[data-i]'))
  var srcs = []
  links.forEach(function (a) { srcs[+a.getAttribute('data-i')] = a.getAttribute('href') })
  var lb = document.getElementById('lb')
  if (lb && srcs.length) {
    var img = lb.querySelector('.lb-img'), count = lb.querySelector('.lb-count'), cur = 0, last = null, swiped = false, x0 = null
    if (srcs.length < 2) lb.classList.add('one')
    var show = function (i) {
      cur = (i + srcs.length) % srcs.length
      img.classList.remove('in')
      img.onload = function () { img.classList.add('in') }
      img.src = srcs[cur]
      count.textContent = (cur + 1) + ' of ' + srcs.length
      ;[cur + 1, cur - 1].forEach(function (j) { new Image().src = srcs[(j + srcs.length) % srcs.length] })
    }
    var open = function (i) { last = document.activeElement; lb.hidden = false; document.documentElement.classList.add('lb-on'); show(i); lb.querySelector('.lb-close').focus() }
    var close = function () { lb.hidden = true; document.documentElement.classList.remove('lb-on'); img.removeAttribute('src'); if (last) last.focus() }
    links.forEach(function (a) { a.addEventListener('click', function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; e.preventDefault(); open(+a.getAttribute('data-i')) }) })
    lb.querySelector('.lb-prev').addEventListener('click', function () { show(cur - 1) })
    lb.querySelector('.lb-next').addEventListener('click', function () { show(cur + 1) })
    lb.querySelector('.lb-close').addEventListener('click', close)
    lb.addEventListener('click', function (e) { if (swiped) { swiped = false; return } if (e.target === lb || e.target.classList.contains('lb-stage')) close() })
    lb.addEventListener('pointerdown', function (e) { x0 = e.clientX })
    lb.addEventListener('pointerup', function (e) { if (x0 == null) return; var d = e.clientX - x0; x0 = null; if (Math.abs(d) > 50 && srcs.length > 1) { swiped = true; show(cur + (d < 0 ? 1 : -1)) } })
    document.addEventListener('keydown', function (e) {
      if (lb.hidden) return
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight') show(cur + 1)
      else if (e.key === 'ArrowLeft') show(cur - 1)
      else if (e.key === 'Tab') { var f = Array.prototype.slice.call(lb.querySelectorAll('button')).filter(function (b) { return b.offsetParent }); var k = f.indexOf(document.activeElement); e.preventDefault(); f[(k + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus() }
    })
  }
  Array.prototype.forEach.call(document.querySelectorAll('.bb img'), function (im) {
    var gone = function () { (im.closest('.yt') || im).style.display = 'none' }
    if (im.complete && im.getAttribute('src') && !im.naturalWidth) gone()
    else im.addEventListener('error', gone)
  })
})()`
    const INFO_CSS = `
.top{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:24px 36px;align-items:center;padding-top:28px}.top.nopic{grid-template-columns:minmax(0,1fr)}
.hero{display:block;border-radius:16px;overflow:hidden;background:var(--soft);aspect-ratio:16/9}.hero img{display:block;width:100%;height:100%;object-fit:cover;transition:transform .3s ease}.hero:hover img{transform:scale(1.02)}
.meta{margin:0;color:var(--muted)}.meta span{white-space:nowrap}.stats{margin:2px 0 0;font-size:14px;color:var(--muted)}
.acts{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:16px 0 0}
.cols{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:28px 40px;align-items:start;padding-top:26px;padding-bottom:20px}
.cols>div>section+section{margin-top:34px}aside{display:flex;flex-direction:column;gap:16px}
.box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px 18px}
.box h2{font-size:15px;margin-bottom:8px}
.lead{font-size:17px;margin:0 0 26px;max-width:68ch}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.gal a{display:block;border-radius:10px;overflow:hidden;background:var(--soft);aspect-ratio:16/9}
.gal img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .25s ease}.gal a:hover img{transform:scale(1.04)}
.more{margin:10px 0 0;font-size:14px}
.bb{max-width:72ch;overflow-wrap:anywhere}.bb img{max-width:100%;height:auto;border-radius:8px;vertical-align:middle}
.bb ul,.bb ol{padding-left:22px;margin:6px 0}.bb li{margin:3px 0}.bb h3{font-size:19px;margin:18px 0 6px}.bb h4{font-size:16px;margin:14px 0 4px}
.bb-center{text-align:center}.bb-right{text-align:right}.bb-justify{text-align:justify}.bb-indent{padding-left:24px}
.bb-size1{font-size:.8em}.bb-size2{font-size:.9em}.bb-size4{font-size:1.15em}.bb-size5{font-size:1.35em;font-weight:650}.bb-size6{font-size:1.6em;font-weight:650}.bb-size7{font-size:1.9em;font-weight:700}
.bb blockquote{margin:10px 0;padding:8px 14px;border-left:3px solid var(--line);background:var(--soft);border-radius:0 8px 8px 0}.bb cite{display:block;font-style:normal;font-weight:600;font-size:13px;color:var(--muted)}
.bb pre{background:var(--soft);padding:10px 12px;border-radius:8px;overflow:auto;font-size:13px}
.bb details{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin:10px 0}.bb summary{cursor:pointer;font-weight:600}.bb details>div{margin-top:8px}
.bb hr{border:0;border-top:1px solid var(--line);margin:18px 0}.bb-table{overflow-x:auto}.bb table{border-collapse:collapse}.bb td,.bb th{border:1px solid var(--line);padding:4px 8px}
.yt{display:inline-flex;flex-direction:column;gap:6px;text-decoration:none;margin:8px 0;max-width:360px}.yt img{border-radius:10px;aspect-ratio:16/9;object-fit:cover;width:100%}
.files{list-style:none;margin:0;padding:0}.files li{padding:10px 0;border-top:1px solid var(--line)}.files li:first-child{border-top:0;padding-top:2px}
.files .fn{font-weight:600;overflow-wrap:anywhere}.files .fm{font-size:13px;color:var(--muted)}.files .fd{font-size:13.5px;margin-top:4px}
.needs{margin:0;padding-left:18px}.needs li{margin:4px 0}
footer{margin:28px auto 36px;font-size:13px}
.lb{position:fixed;inset:0;z-index:10;background:rgba(10,10,12,.92);display:grid;grid-template-rows:1fr auto}.lb-stage{display:grid;place-items:center;padding:16px 64px;min-height:0}
.lb-img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;opacity:0;transition:opacity .18s}.lb-img.in{opacity:1}
.lb-bar{display:flex;justify-content:center;align-items:center;gap:14px;padding:10px 16px 18px;color:#ddd;font-size:14px}
.lb button{font:inherit;color:#fff;background:rgba(255,255,255,.12);border:0;border-radius:999px;width:44px;height:44px;cursor:pointer;display:grid;place-items:center}
.lb button:hover{background:rgba(255,255,255,.22)}.lb svg{width:22px;height:22px}.lb.one .lb-prev,.lb.one .lb-next,.lb.one .lb-count{display:none}
.lb-close{position:absolute;top:14px;right:14px}html.lb-on{overflow:hidden}
@media (max-width:860px){.cols,.top{grid-template-columns:minmax(0,1fr)}.top{padding-top:16px}}
@media (max-width:520px){.hero{border-radius:12px}.gal{grid-template-columns:repeat(2,minmax(0,1fr))}.lb-stage{padding:12px}}
@media (prefers-reduced-motion:reduce){.lb-img,.gal img,.hero img{transition:none}.gal a:hover img,.hero:hover img{transform:none}}`
    const LB_ICON = {
      prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
      next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
      close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
    }
    // A page per mod: its pictures (with a viewer), the full description, the files saved and what it needs.
    function modInfoHtml(r) {
      const rel = p => (r.folder && String(p).startsWith(r.folder + '/') ? String(p).slice(r.folder.length + 1) : String(p))
      const nb = s => esc(s).replace(/ /g, '&nbsp;')
      const meta = [r.author ? `by ${esc(r.author)}` : '', r.version ? `version&nbsp;${esc(r.version)}` : '', r.category ? esc(r.category) : '', r.updatedAt ? `updated ${nb(fmtDate(Date.parse(r.updatedAt)))}` : ''].filter(Boolean)
      const stats = [r.endorsements ? `${fmtCount(r.endorsements)}&nbsp;endorsements` : '', r.downloads ? `${fmtCount(r.downloads)}&nbsp;downloads` : '', `${esc(r.game)} · mod&nbsp;${esc(r.modId)}`].filter(Boolean)
      const pics = r.pictures.map(rel)
      const files = (r.files || []).slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
      const nexus = webUrl(r.url)
      const about = r.about ? bbToHtml(r.about) : ''
      const morePics = r.pictureCount > pics.length && nexus ? `<p class="more"><a href="${esc(nexus)}?tab=images" target="_blank" rel="noopener">See all ${r.pictureCount} pictures on Nexus Mods</a></p>` : ''
      const fileItem = f => {
        const fm = [f.version ? `version&nbsp;${esc(f.version)}` : '', f.sizeKB ? nb(fmtSize(f.sizeKB)) : ''].filter(Boolean).join(' · ')
        return `<li><a class="fn" href="${esc(relHref(rel(f.savedAs)))}">${esc(rel(f.savedAs))}</a>${fm ? `<div class="fm">${fm}</div>` : ''}${f.desc ? `<div class="fd bb">${bbToHtml(f.desc)}</div>` : ''}</li>`
      }
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(r.name)}</title><style>${PAGE_CSS}${INFO_CSS}</style></head><body>
<header class="top${pics.length ? '' : ' nopic'}">${pics.length ? `<a class="hero" href="${esc(relHref(pics[0]))}" data-i="0" aria-label="Picture 1 of ${pics.length}"><img src="${esc(relHref(pics[0]))}" alt=""></a>` : ''}
<div class="head"><h1>${esc(r.name)}</h1>${meta.length ? `<p class="meta">${meta.map(m => `<span>${m}</span>`).join(' · ')}</p>` : ''}<p class="stats">${stats.join(' · ')}</p>
${nexus ? `<p class="acts"><a class="btn" href="${esc(nexus)}" target="_blank" rel="noopener">Open on Nexus Mods</a></p>` : ''}</div></header>
<main class="cols"><div>
${r.summary ? `<p class="lead">${esc(r.summary)}</p>` : ''}
${pics.length > 1 ? `<section><h2>Pictures</h2><div class="gal">${pics.map((p, i) => (i ? `<a href="${esc(relHref(p))}" data-i="${i}" aria-label="Picture ${i + 1} of ${pics.length}"><img src="${esc(relHref(p))}" alt="" loading="lazy"></a>` : '')).join('')}</div>${morePics}</section>` : morePics ? `<section>${morePics}</section>` : ''}
${about ? `<section><h2>About this mod</h2><div class="bb">${about}</div></section>` : ''}
</div><aside>
${files.length ? `<div class="box"><h2>${files.length === 1 ? 'File you saved' : `${files.length} files you saved`}</h2><ul class="files">${files.map(fileItem).join('')}</ul></div>` : ''}
${r.requirements.length ? `<div class="box"><h2>Needs</h2><ul class="needs">${r.requirements.map(q => `<li>${q.url ? `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.name)}</a>` : esc(q.name)}${q.external ? ' <span class="muted">· not on Nexus</span>' : ''}${q.notes ? ` <span class="muted">· ${esc(q.notes)}</span>` : ''}</li>`).join('')}</ul></div>` : ''}
</aside></main><footer class="muted">Saved with Nexus Batch Download on ${nb(fmtDate(Date.now()))}.</footer>
${pics.length ? `<div class="lb" id="lb" role="dialog" aria-modal="true" aria-label="Pictures" hidden><div class="lb-stage"><img class="lb-img" alt=""></div><div class="lb-bar"><button class="lb-prev" type="button" aria-label="Previous picture">${LB_ICON.prev}</button><span class="lb-count"></span><button class="lb-next" type="button" aria-label="Next picture">${LB_ICON.next}</button></div><button class="lb-close" type="button" aria-label="Close">${LB_ICON.close}</button></div>` : ''}
<script>${INFO_JS}</script></body></html>`
    }
    // A searchable page of every mod in the folder. Its data sits in the page as JSON, so the next
    // run can read it back and add to it.
    function catalogHtml(mods) {
      const data = JSON.stringify({ app: 'Nexus Batch Download', v: 1, updated: Date.now(), mods }).replace(/</g, '\\u003c')
      return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mods</title><style>${PAGE_CSS}
body>header{padding-top:30px}.pic img{transition:transform .25s ease}.pic:hover img{transform:scale(1.03)}@media (prefers-reduced-motion:reduce){.pic img{transition:none}.pic:hover img{transform:none}}
.tools{display:flex;gap:10px;flex-wrap:wrap;margin:18px 0 22px}input,select{font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:9px;height:40px;padding:0 12px}
input{flex:1;min-width:0}#list{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:16px;padding-bottom:40px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;min-width:0}
.pic{display:block;flex:none;aspect-ratio:16/9;overflow:hidden;background:var(--line)}.pic img{width:100%;height:100%;object-fit:cover;display:block}
.pic.none{display:grid;place-items:center;color:var(--muted)}.pic.none svg{width:36px;height:36px;opacity:.55}
.body{flex:1 1 auto;padding:14px 16px 16px;display:flex;flex-direction:column;gap:6px;min-width:0}.name{font-size:17px;font-weight:650;line-height:1.3;text-decoration:none;color:var(--text);overflow-wrap:anywhere}
.name:hover{color:var(--accent)}.meta{font-size:13px;color:var(--muted)}.sum{font-size:14px;margin:2px 0;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.files,.needs{font-size:13.5px;margin:4px 0 0;padding-left:18px}.files li,.needs li{margin:2px 0;overflow-wrap:anywhere}.label{font-size:13px;font-weight:600;margin-top:6px}
.links{display:flex;gap:14px;font-size:13.5px;margin-top:auto;padding-top:8px}#none{text-align:center;color:var(--muted);padding:40px 0}
@media (max-width:420px){#list{grid-template-columns:1fr}main,header{padding:0 14px}}</style></head><body>
<header><h1>Mods</h1><p class="muted" id="sum"></p><div class="tools"><input id="q" type="search" placeholder="Search by mod, author, file or description" aria-label="Search mods"><select id="sort" aria-label="Sort by"><option value="recent">Recently saved</option><option value="name">Name</option></select></div></header>
<main><div id="list"></div><p id="none" hidden>No mods match your search.</p></main>
<script type="application/json" id="nbd-catalog">${data}</script>
<script>${CATALOG_JS}</script></body></html>`
    }
    // runs inside Mods.html; no regular expressions, so nothing here needs escaping twice
    const CATALOG_JS = `(function () {
  var data = JSON.parse(document.getElementById('nbd-catalog').textContent)
  var mods = data.mods || []
  var list = document.getElementById('list'), q = document.getElementById('q'), sort = document.getElementById('sort'), none = document.getElementById('none')
  function href(p) { return String(p).split('/').map(encodeURIComponent).join('/') }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  function trim(s) { return s.slice(-2) === '.0' ? s.slice(0, -2) : s }
  function size(kb) { if (!kb) return ''; if (kb >= 1048576) return trim((kb / 1048576).toFixed(kb >= 10485760 ? 0 : 1)) + '\\u00a0GB'; if (kb >= 1024) return trim((kb / 1024).toFixed(kb >= 102400 ? 0 : 1)) + '\\u00a0MB'; return Math.max(1, Math.round(kb)) + '\\u00a0KB' }
  var files = 0; mods.forEach(function (m) { files += (m.files || []).length })
  document.getElementById('sum').textContent = mods.length + (mods.length === 1 ? ' mod' : ' mods') + ' \\u00b7 ' + files + (files === 1 ? ' file' : ' files') + ' \\u00b7 updated ' + new Date(data.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  // a quiet picture outline where a mod has no picture (or it went missing), so the cards line up
  var NO_PIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/></svg>'
  function noPic() { var d = el('div', 'pic none'); d.innerHTML = NO_PIC; return d }
  function card(m) {
    var c = el('article', 'card')
    var page = m.folder && m.info ? href(m.folder) + '/' + encodeURIComponent('Mod info.html') : ''
    function go(a) { if (page) a.href = page; else { a.href = m.url || '#'; a.target = '_blank'; a.rel = 'noopener' } }
    var pic = (m.pictures && m.pictures[0]) ? href(m.pictures[0]) : (m.remotePicture || '')
    if (pic) { var a = el('a', 'pic'); go(a); a.tabIndex = -1; var img = el('img'); img.src = pic; img.alt = ''; img.loading = 'lazy'; img.onerror = function () { a.replaceWith(noPic()) }; a.appendChild(img); c.appendChild(a) }
    else c.appendChild(noPic())
    var b = el('div', 'body'); c.appendChild(b)
    var n = el('a', 'name', m.name); go(n); b.appendChild(n)
    b.appendChild(el('div', 'meta', [m.author ? 'by ' + m.author : '', m.version ? 'version\\u00a0' + m.version : '', m.category || m.game].filter(Boolean).join(' \\u00b7 ')))
    if (m.summary) b.appendChild(el('p', 'sum', m.summary))
    if ((m.files || []).length) {
      b.appendChild(el('div', 'label', m.files.length === 1 ? 'File' : 'Files'))
      var ul = el('ul', 'files'); m.files.forEach(function (f) { var li = el('li'); var a = el('a', '', String(f.savedAs).split('/').pop()); a.href = href(f.savedAs); li.appendChild(a); var x = [f.version ? 'version\\u00a0' + f.version : '', size(f.sizeKB)].filter(Boolean).join(' \\u00b7 '); if (x) li.appendChild(el('span', 'meta', ' \\u00b7 ' + x)); ul.appendChild(li) }); b.appendChild(ul)
    }
    if ((m.requirements || []).length) {
      b.appendChild(el('div', 'label', 'Needs'))
      var nl = el('ul', 'needs'); m.requirements.forEach(function (r) { var li = el('li'); if (r.url) { var a = el('a', '', r.name); a.href = r.url; a.target = '_blank'; a.rel = 'noopener'; li.appendChild(a) } else li.appendChild(document.createTextNode(r.name)); if (r.external) li.appendChild(el('span', 'meta', ' \\u00b7 not on Nexus')); nl.appendChild(li) }); b.appendChild(nl)
    }
    var links = el('div', 'links')
    if (m.folder) { var f = el('a', '', 'Open folder'); f.href = href(m.folder) + '/'; links.appendChild(f) }
    if (m.url) { var nx = el('a', '', 'Nexus page'); nx.href = m.url; nx.target = '_blank'; nx.rel = 'noopener'; links.appendChild(nx) }
    if (links.children.length) b.appendChild(links)
    c.dataset.text = [m.name, m.author, m.summary, m.category, m.text].concat((m.files || []).map(function (f) { return f.savedAs })).join(' ').toLowerCase()
    return c
  }
  function render() {
    var s = mods.slice()
    if (sort.value === 'name') s.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)) })
    else s.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0) })
    list.textContent = ''
    s.forEach(function (m) { list.appendChild(card(m)) })
    filter()
  }
  function filter() {
    var t = q.value.trim().toLowerCase(), shown = 0
    Array.prototype.forEach.call(list.children, function (c) { var on = !t || c.dataset.text.indexOf(t) >= 0; c.hidden = !on; if (on) shown++ })
    none.hidden = shown > 0 || !mods.length
  }
  q.addEventListener('input', filter); sort.addEventListener('change', render)
  render()
})()`

    /* =====================================================================
     * Download runner: the download list is the queue
     * ===================================================================== */
    const run = {
      id: 0,
      active: false,
      starting: false,
      paused: false,
      cancel: false,
      all: false,
      items: [],
      index: new Map(), // fileKey -> latest run item
      ok: 0, // files handled (saved, or handed to the browser)
      saved: 0, // files written to the folder or zip
      existed: 0, // folder mode: files that were already there, so nothing was written
      viaBrowser: 0, // folder/zip mode files that fell back to a normal browser download
      fail: 0,
      note: '',
      blocked: false,
      current: '',
      finishedAt: 0,
      mode: 'browser',
      dir: null,
      dirName: '',
      zip: null,
      zipLimit: 0,
      zipNames: [],
      fatal: '',
      reserved: new Set(),
      subdirs: new Map(), // folder path -> Promise<directory handle>
      multiGame: false,
      catalog: new Map(), // modKey -> what this run saved for that mod
      extras: new Map(), // modKey -> pictures being saved
      catalogSaved: false,
      transfers: new Map() // fileKey -> {it, ac}
    }
    const DONE_ST = new Set(['started', 'saved', 'failed', 'skipped'])
    function runDone() {
      let n = 0
      for (const i of run.items) if (DONE_ST.has(i.status)) n++
      return n
    }
    const runStatusOf = key => run.index.get(key) || null
    function addRunItems(entries) {
      for (const e of entries) {
        const it = { key: fileKey(e.mod, e.file.id), entry: e, status: 'queued', error: '', note: '', savedAs: '', loaded: 0, total: 0, lastAt: 0, busy: false }
        run.items.push(it)
        run.index.set(it.key, it)
      }
    }
    // overall progress, counting partly downloaded files
    function runProgress() {
      const total = run.items.length
      if (!total) return 0
      let p = runDone()
      for (const t of run.transfers.values()) if (t.it.total) p += Math.min(1, t.it.loaded / t.it.total)
      return Math.min(1, p / total)
    }
    function transferSummary() {
      const list = [...run.transfers.values()].map(t => t.it)
      if (!list.length) return ''
      if (list.length === 1) {
        const it = list[0]
        const pct = it.total ? ` · ${Math.floor((Math.min(it.loaded, it.total) / it.total) * 100)}%` : it.loaded ? ` · ${fmtBytes(it.loaded)}` : ''
        return `${it.entry.file.name}${pct}`
      }
      let l = 0
      let t = 0
      for (const it of list) {
        l += it.loaded
        t += it.total || 0
      }
      return `${list.length} files downloading · ${fmtBytes(l)}${t ? ' of ' + fmtBytes(t) : ''}`
    }
    let progressAt = 0
    function tickProgress() {
      const now = Date.now()
      if (now - progressAt < 400) return
      progressAt = now
      emit('progress')
    }

    /* Only one tab should work through the list at a time. The running tab keeps a timestamp fresh in
       storage; other tabs show "Downloading in another tab" and ask before starting a second run. */
    const TAB_ID = Math.random().toString(36).slice(2)
    const LOCK_STALE_MS = 90000
    const otherTabRunning = () => {
      const l = store.get(KEYS.lock, null)
      return !!(l && l.id !== TAB_ID && Date.now() - l.ts < LOCK_STALE_MS)
    }
    const touchLock = () => store.set(KEYS.lock, { id: TAB_ID, ts: Date.now() })
    function releaseLock() {
      const l = store.get(KEYS.lock, null)
      if (l && l.id === TAB_ID) store.set(KEYS.lock, null)
    }
    async function lockHeartbeat(runId) {
      while (run.active && run.id === runId) {
        touchLock()
        await sleep(5000)
      }
    }
    // restarts transfers that stop receiving data (dropped connections can hang forever otherwise)
    async function stallWatch(runId) {
      while (run.active && run.id === runId) {
        await sleep(5000)
        const limit = Math.max(STALL_MS, cfg.RequestTimeout * 2)
        const now = Date.now()
        for (const t of run.transfers.values()) if (t.ac && !t.ac.signal.aborted && !t.it.busy && now - t.it.lastAt > limit) t.ac.abort('stalled')
      }
    }

    function zipBaseName(entries) {
      const c = entries[0] && entries[0].file.fromCollection
      const label = c && entries.every(e => e.file.fromCollection === c) ? c : 'Nexus mods'
      const d = new Date()
      const p = n => String(n).padStart(2, '0')
      return safeName(`${label} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())}`)
    }
    function onZipSaved(items, name) {
      run.zipNames.push(name)
      for (const it of items) {
        recordHistory(it.key)
        if (cfg.RemoveAfterDownload) removeFromBucket(it.key)
      }
      emit('run')
    }

    let cinderboxBatchActive = false
    const cinderboxEntries = () => [...bucket.values()].map(e => ({ mod: { ...e.mod }, file: { ...e.file }, gameId: e.gameId }))
    const canStartCinderbox = () => !run.active && !run.starting && !cinderboxBatchActive && !otherTabRunning()
    async function startCinderboxBatch(entries, slots, progress) {
      if (!canStartCinderbox()) throw new Error('A Cinderbox run is already active')
      cinderboxBatchActive = true
      touchLock()
      const heartbeat = setInterval(() => {
        if (otherTabRunning()) CINDERBOX_USF.stop()
        else touchLock()
      }, 5000)
      try {
        return await CINDERBOX_USF.startDownloads(entries, entry => {
          if (otherTabRunning()) { CINDERBOX_USF.stop(); return {error:'stopped'} }
          return resolveDownloadUrl(entry, { nxm: true })
        }, slots, progress)
      } finally { clearInterval(heartbeat); releaseLock(); cinderboxBatchActive = false; emit('run') }
    }
    function openCinderbox() {
      const p = openPanel({kind:'cinderbox', title:'Cinderbox', variant:'dialog'})
      CINDERBOX_PANEL.mount(p, {entries:cinderboxEntries,canStart:canStartCinderbox,start:startCinderboxBatch,exportZip:()=>{
        const keys=[...bucket.entries()].filter(([,e])=>e.mod.gameDomain==='stardewvalley').map(([k])=>k)
        closePanel()
        return startRun(keys,{mode:'zip'})
      },close:()=>closePanel()})
    }
    async function startRun(keys, opts = {}) {
      if (cinderboxBatchActive) return toast('Stop Cinderbox link requests before starting another download run.')
      if (run.active || run.starting) return toast(run.starting ? 'Choose a folder first.' : 'Downloads are already running.', { type: 'warn' })
      const entries = (keys || [...bucket.keys()]).map(k => bucket.get(k)).filter(Boolean)
      if (!entries.length) return toast('Your download list is empty.', { type: 'warn' })
      if (!opts.force && otherTabRunning()) {
        return toast('Downloads are already running in another Nexus tab. Starting here too would download the same files twice.', {
          type: 'warn',
          timeout: 10000,
          actions: [{ label: 'Start here anyway', fn: () => startRun(keys, { ...opts, force: true }) }]
        })
      }
      let mode = opts.mode || cfg.SaveMode
      if (mode === 'folder' && !FOLDER_OK) mode = ''
      if (!mode) return openSaveChoice(keys, opts)

      // the folder prompt needs the click that got us here, so nothing slow may run before it
      let dir = null
      if (mode === 'folder') {
        run.starting = true
        try {
          dir = await getFolder({ pick: !!opts.repick })
        } finally {
          run.starting = false
        }
        if (!dir) {
          return toast('No folder was chosen, so nothing was downloaded.', {
            type: 'warn',
            timeout: 12000,
            actions: [
              { label: 'Choose a folder', fn: () => startRun(keys, { ...opts, force: true, repick: true }) },
              { label: 'Use browser downloads', fn: () => startRun(keys, { ...opts, force: true, mode: 'browser' }) }
            ]
          })
        }
        if (run.active) return
      }

      const zipLimit = cfg.ZipPartMB * 1048576
      // a "this mod needs…" notice is about the list before downloading; once it's going, it's old news
      if (toastHost) toastHost.querySelectorAll('[data-group="req"]').forEach(t => t.remove())
      Object.assign(run, {
        id: run.id + 1,
        all: !keys, // "Download all" also picks up files added while it runs
        active: true,
        paused: false,
        cancel: false,
        blocked: false,
        ok: 0,
        saved: 0,
        existed: 0,
        viaBrowser: 0,
        fail: 0,
        note: '',
        current: '',
        finishedAt: 0,
        fatal: '',
        mode,
        dir,
        dirName: dir ? dir.name : '',
        zip: null,
        zipLimit,
        zipNames: [],
        items: [],
        index: new Map(),
        reserved: new Set(),
        subdirs: new Map(),
        multiGame: new Set(entries.map(e => e.mod.gameDomain)).size > 1,
        catalog: new Map(),
        extras: new Map(),
        catalogSaved: false
      })
      run.transfers.clear()
      addRunItems(entries)
      if (mode === 'zip') {
        const totalKB = entries.reduce((t, e) => t + (e.file.sizeKB || 0), 0)
        run.zip = createZipWriter({ baseName: zipBaseName(entries), limit: zipLimit, numbered: totalKB * 1024 > zipLimit, save: saveBlob, onSaved: onZipSaved, beforeFlush: zipExtras })
      } else if (mode === 'browser' && !ui.multiHintShown) {
        ui.multiHintShown = true
        saveUi()
        toast('If your browser asks whether this site may download multiple files, choose Allow.', { timeout: 12000 })
      } else if (mode === 'nxm' && !ui.nxmHintShown) {
        ui.nxmHintShown = true
        saveUi()
        toast('Your browser will ask whether Nexus may open your mod manager. Tick “Always allow” so it doesn’t ask for every file.', { timeout: 15000 })
      }
      emit('run')
      lockHeartbeat(run.id)
      if (mode === 'folder' || mode === 'zip') stallWatch(run.id)
      try {
        await processRun()
      } catch (e) {
        Log.error('run crashed', e)
        toast('Downloading stopped unexpectedly. See the browser console for details.', { type: 'error' })
      } finally {
        const cancelled = run.cancel && !run.fatal
        Object.assign(run, { active: false, paused: false, blocked: false, note: '', current: '', finishedAt: Date.now(), dir: null, zip: null })
        releaseLock()
        emit('run')
        setTimeout(() => emit('run'), 61000) // let the "N files saved" bar status expire
        const actions = []
        if (run.fatal === 'folder-lost') actions.push({ label: 'Choose a folder', fn: () => startRun(undefined, { force: true, repick: true }) })
        if (run.fail && run.fatal !== 'folder-lost') actions.push({ label: 'Retry failed', fn: retryFailed })
        if (!document.querySelector('.nbd-panel[aria-label="Download list"]')) actions.push({ label: 'View list', fn: () => openList() })
        // green only when files really went through; a stop is neutral; problems stay until dismissed
        const type = run.fatal ? 'error' : run.fail ? 'warn' : cancelled || !run.ok ? 'info' : 'ok'
        toast(runSummary(cancelled), { type, timeout: type === 'error' || type === 'warn' ? 0 : 8000, actions, group: 'run' })
      }
    }

    function runSummary(cancelled) {
      if (run.fatal) return `${humanError(run.fatal)}${run.ok ? ` ${plural(run.ok, 'file')} finished before that.` : ''}`
      if (!run.ok && !run.fail) return cancelled ? 'Stopped before any file finished. Your list is unchanged.' : 'Nothing was downloaded.'
      const parts = []
      if (run.mode === 'browser') parts.push(`${plural(run.ok, 'download')} started`)
      else if (run.mode === 'nxm') parts.push(`sent ${plural(run.ok, 'file')} to your mod manager`)
      else {
        if (run.saved) {
          if (run.mode === 'folder') parts.push(`saved ${plural(run.saved, 'file')} to “${run.dirName}”`)
          else parts.push(run.zipNames.length === 1 ? `saved ${plural(run.saved, 'file')} as “${run.zipNames[0]}”` : `saved ${plural(run.saved, 'file')} in ${run.zipNames.length} zip files`)
        }
        if (run.existed) parts.push(!run.saved && !run.viaBrowser && !run.fail ? (run.existed === 1 ? `the file was already in “${run.dirName}”` : `all ${plural(run.existed, 'file')} were already in “${run.dirName}”`) : `${run.existed} ${run.existed === 1 ? 'was' : 'were'} already there`)
        if (run.viaBrowser) parts.push(`${plural(run.viaBrowser, 'file')} went through your browser’s downloads`)
      }
      if (run.fail) parts.push(`${plural(run.fail, 'file')} failed`)
      const text = parts.join(', ')
      return `${cancelled ? 'Stopped. ' : ''}${text[0].toUpperCase()}${text.slice(1)}.`
    }

    async function settleTransfers() {
      while (run.transfers.size) await sleep(200)
    }

    async function processRun() {
      const items = run.items
      let i = 0
      for (;;) {
        await processItems(items, i)
        i = items.length
        await settleTransfers()
        if (run.cancel || !run.all) break
        const extra = [...bucket.values()].filter(e => !run.index.has(fileKey(e.mod, e.file.id)))
        if (!extra.length) break
        await pausableSleep(cfg.PerFileDelay)
        if (run.cancel) break
        addRunItems(extra)
        emit('run')
      }
      await settleTransfers()
      if (run.catalog.size && (run.extras.size || cfg.Catalog || cfg.ModInfo)) {
        run.note = run.extras.size ? 'Saving pictures and mod info…' : 'Saving mod info…'
        emit('run')
      }
      if (run.mode === 'folder' && !run.fatal) await finishLibrary().catch(e => Log.warn('library failed', e))
      if (run.zip) {
        await libraryReady().catch(() => {})
        try {
          run.zip.flush()
        } catch (e) {
          Log.error('saving the zip failed', e)
          if (!run.fatal) run.fatal = 'memory'
        }
      }
      for (const it of items) if (it.status === 'queued' || it.status === 'resolving' || it.status === 'downloading') it.status = 'cancelled'
    }

    // waits until the next file may start: not paused, and (folder/zip) a download slot is free
    async function readyForNext() {
      const max = clamp(cfg.Parallel, 1, 4)
      for (;;) {
        if (run.cancel) return false
        if (!run.paused && (run.mode === 'browser' || run.transfers.size < max)) return true
        await sleep(200)
      }
    }

    async function processItems(items, start) {
      for (let i = start; i < items.length; i++) {
        if (!(await readyForNext())) break
        const it = items[i]
        if (!bucket.has(it.key)) {
          it.status = 'skipped'
          it.error = 'Removed from the list'
          emit('run')
          continue
        }
        it.status = 'resolving'
        run.current = it.entry.file.name
        emit('run')

        let res = { url: null, error: '' }
        for (let attempt = 0; attempt <= cfg.Retries && !run.cancel; attempt++) {
          if (attempt && !(await waitWhilePaused())) break // pausing during a retry wait holds the retry too
          res = await resolveDownloadUrl(it.entry, { nxm: run.mode === 'nxm' })
          if (res.url || res.error === 'cloudflare-challenge' || res.error === 'no-nxm') break
          if (attempt < cfg.Retries) {
            const wait = res.error === 'rate-limited' ? 30000 : 3000 * (attempt + 1)
            run.note = res.error === 'rate-limited' ? `Nexus asked us to slow down, waiting ${wait / 1000}s…` : `Couldn’t get the link, retrying in ${wait / 1000}s…`
            const note = run.note
            emit('run')
            await pausableSleep(wait)
            if (run.note === note) run.note = ''
          }
        }

        if (!res.url && run.cancel) {
          it.status = 'queued'
          break
        }
        if (res.url) {
          if (run.mode === 'nxm') sendToManager(it, res.url)
          else if (run.mode !== 'browser' && isFileUrl(res.url)) startTransfer(it, res.url)
          else handOff(it, res.url, run.mode !== 'browser')
        } else if (res.error === 'cloudflare-challenge') {
          // Every following request would fail the same way: pause and retry this file on resume.
          it.status = 'queued'
          run.paused = true
          run.blocked = true
          run.note = 'Nexus wants a security check'
          emit('run')
          toast('Nexus is showing a security check. Open Nexus in a new tab, complete the check, then press Resume.', {
            type: 'warn',
            timeout: 0,
            actions: [
              { label: 'Open Nexus', fn: () => window.open(ORIGIN, '_blank'), keep: true },
              { label: 'Resume', fn: resumeRun }
            ]
          })
          i--
          continue
        } else {
          it.status = 'failed'
          it.error = humanError(res.error)
          run.fail++
        }
        emit('run')
        if (i < items.length - 1 && !run.cancel) await pausableSleep(cfg.PerFileDelay)
      }
    }

    // Mod manager mode: the nxm:// link opens Vortex or Mod Organizer 2, which downloads the file itself.
    // Opening it isn't leaving the page, so the "downloads are running" warning is held back for a moment.
    let quietLeaveUntil = 0
    function openExternal(url) {
      quietLeaveUntil = Date.now() + 1500
      location.assign(url)
    }
    function sendToManager(it, url) {
      openExternal(url)
      it.status = 'started'
      it.error = ''
      it.note = 'Sent to your mod manager'
      run.ok++
      recordHistory(it.key)
      if (cfg.RemoveAfterDownload) removeFromBucket(it.key)
    }

    // a normal browser download (browser mode, or a fallback in folder/zip mode)
    function handOff(it, url, fallback) {
      triggerBrowserDownload(url)
      it.status = 'started'
      it.error = ''
      it.note = fallback ? 'Sent to your browser’s downloads' : ''
      run.ok++
      if (fallback) run.viaBrowser++
      recordHistory(it.key)
      if (cfg.RemoveAfterDownload) removeFromBucket(it.key)
    }

    function finishSaved(it, r) {
      if (r.blob) {
        try {
          run.zip.add(r.name, r.blob, r.crc, it)
        } catch (e) {
          Log.error('adding to the zip failed', e)
          return fatal(it, 'memory')
        }
      }
      Object.assign(it, { status: 'saved', savedAs: r.name, error: '', note: r.existed ? 'Already in the folder' : '', loaded: it.total || it.loaded })
      run.ok++
      if (r.existed) run.existed++
      else run.saved++
      try {
        recordCatalog(it)
      } catch (e) {
        Log.warn('catalog record failed', e)
      }
      if (!r.blob) {
        // zip entries are recorded when their zip is saved
        recordHistory(it.key)
        if (cfg.RemoveAfterDownload) removeFromBucket(it.key)
      }
    }

    function fatal(it, err) {
      it.status = 'failed'
      it.error = humanError(err)
      run.fail++
      if (!run.fatal) {
        run.fatal = err
        stopRun()
      }
    }

    // Runs one file’s download in the background (several can run at once), retrying with a fresh link
    // when it fails, and falling back to a normal browser download as the last resort.
    function startTransfer(it, firstUrl) {
      const t = { it, ac: null }
      run.transfers.set(it.key, t)
      Object.assign(it, { status: 'downloading', error: '', note: '', loaded: 0, total: (it.entry.file.sizeKB || 0) * 1024, lastAt: Date.now(), busy: false })
      emit('run')
      ;(async () => {
        let url = firstUrl
        try {
          for (let attempt = 0; ; attempt++) {
            t.ac = new AbortController()
            it.loaded = 0
            it.lastAt = Date.now()
            let r
            try {
              r = await transferOnce(it, url, t.ac.signal)
            } catch (e) {
              r = { error: classify(e, t.ac.signal) }
            }
            if (r.ok) return finishSaved(it, r)
            const err = r.error
            if (run.cancel || err === 'cancelled') {
              it.status = 'cancelled'
              return
            }
            if (FATAL.has(err)) return fatal(it, err)
            if (err === 'too-big' || err === 'blocked-name') return handOff(it, url, true)
            if (err === 'not-a-file' || attempt >= cfg.Retries) {
              const nr = await resolveDownloadUrl(it.entry)
              if (run.cancel) {
                it.status = 'cancelled'
                return
              }
              if (nr.url) return handOff(it, nr.url, true)
              it.status = 'failed'
              it.error = humanError(err)
              run.fail++
              return
            }
            const note = `“${it.entry.file.name}” didn’t finish, trying again…`
            run.note = note
            emit('run')
            await pausableSleep(3000 * (attempt + 1))
            if (run.note === note) run.note = '' // keep "Stopping…" or another file’s note
            if (run.cancel) {
              it.status = 'cancelled'
              return
            }
            const nr = await resolveDownloadUrl(it.entry)
            if (nr.url) url = nr.url
          }
        } catch (e) {
          Log.error('transfer crashed', e)
          it.status = 'failed'
          it.error = humanError('network')
          run.fail++
        } finally {
          it.busy = false
          run.transfers.delete(it.key)
          emit('run')
        }
      })()
    }

    async function waitWhilePaused() {
      while (run.paused && !run.cancel) await sleep(250)
      return !run.cancel
    }
    async function pausableSleep(ms) {
      const end = Date.now() + ms
      while (Date.now() < end && !run.cancel) await sleep(Math.min(250, end - Date.now()))
    }
    function pauseRun() {
      if (!run.active) return
      run.paused = true
      emit('run')
    }
    function resumeRun() {
      if (!run.active) return
      run.paused = false
      run.blocked = false
      run.note = ''
      emit('run')
    }
    function stopRun() {
      if (!run.active) return
      run.cancel = true
      run.paused = false
      run.note = 'Stopping…'
      for (const t of run.transfers.values()) if (t.ac) t.ac.abort('cancel')
      emit('run')
    }
    function retryFailed() {
      const keys = run.items.filter(i => i.status === 'failed' && bucket.has(i.key)).map(i => i.key)
      if (!keys.length) return toast('Nothing to retry: the failed files are no longer in your list.', { type: 'warn' })
      startRun(keys)
    }
    function clearRunHistory() {
      if (run.active) return
      run.items = []
      run.index = new Map()
      run.ok = run.fail = run.saved = run.existed = run.viaBrowser = 0
      run.fatal = ''
      run.finishedAt = 0
      emit('run')
    }

    /* =====================================================================
     * Quick add: ticking a mod adds its default files straight to the list
     * ===================================================================== */
    const pending = new Map() // modKey -> {mod}
    const skipAuto = new Set() // mods that added nothing automatically this session (excluded from "Add all on this page")
    // settings that change what ticking adds make earlier "nothing to add" results stale
    function resetAutoState() {
      skipAuto.clear()
      emit('pending')
    }
    const addJobs = []
    let addWorkers = 0
    let addProblems = []

    function quickAdd(mods) {
      let n = 0
      for (const m of mods) {
        if (!m) continue
        const mk = modKey(m)
        if (pending.has(mk) || bucketCountForMod(mk)) continue
        pending.set(mk, { mod: pickMod(m) })
        addJobs.push(mk)
        n++
      }
      if (n) {
        emit('pending')
        pumpAdds()
      }
      return n
    }
    function cancelPending(mk) {
      if (!pending.delete(mk)) return false
      emit('pending')
      return true
    }
    function pumpAdds() {
      const max = clamp(cfg.FetchConcurrency, 1, 4)
      while (addWorkers < max && addJobs.length) {
        addWorkers++
        addWorker().finally(() => {
          addWorkers--
          if (!addJobs.length && !addWorkers) {
            reportAddProblems()
            reportRequirements()
          } else pumpAdds()
        })
      }
    }
    async function addWorker() {
      while (addJobs.length) {
        const mk = addJobs.shift()
        const job = pending.get(mk)
        if (!job) continue
        const cached = fileCache.has(mk)
        let r
        try {
          r = await resolveModFiles(job.mod)
        } catch (e) {
          Log.error('resolve failed', job.mod, e)
          r = { error: 'exception', categories: [] }
        }
        if (pending.get(mk) !== job) continue // unticked while loading
        if (r.error) addProblems.push({ mod: job.mod, reason: r.error })
        else {
          const files = defaultFilesFor(job.mod, r.categories)
          if (files.length) {
            putEntries(files.map(f => makeEntry(job.mod, r.gameId, f)))
            noteRequirements(job.mod, files)
          } else {
            skipAuto.add(mk)
            addProblems.push({ mod: job.mod, reason: defaultFilesFor(job.mod, r.categories, { ignoreHistory: true }).length ? 'downloaded' : 'nodefault' })
          }
        }
        pending.delete(mk)
        emit('pending')
        if (!cached && addJobs.length) await sleep(cfg.FetchDelay)
      }
    }
    const ADD_REASON = {
      downloaded: name => `You’ve already downloaded the main files of “${name}”, so nothing new was added.`,
      nodefault: name => (cfg.MainPreselect === 'none' ? `Choose which files you want from “${name}”.` : `“${name}” has no main files to add automatically.`),
      cloudflare: name => `Nexus showed a security check while loading “${name}”. Complete it in a new tab, then try again.`,
      nofiles: name => `Couldn’t see any files for “${name}”. Are you logged in? Adult mods also need adult content enabled in your Nexus settings.`,
      network: name => `Couldn’t reach Nexus to load “${name}”.`,
      exception: name => `Something went wrong loading “${name}”.`
    }
    function reportAddProblems() {
      const probs = addProblems
      addProblems = []
      if (!probs.length) return
      if (probs.length === 1) {
        const { mod, reason } = probs[0]
        const retryable = ['cloudflare', 'network', 'exception', 'nofiles'].includes(reason)
        toast((ADD_REASON[reason] || ADD_REASON.exception)(mod.name), {
          type: reason === 'downloaded' || reason === 'nodefault' ? 'info' : 'warn',
          timeout: 9000,
          actions: [retryable ? { label: 'Try again', fn: () => quickAdd([mod]) } : { label: 'Choose files', fn: () => openPicker([mod]) }]
        })
        return
      }
      const mods = probs.map(p => p.mod)
      toast(`${plural(mods.length, 'mod')} didn’t add any files automatically (already downloaded, no main file, or couldn’t load).`, {
        type: 'warn',
        timeout: 12000,
        actions: [{ label: 'Choose files', fn: () => openPicker(mods) }]
      })
    }

    /* ---------- requirements: what the files you added need ---------- */
    let reqChecks = [] // {mod, files} added since the last report
    function noteRequirements(mod, files) {
      if (!cfg.CheckRequirements) return
      const withDeps = (files || []).filter(f => f && f.deps && f.deps.length)
      if (withDeps.length) reqChecks.push({ mod: pickMod(mod), files: withDeps })
    }
    // Another mod counts once any of its files is in the list or was downloaded before (you likely have
    // the one you need). Within the same mod only the exact file counts.
    function depSatisfied(alt, requiringMk) {
      const k = fileKey(alt.mod, alt.file.id)
      if (bucket.has(k) || dlHistory.has(k)) return true
      const mk = modKey(alt.mod)
      if (mk === requiringMk) return false
      return bucketCountForMod(mk) > 0 || pending.has(mk) || historyMods.has(mk)
    }
    // groups of alternatives still missing, merged across the mods that need them
    function missingRequirements(checks) {
      const groups = new Map()
      for (const { mod, files } of checks) {
        const mk = modKey(mod)
        for (const f of files) {
          if (!bucket.has(fileKey(mod, f.id))) continue // removed again meanwhile
          for (const alts of f.deps) {
            if (alts.some(a => depSatisfied(a, mk))) continue
            const id = alts
              .map(a => fileKey(a.mod, a.file.id))
              .sort()
              .join(',')
            if (!groups.has(id)) groups.set(id, { alts, by: new Set() })
            groups.get(id).by.add(mod.name)
          }
        }
      }
      return [...groups.values()]
    }
    const reqLabel = a => (a.file.name && norm(a.file.name).toLowerCase() !== norm(a.mod.name).toLowerCase() ? `${a.mod.name} (${a.file.name})` : a.mod.name)
    function reportRequirements() {
      const checks = reqChecks
      reqChecks = []
      if (!checks.length) return
      const need = missingRequirements(checks)
      if (!need.length) return
      const by = [...new Set(need.flatMap(g => [...g.by]))]
      const mods = new Map()
      for (const g of need) for (const a of g.alts) mods.set(modKey(a.mod), a.mod)
      const who = by.length === 1 ? `“${by[0]}”` : `${plural(by.length, 'mod')} you added`
      const verb = by.length === 1 ? 'needs' : 'need'
      const review = { label: 'Review', fn: () => reviewRequirements(need, checks) }
      if (need.length === 1 && need[0].alts.length === 1) {
        const a = need[0].alts[0]
        return toast(`${who} ${verb} ${reqLabel(a)}, which isn’t in your list.`, { type: 'warn', timeout: 15000, group: 'req', actions: [{ label: 'Add it', fn: () => addRequired([a]) }, review] })
      }
      toast(`${who} ${verb} ${plural(mods.size, 'other mod')} that ${mods.size === 1 ? 'isn’t' : 'aren’t'} in your list.`, { type: 'warn', timeout: 15000, group: 'req', actions: [review] })
    }
    // adds the exact files a requirement names, then checks what those need in turn
    async function addRequired(alts) {
      const entries = alts.filter(a => !bucket.has(fileKey(a.mod, a.file.id))).map(a => makeEntry(a.mod, a.gameId, a.file))
      if (!entries.length) return
      putEntries(entries)
      toast(entries.length === 1 ? `Added “${entries[0].file.name}” to your list.` : `Added ${plural(entries.length, 'file')} to your list.`, {
        type: 'ok',
        timeout: 6000,
        group: 'undo',
        actions: [
          {
            label: 'Undo',
            fn: () => {
              for (const e of entries) bucket.delete(fileKey(e.mod, e.file.id))
              bucketChanged()
            }
          }
        ]
      })
      for (const e of entries) {
        try {
          const r = await resolveModFiles(e.mod)
          const f = (r.categories || []).flatMap(c => c.files).find(x => String(x.id) === e.file.id)
          const cur = bucket.get(fileKey(e.mod, e.file.id))
          if (!f || !cur) continue
          // the requirement only named the file; the files tab knows its size and category
          Object.assign(cur.file, { sizeKB: f.sizeKB || cur.file.sizeKB, date: f.date || cur.file.date, cat: f.cat || cur.file.cat }, f.archive ? { archive: f.archive } : {})
          if (!cur.gameId && r.gameId) cur.gameId = r.gameId
          bucketChanged()
          noteRequirements(e.mod, [f])
        } catch {}
      }
      reportRequirements()
    }
    // the file picker with the needed mods; a group with one file comes ticked, alternatives wait for a pick
    async function reviewRequirements(need, checks) {
      const mods = new Map()
      const ticks = new Map()
      const notes = new Map()
      for (const g of need) {
        for (const a of g.alts) {
          const mk = modKey(a.mod)
          if (!mods.has(mk)) mods.set(mk, a.mod)
          if (!ticks.has(mk)) ticks.set(mk, new Set())
        }
        const by = [...g.by].map(n => `“${n}”`).join(', ')
        if (g.alts.length === 1) {
          const a = g.alts[0]
          ticks.get(modKey(a.mod)).add(a.file.id)
          const mk = modKey(a.mod)
          notes.set(mk, [notes.get(mk), `${by} ${g.by.size === 1 ? 'needs' : 'need'} “${a.file.name}”.`].filter(Boolean).join(' '))
        } else {
          const names = g.alts.map(a => `“${a.file.name}”`)
          const text = `${by} ${g.by.size === 1 ? 'needs' : 'need'} one of ${listJoin(names, 'or')}. Tick the one that fits your setup.`
          for (const mk of new Set(g.alts.map(a => modKey(a.mod)))) notes.set(mk, [notes.get(mk), text].filter(Boolean).join(' '))
        }
      }
      createPicker({ mode: 'mods', mods: [...mods.values()], ticks, notes, title: mods.size === 1 ? `What your list needs: ${[...mods.values()][0].name}` : `What your list needs (${mods.size} mods)`, offsite: checks.map(c => c.mod) })
    }

    // Load mods' file lists quietly in the background, one at a time, so "Change files" opens instantly later.
    // Holds off while downloads run so it never competes with them.
    const warmQueue = []
    let warming = false
    function warmFiles(mods) {
      for (const m of mods) {
        const mk = modKey(m)
        if (!fileCache.has(mk) && !warmQueue.some(x => modKey(x) === mk)) warmQueue.push(pickMod(m))
      }
      if (!warming && warmQueue.length) runWarm()
    }
    async function runWarm() {
      warming = true
      try {
        while (warmQueue.length) {
          while (run.active) await sleep(2000)
          const m = warmQueue.shift()
          if (fileCache.has(modKey(m))) continue
          try {
            await resolveModFiles(m)
          } catch {}
          if (warmQueue.length) await sleep(Math.max(cfg.FetchDelay, 800))
        }
      } finally {
        warming = false
      }
    }

    // Ticking a mod on a collection’s Mods tab adds the file version(s) the collection pins for it.
    async function collectionAdd(mods) {
      const c = collectionFromUrl()
      if (!c) return quickAdd(mods)
      const jobs = []
      for (const m of mods) {
        if (!m) continue
        const mk = modKey(m)
        if (pending.has(mk) || bucketCountForMod(mk)) continue
        const job = { mod: pickMod(m), coll: true }
        pending.set(mk, job)
        jobs.push([mk, job])
      }
      if (!jobs.length) return
      emit('pending')
      const data = await loadCollection(c)
      const add = []
      const fallback = []
      const already = []
      for (const [mk, job] of jobs) {
        if (pending.get(mk) !== job) continue // unticked while loading
        pending.delete(mk)
        const files = data.error ? [] : data.files.filter(f => modKey(f.mod) === mk)
        if (!files.length) {
          fallback.push(job.mod) // not found in the collection data: use the mod’s main files instead
          continue
        }
        const req = files.filter(f => !f.file.optional)
        const pick = req.length ? req : files
        const fresh = cfg.SkipDownloaded ? pick.filter(f => !dlHistory.has(f.key)) : pick
        if (!fresh.length) {
          already.push({ mod: job.mod, files: pick })
          continue
        }
        for (const f of fresh) add.push(makeEntry(f.mod, f.gameId, f.file))
      }
      if (add.length) {
        putEntries(add)
        warmFiles(add.map(e => e.mod))
      }
      emit('pending')
      if (fallback.length) quickAdd(fallback)
      if (already.length) {
        const name = already.length === 1 ? `“${already[0].mod.name}”` : plural(already.length, 'mod')
        toast(`You’ve already downloaded ${name} (the version this collection uses), so ${already.length === 1 ? 'it was' : 'they were'} skipped.`, {
          timeout: 9000,
          actions: [
            {
              label: 'Add anyway',
              fn: () => putEntries(already.flatMap(a => a.files.map(f => makeEntry(f.mod, f.gameId, f.file))))
            }
          ]
        })
      }
    }

    function removeMods(mods, { undo = true } = {}) {
      const removed = []
      for (const m of mods) {
        const mk = modKey(m)
        cancelPending(mk)
        removed.push(...takeModFromBucket(mk))
      }
      if (!removed.length || !undo) return
      const modN = new Set(removed.map(e => modKey(e.mod))).size
      const label = modN === 1 ? `“${removed[0].mod.name}”` : plural(modN, 'mod')
      toast(`Removed ${label} (${plural(removed.length, 'file')}) from your list.`, {
        timeout: 6000,
        group: 'undo',
        actions: [{ label: 'Undo', fn: () => putEntries(removed) }]
      })
    }

    /* =====================================================================
     * Styles
     * ===================================================================== */
    const STYLES = `
    .nbd-ui{--nbd-bg:#1b1b1f;--nbd-surface:#242429;--nbd-surface-2:#2d2d33;--nbd-hover:#35353c;--nbd-border:#3a3a42;--nbd-text:#ededf0;--nbd-muted:#a6a6b0;--nbd-faint:#7c7c87;--nbd-accent:#da8e35;--nbd-accent-hi:#eca452;--nbd-accent-soft:rgba(218,142,53,.15);--nbd-ok:#46a95c;--nbd-ok-hi:#55bd6c;--nbd-err:#e5676b;--nbd-warn:#e6b450;
      font-family:'Inter','Helvetica Neue',Helvetica,Arial,sans-serif;font-size:13px;line-height:1.4;color:var(--nbd-text);box-sizing:border-box;text-align:left;letter-spacing:normal;font-weight:400;text-wrap:pretty}
    .nbd-ui *,.nbd-ui *::before,.nbd-ui *::after{box-sizing:border-box}
    .nbd-ui [hidden]{display:none!important}
    .nbd-ui button,.nbd-ui input,.nbd-ui select{font:inherit;color:inherit;margin:0;text-transform:none;letter-spacing:normal}
    .nbd-ui :focus-visible{outline:2px solid var(--nbd-accent);outline-offset:2px}
    .nbd-ui svg{width:16px;height:16px;flex:none}
    .nbd-ui a{color:var(--nbd-accent-hi)}
    .nbd-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:34px;padding:0 14px;border-radius:9px;border:1px solid transparent;cursor:pointer;font-weight:600;white-space:nowrap;transition:background .15s,border-color .15s,opacity .15s,filter .15s;text-decoration:none!important}
    .nbd-btn:disabled{opacity:.4;cursor:not-allowed}
    .nbd-btn[aria-disabled="true"]{opacity:.45} /* still answers a press with what's missing */
    .nbd-nowrap{white-space:nowrap}
    .nbd-primary{background:var(--nbd-accent);color:#fff!important}
    .nbd-primary:not(:disabled):hover{background:var(--nbd-accent-hi)}
    .nbd-go{background:var(--nbd-ok);color:#fff!important}
    .nbd-go:not(:disabled):hover{background:var(--nbd-ok-hi)}
    .nbd-ghost{background:transparent;border-color:var(--nbd-border);color:var(--nbd-text)!important}
    .nbd-ghost:not(:disabled):hover{background:var(--nbd-hover)}
    .nbd-quiet{background:transparent;color:var(--nbd-muted)!important;padding:0 10px}
    .nbd-quiet:not(:disabled):hover{background:var(--nbd-hover);color:var(--nbd-text)!important}
    .nbd-danger{background:transparent;border-color:#6d3a3c;color:#f2a3a5!important}
    .nbd-danger:not(:disabled):hover{background:rgba(229,103,107,.12)}
    .nbd-danger.is-armed{background:var(--nbd-err);border-color:var(--nbd-err);color:#fff!important}
    .nbd-icon{display:inline-grid;place-items:center;width:32px;height:32px;border-radius:8px;background:transparent;border:none;color:var(--nbd-muted);cursor:pointer;flex:none}
    .nbd-icon:hover{background:var(--nbd-hover);color:var(--nbd-text)}
    .nbd-muted{color:var(--nbd-muted)}
    .nbd-spacer{flex:1}
    .nbd-grow{flex:1;min-width:0}
    .nbd-sec-n{color:var(--nbd-muted);text-transform:none;letter-spacing:0;font-weight:500}
    .nbd-note-top{margin:0 0 14px}
    .nbd-field-hint.nbd-runcard-note{margin-top:8px}
    .nbd-empty-compact{padding-top:24px}
    .nbd-spin{display:inline-block;width:15px;height:15px;border:2px solid var(--nbd-border);border-top-color:var(--nbd-accent);border-radius:50%;animation:nbd-rot .7s linear infinite;flex:none}
    @keyframes nbd-rot{to{transform:rotate(360deg)}}
    .nbd-kbd{display:inline-block;padding:0 5px;border-radius:4px;background:var(--nbd-surface-2);border:1px solid var(--nbd-border);font-size:11.5px}

    /* ---------- bottom bar ---------- */
    #nbd-bar{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);z-index:99990}
    .nbd-bar-main{position:relative;display:flex;align-items:center;gap:10px;padding:8px;background:rgba(27,27,31,.97);backdrop-filter:blur(10px);border:1px solid var(--nbd-border);border-radius:16px;box-shadow:0 16px 40px rgba(0,0,0,.5);overflow:hidden}
    .nbd-bar-statuswrap{min-width:0;flex:0 1 auto}
    .nbd-bar-status{display:flex;align-items:center;gap:11px;min-width:0;padding:3px 10px 3px 3px;border-radius:11px;border:none;background:transparent;text-align:left;cursor:default}
    button.nbd-bar-status{cursor:pointer}
    button.nbd-bar-status:hover{background:var(--nbd-hover)}
    .nbd-bar-open{display:grid;place-items:center;width:22px;height:22px;margin-left:2px;border-radius:6px;color:var(--nbd-faint);flex:none;transition:color .15s,transform .15s}
    button.nbd-bar-status:hover .nbd-bar-open{color:var(--nbd-text);transform:translateY(-2px)}
    .nbd-bar-icon{position:relative;display:grid;place-items:center;width:38px;height:38px;border-radius:11px;background:var(--nbd-surface-2);color:var(--nbd-accent);flex:none}
    .nbd-bar-icon svg{width:19px;height:19px}
    .nbd-bar-icon.is-ok{color:var(--nbd-ok-hi)}
    .nbd-bar-icon.is-warn{color:var(--nbd-warn)}
    .nbd-bar-icon .nbd-spin{width:18px;height:18px}
    .nbd-num{position:absolute;top:-6px;right:-7px;min-width:20px;height:20px;padding:0 6px;border-radius:10px;background:var(--nbd-accent);color:#fff;font-size:11px;font-weight:700;display:grid;place-items:center;border:2px solid #1b1b1f}
    .nbd-bar-text{min-width:0}
    .nbd-bar-title,.nbd-bar-sub{display:block}
    .nbd-bar-title{font-weight:650;font-size:14px;color:var(--nbd-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:360px}
    .nbd-bar-sub{font-size:12px;color:var(--nbd-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:360px}
    .nbd-bar-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
    .nbd-bar-actions:empty{display:none}
    .nbd-bar-tools{display:flex;align-items:center;padding-left:6px;margin-left:2px;border-left:1px solid var(--nbd-border)}
    .nbd-bar-progress{position:absolute;left:0;right:0;bottom:0;height:3px}
    .nbd-bar-progress>div{height:100%;width:0;background:var(--nbd-accent);transition:width .35s}
    .nbd-pill{display:none}
    #nbd-bar.is-collapsed{left:auto;right:16px;transform:none}
    #nbd-bar.is-collapsed .nbd-bar-main{display:none}
    #nbd-bar.is-collapsed .nbd-pill{display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 16px 0 14px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:var(--nbd-accent);color:#fff;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.45);cursor:pointer}
    #nbd-bar.is-collapsed .nbd-pill:hover{background:var(--nbd-accent-hi)}
    #nbd-bar.is-running .nbd-pill{background:#2d2d33;border-color:var(--nbd-border);color:var(--nbd-text)}
    #nbd-bar.is-running .nbd-pill .nbd-spin{width:14px;height:14px}

    /* ---------- card controls ---------- */
    .nbd-cardctl{position:absolute;top:8px;left:8px;z-index:20;display:flex;align-items:center;gap:2px;padding:3px;border-radius:10px;background:rgba(18,18,20,.92);border:1px solid rgba(255,255,255,.14);box-shadow:0 2px 10px rgba(0,0,0,.4);transition:opacity .15s}
    body.nbd-hover-controls .nbd-card:not(:hover):not(:focus-within) .nbd-cardctl:not(.is-on){opacity:0}
    @media (hover:none){body.nbd-hover-controls .nbd-card .nbd-cardctl{opacity:1!important}}
    .nbd-check{position:relative;display:inline-grid;place-items:center;width:28px;height:28px;border-radius:7px;cursor:pointer;flex:none}
    .nbd-check input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer;z-index:1}
    .nbd-checkmark{width:19px;height:19px;border-radius:5px;border:2px solid #8f8f99;display:grid;place-items:center;color:transparent;transition:background .12s,border-color .12s}
    .nbd-checkmark svg{width:12px;height:12px;stroke-width:3.2}
    .nbd-check input:checked + .nbd-checkmark{background:var(--nbd-accent);border-color:var(--nbd-accent);color:#fff}
    .nbd-check input:focus-visible + .nbd-checkmark{outline:2px solid var(--nbd-accent);outline-offset:2px}
    .nbd-check:hover .nbd-checkmark{border-color:#c9c9d1}
    .nbd-files-ic{display:inline-grid;place-items:center;width:14px;height:14px}
    .nbd-files .nbd-spin{width:12px;height:12px;border-width:2px}
    .nbd-files{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;height:28px;padding:0 9px;border-radius:7px;border:none;background:transparent;color:#e6e6ea;cursor:pointer;font-size:12px;font-weight:600}
    .nbd-files svg{width:14px;height:14px}
    .nbd-files:hover{background:rgba(255,255,255,.1)}
    .nbd-files.has{color:var(--nbd-accent-hi)}
    .nbd-done{display:none;place-items:center;width:22px;height:22px;margin-right:3px;border-radius:50%;background:rgba(70,169,92,.2);color:#84d394}
    .nbd-done svg{width:12px;height:12px;stroke-width:3}
    .nbd-cardctl.is-done .nbd-done{display:inline-grid}
    .nbd-cardctl.is-inline{position:static;display:inline-flex;vertical-align:middle;margin:0 10px 0 0;padding:2px;border-radius:9px;background:rgba(18,18,20,.55);box-shadow:none;line-height:1;flex:none}
    .nbd-cardctl.is-inline .nbd-check{width:26px;height:26px}
    .nbd-cardctl.is-inline .nbd-files{height:26px;padding:0 8px}
    tr.nbd-card.nbd-selected,[role="row"].nbd-card.nbd-selected{outline:none;box-shadow:inset 3px 0 0 var(--nbd-accent);background:rgba(218,142,53,.06)}
    .nbd-card.nbd-selected{outline:2px solid var(--nbd-accent);outline-offset:-2px;border-radius:8px}

    /* ---------- panels ---------- */
    .nbd-overlay{position:fixed;inset:0;z-index:100000;display:flex;background:rgba(0,0,0,0);transition:background .18s}
    .nbd-overlay-dialog{align-items:center;justify-content:center;padding:24px}
    .nbd-overlay-drawer{justify-content:flex-end}
    .nbd-overlay-dialog.open{background:rgba(0,0,0,.6)}
    .nbd-overlay-drawer.open{background:rgba(0,0,0,.35)}
    .nbd-panel{display:flex;flex-direction:column;background:var(--nbd-bg);border:1px solid var(--nbd-border);box-shadow:0 24px 64px rgba(0,0,0,.6);opacity:0;transition:opacity .18s,transform .18s}
    .nbd-dialog{width:680px;max-width:100%;max-height:min(90vh,940px);border-radius:16px;transform:translateY(8px)}
    .nbd-dialog.nbd-wide{width:860px}
    .nbd-dialog.nbd-narrow{width:600px}
    .nbd-drawer{width:520px;max-width:100vw;height:100%;border-width:0 0 0 1px;transform:translateX(28px)}
    .nbd-overlay.open .nbd-panel{opacity:1;transform:none}
    .nbd-panel-head{display:flex;align-items:center;gap:10px;padding:16px 14px 12px 22px}
    .nbd-panel-head h3{margin:0;flex:1;min-width:0;font-size:17px;font-weight:650;color:var(--nbd-text);overflow:hidden;line-height:1.3;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;text-wrap:balance;overflow-wrap:anywhere}
    .nbd-panel-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:0 22px 12px;border-bottom:1px solid var(--nbd-border)}
    .nbd-panel-toolbar:empty{display:none}
    .nbd-panel-toolbar:empty + .nbd-panel-body,.nbd-panel-toolbar[hidden] + .nbd-panel-body{border-top:1px solid var(--nbd-border)}
    .nbd-panel:focus{outline:none}
    .nbd-panel-body{flex:1;min-height:80px;overflow:auto;padding:16px 22px;overscroll-behavior:contain}
    .nbd-panel-foot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 16px 12px 22px;border-top:1px solid var(--nbd-border)}
    .nbd-panel-foot:empty{display:none}
    .nbd-panel-foot>.nbd-btn:last-child{margin-left:auto} /* the main action stays on the right, even when the footer wraps */
    .nbd-foot-summary{font-size:13px;color:var(--nbd-muted)}
    .nbd-foot-summary b{color:var(--nbd-text)}
    .nbd-foot-confirm{flex:1;font-weight:600}

    .nbd-search{position:relative;flex:1;min-width:200px;margin:0}
    .nbd-search input{width:100%;height:36px;padding:0 12px 0 36px;border-radius:9px;border:1px solid var(--nbd-border);background:var(--nbd-surface);color:var(--nbd-text);outline:none}
    .nbd-search input:focus{border-color:var(--nbd-accent)}
    .nbd-search svg{position:absolute;left:11px;top:10px;color:var(--nbd-faint)}

    /* ---------- save choice ---------- */
    .nbd-choices{display:grid;gap:10px}
    .nbd-choice{display:flex;align-items:flex-start;gap:14px;width:100%;padding:14px;border-radius:12px;border:1px solid var(--nbd-border);background:var(--nbd-surface);color:var(--nbd-text);cursor:pointer;text-align:left;transition:border-color .15s,background .15s}
    .nbd-choice:hover,.nbd-choice:focus-visible{border-color:var(--nbd-accent);background:var(--nbd-surface-2)}
    .nbd-choice-title{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:14px;font-weight:650;margin-bottom:3px}
    .nbd-choice-text{display:block;color:var(--nbd-muted);font-size:12.5px;line-height:1.45}
    .nbd-field-hint.nbd-choice-foot{margin:18px 0 2px;text-align:center}

    /* ---------- picker ---------- */
    .nbd-mod{border:1px solid var(--nbd-border);border-radius:12px;background:var(--nbd-surface);margin:0 0 12px;overflow:hidden}
    .nbd-mod-head{display:flex;align-items:center;gap:8px;padding:10px 12px}
    .nbd-mod-head.has-toggle{padding-left:6px}
    .nbd-mod-title{flex:1;min-width:0}
    .nbd-mod-title a{display:block;color:var(--nbd-text)!important;font-weight:650;font-size:14px;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .nbd-mod-title a:hover{color:var(--nbd-accent-hi)!important}
    .nbd-sub{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:11.5px;color:var(--nbd-faint)}
    .nbd-count{font-size:12px;color:var(--nbd-muted);white-space:nowrap}
    .nbd-count.has{color:var(--nbd-accent-hi);font-weight:600}
    .nbd-mini{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--nbd-border);background:transparent;color:var(--nbd-muted);cursor:pointer;font-size:12px;font-weight:600;white-space:nowrap}
    .nbd-mini svg{width:13px;height:13px}
    .nbd-mini:hover{color:var(--nbd-text);background:var(--nbd-hover)}
    .nbd-collapse svg{transition:transform .15s}
    .nbd-mod.collapsed .nbd-collapse svg{transform:rotate(-90deg)}
    .nbd-mod.collapsed .nbd-mod-body{display:none}
    .nbd-mod-body{padding:0 6px 6px;border-top:1px solid var(--nbd-border)}
    .nbd-cat-title{margin:12px 8px 4px;font-size:12px;font-weight:650;color:var(--nbd-muted)}
    .nbd-row{display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:8px;cursor:pointer;margin:0;font-weight:400}
    .nbd-row:hover{background:var(--nbd-hover)}
    .nbd-row.is-on .nbd-row-name{color:#fff}
    .nbd-row-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
    .nbd-row-name{color:var(--nbd-text);word-break:break-word}
    .nbd-row-meta{font-size:11.5px;color:var(--nbd-faint);word-break:break-word}
    .nbd-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:2px 8px;border-radius:99px;background:var(--nbd-surface-2);color:var(--nbd-muted);white-space:nowrap;font-weight:500}
    .nbd-badge svg{width:11px;height:11px}
    .nbd-badge-ok{background:rgba(70,169,92,.15);color:#88d698}
    .nbd-badge-accent{background:var(--nbd-accent-soft);color:var(--nbd-accent-hi)}
    .nbd-badge-opt{background:rgba(120,140,220,.15);color:#a9b6f0}
    .nbd-msg{display:flex;align-items:center;gap:10px;padding:14px 8px;color:var(--nbd-muted);flex-wrap:wrap}
    .nbd-msg-err{color:#f2a3a5}
    .nbd-msg-err svg{color:var(--nbd-err)}
    .nbd-nomatch{padding:28px;text-align:center;color:var(--nbd-muted)}
    .nbd-coll-head{display:flex;align-items:center;gap:12px;padding:12px 14px;margin-bottom:14px;border-radius:12px;background:var(--nbd-surface);border:1px solid var(--nbd-border)}
    .nbd-coll-head .nbd-bar-icon{width:40px;height:40px}
    .nbd-coll-head b{display:block;font-size:15px}
    .nbd-sec{margin-bottom:16px}
    .nbd-sec-head{position:sticky;top:-16px;z-index:2;display:flex;align-items:center;gap:8px;padding:10px 4px 8px 8px;background:var(--nbd-bg)}
    .nbd-sec-head h4{margin:0;flex:1;font-size:14px;font-weight:650;color:var(--nbd-text)}
    .nbd-sec-hint{margin:-4px 8px 6px;font-size:12px;color:var(--nbd-faint)}
    .nbd-sec .nbd-row{content-visibility:auto;contain-intrinsic-size:auto 48px}
    .nbd-ext{margin:0 0 14px;padding:12px 14px;border-radius:12px;background:var(--nbd-surface);border:1px solid var(--nbd-border)}
    .nbd-ext summary{cursor:pointer;color:var(--nbd-muted);font-weight:600}
    .nbd-ext ul{margin:8px 0 0;padding-left:18px}
    .nbd-ext li{margin:4px 0;color:var(--nbd-text)}

    /* ---------- download list ---------- */
    .nbd-group{margin-bottom:14px;border:1px solid var(--nbd-border);border-radius:12px;background:var(--nbd-surface);overflow:hidden}
    .nbd-group-head{display:flex;align-items:center;gap:6px;padding:9px 8px 9px 12px;border-bottom:1px solid var(--nbd-border)}
    .nbd-group-head .nbd-mod-title a{font-size:13.5px}
    .nbd-item{display:flex;align-items:center;gap:10px;padding:8px 6px 8px 12px}
    .nbd-item + .nbd-item{border-top:1px solid rgba(255,255,255,.05)}
    .nbd-group.is-single .nbd-item{padding:10px 6px 10px 12px}
    .nbd-item .nbd-icon{width:30px;height:30px;color:var(--nbd-faint)}
    .nbd-item .nbd-icon:hover{color:var(--nbd-text)}
    .nbd-item.is-failed{background:rgba(229,103,107,.06)}
    .nbd-mini-danger{color:#e9a0a2;border-color:#6d3a3c}
    .nbd-mini-danger:hover{color:#ffc2c3;background:rgba(229,103,107,.14);border-color:#8a4245}
    .nbd-item .nbd-icon.nbd-icon-danger{color:#b97d80}
    .nbd-item .nbd-icon.nbd-icon-danger:hover{color:#ffb4b6;background:rgba(229,103,107,.14)}
    .nbd-badge-coll{background:rgba(120,140,220,.15);color:#b3bff2}
    .nbd-edit-hint{margin:0 8px 6px}
    .nbd-group.is-editing{border-color:rgba(218,142,53,.55);box-shadow:0 0 0 1px rgba(218,142,53,.2)}
    .nbd-edit-body{padding:2px 6px 8px}
    .nbd-edit-body .nbd-cat-title{margin-top:10px}
    .nbd-mini-on{background:var(--nbd-accent-soft);border-color:rgba(218,142,53,.6);color:var(--nbd-accent-hi)}
    .nbd-mini-on:hover{background:rgba(218,142,53,.25);color:#fff}
    .nbd-st{display:inline-grid;place-items:center;width:18px;height:18px;flex:none;color:var(--nbd-faint)}
    .nbd-st svg{width:15px;height:15px}
    .nbd-st .nbd-spin{width:13px;height:13px}
    .nbd-st-started,.nbd-st-saved{color:var(--nbd-ok-hi)}
    .nbd-st-failed{color:var(--nbd-err)}
    .nbd-item-err{font-size:12px;color:#f2a3a5}
    .nbd-runcard{background:var(--nbd-surface);border:1px solid var(--nbd-border);border-radius:12px;padding:14px;margin-bottom:16px}
    .nbd-runcard-top{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-bottom:10px}
    .nbd-runcard-top b{font-size:15px}
    .nbd-runcard-cur{font-size:12px;color:var(--nbd-muted);margin:-4px 0 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .nbd-progress{height:6px;background:var(--nbd-surface-2);border-radius:99px;overflow:hidden}
    .nbd-progress>div{height:100%;width:0;background:var(--nbd-accent);border-radius:inherit;transition:width .3s}
    .nbd-runcard-stats{display:flex;gap:16px;margin-top:10px;font-size:12px;color:var(--nbd-muted)}
    .nbd-runcard-stats b{color:var(--nbd-text)}
    .nbd-runcard-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
    .nbd-runcard-actions:empty{display:none}
    .nbd-done-sec{margin-top:6px;color:var(--nbd-muted)}
    .nbd-done-sec summary{cursor:pointer;padding:6px 4px;font-weight:600}
    .nbd-done-sec .nbd-item{padding-left:6px}
    .nbd-empty-state{text-align:center;padding:48px 12px 24px;color:var(--nbd-muted)}
    .nbd-empty-state>svg{width:42px;height:42px;color:var(--nbd-faint);margin-bottom:12px}
    .nbd-empty-state p{margin:4px 0}
    .nbd-empty-state b{color:var(--nbd-text);font-size:15px}

    /* ---------- steps (help + empty state) ---------- */
    .nbd-steps{display:grid;gap:10px;margin:18px 0 6px;text-align:left}
    .nbd-step{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border-radius:12px;background:var(--nbd-surface);border:1px solid var(--nbd-border)}
    .nbd-step-n{display:grid;place-items:center;width:26px;height:26px;border-radius:50%;background:var(--nbd-accent);color:#fff;font-weight:700;font-size:13px;flex:none}
    .nbd-step b{display:block;color:var(--nbd-text);margin-bottom:2px;font-size:13.5px}
    .nbd-step p{margin:0;color:var(--nbd-muted)}
    .nbd-tips{margin:16px 0 0;padding-left:18px;color:var(--nbd-muted)}
    .nbd-tips li{margin:5px 0}

    /* ---------- settings ---------- */
    .nbd-section-title{margin:26px 0 2px;font-size:14.5px;font-weight:650;color:var(--nbd-text)}
    .nbd-section-title:first-child{margin-top:2px}
    .nbd-field{display:flex;align-items:center;gap:16px;padding:11px 0;border-bottom:1px solid rgba(255,255,255,.05)}
    .nbd-field-text{flex:1;min-width:0}
    .nbd-field-text label{font-weight:500;cursor:pointer;margin:0;color:var(--nbd-text)}
    .nbd-field-hint{margin-top:2px;font-size:12px;color:var(--nbd-faint)}
    .nbd-field input[type=number],.nbd-field input[type=text],.nbd-field select{height:34px;padding:0 8px;border-radius:8px;border:1px solid var(--nbd-border);background:var(--nbd-surface);color:var(--nbd-text);max-width:100%}
    .nbd-field select,.nbd-field .nbd-btn{width:240px;max-width:100%;flex:none}
    .nbd-field .nbd-btn{justify-content:flex-start}
    .nbd-field input[type=number]{width:110px}
    .nbd-field input[type=text]{width:240px}
    .nbd-unit{font-size:12px;color:var(--nbd-faint);margin-left:-10px}
    .nbd-switch{position:relative;width:40px;height:23px;flex:none}
    .nbd-switch input{position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer;z-index:1}
    .nbd-switch span{position:absolute;inset:0;border-radius:99px;background:#4a4a52;transition:background .15s}
    .nbd-switch span::after{content:'';position:absolute;top:3px;left:3px;width:17px;height:17px;border-radius:50%;background:#fff;transition:transform .15s}
    .nbd-switch input:checked + span{background:var(--nbd-accent)}
    .nbd-switch input:checked + span::after{transform:translateX(17px)}
    .nbd-switch input:focus-visible + span{outline:2px solid var(--nbd-accent);outline-offset:2px}
    .nbd-adv{margin-top:22px;border:1px solid var(--nbd-border);border-radius:12px;padding:0 14px}
    .nbd-adv>summary{cursor:pointer;padding:12px 0;font-weight:600;color:var(--nbd-muted);list-style:none;display:flex;align-items:center;gap:8px}
    .nbd-adv>summary::-webkit-details-marker{display:none}
    .nbd-adv>summary svg{transition:transform .15s;transform:rotate(-90deg)}
    .nbd-adv[open]>summary svg{transform:none}
    .nbd-adv[open]>summary{border-bottom:1px solid var(--nbd-border)}
    .nbd-adv .nbd-section-title:first-of-type{margin-top:14px}
    .nbd-adv .nbd-field:last-child{border-bottom:none}
    .nbd-note{margin:14px 0 4px;padding:10px 12px;border-radius:10px;background:var(--nbd-surface);color:var(--nbd-muted);font-size:12px}
    .nbd-data-row{display:flex;align-items:center;gap:12px;padding:11px 0;border-bottom:1px solid rgba(255,255,255,.05)}
    .nbd-data-row .nbd-field-text{flex:1;min-width:0}
    .nbd-data-btns{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;flex:none;max-width:60%}
    .nbd-field.is-off .nbd-field-text label{color:var(--nbd-muted);cursor:default}
    .nbd-field.is-off .nbd-switch,.nbd-field.is-off select{opacity:.45}
    .nbd-field.is-off .nbd-switch input{cursor:not-allowed}

    /* ---------- menus, links, import, tidy up, fix names ---------- */
    .nbd-panel{position:relative}
    .nbd-menu{position:absolute;z-index:5;min-width:230px;padding:5px;border-radius:12px;background:var(--nbd-surface-2);border:1px solid var(--nbd-border);box-shadow:0 14px 36px rgba(0,0,0,.55);display:flex;flex-direction:column;animation:nbd-in .12s ease-out}
    .nbd-menu button{display:flex;align-items:center;gap:10px;width:100%;height:36px;padding:0 12px;border:none;border-radius:8px;background:transparent;color:var(--nbd-text);cursor:pointer;text-align:left;white-space:nowrap}
    .nbd-menu button:hover,.nbd-menu button:focus-visible{background:var(--nbd-hover);outline:none}
    .nbd-menu button:disabled{opacity:.4;cursor:not-allowed}
    .nbd-menu svg{color:var(--nbd-muted)}
    .nbd-link{display:inline;padding:0;border:none;background:none;color:var(--nbd-accent-hi);cursor:pointer;text-decoration:underline;text-underline-offset:2px}
    .nbd-link:hover{color:#fff}
    .nbd-empty-state .nbd-empty-alt{margin-top:18px;font-size:12.5px}
    .nbd-lead{margin:0 0 12px;color:var(--nbd-muted);line-height:1.5;text-wrap:pretty}
    .nbd-textarea{display:block;width:100%;min-height:150px;resize:vertical;padding:10px 12px;border-radius:9px;border:1px solid var(--nbd-border);background:var(--nbd-surface);color:var(--nbd-text);font:12.5px/1.55 ui-monospace,Consolas,Menlo,monospace;outline:none}
    .nbd-textarea:focus{border-color:var(--nbd-accent)}
    .nbd-textarea::placeholder{color:var(--nbd-faint)}
    .nbd-textarea[readonly]{opacity:.6}
    .nbd-import-row{display:flex;align-items:flex-start;gap:14px;margin-top:10px;flex-wrap:wrap}
    .nbd-import-preview{flex:1 1 220px;min-width:0;padding-top:8px;font-size:12.5px;color:var(--nbd-muted);line-height:1.45}
    .nbd-import-preview>div+div{margin-top:3px}
    .nbd-import-preview b{color:var(--nbd-text)}
    .nbd-bad{color:var(--nbd-warn)}
    .nbd-import-file{display:flex;align-items:center;gap:12px;padding:12px;border-radius:12px;background:var(--nbd-surface);border:1px solid var(--nbd-border)}
    .nbd-import-file b{display:block;color:var(--nbd-text);overflow-wrap:anywhere}
    .nbd-working{display:inline-flex;align-items:center;gap:8px}
    .nbd-req-note{padding:9px 14px;border-top:1px solid var(--nbd-border);background:var(--nbd-surface-2);color:var(--nbd-muted);font-size:12.5px;line-height:1.45}
    .nbd-tidy{display:flex;align-items:center;gap:10px;margin:0 0 14px;padding:7px 8px 7px 12px;border-radius:12px;background:var(--nbd-surface);border:1px solid var(--nbd-border);color:var(--nbd-muted)}
    .nbd-tidy>svg{color:var(--nbd-warn)}
    .nbd-tidy.is-open{display:block;padding:12px 6px 6px}
    .nbd-tidy-head{display:flex;flex-direction:column;gap:2px;padding:0 8px 6px}
    .nbd-tidy-head b{color:var(--nbd-text);font-size:14px;font-weight:650}
    .nbd-tidy-foot{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:8px 6px 4px}
    .nbd-fix-list{max-height:300px;overflow:auto;margin:0 0 12px;padding:4px 0;border-radius:10px;background:var(--nbd-surface);border:1px solid var(--nbd-border)}
    .nbd-fix-row{display:flex;flex-direction:column;gap:1px;padding:6px 12px}
    .nbd-fix-row+.nbd-fix-row{border-top:1px solid rgba(255,255,255,.04)}
    .nbd-msg-ok{color:var(--nbd-text)}
    .nbd-msg-ok svg{color:var(--nbd-ok-hi)}
    .nbd-saved{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--nbd-ok-hi);opacity:0;transition:opacity .2s}
    .nbd-saved.show{opacity:1}

    /* ---------- toasts ---------- */
    .nbd-toasts{position:fixed;right:16px;bottom:96px;z-index:100010;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;transition:opacity .15s}
    body.nbd-toasts-held .nbd-toasts{opacity:0;visibility:hidden;transition:opacity .1s,visibility 0s .1s}
    .nbd-toast{pointer-events:auto;display:flex;align-items:center;gap:4px;width:max-content;max-width:min(420px,calc(100vw - 32px));padding:7px 6px 7px 14px;border-radius:11px;background:#2a2a30;border:1px solid var(--nbd-border);border-left:3px solid var(--nbd-accent);box-shadow:0 12px 32px rgba(0,0,0,.45);animation:nbd-in .18s ease-out}
    .nbd-toast-actions{display:flex;align-items:center;gap:2px;flex:none}
    .nbd-toast.is-stacked{display:grid;grid-template-columns:1fr auto;align-items:start;row-gap:2px;width:min(400px,calc(100vw - 32px));padding-bottom:6px}
    .nbd-toast.is-stacked .nbd-toast-msg{grid-row:1;grid-column:1;padding-top:6px}
    .nbd-toast.is-stacked [data-x]{grid-row:1;grid-column:2}
    .nbd-toast.is-stacked .nbd-toast-actions{grid-row:2;grid-column:1/-1;justify-content:flex-end}
    .nbd-toast-ok{border-left-color:var(--nbd-ok)}
    .nbd-toast-warn{border-left-color:var(--nbd-warn)}
    .nbd-toast-error{border-left-color:var(--nbd-err)}
    .nbd-toast-msg{flex:1 1 auto;min-width:0;padding:6px 6px 6px 0;overflow-wrap:anywhere;text-wrap:pretty}
    .nbd-toast-btn{padding:6px 9px;border-radius:7px;border:none;background:transparent;color:var(--nbd-accent-hi);font-weight:650;cursor:pointer;white-space:nowrap}
    .nbd-toast-btn:hover{background:var(--nbd-hover)}
    .nbd-toast .nbd-icon{width:28px;height:28px}
    @keyframes nbd-in{from{opacity:0;transform:translateY(6px)}}
    /* while a panel is open the bar would only peek out from under it, so it steps aside and toasts move down */
    body.nbd-panel-open #nbd-bar{display:none}
    body.nbd-panel-open .nbd-toasts{bottom:24px}
    /* inside the drawer, just above its footer (--nbd-foot-h follows the footer's real height, 0 when hidden) */
    body.nbd-has-drawer .nbd-toasts{bottom:calc(var(--nbd-foot-h,60px) + 24px)}

    @media (max-width:700px){
      #nbd-bar:not(.is-collapsed){left:8px;right:8px;bottom:8px;transform:none;width:auto}
      .nbd-bar-main{flex-wrap:wrap;gap:8px}
      .nbd-bar-statuswrap{flex:1 1 0}
      .nbd-bar-status{width:100%}
      .nbd-toast:nth-last-child(n+3){display:none}
      .nbd-bar-tools{order:2;border-left:none}
      .nbd-bar-actions{order:3;width:100%}
      .nbd-bar-actions .nbd-btn{flex:1 1 auto}
      /* the words wrap rather than being cut off; the whole status is the button, so its arrow can go */
      .nbd-bar-title,.nbd-bar-sub{max-width:100%;white-space:normal;text-wrap:balance}
      .nbd-bar-open{display:none}
      .nbd-toasts,body.nbd-panel-open .nbd-toasts,body.nbd-has-drawer .nbd-toasts{top:8px;bottom:auto;left:8px;right:8px;align-items:stretch}
      .nbd-toast,.nbd-toast.is-stacked{width:auto;max-width:none}
      body.nbd-panel-open .nbd-toasts,body.nbd-has-drawer .nbd-toasts{top:auto;bottom:calc(var(--nbd-foot-h,60px) + 16px)}
      .nbd-drawer .nbd-foot-summary{display:none}
      .nbd-overlay-dialog{padding:8px}
      .nbd-dialog{max-height:94vh}
      .nbd-field,.nbd-data-row{flex-wrap:wrap}
      /* the words keep a readable width; a dropdown or buttons that don't fit beside them go on the next line, full width */
      .nbd-field-text,.nbd-data-row .nbd-field-text{flex:1 1 170px}
      .nbd-field select,.nbd-field .nbd-btn{flex:1 1 200px;width:auto}
      .nbd-data-btns{flex:1 1 auto;max-width:none;justify-content:flex-start}
      .nbd-panel-body{padding:14px}
    }
    .nbd-cb-tool{display:inline-flex;align-items:center;gap:4px;width:auto;padding:0 7px;font-size:12px;font-weight:700;color:var(--nbd-text)}
    .nbd-cb-tool svg{flex:none}
    .nbd-cb-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 0}
    .nbd-cb-actions .nbd-btn{white-space:normal;height:auto;min-height:34px;padding:6px 11px}
    .nbd-cb-row{padding:12px 0;border-bottom:1px solid var(--nbd-border);overflow-wrap:anywhere}
    .nbd-cb-row progress{display:block;width:100%;height:10px;accent-color:var(--nbd-accent);margin:8px 0}
    .nbd-cb-slots{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 0}
    .nbd-cb-slots select{min-width:70px}
    .nbd-cb-confirm{border:1px solid var(--nbd-accent)}
    .nbd-cb-feedback{flex:1 1 160px;overflow-wrap:anywhere;color:var(--nbd-muted);font-size:12px}
    @media(max-width:420px){.nbd-cb-tool{font-size:11px;padding:0 5px}.nbd-bar-statuswrap{flex:1 1 105px}}
    @media (prefers-reduced-motion:reduce){.nbd-ui,.nbd-ui *{animation:none!important;transition:none!important}}
    `
    function applyStyles() {
      if (typeof GM_addStyle === 'function') GM_addStyle(STYLES)
      else {
        const s = document.createElement('style')
        s.textContent = STYLES
        document.head.appendChild(s)
      }
    }
    function applyBodyClasses() {
      document.body.classList.toggle('nbd-hover-controls', cfg.CardControls === 'hover')
    }

    /* =====================================================================
     * Toasts
     * ===================================================================== */
    let toastHost = null
    // While a menu is open the notices step aside (they sit above panels, so they'd cover it), and their
    // timers wait, so an Undo can't run out unseen.
    let toastsHeld = false
    const toastsWaiting = new Set()
    function holdToasts(on) {
      if (toastsHeld === on) return
      toastsHeld = on
      document.body.classList.toggle('nbd-toasts-held', on)
      if (!on) {
        toastsWaiting.forEach(f => f())
        toastsWaiting.clear()
      }
    }
    function toast(msg, { type = 'info', timeout = 4500, actions = [], group = '' } = {}) {
      if (!toastHost || !document.body.contains(toastHost)) {
        toastHost = document.createElement('div')
        toastHost.className = 'nbd-ui nbd-toasts'
        toastHost.setAttribute('aria-live', 'polite')
        document.body.appendChild(toastHost)
      }
      const t = document.createElement('div')
      // one short action fits beside the message; longer or several actions get their own row underneath
      const stacked = actions.reduce((n, a) => n + a.label.length, 0) > 14
      t.className = `nbd-toast nbd-toast-${type}${stacked ? ' is-stacked' : ''}`
      t.setAttribute('role', type === 'error' ? 'alert' : 'status')
      if (group) {
        t.dataset.group = group
        toastHost.querySelectorAll(`[data-group="${group}"]`).forEach(o => o.remove())
      }
      t.innerHTML = `<span class="nbd-toast-msg">${esc(msg)}</span>${actions.length ? `<span class="nbd-toast-actions">${actions.map((a, i) => `<button class="nbd-toast-btn" data-i="${i}">${esc(a.label)}</button>`).join('')}</span>` : ''}<button class="nbd-icon" data-x aria-label="Dismiss" title="Dismiss">${ICON.x}</button>`
      let timer = null
      const dismiss = () => {
        clearTimeout(timer)
        t.remove()
      }
      t.addEventListener('click', e => {
        const b = e.target.closest('button')
        if (!b) return
        if (b.dataset.i !== undefined) {
          const a = actions[+b.dataset.i]
          try {
            a.fn()
          } catch (err) {
            Log.error('toast action failed', err)
          }
          if (a.keep) return
        }
        dismiss()
      })
      if (timeout) {
        const later = ms => {
          clearTimeout(timer)
          timer = setTimeout(() => (toastsHeld ? toastsWaiting.add(() => later(2500)) : dismiss()), ms)
        }
        later(timeout)
        t.addEventListener('mouseenter', () => clearTimeout(timer))
        t.addEventListener('mouseleave', () => later(2500))
      }
      toastHost.appendChild(t)
      while (toastHost.children.length > 4) toastHost.firstElementChild.remove()
      return dismiss
    }

    /* =====================================================================
     * Panels (dialog / drawer)
     * ===================================================================== */
    let activePanel = null
    function openPanel({ kind, title, variant = 'dialog', size = '' }) {
      closePanel(true)
      const opener = document.activeElement
      const overlay = document.createElement('div')
      overlay.className = `nbd-ui nbd-overlay nbd-overlay-${variant}`
      overlay.innerHTML = `<div class="nbd-panel nbd-${variant} ${size ? 'nbd-' + size : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <header class="nbd-panel-head"><h3>${esc(title)}</h3><button class="nbd-icon" data-close aria-label="Close" title="Close">${ICON.x}</button></header>
          <div class="nbd-panel-toolbar"></div><div class="nbd-panel-body"></div><footer class="nbd-panel-foot"></footer></div>`
      overlay.addEventListener('mousedown', e => {
        if (e.target === overlay) closePanel()
      })
      overlay.querySelector('[data-close]').addEventListener('click', () => closePanel())
      document.body.appendChild(overlay)
      const panel = overlay.firstElementChild
      const p = { kind, overlay, panel, title: panel.querySelector('h3'), toolbar: panel.querySelector('.nbd-panel-toolbar'), body: panel.querySelector('.nbd-panel-body'), footer: panel.querySelector('.nbd-panel-foot'), closed: false, opener, beforeClose: null }
      activePanel = p
      // notices sit just above the footer, whose height changes (buttons wrap on a phone, hidden while busy)
      const footH = () => document.body.style.setProperty('--nbd-foot-h', `${p.footer.offsetHeight}px`)
      if (typeof ResizeObserver === 'function') (p.footObs = new ResizeObserver(footH)).observe(p.footer)
      footH()
      document.body.classList.add('nbd-panel-open')
      document.body.classList.toggle('nbd-has-drawer', variant === 'drawer')
      document.addEventListener('keydown', onPanelKey, true)
      // A re-render between mousedown and mouseup swallows the click, so live updates wait for the button press to finish.
      overlay.addEventListener('pointerdown', () => (p.pointerDown = true), true)
      p.release = () => {
        if (!p.pointerDown) return
        p.pointerDown = false
        const f = p.deferred
        p.deferred = null
        if (f) setTimeout(f, 0) // after the click has been handled
      }
      document.addEventListener('pointerup', p.release, true)
      document.addEventListener('pointercancel', p.release, true)
      panel.tabIndex = -1
      requestAnimationFrame(() => {
        overlay.classList.add('open')
        if (!p.closed && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
      })
      return p
    }
    function closePanel(force) {
      const p = activePanel
      if (!p) return true
      if (!force && p.beforeClose && p.beforeClose() === false) return false
      activePanel = null
      p.closed = true
      p.overlay.remove()
      holdToasts(false)
      if (p.footObs) p.footObs.disconnect()
      document.body.style.removeProperty('--nbd-foot-h')
      document.body.classList.remove('nbd-has-drawer', 'nbd-panel-open')
      document.removeEventListener('keydown', onPanelKey, true)
      document.removeEventListener('pointerup', p.release, true)
      document.removeEventListener('pointercancel', p.release, true)
      try {
        if (p.opener && document.contains(p.opener)) p.opener.focus({ preventScroll: true })
      } catch {}
      scheduleInject()
      return true
    }
    function onPanelKey(e) {
      // keep Tab inside the open panel
      if (e.key === 'Tab' && activePanel) {
        const items = [...activePanel.panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, summary, [tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null || el === document.activeElement)
        if (!items.length) return
        const first = items[0]
        const last = items[items.length - 1]
        const inside = activePanel.panel.contains(document.activeElement)
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault()
          first.focus()
        }
        return
      }
      if (e.key === 'Escape' && activePanel) {
        // an open menu closes first, then a search box is cleared, then the panel closes
        const menu = activePanel.panel.querySelector('.nbd-menu')
        if (menu && menu.close) {
          e.stopPropagation()
          e.preventDefault()
          menu.close(true)
          return
        }
        const t = e.target
        if (t && t.matches && t.matches('input[type="search"]') && t.value) {
          e.stopPropagation()
          e.preventDefault()
          t.value = ''
          t.dispatchEvent(new Event('input', { bubbles: true }))
          return
        }
        e.stopPropagation()
        e.preventDefault()
        closePanel()
      }
    }

    // two-step confirmation for destructive buttons
    function armOrRun(b, fn, armedText = 'Click again to confirm') {
      if (b.classList.contains('is-armed')) {
        b.classList.remove('is-armed')
        if (b.dataset.orig) b.innerHTML = b.dataset.orig
        fn()
        return
      }
      b.dataset.orig = b.innerHTML
      b.classList.add('is-armed')
      b.textContent = armedText
      setTimeout(() => {
        if (!b.isConnected || !b.classList.contains('is-armed')) return
        b.classList.remove('is-armed')
        b.innerHTML = b.dataset.orig
      }, 3500)
    }

    /* =====================================================================
     * Card controls on listing pages
     * ===================================================================== */
    const cardByKey = new Map() // modKey -> {card, mod}
    let cardList = []
    let lastToggledKey = null

    const isModAnchor = a => {
      const h = a.getAttribute('href') || ''
      return MOD_LINK_RE.test(h) && !/tab=|file_id=|category=/.test(h)
    }
    function findModCards() {
      const out = []
      const seen = new Set()
      const root = document.querySelector('main') || document.body
      const push = (card, a) => {
        if (!card || seen.has(card) || card.closest('nav, header, footer, .nbd-ui')) return
        const titleEl = card.querySelector('[data-e2eid*="title" i], h2, h3, h4')
        // the first link is often the thumbnail, so take the name from a mod link that has text
        const named = [...card.querySelectorAll('a[href]')].find(x => x.href === a.href && norm(x.textContent))
        const mod = parseModFromHref(a.href, norm(titleEl?.textContent || named?.textContent || a.textContent))
        if (!mod) return
        seen.add(card)
        out.push({ card, mod })
      }
      const tiles = root.querySelectorAll('[data-e2eid="mod-tile"]')
      if (tiles.length) {
        for (const t of tiles) {
          const a = [...t.querySelectorAll('a[href]')].find(isModAnchor)
          if (a) push(t, a)
        }
        return out
      }
      // A collection’s Mods tab is a table where mod names are plain text (no links), so rows are
      // found by matching the names the collection data gives us.
      const nameRows = isCollectionModsTab() ? findCollectionRows(root) : []
      const rowSet = new Set()
      for (const r of nameRows) {
        if (seen.has(r.card)) continue
        seen.add(r.card)
        rowSet.add(r.card)
        out.push(r)
      }
      const inNameRow = el => {
        for (let x = el; x && x !== root; x = x.parentElement) if (rowSet.has(x)) return true
        return false
      }
      // Other layouts without standard tiles: find each mod’s own row/card by
      // climbing from its link until the next ancestor would also contain a different mod.
      const anchors = new Map() // anchor -> modKey
      for (const a of root.querySelectorAll('a[href]')) {
        if (!isModAnchor(a) || a.closest('nav, header, footer, .nbd-ui') || inNameRow(a)) continue
        const m = parseModFromHref(a.href)
        if (m) anchors.set(a, modKey(m))
      }
      const firstPerMod = new Map()
      for (const [a, mk] of anchors) if (!firstPerMod.has(mk)) firstPerMod.set(mk, a)
      const known = new Set(out.map(r => modKey(r.mod)))
      for (const [mk, a] of firstPerMod) {
        if (known.has(mk)) continue
        // a row we already decorated for this same mod doesn’t need to be worked out again
        const done = a.closest('.nbd-card')
        const doneMk = done && done.querySelector('.nbd-cardctl')?.dataset.mk
        push(doneMk === mk ? done : cardForAnchor(a, mk, anchors, root), a)
      }
      return out
    }
    function cardForAnchor(a, mk, anchors, root) {
      let el = a
      while (el.parentElement && el.parentElement !== root && el.parentElement !== document.body) {
        const parent = el.parentElement
        if (parent.getBoundingClientRect().height > 520) break // don’t swallow a whole page section
        let other = false
        for (const x of parent.querySelectorAll('a[href]')) {
          const k = anchors.get(x)
          if (k && k !== mk) {
            other = true
            break
          }
        }
        if (other) break
        el = parent
      }
      return el === a ? a.closest('li, tr, article') || a.parentElement : el
    }
    // Rows on a collection’s Mods tab: find each mod name the collection data knows about, then take
    // the table row around it (or climb until the next ancestor would hold another mod’s name).
    function findCollectionRows(root) {
      const data = coll.status === 'ready' && coll.data && !coll.data.error ? coll.data : null
      if (!data) return []
      const byName = new Map()
      for (const f of data.files) {
        const k = norm(f.mod.name).toLowerCase()
        if (k && !byName.has(k)) byName.set(k, f.mod)
      }
      const hits = new Map() // modKey -> {el, mod}
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n.nodeValue
        if (!t || t.length > 400) continue
        const mod = byName.get(norm(t).toLowerCase())
        if (!mod) continue
        const el = n.parentElement
        if (!el || el.closest('.nbd-ui, nav, header, footer, h1, h2, title, script, style')) continue
        const mk = modKey(mod)
        if (!hits.has(mk)) hits.set(mk, { el, mod })
      }
      const owners = [...hits].map(([mk, h]) => [h.el, mk])
      const out = []
      for (const [mk, h] of hits) {
        const row = h.el.closest('tr, [role="row"]') || climbRow(h.el, mk, owners, root)
        out.push({ card: row, mod: { ...h.mod }, nameEl: h.el })
      }
      return out
    }
    function climbRow(el, mk, owners, root) {
      let cur = el
      while (cur.parentElement && cur.parentElement !== root && cur.parentElement !== document.body) {
        const parent = cur.parentElement
        if (parent.getBoundingClientRect().height > 520) break
        if (owners.some(([e, k]) => k !== mk && parent.contains(e))) break
        cur = parent
      }
      return cur
    }
    // Put a row’s control right before the mod name without disturbing the table’s columns:
    // first in the name’s own flex line (so it sits before an "Adult" badge), otherwise inside the name element.
    function placeInline(ctl, nameEl, row) {
      const parent = nameEl.parentElement
      const d = parent ? getComputedStyle(parent).display : ''
      if (parent && parent !== row && /flex/.test(d) && !/grid/.test(d) && parent.children.length <= 4 && !parent.querySelector('a[href], img, button')) parent.prepend(ctl)
      else if (nameEl.closest('a[href]')) nameEl.closest('a[href]').before(ctl)
      else nameEl.prepend(ctl)
    }
    // table rows can’t hold an absolutely positioned overlay, so use their first cell
    const ctlHost = card => (card.tagName === 'TR' ? card.querySelector('td, th') || card : card)
    // mods "Add all on this page" would add: not in the list, not loading, not already tried, not downloaded before
    const pageCandidates = () =>
      cardList.filter(c => {
        const mk = modKey(c.mod)
        return modState(mk) === 'out' && !skipAuto.has(mk) && !(cfg.SkipDownloaded && historyMods.has(mk))
      })
    let prefetching = 0
    function prefetchMod(mk) {
      const e = mk && cardByKey.get(mk)
      if (!e || prefetching >= 2 || fileCache.has(mk)) return
      prefetching++
      resolveModFiles(e.mod)
        .catch(() => {})
        .finally(() => prefetching--)
    }
    const modState = mk => (pending.has(mk) ? 'pending' : bucketCountForMod(mk) ? 'in' : 'out')

    function injectCards() {
      const cards = findModCards()
      cardList = cards
      const live = new Set()
      for (const { card, mod, nameEl } of cards) {
        const mk = modKey(mod)
        live.add(mk)
        const host = ctlHost(card)
        let ctl = nameEl ? card.querySelector('.nbd-cardctl') : host.querySelector(':scope > .nbd-cardctl')
        if (!ctl) {
          if (!nameEl && getComputedStyle(host).position === 'static') host.style.position = 'relative'
          card.classList.add('nbd-card')
          ctl = document.createElement('span')
          ctl.className = `nbd-cardctl nbd-ui${nameEl ? ' is-inline' : ''}`
          ctl.innerHTML = `<label class="nbd-check"><input type="checkbox"><span class="nbd-checkmark">${ICON.check}</span></label><button type="button" class="nbd-files"><span class="nbd-files-ic">${ICON.files}</span><span class="nbd-files-lb">Files</span></button><span class="nbd-done" title="You’ve downloaded files from this mod before">${ICON.check}</span>`
          // start loading the mod’s file list as soon as the pointer reaches the controls,
          // so ticking usually completes instantly
          let hoverT = null
          ctl.addEventListener('pointerenter', () => (hoverT = setTimeout(() => prefetchMod(ctl.dataset.mk), 120)))
          ctl.addEventListener('pointerleave', () => clearTimeout(hoverT))
          ctl.addEventListener('focusin', () => prefetchMod(ctl.dataset.mk))
          const cb = ctl.querySelector('input')
          cb.addEventListener('click', e => {
            e.stopPropagation()
            onCardCheck(ctl, cb.checked, e.shiftKey)
          })
          ctl.addEventListener('click', e => e.stopPropagation()) // never follow the card link
          ctl.querySelector('.nbd-files').addEventListener('click', e => {
            e.preventDefault()
            e.stopPropagation()
            // look up by the key current at click time: React may have recycled this card for another mod
            const entry = cardByKey.get(ctl.dataset.mk)
            if (!entry) return
            const c = collectionFromUrl()
            if (c) openCollectionPicker(c, { mod: entry.mod })
            else openPicker([entry.mod])
          })
          if (nameEl) placeInline(ctl, nameEl, card)
          else host.appendChild(ctl)
        }
        cardByKey.set(mk, { card, mod, ctl })
        syncCard(card, mod, ctl)
      }
      for (const k of [...cardByKey.keys()]) if (!live.has(k)) cardByKey.delete(k)
    }

    function onCardCheck(ctl, checked, shift) {
      const mk = ctl.dataset.mk
      const entry = cardByKey.get(mk)
      if (!entry) return
      let mods = [entry.mod]
      if (shift && lastToggledKey && lastToggledKey !== mk) {
        const keys = cardList.map(c => modKey(c.mod))
        const a = keys.indexOf(lastToggledKey)
        const b = keys.indexOf(mk)
        if (a >= 0 && b >= 0) mods = cardList.slice(Math.min(a, b), Math.max(a, b) + 1).map(c => c.mod)
      }
      lastToggledKey = mk
      if (checked) (isCollectionPage() ? collectionAdd(mods) : quickAdd(mods))
      else removeMods(mods)
      refreshCards()
    }

    function syncCard(card, mod, ctl) {
      ctl = ctl || card.querySelector('.nbd-cardctl')
      if (!ctl) return
      const mk = modKey(mod)
      if (ctl.dataset.mk !== mk) ctl.dataset.mk = mk
      const st = modState(mk)
      const n = bucketCountForMod(mk)
      const done = historyMods.has(mk)
      const cb = ctl.querySelector('input')
      const on = st !== 'out'
      if (cb.checked !== on) cb.checked = on
      const tip = st === 'pending' ? `Adding “${mod.name}”… (untick to cancel)` : st === 'in' ? `In your download list. Untick to remove.` : isCollectionPage() ? `Add the version of “${mod.name}” this collection uses` : `Add “${mod.name}” to your download list`
      if (cb.title !== tip) {
        cb.title = tip
        cb.setAttribute('aria-label', tip)
      }
      if (card.classList.contains('nbd-selected') !== on) card.classList.toggle('nbd-selected', on)
      ctl.classList.toggle('is-pending', st === 'pending')
      const filesBtn = ctl.querySelector('.nbd-files')
      const label = st === 'pending' ? 'Adding…' : n ? plural(n, 'file') : 'Files'
      setText(filesBtn.querySelector('.nbd-files-lb'), label)
      if (filesBtn.dataset.st !== st) {
        filesBtn.dataset.st = st
        filesBtn.querySelector('.nbd-files-ic').innerHTML = st === 'pending' ? '<span class="nbd-spin"></span>' : ICON.files
      }
      const ftip = n ? 'Change which files are in your list' : 'Choose exactly which files to download'
      if (filesBtn.title !== ftip) filesBtn.title = ftip
      if (filesBtn.classList.contains('has') !== !!n) filesBtn.classList.toggle('has', !!n)
      const vis = on || done
      if (ctl.classList.contains('is-on') !== vis) ctl.classList.toggle('is-on', vis)
      if (ctl.classList.contains('is-done') !== done) ctl.classList.toggle('is-done', done)
    }
    function refreshCards() {
      for (const { card, mod, ctl } of cardByKey.values()) syncCard(card, mod, ctl)
    }

    /* =====================================================================
     * Collection page state (prefetched for the bar)
     * ===================================================================== */
    const coll = { key: '', info: null, status: 'idle', data: null }
    function syncCollectionState() {
      const c = collectionFromUrl()
      const key = c ? `${c.slug}@${c.revision || 'latest'}` : ''
      if (key === coll.key) return
      Object.assign(coll, { key, info: c, status: c ? 'loading' : 'idle', data: null })
      if (c) loadCollection(c) // updates coll when it finishes
    }
    function collectionStats(data) {
      const req = data.files.filter(f => !f.file.optional)
      const opt = data.files.length - req.length
      return { req: req.length, opt, sizeKB: req.reduce((t, f) => t + (f.file.sizeKB || 0), 0) }
    }

    /* =====================================================================
     * Bottom bar
     * ===================================================================== */
    let bar = null
    const barF = {}
    let lastActionsHtml = ''
    let lastStatusHtml = ''
    let barHeld = false
    let actionsAt = 0 // when the action buttons last changed
    const releaseBar = () => {
      if (!barHeld) return
      barHeld = false
      setTimeout(updateBar, 0)
    }
    document.addEventListener('pointerup', releaseBar, true)
    document.addEventListener('pointercancel', releaseBar, true)
    function ensureBar() {
      if (bar && document.body.contains(bar)) return bar
      bar = document.createElement('div')
      bar.id = 'nbd-bar'
      bar.className = 'nbd-ui'
      bar.setAttribute('role', 'region')
      bar.setAttribute('aria-label', 'Batch download')
      bar.innerHTML = `
        <div class="nbd-bar-main">
          <div class="nbd-bar-statuswrap" data-f="status"></div>
          <div class="nbd-bar-actions" data-f="actions"></div>
          <div class="nbd-bar-tools">
            <button class="nbd-icon" data-act="help" title="How it works" aria-label="How it works">${ICON.help}</button>
            <button type="button" class="nbd-icon nbd-cb-tool" data-act="cinderbox" title="Cinderbox" aria-label="Cinderbox">${ICON.box}<span>Cinderbox</span></button>
            <button class="nbd-icon" data-act="settings" title="Settings" aria-label="Settings">${ICON.gear}</button>
            <button class="nbd-icon" data-act="collapse" title="Minimise" aria-label="Minimise">${ICON.min}</button>
          </div>
          <div class="nbd-bar-progress" data-f="progress" hidden><div data-f="progressFill"></div></div>
        </div>
        <button class="nbd-pill" data-act="expand" title="Show the batch download bar"><span data-f="pillIcon"></span><span data-f="pill"></span></button>`
      bar.querySelectorAll('[data-f]').forEach(el => (barF[el.dataset.f] = el))
      bar.addEventListener('click', onBarClick)
      // hold re-renders while a button is pressed, or progress ticks can swallow the click
      bar.addEventListener('pointerdown', () => (barHeld = true), true)
      document.body.appendChild(bar)
      lastActionsHtml = lastStatusHtml = ''
      return bar
    }
    const collapseKey = type => ({ mod: 'collapsedMod', collection: 'collapsedCollection' })[type] || 'collapsed'

    function setText(el, v) {
      if (el && el.textContent !== String(v)) el.textContent = String(v)
    }
    function setShown(el, show) {
      if (el && el.hidden === show) el.hidden = !show
    }
    function setDisabled(el, v) {
      if (el && el.disabled !== v) el.disabled = v
    }

    const TITLE_RE = /^\(\d+\/\d+\)\s/
    function setTitleProgress(text) {
      const base = document.title.replace(TITLE_RE, '')
      const want = text ? `(${text}) ${base}` : base
      if (document.title !== want) document.title = want
    }

    const btn = (act, label, kind = 'ghost', icon = '', extra = '') => `<button class="nbd-btn nbd-${kind}" data-act="${act}" ${extra}>${icon}${esc(label)}</button>`

    function runTitle(done, total) {
      if (run.paused) return run.blocked ? 'Paused: Nexus security check' : 'Paused'
      return `${run.mode === 'browser' ? 'Downloading' : run.mode === 'nxm' ? 'Sending' : 'Saving'} ${Math.min(done + 1, total)} of ${total}`
    }
    function runSub() {
      if (run.blocked) return 'Complete the check in a new Nexus tab, then press Resume'
      if (run.note) return run.note
      if (run.paused && run.transfers.size) return `Finishing ${plural(run.transfers.size, 'file')} that already started`
      return transferSummary() || run.current || 'Starting…'
    }
    function doneHint() {
      if (run.mode === 'folder') return `In “${run.dirName}”`
      if (run.mode === 'zip') return run.zipNames.length ? `As ${run.zipNames.length === 1 ? `“${run.zipNames[0]}”` : `${run.zipNames.length} zip files`}` : ''
      if (run.mode === 'nxm') return 'Your mod manager is downloading them'
      return 'Check your browser’s downloads'
    }

    // Same buttons, same order, in the bar and in the list’s run card. Stop (red) comes first so that
    // Pause/Resume, not Stop, ends up where "Download all" was when the bar switches to the running state.
    function runActions() {
      const out = [btn('stop', 'Stop', 'danger', ICON.stop)]
      if (run.blocked) out.push(btn('open-nexus', 'Open Nexus', 'ghost', ICON.link))
      out.push(run.paused ? btn('resume', 'Resume', 'primary', ICON.play) : btn('pause', 'Pause', 'ghost', ICON.pause))
      return out
    }

    function barModel(type) {
      const total = run.items.length
      const done = runDone()
      const n = bucket.size
      const status = { icon: ICON.list, iconCls: '', num: '', title: '', sub: '', act: '' }
      const actions = []

      if (run.active) {
        status.icon = run.paused ? ICON.pause : '<span class="nbd-spin"></span>'
        status.iconCls = run.paused ? 'is-warn' : ''
        status.title = runTitle(done, total)
        status.sub = runSub()
        status.act = 'open-list'
        actions.push(...runActions())
        return { status, actions }
      }

      // what this page offers
      const ctx = []
      let hint = ''
      if (type === 'listing') {
        const cand = pageCandidates().length
        hint = 'Tick the box on any mod to add it here'
        if (cand) ctx.push(btn('add-page', cand === cardList.length ? `Add all ${cand} on this page` : `Add ${cand} more from this page`, 'ghost', ICON.plus, `title="Adds every mod on this page that isn’t in your list yet${cfg.SkipDownloaded ? " (skipping mods you’ve downloaded from before)" : ''}"`))
      } else if (type === 'mod') {
        const m = currentMod()
        const st = m ? modState(modKey(m)) : 'out'
        hint = 'Add this mod, or tick mods on any list of mods'
        if (st === 'pending') ctx.push(btn('noop', 'Adding…', 'ghost', '<span class="nbd-spin"></span>', 'disabled'))
        else if (st === 'in') ctx.push(btn('pick-current', `In your list (${bucketCountForMod(modKey(m))}) · Change`, 'ghost', ICON.check))
        else {
          ctx.push(btn('pick-current', 'Choose files…', 'quiet'))
          ctx.push(btn('add-current', 'Add this mod', n ? 'ghost' : 'primary', ICON.plus))
        }
      } else if (type === 'collection') {
        if (coll.status === 'ready') {
          const s = collectionStats(coll.data)
          hint = `${plural(s.req, 'required file')}${s.opt ? ` + ${s.opt} optional` : ''}${s.sizeKB ? ` · ${fmtSize(s.sizeKB)}` : ''}`
        } else hint = coll.status === 'loading' ? 'Loading the collection’s files…' : 'Pick files from this collection and download them in one go'
        if (cardList.length && !n) hint = 'Tick mods below, or choose from the whole collection'
        ctx.push(btn('pick-collection', 'Choose files from this collection', n ? 'ghost' : 'primary', ICON.stack))
      }

      if (pending.size) {
        status.icon = '<span class="nbd-spin"></span>'
        status.title = `Adding ${plural(pending.size, 'mod')}…`
        status.sub = n ? `${plural(n, 'file')} in your list so far` : type === 'collection' ? 'Using the versions this collection pins' : 'Finding each mod’s main files'
      } else if (otherTabRunning()) {
        status.icon = '<span class="nbd-spin"></span>'
        status.title = 'Downloading in another tab'
        status.sub = n ? `${plural(n, 'file')} left in your list · pause or stop it from that tab` : 'Pause or stop it from that tab'
        status.act = n ? 'open-list' : ''
        actions.push(...ctx)
        return { status, actions }
      } else if (n) {
        const mods = bucketModCount()
        const size = fmtSize(bucketSizeKB())
        status.num = n > 999 ? '999+' : String(n)
        status.title = `${plural(n, 'file')} ready to download`
        status.sub = `from ${plural(mods, 'mod')}${size ? ' · ' + size : ''}`
        status.act = 'open-list'
      } else if (run.items.length && Date.now() - run.finishedAt < 60000 && run.ok) {
        status.icon = ICON.check
        status.iconCls = 'is-ok'
        status.title = run.mode === 'browser' ? `${plural(run.ok, 'download')} started` : run.mode === 'nxm' ? `${plural(run.ok, 'file')} sent` : !run.saved && !run.viaBrowser ? `${plural(run.existed, 'file')} already there` : `${plural(run.ok, 'file')} saved`
        status.sub = run.fail ? `${run.fail} failed · click for details` : doneHint()
        status.act = 'open-list'
      } else {
        status.icon = type === 'listing' ? ICON.box : type === 'collection' ? ICON.stack : ICON.list
        status.title = type === 'collection' ? 'Download this collection' : 'Batch download'
        status.sub = hint || 'Your download list is empty'
      }

      actions.push(...ctx)
      if (n) actions.push(btn('download', `Download all`, 'go', ICON.download))
      return { status, actions }
    }

    function updateBar() {
      const type = getPageType()
      const show = type !== 'other' || bucket.size > 0 || run.active || pending.size > 0
      if (!show) {
        if (bar) bar.hidden = true
        setTitleProgress('')
        return
      }
      ensureBar()
      bar.hidden = false
      bar.classList.toggle('is-collapsed', !!ui[collapseKey(type)])
      bar.classList.toggle('is-running', run.active)

      const { status, actions } = barModel(type)
      const tag = status.act ? 'button' : 'div'
      const statusHtml = `<${tag} class="nbd-bar-status" ${status.act ? `data-act="${status.act}" title="Open your download list" aria-label="Open your download list"` : ''}>
          <span class="nbd-bar-icon ${status.iconCls}">${status.icon}${status.num ? `<span class="nbd-num">${esc(status.num)}</span>` : ''}</span>
          <span class="nbd-bar-text"><span class="nbd-bar-title">${esc(glueLine(status.title))}</span><span class="nbd-bar-sub">${esc(glueLine(status.sub))}</span></span>
          ${status.act ? `<span class="nbd-bar-open">${ICON.up}</span>` : ''}</${tag}>`
      if (statusHtml !== lastStatusHtml && !barHeld) {
        const hadFocus = barF.status.contains(document.activeElement)
        barF.status.innerHTML = statusHtml
        lastStatusHtml = statusHtml
        if (hadFocus) barF.status.querySelector('button')?.focus({ preventScroll: true })
      }
      const actionsHtml = actions.join('')
      if (actionsHtml !== lastActionsHtml && !barHeld) {
        actionsAt = Date.now()
        // keep keyboard focus on the same action across re-renders
        const focused = barF.actions.contains(document.activeElement) ? document.activeElement.dataset.act : null
        barF.actions.innerHTML = actionsHtml
        lastActionsHtml = actionsHtml
        if (focused) barF.actions.querySelector(`[data-act="${focused}"]`)?.focus({ preventScroll: true })
      }

      const total = run.items.length
      const done = runDone()
      setShown(barF.progress, run.active)
      if (run.active) {
        const w = `${Math.round(runProgress() * 100)}%`
        if (barF.progressFill.style.width !== w) barF.progressFill.style.width = w
      }

      // compare a key, not innerHTML: the browser re-serialises SVG, so the strings never match and the spinner would restart
      const pillKey = run.active ? (run.paused ? 'pause' : 'spin') : 'list'
      if (barF.pillIcon.dataset.k !== pillKey) {
        barF.pillIcon.dataset.k = pillKey
        barF.pillIcon.innerHTML = { pause: ICON.pause, spin: '<span class="nbd-spin"></span>', list: ICON.list }[pillKey]
      }
      setText(barF.pill, run.active ? `${done}/${total}` : pending.size ? 'Adding…' : bucket.size ? `${bucket.size} to download` : 'Batch download')
      setTitleProgress(cfg.TitleProgress && run.active ? `${done}/${total}` : '')
    }

    function onBarClick(e) {
      const b = e.target.closest('[data-act]')
      if (!b || b.disabled) return
      // a quick second click on "Download all" must not land on the Stop button that just took its place
      if (b.dataset.act === 'stop' && Date.now() - actionsAt < 450) return
      const type = getPageType()
      switch (b.dataset.act) {
        case 'add-page': {
          quickAdd(pageCandidates().map(c => c.mod))
          refreshCards()
          break
        }
        case 'add-current': {
          const m = currentMod()
          if (m) quickAdd([m])
          break
        }
        case 'pick-current': {
          const m = currentMod()
          if (m) openPicker([m])
          break
        }
        case 'pick-collection': {
          const c = collectionFromUrl()
          if (c) openCollectionPicker(c)
          break
        }
        case 'open-list':
          openList()
          break
        case 'download':
          startRun()
          break
        case 'pause':
          pauseRun()
          break
        case 'resume':
          resumeRun()
          break
        case 'stop':
          stopRun()
          break
        case 'open-nexus':
          window.open(ORIGIN, '_blank')
          break
        case 'help':
          openHelp()
          break
        case 'cinderbox':
          if (e.isTrusted) openCinderbox()
          break
        case 'settings':
          openSettings()
          break
        case 'collapse':
          ui[collapseKey(type)] = true
          saveUi()
          updateBar()
          break
        case 'expand':
          ui[collapseKey(type)] = false
          saveUi()
          updateBar()
          break
      }
    }

    /* =====================================================================
     * File picker. Ticks are a draft until you press the save button.
     *   mode 'mods':       one section per mod, files grouped by category
     *   mode 'collection': the exact files a collection pins, Required / Optional
     * ===================================================================== */
    async function pool(items, n, fn) {
      let i = 0
      await Promise.all(
        Array.from({ length: Math.min(n, items.length) }, async () => {
          while (i < items.length) {
            const idx = i++
            await fn(items[idx], idx)
          }
        })
      )
    }

    function openPicker(mods) {
      const uniq = new Map()
      for (const m of mods || []) if (m) uniq.set(modKey(m), pickMod(m))
      mods = [...uniq.values()]
      if (!mods.length) return
      createPicker({ mode: 'mods', mods })
    }
    function openCollectionPicker(c, { mod = null } = {}) {
      createPicker({ mode: 'collection', coll: c, onlyMod: mod })
    }

    // Requirements that aren't on Nexus (a tool, a site download): only the mod page lists them, so ask the API.
    async function showOffsite(p, mods) {
      const seen = new Set()
      const items = []
      const details = await Promise.all(mods.map(m => modDetails(m).catch(() => null)))
      if (p.closed) return
      details.forEach((d, i) => {
        for (const r of (d && d.requirements) || []) {
          if (r.modId) continue // on Nexus: the files tab already covers it
          const k = (r.url || r.name).toLowerCase()
          if (seen.has(k)) continue
          seen.add(k)
          items.push({ ...r, by: mods[i].name })
        }
      })
      if (!items.length) return
      const box = document.createElement('details')
      box.className = 'nbd-ext'
      box.innerHTML = `<summary>${plural(items.length, 'requirement')} ${items.length === 1 ? 'isn’t' : 'aren’t'} on Nexus and must be downloaded separately</summary><ul>${items
        .map(r => `<li>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a>` : esc(r.name)} <span class="nbd-muted">· for “${esc(r.by)}”${r.notes ? ` · ${esc(r.notes)}` : ''}</span></li>`)
        .join('')}</ul>`
      p.body.prepend(box)
    }

    function rowHtml(key, f, { meta, badges = '', on = false }) {
      const doneTs = dlHistory.get(key)
      return `<label class="nbd-row${on ? ' is-on' : ''}" data-search="${esc((f.file.name + ' ' + f.mod.name).toLowerCase())}">
          <span class="nbd-check"><input type="checkbox" data-key="${esc(key)}" ${on ? 'checked' : ''}><span class="nbd-checkmark">${ICON.check}</span></span>
          <span class="nbd-row-main"><span class="nbd-row-name">${esc(f.file.name)}</span>${meta ? `<span class="nbd-row-meta">${esc(meta)}</span>` : ''}</span>
          ${badges}
          <span class="nbd-badge nbd-badge-ok" data-done-key="${esc(key)}" ${doneTs ? '' : 'hidden'} title="${doneTs ? 'Downloaded ' + esc(relTime(doneTs)) : ''}">${ICON.check}Downloaded</span>
        </label>`
    }

    function createPicker(opts) {
      const isColl = opts.mode === 'collection'
      const mods = opts.mods || []
      const title = opts.title || (isColl ? (opts.onlyMod ? `Choose files: ${opts.onlyMod.name}` : 'Choose files from this collection') : mods.length === 1 ? `Choose files: ${mods[0].name}` : `Choose files from ${plural(mods.length, 'mod')}`)
      const p = openPanel({ kind: 'picker', title, variant: 'dialog', size: 'wide' })
      p.files = new Map() // fileKey -> {mod, gameId, file}
      p.draft = new Set()
      p.loading = 0
      p.confirming = false

      /* ---------- toolbar ---------- */
      p.toolbar.innerHTML = `<label class="nbd-search" ${(isColl && !opts.onlyMod) || mods.length > 1 ? '' : 'hidden'}>${ICON.search}<input type="search" placeholder="${isColl ? 'Search files or mods…' : 'Search files…'}" aria-label="Search files"></label>`
      const searchWrap = p.toolbar.querySelector('.nbd-search')
      const search = p.toolbar.querySelector('input')
      if (searchWrap.hidden) p.toolbar.hidden = true

      const noMatch = document.createElement('div')
      noMatch.className = 'nbd-nomatch'
      noMatch.hidden = true
      noMatch.textContent = 'No files match your search.'

      /* ---------- draft helpers ---------- */
      const diff = () => {
        let added = 0
        let removed = 0
        for (const k of p.files.keys()) {
          const on = p.draft.has(k)
          const inList = bucket.has(k)
          if (on && !inList) added++
          else if (!on && inList) removed++
        }
        return { added, removed }
      }
      const isDirty = () => {
        const d = diff()
        return d.added + d.removed > 0
      }
      const apply = () => {
        const add = []
        const addedFiles = new Map() // modKey -> {mod, files}, for the requirements check
        let removed = 0
        for (const [k, f] of p.files) {
          const on = p.draft.has(k)
          if (on && !bucket.has(k)) {
            add.push(makeEntry(f.mod, f.gameId, f.file))
            const mk = modKey(f.mod)
            if (!addedFiles.has(mk)) addedFiles.set(mk, { mod: f.mod, files: [] })
            addedFiles.get(mk).files.push(f.file)
          } else if (!on && bucket.has(k)) {
            bucket.delete(k)
            removed++
          }
        }
        if (add.length) putEntries(add)
        else if (removed) bucketChanged()
        // collections already list what they need; files picked mod by mod may need more
        if (!isColl && addedFiles.size) {
          for (const { mod, files } of addedFiles.values()) noteRequirements(mod, files)
          if (!addJobs.length && !addWorkers) setTimeout(reportRequirements, 0)
        }
        return { added: add.length, removed }
      }
      const saveAndClose = (andDownload = false) => {
        const tickedKeys = [...p.files.keys()].filter(k => p.draft.has(k))
        const { added, removed } = apply()
        if (isColl && !opts.onlyMod) {
          ui.savedCollections = [opts.coll.slug, ...(ui.savedCollections || []).filter(x => x !== opts.coll.slug)].slice(0, 100)
          saveUi()
        }
        closePanel(true)
        if (andDownload) return startRun(tickedKeys)
        if (added || removed) {
          const parts = []
          if (added) parts.push(`added ${plural(added, 'file')}`)
          if (removed) parts.push(`removed ${plural(removed, 'file')}`)
          const msg = parts.join(' and ')
          toast(`${msg[0].toUpperCase() + msg.slice(1)}. Your list now has ${plural(bucket.size, 'file')}.`, {
            type: 'ok',
            timeout: 5000,
            actions: bucket.size && !run.active ? [{ label: 'Download all', fn: () => startRun() }] : []
          })
        }
      }
      p.beforeClose = () => {
        if (p.confirming || !isDirty()) return true
        p.confirming = true
        renderFooter()
        p.footer.querySelector('[data-act="confirm-save"]')?.focus()
        return false
      }

      /* ---------- footer ---------- */
      const renderFooter = () => {
        if (p.confirming) {
          p.footer.innerHTML = `<span class="nbd-foot-confirm">Keep the changes you made?</span>
            <button class="nbd-btn nbd-ghost" data-act="confirm-discard">Discard</button>
            <button class="nbd-btn nbd-primary" data-act="confirm-save">Save changes</button>`
          return
        }
        const ticked = [...p.files.keys()].filter(k => p.draft.has(k))
        const size = ticked.reduce((t, k) => t + (p.files.get(k).file.sizeKB || 0), 0)
        const { added, removed } = diff()
        let primary = 'Done'
        if (added && !removed) primary = `Add ${plural(added, 'file')} to list`
        else if (removed && !added) primary = `Remove ${plural(removed, 'file')} from list`
        else if (added || removed) primary = 'Save changes'
        const summary = p.loading && !p.files.size ? 'Loading files…' : p.files.size ? `<b>${ticked.length}</b> of ${p.files.size} ticked${size ? ' · ' + fmtSize(size) : ''}` : ''
        const html = `<span class="nbd-foot-summary">${summary}</span><span class="nbd-spacer"></span>
          ${added || removed ? '<button class="nbd-btn nbd-quiet" data-act="cancel">Cancel</button>' : ''}
          <button class="nbd-btn nbd-ghost" data-act="save-dl" ${ticked.length && !run.active ? '' : 'disabled'} title="${run.active ? 'Downloads are already running. Add these to your list and they will be picked up.' : 'Download just the ticked files now (they are added to your list too)'}">${ICON.download}${ticked.length ? `Download ${plural(ticked.length, 'file')}` : 'Download'}</button>
          <button class="nbd-btn nbd-primary" data-act="save">${esc(primary)}</button>`
        // ticking re-renders the footer; skipping identical HTML keeps hover/focus on its buttons
        if (html === p.footerHtml) return
        const focused = p.footer.contains(document.activeElement) ? document.activeElement.dataset.act : null
        p.footer.innerHTML = p.footerHtml = html
        if (focused) p.footer.querySelector(`[data-act="${focused}"]`)?.focus({ preventScroll: true })
      }
      p.footer.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b || b.disabled) return
        switch (b.dataset.act) {
          case 'save':
            return saveAndClose(false)
          case 'save-dl':
            return saveAndClose(true)
          case 'cancel':
          case 'confirm-discard':
            return closePanel(true)
          case 'confirm-save':
            return saveAndClose(false)
        }
      })

      /* ---------- counts / filter ---------- */
      const updateCounts = () => {
        p.body.querySelectorAll('[data-count-for]').forEach(el => {
          const boxes = [...el.closest('[data-group]').querySelectorAll('input[data-key]')]
          if (!boxes.length) return setText(el, '')
          const n = boxes.filter(b => b.checked).length
          setText(el, `${n} of ${boxes.length} ticked`)
          el.classList.toggle('has', n > 0)
        })
        if (!p.confirming) renderFooter()
      }
      const applyFilter = () => {
        const q = search.value.trim().toLowerCase()
        let any = false
        p.body.querySelectorAll('[data-group]').forEach(g => {
          const rows = g.querySelectorAll('.nbd-row')
          const groupMatch = !q || (g.dataset.search || '').includes(q)
          if (!rows.length) {
            g.hidden = !groupMatch
            any = any || groupMatch
            return
          }
          let gv = false
          g.querySelectorAll('[data-cat-block]').forEach(cat => {
            let cv = false
            cat.querySelectorAll('.nbd-row').forEach(r => {
              const show = groupMatch || r.dataset.search.includes(q)
              r.hidden = !show
              cv = cv || show
            })
            cat.hidden = !cv
            gv = gv || cv
          })
          g.hidden = !gv
          any = any || gv
        })
        noMatch.hidden = any || !p.files.size
      }
      search.addEventListener('input', debounce(applyFilter, 80))

      const setBoxes = (boxes, on) => {
        for (const cb of boxes) {
          if (cb.checked !== on) cb.checked = on
          if (on) p.draft.add(cb.dataset.key)
          else p.draft.delete(cb.dataset.key)
          cb.closest('.nbd-row')?.classList.toggle('is-on', on)
        }
        updateCounts()
      }
      p.body.addEventListener('change', e => {
        const cb = e.target
        if (!cb.matches('input[data-key]')) return
        setBoxes([cb], cb.checked)
      })
      p.body.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b) return
        const g = b.closest('[data-group]')
        const visible = root => [...root.querySelectorAll('.nbd-row:not([hidden]) input[data-key]')]
        switch (b.dataset.act) {
          case 'toggle': {
            const c = g.classList.toggle('collapsed')
            b.setAttribute('aria-expanded', String(!c))
            break
          }
          case 'g-all':
            setBoxes(visible(g), true)
            break
          case 'g-none':
            setBoxes([...g.querySelectorAll('input[data-key]')], false)
            break
          case 'retry':
            if (isColl) loadColl(true)
            else {
              const s = sections.find(x => x.sec === g)
              if (s) loadSection(s, true)
            }
            break
          case 'fallback-mods':
            openPicker(findModCards().map(c => c.mod))
            break
        }
      })

      // keep "Downloaded" badges honest if a download finishes while the picker is open
      p.sync = () => {
        p.body.querySelectorAll('[data-done-key]').forEach(b => {
          const hide = !dlHistory.has(b.dataset.doneKey)
          if (b.hidden !== hide) b.hidden = hide
        })
        if (!p.confirming) renderFooter()
      }

      /* ---------- mods mode ---------- */
      const sections = []
      const loadSection = async (s, fresh = false) => {
        const { mod, sec } = s
        const body = sec.querySelector('.nbd-mod-body')
        if (fresh) body.innerHTML = `<div class="nbd-msg"><span class="nbd-spin"></span>Loading files…</div>`
        p.loading++
        renderFooter()
        let result
        try {
          result = await resolveModFiles(mod, { fresh })
        } catch (e) {
          Log.error('resolve failed', mod, e)
          result = { error: 'exception', categories: [] }
        }
        p.loading--
        if (p.closed) return
        const { gameId, categories, error } = result
        if (error) {
          const msg = {
            cloudflare: 'Nexus showed a security check instead of the file list. Open any Nexus page in a new tab, complete the check, then try again.',
            nofiles: 'No downloadable files found. Are you logged in? Adult mods also need adult content enabled in your Nexus settings.',
            network: "Couldn’t reach Nexus.",
            exception: "Couldn’t read this mod’s files."
          }[error]
          body.innerHTML = `<div class="nbd-msg nbd-msg-err">${ICON.alert}<span class="nbd-grow">${esc(msg)}</span><button class="nbd-mini" data-act="retry">${ICON.retry}Try again</button></div>`
          applyFilter()
          renderFooter()
          return
        }
        // initial ticks: what’s already in the list, or the defaults if nothing is.
        // Opened for requirements: what's in the list plus the exact files they name.
        const want = opts.ticks ? opts.ticks.get(modKey(mod)) : null
        const inList = !want && categories.some(c => c.files.some(f => bucket.has(fileKey(mod, f.id))))
        const defaults = new Set(want ? [...want].map(String) : inList ? [] : defaultFilesFor(mod, categories).map(f => String(f.id)))
        let html = ''
        for (const c of categories) {
          if (!c.files.length) continue
          html += `<div data-cat-block><div class="nbd-cat-title">${esc((CATS.find(x => x.id === c.cat) || {}).label || c.name)}</div>`
          for (const f of c.files) {
            const key = fileKey(mod, f.id)
            const item = { mod, gameId, file: { ...f, cat: c.cat } }
            p.files.set(key, item)
            if (want ? bucket.has(key) || defaults.has(String(f.id)) : inList ? bucket.has(key) : defaults.has(String(f.id))) p.draft.add(key)
            const meta = [f.version ? 'v' + f.version : '', fmtSize(f.sizeKB), fmtDate(f.date)].filter(Boolean).join(' · ')
            html += rowHtml(key, item, { meta, on: p.draft.has(key), badges: `<span class="nbd-badge" data-fdl="${esc(f.id)}" hidden></span>` })
          }
          html += `</div>`
        }
        body.innerHTML = html
        if (!searchWrap.hidden || p.files.size > 8) {
          searchWrap.hidden = false
          p.toolbar.hidden = false
        }
        updateCounts()
        applyFilter()
        // download counts: filled in later, never block the list
        if (cfg.ShowDownloadCounts && gameId) {
          statsFor('mods', gameId, mod.modId).then(st => {
            if (st && !p.closed) sec.querySelector('[data-f="mstats"]').innerHTML = `<span class="nbd-badge nbd-badge-accent">${ICON.download}${esc(fmtCount(st.total))} downloads</span>`
          })
          for (const c of categories)
            for (const f of c.files)
              statsFor('files', gameId, f.id).then(st => {
                if (!st || p.closed) return
                const b = sec.querySelector(`[data-fdl="${CSS.escape(String(f.id))}"]`)
                if (b) {
                  b.innerHTML = `${ICON.download}${esc(fmtCount(st.total))}`
                  b.title = `${st.total.toLocaleString()} total downloads`
                  b.hidden = false
                }
              })
        }
      }

      /* ---------- collection mode ---------- */
      const loadColl = async (fresh = false) => {
        p.body.innerHTML = `<div class="nbd-msg"><span class="nbd-spin"></span>Loading the collection’s file list…</div>`
        p.loading++
        renderFooter()
        let data = await loadCollection(opts.coll, { fresh })
        p.loading--
        if (p.closed) return
        if (opts.onlyMod) {
          // one mod from the collection’s Mods tab; without collection data, fall back to its normal files
          const files = data.error ? [] : data.files.filter(f => modKey(f.mod) === modKey(opts.onlyMod))
          if (!files.length) {
            closePanel(true)
            return openPicker([opts.onlyMod])
          }
          data = { ...data, files, external: [] }
        }
        if (data.error) {
          const msg = {
            network: "Couldn’t reach the Nexus API.",
            cloudflare: 'Nexus showed a security check. Open any Nexus page in a new tab, complete the check, then try again.',
            notfound: "Nexus couldn’t find this collection. It may be hidden, deleted, or marked adult (adult collections need you to be logged in with adult content enabled).",
            empty: "This collection doesn’t list any Nexus files.",
            api: "The Nexus API didn’t return this collection’s files."
          }[data.error] || "Couldn’t load the collection."
          const fallback = findModCards().length ? `<button class="nbd-mini" data-act="fallback-mods">${ICON.files}Choose files mod by mod instead</button>` : ''
          p.body.innerHTML = `<div class="nbd-msg nbd-msg-err" data-group>${ICON.alert}<span class="nbd-grow">${esc(msg)}</span><button class="nbd-mini" data-act="retry">${ICON.retry}Try again</button>${fallback}</div>`
          renderFooter()
          return
        }
        p.title.textContent = opts.onlyMod ? `Choose files: ${opts.onlyMod.name}` : `Choose files: ${data.name}`
        const req = data.files.filter(f => !f.file.optional)
        const opt = data.files.filter(f => f.file.optional)
        // first visit: pre-tick required files (minus ones you already have) plus anything already in your list.
        // after you’ve saved from this collection once, show exactly what’s in your list.
        const savedBefore = opts.onlyMod ? data.files.some(f => bucket.has(f.key)) : (ui.savedCollections || []).includes(opts.coll.slug)
        for (const f of data.files) {
          p.files.set(f.key, f)
          const tick = bucket.has(f.key) || (!savedBefore && !f.file.optional && !(cfg.SkipDownloaded && dlHistory.has(f.key)))
          if (tick) p.draft.add(f.key)
        }
        const totalKB = req.reduce((t, f) => t + (f.file.sizeKB || 0), 0)
        const skipped = !savedBefore && cfg.SkipDownloaded ? req.filter(f => dlHistory.has(f.key) && !bucket.has(f.key)).length : 0
        const section = (id, label, list, hint) =>
          list.length
            ? `<section class="nbd-sec" data-group data-search="">
              <div class="nbd-sec-head"><h4>${esc(label)} <span class="nbd-sec-n">(${list.length})</span></h4>
                <span class="nbd-count" data-count-for="${id}"></span>
                <button class="nbd-mini" data-act="g-all">Tick all</button><button class="nbd-mini" data-act="g-none">Untick all</button></div>
              ${hint ? `<div class="nbd-sec-hint">${esc(hint)}</div>` : ''}
              <div data-cat-block>${list
                .map(f => rowHtml(f.key, f, { on: p.draft.has(f.key), meta: [f.mod.name, f.file.version ? 'v' + f.file.version : '', fmtSize(f.file.sizeKB)].filter(Boolean).join(' · ') }))
                .join('')}</div></section>`
            : ''
        const ext = data.external.length
          ? `<details class="nbd-ext"><summary>${plural(data.external.length, 'item')} ${data.external.length === 1 ? "isn’t" : "aren’t"} hosted on Nexus and must be downloaded separately</summary><ul>${data.external
              .map(r => `<li>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.name)}</a>` : esc(r.name)}${r.optional ? ' <span class="nbd-badge nbd-badge-opt">Optional</span>' : ''}</li>`)
              .join('')}</ul></details>`
          : ''
        p.body.innerHTML = `
          <div class="nbd-coll-head"><span class="nbd-bar-icon">${ICON.stack}</span><div class="nbd-grow"><b>${esc(data.name)}</b>
            <div class="nbd-sub">${data.revision ? `Revision ${esc(data.revision)} · ` : ''}${plural(req.length, 'required file')}${opt.length ? ` · ${opt.length} optional` : ''}${totalKB ? ` · ${fmtSize(totalKB)} required` : ''}</div></div></div>
          ${skipped ? `<div class="nbd-note nbd-note-top">${plural(skipped, 'required file')} you’ve downloaded before ${skipped === 1 ? 'is' : 'are'} left unticked.</div>` : ''}
          ${ext}
          ${section('req', 'Required', req, '')}
          ${section('opt', 'Optional', opt, 'Extras the curator marked as optional. Tick the ones you want.')}`
        p.body.appendChild(noMatch)
        updateCounts()
        applyFilter()
      }

      /* ---------- build ---------- */
      if (isColl) loadColl()
      else {
        for (const mod of mods) {
          const sec = document.createElement('section')
          sec.className = 'nbd-mod'
          sec.dataset.group = ''
          sec.dataset.search = mod.name.toLowerCase()
          const multi = mods.length > 1
          sec.innerHTML = `
            <header class="nbd-mod-head ${multi ? 'has-toggle' : ''}">
              ${multi ? `<button class="nbd-icon nbd-collapse" data-act="toggle" aria-expanded="true" aria-label="Collapse" title="Collapse">${ICON.chev}</button>` : ''}
              <div class="nbd-mod-title"><a href="${esc(mod.baseUrl)}" target="_blank" rel="noopener" title="Open the mod page in a new tab">${esc(mod.name)}</a>
                <div class="nbd-sub"><span>${esc(mod.gameDomain)} · #${esc(mod.modId)}</span><span data-f="mstats"></span></div></div>
              <span class="nbd-count" data-count-for="${esc(modKey(mod))}"></span>
              <button class="nbd-mini" data-act="g-all">All</button>
              <button class="nbd-mini" data-act="g-none">None</button>
            </header>
            ${opts.notes && opts.notes.get(modKey(mod)) ? `<div class="nbd-req-note">${esc(opts.notes.get(modKey(mod)))}</div>` : ''}
            <div class="nbd-mod-body"><div class="nbd-msg"><span class="nbd-spin"></span>Loading files…</div></div>`
          p.body.appendChild(sec)
          sections.push({ mod, sec })
        }
        p.body.appendChild(noMatch)
        if (opts.offsite && opts.offsite.length) showOffsite(p, opts.offsite)
        pool(sections, clamp(cfg.FetchConcurrency, 1, 4), async (s, idx) => {
          if (p.closed) return
          const cached = fileCache.has(modKey(s.mod))
          await loadSection(s)
          if (!cached && idx < sections.length - 1 && !p.closed) await sleep(cfg.FetchDelay)
        })
      }
      renderFooter()
      setTimeout(() => {
        if (!p.closed && !searchWrap.hidden) search.focus({ preventScroll: true })
      }, 60)
    }

    /* =====================================================================
     * First download: where should the files go?
     * ===================================================================== */
    function saveModeChoices() {
      return [
        FOLDER_OK && {
          mode: 'folder',
          icon: ICON.folder,
          title: 'Into a folder you choose',
          tag: 'Recommended',
          text: 'Pick a folder once and every file is saved straight into it. No Save dialogs, several files download at once, and files already in that folder are skipped.'
        },
        {
          mode: 'zip',
          icon: ICON.zip,
          title: 'Into one zip file',
          text: `Files are collected as they download and saved as a single .zip at the end, so you get one Save dialog at most. Batches over ${fmtSize(cfg.ZipPartMB * 1024)} are split into parts. Uses memory while it works.`
        },
        {
          mode: 'browser',
          icon: ICON.download,
          title: 'Through your browser’s downloads',
          text: 'One normal download per file. If your browser is set to ask where to save each file, you get a dialog for every one.'
        },
        {
          mode: 'nxm',
          icon: ICON.stack,
          title: 'Send to my mod manager',
          text: 'Each file goes to Vortex or Mod Organizer 2, as if you pressed “Mod manager download”. Your manager must be set to handle Nexus links. Your browser asks once whether Nexus may open it.'
        }
      ].filter(Boolean)
    }
    function openSaveChoice(keys, opts = {}) {
      const p = openPanel({ kind: 'choice', title: 'Where should your files go?', variant: 'dialog', size: 'narrow' })
      p.body.innerHTML = `<div class="nbd-choices">${saveModeChoices()
        .map(
          c => `<button type="button" class="nbd-choice" data-mode="${c.mode}"><span class="nbd-bar-icon">${c.icon}</span><span class="nbd-grow">
            <span class="nbd-choice-title">${esc(c.title)}${c.tag ? `<span class="nbd-badge nbd-badge-accent">${esc(c.tag)}</span>` : ''}</span>
            <span class="nbd-choice-text">${esc(c.text)}</span></span></button>`
        )
        .join('')}</div><div class="nbd-field-hint nbd-choice-foot">Your choice is remembered. You can change it any time in Settings.</div>`
      p.body.addEventListener('click', e => {
        const b = e.target.closest('[data-mode]')
        if (!b) return
        cfg.SaveMode = b.dataset.mode
        saveConfig()
        closePanel(true)
        startRun(keys, { ...opts, force: true }) // same click, so the folder prompt is allowed to open
      })
      requestAnimationFrame(() => {
        if (!p.closed) p.body.querySelector('.nbd-choice')?.focus({ preventScroll: true })
      })
    }

    /* =====================================================================
     * Download list (single panel: progress + files + what’s done)
     * ===================================================================== */
    const ST_ICON = { queued: ICON.circle, resolving: '<span class="nbd-spin"></span>', downloading: '<span class="nbd-spin"></span>', started: ICON.check, saved: ICON.check, failed: ICON.alert, skipped: ICON.dash, cancelled: ICON.dash }
    const ST_LABEL = { queued: 'Waiting', resolving: 'Getting the download link…', downloading: 'Downloading…', started: 'Download started', saved: 'Saved', failed: 'Failed', skipped: 'Skipped', cancelled: 'Not downloaded' }
    const LIVE_ST = new Set(['queued', 'resolving', 'downloading'])

    function openList() {
      const p = openPanel({ kind: 'list', title: 'Download list', variant: 'drawer' })
      p.filter = ''
      p.editing = new Map() // modKey -> {mod, pos}: mods whose file list is expanded inline
      p.fileData = new Map() // modKey -> {status, gameId, categories, error}
      p.fileIndex = new Map() // fileKey -> {mod, gameId, file} for inline checkboxes
      p.toolbar.innerHTML = `<label class="nbd-search">${ICON.search}<input type="search" placeholder="Search your list…" aria-label="Search your list"></label>`
      const input = p.toolbar.querySelector('input')
      input.addEventListener(
        'input',
        debounce(() => {
          p.filter = input.value.trim().toLowerCase()
          renderListBody(p)
        }, 80)
      )
      p.footer.innerHTML = `<button class="nbd-btn nbd-danger" data-act="empty" title="Remove every file from your list">${ICON.trash}Empty list</button>
        <button class="nbd-icon" data-act="more" title="More" aria-label="More list actions" aria-haspopup="menu" aria-expanded="false">${ICON.more}</button>
        <span class="nbd-spacer"></span><span class="nbd-foot-summary" data-f="sum"></span>
        <button class="nbd-btn nbd-go" data-act="download">${ICON.download}Download all</button>`
      p.body.addEventListener('click', e => onListClick(e, p))
      p.footer.addEventListener('click', e => onListClick(e, p))
      // pointing at "Change files" starts loading that mod’s file list, so it usually opens instantly
      p.body.addEventListener('pointerover', e => {
        const b = e.target.closest && e.target.closest('[data-act="edit-mod"]')
        if (!b || fileCache.has(b.dataset.mk)) return
        for (const x of bucket.values())
          if (modKey(x.mod) === b.dataset.mk) {
            resolveModFiles(x.mod).catch(() => {})
            break
          }
      })
      // inline file checkboxes: ticking applies to the list straight away
      p.body.addEventListener('change', e => {
        const cb = e.target
        if (cb.matches && cb.matches('input[data-tidy-key]')) return onTidyTick(p, cb)
        if (!cb.matches || !cb.matches('input[data-key]')) return
        const key = cb.dataset.key
        cb.closest('.nbd-row')?.classList.toggle('is-on', cb.checked)
        if (cb.checked) {
          const it = p.fileIndex.get(key)
          if (it) addToBucket(it.mod, it.gameId, it.file)
        } else removeFromBucket(key)
      })
      renderList()
    }

    function renderList() {
      const p = activePanel
      if (!p || p.kind !== 'list') return
      if (p.pointerDown) return void (p.deferred = renderList)
      p.toolbar.hidden = bucket.size <= 10 && !p.filter
      renderListBody(p)
      // nothing to act on: no greyed-out footer, just the empty state
      if (p.footer.hidden !== !bucket.size) p.footer.hidden = !bucket.size
      const sum = p.footer.querySelector('[data-f="sum"]')
      const sumHtml = bucket.size ? `<b>${plural(bucket.size, 'file')}</b>${bucketSizeKB() ? ' · ' + fmtSize(bucketSizeKB()) : ''}` : ''
      if (sum.innerHTML !== sumHtml) sum.innerHTML = sumHtml
      setDisabled(p.footer.querySelector('[data-act="empty"]'), !bucket.size)
      const dl = p.footer.querySelector('[data-act="download"]')
      setShown(dl, !run.active)
      setDisabled(dl, !bucket.size)
    }

    function runCardHtml() {
      if (!run.items.length) return ''
      const total = run.items.length
      const done = runDone()
      let left = 0
      for (const i of run.items) if (LIVE_ST.has(i.status)) left++
      const pct = Math.round(runProgress() * 100)
      const title = run.active ? runTitle(done, total) : run.fatal ? 'Stopped' : run.cancel ? 'Stopped' : 'Finished'
      const doneNote =
        run.mode === 'folder'
          ? `Saved in “${run.dirName}”${run.catalogSaved ? ', with Mods.html to browse them' : ''}.`
          : run.mode === 'zip'
            ? run.zipNames.length
              ? `Saved as ${run.zipNames.map(n => `“${n}”`).join(', ')}.`
              : ''
            : run.mode === 'nxm'
              ? 'Your mod manager is downloading the files.'
              : 'Your browser is saving the files.'
      const note = run.active ? (run.blocked ? '' : run.note) : run.fatal ? humanError(run.fatal) : run.fail ? 'Failed files stay in your list so you can retry them.' : doneNote
      const cur = run.active && !run.blocked ? transferSummary() || run.current : ''
      const failedInList = run.items.some(i => i.status === 'failed' && bucket.has(i.key))
      let actions = ''
      if (run.active) {
        actions += runActions().join('')
      } else {
        if (run.fatal === 'folder-lost') actions += btn('repick', 'Choose a folder', 'primary', ICON.folder)
        else if (failedInList) actions += btn('retry', 'Retry failed', 'primary', ICON.retry)
        actions += btn('dismiss', 'Dismiss', 'quiet')
      }
      return `<div class="nbd-runcard">
          <div class="nbd-runcard-top"><b>${esc(title)}</b><span class="nbd-muted">${pct}%</span></div>
          ${cur ? `<div class="nbd-runcard-cur">${esc(cur)}</div>` : ''}
          <div class="nbd-progress"><div style="width:${pct}%"></div></div>
          <div class="nbd-runcard-stats"><span><b>${run.ok}</b> ${run.mode === 'browser' ? 'started' : run.mode === 'nxm' ? 'sent' : 'saved'}</span><span><b>${run.fail}</b> failed</span><span><b>${left}</b> left</span></div>
          ${note ? `<div class="nbd-field-hint nbd-runcard-note">${esc(note)}</div>` : ''}
          <div class="nbd-runcard-actions">${actions}</div></div>`
    }
    // progress ticks only touch the run card, not the whole list
    function patchRunCard(p) {
      if (p.pointerDown) return void (p.deferred = p.deferred || (() => patchRunCard(p)))
      const old = p.body.querySelector('.nbd-runcard')
      if (!old) return renderList()
      const html = runCardHtml()
      if (html === p.runCardHtml) return
      p.runCardHtml = html
      const focused = old.contains(document.activeElement) ? document.activeElement.dataset.act : null
      const tmp = document.createElement('div')
      tmp.innerHTML = html
      old.replaceWith(tmp.firstElementChild)
      if (focused) p.body.querySelector(`.nbd-runcard [data-act="${focused}"]`)?.focus({ preventScroll: true })
    }

    function itemHtml(k, e, { single }) {
      const it = runStatusOf(k)
      const showSt = it && ((run.active && LIVE_ST.has(it.status)) || it.status === 'failed')
      const meta = [single ? e.mod.name : '', e.file.version ? 'v' + e.file.version : '', fmtSize(e.file.sizeKB), catLabel(e.file.cat), e.file.optional ? 'Optional' : ''].filter(Boolean).join(' · ')
      const doneTs = dlHistory.get(k)
      const collBadge = e.file.fromCollection ? `<span class="nbd-badge nbd-badge-coll" title="The exact version “${esc(e.file.fromCollection)}” uses">${ICON.stack}Collection</span>` : ''
      return `<div class="nbd-item${it && it.status === 'failed' ? ' is-failed' : ''}" data-key="${esc(k)}">
          ${showSt ? `<span class="nbd-st nbd-st-${it.status}" title="${esc(ST_LABEL[it.status])}">${ST_ICON[it.status]}</span>` : ''}
          <span class="nbd-row-main"><span class="nbd-row-name">${esc(e.file.name)}</span><span class="nbd-row-meta">${esc(meta)}</span>
            ${it && it.status === 'failed' && it.error ? `<span class="nbd-item-err">${esc(it.error)}</span>` : ''}</span>
          ${collBadge}
          ${doneTs && !showSt ? `<span class="nbd-badge nbd-badge-ok" title="Downloaded ${esc(relTime(doneTs))}">${ICON.check}Downloaded</span>` : ''}
          <button class="nbd-icon nbd-icon-danger" data-act="remove-file" title="Remove from list" aria-label="Remove ${esc(e.file.name)}">${ICON.x}</button>
          ${single ? `<button class="nbd-icon" data-act="edit-mod" data-mk="${esc(modKey(e.mod))}" title="Choose other files from this mod" aria-label="Change files">${ICON.edit}</button>` : ''}</div>`
    }

    // A mod expanded inline: every file it has, ticked if it’s in the list.
    function editGroupHtml(p, mk, g) {
      const fd = p.fileData.get(mk)
      const inList = g.items.length
      const size = g.items.reduce((t, [, e]) => t + (e.file.sizeKB || 0), 0)
      let total = 0
      let rows = ''
      if (!fd || fd.status === 'loading') rows = `<div class="nbd-msg"><span class="nbd-spin"></span>Loading this mod’s files…</div>`
      else if (fd.status === 'error') {
        const msg = { cloudflare: 'Nexus showed a security check. Complete it in a new tab, then try again.', nofiles: 'No downloadable files found. Are you logged in?', network: "Couldn’t reach Nexus." }[fd.error] || "Couldn’t load this mod’s files."
        rows = `<div class="nbd-msg nbd-msg-err">${ICON.alert}<span class="nbd-grow">${esc(msg)}</span><button class="nbd-mini" data-act="edit-retry" data-mk="${esc(mk)}">${ICON.retry}Try again</button></div>`
      } else {
        const shown = new Set()
        for (const c of fd.categories) {
          if (!c.files.length) continue
          rows += `<div class="nbd-cat-title">${esc((CATS.find(x => x.id === c.cat) || {}).label || c.name)}</div>`
          for (const f of c.files) {
            const key = fileKey(g.mod, f.id)
            const item = { mod: g.mod, gameId: fd.gameId, file: { ...f, cat: c.cat } }
            p.fileIndex.set(key, item)
            shown.add(key)
            total++
            const meta = [f.version ? 'v' + f.version : '', fmtSize(f.sizeKB), fmtDate(f.date)].filter(Boolean).join(' · ')
            const picked = bucket.get(key)?.file.fromCollection
            if (picked) item.file.fromCollection = picked
            rows += rowHtml(key, item, { meta, on: bucket.has(key), badges: picked ? `<span class="nbd-badge nbd-badge-coll" title="The version “${esc(picked)}” uses">${ICON.stack}Collection’s pick</span>` : '' })
          }
        }
        // files in the list that the files tab doesn’t show (e.g. an older version a collection pinned)
        const extra = g.items.filter(([k]) => !shown.has(k))
        if (extra.length) {
          const collName = extra.find(([, e]) => e.file.fromCollection)?.[1].file.fromCollection
          rows += collName
            ? `<div class="nbd-cat-title">Version “${esc(collName)}” uses</div><div class="nbd-sec-hint nbd-edit-hint">The collection was built with this exact file, which is older than the mod’s current files above. That’s why the main file isn’t ticked: ticking it would download a different version.</div>`
            : `<div class="nbd-cat-title">Other versions in your list</div>`
          for (const [k, e] of extra) {
            p.fileIndex.set(k, e)
            total++
            const badge = e.file.fromCollection ? `<span class="nbd-badge nbd-badge-coll">${ICON.stack}Collection’s pick</span>` : ''
            rows += rowHtml(k, e, { meta: [e.file.version ? 'v' + e.file.version : '', fmtSize(e.file.sizeKB), catLabel(e.file.cat)].filter(Boolean).join(' · '), on: bucket.has(k), badges: badge })
          }
        }
      }
      const sub = fd && fd.status === 'ready' ? `${inList} of ${plural(total, 'file')} in your list${size ? ' · ' + fmtSize(size) : ''}` : `${plural(inList, 'file')} in your list`
      return `<section class="nbd-group is-editing" data-mk="${esc(mk)}">
          <div class="nbd-group-head"><div class="nbd-mod-title"><a href="${esc(g.mod.baseUrl)}" target="_blank" rel="noopener">${esc(g.mod.name)}</a>
            <div class="nbd-sub">${esc(sub)}</div></div>
            <button class="nbd-mini nbd-mini-on" data-act="edit-done" data-mk="${esc(mk)}">${ICON.up}Done</button></div>
          <div class="nbd-edit-body">${rows}</div></section>`
    }

    function startEdit(p, mk) {
      let mod = null
      for (const e of bucket.values())
        if (modKey(e.mod) === mk) {
          mod = e.mod
          break
        }
      if (!mod) return
      const order = []
      const seenMods = new Set()
      for (const k of bucket.keys()) {
        const m = modKeyOfFileKey(k)
        if (!seenMods.has(m)) {
          seenMods.add(m)
          order.push(m)
        }
      }
      p.editing.set(mk, { mod, pos: Math.max(0, order.indexOf(mk)) })
      p.scrollTo = mk
      const fd = p.fileData.get(mk)
      if (!fd || fd.status === 'error') loadEditFiles(p, mk, mod, fd && fd.status === 'error')
      renderList()
    }
    async function loadEditFiles(p, mk, mod, fresh = false) {
      p.fileData.set(mk, { status: 'loading' })
      let r
      try {
        r = await resolveModFiles(mod, { fresh })
      } catch {
        r = { error: 'exception' }
      }
      if (p.closed) return
      p.fileData.set(mk, r.error ? { status: 'error', error: r.error } : { status: 'ready', gameId: r.gameId, categories: r.categories })
      p.scrollTo = mk
      renderList()
    }

    function renderListBody(p) {
      const scroll = p.body.scrollTop
      // remember focus so ticking with the keyboard doesn’t lose your place
      const a = document.activeElement
      let refocus = null
      if (a && p.body.contains(a)) {
        if (a.matches('input[data-key]')) refocus = `input[data-key="${CSS.escape(a.dataset.key)}"]`
        else if (a.dataset.act && a.dataset.mk) refocus = `[data-act="${CSS.escape(a.dataset.act)}"][data-mk="${CSS.escape(a.dataset.mk)}"]`
        else if (a.dataset.act && a.closest('.nbd-runcard')) refocus = `.nbd-runcard [data-act="${CSS.escape(a.dataset.act)}"]`
      }
      const q = p.filter
      p.runCardHtml = runCardHtml()
      let html = p.runCardHtml
      if (!bucket.size && !run.items.length && !p.editing.size) {
        html += `<div class="nbd-empty-state">${ICON.list}<p><b>Your download list is empty</b></p><p>Add mods and files here, then download them all with one click.</p>${stepsHtml()}<p class="nbd-empty-alt">Have a saved list or a few links? <button class="nbd-link" data-act="import">Add from a file or links</button></p></div>`
      } else if (!bucket.size && !p.editing.size) {
        html += `<div class="nbd-empty-state nbd-empty-compact"><p><b>Nothing left in your list</b></p><p>Tick more mods to add them, or <button class="nbd-link" data-act="import">add from a file or links</button>.</p></div>`
      } else {
        const red = run.active || p.editing.size ? null : redundantFiles()
        if (red && red.size) html += tidyHtml(p, red)
        else p.tidyOpen = false
        const order = []
        const groups = new Map()
        for (const [k, e] of bucket) {
          const mk = modKeyOfFileKey(k)
          let g = groups.get(mk)
          if (!g) {
            g = { mod: e.mod, items: [] }
            groups.set(mk, g)
            order.push(mk)
          }
          g.items.push([k, e])
        }
        // a mod being edited stays put even if you untick all of its files
        for (const [mk, ed] of p.editing)
          if (!groups.has(mk)) {
            groups.set(mk, { mod: ed.mod, items: [] })
            order.splice(Math.min(ed.pos, order.length), 0, mk)
          }
        let shownAny = false
        const parts = []
        for (const mk of order) {
          const g = groups.get(mk)
          if (p.editing.has(mk)) {
            parts.push(editGroupHtml(p, mk, g))
            shownAny = true
            continue
          }
          const items = q ? g.items.filter(([, e]) => (e.file.name + ' ' + e.mod.name).toLowerCase().includes(q)) : g.items
          if (!items.length) continue
          shownAny = true
          if (g.items.length === 1) {
            const [k, e] = items[0]
            parts.push(`<section class="nbd-group is-single" data-mk="${esc(mk)}">${itemHtml(k, e, { single: true })}</section>`)
            continue
          }
          const size = g.items.reduce((t, [, e]) => t + (e.file.sizeKB || 0), 0)
          parts.push(`<section class="nbd-group" data-mk="${esc(mk)}">
            <div class="nbd-group-head"><div class="nbd-mod-title"><a href="${esc(g.mod.baseUrl)}" target="_blank" rel="noopener">${esc(g.mod.name)}</a>
              <div class="nbd-sub">${plural(g.items.length, 'file')}${size ? ' · ' + fmtSize(size) : ''}</div></div>
              <button class="nbd-mini nbd-mini-danger" data-act="remove-mod" data-mk="${esc(mk)}">Remove</button>
              <button class="nbd-mini" data-act="edit-mod" data-mk="${esc(mk)}" title="Show all of this mod’s files and tick the ones you want">${ICON.chev}Change files</button></div>
            ${items.map(([k, e]) => itemHtml(k, e, { single: false })).join('')}</section>`)
        }
        html += parts.join('')
        if (!shownAny && q) html += `<div class="nbd-nomatch">Nothing in your list matches “${esc(q)}”.</div>`
      }
      const finished = run.items.filter(i => (i.status === 'started' || i.status === 'saved') && !bucket.has(i.key))
      if (finished.length) {
        html += `<details class="nbd-done-sec" ${p.doneOpen ? 'open' : ''}><summary>${run.mode === 'browser' ? 'Started' : run.mode === 'nxm' ? 'Sent' : 'Done'} this session (${finished.length})</summary>${finished
          .map(i => {
            const meta = [i.entry.mod.name, i.savedAs && i.savedAs !== i.entry.file.name ? i.savedAs : '', i.note].filter(Boolean).join(' · ')
            return `<div class="nbd-item"><span class="nbd-st nbd-st-${i.status}">${ICON.check}</span><span class="nbd-row-main"><span class="nbd-row-name">${esc(i.entry.file.name)}</span><span class="nbd-row-meta">${esc(meta)}</span></span></div>`
          })
          .join('')}</details>`
      }
      p.body.innerHTML = html
      const det = p.body.querySelector('.nbd-done-sec')
      if (det) det.addEventListener('toggle', () => (p.doneOpen = det.open))
      p.body.scrollTop = scroll
      if (refocus) p.body.querySelector(refocus)?.focus({ preventScroll: true })
      if (p.scrollTo) {
        const sec = p.body.querySelector(`.nbd-group[data-mk="${CSS.escape(p.scrollTo)}"]`)
        if (sec) sec.scrollIntoView({ block: 'nearest' })
        if (p.fileData.get(p.scrollTo)?.status !== 'loading') p.scrollTo = null
      }
    }

    function onListClick(e, p) {
      const b = e.target.closest('[data-act]')
      if (!b || b.disabled) return
      switch (b.dataset.act) {
        case 'remove-file': {
          // the next row slides under the cursor after a removal, so a quick double click must not remove it too
          if (Date.now() - (p.removedAt || 0) < 500) return
          p.removedAt = Date.now()
          const key = b.closest('[data-key]').dataset.key
          const entry = bucket.get(key)
          removeFromBucket(key)
          if (entry) toast(`Removed “${entry.file.name}” from your list.`, { timeout: 6000, group: 'undo', actions: [{ label: 'Undo', fn: () => putEntries([entry]) }] })
          break
        }
        case 'remove-mod': {
          if (Date.now() - (p.removedAt || 0) < 500) return
          p.removedAt = Date.now()
          const e0 = [...bucket.values()].find(x => modKey(x.mod) === b.dataset.mk)
          if (e0) removeMods([e0.mod])
          break
        }
        case 'edit-mod':
          startEdit(p, b.dataset.mk)
          break
        case 'edit-done':
          p.editing.delete(b.dataset.mk)
          renderList()
          break
        case 'edit-retry': {
          const ed = p.editing.get(b.dataset.mk)
          if (ed) loadEditFiles(p, b.dataset.mk, ed.mod, true)
          renderList()
          break
        }
        case 'more':
          toggleMenu(p, b, [
            { label: 'Open Cinderbox', icon: ICON.box, fn: () => openCinderbox() },
            {
              label: 'Copy as text',
              icon: ICON.copy,
              fn: () => {
                copyText(bucketAsText())
                toast(`Copied ${plural(bucket.size, 'file')} (names and links) to the clipboard.`, { type: 'ok', timeout: 3000 })
              }
            },
            { label: 'Save to a file', icon: ICON.download, fn: exportList },
            { label: 'Add from a file or links…', icon: ICON.upload, fn: () => openImport({ back: openList }) }
          ])
          break
        case 'import':
          openImport({ back: openList })
          break
        case 'tidy-open':
          p.tidyOpen = true
          p.tidyDraft = null
          renderList()
          p.body.querySelector('.nbd-tidy input')?.focus({ preventScroll: true })
          break
        case 'tidy-keep': {
          const red = redundantFiles()
          for (const k of red.keys()) tidyDismissed.add(k)
          p.tidyOpen = false
          renderList()
          toast(`Kept ${red.size === 1 ? 'it' : `all ${red.size}`}. ${red.size === 1 ? 'It' : 'They'} won’t be suggested again until you reload the page.`, { timeout: 3500 })
          break
        }
        case 'tidy-remove': {
          const red = redundantFiles()
          const keys = [...red.keys()].filter(k => p.tidyDraft && p.tidyDraft.has(k))
          if (!keys.length) break
          const removed = keys.map(k => bucket.get(k)).filter(Boolean)
          for (const k of red.keys()) if (!keys.includes(k)) tidyDismissed.add(k) // unticked = keep
          for (const k of keys) bucket.delete(k)
          p.tidyOpen = false
          bucketChanged()
          toast(removed.length === 1 ? `Removed “${removed[0].file.name}” from your list.` : `Removed ${plural(removed.length, 'file')} from your list.`, { timeout: 6000, group: 'undo', actions: [{ label: 'Undo', fn: () => putEntries(removed) }] })
          break
        }
        case 'empty':
          armOrRun(
            b,
            () => {
              const all = [...bucket.values()]
              p.editing.clear()
              emptyBucket()
              toast(`Emptied your list (${plural(all.length, 'file')}).`, { timeout: 6000, group: 'undo', actions: [{ label: 'Undo', fn: () => putEntries(all) }] })
            },
            'Click again to empty'
          )
          break
        case 'download':
          startRun()
          break
        case 'pause':
          pauseRun()
          break
        case 'resume':
          resumeRun()
          break
        case 'stop':
          stopRun()
          break
        case 'retry':
          retryFailed()
          break
        case 'repick':
          startRun(undefined, { force: true, repick: true })
          break
        case 'dismiss':
          clearRunHistory()
          break
        case 'open-nexus':
          window.open(ORIGIN, '_blank')
          break
        case 'help':
          openHelp()
          break
      }
    }

    function bucketAsText() {
      const groups = new Map()
      for (const e of bucket.values()) {
        const mk = modKey(e.mod)
        if (!groups.has(mk)) groups.set(mk, { mod: e.mod, files: [] })
        groups.get(mk).files.push(e.file)
      }
      const lines = []
      for (const { mod, files } of groups.values()) {
        lines.push(`${mod.name}  (${mod.baseUrl})`)
        for (const f of files) lines.push(`  - ${f.name}${f.version ? ' v' + f.version : ''}${f.sizeKB ? ' [' + fmtSize(f.sizeKB) + ']' : ''}  ${mod.baseUrl}?tab=files&file_id=${f.id}`)
      }
      return lines.join('\n')
    }
    function copyText(t) {
      if (typeof GM_setClipboard === 'function') GM_setClipboard(t)
      else navigator.clipboard?.writeText(t).catch(() => {})
    }

    // A small menu above its button, inside the panel. Closes on a pick, a click elsewhere, or Escape.
    function toggleMenu(p, btn, items) {
      const open = p.panel.querySelector('.nbd-menu')
      if (open) return open.close(false)
      const m = document.createElement('div')
      m.className = 'nbd-menu'
      m.setAttribute('role', 'menu')
      m.innerHTML = items.map((it, i) => `<button role="menuitem" data-i="${i}" ${it.disabled ? 'disabled' : ''}>${it.icon || ''}<span>${esc(it.label)}</span></button>`).join('')
      p.panel.appendChild(m)
      const pr = p.panel.getBoundingClientRect()
      const br = btn.getBoundingClientRect()
      // opens upward from the button and toward the inside of the panel
      m.style.left = `${Math.max(8, Math.min(br.left - pr.left, pr.width - m.offsetWidth - 8))}px`
      m.style.bottom = `${pr.bottom - br.top + 6}px`
      btn.setAttribute('aria-expanded', 'true')
      holdToasts(true)
      const outside = e => {
        if (!m.contains(e.target) && !btn.contains(e.target)) m.close(false)
      }
      m.close = refocus => {
        m.remove()
        holdToasts(false)
        btn.setAttribute('aria-expanded', 'false')
        document.removeEventListener('pointerdown', outside, true)
        if (refocus && btn.isConnected) btn.focus({ preventScroll: true })
      }
      m.addEventListener('click', e => {
        const b = e.target.closest('[data-i]')
        if (!b || b.disabled) return
        m.close(false)
        items[+b.dataset.i].fn()
      })
      m.addEventListener('keydown', e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const bs = [...m.querySelectorAll('button:not([disabled])')]
        const i = bs.indexOf(document.activeElement)
        bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length]?.focus()
      })
      document.addEventListener('pointerdown', outside, true)
      m.querySelector('button:not([disabled])')?.focus({ preventScroll: true })
    }

    /* =====================================================================
     * Your list as a file: save it, and add from a saved list or from links
     * ===================================================================== */
    const LIST_APP = 'nexus-batch-download'
    const IMPORT_MOD_CAP = 300 // one files-tab request per mod, so a huge paste is cut off
    function dateStamp() {
      const d = new Date()
      const p2 = n => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}${p2(d.getMinutes())}`
    }
    function exportList() {
      if (!bucket.size) return toast('Your list is empty, so there’s nothing to save yet.', { timeout: 3500 })
      const entries = [...bucket.values()].map(e => ({ mod: e.mod, gameId: e.gameId, file: e.file }))
      const name = `Nexus download list ${dateStamp()}.json`
      saveBlob(new Blob([JSON.stringify({ app: LIST_APP, v: 1, exportedAt: new Date().toISOString(), entries }, null, 1)], { type: 'application/json' }), name)
      toast(`Saved your list (${plural(entries.length, 'file')}) as “${name}”.`, { type: 'ok', timeout: 5000 })
    }

    const NEXUS_LINK_RE = /(?:https?:\/\/)?(?:www\.)?nexusmods\.com\/[^\s<>"'`)\]]+/gi
    const canonMod = (domain, id, name) => ({ gameDomain: String(domain).toLowerCase(), modId: String(id), baseUrl: `${ORIGIN}/${String(domain).toLowerCase()}/mods/${id}`, name: norm(name) || `Mod ${id}` })
    // A saved list (JSON), or text with Nexus links: a mod link adds its main files, a file link that file.
    function parseImport(text) {
      const out = { kind: 'links', mods: new Map(), bad: [], entries: [], skipped: 0, capped: 0, error: '' }
      const t = String(text || '').trim()
      if (!t) return out
      if (t[0] === '{' || t[0] === '[') {
        out.kind = 'json'
        let d = null
        try {
          d = JSON.parse(t)
        } catch {
          out.error = 'This isn’t a saved list: the file couldn’t be read.'
          return out
        }
        const list = Array.isArray(d) ? d : d && d.app === LIST_APP && Array.isArray(d.entries) ? d.entries : null
        if (!list) {
          out.error = 'This isn’t a list saved by Nexus Batch Download.'
          return out
        }
        const seen = new Set()
        for (const e of list) {
          const m = e && e.mod
          const f = e && e.file
          if (!m || !f || !/^[a-z0-9_-]+$/i.test(String(m.gameDomain || '')) || !/^\d+$/.test(String(m.modId || '')) || !/^\d+$/.test(String(f.id || ''))) {
            out.skipped++
            continue
          }
          const mod = canonMod(m.gameDomain, m.modId, m.name)
          const k = fileKey(mod, f.id)
          if (seen.has(k)) continue
          seen.add(k)
          const file = { id: String(f.id), name: norm(f.name), version: norm(f.version), sizeKB: Math.max(0, Number(f.sizeKB) || 0), date: Number(f.date) || 0, cat: CATS.some(c => c.id === f.cat) ? f.cat : '', optional: !!f.optional, fromCollection: norm(f.fromCollection), archive: archiveName(f.archive) }
          out.entries.push(makeEntry(mod, /^\d+$/.test(String(e.gameId || '')) ? e.gameId : '', file))
        }
        return out
      }
      t.split(/\r?\n/).forEach((line, i) => {
        const s = line.trim()
        if (!s) return
        let any = false
        for (const raw of s.match(NEXUS_LINK_RE) || []) {
          const href = /^https?:/i.test(raw) ? raw : `https://${raw}`
          const parsed = parseModFromHref(href)
          if (!parsed) continue
          any = true
          const mod = canonMod(parsed.gameDomain, parsed.modId)
          const mk = modKey(mod)
          if (!out.mods.has(mk)) {
            if (out.mods.size >= IMPORT_MOD_CAP) {
              out.capped++
              continue
            }
            out.mods.set(mk, { mod, fileIds: new Set() })
          }
          let fid = ''
          try {
            fid = new URL(href).searchParams.get('file_id') || ''
          } catch {}
          if (/^\d+$/.test(fid)) out.mods.get(mk).fileIds.add(fid)
        }
        if (!any) out.bad.push(i + 1)
      })
      return out
    }

    let importDraft = '' // what you typed, kept if you close the dialog before adding
    function openImport({ back = null } = {}) {
      const p = openPanel({ kind: 'import', title: 'Add from a file or links', variant: 'dialog', size: 'narrow' })
      p.toolbar.hidden = true
      p.fileName = ''
      p.working = false
      const goBack = () => {
        if (back && !activePanel) back()
      }
      p.body.innerHTML = `<p class="nbd-lead">Paste links to Nexus mods or files, one per line. A link to a mod adds its main files; a link to one file (with <i>file_id</i> in it) adds that exact file. Or choose a list you saved earlier.</p>
        <div class="nbd-import-file" hidden><span class="nbd-bar-icon">${ICON.files}</span><span class="nbd-grow"><b data-f="fname"></b><span class="nbd-sub">A saved download list</span></span><button class="nbd-mini" data-act="imp-clear">Paste links instead</button></div>
        <textarea class="nbd-textarea" rows="8" spellcheck="false" aria-label="Links to Nexus mods or files" placeholder="${esc(`${ORIGIN}/skyrimspecialedition/mods/12604\n${ORIGIN}/skyrimspecialedition/mods/266?tab=files&file_id=1000172397`)}"></textarea>
        <div class="nbd-import-row"><button class="nbd-btn nbd-ghost" data-act="imp-file">${ICON.upload}Choose a file…</button><input type="file" accept=".json,.txt,application/json,text/plain" hidden><span class="nbd-import-preview" data-f="preview" role="status" aria-live="polite"></span></div>`
      const ta = p.body.querySelector('textarea')
      const fileInput = p.body.querySelector('input[type=file]')
      const preview = p.body.querySelector('[data-f="preview"]')
      const box = p.body.querySelector('.nbd-import-file')
      ta.value = importDraft
      const newEntries = () => p.parsed.entries.filter(e => !bucket.has(fileKey(e.mod, e.file.id)))
      const count = () => (p.parsed.error ? 0 : p.parsed.kind === 'json' ? newEntries().length : p.parsed.mods.size)
      const renderFoot = () => {
        if (p.working) return
        const n = count()
        const label = p.parsed.kind === 'json' ? (n ? `Add ${plural(n, 'file')} to list` : 'Add to list') : n ? `Add ${plural(n, 'mod')} to list` : 'Add to list'
        p.footer.innerHTML = `<span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="imp-cancel">Cancel</button><button class="nbd-btn nbd-primary" data-act="imp-go" ${n ? '' : 'aria-disabled="true"'}>${esc(label)}</button>`
      }
      const update = () => {
        const r = (p.parsed = parseImport(ta.value))
        const lines = []
        if (r.error) lines.push(`<span class="nbd-bad">${esc(r.error)}</span>`)
        else if (r.kind === 'json') {
          const mods = new Set(r.entries.map(e => modKey(e.mod))).size
          const fresh = newEntries().length
          if (!r.entries.length) lines.push('This saved list has no files in it.')
          else if (!fresh) lines.push(`All ${plural(r.entries.length, 'file')} in this list ${r.entries.length === 1 ? 'is' : 'are'} already in your download list.`)
          else lines.push(`<b>${plural(r.entries.length, 'file')}</b> from ${plural(mods, 'mod')}${fresh < r.entries.length ? `, ${r.entries.length - fresh} already in your list` : ''}.`)
          if (r.skipped) lines.push(`<span class="nbd-bad">${plural(r.skipped, 'entry', 'entries')} couldn’t be read and ${r.skipped === 1 ? 'is' : 'are'} left out.</span>`)
        } else {
          const ms = [...r.mods.values()]
          const exact = ms.filter(m => m.fileIds.size)
          const nFiles = exact.reduce((t, m) => t + m.fileIds.size, 0)
          const mainOnly = ms.length - exact.length
          const parts = []
          if (mainOnly) parts.push(`${plural(mainOnly, 'mod')} with ${mainOnly === 1 ? 'its' : 'their'} main files`)
          if (nFiles) parts.push(`${plural(nFiles, 'file')} from ${plural(exact.length, 'mod')}`)
          if (parts.length) lines.push(`<b>${parts.join(' and ')}</b>.`)
          if (r.capped) lines.push(`<span class="nbd-bad">Up to ${IMPORT_MOD_CAP} mods at a time: ${plural(r.capped, 'more mod')} ${r.capped === 1 ? 'is' : 'are'} left out.</span>`)
          if (r.bad.length) {
            const shown = r.bad.length > 6 ? `${r.bad.slice(0, 6).join(', ')} and ${r.bad.length - 6} more` : listJoin(r.bad)
            lines.push(`<span class="nbd-bad">${r.bad.length === 1 ? `Line ${shown} has` : `Lines ${shown} have`} no link to a Nexus mod and ${r.bad.length === 1 ? 'is' : 'are'} left out.</span>`)
          }
        }
        preview.innerHTML = lines.map(l => `<div>${l}</div>`).join('')
        renderFoot()
      }
      const showFile = () => {
        box.hidden = !p.fileName
        ta.hidden = !!p.fileName
        box.querySelector('[data-f="fname"]').textContent = p.fileName
      }
      ta.addEventListener(
        'input',
        debounce(() => {
          importDraft = ta.value
          update()
        }, 120)
      )
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files && fileInput.files[0]
        fileInput.value = ''
        if (!f) return
        if (f.size > 20 * 1024 * 1024) return void (preview.innerHTML = `<span class="nbd-bad">“${esc(f.name)}” is too big to be a saved list.</span>`)
        let text = ''
        try {
          text = await f.text()
        } catch {
          return void (preview.innerHTML = `<span class="nbd-bad">Couldn’t read “${esc(f.name)}”.</span>`)
        }
        if (p.closed) return
        ta.value = text
        update()
        // a saved list is shown as one file; a text file of links stays editable
        p.fileName = p.parsed.kind === 'json' && !p.parsed.error ? f.name : ''
        if (!p.fileName) importDraft = text
        showFile()
      })
      const go = async () => {
        const r = p.parsed
        if (!count()) {
          // nothing to add yet: say why, where you are looking
          preview.innerHTML = `<span class="nbd-bad">${r.kind === 'json' && r.entries.length ? 'Everything in this list is already in your download list.' : 'Paste at least one link to a Nexus mod, or choose a saved list.'}</span>`
          if (!ta.hidden) ta.focus()
          return
        }
        p.working = true
        ta.readOnly = true
        p.body.querySelectorAll('[data-act]').forEach(b => (b.disabled = true))
        p.footer.innerHTML = `<span class="nbd-foot-summary nbd-working"><span class="nbd-spin"></span><span data-f="prog">Adding…</span></span><span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="imp-cancel">Cancel</button>`
        const prog = p.footer.querySelector('[data-f="prog"]')
        let entries = []
        const problems = []
        const raw = [] // {mod, files} with their requirements, for the check afterwards
        if (r.kind === 'json') entries = newEntries()
        else {
          const ms = [...r.mods.values()]
          let done = 0
          const tick = () => setText(prog, ms.length === 1 ? 'Reading the mod’s files…' : `Reading ${Math.min(done + 1, ms.length)} of ${ms.length} mods…`)
          tick()
          await pool(ms, clamp(cfg.FetchConcurrency, 1, 4), async m => {
            if (p.closed) return
            const cached = fileCache.has(modKey(m.mod))
            let res
            try {
              res = await resolveModFiles(m.mod)
            } catch {
              res = { error: 'exception', categories: [] }
            }
            if (p.closed) return
            done++
            tick()
            if (res.name) m.mod.name = res.name
            if (res.error) return void problems.push(m.mod)
            const all = res.categories.flatMap(c => c.files)
            // an exact file the files tab no longer shows (archived) is still added by its id
            const files = m.fileIds.size ? [...m.fileIds].map(id => all.find(f => String(f.id) === id) || { id, name: `File ${id}` }) : defaultFilesFor(m.mod, res.categories)
            if (!files.length) problems.push(m.mod)
            const fresh = files.filter(f => !bucket.has(fileKey(m.mod, f.id)))
            entries.push(...fresh.map(f => makeEntry(m.mod, res.gameId, f)))
            raw.push({ mod: m.mod, files: fresh })
            if (!cached && !p.closed) await sleep(cfg.FetchDelay)
          })
        }
        if (p.closed) return // cancelled: nothing was added
        const added = entries.filter(e => !bucket.has(fileKey(e.mod, e.file.id)))
        importDraft = ''
        closePanel(true)
        if (added.length) {
          putEntries(added)
          for (const x of raw) noteRequirements(x.mod, x.files)
          if (!addJobs.length && !addWorkers) setTimeout(reportRequirements, 0)
        }
        const nMods = new Set(added.map(e => modKey(e.mod))).size
        const parts = [added.length ? `Added ${plural(added.length, 'file')} from ${plural(nMods, 'mod')} to your list.` : 'Nothing new was added.']
        if (problems.length) parts.push(`${problems.length === 1 ? `“${problems[0].name}”` : plural(problems.length, 'mod')} added nothing (no main file, downloaded before, or it couldn’t be read).`)
        else if (!added.length) parts.push('Everything was already in your list.')
        goBack()
        toast(parts.join(' '), {
          type: added.length ? 'ok' : 'warn',
          timeout: problems.length ? 12000 : 7000,
          group: 'undo',
          actions: [
            ...(added.length
              ? [
                  {
                    label: 'Undo',
                    fn: () => {
                      for (const e of added) bucket.delete(fileKey(e.mod, e.file.id))
                      bucketChanged()
                    }
                  }
                ]
              : []),
            ...(problems.length ? [{ label: 'Choose files', fn: () => openPicker(problems) }] : [])
          ]
        })
      }
      p.body.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b || b.disabled) return
        if (b.dataset.act === 'imp-file') fileInput.click()
        else if (b.dataset.act === 'imp-clear') {
          p.fileName = ''
          ta.value = importDraft = ''
          showFile()
          update()
          ta.focus()
        }
      })
      p.footer.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b || b.disabled) return
        if (b.dataset.act === 'imp-go') go()
        else if (b.dataset.act === 'imp-cancel') {
          closePanel(true)
          goBack()
        }
      })
      ta.addEventListener('keydown', e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          go()
        }
      })
      update()
      setTimeout(() => !p.closed && ta.focus({ preventScroll: true }), 60)
    }

    /* ---------- tidy up: files in the list you probably don't need ---------- */
    const tidyDismissed = new Set() // fileKeys you chose to keep (this page load)
    const newerFile = (a, b) => ((a.date || 0) !== (b.date || 0) ? (a.date || 0) > (b.date || 0) : Number(a.id) > Number(b.id))
    // fileKey -> why: downloaded before, or an older version of a same-named file also in the list.
    // Files a collection pinned are left alone: it asked for that exact version.
    function redundantFiles() {
      const out = new Map()
      const byName = new Map()
      for (const [k, e] of bucket) {
        if (e.file.fromCollection || tidyDismissed.has(k)) continue
        const ts = dlHistory.get(k)
        if (ts) out.set(k, `Downloaded ${relTime(ts)}`)
        const nk = `${modKeyOfFileKey(k)}|${norm(e.file.name).toLowerCase()}`
        if (!byName.has(nk)) byName.set(nk, [])
        byName.get(nk).push([k, e])
      }
      for (const same of byName.values()) {
        if (same.length < 2) continue
        const [nk, ne] = same.reduce((a, b) => (newerFile(b[1].file, a[1].file) ? b : a))
        for (const [k, e] of same) {
          if (k === nk || out.has(k) || norm(e.file.version) === norm(ne.file.version)) continue
          out.set(k, `Older version${e.file.version ? ` (v${e.file.version})` : ''}${ne.file.version ? `, v${ne.file.version} is also in your list` : ', a newer one is also in your list'}`)
        }
      }
      return out
    }
    function tidyHtml(p, red) {
      if (!p.tidyOpen) return `<div class="nbd-tidy">${ICON.alert}<span class="nbd-grow">${plural(red.size, 'file')} in your list may not be needed.</span><button class="nbd-mini" data-act="tidy-open">Review</button></div>`
      if (!p.tidyDraft) p.tidyDraft = new Set(red.keys())
      const n = [...red.keys()].filter(k => p.tidyDraft.has(k)).length
      const rows = [...red]
        .map(([k, why]) => {
          const e = bucket.get(k)
          const on = p.tidyDraft.has(k)
          return `<label class="nbd-row${on ? ' is-on' : ''}"><span class="nbd-check"><input type="checkbox" data-tidy-key="${esc(k)}" ${on ? 'checked' : ''}><span class="nbd-checkmark">${ICON.check}</span></span><span class="nbd-row-main"><span class="nbd-row-name">${esc(e.file.name)}</span><span class="nbd-row-meta">${esc(`${e.mod.name} · ${why}`)}</span></span></label>`
        })
        .join('')
      return `<section class="nbd-tidy is-open"><div class="nbd-tidy-head"><b>Files you may not need</b><span class="nbd-field-hint">Ticked files are taken out of your list. Nothing is deleted from your computer.</span></div>${rows}
        <div class="nbd-tidy-foot"><button class="nbd-btn nbd-quiet" data-act="tidy-keep">Keep all</button><button class="nbd-btn nbd-danger" data-act="tidy-remove" ${n ? '' : 'disabled'}>Remove ${plural(n, 'file')}</button></div></section>`
    }
    function onTidyTick(p, cb) {
      if (!p.tidyDraft) p.tidyDraft = new Set()
      if (cb.checked) p.tidyDraft.add(cb.dataset.tidyKey)
      else p.tidyDraft.delete(cb.dataset.tidyKey)
      cb.closest('.nbd-row')?.classList.toggle('is-on', cb.checked)
      const n = [...redundantFiles().keys()].filter(k => p.tidyDraft.has(k)).length
      const b = p.body.querySelector('[data-act="tidy-remove"]')
      if (b) {
        setText(b, `Remove ${plural(n, 'file')}`)
        b.disabled = !n
      }
    }

    /* ---------- fix names: archives that 2.4 and earlier saved with no extension ---------- */
    const FIX_SCAN_CAP = 5000
    async function scanMissingExt(dir, path, depth, found, seen, stop) {
      const names = new Set()
      const todo = []
      const subdirs = []
      for await (const [name, h] of dir.entries()) {
        if (stop() || seen.n >= FIX_SCAN_CAP) break
        if (h.kind === 'directory') {
          if (depth > 0) subdirs.push([name, h])
          continue
        }
        seen.n++
        names.add(name.toLowerCase())
        if (!KNOWN_EXT_RE.test(name) && !name.startsWith('.') && !/\.(crdownload|part|tmp)$/i.test(name)) todo.push([name, h])
      }
      for (const [name, h] of todo) {
        if (stop()) return
        try {
          const f = await h.getFile()
          const ext = sniffExt(new Uint8Array(await f.slice(0, 16).arrayBuffer()))
          if (ext) found.push({ dir, path, from: name, to: uniqueIn(names, withExt(name, ext)), size: f.size, ext })
        } catch {}
      }
      for (const [name, h] of subdirs) {
        if (stop()) return
        await scanMissingExt(h, joinPath(path, name), depth - 1, found, seen, stop)
      }
    }
    async function renameIn(dir, from, to) {
      if ((await sizeInFolder(dir, to)) !== -1) throw new Error('exists')
      const h = await dir.getFileHandle(from)
      if (typeof h.move === 'function') {
        try {
          return void (await h.move(to))
        } catch (e) {
          if (!e || (e.name !== 'NotSupportedError' && e.name !== 'TypeError' && e.name !== 'InvalidModificationError')) throw e
        }
      }
      // no move() here: copy, then remove the old name
      const file = await h.getFile()
      const nh = await dir.getFileHandle(to, { create: true })
      try {
        await file.stream().pipeTo(await nh.createWritable())
      } catch (e) {
        await dir.removeEntry(to).catch(() => {})
        throw e
      }
      await dir.removeEntry(from)
    }
    const renameWhy = e => (e && e.message === 'exists' ? 'a file with the new name is already there' : e && e.name === 'NotFoundError' ? 'it was moved or deleted' : e && e.name === 'NotAllowedError' ? 'no permission to change it' : e && e.name === 'QuotaExceededError' ? 'the disk is full' : 'it couldn’t be renamed')
    function openFixNames({ back = null } = {}) {
      if (!FOLDER_OK) return toast('Your browser can’t open folders. Use Chrome, Edge or another Chromium browser for this.', { type: 'warn' })
      const p = openPanel({ kind: 'fixnames', title: 'Fix file names', variant: 'dialog', size: 'narrow' })
      p.toolbar.hidden = true
      p.renaming = false
      const foot = html => (p.footer.innerHTML = html)
      const done = () => {
        closePanel(true)
        if (back && !activePanel) back()
      }
      const intro = () => {
        p.body.innerHTML = `<p class="nbd-lead">Version 2.4 and earlier saved some downloads without .zip or .7z at the end of the name. The files themselves are fine. They only need the right ending so Windows and your mod manager know what they are.</p>
          <p class="nbd-lead">Pick the folder you saved them to. Files in it, and in the folders directly inside it, are checked. A name is only changed when it has no ending and the file’s first bytes show what it is.</p>
          <div class="nbd-note">Saved them into one zip? Extract it first, then pick the extracted folder.</div>`
        foot(`<span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="fx-close">Cancel</button><button class="nbd-btn nbd-primary" data-act="fx-pick">${ICON.folder}Choose a folder…</button>`)
      }
      const pick = async () => {
        let dir
        try {
          dir = await pickerHost.showDirectoryPicker({ id: 'nexus-batch-fix', mode: 'readwrite', startIn: 'downloads' })
        } catch (e) {
          if (e && e.name !== 'AbortError') {
            Log.warn('fix names: picker failed', e)
            toast('Couldn’t open that folder. Try another one.', { type: 'warn' })
          }
          return
        }
        if (p.closed) return
        p.body.innerHTML = `<div class="nbd-msg"><span class="nbd-spin"></span>Checking the files in “${esc(dir.name)}”…</div>`
        foot(`<span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="fx-close">Cancel</button>`)
        const found = []
        const seen = { n: 0 }
        try {
          await scanMissingExt(dir, '', 1, found, seen, () => p.closed)
        } catch (e) {
          Log.warn('fix names: scan failed', e)
          if (p.closed) return
          p.body.innerHTML = `<div class="nbd-msg nbd-msg-err">${ICON.alert}<span class="nbd-grow">Couldn’t read the files in “${esc(dir.name)}”. Check that the folder still exists, then try again.</span></div>`
          return foot(`<span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="fx-close">Close</button><button class="nbd-btn nbd-primary" data-act="fx-pick">${ICON.folder}Choose a folder…</button>`)
        }
        if (p.closed) return
        p.dir = dir
        p.found = found
        p.capped = seen.n >= FIX_SCAN_CAP
        results()
      }
      const listHtml = xs =>
        `<div class="nbd-fix-list">${xs
          .slice(0, 300)
          .map(x => `<div class="nbd-fix-row"><span class="nbd-row-name">${esc(x.to)}</span><span class="nbd-row-meta">${esc([x.path, fmtBytes(x.size)].filter(Boolean).join(' · '))}</span></div>`)
          .join('')}${xs.length > 300 ? `<div class="nbd-fix-row nbd-muted">and ${(xs.length - 300).toLocaleString()} more</div>` : ''}</div>`
      const results = () => {
        const f = p.found
        const capNote = p.capped ? `<div class="nbd-note">Only the first ${FIX_SCAN_CAP.toLocaleString()} files were checked. Pick a smaller folder to check the rest.</div>` : ''
        if (!f.length) {
          p.body.innerHTML = `<div class="nbd-msg">${ICON.check}<span class="nbd-grow">Every archive in “${esc(p.dir.name)}” already has its ending. Nothing to fix.</span></div>${capNote}`
          return foot(`<span class="nbd-spacer"></span><button class="nbd-btn nbd-ghost" data-act="fx-pick">${ICON.folder}Choose another folder…</button><button class="nbd-btn nbd-primary" data-act="fx-close">Close</button>`)
        }
        const kinds = new Map()
        for (const x of f) kinds.set(x.ext, (kinds.get(x.ext) || 0) + 1)
        const kindText = listJoin([...kinds].sort((a, b) => b[1] - a[1]).map(([ext, n]) => `${n.toLocaleString()} ${ext}`))
        p.body.innerHTML = `<p class="nbd-lead">Found ${plural(f.length, 'file')} in “${esc(p.dir.name)}” with no ending: ${esc(kindText)}. They will be renamed to:</p>${listHtml(f)}${capNote}`
        foot(`<span class="nbd-spacer"></span><button class="nbd-btn nbd-quiet" data-act="fx-close">Cancel</button><button class="nbd-btn nbd-primary" data-act="fx-go">Rename ${plural(f.length, 'file')}</button>`)
      }
      // renames each {dir, from, to}; undo puts the old names back
      const renameAll = async (xs, undo) => {
        p.renaming = true
        const ok = []
        const failed = []
        foot(`<span class="nbd-foot-summary nbd-working"><span class="nbd-spin"></span><span data-f="prog"></span></span>`)
        const prog = p.footer.querySelector('[data-f="prog"]')
        for (let i = 0; i < xs.length; i++) {
          setText(prog, `${undo ? 'Putting back' : 'Renaming'} ${i + 1} of ${xs.length}…`)
          const x = xs[i]
          try {
            await (undo ? renameIn(x.dir, x.to, x.from) : renameIn(x.dir, x.from, x.to))
            ok.push(x)
          } catch (e) {
            failed.push({ x, why: renameWhy(e) })
          }
        }
        p.renaming = false
        if (p.closed) return
        const failHtml = failed.length
          ? `<div class="nbd-msg nbd-msg-err">${ICON.alert}<span class="nbd-grow">${plural(failed.length, 'file')} couldn’t be ${undo ? 'put back' : 'renamed'}:</span></div><div class="nbd-fix-list">${failed
              .slice(0, 50)
              .map(({ x, why }) => `<div class="nbd-fix-row"><span class="nbd-row-name">${esc(joinPath(x.path, undo ? x.to : x.from))}</span><span class="nbd-row-meta">${esc(why)}</span></div>`)
              .join('')}</div>`
          : ''
        const okHtml = ok.length ? `<div class="nbd-msg nbd-msg-ok">${ICON.check}<span class="nbd-grow">${undo ? `Put the old names back on ${plural(ok.length, 'file')}.` : `Renamed ${plural(ok.length, 'file')}. They open like any other archive now.`}</span></div>` : ''
        p.body.innerHTML = okHtml + failHtml
        p.renamed = undo ? [] : ok
        foot(`<span class="nbd-spacer"></span>${!undo && ok.length ? '<button class="nbd-btn nbd-ghost" data-act="fx-undo">Put the old names back</button>' : ''}<button class="nbd-btn nbd-primary" data-act="fx-close">Done</button>`)
        if (!undo && ok.length) toast(`Renamed ${plural(ok.length, 'file')} in “${p.dir.name}”.`, { type: 'ok', timeout: 4000 })
      }
      // closing mid-rename would leave you not knowing what was renamed; a scan can stop any time
      p.beforeClose = () => !p.renaming
      p.footer.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b || b.disabled) return
        const a = b.dataset.act
        if (a === 'fx-pick') pick()
        else if (a === 'fx-go') renameAll(p.found, false)
        else if (a === 'fx-undo') renameAll(p.renamed, true)
        else if (a === 'fx-close' && !p.renaming) done()
      })
      intro()
    }

    /* =====================================================================
     * How it works
     * ===================================================================== */
    function stepsHtml() {
      return `<div class="nbd-steps">
          <div class="nbd-step"><span class="nbd-step-n">1</span><div><b>Add mods</b><p>Tick the box in the corner of any mod card. Its main files go straight into your download list. On a mod page, press <i>Add this mod</i>.</p></div></div>
          <div class="nbd-step"><span class="nbd-step-n">2</span><div><b>Or pick from a collection</b><p>Open a collection and press <i>Choose files from this collection</i>. Required files come pre-ticked.</p></div></div>
          <div class="nbd-step"><span class="nbd-step-n">3</span><div><b>Press Download all</b><p>The first time, choose where files go: ${FOLDER_OK ? 'a folder (no Save dialogs), ' : ''}one zip file, or your browser’s downloads. Keep the tab open until it finishes. You can pause, stop, or retry failed files at any time.</p></div></div>
        </div>`
    }
    function openHelp() {
      ui.helpSeen = true
      saveUi()
      const p = openPanel({ kind: 'help', title: 'How batch download works', variant: 'dialog', size: 'narrow' })
      p.body.innerHTML = `${stepsHtml()}
        <ul class="nbd-tips">
          <li>Getting a Save dialog for every file? Open Settings and set <b>Save downloaded files</b> to ${FOLDER_OK ? 'a folder or ' : ''}one zip file.</li>
          <li>Want specific files instead of the main ones? Use the <b>Files</b> button on a mod card.</li>
          <li><kbd class="nbd-kbd">Shift</kbd>-click a second box to tick every mod in between.</li>
          <li>Using browser downloads? If your browser asks whether Nexus may download multiple files, choose <b>Allow</b>.</li>
          <li>You need to be logged in to Nexus. Free accounts still get Nexus’s free download speed; this script only removes the waiting.</li>
          <li>Your list is saved, so you can close the tab and finish later.${FOLDER_OK ? ' In folder mode, files already in the folder are skipped.' : ''}</li>
        </ul>`
      p.footer.innerHTML = `<span class="nbd-spacer"></span><button class="nbd-btn nbd-ghost" data-act="settings">${ICON.gear}Settings</button><button class="nbd-btn nbd-primary" data-act="close">Got it</button>`
      p.footer.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b) return
        if (b.dataset.act === 'settings') openSettings()
        else closePanel()
      })
    }

    /* =====================================================================
     * Settings: one page, the essentials up top, the rest under "Advanced"
     * ===================================================================== */
    const SAVE_HINT = {
      '': 'You’ll be asked the first time you download.',
      folder: 'No Save dialogs. Files already in the folder are skipped.',
      zip: 'One .zip per batch, saved when it finishes. Large batches are split into parts.',
      browser: 'If your browser asks where to save each file, pick a folder or zip instead.',
      nxm: 'Vortex or Mod Organizer 2 downloads each file. Tick “Always allow” when your browser asks.'
    }
    function batchBasic() {
      const options = []
      if (!cfg.SaveMode) options.push({ value: '', label: 'Ask me when I start' })
      if (FOLDER_OK) options.push({ value: 'folder', label: 'Into a folder I choose' })
      options.push({ value: 'zip', label: 'Into one zip file' }, { value: 'browser', label: 'Through my browser’s downloads' }, { value: 'nxm', label: 'Send to my mod manager' })
      const out = [{ key: 'SaveMode', label: 'Save downloaded files', type: 'select', options, hint: SAVE_HINT[cfg.SaveMode] }]
      if (cfg.SaveMode === 'folder') out.push({ key: 'Folder', label: 'Folder', type: 'folder', hint: ui.folderName ? `Saving into “${ui.folderName}”.` : 'Not chosen yet. You’ll be asked when you start downloading.' })
      return out.concat(BATCH_BASIC)
    }
    const BATCH_BASIC = [
      { key: 'MainPreselect', label: 'When I tick a mod, add', type: 'select', options: [{ value: 'all', label: 'All of its main files' }, { value: 'newest', label: 'Only its newest main file' }, { value: 'none', label: 'Nothing, I’ll choose files myself' }] },
      { key: 'PreselectOptional', label: 'Also add optional files', type: 'bool' },
      { key: 'SkipDownloaded', label: 'Skip files I’ve downloaded before', type: 'bool', hint: 'Applies to ticking mods and to collections.' },
      { key: 'CheckRequirements', label: 'Tell me when a mod needs other mods', type: 'bool', hint: 'After you tick a mod, its files’ requirements are checked against your list.' },
      { key: 'PerFileDelay', label: 'Download pace', type: 'pace', hint: 'Slower is less likely to hit Nexus rate limits.' }
    ]
    // Saved files: only for folder and zip saving; pictures and info pages also need one folder per mod.
    function libraryFields() {
      const fileModes = cfg.SaveMode === 'folder' || cfg.SaveMode === 'zip' || cfg.SaveMode === ''
      const offHint = 'Only when saving into a folder or a zip.'
      const needFolders = 'Needs “Put each mod in its own folder”.'
      return [
        { key: 'ModFolders', label: 'Put each mod in its own folder', type: 'bool', hint: fileModes ? 'Named like “SkyUI (12604)”, so you can tell every file apart.' : offHint, disabled: !fileModes },
        { key: 'Pictures', label: 'Pictures of each mod', type: 'select', options: [{ value: 'few', label: `A few (up to ${PICTURE_FEW})` }, { value: 'all', label: `All (up to ${PICTURE_LIMIT})` }, { value: 'main', label: 'Only the main picture' }, { value: 'none', label: 'None' }], hint: !fileModes ? offHint : cfg.ModFolders ? 'Saved in a Pictures folder inside the mod’s folder. Its page links to the rest on Nexus.' : needFolders, disabled: !fileModes || !cfg.ModFolders },
        { key: 'ModInfo', label: 'A “Mod info” page in each folder', type: 'bool', hint: !fileModes ? offHint : cfg.ModFolders ? 'The mod’s pictures, its full description, the files you saved and what it needs.' : needFolders, disabled: !fileModes || !cfg.ModFolders },
        { key: 'Catalog', label: 'A “Mods.html” page of everything saved', type: 'bool', hint: fileModes ? 'Search every mod with its picture, files and links. Updated after each download.' : offHint, disabled: !fileModes }
      ]
    }
    const batchDefs = () => [...batchBasic(), ...libraryFields(), ...BATCH_ADVANCED]
    const BATCH_ADVANCED = [
      { key: 'Parallel', label: 'Files downloading at the same time', type: 'number', min: 1, max: 4, step: 1, hint: 'Folder and zip saving only.' },
      { key: 'ZipPartMB', label: 'Largest zip file', type: 'select', numeric: true, options: ZIP_SIZES, hint: 'Bigger batches are split into parts. A single file larger than this goes through browser downloads.' },
      { key: 'RemoveAfterDownload', label: 'Remove files from the list once they’re saved or started', type: 'bool', hint: 'If the page reloads mid-way, only unfinished files remain.' },
      { key: 'Retries', label: 'Retries per file', type: 'number', min: 0, max: 5, step: 1 },
      { key: 'PerFileDelay', label: 'Exact gap between downloads', type: 'number', unit: 'ms', min: 500, step: 250 },
      { key: 'CardControls', label: 'Checkboxes on mod cards', type: 'select', options: [{ value: 'always', label: 'Always visible' }, { value: 'hover', label: 'Only when hovering' }] },
      { key: 'ShowDownloadCounts', label: 'Show download counts in the file picker', type: 'bool', hint: 'Loads Nexus’s public stats once per game, in the background.' },
      { key: 'TitleProgress', label: 'Show progress in the tab title', type: 'bool' },
      { key: 'WarnOnLeave', label: 'Warn before closing the tab while downloading', type: 'bool' },
      { key: 'FetchConcurrency', label: 'Mods loaded at the same time', type: 'number', min: 1, max: 4, step: 1 },
      { key: 'FetchDelay', label: 'Pause between file-list requests', type: 'number', unit: 'ms', min: 0, step: 100 },
      { key: 'RequestTimeout', label: 'Request timeout', type: 'number', unit: 'ms', min: 5000, step: 1000 }
    ]
    const NNW_BASIC = ['AutoStartDownload', 'SkipRequirements']
    const NNW_LABELS = {
      AutoStartDownload: { label: 'Start downloads automatically from download links', description: 'When you open a link to a specific file (file_id= in the address), its download starts on its own.' },
      SkipRequirements: { label: 'Skip the “this mod requires…” popup', description: 'Go straight to the download instead of showing the requirements list.' },
      AutoCloseTab: { label: 'Close the tab after an automatic download starts', description: 'Browsers may block this.' },
      ShowAlertsOnError: { label: 'Show error notifications on mod pages', description: '' },
      PlayErrorSound: { label: 'Play a sound when a mod-page download fails', description: '' },
      VpnMode: { label: 'VPN mode', description: 'If a background request hits a security check, open the link directly so you can solve it.' },
      ChallengeRetry: { label: 'Retry security checks in the page', description: 'If a background request hits a Cloudflare check, it is tried once more in this tab, where your browser’s own clearance applies. Fixes most VPN-related errors.' },
      RequestMethod: { label: 'How mod pages request download links', description: 'Try “Native Fetch” if you keep getting security-check errors.' },
      OverrideFileNames: { label: 'Add the mod ID to downloaded file names', description: 'Manual downloads from mod pages only. Your browser may ask for permission.' },
      ForceModManagerDownload: { label: 'Add mod-manager buttons to manual-only files', description: '' },
      HandleArchivedFiles: { label: 'Add download buttons to archived files', description: '' },
      DownloadButtonColor: { label: 'Colour download buttons by status', description: 'Orange while waiting, green when started, red on error.' },
      RequestTimeout: { label: 'Mod-page request timeout', description: 'In milliseconds.' },
      CloseTabDelay: { label: 'Delay before closing the tab', description: 'In milliseconds.' },
      ErrorSoundUrl: { label: 'Error sound URL', description: '' }
    }

    function fieldHtml(def, value, prefix) {
      const id = `nbd-${prefix}-${def.key}${def.type === 'pace' ? '-pace' : ''}`
      const hint = def.hint || def.description
      const text = `<div class="nbd-field-text"><label for="${id}">${esc(def.label)}</label>${hint ? `<div class="nbd-field-hint">${esc(hint)}</div>` : ''}</div>`
      const dis = def.disabled ? 'disabled' : ''
      let control = ''
      if (def.type === 'bool') control = `<span class="nbd-switch"><input type="checkbox" role="switch" id="${id}" data-k="${def.key}" ${value ? 'checked' : ''} ${dis}><span></span></span>`
      else if (def.type === 'number') control = `<input type="number" id="${id}" data-k="${def.key}" value="${esc(value)}" ${def.min != null ? `min="${def.min}"` : 'min="0"'} ${def.max != null ? `max="${def.max}"` : ''} step="${def.step || 1}">${def.unit ? `<span class="nbd-unit">${esc(def.unit)}</span>` : ''}`
      else if (def.type === 'select') control = `<select id="${id}" data-k="${def.key}" ${dis}>${(def.options || []).map(o => `<option value="${esc(o.value)}" ${value === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      else if (def.type === 'folder') control = `<button type="button" class="nbd-btn nbd-ghost" id="${id}" data-act="pick-folder">${ICON.folder}${ui.folderName ? 'Change folder…' : 'Choose a folder…'}</button>`
      else if (def.type === 'pace') {
        const known = PACE.some(o => o.value === value)
        control = `<select id="${id}" data-k="${def.key}" data-pace>${PACE.map(o => `<option value="${o.value}" ${value === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}${known ? '' : `<option value="${esc(value)}" selected>Custom (${esc((value / 1000).toFixed(1))} s)</option>`}</select>`
      } else control = `<input type="text" id="${id}" data-k="${def.key}" value="${esc(value)}">`
      return `<div class="nbd-field${def.disabled ? ' is-off' : ''}" data-row="${def.key}">${text}${control}</div>`
    }
    function readField(el, def) {
      if (el.type === 'checkbox') return el.checked
      if (el.type === 'number' || el.hasAttribute('data-pace') || (def && def.numeric)) {
        let v = parseInt(el.value, 10)
        if (isNaN(v)) return undefined
        if (def && def.min != null) v = Math.max(def.min, v)
        if (def && def.max != null) v = Math.min(def.max, v)
        return v
      }
      return el.value
    }

    function openSettings() {
      const p = openPanel({ kind: 'settings', title: 'Settings', variant: 'dialog', size: 'narrow' })
      p.footer.innerHTML = `<span class="nbd-saved" data-f="saved">${ICON.check}Saved</span><span class="nbd-spacer"></span><button class="nbd-btn nbd-primary" data-act="close">Done</button>`
      p.footer.querySelector('[data-act="close"]').onclick = () => closePanel()
      let savedTimer
      const flashSaved = () => {
        const s = p.footer.querySelector('[data-f="saved"]')
        s.classList.add('show')
        clearTimeout(savedTimer)
        savedTimer = setTimeout(() => s.classList.remove('show'), 1400)
      }
      const nnwDef = k => {
        const d = NNW.settings.defs().find(x => x.key === k)
        return d ? { ...d, ...(NNW_LABELS[k] || {}) } : null
      }
      const render = () => {
        const scroll = p.body.scrollTop
        const nnwAdv = NNW.settings
          .defs()
          .filter(d => !NNW_BASIC.includes(d.key) && (!d.showIf || d.showIf()))
          .map(d => fieldHtml({ ...d, ...(NNW_LABELS[d.key] || {}) }, NNW.settings.get(d.key), 'n'))
          .join('')
        p.body.innerHTML = `
          <div class="nbd-section-title">Batch downloads</div>
          ${batchBasic()
            .map(d => fieldHtml(d, cfg[d.key], 'b'))
            .join('')}
          <div class="nbd-section-title">Cinderbox</div>
          <div class="nbd-data-row"><div class="nbd-field-text">Native mod manager<div class="nbd-field-hint">Pair, register, start and manage Stardew Valley batches.</div></div><button class="nbd-btn nbd-ghost" data-act="cb-open">Open Cinderbox</button></div>
          <div class="nbd-field"><div class="nbd-field-text"><label for="nbd-cb-default-slots">Native in-flight jobs</label><div class="nbd-field-hint">The native archive transfer worker remains serial.</div></div><select id="nbd-cb-default-slots" aria-label="Native in-flight jobs">${[1,2,3,4].map(v=>'<option value="'+v+'"'+(CINDERBOX_PANEL.slots()===v?' selected':'')+'>'+v+'</option>').join('')}</select></div>
          <div class="nbd-section-title">Saved files</div>
          ${libraryFields()
            .map(d => fieldHtml(d, cfg[d.key], 'b'))
            .join('')}
          <div class="nbd-section-title">Mod pages</div>
          ${NNW_BASIC.map(nnwDef)
            .filter(Boolean)
            .map(d => fieldHtml(d, NNW.settings.get(d.key), 'n'))
            .join('')}
          <details class="nbd-adv" ${ui.advancedOpen ? 'open' : ''}><summary>${ICON.chev}Advanced settings</summary>
            <div class="nbd-section-title">Batch downloads</div>
            ${BATCH_ADVANCED.map(d => fieldHtml(d, cfg[d.key], 'ba')).join('')}
            <div class="nbd-section-title">Mod pages</div>
            ${nnwAdv}
          </details>
          <div class="nbd-section-title">Your data</div>
          <div class="nbd-data-row"><div class="nbd-field-text">Download list<div class="nbd-field-hint">Save it to a file to keep or share, or add mods from a saved list or from links.</div></div><div class="nbd-data-btns"><button class="nbd-btn nbd-ghost" data-act="d-export" ${bucket.size ? '' : 'aria-disabled="true"'}>Save to a file</button><button class="nbd-btn nbd-ghost" data-act="d-import">Add from a file or links…</button></div></div>
          ${FOLDER_OK ? `<div class="nbd-data-row"><div class="nbd-field-text">Files saved without an extension<div class="nbd-field-hint">Version 2.4 and earlier saved some archives with no .zip or .7z at the end. Pick that folder and the right extension is added.</div></div><button class="nbd-btn nbd-ghost" data-act="d-fixnames">Fix file names…</button></div>` : ''}
          <div class="nbd-data-row"><div class="nbd-field-text">Download history<div class="nbd-field-hint">${plural(dlHistory.size, 'file')} remembered. Used for the “Downloaded” badges and for skipping files you already have.</div></div><button class="nbd-btn nbd-danger" data-act="d-hist" ${dlHistory.size ? '' : 'disabled'}>Clear</button></div>
          <div class="nbd-data-row"><div class="nbd-field-text">All settings<div class="nbd-field-hint">Your download list and history are kept.</div></div><button class="nbd-btn nbd-danger" data-act="d-reset">Reset to defaults</button></div>
          <div class="nbd-note">Nexus Batch Download v${esc(VERSION)}, including <a href="https://github.com/torkelicious/nexus-no-wait-pp" target="_blank" rel="noopener">Nexus No Wait ++</a> v${esc(NNW.version)} by Torkelicious. Licensed <span class="nbd-nowrap">GPL-3.0-or-later</span>. Some mod-page settings apply after a page reload.</div>`
        const det = p.body.querySelector('.nbd-adv')
        det.addEventListener('toggle', () => {
          ui.advancedOpen = det.open
          saveUi()
        })
        p.body.scrollTop = scroll
      }
      const onEdit = e => {
        const el = e.target.closest('[data-k]')
        if (!el) return
        const k = el.dataset.k
        const isNnw = el.id.startsWith('nbd-n-')
        if (!isNnw) {
          const def = batchDefs().find(d => d.key === k && (el.hasAttribute('data-pace') ? d.type === 'pace' : d.type !== 'pace'))
          const v = readField(el, def)
          if (v === undefined || cfg[k] === v) return
          cfg[k] = v
          saveConfig()
          if (k === 'CardControls') applyBodyClasses()
          if (['MainPreselect', 'PreselectOptional', 'SkipDownloaded'].includes(k)) resetAutoState()
          if (k === 'TitleProgress') updateBar()
          if (k === 'PerFileDelay' || k === 'SaveMode' || k === 'ModFolders') {
            render() // keep linked rows (pace dropdown + exact number, folder row) in step
            p.body.querySelector(`[data-k="${k}"]`)?.focus({ preventScroll: true })
          }
        } else {
          const def = NNW.settings.defs().find(d => d.key === k)
          const v = readField(el, def)
          if (v === undefined || NNW.settings.get(k) === v) return
          NNW.settings.set(k, v)
          if (e.type === 'change' && NNW.settings.defs().some(d => d.showIf)) {
            render()
            p.body.querySelector(`[data-k="${k}"]`)?.focus()
          }
        }
        flashSaved()
      }
      p.body.addEventListener('change', e=>{
        if(e.isTrusted && e.target.id==='nbd-cb-default-slots') { CINDERBOX_PANEL.setSlots(e.target.value);flashSaved() }
      })
      p.body.addEventListener('change', onEdit)
      p.body.addEventListener('click', e => {
        const b = e.target.closest('[data-act]')
        if (!b || b.disabled) return
        if (b.dataset.act === 'pick-folder')
          getFolder({ pick: true }).then(h => {
            if (!h || p.closed) return
            render()
            flashSaved()
          })
        else if (b.dataset.act === 'cb-open') { if(e.isTrusted) openCinderbox() }
        else if (b.dataset.act === 'd-export') exportList()
        else if (b.dataset.act === 'd-import') openImport({ back: openSettings })
        else if (b.dataset.act === 'd-fixnames') openFixNames({ back: openSettings })
        else if (b.dataset.act === 'd-hist')
          armOrRun(b, () => {
            clearHistory()
            render()
            flashSaved()
          })
        else if (b.dataset.act === 'd-reset')
          armOrRun(b, () => {
            CINDERBOX_PANEL.setSlots(1)
            cfg = sanitizeConfig({ ...DEFAULTS })
            saveConfig()
            applyBodyClasses()
            NNW.settings.reset() // reloads the page
          })
      })
      render()
    }

    /* =====================================================================
     * Debug helper
     * ===================================================================== */
    async function debugDumpFiles() {
      const mod = isModPage() ? currentMod() : findModCards()[0]?.mod
      if (!mod) return toast('No mod found on this page.', { type: 'warn' })
      const res = await gmRequest(`${mod.baseUrl}?tab=files`, { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      copyText(res.text || '')
      toast(`Copied the files-tab HTML for “${mod.name}” (${(res.text || '').length.toLocaleString()} characters).`, { timeout: 6000 })
    }

    /* =====================================================================
     * Boot
     * ===================================================================== */
    let injectTimer = null
    let observer = null
    function scheduleInject() {
      if (injectTimer) return
      injectTimer = setTimeout(() => {
        injectTimer = null
        pageTypeCache = null
        syncCollectionState()
        if (isListingPage() || isCollectionModsTab()) {
          observer?.disconnect()
          try {
            injectCards()
          } finally {
            observer?.observe(document.body, { childList: true, subtree: true })
          }
        } else if (cardByKey.size) {
          cardByKey.clear()
          cardList = []
        }
        updateBar()
      }, 250)
    }

    listeners.push(kinds => {
      updateBar()
      // download progress only needs the bar and the run card
      if (kinds.size === 1 && kinds.has('progress')) {
        if (activePanel && activePanel.kind === 'list') patchRunCard(activePanel)
        return
      }
      if (kinds.has('collection')) scheduleInject() // collection data arrived: its Mods tab rows can now be matched
      if (kinds.has('bucket') || kinds.has('history') || kinds.has('pending')) refreshCards()
      if (!activePanel) return
      if (activePanel.kind === 'list' && (kinds.has('bucket') || kinds.has('history') || kinds.has('run'))) renderList()
      else if (activePanel.kind === 'picker' && (kinds.has('bucket') || kinds.has('history') || kinds.has('run'))) activePanel.sync()
    })

    // No Wait++ reports into our UI
    HOOKS.notify = (msg, type) => toast(msg, { type: type || 'error', timeout: 9000 })
    HOOKS.onStarted = ({ fileId }) => {
      const m = parseModFromHref(location.href)
      if (m && fileId) recordHistory(fileKey(m, fileId))
    }

    function onRoute() {
      pageTypeCache = null
      if (activePanel && activePanel.kind !== 'list') closePanel(true)
      scheduleInject()
    }

    function boot() {
      if (!document.body) return setTimeout(boot, 50)
      applyStyles()
      applyBodyClasses()
      loadBucket()
      loadHistory()
      // v1.x kept a separate "selected mods" stage; ticking now adds files directly
      if ((store.get(KEYS.selected, []) || []).length) store.set(KEYS.selected, [])
      observer = new MutationObserver(muts => {
        // ignore our own UI churn (progress updates, panels, toasts)
        for (const m of muts) {
          const t = m.target.nodeType === 1 ? m.target : m.target.parentElement
          if (!(t && t.closest && t.closest('.nbd-ui'))) return scheduleInject()
        }
      })
      observer.observe(document.body, { childList: true, subtree: true })
      // reflect a run in another tab starting, finishing, or going stale (tab closed mid-run)
      let otherWas = otherTabRunning()
      const checkOther = () => {
        const now = otherTabRunning()
        if (now !== otherWas) {
          otherWas = now
          emit('lock')
        }
      }
      if (typeof GM_addValueChangeListener === 'function') GM_addValueChangeListener(KEYS.lock, (_k, _o, _n, remote) => remote && checkOther())
      setInterval(checkOther, 10000)
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('Open download list', () => openList())
        GM_registerMenuCommand('Cinderbox', () => openCinderbox())
        GM_registerMenuCommand('Add from a file or links…', () => openImport())
        GM_registerMenuCommand('Settings', () => openSettings())
        GM_registerMenuCommand('How it works', () => openHelp())
        GM_registerMenuCommand('Debug: copy files-tab HTML', debugDumpFiles)
        GM_registerMenuCommand('Debug: copy this page’s HTML', () => {
          const html = (document.querySelector('main') || document.body).outerHTML
          copyText(html.slice(0, 400000))
          toast(`Copied the page HTML (${Math.min(html.length, 400000).toLocaleString()} characters). Paste it into a bug report.`, { timeout: 6000 })
        })
      }
      window.addEventListener('beforeunload', e => {
        saveBucket.flush()
        saveHistory.flush()
        if ((run.active || cinderboxBatchActive) && cfg.WarnOnLeave && Date.now() > quietLeaveUntil) {
          e.preventDefault()
          e.returnValue = ''
        }
      })
      // release the run lock only when the page really goes away (not when the leave warning is cancelled)
      window.addEventListener('pagehide', () => {
        saveBucket.flush()
        saveHistory.flush()
        if (cinderboxBatchActive) CINDERBOX_USF.stop()
        if (run.active || cinderboxBatchActive) releaseLock()
      })
      let lastUrl = location.href
      const check = () => {
        if (location.href === lastUrl) return
        lastUrl = location.href
        onRoute()
      }
      for (const k of ['pushState', 'replaceState']) {
        const orig = history[k]
        history[k] = function (...a) {
          const r = orig.apply(this, a)
          check()
          return r
        }
      }
      window.addEventListener('popstate', check)
      setInterval(check, 1000) // safety net for routers that keep a private history reference
      scheduleInject()
      Log.info('ready', location.href)
    }
    boot()
  })()
})()

})()
