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

// Older chairs sometimes mixed a recommendation and a blocking question.
function asksHost(text:string) {
  return /[?？]["'”’)*\s]*$/u.test(text) ||
    /\b(?:can you|could you|would you|do you|what (?:is|are) (?:your|the available))\b[^?\n]{0,240}\?/i.test(text)
}

export function chairResult(raw:string) {
  const tag = /^\s*\[\[(redirect|ask-host|research|settled|pass)\]\]\s*/i.exec(raw)
  const text = raw.slice(tag?.[0].length ?? 0).trim()
  let action = tag?.[1].toLowerCase()
  if (!text || action==='pass') return {action:'pass',text:'',outcome:'open' as const}
  if ((!action || action==='settled') && asksHost(text)) action='ask-host'
  const outcome = action==='ask-host' ? 'waiting' : action==='research' ? 'research'
    : action==='settled' ? 'decided' : 'open'
  return {action,text,outcome} as const
}

export function meetingState(room:{messages:Message[]; state?:MeetingState}):MeetingState {
  if (validState(room.state)) return room.state
  const last = room.messages.at(-1)
  if (!last || last.error || last.by!=='chair') return 'open'
  if (last.outcome==='waiting' || last.outcome==='research' || last.outcome==='decided' || last.outcome==='open') return last.outcome
  return asksHost(last.text) ? 'waiting' : 'open'
}
