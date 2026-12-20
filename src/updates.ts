import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { installedVersion as installed, type UpdateInfo } from './protocol.ts'

const catalog='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
const plugin='sotamachine.roundtable'
const day=86_400_000
const key='catalog-update-v1'
const stable=(s:unknown):s is string=>typeof s==='string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(s)

function newer(a:string,b:string){
  const parts=b.split('.').map(Number)
  return (a.split('.').map((n,i)=>Number(n)-parts[i]).find(n=>n!==0)??0)>0
}

export function offeredRelease(data:unknown,installed:string,host?:string){
  const rows=(data as {plugins?:unknown[]}|null)?.plugins
  if(!Array.isArray(rows) || !stable(installed)) return
  const row=rows.find(p=>(p as {id?:unknown}|null)?.id===plugin) as {releases?:unknown[]}|undefined
  if(!Array.isArray(row?.releases)) return
  let latest=installed
  for(const item of row.releases){
    const r=item as {version?:unknown;minimumOrca?:unknown}|null
    if(!stable(r?.version) || !newer(r.version,latest)) continue
    if(r.minimumOrca!==undefined && (!stable(r.minimumOrca) || stable(host) && newer(r.minimumOrca,host))) continue
    latest=r.version
  }
  return latest===installed?undefined:latest
}

export async function publicCatalog(){
  // Only a fixed public URL. No identity, meeting data or auth headers.
  const response=await fetch(catalog,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(7000)})
  if(!response.ok || !response.body) throw Error('Catalog unavailable')
  const chunks:Buffer[]=[]
  let size=0
  const reader=response.body.getReader()
  for(;;){
    const {done,value:chunk}=await reader.read()
    if(done) break
    size+=chunk.length
    if(size>12*1024*1024){
      await reader.cancel()
      throw Error('Catalog too large')
    }
    chunks.push(Buffer.from(chunk))
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

// This fixed Orca link opens a listing. It cannot install, approve or restart
// Ariadne’s Wake. Neither catalog data nor panel input supplies a URL or executable.
function openListing(){
  const link='orca://plugins/sotamachine.roundtable?catalog=community'
  const root=process.env.SystemRoot
  const program=process.platform==='darwin'?'/usr/bin/open'
    :process.platform==='linux'?'/usr/bin/xdg-open'
    :process.platform==='win32' && root && isAbsolute(root)?join(root,'explorer.exe'):undefined
  if(!program) return Promise.resolve(false)
  return new Promise<boolean>(resolve=>{
    execFile(program,[link],{shell:false,windowsHide:true,timeout:4500},error=>resolve(!error))
  })
}

export function registerUpdates(orca:OrcaWorkerApi,load:()=>Promise<unknown>=publicCatalog,now=Date.now,open=openListing){
  let cache:UpdateInfo|undefined
  let queue=Promise.resolve()
  async function save(info:UpdateInfo){
    cache=info
    await orca.storage.set(key,info).catch(()=>{})
  }
  async function check(later?:string):Promise<UpdateInfo>{
    const time=now()
    const previous=cache??await orca.storage.get(key).catch(()=>null) as UpdateInfo|null
    const valid=previous?.installed===installed && Number.isSafeInteger(previous.nextCheck) &&
      previous.nextCheck<=time+day && (previous.latest===undefined || stable(previous.latest) && newer(previous.latest,installed)) &&
      (previous.laterUntil===undefined || Number.isSafeInteger(previous.laterUntil) && previous.laterUntil<=time+day)
    let info:UpdateInfo
    if(valid && previous.nextCheck>time) info=cache=previous
    else {
      info={installed,nextCheck:time+day}
      try{
        const latest=offeredRelease(await load(),installed,process.env.ORCA_APP_VERSION)
        if(latest) info.latest=latest
      }catch{/* Offline or incomplete catalog. Never block launch or announce a stale update. */}
      if(valid && info.latest && previous.latest===info.latest && previous.laterUntil && previous.laterUntil>time)
        info.laterUntil=previous.laterUntil
      await save(info)
    }
    if(later && later===info.latest){
      info={...info,laterUntil:time+day}
      await save(info)
      orca.panels.post('room.updateDeferred',info)
    }
    return info
  }
  orca.panels.handle('room.updates',(input,{panel})=>{
    if(panel.contributionId!=='roundtable') throw Error('Desktop panel only')
    const result=queue.then(()=>check(input?.later))
    queue=result.then(()=>{},()=>{})
    return result
  })
  orca.panels.handle('room.updatePage',({version},{panel,signal})=>{
    if(panel.contributionId!=='roundtable'|| signal.aborted || !cache?.latest || version!==cache.latest ||
      (cache.laterUntil??0)>now() || cache.nextCheck<=now()) return false
    return open()
  })
}
