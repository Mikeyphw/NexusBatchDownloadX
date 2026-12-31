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
