import { installedVersion, type UpdateInfo } from './protocol.ts'

export function updatePanel(blocked:()=>boolean){
  const el=(id:string)=>document.getElementById(id)!
  const banner=el('updateNotice')
  const help=el('updateHelp')
  let info:UpdateInfo|undefined
  let timer:number|undefined
  let checking=false

  function sync(){
    const now=Date.now()
    banner.hidden=!info?.latest || info.nextCheck<=now || (info.laterUntil??0)>now || blocked()
  }
  function receive(value:UpdateInfo){
    if(value.installed!==installedVersion) return
    if(value.latest!==info?.latest) help.hidden=true
    info=value
    el('updateTitle').textContent='Update available · v'+(value.latest??'')
    sync()
    const now=Date.now()
    const next=Math.min(value.nextCheck,(value.laterUntil??0)>now?value.laterUntil!:Infinity)
    window.clearTimeout(timer)
    timer=window.setTimeout(()=>void check(),Math.max(1000,next-now))
  }
  async function check(){
    sync()
    if(checking || document.hidden) return
    if(info && info.nextCheck>Date.now()) return receive(info)
    checking=true
    try{ receive(await orca.plugin.request('room.updates',{},{timeoutMs:12000})) }
    catch{ timer=window.setTimeout(()=>void check(),3600000) }
    finally{ checking=false }
  }
  function explain(message:string){
    help.textContent=message
    help.hidden=!message
  }
  function bind(){
    el('installedVersion').textContent='Ariadne’s Wake v'+installedVersion
    el('updateCurrent').textContent='Installed v'+installedVersion
    const observer=new MutationObserver(sync)
    document.querySelectorAll('dialog').forEach(dialog=>observer.observe(dialog,{attributeFilter:['open']}))
    observer.observe(el('mobileBar'),{attributeFilter:['hidden']})
    orca.plugin.on('room.updateDeferred',receive)
    document.addEventListener('visibilitychange',()=>void check())
    el('updateLater').onclick=async()=>{
      if(!info?.latest || banner.hidden || blocked()) return
      const later=info.latest
      receive({...info,laterUntil:Date.now()+86400000})
      try{ receive(await orca.plugin.request('room.updates',{later},{timeoutMs:12000})) }
      catch{/* Keep the local reminder deferred even if the worker disconnected. */}
    }
    el('updateNotes').onclick=async()=>{
      if(!info?.latest || banner.hidden || blocked()) return
      const url='https://github.com/SOTAmachine/orca-roundtable/releases/tag/v'+encodeURIComponent(info.latest)
      const result=await orca.shell?.openExternal(url).catch(()=>undefined)
      explain(result?.opened || result?.reason==='cancelled'?'':'Read the release notes at '+url)
    }
    el('updateOpen').onclick=async()=>{
      if(!info?.latest || banner.hidden || blocked()) return
      const opened=await orca.plugin.request('room.updatePage',{version:info.latest}).catch(()=>false)
      explain((opened?'Choose Update or Review update. If the page didn’t open, go to ':'Go to ')+
        'Settings → Plugins → Updates and select Ariadne’s Wake.')
    }
    void check()
  }
  return {bind,sync}
}
