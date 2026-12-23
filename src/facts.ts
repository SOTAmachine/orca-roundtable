// The only facts Nexus can confirm, and the only wordings it confirms them in.
//
// A fact is a typed record Nexus read itself: the latest stable GitHub release of this plugin (tag, publication day), or
// this plugin's entry in the Orca community catalog (id, version). A claim is confirmed only when the whole sentence fits one
// of the closed templates below and every field it names equals the record. Anything else in the sentence, a qualifier, a
// scope, a count, a negation, a different tense, a word the template does not have, means it does not fit and is not confirmed.
// Nothing here reads free text for meaning: a sentence fits a template or it does not. No imports, so every part can use it.

export type Fact={kind:'release'|'catalog';version:string;date?:string}
type Day={y?:number;m:number;d:number}
export type ClaimFact={kind:'release'|'catalog';version:string;day?:Day;dated?:boolean}

// The one project these records are about.
export const factRepo='SOTAmachine/orca-roundtable'
export const factPlugin='sotamachine.roundtable'
export const factCatalog='https://raw.githubusercontent.com/stablyai/orca-community-plugins/main/orca-catalog.json'
export const directReviewer='Nexus direct read'
export const releaseTitle='GitHub release · direct read'
export const catalogTitle='Orca community catalog · direct read'

const version='v?((?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5})\\.(?:0|[1-9]\\d{0,5}))'
const tail='(?: Retrieved \\d{4}-\\d\\d-\\d\\d\\.)?(?: No publication date supplied\\.)?'
const releaseText=new RegExp('^GitHub lists (v?(?:0|[1-9]\\d{0,5})(?:\\.(?:0|[1-9]\\d{0,5})){2}) as the latest stable release\\.'+tail+'$')
const catalogText=new RegExp('^The catalog lists ((?:0|[1-9]\\d{0,5})(?:\\.(?:0|[1-9]\\d{0,5})){2}) for sotamachine\\.roundtable\\.'+tail+'$')
const isoDay=/^\d{4}-\d\d-\d\d$/

// The typed fields of a record, taken from the fixed form Nexus writes when it reads the record itself. A record in any
// other form, from any other address, or with anything added to it, has no fields and confirms nothing.
export function recordFact(source:{title?:string;url?:string;excerpt?:string;date?:string;kind?:string}|undefined):Fact|undefined{
  if(!source || source.kind!=='web' || typeof source.excerpt!=='string' || typeof source.url!=='string') return
  const date=typeof source.date==='string' && isoDay.test(source.date)?source.date:undefined
  if(source.title===releaseTitle){
    const tag=releaseText.exec(source.excerpt)?.[1]
    if(!tag || source.url!=='https://github.com/'+factRepo+'/releases/tag/'+tag) return
    return {kind:'release',version:tag.replace(/^v/,''),...(date?{date}:{})}
  }
  if(source.title===catalogTitle){
    const listed=catalogText.exec(source.excerpt)?.[1]
    if(!listed || source.url!==factCatalog) return
    return {kind:'catalog',version:listed,...(date?{date}:{})}
  }
}
// The sentence of a record that states its fact, as Nexus wrote it.
export const factSentence=(fact:Fact)=>fact.kind==='release'?'GitHub lists v'+fact.version+' as the latest stable release.':
  'The catalog lists '+fact.version+' for '+factPlugin+'.'
// The fact a saved quote states: one sentence in the fixed form, nothing else.
export function quoteFacts(quote:string|undefined):Fact[]{
  const out:Fact[]=[]
  for(const part of (quote ?? '').split(/(?<=\.)\s+(?=GitHub lists |The catalog lists )/)){
    const text=part.trim()
    const release=releaseText.exec(text)?.[1],listed=catalogText.exec(text)?.[1]
    if(release) out.push({kind:'release',version:release.replace(/^v/,'')})
    else if(listed) out.push({kind:'catalog',version:listed})
    else return []
  }
  return out
}

const months=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec']
const monthName='(?:jan(?:\\.|uary)?|feb(?:\\.|ruary)?|mar(?:\\.|ch)?|apr(?:\\.|il)?|may|jun(?:\\.|e)?|jul(?:\\.|y)?|aug(?:\\.|ust)?|sep(?:\\.|t\\.?|tember)?|oct(?:\\.|ober)?|nov(?:\\.|ember)?|dec(?:\\.|ember)?)'
// A calendar day, written one of three ways. Named groups are numbered by the caller.
const dayForms='(?:(\\d{4})-(\\d\\d)-(\\d\\d)|('+monthName+') (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?|(\\d{1,2})(?:st|nd|rd|th)? ('+monthName+')(?:,? (\\d{4}))?)'
const dated='(?:,? \\(?(?:as )?(?:published|released|dated)(?: on)? '+dayForms+'\\)?)?'
const project='(?:nexus|the nexus plugin|'+factPlugin.replace('.','\\.')+')'
const newest='(?:latest|newest|most recent)'
// Latest is also the literal name of a GitHub badge. Only that token may be
// quoted here. Quoting the assertion, or qualifying the version, still fails.
const badge='(?:"latest"|“latest”|'+newest+'(?: stable)?)'
const shows='(?:lists|marks|shows|tags|labels|flags|displays|has)'
const offers='(?:lists|shows|has|offers|includes|carries)'
const catalog='the (?:orca )?(?:community )?(?:plugin )?catalog(?:ue)?'
// Every wording a claim can be confirmed in. Each is the whole sentence. The first group is the version, then the day.
const templates:{kind:'release'|'catalog';form:RegExp;needsDay?:boolean}[]=[
  {kind:'release',form:new RegExp('^github (?:currently |now |also )?'+shows+' (?:'+project+' )?'+version+' as (?:the |its )?'+newest+'(?: stable)?(?: '+project+')? release(?: (?:of|for) '+project+')?'+dated+'$','i')},
  {kind:'release',form:new RegExp('^github (?:currently |now |also )?'+shows+' (?:'+project+' )?'+version+'(?: as)? (?:the )?'+badge+dated+'$','i')},
  {kind:'release',form:new RegExp('^(?:'+project+' )?'+version+' is (?:the )?'+newest+'(?: stable)?(?: '+project+')? release on github'+dated+'$','i')},
  {kind:'release',form:new RegExp('^the '+newest+'(?: stable)?(?: '+project+')? release on github is (?:'+project+' )?'+version+dated+'$','i')},
  {kind:'release',needsDay:true,form:new RegExp('^github published (?:'+project+' )?'+version+' on '+dayForms+'$','i')},
  {kind:'release',needsDay:true,form:new RegExp('^(?:'+project+' )?'+version+' was published(?: on github)? on '+dayForms+'$','i')},
  {kind:'catalog',form:new RegExp('^'+catalog+' (?:currently |now |also )?'+offers+' (?:'+project+' )?(?:version )?'+version+'(?: (?:for|of) '+project+')?'+dated+'$','i')},
]
function dayOf(groups:(string|undefined)[]):Day|undefined{
  const [y,m,d,name,date,year,date2,name2,year2]=groups
  const month=(value:string)=>months.indexOf(value.slice(0,3).toLowerCase())+1
  const day=y?{y:Number(y),m:Number(m),d:Number(d)}:name?{m:month(name),d:Number(date),...(year?{y:Number(year)}:{})}:
    name2?{m:month(name2),d:Number(date2),...(year2?{y:Number(year2)}:{})}:undefined
  if(day && (day.m<1 || day.m>12 || day.d<1 || day.d>31)) return
  return day
}
// One assertion as a typed fact, or nothing. Only spacing and one closing full stop are set aside before the match.
export function claimFact(text:string):ClaimFact|undefined{
  if(/[\r\n\u2028\u2029]/.test(text)) return
  const plain=text.replace(/[\s\u00a0]+/g,' ').trim().replace(/\.$/,'')
  for(const {kind,form,needsDay} of templates){
    const found=form.exec(plain)
    if(!found) continue
    const groups=found.slice(2)
    const mentioned=groups.some(Boolean)
    const day=mentioned?dayOf(groups):undefined
    // A day that was written but cannot be read is not a day that was matched.
    if((mentioned || needsDay) && !day) return
    return {kind,version:found[1],...(day?{day,dated:true}:{})}
  }
}
// Additional metadata is a separate assertion, never proof. Recognize an entire
// sequence of fields, not a prefix ending at an arbitrary comma. The original
// sentence remains an open finding even when the independent field matches.
const releaseFlag=/ and not flagged pre-release\.?$/i
const catalogMetadata=new RegExp(', last updated '+dayForms+', requiring Orca '+version+' or later\\.?$','i')
export function listingField(text:string){
  if(/[\r\n\u2028\u2029]/.test(text)) return
  for(const [kind,tail] of [['release',releaseFlag],['catalog',catalogMetadata]] as const){
    const match=tail.exec(text)
    if(!match) continue
    const head=text.slice(0,match.index)
    const fact=claimFact(head)
    if(fact?.kind===kind && !head.endsWith('.') && (kind==='release'?fact.dated:!fact.dated)) return head
  }
}
// The assertions of one sentence, joined by a fixed set of words. Every one of them has to be a fact for the sentence to be one.
export function claimParts(text:string):{text:string;start:number;end:number;fact?:ClaimFact}[]{
  const out:{text:string;start:number;end:number;fact?:ClaimFact}[]=[]
  // A sentence that starts or ends on a joining mark is not a list of whole assertions.
  if(/[\r\n\u2028\u2029]/.test(text) || /^\s*[,;:—–-]|[,;:—–-]\s*$/.test(text)) return [{text:text.trim(),start:0,end:text.length}]
  const joiner=/\s*(?:[,;]\s*|\s)(?:and|while|whereas|but)\s+|\s*;\s*/gi
  let at=0
  const push=(end:number)=>{
    const raw=text.slice(at,end)
    const lead=raw.length-raw.trimStart().length
    const part=raw.trim()
    if(part) out.push({text:part,start:at+lead,end:at+lead+part.length,fact:claimFact(part)})
  }
  for(const found of text.matchAll(joiner)){
    push(found.index)
    at=found.index+found[0].length
  }
  push(text.length)
  // A sentence that only fits as a whole, "… as published on Dec 20, 2026", is one assertion.
  const whole=claimFact(text.trim())
  if(whole && out.some(part=>!part.fact)) return [{text:text.trim(),start:0,end:text.length,fact:whole}]
  return out
}
// Field by field. A day the claim names must be the day the record carries. A record with no day confirms no day.
export function sameFact(claim:ClaimFact,fact:Fact){
  if(claim.kind!==fact.kind || claim.version!==fact.version) return false
  if(!claim.day) return true
  if(!fact.date || !isoDay.test(fact.date)) return false
  const [y,m,d]=fact.date.split('-').map(Number)
  return claim.day.m===m && claim.day.d===d && (claim.day.y===undefined || claim.day.y===y)
}
