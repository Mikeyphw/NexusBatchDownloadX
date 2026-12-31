#!/usr/bin/env python3
import hashlib
from pathlib import Path
import sys
import re
root = Path(__file__).resolve().parent
version = (root / "VERSION").read_text(encoding="ascii").strip()
assert re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){3}", version), "Expected four-part numeric VERSION"
release_base = b"https://github.com/Mikeyphw/NexusBatchDownloadX/releases/latest/download/"
source = (root / "upstream/NexusBatchDownload-2.6.0.user.js").read_bytes()
assert hashlib.sha256(source).hexdigest() == "18fba915f7083334daa961a2cc923345a2806ffbdf4e675bb037572eb4fbe706"
header, end, body = source.partition(b"// ==/UserScript==")
assert end and b"// @license     GPL-3.0-or-later" in header
replacements = {
    b"// @name        Nexus Batch Download (Listing Pages)": b"// @name        Nexus Batch Download X",
    b"// @version     2.6.0": b"// @version     " + version.encode("ascii"),
    b"// @namespace   NexusBatchDownload": b"// @namespace   https://github.com/Mikeyphw/NexusBatchDownloadX",
}
for a, b in replacements.items():
    assert header.count(a) == 1
    header = header.replace(a,b)
header = b"\n".join(line for line in header.split(b"\n")
                    if not line.startswith((b"// @downloadURL", b"// @updateURL")))
header += (b"// @grant       GM_deleteValue\n// @connect     127.0.0.1\n"
           b"// @downloadURL " + release_base + b"NexusBatchDownloadX.user.js\n"
           b"// @updateURL   " + release_base + b"NexusBatchDownloadX.meta.js\n")
# Exact source-bound hooks. Cinderbox stays in the private userscript scope.
hooks = {
    b"    async function startRun(keys, opts = {}) {":
        b"""    let cinderboxBatchActive = false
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
      CINDERBOX_PANEL.mount(p, {entries:cinderboxEntries,canStart:canStartCinderbox,start:startCinderboxBatch,close:()=>closePanel()})
    }
    async function startRun(keys, opts = {}) {
      if (cinderboxBatchActive) return toast('Stop Cinderbox link requests before starting another download run.')""",
    b"        if (run.active) releaseLock()":
        b"        if (cinderboxBatchActive) CINDERBOX_USF.stop()\n        if (run.active || cinderboxBatchActive) releaseLock()",
    b"if (run.active && cfg.WarnOnLeave && Date.now() > quietLeaveUntil)":
        b"if ((run.active || cinderboxBatchActive) && cfg.WarnOnLeave && Date.now() > quietLeaveUntil)",
    b'            <button class="nbd-icon" data-act="settings" title="Settings" aria-label="Settings">${ICON.gear}</button>':
        b'            <button type="button" class="nbd-icon nbd-cb-tool" data-act="cinderbox" title="Cinderbox" aria-label="Cinderbox">${ICON.box}<span>Cinderbox</span></button>\n'
        b'            <button class="nbd-icon" data-act="settings" title="Settings" aria-label="Settings">${ICON.gear}</button>',
    b"""        case 'settings':
          openSettings()
          break""":
        b"""        case 'cinderbox':
          if (e.isTrusted) openCinderbox()
          break
        case 'settings':
          openSettings()
          break""",
    b"""          <div class="nbd-section-title">Saved files</div>
          ${libraryFields()""":
        b"""          <div class="nbd-section-title">Cinderbox</div>
          <div class="nbd-data-row"><div class="nbd-field-text">Native mod manager<div class="nbd-field-hint">Pair, register, start and manage Stardew Valley batches.</div></div><button class="nbd-btn nbd-ghost" data-act="cb-open">Open Cinderbox</button></div>
          <div class="nbd-field"><div class="nbd-field-text"><label for="nbd-cb-default-slots">Native in-flight jobs</label><div class="nbd-field-hint">The native archive transfer worker remains serial.</div></div><select id="nbd-cb-default-slots" aria-label="Native in-flight jobs">${[1,2,3,4].map(v=>'<option value="'+v+'"'+(CINDERBOX_PANEL.slots()===v?' selected':'')+'>'+v+'</option>').join('')}</select></div>
          <div class="nbd-section-title">Saved files</div>
          ${libraryFields()""",
    b"      p.body.addEventListener('change', onEdit)":
        b"""      p.body.addEventListener('change', e=>{
        if(e.isTrusted && e.target.id==='nbd-cb-default-slots') { CINDERBOX_PANEL.setSlots(e.target.value);flashSaved() }
      })
      p.body.addEventListener('change', onEdit)""",
    b"""        else if (b.dataset.act === 'd-export') exportList()""":
        b"""        else if (b.dataset.act === 'cb-open') { if(e.isTrusted) openCinderbox() }
        else if (b.dataset.act === 'd-export') exportList()""",
    b"            cfg = sanitizeConfig({ ...DEFAULTS })":
        b"            CINDERBOX_PANEL.setSlots(1)\n            cfg = sanitizeConfig({ ...DEFAULTS })",
    b"        GM_registerMenuCommand('Open download list', () => openList())":
        b"        GM_registerMenuCommand('Open download list', () => openList())\n        GM_registerMenuCommand('Cinderbox', () => openCinderbox())",
    b"          toggleMenu(p, b, [\n            {\n              label: 'Copy as text',":
        b"          toggleMenu(p, b, [\n            { label: 'Open Cinderbox', icon: ICON.box, fn: () => openCinderbox() },\n            {\n              label: 'Copy as text',",
    b"    @media (prefers-reduced-motion:reduce){.nbd-ui,.nbd-ui *{animation:none!important;transition:none!important}}":
        b"""    .nbd-cb-tool{display:inline-flex;align-items:center;gap:4px;width:auto;padding:0 7px;font-size:12px;font-weight:700;color:var(--nbd-text)}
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
    @media (prefers-reduced-motion:reduce){.nbd-ui,.nbd-ui *{animation:none!important;transition:none!important}}""",
}
# CB-MOD20: export an inert machine-readable catalog even when optional HTML/pictures are disabled.
hooks.update({
    b"      const out = []\n      if (cfg.ModInfo && libraryOn()) for (const r of recs)":
        b"""      const out = []
      const batch = recs.filter(r => r.game === 'stardewvalley')
      if (batch.length) out.push({ name: 'cinderbox-batch.json', bytes: cinderboxCatalog(batch) })
      if (cfg.ModInfo && libraryOn()) for (const r of recs)""",
    b"    function zipExtras(items, part) {":
        b"""    function cinderboxCatalog(records) {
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
    function zipExtras(items, part) {""",
    b"      if (run.mode !== 'folder' || !run.dir || !run.catalog.size || !(cfg.Catalog || (cfg.ModInfo && libraryOn()))) return":
        b"      if (run.mode !== 'folder' || !run.dir || !run.catalog.size) return",
    b"      const recs = mergeCatalog(await readCatalog(run.dir), [...run.catalog.keys()].map(mk => catalogRecord(mk, 0)))":
        b"""      const current = [...run.catalog.keys()].map(mk => catalogRecord(mk, 0))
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
      }""",
})
# Extend the existing exact start-panel hook rather than mutating the pinned upstream.
key=b"    async function startRun(keys, opts = {}) {"
hooks[key]=hooks[key].replace(
    b"canStart:canStartCinderbox,start:startCinderboxBatch,close:()=>closePanel()",
    b"""canStart:canStartCinderbox,start:startCinderboxBatch,exportZip:()=>{
        const keys=[...bucket.entries()].filter(([,e])=>e.mod.gameDomain==='stardewvalley').map(([k])=>k)
        closePanel()
        return startRun(keys,{mode:'zip'})
      },close:()=>closePanel()""")
for a,b in hooks.items():
    assert body.count(a) == 1, f"Upstream hook identity changed: {a[:100]!r}"
    body = body.replace(a,b)
built = (header + end + b"\n;(function () {\n'use strict'\n" +
         (root / "src/cinderbox-probe.js").read_bytes() + b"\n" +
         (root / "src/cinderbox-panel.js").read_bytes() + b"\n" + body + b"\n})()\n")
outputs = {
    root / "NexusBatchDownloadX.user.js": built,
    root / "NexusBatchDownloadX.meta.js": header + end + b"\n",
}
for out, data in outputs.items():
    if "--check" in sys.argv:
        assert out.read_bytes() == data, f"Generated file differs: {out.name}"
    else:
        out.write_bytes(data)
print("Upstream SHA-256 verified; exact Cinderbox UI/transport hooks applied.")
