import { lastContent, type Message } from './protocol.ts'
import { evidenceHold, type GateReview } from './evidenceGate.ts'

export const briefFormat='For a decision brief use five labeled parts in order, each label at the start of a line and followed by a dash. Recommendation names the choice. Supporting evidence separates observed facts from assumptions and keeps supporting URLs. Disagreements gives the strongest objection and who raised it. Unresolved questions identifies what could change the decision. Next action gives one concrete step. State when evidence or dissent was not supplied. Never invent agreement. If blocked, lead with the question or research need and mark any recommendation provisional.'

export const states = {
  open:'Open discussion',
  waiting:'Awaiting your input',
  research:'Research required',
  decided:'Decision reached',
  ready:'Ready for execution',
  archived:'Archived'
}
export type MeetingState = keyof typeof states
export function validState(value:unknown):value is MeetingState {
  return typeof value==='string' && Object.hasOwn(states,value)
}

// Keep status detection and all five-section views on the same grammar.
export function briefLabel(line:string){
  return /^\s*(?:[-*•#]+\s*)?(?:\**\d{1,2}[.)]\**\s*)?\**(recommendation|(?:supporting )?evidence|disagreements?|next (?:step|action)s?|uncertainty|research required|(?:open|unresolved) questions?)\**\s*(?:(?:[:–—]|\s-|-(?=\s|\*|$))\**\s*(.*))?$/i.exec(line)
}

function blockingQuestion(line:string){
  if(/\b(?:non[- ]?blocking|optional|does not block)\b/i.test(line)) return false
  const required=/\b(?:before (?:we|I|deciding)|cannot proceed|blocked|need (?:you|your))\b/i
  const direct=/\b(?:can|could|would|will|do) you (?:confirm|provide|choose|share|approve|decide|prefer|want|have)\b(?! (?:any )?(?:other )?(?:questions|feedback|more details)\b)/i
  const choice=/\b(?:which|what|where|when|how|who)\b.{0,80}\byou(?:r)?\b/i
  return line.split(/[?？]/).slice(0,-1).some(q=>required.test(q) || direct.test(q) || choice.test(q))
}

// Older chairs sometimes mixed a recommendation and a blocking question.
function asksHost(text:string,settled=false) {
  // An open risk in a brief is not itself a request for host input.
  if(settled){
    let uncertainty=false
    const lines=[]
    for(const line of text.split('\n')){
      const label=briefLabel(line)
      if(label) uncertainty=/questions?$|^uncertainty$/i.test(label[1])
      if(!uncertainty) lines.push(line)
      else if(blockingQuestion(line)) return true
    }
    text=lines.join('\n').trim()
  }
  return /[?？]["'”’)*\s]*$/u.test(text) ||
    /\b(?:can you|could you|would you|do you|what (?:is|are) (?:your|the available))\b[^?\n]{0,240}\?/i.test(text)
}

export function chairResult(raw:string) {
  const tag = /^\s*\[\[(redirect|ask-host|research|settled|pass)\]\]\s*/i.exec(raw)
  const text = raw.slice(tag?.[0].length ?? 0).trim()
  let action = tag?.[1].toLowerCase()
  if (!text || action==='pass') return {action:'pass',text:'',outcome:'open' as const}
  if ((!action || action==='settled') && asksHost(text,action==='settled')) action='ask-host'
  const outcome = action==='ask-host' ? 'waiting' : action==='research' ? 'research'
    : action==='settled' ? 'decided' : 'open'
  return {action,text,outcome} as const
}

export function meetingState(room:{messages:Message[]; state?:MeetingState; review?:GateReview}):MeetingState {
  // Neither a saved label nor a chair's settled tag outranks open evidence in the
  // reviewed topic. The other labels older versions let the host set are kept in the
  // saved meeting and change nothing, so they can never clear or create a hold.
  const held=()=>!!room.review && !!evidenceHold(room.review,room.messages)
  if (room.state==='archived') return room.state
  if (room.state==='decided' || room.state==='ready') return held() ? 'research' : room.state
  const last = lastContent(room.messages)
  // An advisor's summary is never a decision. One that states an unsupported fact still needs research.
  if (last && !last.error && !last.earlierReview && last.by!=='chair' && last.by!=='you' && last.summary && held()) return 'research'
  if (!last || last.error || last.earlierReview || last.by!=='chair') return 'open'
  if (last.outcome==='decided' && held()) return 'research'
  if (last.outcome==='waiting' || last.outcome==='research' || last.outcome==='decided' || last.outcome==='open') return last.outcome
  return asksHost(last.text) ? 'waiting' : 'open'
}

// A saved label alone must never turn a recommendation, an old turn or
// an optional risk into a request for the host, or hide a real one.
export function pendingQuestion(room:{messages:Message[];state?:MeetingState}) {
  const last=lastContent(room.messages)
  if(!last || room.state==='archived' || meetingState({messages:[last]})!=='waiting') return ''
  let risk=false
  const lines:string[]=[]
  for(const line of last.text.split('\n')){
    const label=briefLabel(line)
    if(label) risk=/questions?$|^uncertainty$/i.test(label[1])
    const text=(label?label[2]:line)?.trim()
    if(!text || /\b(?:optional|non[- ]?blocking|does not block|if you like|(?:any )?(?:other )?questions or feedback|do you (?:have (?:any )?(?:other )?questions|want more details))\b/i.test(text)) continue
    if(risk && !blockingQuestion(text)) continue
    if(/[?？]/.test(text) || (!label && last.outcome==='waiting' && /^(?:please |I need you to |we need you to )?(?:confirm|choose|provide|decide|approve|clarify)\b/i.test(text))) lines.push(text)
  }
  return lines.join('\n')
}
