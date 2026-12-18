import { speaker } from './protocol.ts'
import { topicMessages, type Room } from './meeting.ts'
import { meetingState, states } from './outcomes.ts'

export function title(room: Room) {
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
    const match = /^\s*(?:[-*#]+\s*)?(recommendation|evidence|disagreement|next step|uncertainty|research required|open question)\**\s*[:–—]\**\s*(.*)$/i.exec(line)
    if (match) sections.push({label:match[1],text:match[2]})
    else if (!sections.length) sections.push({label:'',text:line})
    else sections[sections.length-1].text += '\n'+line
  }
  return sections.map(section=>({...section,text:section.text.trim()})).filter(section=>section.text)
}

export function planResult(room:Room) {
  const latest = room.messages.at(-1)
  return latest?.by==='chair' && meetingState(room)==='waiting' && !latest.error ? latest : recommendation(room)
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
  if (result) parts.push('## '+(room.messages.at(-1)!==result ? 'Earlier brief' :
    state==='waiting' || state==='research' ? states[state] : 'Recommendation')+' · ' + speaker(result), result.text)
  parts.push('## Perspectives', ...perspectives(room).map(m => '**' + speaker(m) + '** — ' + m.text))
  const challenges = topicMessages(room.messages).filter(m=>m.phase==='challenge' && !m.error)
  if (challenges.length) parts.push('## Challenges',...challenges.map(m=>'**'+speaker(m)+'** — '+m.text))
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
