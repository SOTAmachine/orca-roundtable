import type { ResearchAnswer, ResearchSource } from './protocol.ts'
import { communityCatalog, localDay, nexusRepo } from './research.ts'
import {assetName,catalogBase,cleanRead,digest,githubBase,manifestUrl,utc,validSha,validVersion,type ReleaseRead} from './releaseCheck.ts'
import { boundedMetadata, offeredRelease, readPublicMetadata } from './updates.ts'

function publication(value:unknown){
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z)?$/.test(value)) return
  const time=Date.parse(value)
  // The publication day is the one the source states, in UTC. Only the Retrieved label uses the host's day.
  if(Number.isFinite(time) && new Date(time).toISOString().startsWith(value.slice(0,10))) return value.slice(0,10)
}

// Rebuild the two records from typed facts only. In particular, names,
// descriptions, release bodies, asset links and repository notes stay out.
function release(data:unknown):ResearchSource|undefined{
  const row=data as {tag_name?:unknown;html_url?:unknown;draft?:unknown;prerelease?:unknown;published_at?:unknown}
  const tag=row?.tag_name
  if(row?.draft!==false || row.prerelease!==false || typeof tag!=='string' ||
      !/^v?(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(tag)) return
  const url='https://github.com/'+nexusRepo+'/releases/tag/'+tag
  if(typeof row.html_url!=='string' || row.html_url.toLowerCase()!==url.toLowerCase()) return
  const date=publication(row.published_at)
  return {kind:'web',title:'GitHub release · direct read',url,...(date?{date}:{}),
    excerpt:'GitHub lists '+tag+' as the latest stable release.'}
}

function listing(data:unknown):ResearchSource|undefined{
  const plugins=(data as {plugins?:unknown[]})?.plugins
  if(!Array.isArray(plugins)) return
  const matches=plugins.filter((p):p is {releases:unknown[]}=>!!p && typeof p==='object' &&
    'id' in p && p.id==='sotamachine.roundtable' && 'releases' in p && Array.isArray(p.releases))
  if(matches.length!==1) return
  const releases=matches[0].releases.filter((r):r is Record<string,unknown>=>!!r && typeof r==='object' &&
    !('draft' in r && r.draft) && !('prerelease' in r && r.prerelease))
  // Compare the public listing regardless of the local Orca version. This
  // says nothing about eligibility, signature verification or install safety.
  const version=offeredRelease({plugins:[{id:'sotamachine.roundtable',releases}]},'0.0.0')
  if(!version) return
  const latest=releases.find(r=>r.version===version)
  if(!latest) return
  const date=publication(latest.publishedAt??latest.published_at)
  return {kind:'web',title:'Orca community catalog · direct read',url:communityCatalog,...(date?{date}:{}),
    excerpt:'The catalog lists '+version+' for sotamachine.roundtable.'}
}

// One explicit comparison replaces the model lookup. Both reads share
// one deadline. Keep a completed half if its peer fails or times out.
export async function readNexusComparison(parent:AbortSignal,request:typeof fetch=fetch,timeoutMs=7000,extended=false,host=process.env.ORCA_APP_VERSION):Promise<ResearchAnswer>{
  parent.throwIfAborted()
  const controller=new AbortController()
  const signal=AbortSignal.any([parent,controller.signal])
  const timer=setTimeout(()=>controller.abort(),Math.min(timeoutMs,7000))
  const day=localDay()
  const record:ReleaseRead={readAt:Date.now(),installed:host}
  const stopped=new Promise<undefined>(resolve=>signal.addEventListener('abort',()=>resolve(undefined),{once:true}))
  const read=async(kind:'catalog'|'release')=>{
    const raw=await Promise.race([readPublicMetadata(kind,signal,request),stopped])
    if(!raw || signal.aborted) return
    const item=kind==='catalog'?listing(raw):release(raw)
    if(item && extended){
      if(kind==='release') collectRelease(record,raw)
      else collectCatalog(record,raw,item)
    }
    if(item) item.excerpt+=' Retrieved '+day+'.'+(item.date?'':' No publication date supplied.')
    return item
  }
  try{
    const rows=await Promise.all([read('release').catch(()=>undefined),read('catalog').catch(()=>undefined)])
    if(extended && !signal.aborted) await Promise.race([complete(record,request,signal),stopped])
    parent.throwIfAborted()
    const clean=extended && cleanRead(record)
    return {official:true,text:JSON.stringify(rows.filter(Boolean)),...(clean?{record:clean}:{})}
  }finally{clearTimeout(timer)}
}

// Only the worker can supply this second, local record. No asset names, hashes,
// installed versions or extra fields are sent to advisors or included in prompts.
const plugin='sotamachine.roundtable'
const repo=nexusRepo.toLowerCase()
function collectRelease(r:ReleaseRead,raw:unknown){
  const release=raw as {tag_name:string;published_at?:unknown;assets?:{name?:unknown;digest?:unknown}[]}
  r.tag=release.tag_name
  r.published=utc(release.published_at)
  const assets=release.assets
  if(Array.isArray(assets) && assets.length<=40 && assets.every(a=>assetName(a?.name) && (a.digest==null || digest(a.digest))))
    r.assets=assets.map(a=>({name:a.name as string,...(digest(a.digest)?{digest:a.digest}:{})}))
}
function collectCatalog(r:ReleaseRead,raw:unknown,item:ResearchSource){
  const version=/^The catalog lists (\d+\.\d+\.\d+) for /.exec(item.excerpt??'')?.[1]
  if(!validVersion(version)) return
  const p=(raw as {plugins:{id?:string;releases:Record<string,unknown>[]}[]}).plugins.find(row=>row?.id===plugin)!
  const rows=p.releases.filter(row=>row?.version===version)
  if(rows.length!==1) return
  const row=rows[0]
  if(row.repository!==undefined && row.repository!=='https://github.com/'+nexusRepo) return
  r.catalog=version
  if(validSha(row.commit)) r.pin=row.commit
  if(validVersion(row.minimumOrca)) r.minimum=row.minimumOrca
  r.updated=utc(row.updatedAt)
}
async function complete(r:ReleaseRead,request:typeof fetch,signal:AbortSignal){
  const get=(url:string,limit=256*1024)=>boundedMetadata(url,signal,request,limit).catch(()=>undefined)
  async function tag(){
    if(!r.tag) return
    const ref=await get(githubBase()+'/git/ref/tags/'+r.tag) as {ref?:string;object?:{type?:string;sha?:string}}
    if(ref?.ref!=='refs/tags/'+r.tag || !validSha(ref.object?.sha)) return
    let target=ref.object
    if(target.type==='tag'){
      const annotated=await get(githubBase()+'/git/tags/'+target.sha) as {sha?:string;tag?:string;object?:typeof target}
      if(annotated?.sha!==target.sha || annotated.tag!==r.tag || !annotated.object) return
      target=annotated.object
    }
    if(target.type!=='commit' || !validSha(target.sha)) return
    r.commit=target.sha
    const manifest=await get(manifestUrl(r.commit)) as {manifestVersion?:number;id?:string;version?:string;engines?:{orca?:string}}
    if(manifest?.id!=='roundtable' || manifest.manifestVersion!==2 || !validVersion(manifest.version)) return
    r.manifest=manifest.version
    const range=manifest.engines?.orca
    if(typeof range==='string' && range.startsWith('>=') && validVersion(range.slice(2))) r.requires=range.slice(2)
  }
  async function lock(){
    if(!r.catalog) return
    const data=await get(catalogBase()+'releases.lock.json',12*1024*1024) as Record<string,{commit?:string;firstSeen?:string}>
    const row=data?.[plugin+'@'+r.catalog]
    if(!validSha(row?.commit)) return
    r.lock=row.commit
    r.firstSeen=utc(row.firstSeen)
  }
  async function status(){
    if(!r.catalog) return
    const data=await get(catalogBase()+'status.json',4*1024*1024) as {statusVersion?:number;repos?:Record<string,{state?:string;ref?:string;plugins?:string[]}>}
    if(data?.statusVersion!==1) return
    const row=data.repos?.[repo]
    if(row?.state==='held') r.listing='held'
    if(row?.state==='listed' && row.ref==='refs/tags/'+repo+'/'+r.catalog && Array.isArray(row.plugins) && row.plugins.includes(plugin)) r.listing='listed'
  }
  await Promise.allSettled([tag(),lock(),status()])
}
