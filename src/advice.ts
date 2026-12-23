import {topicMessages,type Room} from './meeting.ts'
import {speaker,type Agent,type Message} from './protocol.ts'
import {sentences} from './claimText.ts'

// weak: one line for the card when the evidence is weak in a way that affects trust.
export type Advice={pick:string;why:string[];change:string;first:string;split?:string;weak?:string}
// Kept out of the card and shown under Details.
export type Joined={added:{by:string;text:string}[];settled:string[];gaps:string[]}
export const joinedTitles={added:'What each advisor added',settled:'Where they disagreed',gaps:'Not covered by anyone'}
// What was left out of the full answer and why.
export type Left={by?:string;text:string;why:string}
// Meetings saved before the groups hold plain paragraphs, each a list of sentences.
export type Group={label:string;steps?:true;points:string[]}
export const pointsOf=(part:string[]|Group)=>Array.isArray(part)?part:part.points
export const groupText=(part:string[]|Group)=>Array.isArray(part)?part.join(' '):
  [part.label,...part.points.map((p,i)=>(part.steps?i+1+'. ':'- ')+p)].filter(Boolean).join('\n')
export const fullTitles={full:'Full answer',left:'Left out'}
export const leftText=(l:Left)=>(l.by?l.by+' · ':'')+l.text+(l.why?' Why it was left out: '+l.why:'')
// points, caveats and more have no length limit. more: lines that stood under another label or under none.
export type Position={by:Agent;name:string;answer:string;why:string[];change:string;first:string;sources:string[];complete:boolean;reply:string;points?:string[];caveats?:string[];more?:string[]}

// The final round asks every advisor for these labels. Nexus reads the
// labelled lines and never guesses an answer, a reason or a step from prose.
// Nothing here has a length limit. Only the card is short.
export const positionFormat=[
  'Reply with these labeled parts in this order. Start each label on its own line and write nothing outside the parts. There is no word limit, so use as many sentences as a part needs. No remarks about tools, quotes or what was rechecked.',
  'Recommendation — The first sentence is the direct answer to the human’s question in plain words. Name the choice, figure, date, rule or exact command the question asks for. Start with Yes or No when that answers it. If the question assumes something false, say so here. Then add whatever the answer needs to be complete.',
  'Reason 1 — The strongest reason, with its evidence.',
  'Reason 2 — A second, different reason, with its evidence.',
  'Choose differently if — When another choice is better, and that choice.',
  'First step — One concrete action the human can take on this answer now. Not more research for its own sake.',
  'Other points — Every other sound point from the openings and reviews that the human would want. One per line, each starting with “- ”. Keep each figure with its unit, date and scope and say who published it. Write None if there are none.',
  'Caveats — Whatever makes the evidence or the answer less certain. One per line, each starting with “- ”. Include figures that could not be confirmed or that conflict, and evidence that comes from one source or a different setting. Write None if there are none.',
  'Sources — Up to three HTTPS addresses already cited in the discussion that support the answer, or None.'
].join('\n')
const labels={answer:'recommendation',one:'reason 1',two:'reason 2',change:'choose differently if',first:'first step',sources:'sources'}
const field=(text:string,label:string)=>new RegExp('^[\\s>*_#-]*'+label+'[*_]*\\s*[—–:-]\\s*[*_]*(.+)$','im').exec(text)?.[1]?.trim()??''
// Plain words of one advisor line. Markup and addresses are not part of the sentence.
export const words=(s:string)=>s.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g,'$1').replace(/\(?https?:\/\/\S+/gi,'').replace(/\*\*|__/g,'').replace(/[<>[\]]/g,'').replace(/\s+/g,' ').trim()
// The same without the card's limits on characters: “under <5 ms” keeps its sign.
export const textOf=(s:string)=>s.replace(/\[([^\]\n]+)\]\([^)\s]+\)/g,'$1').replace(/\(?https?:\/\/\S+/gi,'').replace(/\*\*|__/g,'').replace(/\s+/g,' ').trim()
// The two open parts, and any line an advisor put under another label. Every
// line is kept. Source lines are read elsewhere, with their exact quotation.
const heading=/^[\s>*_#-]*(recommendation|reason [12]|choose differently if|first step|other points|caveats|sources)[*_]*\s*(?:[—–:-]\s*[*_]*|$)(.*)$/i
function openParts(text:string,taken:string[]){
  const parts:Record<'points'|'caveats'|'more',string[]>={points:[],caveats:[],more:[]}
  const seen=new Set(taken.map(textOf).filter(Boolean))
  let at='more'
  for(const raw of text.split('\n')){
    if(/^\s*source:/i.test(raw))continue
    const found=heading.exec(raw)
    if(found)at=found[1].toLowerCase()
    if(at==='sources')continue
    const line=textOf((found?found[2]:raw).replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/,''))
    if(!line || seen.has(line) || /^none\b[.!]?$/i.test(line))continue
    parts[at==='other points'?'points':at==='caveats'?'caveats':'more'].push(line)
  }
  return parts
}
const sentence=(s:string)=>{
  const text=words(s)
  return !text?'':text[0].toUpperCase()+text.slice(1)+(/[.!?]$/.test(text)?'':'.')
}
const condition=(s:string)=>{
  const text=words(s).replace(/^if\s+/i,'')
  const lower=/^(?:You|Your|No|If|Both|Each|Every|Some|The|It|Its|A|An|There|This|That|These|They|We|Someone|Another|Any)\b/.test(text)?text[0].toLowerCase()+text.slice(1):text
  return text?'Choose differently if '+lower+(/[.!?]$/.test(text)?'':'.'):''
}
function read(m:Message):Position{
  const text=m.text
  const get=(label:string)=>field(text,label)
  const answer=sentence(get(labels.answer) || text.split('\n').find(l=>l.trim() && !/^\s*source:/i.test(l)) || '')
  const why=[get(labels.one),get(labels.two)].map(sentence).filter(Boolean)
  const change=condition(get(labels.change)),first=sentence(get(labels.first))
  const complete=!!(answer && why.length===2 && change && first)
  // Chat and Fixed replies are ordinary prose. Atlas reads the reply itself,
  // so no reason or step is guessed from it here.
  const reply=complete?'':words(text.split('\n').filter(l=>!/^\s*source:/i.test(l)).join(' '))
  // A labelled line that was not usable for the card is still a point of this advisor.
  const kept=[answer && get(labels.answer),why.length===2 && get(labels.one),why.length===2 && get(labels.two),change && get(labels.change),first && get(labels.first)]
  const {points,caveats,more}=openParts(text,kept.filter(s=>s!=='' && s!==false) as string[])
  return {by:m.by as Agent,name:speaker(m),answer,why,change,first,complete,reply:reply===answer?'':reply,
    sources:[...get(labels.sources).matchAll(/https:\/\/[^\s|<>()]+/g)].map(v=>v[0].replace(/[.,;]+$/,'')).slice(0,3),
    ...(points.length?{points}:{}),...(caveats.length?{caveats}:{}),...(complete && more.length?{more}:{})}
}
// Everything an advisor said in the last round, for Details.
export const wholePosition=(p:Position)=>[p.answer,...p.why,alternative(p).replace(/^Choose differently if /,'Choose differently if: '),p.first && 'First step: '+p.first,...p.points??[],...p.caveats??[],...p.more??[],p.reply].filter(Boolean).join('\n')
// The card shows an advisor's opening sentences. Whole sentences only, and
// Details has the rest.
export const ownLimit=35
export function leading(text:string){
  if(wordCount(text)<=ownLimit)return text
  let shown=''
  for(const part of sentences(text)){
    if(shown && wordCount(shown+' '+part)>ownLimit)break
    shown+=(shown?' ':'')+part
  }
  return shown || text
}
// An advisor's line that stands in on the card, without the bullet or list number it began with. “1.5% fee” and
// “2 staff members” are text. An answer loses only “1.”, because “30. More is wasted.” can be the answer itself.
// The position keeps its own words, so saved cards still match it.
const unlisted=(text:string,number:string)=>{
  const change=/^Choose differently if /.exec(text)?.[0]??'',line=text.slice(change.length),rest=line.replace(new RegExp('^(?:(?:[-*•]|'+number+'[.)])\\s+)+'),'')
  return rest===line?text:change?condition(rest).replace(/^Choose differently if (?=Choose\s)/,''):sentence(rest)
}
export const cardLine=(text:string)=>leading(unlisted(text,'\\d{1,2}'))
export const cardAnswer=(text:string)=>leading(unlisted(text,'1'))
// A command in backticks is one item to read.
export const wordCount=(s:string)=>s.replace(/\x60[^\x60]*\x60/g,'x').split(/\s+/).filter(w=>/[\p{L}\p{N}]/u.test(w)).length
// One current position per advisor. The final round replaces earlier views.
export const finalPositions=(room:Room):Position[]=>positionMessages(room).map(read).filter(p=>p.answer)
export function positionMessages(room:Room):Message[]{
  const seats=new Map<string,Message>()
  for(const m of topicMessages(room.messages)){
    if(m.error || m.summary || m.by==='you' || m.by==='chair' || m.searched===true && !m.phase && /^Recheck of /.test(m.text))continue
    if(m.text.split('\n').every(l=>!l.trim() || /^\s*source:/i.test(l)))continue
    if(m.phase!=='position' && seats.get(m.by)?.phase==='position')continue
    if(m.phase==='challenge' && seats.has(m.by))continue
    seats.set(m.by,m)
  }
  return [...seats.values()]
}
// Some advisors write the whole sentence after the label.
export const alternative=(p:Position)=>p.change.replace(/^Choose differently if (?=Choose\s)/,'')
// Used when a review refused every answer. A review supports the advisors' answer and never replaces it, so each
// recommendation still leads the card, on its own line under the names of those who gave it.
export function ownAdvice(room:Room){
  const all=finalPositions(room),whole=all.filter(p=>p.complete),said=new Map<string,string[]>()
  for(const p of whole.length?whole:all)said.set(cardAnswer(p.answer),[...said.get(cardAnswer(p.answer))??[],p.name])
  return [...said].map(([text,names])=>names.join(' and ').replace(/ and (?=.* and )/g,', ')+(names.length>1?' recommend: ':' recommends: ')+text).join('\n')
}
// Used only when Atlas cannot write the card. These are an advisor's own
// lines, unchanged. Code cannot rank two answers, so the card gives one and
// says where to read both.
// refused: lines a review rejected or a page contradicts. They never stand in.
export function advisorAdvice(room:Room,refused:(text:string)=>boolean=()=>false):(Advice & {name:string})|undefined{
  const all=finalPositions(room).filter(p=>![p.answer,leading(p.answer),cardAnswer(p.answer)].some(refused))
  const best=all.find(p=>p.complete)??all[0]
  if(!best)return
  // A refused line is known by the words that were reviewed, with or without its number.
  const line=(s:string)=>[leading(s),cardLine(s)].some(refused)?'':cardLine(s)
  const key=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
  const other=all.find(p=>p!==best && key(p.answer)!==key(best.answer))
  return {name:best.name,pick:cardAnswer(best.answer),why:best.why.map(line).filter(Boolean),change:line(best.change) && line(alternative(best)),first:line(best.first),...(other?{split:'The advisors worded their answers differently. Details shows both.'}:{})}
}
