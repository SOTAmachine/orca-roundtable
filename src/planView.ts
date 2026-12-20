import { chatIdentity, speaker, type Message } from './protocol.ts'
import { topicMessages, type Room } from './meeting.ts'
import { isCurrentBrief, planSections, perspectives, planResult, splitLinks } from './brief.ts'
import { meetingState, pendingQuestion, states } from './outcomes.ts'

function node<K extends keyof HTMLElementTagNameMap>(tag:K, style:string, text='') {
  const element = document.createElement(tag)
  element.className = style
  element.textContent = text
  return element
}

export function renderPlan(room:Room, jump:(index:number)=>void, icon:(id:string)=>SVGSVGElement,
  paragraph:(text:string,links?:boolean)=>HTMLParagraphElement) {
  const lead = document.getElementById('planLead')!
  const plan = document.getElementById('plan')!
  const topic = topicMessages(room.messages)
  const outcome = meetingState(room)
  const result = planResult(room)
  const current = result && isCurrentBrief(room,result)
  const blocked = !!pendingQuestion(room) || outcome==='research'
  const expanded = new Map(Array.from(plan.querySelectorAll('details'),d=>[d.id,d.open]))
  plan.replaceChildren()
  lead.replaceChildren()
  function link(message:Message, label:string) {
    const button = node('button','planLink',label)
    button.title = 'View in chat'
    button.append(icon('reply'))
    button.onclick = ()=>jump(room.messages.indexOf(message))
    return button
  }
  if (topic.length) {
    const question = link(topic[0],topic[0].text)
    question.classList.add('questionTitle')
    lead.append(question)
  }
  const card = node('div','decision')
  card.dataset.state = outcome
  const by = node('div','decisionBy')
  if (result) {
    const review=meetingState({messages:[result]})
    const kind = !current ? 'Earlier brief' : blocked ? (outcome==='waiting'?'Your input needed':'To verify') :
      review==='waiting' || review==='research' ? 'Chair review' :
      result.summary || result.outcome==='decided' ? 'Recommendation' : 'Chair review'
    by.append(icon(result.by==='chair'?'logo':'sparkIcon'),speaker(result),node('span','',kind))
    card.append(by)
    for (const section of planSections(result)) {
      const part = node('section',section.missing?'finding fine missing':'finding')
      if (section.label && !(kind==='Recommendation' && section.label.toLowerCase()==='recommendation')) {
        const next = section.label==='Next action'
        const label = node('h4','',section.label)
        label.prepend(icon(next?'planIcon':section.label==='Supporting evidence'?'searchIcon':'chatIcon'))
        part.append(label)
        if (next) part.classList.add('nextStep')
      }
      part.append(paragraph(section.text,true))
      card.append(part)
    }
    const source = link(result,blocked && current ? 'Reply in chat' : 'View in chat')
    if (blocked && current) source.onclick = ()=>{
      jump(room.messages.indexOf(result))
      document.getElementById('topic')?.focus()
    }
    card.append(source)
    if (!current) card.append(node('p','fine','New messages have arrived since this brief.'))
  } else {
    by.append(icon('sparkIcon'),blocked ? states[outcome] : 'Decision brief')
    card.append(by,paragraph(!topic.length ? 'Start a meeting to collect the board’s recommendations.' :
      blocked ? 'Review the latest messages to see what’s missing.' : 'Bring the board’s evidence, strongest objection and next step together here.'))
    if (blocked && topic.length) card.append(link(topic[topic.length-1],'View latest message'))
  }
  lead.append(card)
  function group(id:string,label:string,messages:Message[],open=false) {
    if (!messages.length) return
    const section = node('details','planGroup')
    section.id = id
    section.open = expanded.get(id) ?? open
    const title = node('summary','',label)
    title.append(node('span','total',String(messages.length)))
    section.append(title)
    for (const message of messages) {
      const identity = chatIdentity(message.by,message.model)
      const button = link(message,speaker(message))
      button.classList.add('position',identity)
      button.prepend(icon(identity==='chair'?'logo':identity==='you'?'chatIcon':identity))
      const text = node('span','preview')
      text.textContent = message.text.replace(/\*\*/g,'')
      button.append(text)
      section.append(button)
    }
    plan.append(section)
  }
  const openings = topic.filter(m=>m.phase==='opening' && !m.error)
  const prior = topic.filter(m=>m.summary && m!==result && !m.error).slice(-1)
  if (blocked) group('earlierDecision','Earlier recommendation',prior,true)
  group('boardViews',openings.length?'Independent views':'Advisor perspectives',openings.length?openings:perspectives(room),true)
  group('boardChallenges','Challenges',topic.filter(m=>m.phase==='challenge' && !m.error))
  group('savedPoints','Pinned messages',topic.filter(m=>room.pins.includes(room.messages.indexOf(m))))
  const sources = new Set(topic.filter(m=>!m.error).flatMap(m=>splitLinks(m.text).flatMap(p=>p.url?[p.url]:[])))
  if (sources.size) {
    const links = node('details','planGroup sources')
    links.id='boardLinks'
    links.open=expanded.get(links.id) ?? false
    const title = node('summary','','Shared links')
    title.append(node('span','total',String(sources.size)))
    links.append(title)
    for (const url of sources) links.append(paragraph(url,true))
    plan.append(links)
  }
  const brief = document.getElementById('brief') as HTMLButtonElement
  brief.disabled = !orca.files || !room.messages.length
}
