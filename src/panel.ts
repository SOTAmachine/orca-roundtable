import { ids, names, chatIdentity, chatName, providerNames, providerOrder, freeDeepSeek, needsFull as cliNeedsFull, apiIds, apiAgent, type ApiAgent, speaker as byline, type Models, type Preferences, selectable, textAdvisor, type Roster, type ChairSetup, type Bot, type Agent, type Message } from './protocol.ts'
import { capacity, debateRecovery, lastChairTurn, chairDiscussion, chairFailure, chairRetry, discuss, requestFailure, resolveTargets, restore, retryTargets, startsAudit, startsTopic, transcript, topicLayout, topicMessages, website, type Job, type Room } from './meeting.ts'
import { modelMenu } from './modelMenu.ts'
import { mentionKey, mentionOptions, mentions, mentionsChair } from './mentions.ts'
import { chairPanel } from './chairPanel.ts'
import { isCurrentBrief, brief, matchingMessages, planResult, splitLinks, title } from './brief.ts'
import { chairResult, meetingState, pendingQuestion, states, statusHints, validState, type MeetingState } from './outcomes.ts'
import { executionPanel, showStatus } from './executionPanel.ts'
import { renderPlan } from './planView.ts'
import { archive, openHistory, HistoryError, sessionId } from './archives.ts'
import type { PhoneStart, PhoneControl, PhoneActivity, PhoneIssue, ChairRequest } from './protocol.ts'
import { Discussion } from './discussion.ts'
import { defaultFocus, focusCommand, focusLayout, isFocusMode, type FocusMode } from './focus.ts'
import { toolsPanel } from './library.ts'
import { record, type Meter } from './usage.ts'
import { voicePanel } from './voicePanel.ts'
import { bindEditMenu } from './editMenu.ts'
import { updatePanel } from './updatePanel.ts'

const el = (id: string) => document.getElementById(id)!
const btn = (id: string) => el(id) as HTMLButtonElement
const select = (id: string) => el(id) as HTMLSelectElement
const focusLabels={all:'Everyone',chair:'Chair & briefs',off:'Off'}
for(const field of ['meetingFocus','newFocus']){
  for(const [value,label] of Object.entries(focusLabels)) select(field).add(new Option(label,value))
  select(field).value=defaultFocus
}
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
let deferredSave:Room|undefined
let chairman:ChairSetup = {step:'welcome'}
const selectedChair = () => chairman.step === 'linked' && chairman.enabled && chairman.available ? chairman.bot : undefined
const chairName = () => chairman.step === 'linked' ? chairman.bot.name : undefined
const asksChair = (text:string) => mentionsChair(text,selectedChair()?.name)
let active: Discussion | undefined
let lastActivity=''
function phoneActivity():PhoneActivity {
  if(meetingState(room)==='archived') return 'archived'
  if(access.value==='full') return 'full'
  if(active) return active.paused?'paused':'running'
  const retry=chairRetry(room,selectedChair())
  return retry?.check?'checkChair':retry?'retryChair':'idle'
}
function notifyActivity(){
  const firstAt=room.messages[0]?.at
  if(firstAt===undefined) return
  const activity=phoneActivity()
  // Account refreshes and chairman changes can leave the meeting idle.
  // Refresh the phone's handles even when nothing has been written to disk.
  const lineup={people:room.people.filter(id=>available.includes(id)),chair:selectedChair()?.name??'',viaOpenCode:roster.viaOpenCode??[]}
  const signature=JSON.stringify([firstAt,activity,lineup])
  if(lastActivity===signature) return
  lastActivity=signature
  void orca.plugin.request('room.mobileActivity',{firstAt,activity,lineup}).catch(()=>{lastActivity=''})
}
let writing = Promise.resolve(true)
let revision:string|null=null
let changedElsewhere=false
const conflictMessage='Another panel saved a newer meeting. Export local replies and notes and copy any draft before reopening.'
let notesTimer:ReturnType<typeof setTimeout>|undefined
let unsaved=false
function saveState(failed:boolean){
  unsaved=failed
  el('unsaved').hidden=!failed && !changedElsewhere
  el('saveFailure').textContent=changedElsewhere?conflictMessage:'Unsaved changes. Keep this panel open until you retry or export.'
  btn('retrySave').hidden=changedElsewhere
  btn('exportLocal').disabled=!orca.files
}
function flushNotes(){
  if(notesTimer===undefined) return
  clearTimeout(notesTimer)
  notesTimer=undefined
  // currentSaved runs under the archive lock, before a replacement starts.
  queueSave()
}
const projectConflict='Could not verify project memory. Detach the project or reopen Nexus to review it.'
const mentionError={
  ambiguous:'Multiple DeepSeek connections are invited. Choose one from the @ menu.',
  missing:'A mentioned advisor is unavailable in this meeting. Check the invitations or change the mention.'
}
let savingPost = false
let saveAfterPost = false
let startingMeeting=false
let replyTo: number | undefined
let freshTopic = false
let draft: Agent[] = []
let draftModels:Models
let draftPreferences:Preferences
let focused: Agent = 'codex'
type Pane = 'notes' | 'plan' | 'people' | 'thread'
let pane: Pane | undefined
const voice=voicePanel(notice,field=>field==='topic'?updateSend():setupState())
let mobileChecked=false
const updates=updatePanel(()=>Boolean(active || savingPost || syncing || archiving || startingMeeting ||
  changedElsewhere || unsaved || voice.listening || topic.value || freshTopic || replyTo!==undefined ||
  !mobileChecked || btn('phone').classList.contains('live') || !el('mobileBar').hidden || document.querySelector('dialog[open]')))
const copy=bindEditMenu()
const library=toolsPanel({
  room:()=>room, save,notice,guardRecording:voice.guardRecording,
  board:()=>({name:'',people:draft,models:draftModels,preferences:draftPreferences,
    format:select('newFormat').value==='chat'?'chat':'debate',focus:select('newFocus').value as FocusMode}),
  useBoard(board){
    const missing=board.people.filter(id=>!available.includes(id))
    draft=board.people.filter(id=>available.includes(id))
    draftModels={...room.models,...board.models}
    draftPreferences={...room.preferences,...board.preferences}
    select('newFormat').value=board.format
    select('newFocus').value=board.focus
    drawPicker(true)
    setupState()
    return missing.length?'Unavailable · '+missing.map(id=>names[id]).join(', '):'Loaded '+board.name+'. Check tool access before starting.'
  }
})

function notice(text = '') {
  if(changedElsewhere){text=conflictMessage;saveState(true)}
  el('notice').textContent = text
  el('notice').hidden = !text
}

// A timed-out commit may still be in the worker's serialized queue. Replay
// exactly the same bytes with its ID so the worker can verify both safely.
let uncertain:{id:string;payload:string}|undefined
// Multiple edits can time out behind one worker write. Retain their IDs
// until a commit succeeds, but only keep the last full snapshot for replay.
const outstanding=new Set<string>()
async function commit(snapshot:Room):Promise<void> {
  if(!changedElsewhere){
    const payload=JSON.stringify(snapshot)
    const prior=uncertain
    const writeId=prior?.payload===payload ? prior.id : sessionId()
    const result=await orca.plugin.request('room.commit',{expected:revision,room:snapshot,writeId}).catch(async error=>{
      // A lost acknowledgement isn't a conflict. Confirm only our exact write.
      uncertain={id:writeId,payload}
      outstanding.add(writeId)
      const saved=await orca.storage.get(key) as {revision?:string}|null
      if(saved?.revision===writeId) return {revision:writeId}
      throw error
    })
    if('revision' in result){
      uncertain=undefined
      outstanding.clear()
      revision=result.revision
      return
    }
    // Edits made after a timeout need their own ID. Advance only past our
    // own confirmed write, keeping the worker's revision check on the retry.
    if(outstanding.size){
      const saved=await orca.storage.get(key) as {revision?:string}|null
      if(saved?.revision && saved.revision!==writeId && outstanding.has(saved.revision)){
        revision=saved.revision
        outstanding.clear()
        return await commit(snapshot)
      }
    }
    changedElsewhere=true
    active?.invalidate()
    notice()
  }
  throw new HistoryError(conflictMessage)
}

function save() {
  // Notes and late usage updates must not persist a rejected host message.
  if(savingPost){saveAfterPost=true;return}
  // A late usage report must not race a direct archive or rename commit.
  // Snapshot only after the new state and revision are both installed.
  if(archiving){deferredSave=room;return}
  clearTimeout(notesTimer)
  notesTimer=undefined
  queueSave()
}

function queueSave(){
  const snapshot = structuredClone(room)
  writing = writing.then(async()=>{await commit(snapshot);saveState(false);return true})
    .catch(() => {saveState(true);return false})
}

function finishArchive(){
  archiving=false
  const pending=deferredSave
  deferredSave=undefined
  if(pending===room && !changedElsewhere) save()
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
  updateSend()
  el('replyBar').hidden = i === undefined
  if (i !== undefined) el('replyLabel').textContent = '↩ ' + byline(room.messages[i]) + ' · ' + room.messages[i].text
  topic.focus()
}

function clearReply() {
  replyTo = undefined
  el('replyBar').hidden = true
  target.value = ''
  updateSend()
}

function setFreshTopic(enabled: boolean) {
  freshTopic = enabled
  if (enabled) {
    clearReply()
    select('topicFormat').value = room.format ?? 'debate'
  }
  el('topicBar').hidden = !enabled
  btn('newTopic').setAttribute('aria-pressed', String(enabled))
  updateContinue()
  updates.sync()
}

function updateContinue(advisors=eligible(room.people,access.value)){
  const {action,canRun}=debateRecovery(room,advisors)
  btn('again').lastChild!.textContent=action==='resumeViews'?'Resume views':action==='challenges'?'Run missing challenges':'Continue'
  btn('again').disabled=syncing || freshTopic || !canRun
}

function messageBody(m:Message){
  if(m.error && m.text.startsWith('The worker did not answer.')) return paragraph('Orca did not return a reply for this request.')
  const {text,lead}=focusLayout(m,room.focus)
  const body=paragraph(text.slice(lead??0),m.by!=='you' && !m.error)
  if(lead){
    const first=document.createElement('strong')
    first.append(...Array.from(paragraph(text.slice(0,lead),true).childNodes))
    body.prepend(first)
  }
  return body
}

function appendMessages(){
  const layout=topicLayout(room.messages)
  for(let i=log.childElementCount;i<room.messages.length;i++)
    log.append(bubble(room.messages[i],i,layout[i]))
}

function bubble(m: Message, i: number, {newTopic,replyTo:parent}:ReturnType<typeof topicLayout>[number]) {
  const article = document.createElement('article')
  const id = m.by
  const identity = chatIdentity(id,m.model)
  article.className = identity + (m.summary ? ' summary' : '') + (m.error ? ' error' : '')
  if (newTopic) {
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
    badge.textContent = m.earlierReview?'Earlier review':'Chair'
    head.append(label, badge)
  } else if (id !== 'you') {
    const speaker = action(byline(m), () => { focused = id; show('thread') }, identity)
    speaker.append(byline(m))
    if (identity!==id) speaker.title = byline(m)+' via '+names[id]+' · '+m.model
    speaker.className = 'speaker'
    head.append(speaker)
  }
  if (parent !== undefined) {
    const quote = action('↩ ' + byline(room.messages[parent]), () => jump(parent))
    quote.className = 'quote'
    quote.title = room.messages[parent].text.slice(0, 180)
    head.append(quote)
  }
  if (m.searched || (m.summary && !m.earlierReview) || m.visual) {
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
      if(archiving) return
      room.pins = room.pins.includes(i) ? room.pins.filter(n => n !== i) : [...room.pins, i]
      pin.setAttribute('aria-pressed', String(room.pins.includes(i)))
      pinCount()
      save()
      details()
    }, 'pin')
    pin.setAttribute('aria-pressed', String(room.pins.includes(i)))
    if (id !== 'chair') actions.append(action('Reply to ' + byline(m), () => respond(id, i), 'reply'))
    const play=action('Read aloud',()=>void voice.read(play,m.text),'audioIcon')
    actions.append(play)
    actions.append(pin)
  }
  actions.append(action('Copy message',()=>void copy(article.querySelector('p')!.innerText),'copyIcon'))
  article.append(head, messageBody(m))
  return article
}

function show(next?: Pane) {
  if(next && narrow.matches && voice.guardRecording()) return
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
    const layout=topicLayout(room.messages)
    room.messages.forEach((m, i) => {
      const parent=layout[i].replyTo
      if (m.by === focused || (parent !== undefined && room.messages[parent]?.by === focused)) thread.append(excerpt(i))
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

const unavailable = {unknown:'Login check unavailable',signin:'Sign in via Orca',missing:'CLI not installed',profile:'Check account',incompatible:'Check CLI version'}
const linked = (id:Agent)=>apiAgent(id) && !!roster.viaOpenCode?.includes(id)
const requiresFull = (id:Agent,models:Models)=>cliNeedsFull(id,models[id]) || linked(id)
const needsFull = (id:Agent)=>requiresFull(id,room.models)

let accountGeneration = 0
function accountSetup(id:Agent, newMeeting:boolean) {
  if (syncing || active || voice.guardRecording()) return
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
    open.hidden=state==='incompatible'
    instructions.textContent = state==='unknown' ? 'Could not verify the Z.AI login in OpenCode. Check the connection and refresh People.'
      : state==='incompatible' ? roster.codexIssue ?? 'Update Codex CLI and check again.'
      : state==='profile' ? path+' Check the selected local account. Nexus could not match this profile.'
      : state==='missing' ? (id==='glm' ? 'GLM Coding Plan uses OpenCode. Install OpenCode and connect Z.AI Coding Plan there.' :
        'Install the '+names[id]+' CLI on this computer, then check again.')
      : id==='glm' ? 'OpenCode is installed. Connect Z.AI Coding Plan in OpenCode, then check again.'
      : apiAgent(id) ? (roster.usageOnly?.includes(id) ?
        'Orca tracks usage for '+names[id]+'. That connection only provides usage information. ' : '')+
        'If you already use '+names[id]+' in OpenCode, Nexus can use that login with Full tools.'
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
    status.textContent = roster.states[id]==='incompatible' ? 'After updating, choose Check again.'
      : !roster.synced ? 'Orca could not confirm your accounts. Try again when Orca is available.'
      : roster.states[id]==='unknown' ? 'Login check unavailable. Try again in a moment.'
      : apiAgent(id) ? 'No reusable chat login found. You can connect a separate key for Nexus.'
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
  status.textContent = ['incompatible','unknown'].includes(roster.states[id]) ? '' : 'After signing in, return here and choose Check again.'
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
    const [result,chair]=await Promise.all([orca.plugin.request('room.roster',undefined,{timeoutMs:12000}),
      orca.plugin.request('room.chairSetup',{action:'status'},{timeoutMs:12000}).catch(()=>null)])
    if (active) return false
    useRoster(result)
    if(chair && !('error' in chair)){refreshChairSetup(chair);applyChair(chair)}
    recipients()
    views()
    return !!chair && !('error' in chair)
  } catch {
    roster.synced = false
    if(roster.states.glm==='ready' || roster.states.glm==='signin'){
      roster.states.glm='unknown'
      useRoster(roster)
      recipients()
    }
    return false
  } finally {
    syncing = false
    controls()
    drawPicker(true)
    setupState()
  }
}

function eligible(people:Agent[], mode:string, models=room.models) {
  return people.filter(id=>available.includes(id) && (!requiresFull(id,models) || mode === 'full'))
}

function chooseModel(id:Agent, newMeeting:boolean, preset?:string) {
  if(voice.guardRecording()) return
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
    list.filter(id=>!available.includes(id)).map(id=>display(id)+' · Unavailable, seat kept. Refresh after reconnecting.').join(' '),
    restricted.length ? 'Full tools only · '+restricted.map(display).join(', ')+'. These advisors can read files.' : '',
    textOnly.length ? 'Text and page excerpts only · '+textOnly.map(display).join(', ')+'.' : '',
    list.includes('glm') ? 'GLM uses the Z.AI Coding Plan login in OpenCode.' : '',
    list.includes('devin') ? 'Devin skips workspace trust only in a fresh, empty temporary folder.' : '',
    list.filter(id=>id==='kimi'||id==='devin').map(id=>names[id]+' passes text in local process arguments.').join(' '),
  ].filter(Boolean).join('\n')
  for(const id of list.filter(id=>!available.includes(id))){
    const remove=action('Remove '+display(id)+' from '+(newMeeting?'draft':'meeting'),()=>{
      if(!active && !syncing && !archiving && !voice.guardRecording())
        updatePeople(list.filter(other=>other!==id),newMeeting)
    })
    remove.disabled=!!active || syncing || archiving
    info.append(' ',remove)
  }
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
    if (state==='unknown' || state==='signin' || state==='missing' || state==='profile' || state==='incompatible') {
      sub.textContent = state==='missing' && id==='glm' ? 'Needs OpenCode' : state==='signin' && id==='glm' ? 'Link Z.AI in OpenCode' : unavailable[state]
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
  const label = target.selectedOptions[0]?.textContent
  target.replaceChildren(new Option('Everyone', ''))
  for (const id of room.people) {
    const option=new Option(seatName(id)+(available.includes(id)?'':' · unavailable'),id)
    option.disabled=!available.includes(id)
    target.add(option)
  }
  if (!previous) return
  if (!room.people.some(id => id === previous)) {
    // Preserve the intended audience until the host explicitly changes it.
    const unavailable = new Option((label || previous).replace(/ · unavailable$/,'')+' · unavailable',previous)
    unavailable.disabled = true
    target.add(unavailable)
  }
  target.value = previous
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
  btn('setupPhone').disabled=!!area('question').value || voice.listening==='question'
  btn('setupHistory').disabled=voice.listening==='question'
  btn('start').disabled = voice.listening==='question' || syncing || !ready || !area('question').value.trim()
  el('startHint').textContent = !ready ? 'Choose at least two available participants for this mode.'
    : select('newAccess').value === 'full' ? fullWarning
    : 'Each participant uses its own account and usage limits.'
}

function applyChair(state:ChairSetup) {
  el('chairHealth').textContent=''
  chairman = state
  room.chairId = state.step === 'linked' && state.enabled ? state.bot.id : ''
  room.autoChair = state.step === 'linked' && state.enabled && state.automatic
}

let checkingChair=false
async function verifyChair(){
  if(checkingChair || active || chairman.step!=='linked' || !chairman.enabled) return
  const selection=chairman
  const result=el('chairHealth')
  checkingChair=true
  chairControls()
  result.classList.remove('ready')
  result.textContent='Checking the Home Chat…'
  try{
    const status=await orca.plugin.request('room.chairStatus',{botId:selection.bot.id},{timeoutMs:35000})
    if(chairman!==selection || active) return
    if(status.ready) chairman={...selection,available:true}
    result.classList.toggle('ready',status.ready)
    result.textContent=status.message+' No prompt sent.'
  }catch{
    if(chairman===selection) result.textContent='Connection check failed. No prompt sent.'
  }finally{
    checkingChair=false
    controls()
  }
}

function chairControls() {
  const linked = chairman.step === 'linked' ? chairman : undefined
  const pending = chairman.step === 'pending'
  el('chairTitle').textContent = linked ? 'Chairman · ' + linked.bot.name : 'Chairman'
  btn('manageChair').textContent = linked ? 'Manage' : pending ? 'Finish setup' : 'Set up'
  btn('manageChair').disabled = !!active || syncing
  btn('checkChair').hidden=!linked?.enabled
  btn('checkChair').disabled=!!active || syncing || checkingChair
  if(active) el('chairHealth').textContent=''
  el('chairHint').textContent = !linked ? pending ? 'Waiting for your new Orca bot.' : 'Optional · Set up a dedicated Orca bot once for all meetings.'
    : !linked.enabled ? 'Off' : !linked.available ? 'Unavailable · Check the bot in Orca, then retry in Manage.'
    : linked.automatic ? 'Automatic · Guides discussion and closes with a recommendation or a question for you.' : 'On request · Ask for guidance or a recommendation.'
}

function newMeeting() {
  automaticSetup=false
  if (active || archiving || voice.guardRecording()) return
  if(topic.value.trim()){
    notice('Send or clear your unsent draft before starting a new meeting.')
    topic.focus()
    return
  }
  draft = [...room.people]
  draftModels = {...room.models}
  draftPreferences = {...room.preferences}
  area('question').value = ''
  select('newAccess').value = room.web ? 'web' : 'chat'
  select('newFormat').value = room.format ?? 'debate'
  select('newFocus').value = defaultFocus
  library.reset()
  el('replace').hidden = !room.messages.length && !room.notes
  drawPicker(true)
  setupState()
  dialog.showModal()
  dialog.scrollTop = 0
  area('question').focus()
}

function lineup() {
  const chair = selectedChair()
  const members = room.people.map(id=>({label:seatName(id)+(available.includes(id)?'':' · unavailable'),identity:chatIdentity(id,room.models[id])}))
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

const reviewExecution=executionPanel({
  room:()=>room,version:()=>({revision,session:room.sessionId??null}),
  saved:currentSaved,
  problem:()=>changedElsewhere?conflictMessage:unsaved?'Unsaved changes. Close and retry save first.':
    active || savingPost || syncing || archiving || startingMeeting?'Wait for the meeting to finish saving.':
    topic.value || freshTopic || replyTo!==undefined?'Send or clear your unsent Chat draft first.':'',
  async mark(){
    await changeStatus('ready',true)
    return await writing && room.state==='ready'
  }
})

async function changeStatus(value:string,markOnly=false) {
  if (!validState(value) || active || archiving) return
  if(value==='ready' && !markOnly){
    controls()
    if(!voice.guardRecording()) reviewExecution()
    return
  }
  if (value==='archived') {
    if(voice.guardRecording()){controls();return}
    archiving = true
    controls()
    try {
      if(!await preserveMeeting()) throw new HistoryError(conflictMessage)
      await commit({...room,state:'archived'})
      room.state='archived'
    } catch {
      notice('Could not save the archive. Your meeting is still open.')
      return
    } finally {finishArchive();controls()}
  } else {
    room.state = value
    save()
  }
  status.textContent = ''
  if(value!=='archived') controls()
  details()
}

function controls() {
  notifyActivity()
  library.sync()
  const busy = Boolean(active)
  const state = meetingState(room)
  const archived = state==='archived' || archiving
  select('meetingFocus').value=room.focus??defaultFocus
  select('meetingFocus').disabled=archived
  showStatus(room,state,busy || archiving)
  area('notes').readOnly = archived || startingMeeting
  const full = room.messages.length >= capacity
  const advisors=eligible(room.people,access.value)
  const ready=!syncing && advisors.length>=2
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
  updateContinue(advisors)
  const chair = selectedChair()
  chairControls()
  btn('guide').hidden = !chair
  const retry=chairRetry(room,chair)
  el('guideLabel').textContent = chair ? (retry?.check?'Check late reply from ':retry?'Retry ':'Ask ') + chair.name : 'Ask chair'
  btn('guide').onclick=()=>run(retry?'retryChair':'guide')
  const why=archived?'Reopen this meeting first.':busy?'Wait for the current discussion.':full?'Meeting full. Export the transcript.':
    room.chairId && !chair?'Chair unavailable. Check Chairman in People.':
    !room.chairId && !eligible(room.people,'chat').length?'Invite a chat advisor in People.':
    !topicMessages(room.messages).some(m=>m.by!=='you' && !m.error)?'An advisor or chair reply is needed first.':''
  btn('createPlan').disabled = btn('recap').disabled = !!why
  btn('recap').setAttribute('aria-description',why)
  btn('createPlan').setAttribute('aria-description',why)
  btn('createPlan').title=btn('recap').title=why || (chair?'Summarize with '+chair.name:'Summarize')
  const result=planResult(room)
  if(!why && result && !isCurrentBrief(room,result))
    el('retries').append(action('Refresh brief',()=>run('summary')))
  el('planReason').textContent=why
  el('planReason').hidden=!why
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
  btn('resume').hidden = !active?.paused
  const noSpace=room.messages.length+2>capacity
  topic.placeholder = archived ? 'Change the status to reopen this meeting.' : noSpace ? 'Export and start a new meeting.' :
    !busy && pendingQuestion(room) ? 'Answer the open question…' :
    busy ? 'Jump in or @mention someone…' : 'Message the room or @mention someone…'
  updateSend()
  access.disabled = busy || full || archived
  el('privacy').textContent = archived ? 'Archived locally · View saved copies in Plan.'
    : noSpace ? 'Meeting full. Copy or clear your draft before starting fresh.'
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
    appendMessages()
    if (findText.value) searchChat(0,false)
    save()
    details()
  }
  controls()
  if (follow) feed.scrollTop = feed.scrollHeight
  checkScroll()
}

async function measured<T extends {error:string}|{text:string;meter?:Meter}>(name:string,model:string,invoke:()=>Promise<T>):Promise<T>{
  const targetRoom=room
  const done=record(room.usage??=[],name,model)
  library.usage()
  save()
  try{
    const response=await invoke()
    done('error' in response,'meter' in response?response.meter:undefined)
    return response
  } catch(error){done(true);throw error}
  finally{
    if(targetRoom===room){
      library.usage()
      save()
    }
  }
}
function requestChair(bot:Bot,request:ChairRequest,signal:AbortSignal) {
  // Legacy meetings can predate focus settings. Keep the bridge payload JSON-safe.
  const payload={...request,focus:request.focus??defaultFocus}
  if(request.check) return orca.plugin.request('room.chair',payload,{signal,timeoutMs:35000})
    .catch(()=>({error:'Could not check the late reply.',check:request.check}))
  return measured(bot.name+' · Chair',bot.agent,()=>orca.plugin.request('room.chair',payload,{signal,timeoutMs:115000}))
    .catch(cause=>({error:requestFailure(cause).error+' Check the chair’s Home Chat before retrying.'}))
}

async function callChair(bot:Bot, request:ChairRequest, controller:Discussion) {
  const summary=request.purpose==='summary'
  const previous=lastChairTurn(room)
  const synthesis=request.purpose==='moderate' && previous?.phase==='synthesis'
  // A recovered answer was written against the original evidence.
  const earlierReview=request.check && previous && room.messages.slice(room.messages.indexOf(previous)+1).some(m=>!m.error)
  status.textContent = bot.name + (summary ? ' is preparing a recommendation…' : ' is reviewing the discussion…')
  controls()
  const answer = await controller.request(()=>requestChair(bot,request,controller.signal))
    .catch(()=>({error:'The chair did not respond. Check its Home Chat before trying again.'}))
  if (controller.signal.aborted || active !== controller) return
  if('error' in answer && request.check && 'check' in answer && answer.check){
    notice(answer.error)
    return 'pending'
  }
  if(request.check && previous?.chairRetry){
    previous.retryClosed=true
    delete previous.chairRetry.check
  }
  if ('error' in answer) room.messages.push({...chairFailure(bot,request.purpose,answer),...(synthesis?{phase:'synthesis'}:{})})
  else {
    const {text,outcome,action} = chairResult(answer.text)
    if (!text || (request.purpose==='moderate' && action==='redirect')){
      const failure=lastChairTurn(room)
      if(failure?.chairRetry){failure.retryClosed=true;save()}
    } else room.messages.push({by:'chair',chairName:answer.name,text,outcome,
      ...(earlierReview?{earlierReview:true}:{}),
      ...(synthesis?{phase:'synthesis'}:{}),
      ...(request.purpose==='mention'?{replyTo:room.messages.map(m=>m.by).lastIndexOf('you')}:{}),
      summary:outcome==='decided' || (summary && outcome==='open'),at:Date.now()})
  }
  refresh()
}

function changeFocus(mode:FocusMode) {
  const follow=feed.scrollHeight-feed.clientHeight-feed.scrollTop<80
  room.focus=mode
  room.messages.forEach((m,i)=>log.children[i]?.querySelector('p')?.replaceWith(messageBody(m)))
  if(follow) feed.scrollTop=feed.scrollHeight
  save()
  controls()
  notice('Focus Mode · '+focusLabels[mode]+(active?' · Applies next round':''))
}

function missingRecipient() {
  return !!target.value && !room.people.some(id=>id===target.value && available.includes(id))
}
function updateSend() {
  updates.sync()
  // A reply can fill the room mid-draft. Keep the recording accessible and
  // the text selectable, but prevent a new recording or send once full.
  const blocked=meetingState(room)==='archived' || room.messages.length+2>capacity
  const locked=archiving || (blocked && voice.listening!=='topic')
  topic.disabled=archiving || (locked && !topic.value)
  btn('dictate').disabled=locked
  const missing=missingRecipient()
  el('recipientWarning').hidden=!missing
  btn('send').disabled = voice.listening==='topic' || missing || savingPost || syncing || topic.disabled || blocked || !topic.value.trim() ||
    (!focusCommand(topic.value) && !asksChair(topic.value) && eligible(room.people,access.value).length < 2)
}

type RunMode = 'send' | 'again' | 'summary' | 'guide' | 'retryChair'
// The phone waits only for the local save, independent of provider latency.
function run(mode:RunMode, retry?:Agent, mobileText?:string, firstAt?:number) {
  if(changedElsewhere){notice();return}
  if(unsaved && !savingPost){notice('Retry the local save before sending.');return 'save'}
  if (savingPost || syncing || archiving || meetingState(room)==='archived') return
  const mobile = mobileText!==undefined
  if(!mobile && mode==='send' && (voice.listening || missingRecipient())) return
  if(mobile && document.querySelector('dialog[open]')) return 'dialog'
  if (mobile && (mode!=='send' || access.value==='full')) return
  const input = mobileText ?? topic.value
  const modeChange=mode==='send' && room.messages.length ? focusCommand(input) : undefined
  if(modeChange){
    if(!mobile){topic.value='';topic.style.height=''}
    changeFocus(modeChange)
    return true
  }
  const recipient = mobile ? '' : target.value
  const reply = mobile ? undefined : replyTo
  const fresh = !mobile && freshTopic
  const summary = mode === 'summary'
  const chair = selectedChair()
  const direct = mode === 'send' && mentionsChair(input,chairName())
  if (direct && !chair) { notice('Your chairman is unavailable. Check Chairman in People.'); return }
  const chairOnly:ChairRequest|undefined = mode==='retryChair' ? chairRetry(room,chair)
    : mode==='guide' || (summary && !retry && !!room.chairId)
      ? {botId:room.chairId,purpose:summary?'summary':'guide',focus:room.focus,discussion:chairDiscussion(room.messages)} : undefined
  if(mode==='retryChair' && !chairOnly) return
  const request=resolveTargets(mode==='send'?input:'',room.people,room.models)
  if(request.issue){
    if(!mobile) notice(mentionError[request.issue])
    return request.issue
  }
  const addRecipient=mode==='send' && recipient && !request.targets.includes(recipient as Agent)
  const targeted=retry?[retry]:addRecipient?[recipient as Agent,...request.targets]:request.targets
  // Full tools belongs to one discussion. Validate against the access that
  // will remain after interrupting it, before aborting or committing a draft.
  if(targeted.some(id=>!available.includes(id))){
    notice('An invited advisor is unavailable. Reconnect in People before retrying.')
    return 'advisors'
  }
  const interruptFull=mode==='send' && !!active && access.value==='full'
  const nextAccess=summary?'chat':interruptFull?(room.web?'web':'chat'):access.value
  if (!chairOnly && nextAccess!=='full') {
    const blocked = targeted.find(needsFull)
    if (blocked) {
      notice(seatName(blocked)+' requires Full tools because it can read files.'+
        (interruptFull?' Stop this discussion and select Full tools again to send your draft.':''))
      return
    }
  }
  if (room.messages.length >= capacity || (chairOnly && !chair)) return
  const eligibleNow=eligible(room.people,nextAccess)
  const recovery=mode==='again' && !retry ? debateRecovery(room,eligibleNow) : undefined
  if(recovery){
    const interrupted=room.messages[recovery.hostIndex]?.interrupted
    if(recovery.incomplete && !interrupted?.length){
      notice('Retry the unavailable opening before continuing the debate.')
      return 'advisors'
    }
    const original=room.messages[recovery.hostIndex]
    if(original===room.messages.at(-1) && original?.dispatch){
      if(original.dispatch.directChair && original.dispatch.directChair!==chair?.id){
        notice('The addressed chairman is unavailable. Check Chairman in People.')
        return 'advisors'
      }
      if(original.dispatch.debate && eligibleNow.filter(id=>original.dispatch!.people.includes(id)).length<2){
        notice('Reconnect at least two of the original advisors before continuing this debate.')
        return 'advisors'
      }
    }
    if(interrupted?.length && recovery.action==='continue'){
      notice('Reconnect an interrupted advisor or check tool access in People.')
      return 'advisors'
    }
  }
  const ready=eligibleNow.length
  if(!chairOnly && !direct && ready<(summary || retry || (recovery && recovery.action!=='continue') ? 1 : 2)){
    if(interruptFull) notice('Full tools ends with this discussion. Stop and choose Full tools again, or invite two chat advisors.')
    else if(summary) notice('Invite a chat advisor or enable the chairman to summarize this discussion.')
    return
  }
  let debate = false
  if (mode === 'send') {
    if(room.messages.length+1+Math.max(1,targeted.length+Number(direct))>capacity){
      if(!mobile) notice('There isn’t room for everyone you mentioned. Choose fewer names or start a new meeting.')
      return 'capacity'
    }
    if (topic.disabled || !input.trim()) return
    const format = fresh ? select('topicFormat').value : room.format ?? 'debate'
    const text = input.trim()
    const boundary = fresh || startsTopic(text,chairName()) || (room.messages.length > 0 && reply === undefined && startsAudit(text))
    debate = format==='debate' && (boundary || !room.messages.length) && !direct && !targeted.length
    if (debate && room.messages.length+1+ready*2+Number(!!chair && room.autoChair)>capacity) {
      notice('Not enough space for a full debate. Start a new meeting or choose Open chat.')
      return 'capacity'
    }
    const priorState=room.state, priorFormat=room.format, priorWrite=writing
    if (fresh) room.format = format==='chat'?'chat':'debate'
    if (active) {
      active.invalidate()
      access.value=nextAccess
    }
    const prefix = addRecipient ? '@' + seatName(recipient as Agent) + ' ' : ''
    const start=topicLayout(room.messages).at(-1)?.start ?? 0
    delete room.state
    room.messages.push({ by: 'you', text: prefix + text, newTopic:boundary,
      dispatch:{debate,people:eligible(room.people,nextAccess),...(direct ? {directChair:chair!.id} : {})},
      at: firstAt ?? Date.now(), ...(!boundary && reply !== undefined && reply>=start ? { replyTo:reply } : {}) })
    refresh(!mobile)
    savingPost=true
    // A phone save owns its own text. Locking the desktop draft cancels its recorder.
    if(!mobile) topic.readOnly=true
    updateSend()
    writing=writing.then(ok=>{
      savingPost=false
      if(!mobile) topic.readOnly=false
      if(!ok){
        // Keep the draft for a deliberate retry. Otherwise the next save
        // could include both the failed post and its replacement.
        writing=priorWrite
        saveState(false)
        room.messages.pop()
        room.pins=room.pins.filter(i=>i<room.messages.length)
        if(priorState) room.state=priorState
        else delete room.state
        if(priorFormat) room.format=priorFormat
        else delete room.format
        log.lastElementChild?.remove()
        if(replyTo!==undefined && replyTo>=room.messages.length) clearReply()
        if(findText.value) searchChat(0,false)
        details()
      } else if(!mobile && topic.value===input){
        setFreshTopic(false)
        clearReply()
        topic.value=''
        topic.style.height=''
      }
      if(saveAfterPost){
        saveAfterPost=false
        if(ok || !startingMeeting) save()
      }
      updateSend()
      return ok
    })
  } else if (active) return
  else if (mode==='again' && !retry && room.state) { delete room.state; save() }
  const job:Job = { people:room.people.filter(id=>available.includes(id)), viaOpenCode:roster.viaOpenCode, summary, continuing:mode==='again', retry, chair, debate,
    full:!mobile && access.value==='full' && !summary }
  const reviewSite = !chairOnly && !summary && (!direct || targeted.length>0) && (room.web || job.full)
  const project=library.context()
  if(project){
    job.project=project
    if(chairOnly) chairOnly.project=project
  }
  void followUp(job,chairOnly,reviewSite ? website(room.messages) : undefined,mode==='send'?writing:undefined)
  return true
}

async function followUp(job:Job,chairOnly?:ChairRequest,url?:string,committed?:Promise<boolean>) {
  const {summary,retry,chair} = job
  notice()
  const projectId=room.projectId
  const controller:Discussion = new Discussion(projectId && job.project ? async()=>{
    const current=await library.currentContext(projectId,job.project)
    if(current && room.projectId===projectId && library.context()===job.project) return true
    if(active===controller && !controller.signal.aborted)
      notice(room.projectId!==projectId || library.context()!==job.project
        ? 'Project memory changed here. Discussion stopped. Continue to use the current context.' : projectConflict)
    return false
  }:undefined)
  active = controller
  notifyActivity()
  const before = room.messages.length
  let saveFailed=false
  let outcome
  let page
  try {
    if(!committed){
      if(!await currentSaved().catch(()=>false)){
        saveFailed=true
        notice('Could not confirm the saved meeting. Retry the local save or export your work.')
        return
      }
      if(active!==controller || controller.signal.aborted) return
    } else {
      controls()
      if(!await committed){
        saveFailed=true
        if(active===controller) notice('Message could not be saved. No requests sent. Export the discussion before closing.')
        return
      }
      if(active!==controller || controller.signal.aborted) return
    }
    if (chairOnly && chair) {
      outcome=await callChair(chair,chairOnly,controller)
      return
    }
    if (url) {
      status.textContent = 'Capturing desktop and phone views…'
      controls()
      page = await controller.request(()=>orca.plugin.request('room.page', { url }, { signal: controller.signal, timeoutMs: 36000 })).catch(() => null)
      if (controller.signal.aborted) return
      notice(page ? new URL(page.url).hostname + (page.capture ? ' · Desktop and phone views captured' : ' · Text only. Could not capture the layout.')
        : 'Could not read this page directly. Participants can still use web search.')
    }
    outcome = await discuss(room, { ...job, page }, controller.signal,
      (turn, signal, completed) => controller.request(()=>measured(seatName(turn.agent),turn.model??'',
        ()=>orca.plugin.request('room.reply', turn, { signal, timeoutMs: 115000 })),completed),
      s => {
        if (active !== controller) return
        const speakers = s.thinking.map(seatName).join(', ')
        status.textContent = s.phase==='opening' || s.phase==='challenge'
          ? (s.phase==='opening' ? 'Independent views' : 'Challenges')+' · '+s.completed+' of '+(s.thinking.length+(s.completed??0))+' received'
          : s.moderating ? s.moderating + ' is reviewing the discussion…'
          : !speakers ? '' : summary ? speakers + ' is summarizing…'
          : speakers + (s.thinking.length === 1 ? ' is thinking…' : ' are thinking…')
        refresh()
      }, (request,signal) => controller.request(()=>requestChair(chair!,request,signal)))
  } finally {
    if (page?.capture) void orca.plugin.request('room.release',{capture:page.capture}).catch(() => {})
    if (active === controller) {
      if(outcome==='retryPassed' || (job.continuing && !retry) || controller.signal.aborted ||
          room.messages.slice(before).some(m=>m.passedChallenge)) save()
      if(outcome==='incomplete') notice('Challenges require two independent views. Retry a failed advisor or ask a new question. No chair request sent.')
      if (job.full) access.value = room.web ? 'web' : 'chat'
      if((retry || job.continuing) && outcome!=='incomplete' && room.messages.length>before && room.messages.at(-1)?.phase)
        notice(debateRecovery(room,eligible(room.people,access.value)).missing.length?'Run missing challenges, then choose Summarize for a new brief.':'Choose Summarize to refresh the brief with the new evidence.')
      const last = room.messages.at(-1)
      if (room.messages.length>before && last?.by==='chair' && !last.earlierReview && last.outcome && last.outcome!=='open' && room.state) {
        delete room.state
        save()
        details()
      }
      // Show the reply immediately, but keep Retry and the phone's idle state
      // behind the final write so a reload at completion sees the same turn.
      if(!saveFailed){
        refresh()
        const timer=setTimeout(()=>{if(active===controller) status.textContent='Saving meeting…'},300)
        if(!await writing) saveState(true)
        clearTimeout(timer)
      }
      if(active===controller){
        active=undefined
        status.textContent = unsaved ? 'Unsaved · Retry save or export' : saveFailed ? 'Not sent · Save failed' : controller.signal.aborted ? 'Stopped · Reply to continue'
          : outcome==='pending' ? '' : room.messages.length === before ? (retry ? seatName(retry) + ' had nothing to add.' : 'Nobody had anything to add.')
          : outcome === 'paused' ? 'Paused · Choose Continue for more discussion' : ''
        refresh()
      }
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

function beginMeeting(people:Agent[],models:Models,preferences:Preferences,mode:string,format:string,focus:string=defaultFocus,projectId?:string) {
  voice.reset()
  room = { ...room, messages: [], notes: '', pins: [], people:[...people], models, preferences, web:mode!=='chat',
    format:format==='chat'?'chat':'debate',focus:isFocusMode(focus)?focus:defaultFocus }
  delete room.state
  delete room.name
  delete room.archiveSource
  delete room.usage
  if(projectId) room.projectId=projectId
  else delete room.projectId
  room.sessionId=sessionId()
  status.textContent = ''
  setFreshTopic(false)
  access.value = mode
  area('notes').value = ''
  if(dialog.open) dialog.close()
  toggleSearch(false)
  log.replaceChildren()
  show()
  clearReply()
  recipients()
  controls()
}

// Keep the previous panel intact if the first post of a replacement fails.
// The desktop setup dialog still owns the proposed question and settings.
async function sendOpening(previous:Room, mobileText?:string, firstAt?:number){
  startingMeeting=true
  try{
    const accepted=run('send',undefined,mobileText,firstAt)===true
    if(accepted && await writing) return
    room=previous
    log.replaceChildren()
    appendMessages()
    area('notes').value=room.notes
    topic.value=''
    access.value=room.web?'web':'chat'
    recipients()
    details()
    refresh(true)
    return changedElsewhere?'changed':accepted?'save':'unavailable'
  } finally {
    startingMeeting=false
    controls()
  }
}

async function currentSaved(){
  flushNotes()
  if(!await writing) throw new HistoryError('Unsaved meeting. Retry save or export before continuing.')
  const saved=await orca.storage.get(key) as (Room & {revision?:string})|null
  if(changedElsewhere || (saved?.revision ?? saved?.sessionId ?? null)!==revision){
    changedElsewhere=true
    notice()
    return false
  }
  return !saved || (saved.sessionId===room.sessionId && saved.name===room.name && JSON.stringify(saved.messages??[])===JSON.stringify(room.messages) &&
      (saved.notes ?? '')===room.notes && JSON.stringify(saved.pins ?? [])===JSON.stringify(room.pins))
}

async function preserveMeeting(){
  if(!await currentSaved()) return false
  if((room.messages.length || room.notes) && meetingState(room)!=='archived') await archive(room)
  return true
}

function historyDialog(){
  if(voice.guardRecording()) return
  const current=room
  function check(){
    if(active || syncing || archiving || room!==current) throw new HistoryError('Wait for the current discussion to finish, then try again.')
    if(topic.value || freshTopic || replyTo!==undefined || (dialog.open && area('question').value))
      throw new HistoryError('Keep or clear your unsent draft before changing meetings.')
  }
  void openHistory(current,{
    async rename(name){
      if(current!==room || archiving || active) throw new HistoryError('Wait for the current meeting to finish.')
      archiving=true
      try{
        if(!await currentSaved()) throw new HistoryError('Meeting changed in another panel. Reopen Nexus first.')
        await commit({...room,name})
        room.name=name
      }finally{finishArchive();controls()}
    },
    async reopen(snapshot){
      check()
      const restored=restore(structuredClone(snapshot),available)
      restored.sessionId=sessionId()
      delete restored.projectId
      if(restored.state==='archived') delete restored.state
      restored.chairId=room.chairId
      restored.autoChair=room.autoChair
      archiving=true
      controls()
      try{
        if(!await preserveMeeting()) throw new HistoryError('Meeting changed in another panel. Reopen Nexus first.')
        await commit(restored)
        voice.reset()
        room=restored
        status.textContent=''
        dialog.close()
        toggleSearch(false)
        log.replaceChildren()
        area('notes').value=room.notes
        access.value=room.web?'web':'chat'
        setFreshTopic(false)
        show()
        clearReply()
        recipients()
        views()
        appendMessages()
        notice('Reopened a copy. No requests sent. Review People before continuing.')
      } finally {finishArchive();refresh(true)}
    },
    insert(reference){
      check()
      if(!dialog.open) newMeeting()
      const question=area('question')
      question.value=reference+'\n\n'
      question.dispatchEvent(new Event('input',{bubbles:true}))
      question.focus()
      question.setSelectionRange(question.value.length,question.value.length)
      setupState()
    }
  })
}

let refreshChairSetup: (next:ChairSetup)=>void=()=>{}
let deferOnboarding=async()=>{}
let automaticSetup=false
async function startFromPhone(id:string,input:PhoneStart,firstAt:number,expires:number):Promise<PhoneIssue|undefined> {
  const {text,people,format,web}=input
  const busy=()=>active || syncing || voice.listening || topic.value || replyTo!==undefined || freshTopic ||
    document.querySelector('dialog[open]:not(#setup)') || (dialog.open && (!automaticSetup || room.messages.length || area('question').value))
  if(active || archiving || syncing || savingPost) return 'busy'
  if(topic.value || replyTo!==undefined || freshTopic || voice.listening || (dialog.open && area('question').value)) return 'draft'
  const priorChair=selectedChair()?.id
  await deferOnboarding()
  if(document.querySelector('dialog[open]:not(#setup)') || (dialog.open && !automaticSetup)) return 'dialog'
  if(busy()) return 'draft'
  const startingRoom=room
  if(!await syncRoster()) return 'unavailable'
  if(busy() || archiving || savingPost || startingRoom!==room || Date.now()>=expires) return 'changed'
  if(priorChair!==selectedChair()?.id) return 'options'
  const models={...room.models,...input.models}
  const preferences={...room.preferences}
  for(const person of people) if(models[person]!==room.models[person]) delete preferences[person]
  if (people.length<2 || people.some(person=>!available.includes(person) || requiresFull(person,models))) return 'advisors'
  if (mentionsChair(text,chairName()) && !selectedChair()) return 'advisors'
  const {issue}=resolveTargets(text,people,models)
  if(issue) return issue
  const previous=room
  archiving=true
  controls()
  try {
    if(!await preserveMeeting()) return 'changed'
    if(!await orca.plugin.request('room.phoneConfirm',{id},{timeoutMs:3000})) return 'unavailable'
  } catch {
    notice('Could not save the current meeting. Phone start cancelled.')
    return 'archive'
  } finally {finishArchive();controls()}
  if (busy() || previous!==room || Date.now()>=expires) return 'changed'
  beginMeeting(people,models,preferences,web?'web':'chat',format,input.focus)
  return sendOpening(previous,text,firstAt)
}

async function controlMeeting(action:PhoneControl):Promise<PhoneIssue|undefined>{
  if(archiving || syncing || active?.signal.aborted) return 'busy'
  if(meetingState(room)==='archived') return 'changed'
  if(access.value==='full') return 'tools'
  if(action==='pause' || action==='resume'){
    if(!active || active.paused===(action==='pause')) return 'changed'
    if(action==='pause') active.pause()
    else active.resume()
    status.textContent=active.paused?'Paused · Replies on hold':'Discussion resumed…'
    controls()
    return
  }
  if(document.querySelector('dialog[open]')) return 'dialog'
  if(changedElsewhere) return 'changed'
  if(unsaved) return 'save'
  if(action==='brief' || action.startsWith('retryAdvisor:')){
    if(active || freshTopic || savingPost) return 'busy'
    if(action==='brief') return !btn('recap').disabled && run('summary')===true ? undefined : 'unavailable'
    const index=Number(action.slice('retryAdvisor:'.length))
    const turn=room.messages[index]
    const retry=retryTargets(room).find(t=>t.agent===turn?.by && room.messages.map(m=>m.by).lastIndexOf(t.agent)===index)
    if(!retry || !eligible([retry.agent],retry.summary?'chat':access.value).length) return 'changed'
    return run(retry.summary?'summary':'again',retry.agent)===true ? undefined : 'changed'
  }
  if(action==='retryChair' || action==='checkChair'){
    if(active || freshTopic) return 'busy'
    if(phoneActivity()!==action) return 'changed'
    return run('retryChair')===true?undefined:'changed'
  }
  if(action==='continue' || action==='resumeViews' || action==='challenges'){
    if(active || freshTopic) return 'busy'
    // A stale recovery tap must never turn into a new paid chat round.
    const recovery=debateRecovery(room,eligible(room.people,access.value))
    if(action!==recovery.action || !recovery.canRun) return 'changed'
    return run('again')===true?undefined:'advisors'
  }
  if(action!=='end') return 'changed'
  if(voice.listening || topic.value || freshTopic || replyTo!==undefined || document.querySelector('dialog[open]')) return 'draft'
  const previous=active
  const paused=previous?.paused
  previous?.pause()
  archiving=true
  controls()
  try {
    if(!await preserveMeeting()) return 'changed'
    await commit({...room,state:'archived'})
    active=undefined
    previous?.invalidate()
    room.state='archived'
    status.textContent=''
    details()
  } catch {return 'archive'}
  finally {
    if(active===previous && !paused) previous?.resume()
    finishArchive()
    controls()
  }
}

function bindMobile() {
  const phone = btn('phone')
  const bar = el('mobileBar')
  const toggle = btn('mobileToggle')
  const offer=btn('offerPhone')
  let ready=false
  const showOffer=()=>{offer.hidden=!ready || live || !room.messages.length || meetingState(room)==='archived'}
  const replies = el('mobileReply') as HTMLInputElement
  const enable=btn('enablePhone'), disable=btn('disablePhone')
  const workspace=select('phoneWorkspace')
  let enabled=false
  async function phoneSetting(action:'enable'|'disable'|'status'|'reopen') {
    enable.disabled=disable.disabled=true
    try {
      const result=await orca.plugin.request('room.phone',{action,...(action==='enable' && workspace.value?{workspace:workspace.value}:{})},{timeoutMs:45000})
      const selected=workspace.value
      workspace.hidden=!result.workspaces?.length
      workspace.replaceChildren(...(result.workspaces ?? []).map(item=>new Option(item.name,item.id,false,item.id===selected)))
      enabled=result.enabled
      ready=enabled && result.ready
      showOffer()
      disable.hidden=!enabled
      enable.hidden=enabled && result.ready
      enable.textContent=enabled?'Reopen Start tab':'Enable phone start'
      el('phoneInfo').textContent=result.error || (enabled
        ? (result.ready?'Ready. Open this workspace → session sidebar → Nexus · Start on your paired phone. Keep the computer awake.':'Waiting for the Start tab. Reopen it if it was closed.')+' Orca reopens it on startup. Anyone controlling it can start meetings and use advisor quota.'
        : 'Keep a Start tab in this workspace, including after Orca restarts. Anyone controlling the tab can start a meeting and use advisor quota. Previous meetings stay private and are archived before replacement.')
    } catch {el('phoneInfo').textContent='Unable to check the Start tab. Try again.'}
    finally {enable.disabled=disable.disabled=false}
  }
  enable.onclick=()=>void phoneSetting(enabled?'reopen':'enable')
  disable.onclick=()=>void phoneSetting('disable')
  orca.plugin.on('room.phoneChanged',()=>{void phoneSetting('status');void update('status')})
  void phoneSetting('status')
  let live = false
  function display(value:boolean,error?:string,participate=false) {
    if (live || value) replies.checked = value && participate
    live = value
    showOffer()
    replies.disabled = live
    phone.classList.toggle('live',live)
    updates.sync()
    phone.title = live ? 'Mobile view active' : 'Mobile view'
    phone.setAttribute('aria-label',phone.title)
    el('mobileHeading').textContent = live ? (replies.checked ? 'Mobile replies are on' : 'Sharing read-only') : 'Join on your phone'
    el('mobileEmpty').hidden = !!room.messages.length || live
    toggle.hidden = !el('mobileEmpty').hidden
    toggle.textContent = live ? 'Stop sharing' : 'Open mobile tab'
    el('mobileInfo').textContent = error || (live
      ? 'Keep Nexus open on desktop. Leaving the Start tab keeps rejoining available until sharing expires. Stop sharing here to revoke access.'
      : 'This tab shares the chat, private notes, pins and plan for up to two hours or until a new meeting starts.') +
      (replies.checked ? ' Anyone controlling this tab can send as you, use advisor quota, pause, resume or end and archive the meeting.' : '')
  }
  replies.onchange=()=>display(false)
  function expand(show:boolean) {
    bar.hidden = !show
    phone.setAttribute('aria-expanded',String(show))
  }
  async function update(action:'status'|'open'|'offer'|'stop') {
    toggle.disabled = offer.disabled = true
    replies.disabled = true
    try {
      if(notesTimer!==undefined) save()
      if ((action==='open' || action==='offer') && !await writing) {
        display(live,'Save failed. Sharing cancelled.',replies.checked)
        return
      }
      const firstAt=room.messages[0]?.at
      const chair=selectedChair()?.name
      const result = await orca.plugin.request('room.mobile',{action,...(firstAt!==undefined?{firstAt}:{}),
        participate:(action==='open' || action==='offer') && replies.checked,manage:replies.checked,activity:phoneActivity(),people:room.people.filter(id=>available.includes(id)),
        ...(chair?{chair}:{}),viaOpenCode:roster.viaOpenCode??[]},{timeoutMs:15000})
      mobileChecked=true
      display(result.active,result.error,result.participate)
      if (action==='stop' && !result.active) expand(false)
    } catch { display(live,'Could not reach the worker. Close the browser tab to stop sharing.',replies.checked) }
    finally { toggle.disabled=offer.disabled=false }
  }
  phone.disabled=false
  btn('hideMobile').onclick=()=>{expand(false);phone.focus()}
  phone.onclick=()=>{
    expand(bar.hidden)
    if (!bar.hidden) {void update('status');void phoneSetting('status')}
  }
  toggle.onclick=()=>void update(live?'stop':'open')
  offer.onclick=()=>void update('offer')
  btn('setupPhone').onclick=()=>{
    dialog.close()
    expand(true)
    void update('status')
    void phoneSetting('status')
  }
  async function acceptReply(text:string):Promise<PhoneIssue|undefined>{
    if(document.querySelector('dialog[open]')) return 'dialog'
    if(syncing || archiving || savingPost) return 'busy'
    const result=run('send',undefined,text)
    if(typeof result==='string') return result
    if(!result) return changedElsewhere?'changed':'advisors'
    return await writing ? undefined : changedElsewhere ? 'changed' : 'save'
  }
  orca.plugin.on('room.mobileMessage',async ({id})=>{
    try {
      const claim = await orca.plugin.request('room.mobileClaim',{id},{timeoutMs:3000})
      if (!claim) return
      const issue:PhoneIssue|undefined = claim.expires<=Date.now() ? 'unavailable'
        : savingPost ? 'busy'
        : claim.start ? await startFromPhone(id,claim.start,claim.firstAt,claim.expires)
        : claim.firstAt!==room.messages[0]?.at ? 'changed'
        : claim.control ? await controlMeeting(claim.control)
        : access.value==='full' ? 'tools'
        : await acceptReply(claim.text)
      const chair=selectedChair()?.name
      await orca.plugin.request('room.mobileAck',{id,accepted:!issue,...(issue?{issue}:{}),activity:phoneActivity(),
        ...(chair?{chair}:{}),viaOpenCode:roster.viaOpenCode??[]},{timeoutMs:3000})
    } catch { notice('Mobile delivery was interrupted. Check the chat before sending again.') }
  })
  orca.plugin.on('room.mobileEnded',()=>{display(false);expand(false)})
  display(false)
  void update('status')
}

function bind() {
  bindMobile()
  btn('checkChair').onclick=()=>void verifyChair()
  for (const id of ['meetingStatus','planStatus']) {
    const field = select(id)
    for (const [value,label] of Object.entries(states)) {
      const option=new Option(label,value)
      option.title=statusHints[value as MeetingState]
      field.add(option)
    }
    field.onchange = ()=>void changeStatus(field.value)
  }
  for(const id of ['planExecute','chatExecute']) btn(id).onclick=()=>{
    if(!voice.guardRecording()) reviewExecution()
  }
  for(const id of ['planQuestion','chatQuestion']) btn(id).onclick=()=>{
    if(!pendingQuestion(room)) return
    toggleSearch(false)
    jump(room.messages.length-1)
    topic.focus()
  }
  for(const id of ['archives','history','setupHistory']) btn(id).onclick=historyDialog
  narrow.onchange = ()=>{
    if(narrow.matches && pane && voice.listening==='topic') show()
    else el('room').inert = !!pane && narrow.matches
  }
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
  target.onchange = () => { replyTo = undefined; el('replyBar').hidden = true; updateSend() }
  area('notes').value = room.notes
  area('notes').oninput = () => {
    room.notes=area('notes').value
    clearTimeout(notesTimer)
    notesTimer=setTimeout(save,350)
  }
  area('notes').onblur=()=>{if(notesTimer!==undefined) save()}
  window.addEventListener('pagehide',()=>{if(notesTimer!==undefined) save()})
  document.addEventListener('visibilitychange',()=>{if(document.hidden && notesTimer!==undefined) save()})
  btn('retrySave').onclick=async()=>{
    if(active || savingPost || archiving || changedElsewhere) return
    btn('retrySave').disabled=true
    save()
    if(await writing){status.textContent='Saved locally';notice()}
    btn('retrySave').disabled=false
  }
  btn('exportLocal').onclick=async()=>{
    try{
      const data=transcript(room.messages)+'\n## Private notes\n\n'+room.notes+'\n\n## Unsent draft\n\n'+topic.value
      await orca.files?.saveAs({suggestedName:'Nexus private recovery.md',mimeType:'text/markdown',data})
    }catch{notice('Export failed. Keep this panel open and try again.')}
  }
  btn('brief').onclick = () => download('Brief')
  btn('save').onclick = btn('saveOld').onclick = () => download('Transcript')
  access.value = room.web ? 'web' : 'chat'
  access.onchange = () => {
    if (access.value !== 'full') { room.web = access.value === 'web'; save() }
    controls()
  }
  bindConnection()
  btn('syncPeople').onclick = btn('syncInvite').onclick = syncRoster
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
  btn('resume').onclick = () => void controlMeeting('resume')
  btn('new').onclick = btn('openNew').onclick = newMeeting
  btn('back').onclick = () => dialog.close()
  select('newAccess').onchange = setupState
  select('newFormat').onchange = setupState
  select('meetingFocus').onchange=()=>{
    const mode=select('meetingFocus').value
    if(isFocusMode(mode) && !archiving && meetingState(room)!=='archived') changeFocus(mode)
  }
  area('question').oninput = setupState
  el('launch').onsubmit = async event => {
    event.preventDefault()
    if (!dialog.open || active || archiving || btn('start').disabled) return
    const mode = select('newAccess').value
    if (mentionsChair(area('question').value,chairName()) && !selectedChair()) {
      el('startHint').textContent = 'Your chairman is unavailable. Check Chairman in People.'
      return
    }
    const selection=resolveTargets(area('question').value,draft,draftModels)
    if(selection.issue){
      el('startHint').textContent=mentionError[selection.issue]
      return
    }
    if(selection.targets.some(id=>!available.includes(id))){
      el('startHint').textContent='An addressed advisor is unavailable. Reconnect or change the mention.'
      return
    }
    const blocked = selection.targets.find(id=>requiresFull(id,draftModels))
    if (mode!=='full' && blocked) {
      el('startHint').textContent = chatName(blocked,draftModels,draft)+' requires Full tools. Change the tool setting or remove the mention.'
      return
    }
    archiving=true
    dialog.inert=true
    try {
      const projectId=library.pending()
      if(projectId && !await library.currentContext(projectId)){
        el('startHint').textContent=projectConflict
        return
      }
      if(!await preserveMeeting()){
        el('startHint').textContent='This meeting changed in another panel. Reopen Nexus before starting.'
        return
      }
    } catch {
      el('startHint').textContent='Could not archive the current meeting. It is still open.'
      return
    } finally {finishArchive();dialog.inert=false}
    if(!dialog.open) return
    const previous=room
    beginMeeting(draft,draftModels,draftPreferences,mode,select('newFormat').value,select('newFocus').value,library.pending())
    topic.value = area('question').value
    controls()
    const issue=await sendOpening(previous)
    if(issue){
      dialog.showModal()
      el('startHint').textContent=changedElsewhere ? conflictMessage : 'Could not start this meeting. Your question is here to retry.'
      area('question').focus()
    }
  }
}

async function start() {
  const loadingRoster=orca.plugin.request('room.roster',undefined,{timeoutMs:12000})
    .catch(():Roster=>({states:Object.fromEntries(ids.map(id=>[id,id==='glm'?'unknown':'missing'])) as Roster['states'],synced:false,deepSeekInOrca:false}))
  const data=await orca.storage.get(key)
  room=restore(data,[])
  // Paint saved history independently of slow account/bot checks. Keep the
  // controls inert until the actual lineup, permissions and handlers are ready.
  const preview=room.messages.length>0
  if(preview){
    document.body.inert=true
    el('title').textContent=title(room)
    status.textContent='Checking advisors and chair…'
    appendMessages()
    feed.scrollTop=feed.scrollHeight
  }
  revision=(data as {revision?:string}|null)?.revision ?? room.sessionId ?? null
  const loadingLibrary=library.init()
  voice.bind()
  const setup = chairPanel(state=>{
    applyChair(state)
    if (state.step !== 'welcome') {
      controls()
      setupState()
      details()
    }
  },()=>{ if (!room.messages.length) newMeeting() })
  refreshChairSetup=setup.refresh
  deferOnboarding=setup.defer
  for(const event of ['input','pointerdown','keydown']) dialog.addEventListener(event,()=>{automaticSetup=false})
  const [result]=await Promise.all([loadingRoster,loadingLibrary])
  useRoster(result)
  if(!Array.isArray((data as Room|null)?.people)) room.people=available.slice(0,2)
  const initial = await setup.load().catch(()=>{notice('Chair unavailable. Refresh in People.');return undefined})
  if(preview){
    document.body.inert=false
    status.textContent=''
    log.replaceChildren()
  }
  btn('manageChair').onclick = ()=>{ if (!active && !syncing && !voice.guardRecording()) setup.open() }
  recipients()
  bind()
  appendMessages()
  refresh(Boolean(room.messages.length))
  if (initial?.step === 'welcome' || initial?.step === 'pending') setup.open(true)
  else if (!room.messages.length) {newMeeting();automaticSetup=true}
  updates.bind()
}
start().catch(e => {
  document.body.inert=false
  notice('Nexus could not open. ' + (e instanceof Error ? e.message : 'Check the plugin logs.'))
})
