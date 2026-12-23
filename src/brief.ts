import { speaker, hostTurn, lastContent, lastHost, type AdvisorEvidence, type Message } from './protocol.ts'
import { topicMessages, type Room } from './meeting.ts'
import { briefLabel, meetingState, states } from './outcomes.ts'
import { evidenceHold, holdText } from './evidenceGate.ts'
import { releaseAnswer, rebuiltSections } from './releaseCheck.ts'
import { reconcile } from './positions.ts'
import { answerKey, withNames } from './peer.ts'

export function title(room: Room) {
  if(room.name) return room.name
  const first = topicMessages(room.messages)[0]?.text.replace(/\s+/g, ' ').trim()
  return !first ? 'New meeting' : first.length > 58 ? first.slice(0, 57) + '…' : first
}

export function recommendation(room: Room) {
  return topicMessages(room.messages).filter(m => !m.error &&
    (m.summary || m.phase==='synthesis' || (m.by==='chair' && m.outcome && m.outcome!=='open'))).at(-1)
}

export function decisionSections(text:string) {
  const sections:{label:string;text:string}[] = []
  for (const line of text.split('\n')) {
    const match = briefLabel(line)
    if (match) sections.push({label:match[1],text:match[2]??''})
    else if (!sections.length) sections.push({label:'',text:line})
    else sections[sections.length-1].text += '\n'+line
  }
  return sections.map(section=>({...section,text:section.text.trim()})).filter(section=>section.text)
}

export function planResult(room:Room) {
  const latest = lastContent(room.messages)
  // A legacy chair question can lack an outcome tag. Archiving the meeting
  // changes its status, but should not hide or reclassify that question.
  if(latest?.by==='chair' && !latest.error && meetingState({messages:room.messages})==='waiting') return latest
  return recommendation(room)
}

export function isCurrentBrief(room:Room,result:Message){
  return !result.earlierReview && lastContent(room.messages)===result
}

export function planSections(result:Message) {
  const sections=decisionSections(result.text)
  const outcome=meetingState({messages:[result]})
  const blocked=outcome==='waiting' || outcome==='research'
  const labels=['Recommendation','Supporting evidence','Disagreements','Unresolved questions','Next action']
  const fields=labels.map(()=>[] as string[])
  for(const part of sections){
    const key=part.label.toLowerCase()
    const index=key.includes('evidence')?1:key.startsWith('disagreement')?2:key.startsWith('next')?4:
      key==='recommendation'?0:(key || blocked)?3:0
    fields[index].push(part.text)
  }
  const missing=[blocked?'Pending input or research.':'No explicit recommendation recorded.',
    'No separate evidence supplied.','No separate objection recorded.','No open question recorded.',
    'No next action recorded.']
  return (blocked?[3,0,1,2,4]:[0,1,2,3,4]).map(i=>({label:labels[i],text:fields[i].join('\n')||missing[i],missing:!fields[i].length}))
}

// While a material claim is open, every view of the answer leads with the
// evidence status. The chair's sections follow unchanged and unendorsed.
export function evidenceSection(room:Room,result=planResult(room)){
  const hold=result ? evidenceHold(room.review,room.messages) : undefined
  return hold ? {label:'Evidence status',text:holdText(hold),missing:false} : undefined
}
export function roomSections(room:Room,result:Message,aligned=reconcile(room,result)){
  const rebuilt=releaseAnswer(room)
  if(rebuilt) return rebuiltSections(rebuilt)
  const held=evidenceSection(room,result)
  if(aligned){
    return [...held?[held]:[],{label:'Discussion review',text:'The chair reply conflicts with the final positions. The original chair reply is in the discussion.',missing:false},
      ...planSections({...result,text:aligned.text,outcome:'research'})]
  }
  // While held, the chair's sections are shown as what they are: unverified.
  return held ? [held,...planSections(result).map(section=>section.missing?section:{...section,label:'Original reply · '+section.label})] : planSections(result)
}

export function handoff(room:Room,project?:string,execution=false) {
  const result=planResult(room)
  const state=meetingState(room)
  const topic=topicMessages(room.messages)
  const outdated=result && !isCurrentBrief(room,result)
  const latest=topic.filter(hostTurn).at(-1)
  const parts=execution ? ['# '+(room.name || 'Current topic'),'## Goal',topic[0]?.text,
    latest && latest!==topic[0]?'## Latest host message\n'+latest.text:''] :
    ['# '+title(room)+' · Project handoff',project?'Project · '+project:'',
    'Status · '+states[state],outdated?'Earlier brief. Review newer messages before acting.':'',
    '## Goal',topic[0]?.text??'Define the goal.']
  if(result) for(const section of roomSections(room,result)) {
    if(execution && section.missing && !['Recommendation','Next action'].includes(section.label)) continue
    parts.push('## '+section.label,execution && section.missing?'':section.text)
  }
  else parts.push('## Decision pending','Record the recommendation, unresolved questions and next action before assigning work.')
  if(execution) return parts.join('\n')
  const pinned=topic.filter(m=>room.pins.includes(room.messages.indexOf(m)) && !m.error && m!==result)
  if(pinned.length) parts.push('## Pinned context',...pinned.map(m=>speaker(m)+' — '+m.text))
  parts.push('## Delivery checklist','- [ ] Confirm scope and resolve outstanding questions.\n- [ ] Owner — Unassigned\n- [ ] Due date — To agree\n- [ ] Acceptance criteria — Define the check for success.')
  return parts.filter(Boolean).join('\n\n')
}

export function matchingMessages(messages:Room['messages'], query:string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return messages.flatMap((message,index)=>
    speaker(message).toLowerCase().includes(needle) || message.text.toLowerCase().includes(needle) ? [index] : [])
}

export function perspectives(room: Room) {
  const speakers = new Set<string>()
  return topicMessages(room.messages).filter(m => {
    if (m.by === 'you' || m.by === 'chair' || m.summary || m.error || speakers.has(m.by)) return false
    speakers.add(m.by)
    return true
  })
}

export function brief(room: Room) {
  const result = planResult(room)
  const state = meetingState(room)
  const parts = ['# ' + title(room), states[state], topicMessages(room.messages)[0]?.text ?? '']
  if (result) {
    const outcome=meetingState({messages:[result]})
    const label=!isCurrentBrief(room,result) ? 'Earlier brief' :
      state==='waiting' || state==='research' ? states[state] :
      outcome==='waiting' || outcome==='research' ? 'Chair review' : 'Recommendation'
    parts.push('## '+label+' · ' + speaker(result),
      ...roomSections(room,result).map(section=>'### '+section.label+'\n\n'+section.text))
  }
  parts.push('## Perspectives', ...perspectives(room).map(m => '**' + speaker(m) + '** — ' + m.text))
  const challenges = topicMessages(room.messages).filter(m=>m.phase==='challenge' && !m.error)
  if (challenges.length) parts.push('## Challenges',...challenges.map(m=>'**'+speaker(m)+'** — '+(answerKey(m)?answerKey(m)+'. ':'')+withNames(m)))
  const first = room.messages.length - topicMessages(room.messages).length
  const pins = room.pins.filter(i => i >= first)
  if (pins.length) parts.push('## Pinned messages', ...pins.map(i => {
    const m = room.messages[i]
    return '**' + speaker(m) + '** — ' + m.text
  }))
  return parts.join('\n\n') + '\n'
}

// No HTML rendering. Only explicit user clicks on HTTPS links reach Orca.
export function splitLinks(text: string) {
  const pieces: { text: string; url?: string }[] = []
  const pattern = /\[([^\]\n]{1,180})\]\((https:\/\/[^\s()<>]+)\)|https:\/\/[^\s<>"'\[\]]+/gi
  let cursor = 0
  for (const match of text.matchAll(pattern)) {
    const link = match[2] ?? match[0].replace(/[.,;:!?)*]+$/, '')
    try {
      const url = new URL(link)
      if (url.protocol !== 'https:' || url.username || url.password || link.length > 2048) continue
      const start = match.index!
      if (start > cursor) pieces.push({ text: text.slice(cursor, start) })
      pieces.push({ text: match[1] ? match[1] + ' (' + url.hostname + ')' : link, url: url.href })
      cursor = start + (match[2] ? match[0].length : link.length)
    } catch { /* Malformed URLs stay ordinary text. */ }
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor) })
  return pieces
}

// Provider search reports and citations are independent signals. Count
// each advisor and link once for this submission, even in a long debate.
export function advisorReports(messages:Message[]):AdvisorEvidence|undefined{
  const host=lastHost(messages)
  if(host<0) return
  const reporters=new Set<string>(), urls=new Set<string>()
  for(const m of messages.slice(host+1)){
    if(m.by==='chair' || m.by==='you' || m.error || m.summary || (m.replyTo!==undefined && m.replyTo<host)) continue
    if(m.searched===true) reporters.add(m.by)
    for(const part of splitLinks(m.text)) if(part.url) urls.add(part.url)
  }
  if(reporters.size || urls.size) return {searches:reporters.size,links:urls.size}
}

export function advisorLine(report?:AdvisorEvidence){
  if(!report) return ''
  const {searches,links}=report
  if(!Number.isSafeInteger(searches) || !Number.isSafeInteger(links) || searches<0 || links<0 || !(searches || links)) return ''
  // Counted from web tool events, never from an advisor saying it searched. It says nothing about what the links hold.
  const activity=searches===0?'No advisor web search ran':searches===1?'1 advisor ran a web search':searches+' advisors ran web searches'
  const citations=links===0?'No advisor links':links===1?'1 advisor link':links+' advisor links'
  return activity+' · '+citations
}
