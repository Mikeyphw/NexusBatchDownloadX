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
