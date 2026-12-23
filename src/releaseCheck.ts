import {advisorAdvice,fullTitles,groupText,leftText} from './advice.ts'
import type {Joined} from './advice.ts'
import {pageAnswer,savedPages,type Card,type PageCheck,type PageFact} from './pageProof.ts'
import type {Room} from './meeting.ts'
import {isCurrentBrief,planResult} from './brief.ts'
import {communityCatalog,nexusRepo,publicGoal} from './research.ts'
import {webState} from './meeting.ts'

// No advisor prose, user-supplied addresses or precomputed verdicts cross this boundary.
export type ReleaseRead={
  readAt:number
  tag?:string; published?:string; commit?:string
  assets?:{name:string;digest?:string}[]
  catalog?:string; pin?:string; minimum?:string; updated?:string
  lock?:string; firstSeen?:string; listing?:'listed'|'held'
  manifest?:string; requires?:string; installed?:string
}
export type CheckRun={topic:number;at:number;read?:ReleaseRead;pages?:PageCheck;reason?:'offline'|'unavailable'|'stopped'|'unsupported'|'checking'}
export const validVersion=(s:unknown):s is string=>typeof s==='string' && /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(s)
export const validSha=(s:unknown):s is string=>typeof s==='string' && /^[a-f0-9]{40}$/.test(s)
export const validTag=(s:unknown):s is string=>typeof s==='string' && validVersion(s.replace(/^v/,''))
export function utc(value:unknown){
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)) return
  const time=Date.parse(value)
  if(Number.isFinite(time) && Number.isFinite(Date.parse(value.slice(0,10))) && new Date(value.slice(0,10)+'T00:00:00Z').toISOString().startsWith(value.slice(0,10))) return new Date(time).toISOString()
}
export const assetName=(s:unknown):s is string=>typeof s==='string' && /^[a-z0-9][a-z0-9_.-]{0,119}$/i.test(s)
export const digest=(s:unknown):s is string=>typeof s==='string' && /^sha256:[a-f0-9]{64}$/.test(s)
export const catalogBase=()=>communityCatalog.slice(0,communityCatalog.lastIndexOf('/')+1)
export const githubBase=()=>'https://api.github.com/repos/'+nexusRepo
export const manifestUrl=(commit:string)=>'https://raw.githubusercontent.com/'+nexusRepo+'/'+commit+'/orca-plugin.json'
export function cleanRead(raw?:ReleaseRead):ReleaseRead|undefined{
  if(!raw || !Number.isSafeInteger(raw.readAt) || raw.readAt<=0 || raw.readAt>Date.now()+60000) return
  const d:ReleaseRead={readAt:raw.readAt}
  if(validTag(raw.tag)){
    d.tag=raw.tag
    if(utc(raw.published)) d.published=utc(raw.published)
    if(validSha(raw.commit)){
      d.commit=raw.commit
      if(validVersion(raw.manifest)) {
        d.manifest=raw.manifest
        if(validVersion(raw.requires)) d.requires=raw.requires
      }
    }
    if(Array.isArray(raw.assets) && raw.assets.length<=40 && raw.assets.every(a=>assetName(a?.name) && (a.digest===undefined || digest(a.digest))) &&
       new Set(raw.assets.map(a=>a.name)).size===raw.assets.length)
      d.assets=raw.assets.map(a=>({name:a.name,...(a.digest?{digest:a.digest}:{})}))
  }
  if(validVersion(raw.catalog)){
    d.catalog=raw.catalog
    if(validSha(raw.pin)) d.pin=raw.pin
    if(validVersion(raw.minimum)) d.minimum=raw.minimum
    if(utc(raw.updated)) d.updated=utc(raw.updated)
    if(validSha(raw.lock)){
      d.lock=raw.lock
      if(utc(raw.firstSeen)) d.firstSeen=utc(raw.firstSeen)
    }
    if(raw.listing==='listed'||raw.listing==='held') d.listing=raw.listing
  }
  if(validVersion(raw.installed)) d.installed=raw.installed
  return d.tag || d.catalog?d:undefined
}

export function checkScope(room:Room){
  const {topic,topicAt:at,generation,webOn}=webState(room)
  const host=room.messages[topic]
  if(!at || host?.by!=='you') return
  return {topic,at,generation,webOn,official:!!publicGoal(host.text)?.official}
}

export function restoreCheck(room:Room,raw?:CheckRun):CheckRun|undefined{
  if(!raw) return
  const scope=checkScope(room)
  if(!scope) return
  const {topic,at}=scope
  if(topic!==raw.topic || at!==raw.at) return {topic,at,reason:'unavailable'}
  if(raw.reason==='checking' || raw.reason==='stopped') return {topic,at,reason:'stopped'}
  if(!scope.official && raw.pages && !raw.reason)return {topic,at,pages:savedPages(room,raw.pages)}
  const read=scope.official && !raw.reason && cleanRead(raw.read)
  if(read && read.readAt>=at) return {topic,at,read}
  return {topic,at,reason:raw.reason==='offline'?'offline':!scope.official?'unsupported':'unavailable'}
}

const cmp=(left:string,right:string)=>left.split('.').map((v,i)=>Number(v)-Number(right.split('.')[i])).find(n=>n!==0)??0
export function compareRead(d:ReleaseRead){
  const version=d.tag?.replace(/^v/,'')
  const sameVersion=version && d.catalog?version===d.catalog:undefined
  const commits=d.commit && d.pin && d.lock?d.commit===d.pin && d.lock===d.pin:undefined
  const compatible=d.installed && d.minimum?cmp(d.installed,d.minimum)>=0:undefined
  const manifest=version && d.manifest && d.requires && d.minimum?version===d.manifest && d.requires===d.minimum:undefined
  return {version,sameVersion,commits,compatible,manifest}
}

// Fixed/Chat checks where no Send gate previously existed are display-only.
export function resultLabel(room:Room,fallback:string){
  if(room.state==='archived' || room.state==='waiting' || room.state==='ready' && fallback==='Ready for execution' || room.state==='open')return fallback
  const answer=displayAnswer(room)
  if(!answer)return fallback==='Research required' && room.sessionId && room.adaptive?.stop?'Saved answer':fallback
  if(answer.ok && fallback==='Decision reached')return fallback
  if(answer.facts.length)return answer.supported?'Sources reviewed':'Records read'
  return answer.reason.startsWith('A preference')?'Advice':(answer.supported?answer.card:advisorAdvice(room))?'Recommendation':'Review needed'
}
// A Chat or Fixed check that wrote no card and found no fact has nothing to
// add once Atlas has given a current answer. Atlas's answer fills the card.
export function shownReview(room:Room){
  const pages=room.pageReview?.pages
  if(!pages || room.factCheck)return
  const result=pages.decision || pages.rows?.length?undefined:planResult(room)
  return result?.by==='chair' && !result.error && isCurrentBrief(room,result)?undefined:room.pageReview
}
export function displayAnswer(room:Room){
  return releaseAnswer(room.factCheck?room:{...room,factCheck:shownReview(room)})
}
export function releaseAnswer(room:Room){
  const run=restoreCheck(room,room.factCheck)
  if(!run) return
  if(!checkScope(room)?.official)return pageAnswer(room,run.pages)
  const d=run.read
  const facts:string[]=[],details:string[]=[],sources:string[]=[]
  const result=(advice:string,reason:string,step='',ok=false)=>({advice,reason,step,ok,facts,details,sources,card:undefined as Card|undefined,supported:undefined as PageFact[]|undefined,titles:undefined as Map<string,string>|undefined,quotes:undefined as string[]|undefined,joined:undefined as Joined|undefined,whole:undefined as ReturnType<typeof pageAnswer>['whole']})
  if(!d) return result('Wait before acting.',run.reason==='offline'?'Web search was off.':run.reason==='stopped'?'You stopped the check.':
    run.reason==='unsupported'?'No direct record was available for this question.':'The official records did not respond with usable data.')
  const {version,sameVersion,commits,compatible,manifest}=compareRead(d)
  const expired=Date.now()-d.readAt>86400000
  details.push('Read '+new Date(d.readAt).toISOString()+' (UTC).')
  if(d.tag){
    const day=d.published?new Date(d.published).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}):''
    facts.push('GitHub lists '+d.tag+' as the latest stable release'+(day?' ('+day+')':'')+'.')
    sources.push(githubBase()+'/releases/latest')
    if(d.published) details.push('GitHub published '+d.tag+' at '+d.published+'.')
    if(d.commit){
      sources.push(githubBase()+'/git/ref/tags/'+d.tag)
      details.push('GitHub tag '+d.tag+' points to '+d.commit+'.')
    }
    for(const a of d.assets??[]) details.push('GitHub asset '+a.name+' · '+(a.digest??'no published checksum'))
  }
  if(d.catalog){
    sources.push(communityCatalog)
    facts.push('The Orca catalog lists '+d.catalog+'.')
    if(d.pin) details.push('Catalog pin for '+d.catalog+' · '+d.pin)
    if(d.updated) details.push('Catalog updated '+d.updated+'.')
    if(d.lock){
      sources.push(catalogBase()+'releases.lock.json')
      details.push('Catalog lock for '+d.catalog+' · '+d.lock)
      if(d.firstSeen) details.push('First seen '+d.firstSeen+'.')
    }
    if(d.listing){
      sources.push(catalogBase()+'status.json')
      details.push('Catalog status · '+d.listing)
    }
  }
  if(d.manifest && d.commit){
    sources.push(manifestUrl(d.commit))
    details.push('Tagged manifest · Nexus '+d.manifest+(d.requires?' · Orca '+d.requires+' or later':''))
  }
  if(commits!==undefined) facts.push(commits?'The tag, catalog and lock match at '+d.commit!.slice(0,7)+'.':'The tag, catalog and lock do not all match.')
  if(d.minimum) facts.push(d.installed?'Orca '+d.installed+(compatible?' meets':' is below')+' the catalog minimum of '+d.minimum+'.':'The catalog requires Orca '+d.minimum+' or later.')
  if(d.installed) details.push('Installed Orca reported by the desktop host · '+d.installed)
  if(expired) return result('Wait for a fresh comparison.','These saved observations are over a day old.')
  const missing=[!d.tag?'GitHub release':!d.published?'publication time':'',!d.catalog?'catalog entry':!d.pin?'catalog pin':'',
    !d.commit?'tag commit':'',!d.lock?'catalog lock':'',!d.listing?'listing status':'',!d.minimum?'required Orca version':'',
    !d.manifest || !d.requires?'tagged manifest':'',!d.updated?'catalog update time':'',!d.firstSeen?'first listing time':'',!d.assets?'asset list':''].filter(Boolean)
  const failure=missing.length?'Could not read the '+missing.slice(0,2).join(' or ')+(missing.length>2?' and other records':'')+'.':''
  if(sameVersion===false) return result('Wait. The release and catalog versions differ.',failure)
  if(commits===false) return result('Wait. The release and catalog commits differ.',failure)
  if(d.listing==='held') return result('Wait. The catalog marks this listing as held.',failure)
  if(manifest===false) return result('Wait. The tagged manifest disagrees with the release or catalog.',failure)
  if(compatible===false) return result('Update Orca before upgrading Nexus.',failure)
  if(failure) return result('Wait before upgrading Nexus.',failure)
  if(!d.installed) return result('Check your Orca version before upgrading.','The desktop host did not report its version.','Which Orca version are you running?')
  return result('Upgrade Nexus to '+d.tag+' through Orca.','', 'When would you like to update?',true)
}

export function rebuiltSections(answer:NonNullable<ReturnType<typeof releaseAnswer>>){
  const card=answer.card
  if(card)return [['Recommendation',[card.pick,card.split,card.weak].filter(Boolean).join('\n')],['Reasons',card.why.join('\n')],['When to choose differently',card.change],
    ['First step',card.first],['Checked',(answer.quotes??answer.facts).join('\n')],['Advisors’ source',card.cited.join('\n')],
    [fullTitles.full,(answer.whole?.full??[]).map(p=>(Array.isArray(p)?'':'\n')+groupText(p)).join('\n').trim()],[fullTitles.left,[...(answer.whole?.left??[]).map(leftText),...answer.whole?.limits??[]].join('\n')]]
    .filter(([,text])=>text).map(([label,text])=>({label,text:text.replace(/\x60/g,''),missing:false}))
  return [['Advice',answer.advice],['Checked',answer.facts.join(' ')],[answer.supported && answer.facts.length?'Source limits':'What stopped the check',answer.reason],['To decide',answer.step]]
    .filter(([,text])=>text).map(([label,text])=>({label,text,missing:false}))
}
