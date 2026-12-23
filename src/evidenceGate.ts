// The evidence gate. Nexus, not the chair, decides whether a meeting may be
// recorded as decided. The gate looks at three things together: the state of
// every claim the advisors made, what the host has since said about those
// claims, and what the latest decision text itself asserts. While any of
// that is unsupported, no surface presents a decision or repeats the chair's
// certainty. The chair's words stay in the transcript unchanged.
import { claimsAfter, claimLimit } from './evidenceReview.ts'
import { ids, type Message } from './protocol.ts'
import { catalogTitle, claimFact, claimParts, directReviewer, factSentence, quoteFacts, recordFact, releaseTitle, sameFact, type Fact } from './facts.ts'
import { common, contentStems, directiveLabel, directives, withoutQuotes, entities, figures, hedge, negation, operationClaim, operationDenied, plainClaim, sentences, stem, versions, withoutLinks } from './claimText.ts'

export type GateFinding={
  state:string;kind?:string;note?:string;claim?:string;by?:string;message?:number;quote?:string;reviewer?:string;source?:{title?:string;date?:string;kind?:string;url?:string}
  // Set on a statement the decision text added. No advisor made it and nobody reviewed it.
  added?:boolean;unreviewed?:boolean;unparsed?:boolean
}
import {claimTotals,sourcePointer} from './claimText.ts'
export type GateReview={status?:string;findings?:GateFinding[];records?:import('./checked.ts').ReadReceipt}
// note: typed while a meeting ran, to guide it. A note steers the advisors. It never answers a claim and is never evidence.
export type GateMessage={by:string;text?:string;error?:unknown;summary?:boolean;newTopic?:boolean;chairName?:string;note?:unknown;
  outcome?:string;dispatch?:{debate?:boolean}}
export type Decision={text:string;by?:string}
export type Hold={open:GateFinding[];total:number;line:string;top:GateFinding}

export const conflictNote='Current sources conflict.'
const labels:Record<string,string>={confirmed:'Confirmed',reported:'Reported, not verified',stale:'Outdated source',
  contradicted:'Contradicted',unsupported:'Unsupported'}
export const gateLabel=(state:string)=>labels[state] ?? 'Unverified'

// The host speaking in a message of their own. Only that can answer a claim.
const hostSaid=(m:GateMessage)=>m.by==='you' && !m.note
const findingsOf=(review:GateReview|undefined)=>Array.isArray(review?.findings)?review.findings.filter(f=>f && typeof f.state==='string'):[]
// Where the reviewed question ends: the last reviewed advisor message, or
// the debate question itself when there was nothing to check.
function anchor(review:GateReview|undefined,messages:GateMessage[]){
  const reviewed=findingsOf(review).map(f=>Number.isInteger(f.message)?f.message!:-1)
  if(reviewed.length) return Math.max(...reviewed)
  for(let i=messages.length-1;i>=0;i--) if(messages[i].by==='you' && messages[i].dispatch?.debate===true) return i
  return -1
}
// A review speaks for its topic. A thank-you, a request to continue or a
// request to the chair leaves it in force. Only a new topic ends it.
export function reviewApplies(review:GateReview|undefined,messages:GateMessage[]){
  if(!review || !Array.isArray(review.findings)) return false
  return !messages.slice(anchor(review,messages)+1).some(m=>m.by==='you' && m.newTopic===true)
}

const doubt=/\b(?:doubt\w*|unsure|unverified|unconfirmed|unsupported|unproven|claimed|claims?|said|says|allegedly|supposedly|apparently|verify|whether|no record|(?:without|no|not|lacks?|lacking|pending|awaiting|needs?|requires?)\s+(?:any\s+|an\s+)?(?:independent(?:ly)?\s+)?(?:verification|confirmation|verified|confirmed))\b/i
const question=/[?？]["'”’)*\s]*$/
// A sentence that says of itself that it is not verified. It claims no more than that.
const disclaimed=/\b(?:without|no|lacks?|lacking|pending|awaiting)\s+(?:any\s+)?(?:independent\s+)?(?:verification|confirmation)\b|\bnot\s+(?:yet\s+)?(?:independently\s+)?(?:verified|confirmed)\b|\bunverified\b|\bunconfirmed\b/i
// Does this sentence say what the claim says? Same version when the claim
// has one, and most of the same words. yes: it affirms. no: it denies.
const certain=/\b(?:confirmed|verified|correct|true|accurate|certain|established|proven|settled|holds|stands)\b/i
function restates(sentence:string,claim:string,loose=false):'yes'|'no'|undefined{
  const wanted=versions(claim)
  const stated=versions(sentence)
  // A decision that calls a claim confirmed without repeating its version still asserts it.
  const vague=loose && !stated.size && certain.test(sentence)
  if(!vague && [...wanted].some(v=>!stated.has(v))) return
  // A number is part of what is claimed: Windows 11 says nothing about Windows 10.
  const numbers:string[]=[...figures(sentence)]
  if(!vague && figures(claim).some(n=>!numbers.includes(n))) return
  const stems=contentStems(claim)
  if(!stems.size) return
  const held=contentStems(sentence)
  const shared=[...stems].filter(word=>held.has(word)).length
  if(wanted.size ? shared<2 || shared<stems.size/2 : shared<Math.ceil(stems.size*0.6)) return
  return negation.test(withoutLinks(sentence))===negation.test(withoutLinks(claim))?'yes':'no'
}
const statements=(text:string)=>text.split('\n')
  .map(line=>line.replace(/^\s*(?:\[\[[\w-]+\]\]\s*)?(?:[-*•#]+\s*)?(?:\**\d{1,2}[.)]\**\s*)?\**[A-Za-z][A-Za-z ]{2,28}\**\s*(?:[:–—](?!\/\/)|\s-(?=\s))\**\s*/,''))
  .flatMap(line=>sentences(line))

// What the host has said about a claim since the review. Only a plain
// statement counts. A question, a doubt or a condition is not an answer.
// Only what the host states counts, read by its form and not by a list of verbs:
// a line labelled as something to look into ("Check: …", "TODO - …") states nothing, whatever follows the label;
// a sentence that starts with its verb is an instruction; one that starts with an auxiliary is a question;
// and what the host wishes, thinks or wonders is not what the host says is so.
const inverted=/^(?:is|are|was|were|am|do|does|did|has|have|had|can|could|will|would|shall|should|may|might|must)\b/i
const attitude=/\b(?:I|we)\s+(?:\w+ly\s+)?(?:wish|hope|think|believe|assume|guess|suspect|wonder|expect|imagine|suppose|hear|heard|understand|gather|recall|(?:was|were|am|are)\s+told)\b|\bas far as (?:I|we)\b|\bto (?:my|our) knowledge\b/i
function hostStatements(hostTexts:string[]):string[]{
  const out:string[]=[]
  for(const text of hostTexts) for(const line of text.split('\n')){
    if(directiveLabel.test(line)) continue
    for(const sentence of statements(line)){
      // A word that only joins this sentence to the last one, "And …", "Yes, …", is not its subject.
      const own=withoutLinks(sentence).trim().replace(/^(?:(?:and|but|also|so|well|ok|okay|yes|right|actually|fyi|indeed|correct|confirmed|true)[,.!\s]+)+/i,'')
      if(question.test(own) || inverted.test(own) || doubt.test(own) || attitude.test(own) || /\b(?:if|unless|may|might|maybe|perhaps|probably)\b/i.test(own)) continue
      const names=new Set<string>()
      for(const word of entities(own)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
      const list=clauses(own,names)
      if(list.length?!assertions(list,names).length:shape(own,names)!=='fact') continue
      out.push(sentence)
    }
  }
  return out
}
function hostView(claim:string,hostTexts:string[]):'yes'|'no'|undefined{
  let view:'yes'|'no'|undefined
  for(const sentence of hostStatements(hostTexts)) view=restates(sentence,claim) ?? view
  return view
}

const strictVersion=/(?<![\w.])v\d+(?:\.\d+)+(?![\w])|(?<![\w.])\d+\.\d+\.\d+(?![\w]|\.\d)/gi

// Reading the decision text. Every clause is one of: a question, an explicit
// uncertainty, a condition, advice, or an assertion. Only an assertion needs
// support, and it needs all of it. The tests below use grammar words only
// (articles, pronouns, auxiliaries, modals), never topic words, so a new
// kind of claim is not missed because nobody listed it.
const subjects=new Set(('the a an this that these those it its there both all each every no some any our your their his her my we i you they he she one neither either most '+
  'many few several nothing none nobody zero').split(' '))
const auxiliary=/\b(?:is|are|was|were|be|been|being|has|have|had|does|did|am)\b|n['’]t\b|\w['’](?:s|re|ve)\b/i
const nounEnding=/(?:tion|sion|ment|ness|ity|ility|ing|ance|ence|ship|ism)s?$/i
const stance=/\b(?:should|would|could|might|may|ought|let['’]s|let us|recommend(?:s|ed)?|suggest(?:s|ed)?|advi[sc]e[sd]?|propose[sd]?|prefer(?:s|red)?)\b|\b(?:I|we)\s+(?:can|will|think|believe|expect)\b|\byou\s+(?:can|will)\b/i
const conditionLead=/^(?:if|once|when|whenever|unless|until|before|after|in case|provided|assuming|as soon as)\b/i
const uncertainSection=/^(?:disagreements?|(?:open|unresolved) questions?|uncertainty|research required)$/i
const labelled=/^\s*(?:\[\[[\w-]+\]\]\s*)?(?:[-*•#]+\s*)?(?:\**\d{1,2}[.)]\**\s*)?\**([A-Za-z][A-Za-z ]{2,28}?)\**\s*(?:[:–—](?!\/\/)|\s-(?=\s))\**\s*/
// One statement, read as who or what it is about (before its verb), what
// it says (after it), its qualifiers and its polarity. Shared words across
// two statements prove nothing: an assertion is supported only when a
// single statement carries all of it.
type Parsed={all:Set<string>;pre:Set<string>;post:Set<string>;order:string[];verb?:string;cut?:number;aux:boolean;negative:boolean;loose?:boolean}
// Words Nexus's own review record uses, and the plain verbs for citing a source. They carry no claim of their own.
const record=contentStems('independent evidence review reviewed reviewer reviewers confirmed verified checked claim claims source sources quote quoted '+
  'dated today advisor advisors show shows state states say says list lists report reports read reads according')
const citing=contentStems('show shows state states say says list lists report reports read reads')
const linking=new Set('is are was were be been being am has have had does did'.split(' '))
// Grammar words that change how much is claimed. They must come from the same statement too.
const scope=new Set('only all most more same other yesterday tomorrow'.split(' '))
function parse(text:string,names:Set<string>,flip=false):Parsed{
  const raw=withoutLinks(text)
  const p:Parsed={all:new Set(),pre:new Set(),post:new Set(),order:[],aux:false,negative:negation.test(raw)!==flip}
  const add=(token:string)=>{
    if(!p.all.has(token)) p.order.push(token)
    p.all.add(token)
    ;(p.verb===undefined?p.pre:p.post).add(token)
  }
  let seen=0
  for(const match of raw.matchAll(/v?\d+(?:\.\d+)+(?![\w])|\d+(?:,\d{3})*%?|[A-Za-z]+/g)){
    const word=match[0],lower=word.toLowerCase()
    if(/^v?\d/.test(lower)){add((lower.includes('.')?'v':'n')+lower.replace(/^v/,''));continue}
    if(p.verb===undefined){
      const found=linking.has(lower)?'be':lower.length>2 && !lower.endsWith('ing') && citing.has(stem(lower))?'cite':
        seen>0 && word===lower && /^[a-z]{2,}[^s]s$/.test(lower) && !names.has(lower) && !common.has(lower)?stem(lower):undefined
      if(found){
        p.verb=found
        p.cut=match.index
        p.aux=found==='be'
        if(found!=='be' && found!=='cite') p.all.add(found)
        continue
      }
    }
    if(lower.length>2 && !common.has(lower)) seen++
    if(scope.has(lower)){add('q:'+lower);continue}
    // A short all-capitals word is a name, such as a region or a product.
    if(/^[A-Z]{2,}$/.test(word)){add(lower);continue}
    if(lower.length<3 || common.has(lower)) continue
    const token=stem(lower)
    if(!record.has(token)) add(token)
  }
  return p
}
// One statement read into its sides, for callers that compare two statements.
export const readStatement=(text:string,names:Set<string>)=>parse(text,names)
const within=(a:Iterable<string>,b:Set<string>)=>{for(const token of a) if(!b.has(token)) return false;return true}
// Does this one statement carry the whole assertion? Same words, same polarity, and for the same
// active verb the same side of it: "A calls B" does not support "B calls A".
function carries(c:Parsed,s:Parsed){
  if(!within(c.all,s.all) || c.negative!==s.negative) return false
  if(s.loose || !c.verb || c.verb!==s.verb || c.aux || s.aux) return true
  return within(c.pre,s.pre) && within(c.post,s.post)
}

type Clause={text:string;sentence:string;joined:boolean;subjects:string[];tails:string[]}
const coordination=/^(?:,\s*(?:and|or)?|and|or)$/
// Clauses of the text outside the sections a brief reserves for what is not settled.
// "A and B both list X" is one clause with two subjects. "X is listed by A and B" is one clause with a
// second object. A predicate without a subject continues the subject before it.
function clauses(text:string,names:Set<string>):Clause[]{
  const out:Clause[]=[]
  let skip=false
  for(const line of text.split('\n')){
    const label=labelled.exec(line)
    if(label) skip=uncertainSection.test(label[1].trim())
    if(skip) continue
    for(const sentence of sentences(label?line.slice(label[0].length):line)){
      if(question.test(sentence)) continue
      const whole=sentence.replace(/\s+/g,' ').trim()
      // An address is not text to cut at. Its colon and slashes are not punctuation.
      const parts=withoutLinks(sentence).split(/(\s*[;:—–]\s*|,\s*(?:(?:and|but|or|so|then|because|since)\s+)?|\s+(?:and|but|or|because|since|so|which|while|although|though|whereas|then)\s+|\s+(?=(?:if|once|when|whenever|unless|until|provided|assuming)\s))/i)
      const start=out.length
      let held='',pending:string[]=[]
      for(let i=0;i<parts.length;i+=2){
        const part=parts[i].trim()
        if(!part) continue
        const before=i?parts[i-1].trim().toLowerCase():'',after=i+1<parts.length?parts[i+1].trim().toLowerCase():''
        const first=part.split(/\s+/)[0]
        const lead=first.toLowerCase().replace(/[^a-z]/g,'')
        // A noun phrase: it starts with an article or pronoun, a known name or a number.
        const nounish=subjects.has(lead) || names.has(lead) || /^v?\d/.test(first)
        const previous=out.length>start?out.at(-1):undefined
        if(contentStems(part).size<2 && !(previous && (linking.has(lead) || /^[a-z]{2,}[^s]s$/.test(first)))){
          if(nounish && i+2<parts.length && coordination.test(after) && contentStems(part).size) pending.push(part)
          else if(previous && nounish && coordination.test(before) && !/^,?$/.test(before)) previous.tails.push(part)
          else if(previous && nounish) previous.text+=' '+part
          else if(!previous && nounish) held=(held+' '+part).trim()
          else if(previous && coordination.test(before) && contentStems(part).size) out.push({text:part,sentence:whole,joined:true,subjects:[],tails:[]})
          continue
        }
        let body=(held+' '+part).trim()
        // A predicate with no subject of its own is about the subject of the clause before it.
        if(previous && !held && !pending.length && (linking.has(lead) || (/^[a-z]{2,}[^s]s$/.test(first) && !names.has(lead)))){
          const earlier=parse(previous.text,names)
          body=(earlier.cut===undefined?previous.text:previous.text.slice(0,cutOf(previous.text,earlier.cut)))+' '+part
        }
        out.push({text:body,sentence:whole,joined:!!previous && coordination.test(before),subjects:pending,tails:[]})
        held=''
        pending=[]
      }
    }
  }
  return out
}
// parse() counts positions in the text without links. Clause text never holds a link by the time it is cut.
const cutOf=(text:string,cut:number)=>Math.min(cut,text.length)
// A statement of fact, as opposed to advice, a condition or an explicit uncertainty.
function shape(clause:string,names:Set<string>):'fact'|'instruction'|'other'{
  const text=withoutLinks(clause).trim()
  if(doubt.test(text) || conditionLead.test(text) || stance.test(text)) return 'other'
  const words=text.toLowerCase().match(/[a-z][a-z'’-]*|\d[\w.]*/g) ?? []
  // A version after the name is part of the subject: "Nexus 0.1.8 requires …" has its verb third.
  const first=words[0] ?? '',second=words.slice(1).find(word=>!/^\d+\.\d/.test(word)) ?? ''
  // An instruction starts with its verb: no subject before it, no auxiliary, and no verb in the third person after its first word.
  // After the first word, 's marks possession: "Confirm the catalog's pinned commit" has no auxiliary.
  const lead=/^\S+/.exec(text)?.[0] ?? ''
  // A modal after the first word means the first word is a subject: "Nexus can run on Windows 10" states a fact.
  const modal=/^(?:can|cannot|can['’]t|must|will|won['’]t|shall|does|doesn['’]t|did|didn['’]t)$/.test(second) && !/^(?:please|kindly|do|don['’]t|never|always|just|then|also|now|first|next)$/.test(first)
  const instruction=!subjects.has(first) && !modal && !auxiliary.test(lead+text.slice(lead.length).replace(/(?<=\w)['’]s\b/g,'')) && !nounEnding.test(first) &&
    !(/^[a-z]{2,}[^s]s$/.test(second) && !names.has(second))
  return instruction?'instruction':'fact'
}
// Clauses that state a fact. A subjectless fragment states one when the clause it continues does.
function assertions(list:Clause[],names:Set<string>){
  const out:Clause[]=[]
  let last=false
  for(const clause of list){
    const kind=shape(clause.text,names)
    // A continuation with no verb of its own, "…, B and compatibility before upgrading", is whatever its clause is.
    const text=withoutLinks(clause.text)
    if(clause.joined && !auxiliary.test(text) && parse(text,names).verb===undefined){
      if(last) out.push(clause)
      continue
    }
    last=kind==='fact' || (kind==='instruction' && clause.joined && last)
    if(last) out.push(clause)
  }
  return out
}
// Every reading of a clause: its own, and one for each further subject it is shared with.
function readings(clause:Clause,names:Set<string>):Parsed[]{
  const own=parse(clause.text,names)
  const rest=own.cut===undefined?clause.text:clause.text.slice(cutOf(clause.text,own.cut))
  return [own,...clause.subjects.map(subject=>parse(subject+' '+rest,names))]
}

// pending: versions that an open claim already carries. Repeating one adds no claim. The open claim holds the decision.
type Ground={statements:Parsed[];names:Set<string>;allowed:Set<string>;pending:Set<string>;open:boolean;listed:Parsed[]}
// Does one of the other statements already say everything this one says? Each clause must be carried whole by a
// single statement of the same certainty. Returns the statements that carry it.
export function coveredBy(text:string,others:string[]):number[]|undefined{
  const names=new Set<string>()
  for(const value of [text,...others]) for(const word of entities(value)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
  const mine=clauses(text,names)
  if(!mine.length || mine.some(clause=>clause.tails.length)) return
  const unsure=(value:string)=>hedge.test(withoutLinks(value)) || doubt.test(withoutLinks(value))
  const theirs=others.map(other=>unsure(other)===unsure(text)?clauses(other,names).flatMap(clause=>readings(clause,names)):[])
  const used=new Set<number>()
  for(const clause of mine) for(const reading of readings(clause,names)){
    if(reading.all.size<2) return
    const at=theirs.findIndex(list=>list.some(statement=>carries(reading,statement)))
    if(at<0) return
    used.add(at)
  }
  return [...used]
}
// The separate assertions of one sentence, each with its own subject. The sentence itself when it cannot be taken apart safely.
export function statedParts(text:string):string[]{
  const names=new Set<string>()
  for(const word of entities(text)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
  const list=clauses(text,names)
  return list.length>1 && list.every(clause=>!clause.subjects.length && !clause.tails.length)?list.map(clause=>clause.text):[text]
}
// Does the sentence state a fact about something, as opposed to a label, advice, a condition or a doubt?
export function statesFact(text:string){
  const names=new Set<string>()
  for(const word of entities(text)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
  const stated=(part:string)=>{
    const own=withoutLinks(part)
    return auxiliary.test(own) || parse(own,names).verb!==undefined || /\b[a-z]{3,}(?:ed|s)\b/.test(own.replace(/^\S+\s*/,''))
  }
  const list=clauses(text,names)
  // A sentence too short to split, "Version 2.0.0 is out.", is read whole.
  if(!list.length) return !question.test(text) && shape(text,names)==='fact' && stated(text)
  return assertions(list,names).some(clause=>stated(clause.text))
}
// What a statement is about: its words before the verb.
export function subjectOf(text:string){
  const names=new Set<string>()
  for(const word of entities(text)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
  const own=withoutLinks(text)
  const cut=parse(own,names).cut
  return cut===undefined?'':own.slice(0,cut).trim()
}
// The second statement says the same thing with more detail, and makes no further assertion of its own.
export function fullerForm(short:string,long:string){
  if(!coveredBy(short,[long])) return false
  const names=new Set<string>()
  for(const value of [short,long]) for(const word of entities(value)) for(const part of word.split(/[-/]/)) if(part) names.add(part)
  const mine=clauses(short,names).flatMap(clause=>readings(clause,names))
  return clauses(long,names).every(clause=>readings(clause,names).every(wide=>mine.some(narrow=>carries(narrow,wide))))
}

// Does a disclaimer cover this clause? It covers the clause it is in. Without a subject of its own, ", without independent
// verification" or ", which is unverified", it covers the whole sentence. With one, "…, but installation remains unverified",
// it speaks for that part only.
function disclaims(clause:Clause){
  if(disclaimed.test(clause.text)) return true
  const parts=withoutLinks(clause.sentence).split(/\s*[;:—–]\s*|,\s*|\s+(?:but|and|though|although|while|whereas|yet)\s+/i)
  const part=parts.find(text=>disclaimed.test(text))
  if(part===undefined) return false
  const before=part.slice(0,disclaimed.exec(part)!.index).replace(/^\s*(?:but|and|though|although|while|whereas|yet)\s+/i,'')
  return !contentStems(before).size
}

// ---- The fail-closed gate ----
// Free text is not read for what it means. Two questions are asked of it, and both have closed answers.
// 1. Is this finding confirmed? Only when it is a direct read whose saved sentence is the fixed form of a typed record and
//    the claim fits a fact template with the same fields. Whatever a reviewer, an advisor, a note or the chair said changes nothing.
// 2. May the decision text say this sentence without holding the decision? Only when the sentence is, word for word, a
//    confirmed fact or something the host stated in a message of their own, or when it has one of a few closed shapes that
//    state nothing: a question, an instruction or stance, a condition, or a plain statement that something is not known.
//    Every other sentence is treated as stating a fact nobody confirmed, whatever its tense, polarity or wording.

// The confirmed facts of a finding, or none. The first fact is dated by the cited record.
function factsOf(f:GateFinding):Fact[]{
  if(f.state!=='confirmed' || f.kind==='action' || f.reviewer!==directReviewer) return []
  const stated=quoteFacts(f.quote).map((fact,i)=>({...fact,...(i===0 && f.source?.date && f.source.title===(fact.kind==='release'?releaseTitle:catalogTitle)?{date:f.source.date}:{})}))
  const parts=claimParts(f.claim ?? '')
  if(!stated.length || !parts.length) return []
  // The row has to name the record it cites: the record's own title and address for that fact, as a web source. A row
  // with no source, a project source or any other address confirms nothing, when it is written and when it is restored.
  const first=/^.*?\.(?=\s+(?:GitHub lists |The catalog lists )|$)/.exec((f.quote ?? '').trim())?.[0]
  const cited=recordFact({kind:f.source?.kind,title:f.source?.title,url:f.source?.url,excerpt:first})
  if(!cited || cited.kind!==stated[0].kind || cited.version!==stated[0].version) return []
  return parts.every(part=>part.fact && stated.some(fact=>sameFact(part.fact!,fact)))?stated:[]
}
export const confirmedFact=(f:GateFinding)=>factsOf(f).length>0
// Two sentences are the same sentence: same words in the same order. Case, spacing, quote marks and the closing full stop aside.
const same=(text:string)=>text.toLowerCase().replace(/[“”"'‘’`*_]/g,'').replace(/[\s\u00a0]+/g,' ').replace(/[.\s]+$/,'').trim()
// What the host stated, sentence by sentence, exactly as typed. A line that asks for something to be looked into states
// nothing, with or without a list number in front. The only words set aside are a plain "Yes," or "I checked:" before the sentence.
const affirm=/^(?:yes|confirmed|i confirm(?: that)?|i checked(?: and)?|i verified(?: that)?)[,:]?\s+/i
// A message is read whole before any sentence in it is taken as the host's word. One that quotes, restates, asks about, asks
// to check or doubts something is an instruction or a question about the claim, on however many lines. It states nothing.
const directiveLine=new RegExp('^\\s*(?:[-*•#>]+\\s*|\\(?\\d{1,3}[.):]?\\)?\\s+)*\\**(?:'+directives+')\\b','i')
const judged=/\b(?:wrong|false|incorrect|untrue|inaccurate|mistaken|doubt\w*|disagree\w*|disput\w*|unsure|not\s+(?:sure|true|right|correct|convinced|certain))\b/i
const restated=/\b(?:said|says|wrote|writes|put it|claims?|claimed|stated|states|according to|quot(?:e|es|ed)|restat\w*|repeat\w*|the following|as follows)\b/i
function instructsOnly(text:string){
  // A question that points back at what was just written, "Is that right?", asks about it. A question of its own,
  // "Should we pull the lever?", leaves the host's premise beside it standing.
  const asksAboutIt=sentences(text).some(sentence=>question.test(sentence) && (sentence.trim().split(/\s+/).length<=2 ||
    /\b(?:that|this|it|these|those|true|right|correct|accurate|sure|really|confirm|check|recheck|verify|validate)\b/i.test(sentence)))
  return asksAboutIt || judged.test(text) || restated.test(text) || 
    // A label line, "Please check:", or a bare request with no object of its own, "Please verify.", points at the lines around it.
    // A full instruction of its own, "Compare the release with the catalog.", is skipped as before and leaves the rest standing.
    [...text.split('\n'),...sentences(text)].some(line=>/[:：]\s*$/.test(line) || (directiveLine.test(line) && line.trim().split(/\s+/).length<=3))
}
// An answer must stand on its own. Do not extract a sentence out of a larger message
// when deciding whether the host has taken responsibility for an open finding.
function hostStated(hostTexts:string[],answer=false):Set<string>{
  const out=new Set<string>()
  // Words inside quotation marks and quoted lines are someone else's, or a restatement. They are never the host's answer.
  for(const raw of hostTexts){
    const text=raw.trim().replace(/^thanks[.!]\s+/i,'')
    if(!text || withoutQuotes(text)!==text || /[<>*`_~\[\]“”"«»\u0336]|(?:^|\s)[‘’']/u.test(text) ||
        /[\r\n\u2028\u2029]/.test(text) || instructsOnly(text)) continue
    if(answer){
      // An explicit first-person verification can answer several complete statements together.
      const verified=/^i (?:checked|verified|confirmed)(?: (?:both|all))?(?: myself)?[.:]\s+/i.exec(text)
      const answers=verified?sentences(text.slice(verified[0].length)):[text.replace(affirm,'')]
      if(answers.length>1 && !answers.every(sentence=>claimFact(sentence))) continue
      for(const answer of answers) if(!question.test(answer) && !directiveLine.test(answer)) out.add(same(answer))
      continue
    }
    const line=text
    if(directiveLabel.test(line) || directiveLabel.test(line.replace(/^\s*(?:[-*•#>]+|\(?\d{1,3}[.):]?\)?|[a-z][.)])\s+/i,''))) continue
    for(const sentence of sentences(line)){
      if(directiveLabel.test(sentence) || question.test(sentence)) continue
      out.add(same(sentence.replace(affirm,'')))
    }
  }
  out.delete('')
  return out
}

const interrogative=/^(?:what|which|who|whom|whose|when|where|why|how|should|shall|can|could|would|will|is|are|was|were|do|does|did|has|have|had|may|might|must)\b/i
const nothingSaid=/^(?:no decision(?: yet)?|nothing(?: else)?(?: to add)?|none|n\/a|not applicable|no change|no further action)$/i
const unknownWord='(?:unverified|unconfirmed|untested|unchecked|unknown|unclear|unresolved|undecided|open|not (?:yet )?(?:verified|confirmed|tested|checked|known|decided|established))'
// One clause only. A second one, "…, but Nexus failed", is a statement of its own and is read as one.
const oneClause='(?:(?!\\b(?:but|and|yet|however|though|although|while|whereas)\\b)[^,;:—–])+'
const doubtWhole=[
  // An indirect question on its own: "Whether the pinned commit matches the tag". A comma or "or not" would let a statement ride along.
  /^whether\b(?!\s+or\s+not\b)(?:(?!\bor not\b)[^,;:])+$/i,
  new RegExp('^whether\\b.+\\b(?:is|are|remains?|stays?)\\s+(?:still\\s+)?'+unknownWord+'$','i'),
  new RegExp('^it\\s+(?:is|remains|stays)\\s+(?:still\\s+)?'+unknownWord+'\\s+(?:whether|if)\\b'+oneClause+'$','i'),
  new RegExp('^(?:nobody|no one|no source|no record|no held (?:source|record|evidence)|nothing held)\\s+(?:has\\s+|here\\s+)?(?:verified|confirmed|checked|confirms|verifies|establishes|shows|states|established)\\b'+oneClause+'$','i')]
const doubtList=new RegExp('^(.+?)\\s+(?:all\\s+|each\\s+|still\\s+)?(?:remain|remains|stay|stays|are|is)\\s+(?:all\\s+|still\\s+|currently\\s+)?'+unknownWord+'$','i')
const auxiliaryWord=/\b(?:is|are|was|were|has|have|had|does|did|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|doesn['’]t|didn['’]t|hasn['’]t|haven['’]t)\b/i
// A word that brings a reason or a description with it. What follows it states something, so the sentence is not only advice.
const idioms=/\bas (?:soon as|planned|needed|usual|well|is|before|scheduled|agreed|a precaution)\b/gi
const connector=/\b(?:because|since|given|due to|thanks to|owing to|although|though|whereas|while|which|who|whose|whereby|considering|seeing|now that|in light of|so that|as|therefore|thus|hence|meaning)\b|\bthat\s+\S+\s+\S+/i
const softLead=/^(?:(?:please|then|first|next|also|now|finally|instead|otherwise|meanwhile|so|and|but|for now|provisionally|tentatively|ok|okay)[,\s]+)+/i
const stanceLead=/^(?:i|we)\s+(?:would|['’]d|recommend|suggest|advise|propose|prefer|lean|favou?r)\b|^(?:you|we|they|the team|the host)\s+(?:should|could|ought to|might want to|may want to|need to|must)\b|^(?:my|our|the)\s+(?:recommendation|advice|suggestion|preference)\s+is\s+to\b|^(?:let['’]s|let us)\b|^(?:it is|it['’]s|it would be)\s+(?:best|better|safer|wiser|worth)\s+to\b|^(?:best|better|safer)\s+to\b/i
const conditionLead_=/^(?:if|unless|when|once|until|before|after|as soon as|in case|provided(?: that)?|assuming)\b/i
const imperatives=new Set(('proceed install upgrade wait hold keep move tell ask check verify confirm run take make use choose pick go start stop pause delay defer postpone '+
  'read compare try avoid skip consider decide pilot roll revert migrate deploy ship publish announce notify send share write add remove delete drop disable enable set '+
  'configure pin lock watch track measure collect gather look find investigate revisit recheck reassess validate inspect audit stay stick continue finish complete approve reject '+
  'accept decline adopt switch change replace leave let give get buy order book prepare create build fix restore save export import open close reply answer treat prioritize '+
  'limit reduce increase extend shorten split merge stage freeze cancel return follow apply assign invite put bring call contact escalate discuss agree do '+
  'pull push pay sell hire sign cut raise lower turn try plan schedule review test update back rollback notify book retry rerun repeat reopen recommend').split(' '))
const afterVerb=new Set(('the a an this that these those your our its it them each every all any both some one two three with for on in to up out off over at from by into until '+
  'before after once when if unless whether first again now only not back ahead away down through around more less and or then later soon here there what how nothing everything anything '+
  'today tomorrow tonight immediately twice carefully slowly gradually manually still also instead anyway afterwards meanwhile right straight early late next promptly quickly directly '+
  'separately together elsewhere forward further as').split(' '))
// Words that can be the verb of a statement: an ending in s or ed, a common irregular form, a helper word or a pronoun.
// A plural noun is caught too. That is the price of not guessing which one it is.
const irregular=new Set(('broke broken lost ran went gone fell came became made took taken gave given got saw seen knew known found left kept held hit cut put set shut let beat won cost hurt '+
  'read wrote written sent built felt led met paid sold told stood began begun grew grown drew threw flew hid froze frozen chose chosen spoke stole woke wore tore bit blew dug fed hung laid lit rode rose sang sank sat '+
  'shook shot slid spent spun split spread stuck struck swept swung taught thought understood bound brought bought caught dealt drank drove ate fought fled forgot heard meant lent burnt burst quit lay '+
  'learnt sought slept sped swore swam overcame withdrew did done had ran shrank stank crashed').split(' '))
const helper=/^(?:is|are|was|were|be|been|being|am|has|have|had|does|do|did|will|would|shall|should|can|could|may|might|must|cannot|not|no|never|it|they|he|she|we|you|i|this|that|these|those|who|which)$/i
const verbLike=(word:string)=>(word.length>3 && /(?:[^s]s|ed)$/i.test(word)) || irregular.has(word.toLowerCase()) || helper.test(word) || /n['’]t$/i.test(word)
// A few plain words that name a thing: "package integrity", "Orca compatibility before upgrading". Nothing in it could be a verb.
const plainThing=(text:string)=>{
  const words=text.match(/[A-Za-z][A-Za-z'’-]*|\d[\w.]*/g) ?? []
  return words.length>0 && words.length<=5 && !/[^\w\s'’.-]/.test(text) && words.every(word=>!verbLike(word))
}
// A statement riding inside advice: a name and then its verb, "Nexus supports", "Nexus failed", or a verb and then a name or a number.
const ridingVerb='(?:[a-z]{3,}(?:s|ed)|'+[...irregular].join('|')+')'
const riding=new RegExp('\\b(?:[A-Z][\\w.’\'-]*|v?\\d[\\w.]*)\\s+'+ridingVerb+'(?:\\s+(?:[A-Z]|v?\\d|the\\b|a\\b|an\\b|on\\b|in\\b|with\\b|for\\b|to\\b|no\\b|all\\b|every\\b|only\\b)|\\s*$)|\\b[a-z]{3,}\\s+'+ridingVerb+'\\s+(?:[A-Z]|v?\\d)')
function adviceLead(clause:string){
  const text=clause.trim().replace(softLead,'')
  // What follows "if" or "whether" is the thing to find out, not something stated.
  if(riding.test(text.replace(/^\S+\s*/,'').split(/\b(?:if|whether|unless|when|once|until|in case|provided|assuming)\b/i)[0])) return false
  if(stanceLead.test(text)) return true
  const words=text.match(/[A-Za-z][A-Za-z'’-]*|\d[\w.]*/g) ?? []
  let at=0
  if(/^(?:do|don['’]t|never|always)$/i.test(words[0] ?? '') && words.length>1){
    at=1
    if(/^not$/i.test(words[1])) at=2
  }
  const verb=(words[at] ?? '').toLowerCase(),next=words[at+1]
  if(!imperatives.has(verb)) return false
  return next===undefined || afterVerb.has(next.toLowerCase()) || /^[A-Z0-9]/.test(next) || plainThing(words.slice(at+1).join(' '))
}
// Could a word after the first be the verb of a statement? A heading or a label with a date has none. Words in a script
// this reading does not know are given the benefit of the doubt.
export const maySay=(text:string)=>(withoutLinks(text).match(/[\p{L}][\p{L}'’-]*/gu) ?? []).slice(1).some(word=>verbLike(word)) || /[^\p{Script=Latin}\P{L}]/u.test(text)
// The sentence with emphasis marks and a list mark removed, and nothing else: a label in front of it stays part of it.
const bare=(text:string)=>text.replace(/(\*\*|__|~~|`+)/g,'').replace(/^\s*(?:[-*•#>]+\s*|\d{1,2}[.)]\s+)+/,'').replace(/(^|[\s(])[*_](?=\S)/g,'$1').replace(/(?<=\S)[*_](?=[\s).,;:!?]|$)/g,'').replace(/\s+/g,' ').trim()
// Does this sentence state nothing? Closed shapes only. When in doubt it states something.
export function statesNothing(sentence:string){
  const text=bare(sentence).replace(/[.!\s]+$/,'')
  if(!text || nothingSaid.test(text)) return true
  if(/[?？]$/.test(text)) return interrogative.test(text.replace(softLead,'')) && !/[.!;:—–]/.test(text.slice(0,-1))
  if(/[?？]/.test(text)) return false
  if(connector.test(text.replace(idioms,' '))) return false
  if(doubtWhole.some(form=>form.test(text))) return true
  const listed=doubtList.exec(text)?.[1]
  if(listed!==undefined){
    const items=listed.split(/\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+/).filter(Boolean)
    const plainItem=(item:string)=>{
      const words=item.split(/\s+/)
      return words.length<=6 && !auxiliaryWord.test(item) && !/\b(?:not|no|never|cannot|can|will|would|should|may|might|must)\b/i.test(item) &&
        !words.slice(0,-1).some(word=>/^[a-z]{2,}(?:s|ed)$/.test(word))
    }
    if(items.length && items.every(plainItem)) return true
  }
  const segments=text.split(/\s*[;:—–]\s*|,\s*(?:(?:and|but|then|or)\s+)?|\s+(?:and then|and|but|then|or)\s+/i).map(part=>part.trim()).filter(Boolean)
  return segments.length>0 && segments.every((segment,i)=>{
    if(conditionLead_.test(segment.replace(softLead,''))) return true
    if(adviceLead(segment)) return !auxiliaryWord.test(segment)
    return i>0 && (/^[\p{L}\p{N}][\p{L}\p{N}.'’-]*$/u.test(segment) || plainThing(segment))
  })
}
// A line that is only an address or a mark carries no words to judge.
const lineLabel_=/^\s*(?:\[\[[\w-]+\]\]\s*)?(?:[-*•#>]+\s*)?(?:\**\d{1,2}[.)]\**\s*)?\**([A-Za-z][A-Za-z ]{2,28}?)\**\s*(?:[:–—](?!\/\/)|\s-(?=\s))\**\s*/
// Headings a reply is known to use. Any other label in front of a sentence, "False: …", "Rumour: …", is read as part of the sentence.
const knownLabel=/^(?:recommendations?|advice|decision|answer|summary|supporting evidence|evidence|reasons?|rationale|why|risks?|caveats?|unresolved(?: questions?| issues?| items?)?|open (?:questions?|issues?|items?)|unknowns?|disagreements?|questions?|to decide|next actions?|next steps?|actions?|plan|steps?|dissent|positions?|notes?|context|background|confidence|checked|not checked yet|what changed|options?|trade-?offs?|bottom line|verdict|status)$/i
const evidenceLabel=/\b(?:evidence|reasons?|rationale|basis|facts?|findings?|why|background|context|support\w*|sources?|checked|confirmed|verified|known)\b/i
type Allowed={sentences:Set<string>;facts:Fact[];versions:Set<string>;listed:Set<string>}
// Sentences of the decision text that would put an unconfirmed fact into the decision.
function added(decision:Decision,allowed:Allowed):GateFinding[]{
  const out:GateFinding[]=[]
  const push=(sentence:string,action=false)=>{
    if(!out.some(f=>f.claim===sentence)) out.push({state:'unsupported',kind:action?'action':'fact',by:decision.by || 'Atlas',claim:sentence,added:true})
  }
  let strict=false
  for(const raw of decision.text.split('\n')){
    const found=lineLabel_.exec(raw)
    const label=found && knownLabel.test(found[1].trim())?found:null
    // Under a heading that offers evidence or reasons, every sentence is a statement. Advice shapes are not read there.
    if(label) strict=evidenceLabel.test(label[1])
    const body=(label?raw.slice(label[0].length):raw).replace(/^\s*(?:\[\[[\w-]+\]\]\s*)+/,'')
    for(const sentence of sentences(body,true)){
      const text=sentence.replace(/\s+/g,' ').trim()
      // An address on its own line is a pointer to a source, not a statement.
      if(!text || !/[\p{L}\p{N}]/u.test(withoutLinks(text)) || sourcePointer(text)) continue
      if(operationClaim(text)){push(text,true);continue}
      const key=same(bare(text))
      if(allowed.sentences.has(key)) continue
      const parts=claimParts(bare(text))
      // Each assertion of the sentence is a confirmed fact, or the host's own sentence word for word.
      if(parts.length && parts.every(part=>(part.fact && allowed.facts.some(fact=>sameFact(part.fact!,fact))) || allowed.sentences.has(same(part.text)))) continue
      // It repeats a claim that is already listed as open. One row is enough.
      if(allowed.listed.has(key)) continue
      const unknownVersion=[...versions(withoutLinks(text))].some(v=>!allowed.versions.has(v))
      if(strict || unknownVersion || !statesNothing(text)) push(text)
    }
  }
  return out.slice(0,3)
}

// The latest answer that could be read as a decision for the reviewed question.
export function decisionMessage<T extends GateMessage>(review:GateReview|undefined,messages:T[]):T|undefined{
  if(!reviewApplies(review,messages)) return
  const from=anchor(review,messages)
  for(let i=messages.length-1;i>from;i--){
    const m=messages[i]
    if((m.by==='chair' || m.summary===true) && !m.error && !!m.text) return m
  }
}

// When the listed findings would clear, check the original transcript as
// well. Never trust a saved "reviewed" label or use the last host post as
// a cutoff for follow-ups. This also protects older saved, capped reviews.
function missingCoverage(findings:GateFinding[],messages:GateMessage[],from:number):GateFinding[]{
  const transcript=messages.map((m):Message=>{
    if(typeof m.text==='string' && (ids as readonly string[]).includes(m.by)) return m as Message
    return {by:m.by==='you'?'you':'chair',text:m.text??''}
  })
  const read=(messages:Message[],after:number)=>claimsAfter({messages,models:{},people:[]},after)
  // A premise stated by the host in the original question is already
  // known. Later host messages cannot cover intervening advisor statements.
  const host=messages.slice(0,from+1).map(hostSaid).lastIndexOf(true)
  const premises=hostStated([messages[host]?.text??''])
  const gaps=read(transcript,from).filter(c=>{
    const raw=messages[c.message].text
    if(c.kind!=='action' && raw===c.text && premises.has(same(raw))) return false
    // The same advisor sentence in the same complete reply adds nothing.
    // A changed qualifier or surrounding context requires another check.
    return !findings.some(f=>f.message!==undefined && f.claim===c.text && messages[f.message]?.text===raw)
  })
  // Score and deduplicate the original batch exactly as in the review.
  // The ranked selection can omit claims in the middle of a single post.
  const claims=read(transcript.slice(0,from+1),host)
  if(claims.length>claimLimit) for(const c of claims){
    if(!findings.some(f=>f.message===c.message && f.claim===c.text)) gaps.push(c)
  }
  return gaps.map(c=>({state:'unsupported',by:c.by,claim:c.text,message:c.message,kind:c.kind,unreviewed:true,unparsed:c.unparsed}))
}

// Open claims: every claim that is not confirmed. Confirmed means a typed record Nexus read itself states it. The one other
// way a claim closes is the host stating that same sentence in a message of their own after the review: the host may take a
// fact on their own word, and nobody else can. A reviewer's verdict, a second advisor, a note and the chair close nothing.
// A claimed operation stays open the same way. Without messages only the review states are read.
export function unresolved(review:GateReview|undefined,messages?:GateMessage[],_decision?:Decision):GateFinding[]{
  const findings=findingsOf(review)
  const stated=messages?hostStated(messages.slice(anchor(review,messages)+1).filter(hostSaid).map(m=>m.text ?? ''),true):new Set<string>()
  const weight:Record<string,number>={contradicted:4,unsupported:3,stale:2,reported:1}
  const open=findings.filter(f=>!confirmedFact(f) && !stated.has(same(plainClaim(f.claim ?? '').text)))
    .sort((a,b)=>Number(a.kind==='action')-Number(b.kind==='action') || (weight[b.state]??3)-(weight[a.state]??3))
  if(open.length || !messages || !reviewApplies(review,messages)) return open
  return missingCoverage(findings,messages,anchor(review,messages))
}

// The hold. With messages it covers the whole reviewed topic: the claims,
// the host's answers and the latest decision text. decision overrides the
// text to check, for a reply that is not stored yet.
export function evidenceHold(review:GateReview|undefined,messages?:GateMessage[],decision?:Decision):Hold|undefined{
  if(!review || !Array.isArray(review.findings)) return
  if(messages && !reviewApplies(review,messages)) return
  const latest=messages && !decision?decisionMessage(review,messages):undefined
  const text=decision ?? (latest?{text:latest.text!,by:latest.chairName || (latest.by==='chair'?'Atlas':'Summary')}:undefined)
  const open=unresolved(review,messages,text)
  if(text){
    const findings=findingsOf(review)
    const all=messages??[]
    // Only this topic speaks for this decision. What was said under an earlier question is not evidence here.
    const from=messages?anchor(review,messages):-1
    let start=0
    for(let i=Math.min(from,all.length-1);i>=0;i--) if(all[i].by==='you' && all[i].newTopic===true){start=i;break}
    const hosts=all.slice(start).filter(hostSaid).map(m=>m.text ?? '')
    const after=messages?messages.slice(from+1).filter(hostSaid).map(m=>m.text ?? ''):[]
    const allowed:Allowed={sentences:hostStated(hosts),facts:[],versions:new Set(),listed:new Set(open.map(f=>same(plainClaim(f.claim ?? '').text)))}
    // A version an open claim already carries adds no row of its own. That claim holds the decision.
    for(const f of open) for(const v of versions(f.claim ?? '')) allowed.versions.add(v)
    for(const host of hosts) for(const v of versions(host)) allowed.versions.add(v)
    // The host may state one of the template facts on their own word. The reply may then say that fact in any template wording.
    // The host gave no day, so a sentence that names one is still not covered.
    for(const sentence of allowed.sentences){
      const fact=claimFact(sentence)
      if(fact && !fact.dated) allowed.facts.push({kind:fact.kind,version:fact.version})
    }
    const answered=hostStated(after,true)
    for(const f of findings){
      const facts=factsOf(f)
      const key=same(plainClaim(f.claim ?? '').text)
      if(!facts.length && !answered.has(key)) continue
      allowed.sentences.add(key)
      for(const v of versions(f.claim ?? '')) allowed.versions.add(v)
      for(const fact of facts){
        allowed.facts.push(fact)
        allowed.sentences.add(same(factSentence(fact)))
        allowed.versions.add(fact.version)
      }
    }
    open.push(...added(text,allowed))
  }
  if(!open.length) return
  // A claim is something an advisor said in the discussion. A sentence the chair added in its reply holds the decision too,
  // and is named for what it is: it is not counted as a claim.
  const own=open.filter(f=>f.added),count=claimTotals(open).total
  const chair=own[0]?.by || 'Atlas'
  const claims=open.some(f=>f.unreviewed)?count+' advisor statement'+(count===1?' was':'s were')+' not reviewed.':
    count+' material claim'+(count===1?' is':'s are')+' missing a direct source.'
  return {open,total:claimTotals(review.findings).total+open.filter(f=>f.unreviewed).length,top:open[0],
    line:!own.length?claims:count?claims+' '+chair+'’s reply adds '+own.length+' statement'+(own.length===1?'':'s')+' without a direct source.':
      chair+'’s reply states '+own.length+' thing'+(own.length===1?'':'s')+' without a direct source.'}
}

// Keep stored state in step with the gate. The reply text is never changed.
// Its outcome is, and so is a hand-set Decision reached or Ready label.
export function applyGate(room:{review?:GateReview;messages:(GateMessage&{outcome?:string})[];state?:string}){
  if(!evidenceHold(room.review,room.messages)) return false
  let changed=false
  const decision=decisionMessage(room.review,room.messages)
  if(decision && (decision.outcome==='decided' || (decision.by==='chair' && decision.summary))){
    decision.outcome='research'
    if(decision.by==='chair') delete decision.summary
    changed=true
  }
  if(room.state==='decided' || room.state==='ready'){
    delete room.state
    changed=true
  }
  return changed
}

const short=(text:string,words:number)=>{
  // A link is attribution, not part of the statement. Drop it with the words that only introduce it.
  const parts=text.replace(/[,;]?\s*\(?(?:see|via|per|according to|source:?)\s+https?:\/\/\S+.*$/i,'.').replace(/https?:\/\/\S+/g,'')
    .replace(/\s+/g,' ').trim().split(' ')
  return parts.length>words?parts.slice(0,words).join(' ').replace(/[,;:.]+$/,'')+' …':parts.join(' ')
}
// One attributed line per open claim: state, who said it, what was said.
export const holdRow=(f:GateFinding,words=14)=>gateLabel(f.kind==='action'?'unsupported':f.state)+' · '+(f.by||'Advisor')+': '+short(plainClaim(f.claim ?? '').text,words)

// What the host can do next, taken from the highest-impact open claim.
export function holdStep(hold:Hold){
  const f=hold.top
  if(f.kind==='action') return 'Confirm yourself whether the claimed action happened, then reply.'
  return 'Check a primary source for the first open claim, or reply with what you know.'
}

// For Plan, exports and handoffs.
export function holdText(hold:Hold){
  return [hold.line+' The chair’s reply is advice. Sending stays on hold.',...hold.open.map(f=>'- '+holdRow(f,40))].join('\n')
}
