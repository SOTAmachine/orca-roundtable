import type { Message } from './protocol.ts'

export const briefFormat='For a decision brief use five short labeled lines in order, each label followed by a dash. Recommendation names the choice. Supporting evidence separates observed facts from assumptions and keeps supporting URLs. Disagreements gives the strongest objection and who raised it. Unresolved questions identifies what could change the decision. Next action gives one concrete step. State when evidence or dissent was not supplied. Never invent agreement. If blocked, lead with the question or research need and mark any recommendation provisional.'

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

export function meetingState(room:{messages:Message[]; state?:MeetingState}):MeetingState {
  if (validState(room.state)) return room.state
  const last = room.messages.at(-1)
  if (!last || last.error || last.earlierReview || last.by!=='chair') return 'open'
  if (last.outcome==='waiting' || last.outcome==='research' || last.outcome==='decided' || last.outcome==='open') return last.outcome
  return asksHost(last.text) ? 'waiting' : 'open'
}
