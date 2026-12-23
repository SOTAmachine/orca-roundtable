import type { OrcaWorkerApi } from 'orca/worker'
import { chatName, ids, needsFull, selectable, validModel, freeDeepSeek, type Agent, type Catalog, type Models, type PhoneStart, type Roster } from './protocol.ts'
import { configuredChair, listChairs, local, LocalCommandError } from './chair.ts'
import type { Room } from './meeting.ts'
import { defaultFocus, isFocusMode } from './focus.ts'
import { adaptiveBounds } from './adaptive.ts'

export function phoneOptions(room:Room,roster:Roster,chair?:string,automatic=room.autoChair) {
  const models={...room.models,opencode:freeDeepSeek}
  const people = ids.filter(id=>selectable(roster.states[id]) && !needsFull(id,models[id]) &&
    !roster.viaOpenCode?.some(other=>other===id) && (id!=='opencode' || roster.freeDeepSeekListed))
  const previous = people.filter(id=>room.people.includes(id))
  const defaults = previous.length>=2 ? previous : people.slice(0,2)
  const budgets=Array.from({length:people.length+1},(_,n)=>{
    const b=adaptiveBounds(n,{positions:true,chair:!!chair && automatic})
    return {requests:b.requests,minutes:b.ms/60000}
  })
  return {chair,format:room.format==='chat'?'chat' as const:room.length==='fixed'?'debate' as const:'adaptive' as const,web:room.web,focus:defaultFocus,budgets,
    people:people.map(id=>({id,name:chatName(id,models,people),selected:defaults.includes(id)}))}
}

export type Options = Omit<ReturnType<typeof phoneOptions>,'budgets'> & {budgets?:{requests:number;minutes:number}[]}
export type PhoneCatalog=(agent:Agent,signal:AbortSignal)=>Promise<Catalog>
export function offeredModels(agent:Agent,catalog:Catalog) {
  const models=catalog.models.filter(m=>validModel(m.id) && !!m.id && !needsFull(agent,m.id))
    .map(({id,label})=>({id,label}))
  if(!needsFull(agent)) models.unshift({id:'',label:'Provider default'})
  return models
}
export function parseStart(body:string,options:Options,offered=new Map<Agent,Set<string>>()):PhoneStart|undefined {
  let input
  try {input=JSON.parse(body)} catch {return}
  const {text,people,format,web,focus} = input ?? {}
  if(focus!==undefined && !isFocusMode(focus)) return
  if (typeof text!=='string' || !text.trim() || text.length>2000 || text.includes('\0') ||
      !Array.isArray(people) || people.length<2 || people.length>ids.length || new Set(people).size!==people.length ||
      !people.every(id=>options.people.some(item=>item.id===id)) || typeof web!=='boolean' ||
      (format!=='chat' && format!=='debate' && !(format==='adaptive' && options.budgets?.[people.length]))) return
  const models:Partial<Models>={}
  // The browser can select only models previously offered for this seat in
  // this tab. It cannot set a manual model ID, a tool mode or tuning flags.
  const choices=input.modelChoices
  if(choices!==undefined){
    if(!choices || typeof choices!=='object' || Array.isArray(choices)) return
    for(const [key,value] of Object.entries(choices)){
      const id=ids.find(agent=>agent===key)
      if(!id || !people.includes(id) || !validModel(value) || needsFull(id,value) || !offered.get(id)?.has(value)) return
      models[id]=value
    }
  }
  if(people.includes('opencode')) models.opencode=freeDeepSeek
  const ceiling=format==='adaptive'?options.budgets![people.length].requests+Number(web):undefined
  return {text:text.trim(),people:people as Agent[],format,web,...(ceiling?{ceiling}:{}),...(focus?{focus}:{}),...(Object.keys(models).length?{models}:{})}
}

const key = 'phone-launcher-v1'
type Saved = {workspace:string;page:string;url:string}
type Tab = {url:string;stop:()=>void;connected:()=>boolean}
type Open = (options:Options,closed:()=>void,restorePage:(url:string)=>Promise<void>,refresh:()=>Promise<Options>)=>Promise<Tab>

// Remember where to open the blank form. The URL stored here has no ticket,
// and a restarted worker always issues a fresh one for its own browser tab.
export function phoneLauncher(orca:OrcaWorkerApi,call:typeof local,load:()=>Promise<Room>,
    roster:()=>Promise<Roster>,open:Open) {
  let saved:Saved|undefined
  let tab:Tab|undefined
  let error:string|undefined
  let stage='load the phone setting'
  let disposed=false
  const controller=new AbortController()
  const signal=controller.signal
  let choices:{name:string;id:string}[]=[]
  const status=()=>({enabled:!!saved,ready:!!tab?.connected(),...(error?{error}:{}),
    ...(choices.length && !saved?{workspaces:choices}:{})})
  const changed=()=>{if(!disposed) orca.panels.post('room.phoneChanged',{})}
  async function listWorkspaces(){
    const {worktrees}=await call(['worktree','list'],signal)
    return worktrees.filter((w:any)=>w.hostId==='local' && !w.isArchived && typeof w.id==='string' && typeof w.path==='string')
      .map((w:any)=>({id:w.id,name:w.path.split(/[\\/]/).pop()+' · '+w.displayName}))
  }
  async function launch(requested?:string) {
    let workspace=saved?.workspace
    if(!workspace && requested){
      stage='find the selected workspace'
      choices=await listWorkspaces()
      workspace=choices.find(item=>item.id===requested)?.id
      if(!workspace) throw Error()
    }
    const selector=!workspace ? 'active' : workspace.startsWith('folder:') ? workspace : 'id:'+workspace
    stage='read the advisory board settings'
    async function options(){
      // Refresh only the selected bot. A read-only Start preview must not
      // migrate settings, connect a different bot or reveal other names.
      const [room,accounts,chair]=await Promise.all([load(),roster(),configuredChair(orca.storage)])
      const listing=chair && await listChairs(signal,call)
      signal.throwIfAborted()
      if(listing?.error) throw Error(listing.error)
      return phoneOptions(room,accounts,listing?.bots.find(bot=>bot.id===chair?.bot.id)?.name,!!chair?.automatic)
    }
    const initial=await options()
    signal.throwIfAborted()
    const previous=tab
    previous?.stop()
    stage='prepare the local Start page'
    const next=await open(initial,()=>{
      if(tab===next){tab=undefined;changed()}
    },async url=>{
      // Reload loses the in-memory reconnect ticket. Only navigate our exact
      // saved page, and only while the old connection is still down.
      if(tab!==next || disposed || !saved || tab.connected()) return
      const target=saved
      const {tabs}=await call(['tab','list','--worktree',target.workspace.startsWith('folder:')?target.workspace:'id:'+target.workspace],signal)
      if(tab!==next || disposed || tab.connected() || saved!==target) return
      if(!tabs.some((t:any)=>t.browserPageId===target.page && t.url===target.url)) {
        next.stop()
        return
      }
      await call(['goto','--page',target.page,'--expect-url',target.url,'--url',url],signal)
    },options)
    tab=next
    try {
      signal.throwIfAborted()
      let page:string|undefined
      if(saved?.page && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(saved.url)) {
        stage='find the saved tab'
        const {tabs}=await call(['tab','list','--worktree',selector],signal)
        if(tabs.some((t:any)=>t.browserPageId===saved!.page && t.url===saved!.url)) {
          await call(['goto','--page',saved.page,'--expect-url',saved.url,'--url',next.url],signal)
          page=saved.page
        }
      }
      stage='create a browser tab in the saved workspace'
      if(!page) {
        try {page=(await call(['tab','create','--worktree',selector,'--url',next.url],signal)).browserPageId}
        catch(reason) {
          if(!workspace && reason instanceof LocalCommandError && reason.code==='selector_not_found'){
            choices=await listWorkspaces()
            if(choices.length) {next.stop();error='Choose a workspace for the Start tab.';return}
          }
          throw reason
        }
      }
      if(!page) throw Error()
      stage='identify the Start tab workspace'
      if(!workspace) workspace=(await call(['tab','show','--page',page],signal)).tab?.worktreeId
      if(typeof workspace!=='string' || !workspace) throw Error()
      stage='save the Start tab setting'
      const config={workspace,page,url:new URL(next.url).origin+'/'}
      // A new connection ticket alone never changes the saved Start tab.
      if(saved?.workspace!==workspace || saved.page!==page || saved.url!==config.url)
        await orca.storage.set(key,config)
      saved=config
      choices=[]
      error=undefined
    } catch(err){next.stop();throw err}
  }
  const failed=(reason?:unknown)=>{error='Could not '+stage+'. Open a local workspace and try again.'+
    (reason instanceof LocalCommandError?' ('+reason.code+')':'')}
  let queue=Promise.resolve().then(async()=>{
    const config=await orca.storage.get(key) as Saved|null
    if(!config?.workspace || disposed) return
    saved=config
    // Orca can start the status bar worker before its workspace is ready.
    for(const delay of [0,3000,10000]){
      if(disposed) return
      if(delay) await new Promise(resolve=>setTimeout(resolve,delay).unref())
      if(disposed) return
      try {await launch();changed();return} catch(err) {failed(err)}
    }
  }).catch(failed)
  orca.panels.handle('room.phone',async ({action,workspace})=>{
    if(action==='status') return status()
    queue=queue.then(async()=>{
      if(disposed) return
      if(action==='disable'){
        stage='remove the Start tab setting'
        tab?.stop()
        await orca.storage.delete(key)
        saved=undefined
        error=undefined
      } else if((action==='enable' && !saved) || (action==='reopen' && saved)) await launch(workspace)
    }).catch(failed)
    await queue
    changed()
    return status()
  })
  return ()=>{disposed=true;controller.abort();tab?.stop()}
}
