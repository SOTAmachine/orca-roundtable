import {finalPositions,fullTitles,groupText,leading,pointsOf,leftText,textOf,wholePosition,words,type Advice,type Group,type Joined,type Left} from './advice.ts'
import { citations, savedPages } from './pageProof.ts'
import { normalized } from './passageText.ts'
import { auditRows,auditLabels,type AuditRow } from './readAudit.ts'
import { checkScope, rebuiltSections, displayAnswer, resultLabel, restoreCheck } from './releaseCheck.ts'
import { hostTurn, speaker } from './protocol.ts'
import { checkedRecords } from './checked.ts'
import { reconcile } from './positions.ts'
import { withNames } from './peer.ts'
import { claimTotals } from './claimText.ts'
import { advisorTable, decisionQuestions, displayable, howToCheck, versionMatch } from './cardQuestions.ts'
import { accessOnly } from './claimText.ts'
import { topicMessages, type Room } from './meeting.ts'
import { isCurrentBrief, planResult, planSections, roomSections, splitLinks } from './brief.ts'
import { meetingState, pendingQuestion, states, type MeetingState } from './outcomes.ts'
import { adaptiveFooter, adaptiveParts, adaptiveSummary, advisorChoice, shownAdaptive } from './adaptive.ts'
import { claimsAfter, openQuestions, reviewLine, standaloneFinding, type Review } from './evidenceReview.ts'
import { operationClaim, plainClaim } from './claimText.ts'
export { plainClaim }
import { sentences as claimSentences } from './claimText.ts'
import { evidenceHold, holdRow, holdStep, reviewApplies } from './evidenceGate.ts'

// The concise meeting brief. The open items describe what still needs
// checking. The original advice stays in the discussion.
// wordLimit covers the whole summary on screen: the answer, the provisional
// recommendation, reasons, caveats with their labels, the next step and any
// note. Section headings and the byline are not counted.
export const wordLimit=100
export const leadLimit=30
export const askLimit=60
export const reasonLimit=3
export const detailNote='More detail is in the full answer.'
export const unsafeNote='Some conditions do not fit this summary. Read the full answer before acting.'
export const answeredNote='New messages arrived after this advice. It is not shown as current.'
export const heldNote='Atlas’s original reply is in the discussion.'
export const provisionalLabel='Saved advice · check sources again'
export const cutNote='cut in the saved record'

// Every reviewed claim, in full, for the result card. What is solid comes first, then what is not, worst first.
export type ClaimGroup='contradicted'|'unsupported'|'stale'|'reported'|'confirmed'
export const claimGroups:[ClaimGroup,string][]=[['confirmed','Confirmed'],['contradicted','Contradicted'],['unsupported','Unsupported'],
  ['stale','Stale'],['reported','Reported only']]
// source is the checked source's title, or where the advisor pointed. Empty when nothing is on record.
// cut: the saved record holds only the start of the sentence and the message it came from no longer has the rest.
export type BriefClaim={unparsed?:boolean;match?:string;state:ClaimGroup;text:string;by:string;source:string;date:string;checked:boolean;cut?:boolean;message?:number}
// A claim is an advisor's statement from the discussion. A sentence the chair added in its own reply is listed apart and never counted as one.
export const advisorClaims=(claims:BriefClaim[])=>claims.filter(claim=>claim.message!==undefined)
export const ownClaims=(claims:BriefClaim[])=>claims.filter(claim=>claim.message===undefined)
export const ownLabel=(by:string)=>by+'’s own statements · not checked'
export type BriefStatus={line:string;detail:string[]}

// The result card in plain sentences: the advice, what was checked, what was not, and the one next step.
// Counts, categories, authors and sources are detail behind the footer.
export type PlainFact={text:string;date:string}
// open: at most three open questions, one per line. more: the ones that did not fit, listed behind Details.
// cited: the advisors' own links for a figure they state. Never listed under Checked.
// whole: the full answer as the card shows it, without a first point that only repeats the headline.
export type PlainCard={decision?:Advice;whole?:(string|Group)[];cited?:{url:string;title:string}[];citedLabel?:string;advice:string;label:string;checked:PlainFact[];open:string[];more:string[];how?:string;step:string}
export const openLimit=3
export const moreNote=(count:number)=>count+' more under Details.'
export const plainLimit=90
export const nothingChecked='No source was saved.'
export const nothingOpen='Nothing left to check.'
export const uncheckedLabel=(by:string)=>by+"'s saved advice"
export const checkedLabel=(by:string)=>by+"'s advice"
// A checked fact with the day of its source, as one sentence.
export const factLine=(fact:PlainFact)=>fact.date?fact.text.replace(/[.!?]+$/,'')+' ('+fact.date+').':fact.text
// Every word of the default card: labels, section names, sentences, the footer and its Details control.
export function plainWords(plain:PlainCard,footer=''){
  return countWords([plain.advice,plain.label,'Checked:',...plain.checked.length?plain.checked.map(factLine):[nothingChecked],
    'Saved questions:',...plain.open.length?plain.open:[nothingOpen],...plain.more.length?[moreNote(plain.more.length)]:[],
    ...plain.step?['To decide:',plain.step]:[],footer,'Details'].join(' '))
}

export type BriefCaveat={label:'Open question'|'Disagreement'|'Also noted'|'Evidence';text:string}
export type BriefNext={kind:'reply'|'step'|'refresh';text:string}
export type AtlasBrief={
  excerpts?:{text:string;url:string;title:string}[]
  pageTitles?:string[]
  // The whole combined answer, then what it leaves out and why, for Details. limits: what had to be shortened.
  full?:string[]
  left?:Left[]
  limits?:string[]
  // Each advisor's own final answer, for Details.
  positions?:{by:string;text:string}[]
  // How Atlas joined the answers, for Details: what each advisor added, what conflicted and how it was settled, and what nobody covered.
  joined?:Joined
  pageLinks?:string[]
  audit?:AuditRow[]
  records?:string[]
  recordSources?:string[]
  retryRead?:string
  // What the check may spend. Shown in Details and the button's tooltip.
  retryCost?:string
  goal:string
  state:MeetingState
  stateLabel:string
  // empty: no topic yet. none: discussion without an answer. earlier: the
  // last answer predates newer messages, so it stays behind one click.
  kind:'empty'|'none'|'answer'|'question'|'research'|'earlier'
  heading:string
  by:string
  chair:boolean
  source:number
  at?:number
  text:string
  shortened:boolean
  provisional:string
  reasons:string[]
  caveats:BriefCaveat[]
  next?:BriefNext
  input:'needed'|'none'|'unknown'
  note:string
  // The adaptive round with its reason and time, then the independent review
  // counts. Short status lines that count toward the word limit.
  checks:string[]
  // Open evidence holds the decision. The summary is then Nexus's statement
  // of what is unconfirmed, not the chair's reply.
  held?:boolean
  // Set with provisional: the recommendation is shown first, under this label, with what would change it.
  label?:string
  change?:string
  claims:BriefClaim[]
  comparison?:string
  headline?:string
  claimHeading?:string
  // One line for rounds, time, stop reason, reviewers and counts. checks stay as its detail.
  status?:BriefStatus
  // Set when the meeting was reviewed and is not waiting for the host: the default view of the card.
  plain?:PlainCard
  // How the run ended, in everyday words. The status line and the claims open from it.
  footer?:string
  // The review counts for exactly the claims listed. Every view shows this line and no other count.
  reviewLine?:string
  sections:{label:string;text:string;missing:boolean}[]
}

// Words a reader would count. Separators such as · and … are not words.
export const countWords=(text:string)=>text.match(/\S*[\p{L}\p{N}]\S*/gu)?.length ?? 0

// Every counted word of the summary as the two views draw it.
// The claim list is evidence, shown in full, and is not part of the summary. Nor is the detail behind the status line.
export function summaryWords(brief:Pick<AtlasBrief,'text'|'provisional'|'reasons'|'caveats'|'next'|'note'>&
  {checks?:string[];status?:BriefStatus;held?:boolean;label?:string;change?:string}){
  const lead=brief.held && brief.label ? [brief.label,brief.provisional,brief.change ?? ''] : [brief.text,brief.provisional,...brief.held?[]:brief.reasons]
  return countWords([...lead,...brief.caveats.map(item=>item.label+' '+item.text),
    brief.next?.kind==='step'?brief.next.text:'',brief.note,...brief.status?[brief.status.line]:brief.checks??[]].join(' '))
}

const squash=(text:string)=>text.replace(/https?:\/\/[^\s<>"')\]]+/gi,'').replace(/\s+/g,' ').trim()
// The saved claim is one sentence cut at 240 characters. The message it came from still has the whole sentence.
// cut: the saved text stops mid-sentence and the message no longer supplies the rest.
function wholeClaim(claim:string,message:string|undefined){
  const clipped=/…$/.test(claim) || (claim.length===240 && !/[.!?]$/.test(claim))
  // Only a clipped claim is completed from its message. A short one is already whole, and may be the part of a
  // sentence that a record states.
  if(!clipped) return {text:claim,cut:false}
  const start=squash(plainClaim(claim.replace(/…$/,'')).text)
  if(start.length>20) for(const sentence of claimSentences(message ?? '')){
    if(squash(plainClaim(sentence).text).startsWith(start.slice(0,-1))) return {text:sentence,cut:false}
  }
  return {text:claim.replace(/\s*…$/,''),cut:true}
}
function briefClaims(room:Room,added:{claim?:string;by?:string;kind?:string}[]):BriefClaim[]{
  const review=reviewApplies(room.review,room.messages)?room.review:undefined
  if(!review) return []
  const records=checkedRecords(room)
  const rows:BriefClaim[]=[]
  for(const f of review.findings){
    const whole=wholeClaim(f.claim,room.messages[f.message]?.text)
    const plain=plainClaim(whole.text)
    // A saved row that is a heading or a link label with a date says nothing that could be checked. It is not listed.
    if(!plain.text && !f.unparsed) continue
    // The link an advisor gave is where they point, not a checked source.
    // The saved claim is plain words, so the address is read from the sentence it came from.
    const said=claimSentences(room.messages[f.message]?.text ?? '').find(sentence=>plainClaim(sentence).text.startsWith(plain.text.slice(0,40).replace(/[.!?]+$/,'')))
    const pointed=plain.host || plainClaim(said ?? '').host
    const field=!f.unparsed && f.kind==='fact' && (f.state==='reported' || f.state==='unsupported') && !whole.cut?versionMatch(f.claim,records):undefined
    // Restored older rows may omit the scope or formatting of the source.
    // An exact match must have an exact original, even for display.
    const original=room.messages[f.message]?.text.trim() ?? ''
    const match=field==='Matches a direct read' && !standaloneFinding(original,f.claim)?undefined:field
    rows.push({state:f.kind==='action'?'unsupported':match?'reported':f.state,text:withNames({peers:room.messages[f.message]?.peers,text:plain.text}) || 'See the original reply.',by:f.by,
      ...(f.unparsed?{unparsed:true}:{}),...(match?{match}:{}),
      source:f.source?.title ?? (pointed?'Advisor link · '+pointed:''),
      // An undated record Nexus read itself shows the day it was read, said as such.
      date:f.source?.date?sourceDate(f.source.date).text:f.source?.read?'read '+sourceDate(f.source.read).text:'',checked:!!f.source,
      ...(whole.cut?{cut:true}:{}),message:f.message})
  }
  for(const f of added){
    rows.push({state:'unsupported',text:plainClaim(f.claim ?? '').text,by:f.by || 'Atlas',source:'',date:'',checked:false})
  }
  const order=claimGroups.map(([state])=>state)
  return rows.filter(row=>row.text).sort((a,b)=>order.indexOf(a.state)-order.indexOf(b.state))
}
// The one status line: where the meeting stands, how many claims are confirmed, the round and the time.
// Everything else about the run, the review and the research is detail behind it.
function briefStatus(room:Room,checks:string[],totals:ReturnType<typeof claimTotals>):BriefStatus|undefined{
  const run=adaptiveParts(shownAdaptive(room)),review:Review|undefined=room.review
  if(!run && !review) return
  const parts:string[]=run?[run.state]:[]
  const detail=[...checks]
  if(review){
    if(review.status==='unavailable') parts.push('No independent reviewer')
    else if(review.status==='cancelled') parts.push('Review stopped')
    const {total,confirmed,headline,directLabel}=totals
    if(headline) parts.push(directLabel)
    else if(total) parts.push(confirmed+' of '+total+' claims confirmed')
    else parts.push('no checkable claims')
    if(review.reviewers.length) detail.push('Reviewed by '+review.reviewers.join(', '))
  }
  if(run) parts.push(run.round,run.time)
  const research=readResearch(room.research)
  if(research?.status==='partial' || research?.status==='unavailable') parts.push('research '+research.status)
  return {line:parts.join(' · '),detail}
}
// One readable sentence, or nothing: no marks, no address, no cut text, no heading.
function readable(text:string){
  const plain=plainClaim(text).text
  if(!plain || /…$/.test(plain) || countWords(plain)<3 || countWords(plain)>32) return ''
  return /[.!?]$/.test(plain)?plain:plain+'.'
}
// The chair hedges its advice with one word. The label already says the advice is saved advice, so the word
// moves into the label and the advice reads as the instruction it is. The rest is the chair's wording, unchanged.
const hedged=/^(?:provisionally|tentatively|for now),?\s+(?=[a-z])/i
function plainCard(room:Room,brief:AtlasBrief,said:{advice:string;unresolved:string;step:string}):PlainCard|undefined{
  if(!brief.status) return
  const first=firstSentence(said.advice,26)
  let advice=first || (brief.held?'No decision yet.':'')
  if(!advice) return
  const review=reviewApplies(room.review,room.messages)?room.review:undefined
  const unreadable=brief.claims.filter(c=>c.unparsed).map(c=>c.text.replace(/[.!?]+$/,'').toLowerCase())
  const usable=(line:string)=>displayable(line) && !unreadable.some(text=>text && line.toLowerCase().includes(text))
  const unconfirmed=brief.claims.filter(claim=>usable(claim.text) && !claim.unparsed && claim.state!=='confirmed')
  const sure=!brief.held && review?.status==='reviewed' && brief.claims.length>0 && brief.claims.every(c=>c.state==='confirmed' && !c.unparsed)
  const label=first && !brief.chair && /^Advisor (?:consensus|split)$/.test(brief.by)?brief.by+' · saved advice':
    first?(sure?checkedLabel:uncheckedLabel)(brief.by || 'Atlas'):''
  // Only under the label that carries the caution. Without it the hedge stays where the chair put it.
  if(label && !sure && hedged.test(advice)){
    const rest=advice.replace(hedged,'')
    advice=rest[0].toUpperCase()+rest.slice(1)
  }
  const confirmed=brief.claims.filter(claim=>claim.state==='confirmed' && !claim.cut)
  const checked:PlainFact[]=checkedRecords(room).map(record=>({text:record.text,date:''}))
  // What is still open, in whole sentences: as the chair listed it, else as an advisor said they could not
  // establish it, else the unconfirmed claims themselves. A sentence whose start is already listed as checked
  // is not repeated.
  const starts=confirmed.map(claim=>claim.text.replace(/[.!?]+$/,''))
  // An instruction is a step, not an open question. The one next step has its own line.
  const chair=claimSentences(said.unresolved).map(readable).filter(text=>usable(text) && !checking.test(text))
  const doubts=openQuestions(room).flatMap(doubt=>claimSentences(doubt.text).map(readable)).filter(usable)
  // Advisor claims first. A statement only the chair made is listed when nothing else is open.
  // When the start of a sentence is confirmed, the rest of it is what stays open. The rest is listed, never dropped with its start.
  const rest=(text:string)=>{
    const start=starts.find(start=>text.startsWith(start))
    if(start===undefined) return text
    const left=text.slice(start.length).replace(/^[\s,;:—–-]*(?:(?:and|but|while|so|plus|which)\s+)?/i,'').trim()
    return /\p{L}{2}/u.test(left)?left[0].toUpperCase()+left.slice(1):''
  }
  const listed=unconfirmed.filter(claim=>claim.state!=='contradicted' && !claim.cut).sort((a,b)=>Number(a.message===undefined)-Number(b.message===undefined))
  const advised=listed.filter(claim=>claim.message!==undefined)
  const claims=(advised.length?advised:listed).map(claim=>rest(claim.text)).filter(Boolean)
  const messages=topicMessages(room.messages)
  const context=[said.advice,...chair,said.step,...advised.map(c=>c.text),
    ...messages.filter(m=>m.phase==='position'||m.note).flatMap(m=>m.text.split('\n').filter(usable))].join('\n')
  const {list,step}=decisionQuestions(checkedRecords(room),chair.length?chair:doubts.length?doubts:claims,context,
    unconfirmed.filter(c=>c.state==='contradicted').map(c=>c.text),!!brief.held||!!unconfirmed.length)
  const open=list.slice(0,openLimit),more=list.slice(openLimit),how=howToCheck(messages)
  const plain:PlainCard={advice,label,checked,open,more,step:step || (!said.step || usable(said.step)?said.step:'Review the evidence in Details before acting.'),...(how?{how}:{})}
  while(plainWords(plain,brief.footer)>plainLimit && open.length>1) more.unshift(open.pop()!)
  return plain
}
// A next step that checks something, as opposed to one that acts on the recommendation.
const checking=/^(?:confirm|verify|check|recheck|compare|validate|inspect|review|test|audit|ask|wait|hold|look up|read|find out|determine|establish)\b/i
// The first sentence of a part of the chair's reply, as plain words within a word limit.
function firstSentence(text:string,limit:number){
  const first=claimSentences(text)[0] ?? ''
  const plain=plainClaim(first).text
  return plain?shorten(plain,limit).text:''
}

// Words that make a statement conditional. A sentence cut from the short
// view stays visible when it carries one of them.
const qualifier=/\b(?:unless|only (?:if|when|after|once)|provided(?: that)?|as long as|assum\w+|except|however|caveat\w*|risks?|risky|depends?|depending|contingent|subject to|not (?:yet )?(?:verified|confirmed|tested|checked|known)|unverified|unconfirmed|untested|uncertain\w*|unclear|provisional\w*|tentative\w*|do not|don[’']t|must not|should not|cannot|can[’']t|warning|before (?:you|we|deciding|committing))\b/i

// Keep every character. Break after sentence punctuation that is followed by
// a new sentence, and at line breaks.
function sentences(text:string){
  const parts:string[]=[]
  let start=0
  for(const match of text.matchAll(/[.!?]["'”’)\]]*\s+(?=["'“(\[]?[\p{Lu}\p{N}])|\n+/gu)){
    const end=match.index+match[0].length
    parts.push(text.slice(start,end))
    start=end
  }
  if(start<text.length) parts.push(text.slice(start))
  return parts
}

// At most `limit` words, ending on a sentence where possible. Returns the
// conditional sentences that did not fit so the caller can keep them in view.
export function shorten(source:string,limit=wordLimit){
  const text=source.trim()
  if(countWords(text)<=limit) return {text,shortened:false,cut:false,kept:[] as string[]}
  const parts=sentences(text)
  let shown='',used=0,index=0
  for(;index<parts.length;index++){
    const size=countWords(parts[index])
    if(used+size>limit) break
    shown+=parts[index]
    used+=size
  }
  let rest=parts.slice(index)
  // cut: a sentence was split, so its meaning cannot be vouched for.
  const cut=!shown
  if(!shown){
    // One sentence longer than the limit. Cut at a word, never inside one.
    const first=rest[0]
    const last=Array.from(first.matchAll(/\S*[\p{L}\p{N}]\S*/gu))[Math.max(1,limit)-1]
    const cut=last ? last.index+last[0].length : first.length
    shown=first.slice(0,cut)
    rest=[first.slice(cut),...rest.slice(1)]
  }
  const kept=rest.map(part=>part.trim()).filter(part=>part && qualifier.test(part))
  return {text:shown.trim()+' …',shortened:true,cut,kept}
}

function items(text:string){
  const lines=text.split('\n').map(line=>line.replace(/^\s*(?:[-*•]+|\d{1,2}[.)])\s+/,'').trim()).filter(Boolean)
  if(lines.length!==1) return lines
  return sentences(lines[0]).map(part=>part.trim()).filter(Boolean)
}

// The page's own title when Nexus read it. Otherwise the site's address,
// never words guessed from the rest of the link.
export const sourceTitle=(address:string,titles?:Map<string,string>)=>titles?.get(address) ?? new URL(address).hostname.replace(/^www\./,'')
// The full answer and what Details says about it, for the export.
export const wholeText=(brief:AtlasBrief)=>[[fullTitles.full,...brief.full??[]],[fullTitles.left,...(brief.left??[]).map(leftText)],['Notes',...brief.limits??[]]]
  .filter(part=>part.length>1).map(([title,...rows])=>'\n\n### '+title+'\n\n'+rows.join('\n\n')).join('')
export const retryCost='Checking again uses up to 7 requests.'
export function atlasBrief(room:Room):AtlasBrief {
  return finished(room,currentBrief(room))
}
// One card format for every finished answer. A Chat or Fixed answer without a
// page check fills it from Atlas's own labelled reply. A question for the
// host, open research and an outdated answer keep their own views.
function finished(room:Room,brief:AtlasBrief):AtlasBrief {
  if(brief.kind!=='answer' || brief.audit || brief.plain?.decision || !brief.text && !brief.next)return brief
  const line=(s:string)=>words(s).replace(/\x60/g,'')
  const note=brief.note.replace(detailNote,'').trim()
  const pick=line(brief.text) || note
  const topic=topicMessages(room.messages),given=new Set(topic.filter(m=>m.by!=='you' && m.by!=='chair' && !m.error).flatMap(m=>splitLinks(m.text).flatMap(p=>p.url??[])))
  const cited=[...new Set(splitLinks(room.messages[brief.source]?.text??'').flatMap(p=>p.url??[]))].slice(0,2)
  const differ=brief.caveats.some(c=>c.label==='Disagreement')?undefined:savedPages(room,room.pageReview?.pages)?.split
  const checked=brief.plain?.checked??[],more=[...(brief.plain?.open??[]),...(brief.plain?.more??[])]
  // Two reasons fit. One that states a condition or an assumption goes first in line for a place.
  const kept=new Set([...brief.reasons].sort((a,b)=>Number(qualifier.test(b))-Number(qualifier.test(a))).slice(0,2))
  // A card that shows only the start of Atlas's reply has the whole reply under Details.
  const said=room.messages[brief.source]
  const full=brief.shortened && said?.by==='chair'?said.text.split('\n').map(textOf).filter(Boolean):[]
  return {...brief,note:note===pick?'':note,...(full.length?{full}:{}),
    plain:{decision:{pick,why:brief.reasons.filter(r=>kept.has(r)).map(line),change:brief.caveats.map(c=>c.label+': '+line(c.text)).join(' '),first:brief.next?.kind==='step'?line(brief.next.text):'',...(differ?{split:line(differ)}:{})},
      ...(cited.length?{cited:cited.map(url=>({url,title:sourceTitle(url)})),...(cited.every(url=>given.has(url))?{}:{citedLabel:'Links in this answer'})}:{}),advice:pick,label:'',checked,open:[],more,step:''}}
}
function currentBrief(room:Room):AtlasBrief {
  const brief=recordedBrief(room)
  const result=displayAnswer(room)
  const scope=checkScope(room)
  if(result && scope){
    const hold=evidenceHold(room.review,room.messages)
    const review=reviewApplies(room.review,room.messages)?room.review:undefined
    // The review is bounded and its hold short-circuits on the first unresolved
    // batch. Include later advisor material and overflow in Details as well.
    const extra=claimsAfter(room,scope.topic).map(c=>({claim:c.text,by:c.by,kind:c.kind,unparsed:c.unparsed,state:'unsupported'}))
    const attributed=result.supported
    const record=restoreCheck(room,room.factCheck??room.pageReview)
    const proposed=attributed?citations(room,Infinity):[]
    const material=[...(review?.findings??[]),...(hold?.open??[]),...extra]
    // Group repeated references to the same quoted text on the same page.
    // Only the display is grouped. The execution check still examines each claim.
    const rows=auditRows(attributed?proposed.filter((c,i)=>proposed.findIndex(x=>x.url===c.url && x.passage===c.passage)===i &&
        !/https?:|[<>\[\]|]/i.test(c.claim) && c.claim.trim().split(/\s+/).length>=3)
      .map(c=>({state:'reported',by:speaker(room.messages[c.message]),claim:c.claim})):material,record?.read)
      .filter(row=>!attributed?.some(p=>p.claim===row.text) && !proposed.some(c=>row.text==='| '+c.claim))
      .flatMap(row=>{
        const c=attributed && proposed.find(c=>c.claim===row.text && speaker(room.messages[c.message])===row.by)
        if(!c)return [row]
        // An advisor can cite a page under a bare label such as “PayPal fixed fee”.
        // The sentence it quoted completes it. A label with no sentence is left out.
        const quote=c.passage!==c.claim && c.passage.length<=220 && !/https?:|[<>\[\]|]/i.test(c.passage) &&
          !attributed.some(p=>normalized(p.passage)===normalized(c.passage))
        if(quote)return [{...row,text:row.text.replace(/[.:]$/,'')+': “'+c.passage+'”'}]
        return /[.!?]$/.test(row.text) || row.text.trim().split(/\s+/).length>=5?[row]:[]
      })
    const line=auditLabels.map(label=>{
      const count=rows.filter(r=>r.outcome===label).length
      return label==='Advice'?count+(count===1?' piece of advice':' pieces of advice'):count+' '+label.toLowerCase()
    }).join(' · ')
    // Commands arrive in backticks. The card is plain text, so the marks go.
    const plainText=(s:string)=>s.replace(/\x60/g,'')
    const card=result.card
    const decision=card && {pick:plainText(card.pick),why:card.why.map(plainText),change:plainText(card.change),first:plainText(card.first),...(card.split?{split:plainText(card.split)}:{}),...(card.weak?{weak:plainText(card.weak)}:{})}
    const facts=result.facts.map(plainText)
    const title=(url:string)=>sourceTitle(url,result.titles)
    const cited=(card?.cited??[]).map(url=>({url,title:title(url)}))
    const headline=decision?.pick??result.advice
    const whole=result.whole
    const shown=(whole?.full??[]).flatMap((part,i):(string|Group)[]=>{
      const all=pointsOf(part).map(plainText),points=i || normalized(all[0])!==normalized(headline)?all:all.slice(1)
      return !points.length?[]:Array.isArray(part)?[points.join(' ')]:[{...part,label:plainText(part.label),points}]
    })
    // Without a full answer the advisors' own positions stand in for it, complete.
    const every=attributed?finalPositions(room):[],positions=every.filter(p=>p.complete || !whole?.full.length)
    const told=(p:typeof positions[number])=>whole?.full.length?p.answer+' '+p.change.replace(/^Choose differently if (?=Choose\s)/,'').replace(/^Choose differently if /,'Choose differently if: '):wholePosition(p)
    const long=positions.some(p=>leading(p.answer)!==p.answer || p.points || p.caveats || p.more)
    const reason=result.reason
    const check=scope.official?(reason?'Retry':'Check again'):record?.pages?.decision && !proposed.length?undefined:'Check again'
    const pending=brief.kind==='question' && pendingQuestion(room)
    const step=pending?'What would you like the advisors to consider?':result.step
    const sections=rebuiltSections(result)
    // Always construct a new view. No fallbacks to the transcript, including
    // the old provisional lead, the chair's summary and the prior plan.
    return {kind:'answer',state:brief.state,stateLabel:resultLabel(room,brief.stateLabel),goal:brief.goal,by:'Nexus',chair:false,
      heading:attributed?'':'Advice',source:brief.source>=0?brief.source:scope.topic,at:room.factCheck?.read?.readAt,
      text:headline,shortened:false,provisional:'',reasons:facts,caveats:[],
      input:pending?'needed':'unknown',held:!!hold || !result.ok,checks:brief.checks,reviewLine:brief.reviewLine,note:decision?'':reason,sections,
      plain:{decision,...(attributed && decision && shown.length?{whole:shown}:{}),...(cited.length?{cited}:{}),advice:headline,label:'',checked:facts.map(text=>({text,date:''})),open:[],more:[],step},
      ...(attributed?{pageLinks:result.sources,...(result.joined?{joined:result.joined}:{}),...(whole?.full.length?{full:whole.full.map(p=>plainText(groupText(p)))}:{}),...(whole?.left.length?{left:whole.left.map(l=>({...l,text:plainText(l.text),why:plainText(l.why)}))}:{}),...(whole?.limits.length?{limits:whole.limits}:{}),
        ...(positions.length>1 || positions.length && long?{positions:positions.map(p=>({by:p.name,text:told(p)}))}:{}),pageTitles:result.sources.map(title),excerpts:attributed.map(p=>({text:p.passage,url:p.sourceUrl,title:title(p.sourceUrl)+(p.collapsed?' · collapsed section':'')}))}:{}),audit:rows,records:result.details,recordSources:[...new Set([...result.sources,...(attributed??[]).map(p=>p.sourceUrl)])],retryRead:check,...(check && !scope.official?{retryCost}:{}),claims:[],status:{line:attributed?[attributed.length?attributed.length+' page passages':'',line].filter(Boolean).join(' · '):line,detail:[]},
      footer:''}
  }
  if(scope && brief.kind!=='empty' && (scope.official || room.review || room.adaptive || citations(room).length || brief.kind==='answer' && !!room.sessionId)) {
    brief.retryRead='Check again'
    if(!scope.official)brief.retryCost=retryCost
  }
  const run=room.adaptive
  // A permission-only reply changes access, not the subject of the decision.
  // Carry forward only the presentation while the current hold still applies.
  if(run?.stop && run.through && run.through<room.messages.length && brief.held && brief.plain){
    const tail=room.messages.slice(run.through)
    const posts=tail.filter(hostTurn)
    if(posts.length && !tail.some(m=>m.newTopic || m.error || (m.note && !m.web)) &&
      posts.every(m=>accessOnly(m.text))){
      const prior=recordedBrief({...room,messages:room.messages.slice(0,run.through)})
      if(prior.held && prior.plain && prior.plain.checked.length===brief.plain.checked.length){
        brief.plain={...prior.plain,checked:brief.plain.checked}
        brief.next=prior.next
      }
    }
  }
  if(!run?.stop || run.through!==room.messages.length || !brief.status ||
    !['time','budget','blocked','no-progress','done','settled'].includes(run.stop) ||
    brief.kind==='question' || brief.state==='archived') return brief
  const step=brief.claims.find(c=>!c.unparsed && displayable(c.text) && c.state!=='confirmed' && !c.cut && countWords(c.text)<=16 && c.message!==undefined)
  const check=step?'Check a primary source for “'+step.text.replace(/[.!?]+$/,'')+'”.':'Verify the key assumption against a primary source.'
  if(brief.kind!=='earlier' && brief.plain?.advice && brief.plain.advice!=='No decision yet.'){
    if(!brief.plain.step) {
      brief.plain.step=check
      brief.next={kind:'step',text:check}
    }
    return brief
  }
  // A timed-out or unavailable chair must not hide the best available
  // position. This is a display fallback only. It never becomes a decision.
  const choice=advisorChoice(room.messages)
  const advice=choice?.advice ?? 'Wait to act until the key evidence is checked.'
  brief.by=choice?speaker(choice.message):'Nexus'
  brief.chair=false
  brief.source=choice?room.messages.indexOf(choice.message):-1
  brief.at=choice?.message.at
  brief.heading='To verify'
  brief.kind='research'
  brief.held=true
  brief.text=advice
  brief.provisional=firstSentence(advice,26)
  brief.next={kind:'step',text:check}
  brief.plain=plainCard(room,brief,{advice,unresolved:'',step:check})
  return brief
}

function recordedBrief(room:Room):AtlasBrief {
  const topic=topicMessages(room.messages)
  const state=meetingState(room)
  const brief:AtlasBrief={goal:topic[0]?.text.trim() ?? '',state,stateLabel:resultLabel(room,states[state]),kind:topic.length?'none':'empty',
    heading:'',by:'',chair:false,source:-1,text:'',shortened:false,provisional:'',reasons:[],caveats:[],
    input:'unknown',note:'',checks:[adaptiveSummary(shownAdaptive(room)),reviewLine(room.review)].filter(Boolean),claims:[],sections:[]}
  // Open evidence decides what the summary may say. The chair's wording,
  // whatever its tag, is not shown as the answer while a claim in the
  // reviewed topic is unsupported, and a later thank-you or request does not
  // change that. Nexus states what is open instead.
  const hold=evidenceHold(room.review,room.messages)
  brief.claims=briefClaims(room,hold?hold.open.filter(f=>f.added):[])
  for(const f of hold?.open??[]) if(f.unreviewed){
    brief.claims.push({state:'unsupported',text:f.claim!,by:f.by!,message:f.message,source:'Not reviewed',date:'',checked:false,...(f.unparsed?{unparsed:true}:{})})
  }
  const totals=claimTotals(advisorClaims(brief.claims),checkedRecords(room).length)
  brief.claimHeading=totals.headline || totals.heading
  if(totals.headline) brief.headline=totals.headline
  if(reviewApplies(room.review,room.messages)) brief.comparison=advisorTable(topic)
  // One count for every view: the advisor claims listed. The chair's own statements are shown apart and are not claims.
  const counted1=totals.headline || reviewLine(room.review,advisorClaims(brief.claims).map(claim=>claim.state))
  if(counted1){
    brief.reviewLine=counted1
    brief.checks=[adaptiveSummary(shownAdaptive(room)),counted1].filter(Boolean)
  }
  const status=briefStatus(room,brief.checks,totals)
  if(status){
    brief.status=status
    const run=shownAdaptive(room)
    brief.footer=adaptiveFooter(run) || (room.review?.status==='unavailable'?'No independent reviewer was available.':
      room.review?.status==='cancelled'?'The evidence review was stopped.':run?'':'The evidence was reviewed.')
  }
  const counted=()=>status?[status.line]:brief.checks
  const result=planResult(room)
  const failed=!!room.messages.at(-1)?.error
  if(failed) brief.note='The latest request failed. Retry it in chat.'
  if(!result) return brief
  brief.by=speaker(result)
  brief.chair=result.by==='chair'
  brief.source=room.messages.indexOf(result)
  if(result.at!==undefined) brief.at=result.at
  const aligned=reconcile(room,result)
  if(aligned){brief.by=aligned.by;brief.chair=false}
  brief.sections=roomSections(room,result,aligned)
  if(brief.headline) brief.sections=brief.sections.map(section=>section.label==='Evidence status'?
    {...section,text:brief.headline+'. Review open questions in Details before acting.'}:section)
  const review=meetingState({messages:[result]})
  const asked=review==='waiting' || review==='research'
  const question=pendingQuestion(room)
  if(hold && !question){
    brief.kind='research'
    brief.heading='To verify'
    brief.held=true
    brief.text='No decision yet. '+hold.line
    const parts=aligned?brief.sections:planSections(result)
    const part=(label:string)=>parts.find(section=>section.label===label && !section.missing)?.text ?? ''
    // The chair's own next step when it is a step toward closing the gap: a check, not the action the open claims
    // would have to justify. Otherwise Nexus names the first open advisor claim to check. The chair's own
    // unsupported wording is never repeated in the step.
    // The host has answered since this advice was given. It is no longer the current advice, and neither is its next step.
    const answered=room.messages.slice(brief.source+1).some(hostTurn)
    const own=answered?'':firstSentence(part('Next action'),25)
    const flagged=hold.open.some(f=>f.added && plainClaim(f.claim ?? '').text===plainClaim(claimSentences(part('Next action'))[0] ?? '').text)
    const first=hold.top.kind==='action'?undefined:brief.claims.find(claim=>!claim.unparsed && displayable(claim.text) && claim.state!=='confirmed' && claim.state!=='contradicted' && claim.message!==undefined && !claim.cut && countWords(claim.text)<=16)
    const step=own && checking.test(own) && !flagged && !operationClaim(own) && !own.endsWith('…')?own:
      first?'Check a primary source for “'+first.text.replace(/[.!?]+$/,'')+'”, or reply with what you know.':
      hold.top.kind!=='action' && brief.claims.some(claim=>claim.state==='unsupported')?'Check a primary source for the claims listed under Details, or reply with what you know.':holdStep(hold)
    brief.next={kind:'step',text:step}
    // Every open claim, attributed and in full. The card draws them from claims.
    brief.reasons=hold.open.map(finding=>holdRow(finding,400))
    // The chair's recommendation leads, in its own words and marked for what it is. Nothing else of the reply is shown here.
    const advice=answered?'':part('Recommendation')
    // What would change it: the missing fact itself, as the chair named it or as an advisor said they could not
    // establish it. With neither on record the line is left out.
    const doubt=openQuestions(room)[0]
    const change=firstSentence(part('Unresolved questions'),25) || (doubt?firstSentence(doubt.text,25):'')
    const room1=wordLimit-countWords([provisionalLabel,change,step,...counted()].join(' '))
    const lead=advice?shorten(sentences(advice).slice(0,2).join('').trim(),Math.max(8,Math.min(room1,leadLimit))):undefined
    if(lead){
      // Two sentences at most. A mark shows when the chair said more: the rest is one click away.
      brief.provisional=lead.text+(!lead.shortened && sentences(advice).length>2?' …':'')
      brief.label=provisionalLabel
      if(change) brief.change=change
      brief.shortened=lead.shortened || sentences(advice).length>2
    } else brief.note=answered?answeredNote:heldNote
    const plain=plainCard(room,brief,{advice,unresolved:part('Unresolved questions'),step})
    if(plain){
      brief.plain=plain
      if(plain.step) brief.next={kind:'step',text:plain.step}
    }
    return brief
  }
  if(!isCurrentBrief(room,result)){
    const what=review==='waiting'?'question':'answer'
    brief.kind='earlier'
    brief.heading='Earlier '+what
    brief.note=failed ? 'The latest request failed. The earlier '+what+' is not shown as current.' :
      'New messages arrived after this '+what+'. It is not shown as current.'
    brief.next={kind:'refresh',text:failed?'Retry the failed request in chat.':'Refresh the brief for an up-to-date recommendation.'}
    return brief
  }
  const refuted=reviewApplies(room.review,room.messages) ? room.review!.findings.filter(f=>f.state==='contradicted') : []
  const blocked=!!question || state==='research'
  const part=(label:string)=>{
    const found=brief.sections.find(section=>section.label===label)
    return found && !found.missing ? found.text : ''
  }
  const recommendation=part('Recommendation')
  const unresolved=part('Unresolved questions')
  brief.kind=question?'question':state==='research'?'research':'answer'
  brief.heading=blocked ? (state==='waiting'?'Your input needed':'To verify') :
    asked || !recommendation ? 'Chair review' : result.summary || result.outcome==='decided' ? 'Recommendation' : 'Chair review'
  // When the answer itself asks for input or research, lead with that ask
  // and keep any recommendation marked provisional.
  const asks=blocked && asked && !!unresolved
  const lead=asks ? unresolved : hold ? question : recommendation
  const second=asks && !hold ? recommendation : ''
  const evidence=hold ? [] : items(part('Supporting evidence'))
  const dissent=part('Disagreements')
  const step=question ? '' : part('Next action')
  const fixed=!lead && !second ? 'No explicit recommendation was recorded in this answer.' :
    state==='waiting' && !question ? 'The chair needs your input. Check the latest reply.' : ''

  // One budget for everything shown. Whole sentences and whole items only, taken in order of
  // consequence: the answer or question, the provisional recommendation, conditions cut from
  // either, the next step, open questions and disagreement, then reasons. Detail goes first.
  function pick(reserve:number){
    let left=wordLimit-reserve-countWords(fixed)-countWords(counted().join(' '))
    const out={text:'',provisional:'',reasons:[] as string[],caveats:[] as BriefCaveat[],step:'',trimmed:false,unsafe:false}
    const fits=(text:string,critical:boolean,label='')=>{
      if(!text) return false
      const cost=countWords(text)+countWords(label)
      if(cost>left){
        out.trimmed=true
        out.unsafe||=critical
        return false
      }
      left-=cost
      return true
    }
    // A long part that does not fit gives its first whole sentence, marked. Details has the rest.
    const part=(text:string,label='')=>{
      if(fits(text,true,label)) return text
      const first=text?sentences(text)[0].trim():''
      return first && first!==text.trim() && fits(first,true,label)?first+' …':''
    }
    const noted:string[]=[]
    const main=shorten(lead,Math.max(8,Math.min(left,asks?askLimit:leadLimit)))
    out.text=main.text
    left-=countWords(main.text)
    out.trimmed||=main.shortened
    // A question that had to be cut, or any sentence split in two, cannot be relied on as shown.
    out.unsafe||=main.cut || (asks && main.shortened)
    noted.push(...main.kept)
    if(second){
      const next=shorten(second,Math.max(8,Math.min(left,leadLimit)))
      if(fits(next.text,true)){
        out.provisional=next.text
        out.trimmed||=next.shortened
        out.unsafe||=next.cut
        noted.push(...next.kept)
      }
    }
    const also:BriefCaveat[]=[]
    for(const text of new Set(noted)) if(fits(text,true,'Also noted')) also.push({label:'Also noted',text})
    out.step=part(step)
    const doubt=asks?'':part(unresolved,'Open question')
    if(doubt) out.caveats.push({label:'Open question',text:doubt})
    // A claim a current source refuted stays in view beside the answer.
    for(const finding of refuted){
      const text=holdRow(finding,12)
      if(fits(text,true,'Evidence')) out.caveats.push({label:'Evidence',text})
    }
    const against=part(dissent,'Disagreement')
    if(against) out.caveats.push({label:'Disagreement',text:against})
    out.caveats.push(...also)
    // Conditional reasons first, then plain ones. They are listed in their original order.
    const chosen=new Set<number>()
    for(const conditional of [true,false]) evidence.forEach((item,index)=>{
      if(qualifier.test(item)!==conditional) return
      if(chosen.size>=reasonLimit){
        out.trimmed=true
        out.unsafe||=conditional
      } else if(fits(item,conditional)) chosen.add(index)
    })
    out.reasons=evidence.filter((_,index)=>chosen.has(index))
    return out
  }
  let shown=pick(0)
  if(shown.trimmed) shown=pick(Math.max(countWords(detailNote),countWords(unsafeNote)))
  brief.text=shown.text
  brief.provisional=shown.provisional
  brief.reasons=shown.reasons
  brief.caveats=shown.caveats
  brief.shortened=shown.trimmed
  if(question) brief.next={kind:'reply',text:''}
  else if(shown.step) brief.next={kind:'step',text:shown.step}
  // When something that could change the decision is left out, say so plainly and point to the full answer.
  brief.note=[fixed,shown.unsafe ? unsafeNote : shown.trimmed ? detailNote : ''].filter(Boolean).join(' ')
  brief.input=question?'needed':!blocked && review==='decided' && (state==='decided' || state==='ready')?'none':'unknown'
  if(!question){
    const plain=plainCard(room,brief,{advice:recommendation,unresolved,step:firstSentence(step,26)})
    if(plain) brief.plain=plain
  }
  return brief
}

// Optional research evidence. The transport owns the stored shape. The
// panel still checks every field before it draws anything.
export type EvidenceSource={title:string;kind:'project'|'web';url?:string;date?:string;excerpt?:string;stale?:boolean}
export type Evidence={status:'searching'|'ready'|'partial'|'unavailable'|'cancelled';sources:EvidenceSource[];note?:string}
const evidenceStates=['searching','ready','partial','unavailable','cancelled'] as const

function clip(value:unknown,limit:number){
  if(typeof value!=='string') return ''
  const text=value.replace(/\s+/g,' ').trim()
  return text.length>limit ? text.slice(0,limit-1).trimEnd()+'…' : text
}

function safeLink(value:unknown){
  if(typeof value!=='string' || value.length>2048) return ''
  try {
    const url=new URL(value)
    return url.protocol==='https:' && !url.username && !url.password ? url.href : ''
  } catch { return '' }
}

export function readResearch(value:unknown):Evidence|undefined {
  if(!value || typeof value!=='object') return
  const raw=value as {status?:unknown;sources?:unknown;note?:unknown}
  const status=evidenceStates.find(item=>item===raw.status)
  if(!status) return
  const sources:EvidenceSource[]=[]
  for(const item of Array.isArray(raw.sources)?raw.sources.slice(0,50):[]){
    if(!item || typeof item!=='object') continue
    const row=item as Record<string,unknown>
    const title=clip(row.title,200)
    if(!title || (row.kind!=='project' && row.kind!=='web')) continue
    const url=safeLink(row.url), date=clip(row.date,40), excerpt=clip(row.excerpt,600)
    sources.push({title,kind:row.kind,...(url?{url}:{}),...(date?{date}:{}),...(excerpt?{excerpt}:{}),...(row.stale===true?{stale:true}:{})})
  }
  const note=clip(raw.note,400)
  return {status,sources,...(note?{note}:{})}
}

export function evidenceLine(evidence:Evidence){
  const count=evidence.sources.length
  const stale=evidence.sources.filter(source=>source.stale).length
  const total=count+' source'+(count===1?'':'s')
  const base=evidence.status==='searching' ? 'Checking sources…'+(count?' '+total+' so far':'') :
    evidence.status==='ready' ? (count?total+' returned':'No sources found') :
    evidence.status==='partial' ? 'Partial evidence · '+total :
    evidence.status==='unavailable' ? (evidence.note?.startsWith('Search reported.')?'No usable citations':'Unavailable')+(count?' · '+total+' kept':'') :
    'Cancelled'+(count?' · '+total+' kept':'')
  const direct=evidence.note?.startsWith('Official metadata read directly.')
  return base+(direct?' · direct metadata':'')+(evidence.sources.some(s=>s.kind==='web')?' · unverified':'')+(stale?' · '+stale+' may be outdated':'')
}

// A calendar date stays a calendar date in every time zone. Anything that is
// not an ISO date is shown exactly as it was supplied.
export function sourceDate(date:string|undefined,locale?:string){
  if(!date) return {text:'Undated'}
  const day=/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(date)
  const time=day ? Date.UTC(Number(day[1]),Number(day[2])-1,Number(day[3])) : NaN
  if(!day || Number.isNaN(time) || new Date(time).getUTCDate()!==Number(day[3])) return {text:date}
  return {text:new Date(time).toLocaleDateString(locale,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}),iso:day[0].slice(0,10)}
}
