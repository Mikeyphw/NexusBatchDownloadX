const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm'),fs=require('node:fs')
const source=fs.readFileSync(__dirname+'/../src/cinderbox-panel.js','utf8')
// Minimal DOM fixture: real browser coverage belongs to ui.browser.js.
class Element {
  constructor(tag){this.tagName=tag;this.children=[];this.dataset={};this.handlers={};this.attrs={};this.className='';this.textContent='';this.disabled=false;this.isConnected=true;this.scrollTop=0;this.classList={add:x=>{this.className+=' '+x}}}
  append(...nodes){this.children.push(...nodes)}
  prepend(...nodes){this.children.unshift(...nodes)}
  replaceChildren(...nodes){for(const child of this.children)child.detach();this.children=nodes}
  detach(){this.isConnected=false;for(const child of this.children)child.detach()}
  setAttribute(key,value){this.attrs[key]=value}
  addEventListener(name,cb){this.handlers[name]=cb}
  all(){return this.children.flatMap(x=>[x,...x.all()])}
  contains(x){return this.all().includes(x)}
  querySelectorAll(sel){return this.all().filter(x=>sel==='[data-cb-key]'?x.dataset.cbKey!==undefined:sel==='.nbd-cb-confirm'?x.className.includes('nbd-cb-confirm'):false)}
  querySelector(sel){return this.querySelectorAll(sel)[0]||null}
  focus(){}
  scrollIntoView(){}
  dispatch(trusted,name='click'){this.handlers[name]?.({isTrusted:trusted,preventDefault(){},stopPropagation(){}})}
}
function fixture(){
  const calls=[],storage=new Map(),p={body:new Element('body'),footer:new Element('footer'),closed:false}
  let paired=false,running=false,registered=false,resolveStart
  const snapshot={batch:'a'.repeat(64),total:1,offset:0,installed:0,discarded:0,unverified:0,counts:{READY:1},paused:false,
    rows:[{index:0,item:'1:2',state:'READY',reason:'AWAITING_LINK',rank:0,bytes:0,retryable:false}],revision:1}
  const api={
    connection:()=>({paired,seconds:90}),saved:()=>({running,pending:null,run:registered?{id:snapshot.batch,total:1}:null}),
    prepareConnection:async()=>null,openApp:()=>{},
    pair:async code=>{calls.push(['pair',code]);paired=true;return {pings:1}},
    test:async()=>{calls.push(['test']);return {pings:2}},revoke:async()=>{paired=false;calls.push(['revoke'])},
    registerSelection:async entries=>{calls.push(['register',entries]);registered=true;return {batch:snapshot.batch,total:1,received:1}},
    resumeBatch:async()=>{},forgetPending:()=>{},forgetSession:()=>{paired=false},stop:()=>{calls.push(['stop']);running=false;resolveStart?.({state:'STOPPED'})},
    status:async()=>{calls.push(['status']);return snapshot},
    control:async(s,action,index)=>{assert.equal(s,snapshot);calls.push(['control',action,index]);return {...s,paused:true}},
    safeError:()=> 'Test refusal'
  }
  const context=vm.createContext({CINDERBOX_USF:api,document:{createElement:t=>new Element(t),activeElement:null},
    window:{prompt:()=> '123456789'},GM_getValue:(k,d)=>storage.get(k)??d,GM_setValue:(k,v)=>storage.set(k,v)})
  vm.runInContext(source+'\nthis.panel=CINDERBOX_PANEL',context)
  const entries=[{mod:{gameDomain:'stardewvalley',modId:'1'},file:{id:'2'}}]
  const options={entries:()=>entries.map(e=>({...e,mod:{...e.mod},file:{...e.file}})),canStart:()=>!running,
    start:(frozen,slots,onProgress)=>{calls.push(['start',frozen,slots]);running=true;onProgress({state:'WAIT',review:0,active:1,blocked:0});return new Promise(r=>{resolveStart=r})},
    close:()=>{p.closed=true}}
  context.panel.mount(p, options)
  const get=key=>[...p.body.all(),...p.footer.all()].find(x=>x.dataset.cbKey===key)
  const click=async(key,trusted=true)=>{const b=get(key);assert.ok(b,key);b.dispatch(trusted);await new Promise(r=>setImmediate(r))}
  return {api,calls,get,click,p,context,options}
}
test('panel has no implicit network, refuses synthetic events and requires explicit registration/start/control confirmation',async()=>{
  const f=fixture()
  assert.equal(f.calls.length,0);assert.equal(f.get('register').disabled,true)
  await f.click('pair',false);assert.equal(f.calls.length,0)
  await f.click('pair');assert.deepEqual(f.calls[0],['pair','123456789'])
  assert(!f.p.body.all().some(x=>x.textContent.includes('123456789')))
  await f.click('register');assert.equal(f.calls.length,1)
  await f.click('abort');assert.equal(f.calls.length,1)
  await f.click('register');await f.click('confirm',false);assert.equal(f.calls.length,1)
  await f.click('confirm');assert.equal(f.calls[1][0],'register')
  await f.click('refresh');assert.equal(f.calls[2][0],'status')
  await f.click('pause-batch');assert.equal(f.calls.length,3)
  await f.click('confirm');assert.deepEqual(f.calls[3],['control','PAUSE_BATCH',0])
  await f.click('start');assert.equal(f.calls.length,4)
  await f.click('confirm');assert.equal(f.calls[4][0],'start')
  await f.click('stop');assert.equal(f.calls[5][0],'stop')
  assert.equal(f.get('stop').disabled,true)
})
test('closing and reopening the panel does not issue a request or start a run',async()=>{
  const f=fixture();await f.click('pair');await f.click('close')
  const n=f.calls.length
  f.p.closed=false;f.context.panel.mount(f.p,f.options)
  assert.equal(f.calls.length,n)
  assert.equal(f.get('test').disabled,false)
})
test('generated source hooks a single Cinderbox menu opener and toolbar/settings entry',()=>{
  const built=fs.readFileSync(__dirname+'/../NexusBatchDownloadX.user.js','utf8')
  assert.equal((built.match(/GM_registerMenuCommand\('Cinderbox/g)||[]).length,1)
  assert.match(built,/data-act="cinderbox" title="Cinderbox"/)
  assert.match(built,/data-act="cb-open"/)
  assert.match(built,/if \(e\.isTrusted\) openCinderbox\(\)/)
  assert.match(built,/if \(cinderboxBatchActive\) CINDERBOX_USF\.stop\(\)/)
})
test('Download with Cinderbox waits for wake/authentication, then registers and starts exactly once',async()=>{
  const f=fixture()
  await f.click('pair')
  let resolveWake
  f.api.prepareConnection=()=>{f.calls.push(['prepare']);return new Promise(r=>{resolveWake=r})}
  await f.click('download')
  assert.equal(f.calls.length,1)
  await f.click('confirm',false)
  assert.equal(f.calls.length,1)
  await f.click('confirm')
  assert.deepEqual(f.calls.map(x=>x[0]),['pair','prepare'])
  resolveWake()
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(f.calls.map(x=>x[0]),['pair','prepare','register','start'])
  await f.click('stop')
})
test('stop while cold wake is pending prevents registration and download dispatch',async()=>{
  const f=fixture()
  await f.click('pair')
  let resolveWake
  f.api.prepareConnection=()=>new Promise(r=>{resolveWake=r})
  await f.click('download');await f.click('confirm');await f.click('stop')
  resolveWake();await new Promise(r=>setImmediate(r))
  assert.deepEqual(f.calls.map(x=>x[0]),['pair','stop'])
})


test('offline ZIP export works while unpaired without native calls',async()=>{
  const f=fixture()
  f.options.exportZip=()=>f.calls.push(['export-zip'])
  f.context.panel.mount(f.p,f.options)
  assert.equal(f.get('export-zip').disabled,false)
  assert.equal(f.get('register').disabled,true)
  await f.click('export-zip',false)
  assert.equal(f.calls.length,0)
  await f.click('export-zip')
  assert.deepEqual(f.calls,[['export-zip']])
})

test('generated ZIP extras always contain inert batch JSON with optional exports disabled',()=>{
  const built=fs.readFileSync(__dirname+'/../NexusBatchDownloadX.user.js','utf8')
  const start=built.indexOf('    function cinderboxCatalog(records)')
  const end=built.indexOf('    /* Nexus mod descriptions',start)
  assert(start>=0&&end>start)
  const rec={game:'stardewvalley',modId:123,name:'Fixture',summary:'Test',pictures:[],
    files:[{fileId:456,savedAs:'Fixture.zip',version:'2.0',nxm:'nxm://secret',key:'secret'}],
    url:'https://private.invalid',token:'secret'}
  const sandbox=vm.createContext({cfg:{Catalog:false,ModInfo:false},libraryOn:()=>false,
    modKey:()=> 'fixture',catalogRecord:()=>rec,run:{catalog:new Map([['fixture',rec]])}})
  vm.runInContext(built.slice(start,end)+'\nthis.extras=zipExtras',sandbox)
  const extras=sandbox.extras([{entry:{mod:{}}}],1)
  assert.equal(extras.length,1)
  assert.equal(extras[0].name,'cinderbox-batch.json')
  const catalog=JSON.parse(extras[0].bytes)
  assert.equal(catalog.app,'Cinderbox Companion Batch')
  assert.deepEqual(catalog.mods[0].files,[{fileId:'456',savedAs:'Fixture.zip',version:'2.0'}])
  assert(!extras[0].bytes.includes('secret'))
  assert(!extras[0].bytes.includes('private.invalid'))
})
