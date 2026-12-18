import { ids, names, chatIdentity, chatName, providerNames, providerOrder, freeDeepSeek, needsFull as cliNeedsFull, apiIds, apiAgent, type ApiAgent, speaker as byline, type Models, type Preferences, selectable, textAdvisor, type Roster, type ChairSetup, type Bot, type Agent, type Message } from './protocol.ts'
import { addressed, capacity, chairDiscussion, discuss, restore, retryTargets, startsAudit, transcript, topicMessages, website, type Job, type Room } from './meeting.ts'
import { modelMenu } from './modelMenu.ts'
import { mentionKey, mentionOptions, mentions, mentionsChair } from './mentions.ts'
import { chairPanel } from './chairPanel.ts'
import { brief, matchingMessages, planResult, splitLinks, title } from './brief.ts'
import { chairResult, meetingState, states, validState } from './outcomes.ts'
import { renderPlan } from './planView.ts'
import { archive, listArchives } from './archives.ts'

const el = (id: string) => document.getElementById(id)!
const btn = (id: string) => el(id) as HTMLButtonElement
const select = (id: string) => el(id) as HTMLSelectElement
const area = (id: string) => el(id) as HTMLTextAreaElement
const picker = modelMenu(icon)
const dialog = el('setup') as HTMLDialogElement
const accountHelp = el('accountHelp') as HTMLDialogElement
const connect = el('connect') as HTMLDialogElement
const apiKey = el('apiKey') as HTMLInputElement
const topic = area('topic')
const feed = el('scroll')
const findText = el('findText') as HTMLInputElement
const narrow = matchMedia('(max-width:737px)')
const log = el('messages')
const status = el('status')
const access = select('access')
const target = select('to')
const key = 'meeting-v1'
let room: Room
let available: Agent[]
let roster: Roster
let syncing = false
let archiving = false
let chairman:ChairSetup = {step:'welcome'}
const selectedChair = () => chairman.step === 'linked' && chairman.enabled && chairman.available ? chairman.bot : undefined
const chairName = () => chairman.step === 'linked' ? chairman.bot.name : undefined
const asksChair = (text:string) => mentionsChair(text,selectedChair()?.name)
let active: AbortController | undefined
let writing = Promise.resolve()
let replyTo: number | undefined
let freshTopic = false
let draft: Agent[] = []
let draftModels:Models
let draftPreferences:Preferences
let focused: Agent = 'codex'
type Pane = 'notes' | 'plan' | 'people' | 'thread'
let pane: Pane | undefined

function notice(text = '') {
  el('notice').textContent = text
  el('notice').hidden = !text
}

function save() {
  const snapshot = structuredClone(room)
  writing = writing.then(() => orca.storage.set(key, snapshot))
    .catch(() => notice('Could not save locally. Export before closing.'))
}

function icon(id: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#' + id)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}

function action(label: string, handler: () => void, symbol?: string) {
  const b = document.createElement('button')
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  b.append(symbol ? icon(symbol) : label)
  b.onclick = handler
  return b
}

function appendMentions(container:HTMLElement, text:string) {
  let cursor = 0
  for (const {id,start,end} of mentions(text,chairName())) {
    const mark = document.createElement('mark')
    mark.className = id === 'chair' ? 'chair' : chatIdentity(id,room.models[id])
    mark.textContent = text.slice(start,end)
    container.append(text.slice(cursor,start),mark)
    cursor = end
  }
  container.append(text.slice(cursor))
}

// Preserve plain text, links and mention boundaries without rendering model-supplied HTML.
function appendRichText(p:HTMLElement, text:string) {
  let cursor = 0
  for (const match of text.matchAll(/\*\*([^*\n]+)\*\*|\x60([^\x60\n]+)\x60|^#{1,4} ([^\n]+)$/gm)) {
    appendMentions(p,text.slice(cursor,match.index))
    const span = document.createElement(match[2] ? 'code' : 'strong')
    if (match[2]) span.textContent = match[2]
    else appendMentions(span,match[1] || match[3])
    p.append(span)
    cursor = match.index! + match[0].length
  }
  appendMentions(p,text.slice(cursor))
}

function paragraph(text: string, links = false) {
  const p = document.createElement('p')
  if (!links) { appendMentions(p,text); return p }
  if (!orca.shell) { appendRichText(p,text); return p }
  for (const part of splitLinks(text)) {
    const url = part.url
    if (!url) { appendRichText(p,part.text); continue }
    const source = action(part.text, async () => {
      try { await orca.shell?.openExternal(url) }
      catch { notice('Could not open the source. You can copy the URL from the transcript.') }
    })
    source.title = url
    source.className = 'source'
    p.append(source)
  }
  return p
}

function jump(i: number) {
  show()
  const item = log.children[i]
  item?.scrollIntoView({ block: 'center' })
  item?.classList.add('flash')
  setTimeout(() => item?.classList.remove('flash'), 1300)
}

function seatName(id:Agent) { return chatName(id,room.models,room.people) }

function respond(id: Agent, i?: number) {
  if (!room.people.includes(id)) { notice('Invite ' + names[id] + ' in People to address them.'); return }
  show()
  setFreshTopic(false)
  target.value = id
  replyTo = i
  el('replyBar').hidden = i === undefined
  if (i !== undefined) el('replyLabel').textContent = '↩ ' + byline(room.messages[i]) + ' · ' + room.messages[i].text
  topic.focus()
}

function clearReply() {
  replyTo = undefined
  el('replyBar').hidden = true
  target.value = ''
}

function setFreshTopic(enabled: boolean) {
  freshTopic = enabled
  if (enabled) {
    clearReply()
    select('topicFormat').value = room.format ?? 'debate'
  }
  el('topicBar').hidden = !enabled
  btn('newTopic').setAttribute('aria-pressed', String(enabled))
  btn('again').disabled = enabled || room.people.length < 2
}

function bubble(m: Message, i: number) {
  const article = document.createElement('article')
  const id = m.by
  const identity = chatIdentity(id,m.model)
  article.className = identity + (m.summary ? ' summary' : '') + (m.error ? ' error' : '')
  if (m.newTopic) {
    article.classList.add('boundary')
    article.title = 'New topic'
  }
  const head = document.createElement('div')
  head.className = 'author'
  if (m.phase && room.messages[i-1]?.phase!==m.phase) {
    article.dataset.phase = {opening:'Independent views',challenge:'Challenges',synthesis:'Chair review'}[m.phase]
  }
  if (id === 'chair') {
    const label = document.createElement('strong')
    label.className = 'speaker'
    label.append(icon('logo'), byline(m))
    const badge = document.createElement('span')
    badge.className = 'chairBadge'
    badge.textContent = 'Chair'
    head.append(label, badge)
  } else if (id !== 'you') {
    const speaker = action(byline(m), () => { focused = id; show('thread') }, identity)
    speaker.append(byline(m))
    if (identity!==id) speaker.title = byline(m)+' via '+names[id]+' · '+m.model
    speaker.className = 'speaker'
    head.append(speaker)
  }
  const parent = m.replyTo
  if (parent !== undefined && room.messages[parent] && parent < i) {
    const quote = action('↩ ' + byline(room.messages[parent]), () => jump(parent))
    quote.className = 'quote'
    quote.title = room.messages[parent].text.slice(0, 180)
    head.append(quote)
  }
  if (m.searched || m.summary || m.visual) {
    const badge = document.createElement('span')
    badge.className = 'searched'
    const label = document.createElement('span')
    label.textContent = m.summary ? 'Recommendation' : m.visual ? 'Desktop + mobile' : 'Searched web'
    badge.title = label.textContent
    badge.append(icon(m.summary ? 'sparkIcon' : 'globe'),label)
    if (m.visual) badge.title = 'Two website images attached' + (m.searched ? ' · Searched web' : '')
    head.append(badge)
  }
  const stamp = document.createElement('small')
  stamp.textContent = m.error ? 'Request failed' : m.at
    ? new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}) : ''
  const actions = document.createElement('div')
  actions.className = 'messageActions'
  actions.append(stamp)
  head.append(actions)
  if (id !== 'you' && !m.error) {
    const pin = action('Pin message', () => {
      room.pins = room.pins.includes(i) ? room.pins.filter(n => n !== i) : [...room.pins, i]
      pin.setAttribute('aria-pressed', String(room.pins.includes(i)))
      pinCount()
      save()
      details()
    }, 'pin')
    pin.setAttribute('aria-pressed', String(room.pins.includes(i)))
    if (id !== 'chair') actions.append(action('Reply to ' + byline(m), () => respond(id, i), 'reply'))
    actions.append(pin)
  }
  const body = paragraph(m.error && m.text.startsWith('The worker did not answer.') ?
    'Orca did not return a reply for this request.' : m.text, id !== 'you' && !m.error)
  article.append(head, body)
  return article
}

function show(next?: Pane) {
  const follow = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 80
  pane = next
  el('room').inert = !!pane && narrow.matches
  btn('chatTab').setAttribute('aria-pressed',String(!pane))
  el('side').hidden = !pane
  for (const id of ['notes','plan','people','thread'] as const) {
    el(id + 'Pane').hidden = id !== pane
    if (id !== 'thread') btn(id + 'Tab').setAttribute('aria-pressed', String(id === pane))
  }
  el('sideTitle').textContent = pane ? ({notes:'Notes',plan:'Decision plan',people:'People',thread:seatName(focused)})[pane] : ''
  details()
  el('side').scrollTop = 0
  if (follow) feed.scrollTop = feed.scrollHeight
  checkScroll()
}

function pinCount() {
  el('pinCount').hidden = !room.pins.length
  el('pinCount').textContent = String(room.pins.length)
}

function excerpt(i: number) {
  const m = room.messages[i]
  const b = action(m.text, () => jump(i))
  b.className = chatIdentity(m.by,m.model)
  const by = document.createElement('strong')
  if (m.by!=='you') by.append(icon(m.by==='chair'?'logo':b.className))
  by.append(byline(m))
  b.prepend(by)
  return b
}

function details() {
  if (pane === 'notes') {
    el('pins').replaceChildren(...room.pins.map(excerpt))
    if (!room.pins.length) el('pins').append(paragraph('Use the pin on a reply to save it here.'))
  } else if (pane === 'thread') {
    const thread = el('thread')
    thread.replaceChildren()
    room.messages.forEach((m, i) => {
      if (m.by === focused || (m.replyTo !== undefined && room.messages[m.replyTo]?.by === focused)) thread.append(excerpt(i))
    })
    if (!thread.childElementCount) thread.append(paragraph('No messages yet.'))
    btn('address').textContent = 'Reply to ' + seatName(focused) + ' in the room'
  } else if (pane === 'plan') {
    renderPlan(room,jump,icon,paragraph)
    planAction()
  }
}

function updatePeople(next: Agent[], newMeeting: boolean) {
  if (newMeeting) {
    draft = next
    drawPicker(true)
    setupState()
  } else {
    room.people = next
    save()
    recipients()
    controls()
  }
}

let connecting:ApiAgent = 'deepseek'
function connectProvider(id:ApiAgent) {
  connecting = id
  apiKey.value = ''
  el('connectTitle').textContent = 'Connect '+providerNames[id]
  el('keyLabel').textContent = names[id]+' API key'
  const host = {deepseek:'api.deepseek.com',minimax:'api.minimax.io',opencodego:'opencode.ai'}[id]
  el('keyInfo').textContent = (id==='deepseek' ? 'Saving checks the model list.' : 'Your key is verified on the first reply.')+
    ' Once invited, this advisor receives shared chat text at '+host+'. API charges may apply.'
  el('keyError').textContent = ''
  connect.showModal()
  apiKey.focus()
}

const unavailable = {signin:'Sign in via Orca',missing:'CLI not installed',profile:'Check account'}
const linked = (id:Agent)=>apiAgent(id) && !!roster.viaOpenCode?.includes(id)
const requiresFull = (id:Agent,models:Models)=>cliNeedsFull(id,models[id]) || linked(id)
const needsFull = (id:Agent)=>requiresFull(id,room.models)

let accountGeneration = 0
function accountSetup(id:Agent, newMeeting:boolean) {
  if (syncing || active) return
  const generation = ++accountGeneration
  const current = ()=>accountHelp.open && generation===accountGeneration
  const heading = el('accountHeading')
  heading.className = id
  heading.replaceChildren(icon(id),providerNames[id])
  const open = btn('openAccounts')
  const check = btn('checkAccount')
  const key = btn('useKey')
  const status = el('accountStatus')
  const instructions = el('accountInstructions')
  const path = 'In Orca, open Settings → AI Provider Accounts.'
  let waiting = false
  let busy = false
  function explain() {
    const state = roster.states[id]
    instructions.textContent = state==='profile' ? path+' Check the selected local account. Roundtable could not match this profile.'
      : state==='missing' ? (id==='glm' ? 'GLM Coding Plan uses OpenCode. Install OpenCode and connect Z.AI Coding Plan there.' :
        'Install the '+names[id]+' CLI on this computer, then check again.')
      : apiAgent(id) ? (roster.usageOnly?.includes(id) ?
        'Orca tracks usage for '+names[id]+'. That connection only provides usage information. ' : '')+
        'If you already use '+names[id]+' in OpenCode, Roundtable can use that login with Full tools.'
      : path+' Sign in to '+names[id]+'. If Orca shows usage only, sign in through the provider’s CLI.'
  }
  function working(value:boolean) {
    busy = value
    check.disabled = open.disabled = key.disabled = value
  }
  async function recheck() {
    if (busy || !accountHelp.open || active) return
    waiting = false
    working(true)
    key.hidden = true
    status.textContent = 'Checking for a connection…'
    await syncRoster()
    if (!current()) return
    working(false)
    if (available.includes(id)) {
      accountHelp.close()
      chooseModel(id,newMeeting)
      return
    }
    explain()
    status.textContent = !roster.synced ? 'Orca could not confirm your accounts. Try again when Orca is available.'
      : apiAgent(id) ? 'No reusable chat login found. You can connect a separate key for Roundtable.'
      : 'After signing in, return here and choose Check again.'
    key.hidden = !apiAgent(id) || !roster.synced
  }
  btn('closeAccountHelp').onclick = ()=>accountHelp.close()
  accountHelp.onclose = ()=>{
    if (accountHelp.open) return
    document.onvisibilitychange = null
    window.removeEventListener('focus',onReturn)
  }
  check.onclick = recheck
  key.onclick = ()=>{
    if (busy || !roster.synced || !apiAgent(id) || available.includes(id)) return
    accountHelp.close()
    connectProvider(id)
  }
  open.onclick = async ()=>{
    if (busy) return
    working(true)
    status.textContent = 'Opening AI Provider Accounts…'
    const opened = await orca.plugin.request('room.openAccounts',undefined,{timeoutMs:50000}).catch(()=>false)
    if (!current()) return
    working(false)
    waiting = opened
    status.textContent = opened ? 'After signing in, return here and choose Check again.' : path+' Then return here and choose Check again.'
  }
  function onReturn() {
    if (waiting && !document.hidden && current()) void recheck()
  }
  document.onvisibilitychange = onReturn
  window.addEventListener('focus',onReturn)
  key.hidden = true
  working(false)
  explain()
  status.textContent = 'After signing in, return here and choose Check again.'
  accountHelp.showModal()
  void recheck()
}
function useRoster(result:Roster) {
  picker.clear()
  roster = result
  available = ids.filter(id=>selectable(result.states[id]))
}

async function syncRoster() {
  if (active || syncing) return
  syncing = true
  controls()
  setupState()
  try {
    const result = await orca.plugin.request('room.roster',undefined,{timeoutMs:12000})
    if (active) return
    useRoster(result)
    const stillAvailable = (id:Agent)=>available.includes(id)
    draft = draft.filter(stillAvailable)
    room.people = room.people.filter(stillAvailable)
    recipients()
  } catch {
    roster.synced = false
  } finally {
    syncing = false
    controls()
    drawPicker(true)
    setupState()
  }
}

function eligible(people:Agent[], mode:string, models=room.models) {
  return people.filter(id=>!requiresFull(id,models) || mode === 'full')
}

function chooseModel(id:Agent, newMeeting:boolean, preset?:string) {
  const list = newMeeting ? draft : room.people
  const models = newMeeting ? draftModels : room.models
  const preferences = newMeeting ? draftPreferences : room.preferences
  picker.open(id,available,list,preset ? {...models,[id]:preset} : models,preferences,(agent,model,tuning)=>{
    if (model !== null) {
      models[agent] = model
      preferences[agent] = tuning
    }
    updatePeople(ids.filter(p=>p===agent ? model!==null : list.includes(p)),newMeeting)
  })
}

function drawPicker(newMeeting = false) {
  const list = newMeeting ? draft : room.people
  const box = el(newMeeting ? 'invite' : 'people')
  const more = el(box.id+'More')
  el(box.id+'Label').textContent = 'Advisors · '+list.length+' invited'
  const info = el(newMeeting ? 'inviteStatus' : 'missing')
  const models = newMeeting ? draftModels : room.models
  const restricted = list.filter(id=>requiresFull(id,models))
  const display = (id:Agent)=>chatName(id,models,list)
  const meters = roster.usageOnly?.filter(id=>!available.includes(id)).map(id=>names[id]) ?? []
  const providerInfo = el(box.id+'Info')
  providerInfo.textContent = [
    meters.length ? 'Orca tracks usage for '+meters.map(name=>name==='DeepSeek'?'DeepSeek API':name).join(', ')+'. Select a provider to check for a chat login.' : '',
    roster.extra?.length ? roster.extra.join(', ')+' · Listed in Orca. Chat unavailable.' : ''
  ].filter(Boolean).join(' ')
  const textOnly = list.filter(id=>linked(id)||textAdvisor(id))
  info.textContent = [
    syncing ? 'Checking Orca…' : !roster.synced ? 'Orca sync unavailable. Check local CLI sign-ins.' : '',
    restricted.length ? 'Full tools only · '+restricted.map(display).join(', ')+'. These advisors can read files.' : '',
    textOnly.length ? 'Text and page excerpts only · '+textOnly.map(display).join(', ')+'.' : '',
    list.includes('glm') ? 'GLM uses the Z.AI Coding Plan login in OpenCode.' : '',
    list.includes('devin') ? 'Devin skips workspace trust only in a fresh, empty temporary folder.' : '',
    list.filter(id=>id==='kimi'||id==='devin').map(id=>names[id]+' passes text in local process arguments.').join(' '),
  ].filter(Boolean).join('\n')
  box.replaceChildren()
  more.replaceChildren()
  for (const id of providerOrder) {
    const chosen = list.includes(id)
    const state = roster.states[id]
    const needsKey = state==='connect' && apiAgent(id)
    const title = chosen ? display(id) : providerNames[id]
    const identity = chosen ? chatIdentity(id,models[id]) : id
    const enabled = available.includes(id)
    if (id==='opencode' && !chosen && enabled && roster.freeDeepSeekListed) {
      const shortcut = action('Choose DeepSeek Free via OpenCode',()=>chooseModel(id,newMeeting,freeDeepSeek),'deepseek')
      shortcut.className = 'deepseek'
      shortcut.disabled = syncing || Boolean(active)
      shortcut.setAttribute('aria-pressed','false')
      shortcut.title = 'DeepSeek V4.1 Flash Free via OpenCode · Text only · Usage limits apply'
      const label = document.createElement('div')
      label.className = 'tileName'
      const sub = document.createElement('small')
      sub.textContent = 'Free via OpenCode'
      const name = document.createElement('div')
      name.textContent = 'DeepSeek'
      label.append(name,sub)
      shortcut.append(label,document.createElement('span'))
      box.append(shortcut)
    }
    const tile = action(enabled ? 'Choose model for '+title : 'Connect '+title,
      ()=>enabled ? chooseModel(id,newMeeting) : accountSetup(id,newMeeting), identity)
    tile.className = identity
    tile.disabled = syncing || Boolean(active)
    const label = document.createElement('div')
    label.className = 'tileName'
    const name = document.createElement('div')
    name.textContent = title
    const sub = document.createElement('small')
    label.append(name,sub)
    tile.append(label)
    if (state==='signin' || state==='missing' || state==='profile') {
      sub.textContent = state==='missing' && id==='glm' ? 'Needs OpenCode' : unavailable[state]
      tile.classList.add('unavailable')
      tile.setAttribute('aria-label',title+' · '+sub.textContent)
    } else if (needsKey) {
      sub.textContent = roster.usageOnly?.includes(id) ? 'Usage only · Check' : 'Check login'
      tile.classList.add('connectKey')
    } else {
      if (state==='ready') tile.classList.add('connected')
      sub.textContent = id==='opencode' && chosen && models[id]===freeDeepSeek ? 'Free via OpenCode'
        : identity!==id ? 'Via '+names[id] : linked(id) ? 'Via OpenCode' : chosen ? models[id] || 'Default'
        : state==='unverified' ? 'Key saved' : cliNeedsFull(id) ? 'Full tools only' : 'Choose model'
      tile.setAttribute('aria-pressed',String(chosen))
      const tick = document.createElement('span')
      if (chosen) tick.append(icon('check'))
      tile.append(tick)
    }
    tile.title = title+' · '+sub.textContent+(identity!==id && models[id]?' · '+models[id]:'')+(state==='local'?' · Sign-in unconfirmed':linked(id)?' · Full tools only':state==='ready' && !apiAgent(id)?' · Existing login':'')
    const group = chosen || enabled ? box : more
    group.append(tile)
  }
  more.parentElement!.hidden = !more.childElementCount && !providerInfo.textContent
  more.previousElementSibling!.textContent = 'More providers ('+more.childElementCount+')'
  if (!box.childElementCount) (more.parentElement as HTMLDetailsElement).open = true
}

function recipients() {
  const previous = target.value
  target.replaceChildren(new Option('Everyone', ''))
  for (const id of room.people) target.add(new Option(seatName(id),id))
  if (room.people.some(id => id === previous)) target.value = previous
  else clearReply()
}

const fullWarning = 'Full tools for one discussion. Files and connected services may be accessible under CLI permissions.'
function planAction() {
  el('planAction').textContent = active ? 'Discussion in progress…' : planResult(room) ? 'Refresh brief' : 'Create decision brief'
}

function setupState() {
  const chair = selectedChair()
  const count = eligible(draft,select('newAccess').value,draftModels).length
  const reviews = !!chair && room.autoChair
  el('formatHint').textContent = select('newFormat').value==='debate'
    ? 'Independent views, then peer challenges.'+(reviews ? ' '+chair.name+' reviews the evidence.' : '')+
      (count>=2 ? ' Up to '+(2*count+Number(reviews))+' requests. Direct mentions use chat.' : '')
    : 'Replies appear as they arrive. Advisors can respond immediately.'
  el('newChairHint').hidden = !room.chairId
  el('newChairHint').textContent = chair ? chair.name + (room.autoChair ? ' will chair this meeting.' : ' is available on request.') : 'Chairman unavailable'
  const ready = asksChair(area('question').value) || count >= 2
  btn('start').disabled = syncing || !ready || !area('question').value.trim()
  el('startHint').textContent = !ready ? 'Choose at least two available participants for this mode.'
    : select('newAccess').value === 'full' ? fullWarning
    : 'Each participant uses its own account and usage limits.'
}

function applyChair(state:ChairSetup) {
  chairman = state
  room.chairId = state.step === 'linked' && state.enabled ? state.bot.id : ''
  room.autoChair = state.step === 'linked' && state.enabled && state.automatic
}

function chairControls() {
  const linked = chairman.step === 'linked' ? chairman : undefined
  const pending = chairman.step === 'pending'
  el('chairTitle').textContent = linked ? 'Chairman · ' + linked.bot.name : 'Chairman'
  btn('manageChair').textContent = linked ? 'Manage' : pending ? 'Finish setup' : 'Set up'
  btn('manageChair').disabled = !!active || syncing
  el('chairHint').textContent = !linked ? pending ? 'Waiting for your new Orca bot.' : 'Optional · Set up a dedicated Orca bot once for all meetings.'
    : !linked.enabled ? 'Off' : !linked.available ? 'Unavailable · Check the bot in Orca, then retry in Manage.'
    : linked.automatic ? 'Automatic · Guides discussion and closes with a recommendation or a question for you.' : 'On request · Ask for guidance or a recommendation.'
}

function newMeeting() {
  if (active || archiving) return
  draft = [...room.people]
  draftModels = {...room.models}
  draftPreferences = {...room.preferences}
  area('question').value = ''
  select('newAccess').value = room.web ? 'web' : 'chat'
  select('newFormat').value = room.format ?? 'debate'
  el('replace').hidden = !room.messages.length && !room.notes
  drawPicker(true)
  setupState()
  dialog.showModal()
  dialog.scrollTop = 0
  area('question').focus()
}

function lineup() {
  const chair = selectedChair()
  const members = room.people.map(id=>({label:seatName(id),identity:chatIdentity(id,room.models[id])}))
  if (chair) members.unshift({label:chair.name+' (chair)',identity:'chair'})
  const stack = el('lineup')
  stack.replaceChildren()
  for (const {identity,label} of members.slice(0,4)) {
    const face = document.createElement('span')
    face.className = identity
    face.title = label
    face.append(icon(identity==='chair'?'logo':identity))
    stack.append(face)
  }
  if (members.length>4) {
    const count = document.createElement('span')
    count.textContent = '+'+(members.length-4)
    stack.append(count)
  }
  btn('peopleTab').title = members.map(m=>m.label).join(', ') || 'People and models'
}

async function changeStatus(value:string) {
  if (!validState(value) || active || archiving) return
  if (value==='archived') {
    archiving = true
    controls()
    try {
      await archive(room)
      if ((el('archives') as HTMLDetailsElement).open) void listArchives()
    } catch {
      archiving = false
      controls()
      notice('Could not save the archive. Your meeting is still open.')
      return
    }
    archiving = false
  }
  room.state = value
  status.textContent = ''
  save()
  controls()
  details()
}

function controls() {
  const busy = Boolean(active)
  const state = meetingState(room)
  const archived = state==='archived' || archiving
  for (const id of ['meetingStatus','planStatus']) {
    const field = select(id)
    field.value = state
    field.disabled = busy || archiving || !room.messages.length
    field.parentElement!.dataset.state = state
    field.parentElement!.hidden = id==='meetingStatus' && (!room.messages.length || busy)
  }
  area('notes').readOnly = archived
  const full = room.messages.length >= capacity
  const ready = !syncing && eligible(room.people,access.value).length >= 2
  for (const id of ['syncPeople','syncInvite']) btn(id).disabled = busy || syncing
  document.body.classList.toggle('busy', busy)
  el('title').textContent = title(room)
  el('title').title = title(room)
  lineup()
  pinCount()
  el('welcome').hidden = Boolean(room.messages.length)
  btn('new').disabled = busy || archiving
  btn('find').disabled = !room.messages.length
  el('mobileEmpty').hidden = !!room.messages.length || btn('phone').classList.contains('live')
  btn('mobileToggle').hidden = !el('mobileEmpty').hidden
  btn('save').disabled = !room.messages.length || !orca.files
  el('extras').hidden = !room.messages.length || busy || full || archived
  el('retries').replaceChildren()
  if (!busy && !full) for (const t of retryTargets(room)) {
    el('retries').append(action('Retry ' + seatName(t.agent), () => run(t.summary ? 'summary' : 'again', t.agent)))
  }
  btn('again').disabled = !ready || freshTopic
  const chair = selectedChair()
  chairControls()
  btn('guide').hidden = !chair
  el('guideLabel').textContent = chair ? 'Ask ' + chair.name : 'Ask chair'
  btn('recap').title = chair ? 'Summarize with ' + chair.name : 'Summarize'
  btn('createPlan').disabled = btn('recap').disabled = archived || busy || full || (room.chairId ? !chair : !room.people.length) ||
    !topicMessages(room.messages).some(m => m.by !== 'you' && !m.error)
  if (pane==='plan') planAction()
  const connected = el('connected')
  connected.replaceChildren()
  for (const id of apiIds.filter(id=>available.includes(id) && !linked(id))) {
    const row = document.createElement('div')
    row.className = 'row'
    const forget = action('Remove '+names[id]+' key',()=>disconnect(id))
    forget.textContent = 'Remove key'
    forget.disabled = busy || syncing
    row.append(names[id]+' key saved',forget)
    connected.append(row)
  }
  connected.hidden = !connected.childElementCount
  btn('stop').hidden = !busy
  topic.disabled = archived || room.messages.length + 2 > capacity
  topic.placeholder = archived ? 'Change the status to reopen this meeting.' : topic.disabled ? 'Export and start a new meeting.' :
    !busy && state==='waiting' ? 'Answer the open question…' :
    busy ? 'Jump in or @mention someone…' : 'Message the room or @mention someone…'
  updateSend()
  access.disabled = busy || full || archived
  el('privacy').textContent = archived ? 'Archived locally · View saved copies in Plan.'
    : topic.disabled ? 'Meeting full. Export before starting fresh.'
    : syncing ? 'Checking Orca…'
    : !ready ? 'Choose two participants in People'+(chair ? ' or mention @'+chair.name : '')+'.'
    : access.value === 'full' ? fullWarning
    : busy ? 'Sending interrupts pending replies.'
    : room.autoChair && !chair ? 'Chair unavailable. Check People.'
    : room.people.some(needsFull) ? 'Full tools only · '+room.people.filter(needsFull).map(seatName).join(', ') : ''
  drawPicker()
}

let matchIndex = -1
function searchChat(step=0, reveal=true) {
  const matches = matchingMessages(room.messages,findText.value)
  log.querySelector('.match')?.classList.remove('match')
  const current = !step && reveal ? -1 : matches.indexOf(matchIndex)
  const position = current === -1 ? matches.length-1 : (current+step+matches.length)%matches.length
  matchIndex = matches[position] ?? -1
  btn('previous').disabled = btn('next').disabled = matches.length<2
  el('findResult').textContent = !findText.value.trim() ? '' : matches.length ? (position+1)+' / '+matches.length : 'No matches'
  const hit = log.children[matchIndex]
  if (hit) {
    hit.classList.add('match')
    if (reveal) {
      const top = hit.getBoundingClientRect().top-feed.getBoundingClientRect().top
      feed.scrollTop += top - Math.max(12,(feed.clientHeight-hit.clientHeight)/2)
    }
  }
}

function toggleSearch(open:boolean) {
  el('findBar').hidden = !open
  btn('find').setAttribute('aria-expanded',String(open))
  if (open) {
    if (narrow.matches && pane) show()
    findText.focus()
  } else {
    findText.value = ''
    searchChat()
  }
}

function checkScroll() {
  btn('latest').hidden = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 80
}

function refresh(force = false) {
  const follow = force || feed.scrollHeight - feed.clientHeight - feed.scrollTop < 80
  if (log.childElementCount !== room.messages.length) {
    for (let i = log.childElementCount; i < room.messages.length; i++) log.append(bubble(room.messages[i], i))
    if (findText.value) searchChat(0,false)
    save()
    details()
  }
  controls()
  if (follow) feed.scrollTop = feed.scrollHeight
  checkScroll()
}

async function callChair(bot:Bot, summary:boolean, controller:AbortController) {
  status.textContent = bot.name + (summary ? ' is preparing a recommendation…' : ' is reviewing the discussion…')
  controls()
  const request = {botId:bot.id,purpose:summary ? 'summary' as const : 'guide' as const,discussion:chairDiscussion(room.messages)}
  const answer = await orca.plugin.request('room.chair',request,{signal:controller.signal,timeoutMs:115000})
    .catch(()=>({error:'The chair did not respond. Check its Home Chat before trying again.'}))
  if (controller.signal.aborted || active !== controller) return
  if ('error' in answer) room.messages.push({by:'chair',chairName:bot.name,text:answer.error,error:true,at:Date.now()})
  else {
    const {text,outcome} = chairResult(answer.text)
    if (text) room.messages.push({by:'chair',chairName:answer.name,text,outcome,
      summary:outcome==='decided' || (summary && outcome==='open'),at:Date.now()})
  }
  refresh()
}

function updateSend() {
  btn('send').disabled = syncing || topic.disabled || !topic.value.trim() ||
    (!asksChair(topic.value) && eligible(room.people,access.value).length < 2)
}

type RunMode = 'send' | 'again' | 'summary' | 'guide'
// Accept the host message synchronously. The phone can acknowledge it
// immediately, even when the resulting discussion takes several minutes.
function run(mode:RunMode, retry?:Agent, mobileText?:string) {
  if (syncing || archiving || meetingState(room)==='archived') return
  const mobile = mobileText!==undefined
  if (mobile && (mode!=='send' || access.value==='full' || document.querySelector('dialog[open]'))) return
  const input = mobileText ?? topic.value
  const recipient = mobile ? '' : target.value
  const reply = mobile ? undefined : replyTo
  const fresh = !mobile && freshTopic
  const summary = mode === 'summary'
  const chair = selectedChair()
  const direct = mode === 'send' && mentionsChair(input,chairName())
  if (direct && !chair) { notice('Your chairman is unavailable. Check Chairman in People.'); return }
  const chairOnly = mode === 'guide' || (summary && !retry && !!room.chairId)
  const targeted = retry ? [retry] : mode==='send' ? addressed('@'+recipient+' '+input,room.people,room.models) : []
  if (mobile && !direct && !targeted.length && mentions(input).length) return
  if (!chairOnly && access.value!=='full') {
    const blocked = targeted.find(needsFull)
    if (blocked) { notice(seatName(blocked)+' requires Full tools because it can read files.'); return }
  }
  if (room.messages.length >= capacity || (chairOnly ? !chair : !direct && eligible(room.people,access.value).length < (summary || retry ? 1 : 2))) return
  let debate = false
  if (mode === 'send') {
    if (topic.disabled || !input.trim()) return
    const format = fresh ? select('topicFormat').value : room.format ?? 'debate'
    debate = format==='debate' && (fresh || !room.messages.length) && !direct && !targeted.length
    if (debate && room.messages.length+1+eligible(room.people,access.value).length*2+Number(!!chair && room.autoChair)>capacity) {
      notice('Not enough space for a full debate. Start a new meeting or choose Open chat.')
      return
    }
    if (fresh) room.format = format==='chat'?'chat':'debate'
    if (active) {
      active.abort()
      if (access.value === 'full') access.value = room.web ? 'web' : 'chat'
    }
    const text = input.trim()
    const prefix = recipient && !addressed(text,room.people,room.models).includes(recipient as Agent)
      ? '@' + seatName(recipient as Agent) + ' ' : ''
    const boundary = fresh || (room.messages.length > 0 && reply === undefined && startsAudit(text))
    delete room.state
    room.messages.push({ by: 'you', text: prefix + text,
      at: Date.now(), ...(boundary ? { newTopic: true } : {}), ...(reply !== undefined ? { replyTo:reply } : {}) })
    if (!mobile) {
      setFreshTopic(false)
      clearReply()
      topic.value = ''
      topic.style.height = ''
    }
    refresh(!mobile)
  } else if (active) return
  else if (mode==='again' && !retry && room.state) { delete room.state; save() }
  const job:Job = { people:[...room.people], viaOpenCode:roster.viaOpenCode, summary, continuing:mode==='again', retry, chair, debate,
    full:!mobile && access.value==='full' && !summary }
  const reviewSite = !summary && (!direct || targeted.length>0) && (room.web || job.full)
  void followUp(job,chairOnly,reviewSite ? website(room.messages) : undefined)
  return true
}

async function followUp(job:Job,chairOnly:boolean,url?:string) {
  const {summary,retry,chair} = job
  notice()
  const controller = new AbortController()
  active = controller
  const before = room.messages.length
  let outcome
  let page
  try {
    if (chairOnly && chair) {
      await callChair(chair,summary,controller)
      return
    }
    if (url) {
      status.textContent = 'Capturing desktop and phone views…'
      controls()
      page = await orca.plugin.request('room.page', { url }, { signal: controller.signal, timeoutMs: 36000 }).catch(() => null)
      if (controller.signal.aborted) return
      notice(page ? new URL(page.url).hostname + (page.capture ? ' · Desktop and phone views captured' : ' · Text only. Could not capture the layout.')
        : 'Could not read this page directly. Participants can still use web search.')
    }
    outcome = await discuss(room, { ...job, page }, controller.signal,
      (turn, signal) => orca.plugin.request('room.reply', turn, { signal, timeoutMs: 115000 }),
      s => {
        if (active !== controller) return
        const speakers = s.thinking.map(seatName).join(', ')
        status.textContent = s.phase==='opening' || s.phase==='challenge'
          ? (s.phase==='opening' ? 'Independent views' : 'Challenges')+' · '+s.completed+' of '+(s.thinking.length+(s.completed??0))+' received'
          : s.moderating ? s.moderating + ' is reviewing the discussion…'
          : !speakers ? '' : summary ? speakers + ' is summarizing…'
          : speakers + (s.thinking.length === 1 ? ' is thinking…' : ' are thinking…')
        refresh()
      }, (request,signal) => orca.plugin.request('room.chair',request,{signal,timeoutMs:115000}))
  } finally {
    if (page?.capture) void orca.plugin.request('room.release',{capture:page.capture}).catch(() => {})
    if (active === controller) {
      active = undefined
      if (job.full) access.value = room.web ? 'web' : 'chat'
      status.textContent = controller.signal.aborted ? 'Paused · Reply to continue'
        : room.messages.length === before ? (retry ? seatName(retry) + ' had nothing to add.' : 'Nobody had anything to add.')
        : outcome === 'paused' ? 'Paused · Choose Continue for more discussion' : ''
      const last = room.messages.at(-1)
      if (room.messages.length>before && last?.by==='chair' && last.outcome && last.outcome!=='open' && room.state) {
        delete room.state
        save()
        details()
      }
      refresh()
    }
  }
}

async function download(file: 'Brief' | 'Transcript') {
  try {
    const data = file === 'Brief' ? brief(room) : transcript(room.messages)
    await orca.files?.saveAs({ suggestedName: file + '.md', mimeType: 'text/markdown', data })
  } catch { notice('Export failed. Try saving again.') }
}

function views() {
  el('views').replaceChildren(...available.map(id => action(room.people.includes(id) ? seatName(id) : providerNames[id], () => { focused = id; show('thread') })))
}

function bindConnection() {
  connect.oncancel = event => {
    if (apiKey.disabled) event.preventDefault()
    else apiKey.value = ''
  }
  btn('cancelConnect').onclick = () => { apiKey.value = ''; connect.close() }
  el('credentials').onsubmit = async event => {
    event.preventDefault()
    if (apiKey.disabled || active) return
    const candidate = apiKey.value.trim()
    apiKey.value = ''
    el('keyError').textContent = ''
    btn('verify').disabled = btn('cancelConnect').disabled = apiKey.disabled = true
    const id = connecting
    btn('verify').textContent = id==='deepseek' ? 'Checking…' : 'Saving…'
    const result = await orca.plugin.request('room.connect', { apiKey: candidate, agent:id },
      { timeoutMs: 20000 }).catch(() => ({ error: 'Could not connect. Try again.' }))
    btn('verify').disabled = btn('cancelConnect').disabled = apiKey.disabled = false
    btn('verify').textContent = 'Save key and choose model'
    if (result.error) {
      el('keyError').textContent = result.error
      apiKey.focus()
      return
    }
    roster.states[id] = id==='deepseek' ? 'ready' : 'unverified'
    useRoster(roster)
    connect.close()
    views()
    controls()
    drawPicker(true)
    chooseModel(id,dialog.open)
  }
}

async function disconnect(id:ApiAgent) {
  if (active || syncing) return
  syncing = true
  controls()
  const result = await orca.plugin.request('room.disconnect',{agent:id}).catch(()=>({error:'Could not remove the key.'}))
  syncing = false
  if (result.error) { notice(result.error); controls(); return }
  roster.states[id] = 'connect'
  useRoster(roster)
  draft = draft.filter(agent=>agent!==id)
  updatePeople(room.people.filter(agent=>agent!==id),false)
  drawPicker(true)
  setupState()
}

function bindMentions(input:HTMLTextAreaElement, menu:HTMLElement, current:()=>{people:Agent[], models:Models, mode:string}) {
  const highlights = input.previousElementSibling as HTMLElement
  function align() {
    highlights.style.width = input.clientWidth + 'px'
    highlights.scrollTop = input.scrollTop
  }
  new ResizeObserver(align).observe(input)
  input.addEventListener('scroll',align)
  input.addEventListener('input',()=>{
    highlights.replaceChildren()
    appendMentions(highlights,input.value+'\n')
    align()
  })
  let selected = 0
  function close() {
    input.removeAttribute('aria-activedescendant')
    menu.hidden = true
    menu.replaceChildren()
  }
  function highlight(index:number) {
    menu.children[selected].setAttribute('aria-selected','false')
    selected = index
    const row = menu.children[index] as HTMLElement
    row.setAttribute('aria-selected','true')
    input.setAttribute('aria-activedescendant',row.id)
    row.scrollIntoView({block:'nearest'})
  }
  function update() {
    close()
    const {people,models,mode} = current()
    const options = mentionOptions(input.value,input.selectionStart,input.selectionEnd,people,models,input.maxLength,selectedChair()?.name)
    if (!options.length) return
    for (const option of options) {
      const row = action(option.name,()=>{
        input.setRangeText(option.insert,option.from,option.to,'end')
        input.setSelectionRange(option.caret,option.caret)
        input.dispatchEvent(new Event('input',{bubbles:true}))
        close()
      },option.id==='chair' ? 'logo' : option.identity)
      row.append(option.name)
      row.id = menu.id + '-' + option.id
      row.className = option.identity
      row.tabIndex = -1
      row.setAttribute('role','option')
      row.setAttribute('aria-selected','false')
      if (option.id==='chair') {
        const badge = document.createElement('span')
        badge.className = 'chairBadge'
        badge.textContent = 'Chair'
        row.append(badge)
        row.setAttribute('aria-label',option.name + ', Chair')
      } else if (mode !== 'full' && requiresFull(option.id,models)) {
        const hint = document.createElement('small')
        hint.textContent = 'Full tools only'
        row.append(hint)
        row.setAttribute('aria-label',option.name + ', Full tools only')
      }
      row.onmousedown = event=>event.preventDefault() // Keep the caret in the textarea.
      menu.append(row)
    }
    menu.hidden = false
    selected = 0
    highlight(0)
  }
  input.addEventListener('input',update)
  input.addEventListener('click',update)
  input.addEventListener('blur',close)
  input.addEventListener('select',()=>{
    if (input.selectionStart !== input.selectionEnd) close()
  })
  input.addEventListener('keyup',event=>{
    if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) update()
  })
  input.addEventListener('keydown',event=>{
    if (event.isComposing || event.shiftKey) return
    const command = mentionKey(event.key,selected,menu.childElementCount)
    if (command === undefined) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (command === 'close') close()
    else if (command === 'choose') (menu.children[selected] as HTMLElement).click()
    else highlight(command)
  },true)
}

function bindMobile() {
  const phone = btn('phone')
  const bar = el('mobileBar')
  const toggle = btn('mobileToggle')
  const replies = el('mobileReply') as HTMLInputElement
  let live = false
  function display(value:boolean,error?:string,participate=false) {
    if (live || value) replies.checked = value && participate
    live = value
    replies.disabled = live
    phone.classList.toggle('live',live)
    phone.title = live ? 'Mobile view active' : 'Mobile view'
    phone.setAttribute('aria-label',phone.title)
    el('mobileHeading').textContent = live ? (replies.checked ? 'Mobile replies are on' : 'Sharing read-only') : 'Join on your phone'
    el('mobileEmpty').hidden = !!room.messages.length || live
    toggle.hidden = !el('mobileEmpty').hidden
    toggle.textContent = live ? 'Stop sharing' : 'Open mobile tab'
    el('mobileInfo').textContent = error || (live
      ? 'Keep Roundtable open on desktop. Close the tab or stop sharing here to disconnect.'
      : 'This tab shares the chat, private notes, pins and plan for up to two hours or until a new meeting starts.') +
      (replies.checked ? ' Anyone controlling the tab can send as you, interrupt replies and use advisor quota. Choose Chat only or Web search on desktop.' : '')
  }
  replies.onchange=()=>display(false)
  function expand(show:boolean) {
    bar.hidden = !show
    phone.setAttribute('aria-expanded',String(show))
  }
  async function update(action:'status'|'open'|'stop') {
    toggle.disabled = true
    replies.disabled = true
    try {
      if (action==='open') await writing
      const result = await orca.plugin.request('room.mobile',{action,firstAt:room.messages[0]?.at,
        participate:action==='open' && replies.checked,chair:selectedChair()?.name,viaOpenCode:roster.viaOpenCode},{timeoutMs:15000})
      display(result.active,result.error,result.participate)
      if (action==='stop' && !result.active) expand(false)
    } catch { display(live,'Could not reach the worker. Close the browser tab to stop sharing.',replies.checked) }
    finally { toggle.disabled=false }
  }
  phone.disabled=false
  btn('hideMobile').onclick=()=>{expand(false);phone.focus()}
  phone.onclick=()=>{
    expand(bar.hidden)
    if (!bar.hidden) void update('status')
  }
  toggle.onclick=()=>void update(live?'stop':'open')
  orca.plugin.on('room.mobileMessage',async ({id})=>{
    try {
      const claim = await orca.plugin.request('room.mobileClaim',{id},{timeoutMs:3000})
      if (!claim) return
      const accepted = claim.expires>Date.now() && claim.firstAt===room.messages[0]?.at &&
        run('send',undefined,claim.text)===true
      await orca.plugin.request('room.mobileAck',{id,accepted},{timeoutMs:3000})
    } catch { notice('Mobile delivery was interrupted. Check the chat before sending again.') }
  })
  orca.plugin.on('room.mobileEnded',()=>{display(false);expand(false)})
  display(false)
  void update('status')
}

function bind() {
  bindMobile()
  for (const id of ['meetingStatus','planStatus']) {
    const field = select(id)
    for (const [value,label] of Object.entries(states)) field.add(new Option(label,value))
    field.onchange = ()=>void changeStatus(field.value)
  }
  el('archives').ontoggle = ()=>{ if ((el('archives') as HTMLDetailsElement).open) void listArchives() }
  narrow.onchange = ()=>{ el('room').inert = !!pane && narrow.matches }
  btn('find').onclick = ()=>toggleSearch(el('findBar').hidden)
  btn('closeFind').onclick = ()=>{ toggleSearch(false); btn('find').focus() }
  btn('previous').onclick = ()=>searchChat(-1)
  btn('next').onclick = ()=>searchChat(1)
  findText.oninput = ()=>searchChat()
  el('findBar').onkeydown = event=>{
    if (event.key==='Escape') btn('closeFind').click()
    if (event.target===findText && event.key==='Enter' && !event.isComposing) searchChat(event.shiftKey ? -1 : 1)
  }
  btn('chatTab').onclick = ()=>{ show(); topic.focus() }
  btn('latest').onclick = ()=>{ feed.scrollTop = feed.scrollHeight }
  feed.addEventListener('scroll',checkScroll)
  new ResizeObserver(checkScroll).observe(feed)
  for (const id of ['notes','plan','people'] as const) btn(id + 'Tab').onclick = () => show(id === pane ? undefined : id)
  btn('closeSide').onclick = () => show()
  btn('address').onclick = () => respond(focused)
  btn('cancelReply').onclick = clearReply
  btn('newTopic').onclick = () => { setFreshTopic(!freshTopic); topic.focus() }
  btn('cancelTopic').onclick = () => { setFreshTopic(false); topic.focus() }
  target.onchange = () => { replyTo = undefined; el('replyBar').hidden = true }
  area('notes').value = room.notes
  area('notes').oninput = () => { room.notes = area('notes').value; save() }
  btn('brief').onclick = () => download('Brief')
  btn('save').onclick = btn('saveOld').onclick = () => download('Transcript')
  access.value = room.web ? 'web' : 'chat'
  access.onchange = () => {
    if (access.value !== 'full') { room.web = access.value === 'web'; save() }
    controls()
  }
  bindConnection()
  btn('syncPeople').onclick = btn('syncInvite').onclick = syncRoster
  btn('guide').onclick = () => run('guide')
  views()
  bindMentions(topic,el('topicMentions'),()=>({people:room.people,models:room.models,mode:access.value}))
  bindMentions(area('question'),el('questionMentions'),()=>({people:draft,models:draftModels,mode:select('newAccess').value}))
  topic.oninput = () => {
    topic.style.height = 'auto'
    topic.style.height = topic.scrollHeight + 'px'
    updateSend()
  }
  topic.onkeydown = event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      if (!event.repeat && !btn('send').disabled) void run('send')
    }
  }
  el('composer').onsubmit = event => { event.preventDefault(); void run('send') }
  btn('again').onclick = () => run('again')
  btn('recap').onclick = () => run('summary')
  btn('createPlan').onclick = () => {
    void run('summary')
  }
  btn('stop').onclick = () => active?.abort()
  btn('new').onclick = btn('openNew').onclick = newMeeting
  btn('back').onclick = () => dialog.close()
  select('newAccess').onchange = setupState
  select('newFormat').onchange = setupState
  area('question').oninput = setupState
  el('launch').onsubmit = event => {
    event.preventDefault()
    if (active || btn('start').disabled) return
    const mode = select('newAccess').value
    if (mentionsChair(area('question').value,chairName()) && !selectedChair()) {
      el('startHint').textContent = 'Your chairman is unavailable. Check Chairman in People.'
      return
    }
    const blocked = addressed(area('question').value,draft,draftModels).find(id=>requiresFull(id,draftModels))
    if (mode!=='full' && blocked) {
      el('startHint').textContent = chatName(blocked,draftModels,draft)+' requires Full tools. Change the tool setting or remove the mention.'
      return
    }
    room = { ...room, messages: [], notes: '', pins: [], people: [...draft], models:draftModels, preferences:draftPreferences, web: mode !== 'chat',
      format:select('newFormat').value==='chat'?'chat':'debate' }
    delete room.state
    status.textContent = ''
    setFreshTopic(false)
    access.value = mode
    area('notes').value = ''
    dialog.close()
    toggleSearch(false)
    log.replaceChildren()
    show()
    clearReply()
    recipients()
    topic.value = area('question').value
    controls()
    void run('send')
  }
}

async function start() {
  const [result, data] = await Promise.all([orca.plugin.request('room.roster',undefined,{timeoutMs:12000}), orca.storage.get(key)])
  useRoster(result)
  room = restore(data, available)
  const setup = chairPanel(state=>{
    applyChair(state)
    if (state.step !== 'welcome') {
      controls()
      setupState()
      details()
    }
  },()=>{ if (!room.messages.length) newMeeting() })
  const initial = await setup.load()
  btn('manageChair').onclick = ()=>{ if (!active && !syncing) setup.open() }
  recipients()
  bind()
  room.messages.forEach((m, i) => log.append(bubble(m, i)))
  refresh(Boolean(room.messages.length))
  if (initial?.step === 'welcome' || initial?.step === 'pending') setup.open(true)
  else if (!room.messages.length) newMeeting()
}
start().catch(e => notice('Roundtable could not open. ' + (e instanceof Error ? e.message : 'Check the plugin logs.')))
