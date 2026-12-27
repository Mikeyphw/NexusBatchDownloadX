// Hosted real-browser qualification. Synthetic page and loopback replies only.
// Run: node tests/ui.browser.js (Playwright + Chromium installed).
const assert=require('node:assert/strict')
const {chromium}=require('playwright')
const fs=require('node:fs')
const built=fs.readFileSync(__dirname+'/../NexusBatchDownloadX.user.js','utf8')
const version=fs.readFileSync(__dirname+'/../VERSION','utf8').trim()
;(async()=>{
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']})
  try {
    for (const width of [1024,360]) {
      const page=await browser.newPage({viewport:{width,height:800}})
      await page.route('**/*',route=>route.request().url()==='https://www.nexusmods.com/stardewvalley/mods'?
        route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><title>Fixture</title></head><body><main><h1>Mods fixture</h1></main></body></html>'}):route.abort())
      await page.addInitScript(version=>{
        const storage=new Map([['NexusBatchDownload.bucket',JSON.stringify({v:2,entries:[{
          mod:{gameDomain:'stardewvalley',modId:'1',name:'Fixture',baseUrl:'https://www.nexusmods.com/stardewvalley/mods/1'},
          file:{id:'2',name:'Fixture archive',sizeKB:1}
        }]})]])
        const calls=[],menus=[]
        window.__fixture={calls,menus,storage}
        window.GM_info={script:{version},scriptHandler:'Tampermonkey'}
        window.unsafeWindow=window
        window.GM_getValue=(k,d)=>storage.get(k)??d
        window.GM_setValue=(k,v)=>storage.set(k,v)
        window.GM_deleteValue=k=>storage.delete(k)
        window.GM_registerMenuCommand=(k)=>menus.push(k)
        window.GM_addValueChangeListener=()=>{}
        window.GM_addStyle=css=>{const style=document.createElement('style');style.textContent=css;document.head.append(style)}
        let batch=null,received=0
        window.GM_xmlhttpRequest=r=>{
          if(!r.url.startsWith('http://127.0.0.1:38473/')) {
            queueMicrotask(()=>r.onload?.({status:404,finalUrl:r.url,responseText:''}));return {abort(){}}
          }
          const route=new URL(r.url).pathname
          calls.push(route)
          let data,status=200
          if(route==='/usf2/hello')data={protocol:'cb-usf2',challenge:'C'.repeat(32)}
          else if(route==='/usf2/pair')data={protocol:'cb-usf2',token:'T'.repeat(43),ttl_ms:60000}
          else if(route==='/usf2/ping')data={protocol:'cb-usf2',nonce:r.headers['X-CB-Nonce'],pings:1}
          else if(route.startsWith('/usf3/')) {
            batch=r.headers['X-CB-Batch']
            const op=route.split('/').pop()
            if(op==='page')received=1
            data={protocol:'cb-usf3',game:'stardewvalley',batch,total:1,received,offset:0,
              items:op==='page'||op==='status'?'1:2':'',state:op==='commit'?'REGISTERED':'STAGING'}
          } else {status=409;data={error:'refused'}}
          queueMicrotask(()=>r.onload({status,finalUrl:r.url,responseText:JSON.stringify(data)}))
          return {abort(){}}
        }
      },version)
      await page.goto('https://www.nexusmods.com/stardewvalley/mods')
      await page.addScriptTag({content:built})
      const toolbar=page.locator('#nbd-bar [data-act="cinderbox"]')
      await toolbar.waitFor({state:'visible',timeout:10000})
      assert.equal(await page.evaluate(()=>__fixture.calls.length),0)
      await toolbar.dispatchEvent('click')
      assert.equal(await page.getByRole('dialog',{name:'Cinderbox'}).count(),0)
      await toolbar.click()
      const panel=page.getByRole('dialog',{name:'Cinderbox'})
      await panel.waitFor()
      assert.equal(await page.evaluate(()=>__fixture.calls.length),0)
      const bounding=await panel.boundingBox()
      assert(bounding&&bounding.x>=-1&&bounding.x+bounding.width<=width+1)
      await panel.getByRole('button',{name:'Pair once & test'}).dispatchEvent('click')
      assert.equal(await page.evaluate(()=>__fixture.calls.length),0)
      page.once('dialog',dialog=>dialog.accept('123456789'))
      await panel.getByRole('button',{name:'Pair once & test'}).click()
      await panel.getByText('Connection authenticated · reply #1').waitFor()
      assert.equal(await page.evaluate(()=>__fixture.calls.length),3)
      assert(!(await panel.textContent()).includes('123456789'))
      assert(!(await panel.textContent()).includes('T'.repeat(43)))
      await panel.getByRole('button',{name:'Register list'}).click()
      await panel.getByRole('button',{name:'Back',exact:true}).click()
      assert.equal(await page.evaluate(()=>__fixture.calls.length),3)
      await panel.getByRole('button',{name:'Register list'}).click()
      await panel.getByRole('button',{name:'Confirm',exact:true}).click()
      await panel.getByText(/Registered 1\/1 files/).waitFor()
      assert.equal(await page.evaluate(()=>__fixture.calls.length),6)
      await panel.locator('[data-cb-key="close"]').click()
      await page.locator('#nbd-bar [data-act="settings"]').click()
      const settings=page.getByRole('dialog',{name:'Settings'})
      const choice=settings.locator('#nbd-cb-default-slots')
      await choice.focus()
      await choice.press('ArrowDown')
      await choice.press('ArrowDown')
      assert.equal(await choice.inputValue(),'3')
      await settings.getByRole('button',{name:'Open Cinderbox'}).click()
      await panel.waitFor()
      assert.equal(await panel.getByLabel('Maximum in-flight native jobs').inputValue(),'3')
      assert.equal(await page.evaluate(()=>__fixture.menus.filter(x=>x.startsWith('Cinderbox')).length),1)
      await page.close()
      console.log('Generated UI browser fixture '+width+'px PASS')
    }
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
