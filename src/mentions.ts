import { chatIdentity, chatName, ids, names, providerNames, type Agent, type Models } from './protocol.ts'

const advisorToken = /^(?:deepseek\s*\(opencode(?: go)?\)|(?:opencode[ -]?go|github copilot)\b|\w+)/i

function advisorId(token:string) {
  const key = token.toLowerCase().replace(/^deepseek\s*\((.+)\)$/,'$1').replace('github ','').replace(/[ -]/g,'')
  return ids.find(agent=>agent===key)
}

// A chair with a provider's name must not hijack that provider's handle.
function chairHandle(name:string) {
  return advisorId(advisorToken.exec(name)?.[0] ?? '') ? 'Chair' : name
}

function matchesChair(tail:string, handle:string) {
  return tail.slice(0,handle.length).toLowerCase() === handle.toLowerCase() &&
    !/^[\p{L}\p{M}\p{N}_-]/u.test(tail.slice(handle.length))
}

export function mentions(text:string, chairName?:string) {
  const handle = chairName && chairHandle(chairName)
  const result:{id:Agent|'chair', start:number, end:number}[] = []
  for (const match of text.matchAll(/(?:^|[\s,])@/g)) {
    const start = match.index! + match[0].length - 1
    const tail = text.slice(start+1)
    if (handle && matchesChair(tail,handle)) {
      result.push({id:'chair',start,end:start+1+handle.length})
      continue
    }
    const token = advisorToken.exec(tail)?.[0]
    if (!token) continue
    const id = advisorId(token)
    if (id) result.push({id,start,end:start+1+token.length})
  }
  return result
}

export function mentionsChair(text:string, name?:string) {
  return !!name && mentions(text,name).some(m=>m.id==='chair')
}

// Match the same boundaries as addressed(), including adjacent @A,@B.
export function mentionOptions(text:string, start:number, end:number, people:Agent[], models:Partial<Models>, limit:number, chairName?:string) {
  if (start !== end) return []
  const match = /(?:^|[\s,])@([\p{L}\p{M}\p{N}_-]*)$/u.exec(text.slice(0,start))
  if (!match) return []
  const query = match[1].toLowerCase()
  const from = start - match[1].length - 1
  // When editing an existing handle, replace the entire name, including its qualifier.
  const tail = text.slice(from+1)
  const handle = chairName && chairHandle(chairName)
  const token = handle && matchesChair(tail,handle) ? handle : advisorToken.exec(tail)?.[0] ?? ''
  const to = Math.max(start,from + 1 + token.length)
  const space = to === text.length ? ' ' : ''
  const choices:(Agent|'chair')[] = chairName ? ['chair',...people] : people
  return choices.flatMap(id=>{
    const name = id==='chair' ? chairName! : chatName(id,models,people)
    const label = id==='chair' ? handle! : name
    const aliases = id==='chair' ? [label] : [name,names[id],providerNames[id]]
    if (!aliases.some(value=>value.toLowerCase().startsWith(query))) return []
    const insert = '@' + label + space
    if (limit >= 0 && text.length - (to-from) + insert.length > limit) return []
    const caret = from + insert.length + (text[to] === ' ' ? 1 : 0)
    return [{id, name, identity:id==='chair' ? 'chair' : chatIdentity(id,models[id]), from, to, insert, caret}]
  })
}

export function mentionKey(key:string, index:number, count:number) {
  if (!count) return
  if (key === 'ArrowDown') return (index + 1) % count
  if (key === 'ArrowUp') return (index + count - 1) % count
  if (key === 'Enter') return 'choose'
  if (key === 'Escape') return 'close'
}
