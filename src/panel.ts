import { advisorsName, ids, names, chatIdentity, lastHost, staleNote, noteLabels, noteIssue, toolLine, claimsSearch, searchLabels, searchTitles, chatName, providerNames, providerOrder, freeDeepSeek, needsFull as cliNeedsFull, apiIds, apiAgent, type ApiAgent, speaker as byline, type Models, type Preferences, selectable, textAdvisor, type Roster, type ChairSetup, type Bot, type Agent, type Message } from './protocol.ts'
import { aloneLabel, aloneNote, capacity, debateRequests, debateRecovery, lastChairTurn, chairDiscussion, chairFailure, chairRetry, discuss, finalTurn, webOn, webHint, controlStamp, webOffLine, webBack, requestFailure, resolveTargets, restore, retryTargets, startsTopic, transcript, meetingTools, topicLayout, topicMessages, pageRequest as website, type Job, type Room } from './meeting.ts'
import { modelMenu } from './modelMenu.ts'
import { mentionKey, mentionOptions, mentions, mentionsChair } from './mentions.ts'
import { chairPanel } from './chairPanel.ts'
import { advisorReports, isCurrentBrief, brief, matchingMessages, planResult, splitLinks, title } from './brief.ts'
import { renderBlocks } from './blocks.ts'
import { chairResult, meetingState, pendingQuestion } from './outcomes.ts'
import { meetingStatus } from './status.ts'
import {anotherSource,checkedSummary,checkPages,citations,mayRead,type Lookup} from './pageProof.ts'
import { checkScope, cleanRead, type CheckRun } from './releaseCheck.ts'
import { executionPanel, showStatus } from './executionPanel.ts'
import { renderPlan } from './planView.ts'
import { archive, openHistory, HistoryError, sessionId } from './archives.ts'
import type { Access, PhoneStart, PhoneControl, PhoneActivity, PhoneIssue, ChairRequest, Turn, Answer } from './protocol.ts'
import { Discussion } from './discussion.ts'
import { defaultFocus, focusCommand, focusLayout, isFocusMode, type FocusMode } from './focus.ts'
import { toolsPanel } from './library.ts'
import { record, type Meter } from './usage.ts'
import { voicePanel } from './voicePanel.ts'
import { bindEditMenu } from './editMenu.ts'
import { updatePanel } from './updatePanel.ts'
import { researchSubmission, cancelResearch as cancelRoomResearch, evidenceFor, reviewSources } from './researchSession.ts'
import { adaptiveBounds, adaptiveLine, adaptiveMeeting, adaptiveSummary, deeperOffer, type AdaptiveState, type RequestKind } from './adaptive.ts'
import { reconcile } from './positions.ts'
import { answersOf, openingBefore } from './peer.ts'
import { chairReview, reviewText, reviewSeats } from './evidenceReview.ts'
import { applyGate, evidenceHold, reviewApplies } from './evidenceGate.ts'
import { sendPlan } from './execution.ts'
import { sendRequest, storable } from './transfer.ts'
import { atlasBrief, wholeText } from './atlasView.ts'
import { atlasPanel } from './atlasPanel.ts'
import { arrivals, finishOnInput, typeIn, typer } from './reveal.ts'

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
// The Adaptive meeting in progress. Once its rounds start, a typed message guides it and never ends it.
let adaptiveRun:{controller:Discussion;started:boolean}|undefined
let replaceConfirmed=false
const guiding=()=>!!active && adaptiveRun?.controller===active && adaptiveRun.started && !active.signal.aborted && !room.adaptive?.stop
function cancelResearch(){cancelRoomResearch(room)}
let lastActivity=''
// The check that Check again starts, or the one that follows a discussion or a request for a brief.
let pageCheck:Discussion|undefined
const checkingFacts=()=>room.factCheck?.reason==='checking' || pageCheck===active ||
  !!room.adaptive && !room.adaptive.stop && ['review','recheck'].includes(room.adaptive.phase)
const liveActivity=():PhoneActivity|undefined=>active && (active.paused?'paused':checkingFacts()?'checking':'running')
let approving=false
function phoneActivity():PhoneActivity {
  if(meetingState(room)==='archived') return 'archived'
  if(access.value==='full') return 'full'
  const live=liveActivity()
  if(live) return live
  if(approving) return 'approving'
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
// Older saves may need a name trimmed, a broken pin removed or a decision
// downgraded. Compare each side with its own initial contents until our first
// acknowledged write. Normalizing a new storage read could hide a real edit.
function meetingContent(value:Partial<Room>){
  return JSON.stringify([value.sessionId,value.name,value.messages??[],value.notes??'',value.pins??[]])
}
let opened:{stored:string|null;restored:string}|undefined
let changedElsewhere=false
const conflictMessage='Another panel saved a newer meeting. Export local replies and notes and copy any draft before reopening.'
let notesTimer:ReturnType<typeof setTimeout>|undefined
let unsaved=false
let saveReason=''
function saveState(failed:boolean,error?:unknown){
  if(!failed)saveReason=''
  else if(error){
    const message=error instanceof Error?error.message:String(error)
    saveReason=/too (?:large|big)|quota|exceed|size limit/i.test(message)?'The meeting exceeds local storage limits.':
      /timeout|timed out/i.test(message)?'Local storage took too long to respond.':
      message.split('\n')[0].replace(/^Error:\s*/,'').slice(0,150)
  }
  unsaved=failed
  el('unsaved').hidden=!failed && !changedElsewhere
  el('saveFailure').textContent=changedElsewhere?conflictMessage:"This meeting isn't saved yet. "+(saveReason || 'Orca did not confirm the save.')
  btn('retrySave').hidden=changedElsewhere
  btn('exportLocal').disabled=false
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
  room:()=>room,notice,guardRecording:voice.guardRecording,
  projectChanged(){
    delete room.research
    cancelResearch()
    save()
    controls()
  },
  board:()=>({name:'',people:draft,models:draftModels,preferences:draftPreferences,
    ...formatFields(select('newFormat').value),focus:select('newFocus').value as FocusMode}),
  useBoard(board){
    const missing=board.people.filter(id=>!available.includes(id))
    draft=board.people.filter(id=>available.includes(id))
    draftModels={...room.models,...board.models}
    draftPreferences={...room.preferences,...board.preferences}
    // A board saved before Adaptive existed keeps its fixed structured debate.
    select('newFormat').value=formatChoice(board)
    select('newFocus').value=board.focus
    drawPicker(true)
    setupState()
    return missing.length?'Unavailable · '+missing.map(id=>names[id]).join(', '):'Loaded '+board.name+'. Check tool access before starting.'
  }
})

const atlas=atlasPanel({room:()=>room,busy:()=>!!active,jump,icon,paragraph,cancelResearch,recheck:retryFacts,tools:()=>meetingTools(room,{viaOpenCode:roster?.viaOpenCode,
  chair:(room.autoChair?selectedChair()?.name:undefined) ?? topicMessages(room.messages).filter(m=>m.by==='chair').at(-1)?.chairName,...(active && access.value==='full'?{access:'full' as const}:{})})})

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
    // The panel bridge accepts JSON only. Strip absent optionals before IPC,
    // using exactly the bytes we compare for lost acknowledgements.
    const {payload,trimmed,checks}=storable(snapshot)
    if(trimmed) notice('This meeting is too long to save whole. The oldest replies are saved shortened and end in [shortened]. '+(checks?'The full answer and page excerpts are not saved. Check again before sending. ':'')+'Export now to keep the whole text.')
    const prior=uncertain
    const writeId=prior?.payload===payload ? prior.id : sessionId()
    const result=await sendRequest('room.commit',{expected:revision,room:JSON.parse(payload),writeId}).catch(async error=>{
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
      opened=undefined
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
  // Stored outcomes and hand-set labels never get ahead of the evidence.
  applyGate(room)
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
    .catch(error => {saveState(true,error);return false})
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
  renderBlocks(p,text,inlineReply)
  return p
}
function inlineReply(p:HTMLElement=document.createElement('span'),text='') {
  let cursor=0
  for(const match of text.matchAll(/\x60([^\x60\n]+)\x60/g)){
    linkedText(p,text.slice(cursor,match.index))
    const code=document.createElement('code')
    code.textContent=match[1]
    p.append(code)
    cursor=match.index+match[0].length
  }
  linkedText(p,text.slice(cursor))
}
function linkedText(p:HTMLElement,text:string){
  for (const part of splitLinks(text)) {
    const url = part.url
    if (!url) { appendRichText(p,part.text); continue }
    if(!orca.shell){
      p.append(part.text===url?url:part.text+' · '+url)
      continue
    }
    const source = action(part.text, async () => {
      try { await orca.shell?.openExternal(url) }
      catch { notice('Could not open the source. You can copy the URL from the transcript.') }
    })
    source.title = url
    source.className = 'source'
    p.append(source)
  }
}

function jump(i: number) {
  show()
  atlas.reveal()
  const item = log.children[i]
  item?.scrollIntoView({ block: 'center' })
  item?.classList.add('flash')
  setTimeout(() => item?.classList.remove('flash'), 1300)
}

function seatName(id:Agent) { return chatName(id,room.models,room.people) }

function respond(id: Agent, i?: number) {
  if (!room.people.includes(id)) { notice('Invite ' + names[id] + ' in '+advisorsName+' to address them.'); return }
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
    select('topicFormat').value = formatChoice(room)
    topicHint()
  }
  el('topicBar').hidden = !enabled
  btn('newTopic').setAttribute('aria-pressed', String(enabled))
  updateDiscussionAction()
  updates.sync()
}

function updateDiscussionAction(advisors=eligible(room.people,access.value)){
  const {action,canRun,hostIndex}=debateRecovery(room,advisors)
  const recovery=action==='resumeViews'?'Resume views':action==='challenges'?'Run missing challenges':
    hostIndex>=0 && hostIndex===room.messages.length-1?'Answer pending message':''
  const offer=access.value!=='full' && !recovery?deeperOffer(room,advisors,!!selectedChair() && room.autoChair):undefined
  const button=btn('again')
  button.hidden=!recovery && !offer
  button.lastChild!.textContent=offer?.label ?? recovery
  button.dataset.action=offer?'deeper':'again'
  button.disabled=savingPost || syncing || freshTopic || !canRun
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

// Replies that arrive while this panel runs its meeting are written in. A redraw, a restore, a saved meeting
// and the host's own message are shown whole. Screen only: nothing waits for the writing.
const pen=typer()
finishOnInput(pen)
function appendMessages(live=false){
  const layout=topicLayout(room.messages)
  const fresh=arrivals(log.childElementCount,room.messages.length,live && !!active)
  if(!fresh.length) pen.finish()
  for(let i=log.childElementCount;i<room.messages.length;i++){
    const m=room.messages[i]
    const article=bubble(m,i,layout[i])
    log.append(article)
    if(m.by==='you') pen.finish()
    else if(fresh.includes(i) && !m.error) typeIn(article.querySelector('p')!,pen,{scroller:feed,slack:80})
  }
}

// Who has a request out right now, shown under the discussion until their text arrives. Screen only.
const writers=new Map<string,{name:string;mark:string;checking:boolean;out:number}>()
function drawWriters(){
  const follow=feed.scrollHeight-feed.clientHeight-feed.scrollTop<80
  const rows=active?[...writers.values()]:[]
  el('writing').replaceChildren(...rows.map(w=>{
    const row=document.createElement('p')
    row.className='writer'
    row.append(icon(w.mark),w.name+(w.checking?' is checking…':' is writing…'))
    return row
  }))
  if(follow) feed.scrollTop=feed.scrollHeight
}
function nowWriting(key:string,name:string,mark:string,checking=false){
  const entry=writers.get(key) ?? {name,mark,checking,out:0}
  entry.out++
  entry.checking=checking
  writers.set(key,entry)
  drawWriters()
  return ()=>{
    if(!--entry.out && writers.get(key)===entry) writers.delete(key)
    drawWriters()
  }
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
    article.dataset.phase = {opening:'Independent views',challenge:'Challenges',position:'Final positions',synthesis:'Chair review'}[m.phase]
  }
  if (id === 'chair') {
    const label = document.createElement('strong')
    label.className = 'speaker'
    label.append(icon('logo'), byline(m))
    const badge = document.createElement('span')
    badge.className = 'chairBadge'
    badge.textContent = m.earlierReview?'Earlier review':m===room.messages.at(-1) && reconcile(room,m)?'Original reply · see the discussion review':'Chair'
    head.append(label, badge)
  } else if (id !== 'you') {
    const speaker = action(byline(m), () => { focused = id; show('thread') }, identity)
    speaker.append(byline(m))
    if (identity!==id) speaker.title = byline(m)+' via '+names[id]+' · '+m.model
    speaker.className = 'speaker'
    head.append(speaker)
  }
  const reviewed = answersOf(m)
  for (const {letter,by,name} of reviewed) {
    const at = openingBefore(room.messages,i,by)
    const key = action('Answer '+letter+' · '+name, () => { if(at>=0) jump(at) })
    key.className = 'quote'
    key.title = 'Answer '+letter+' in this review is '+name+'’s'
    head.append(key)
  }
  if (m.alone) head.append(Object.assign(document.createElement('small'),{className:'searched',textContent:aloneLabel}))
  if (parent !== undefined && !reviewed.length) {
    const quote = action('↩ ' + byline(room.messages[parent]), () => jump(parent))
    quote.className = 'quote'
    quote.title = room.messages[parent].text.slice(0, 180)
    head.append(quote)
  }
  const claimed=!m.searched && !m.error && id!=='you' && id!=='chair' && claimsSearch(m.text)
  if (m.searched || claimed || (m.summary && !m.earlierReview) || m.visual) {
    const badge = document.createElement('span')
    badge.className = 'searched'
    const label = document.createElement('span')
    label.textContent = m.summary ? 'Recommendation' : m.visual ? 'Desktop + mobile' : claimed ? searchLabels.claimed : searchLabels.verified
    badge.title = m.summary || m.visual ? label.textContent : claimed ? searchTitles.claimed : searchTitles.verified
    if(claimed && !m.summary && !m.visual) badge.classList.add('claimed')
    badge.append(icon(m.summary ? 'sparkIcon' : 'globe'),label)
    if (m.visual) badge.title = 'Two website images attached' + (m.searched ? ' · '+searchLabels.verified : '')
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
  if(m.note){
    article.classList.add('note')
    const badge=document.createElement('small')
    badge.className='noteBadge'
    badge.textContent=noteLine(m)
    article.prepend(badge)
  }
  return article
}

// A waiting note only waits while its meeting runs. After a stop or a restart it was not used.
function noteLine(m:Message){
  const state=m.note==='pending' && !guiding()?'late':m.note!
  return noteLabels[state]
}
function noteBadges(){
  room.messages.forEach((m,i)=>{
    const badge=m.note && log.children[i]?.querySelector('.noteBadge')
    if(badge && badge.textContent!==noteLine(m)) badge.textContent=noteLine(m)
  })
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
  el('sideTitle').textContent = pane ? ({notes:'Notes',plan:'Decision plan',people:advisorsName,thread:seatName(focused)})[pane] : ''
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

const unavailable = {unknown:'Could not check sign-in',signin:'Sign in via Orca',missing:'Not installed',profile:'Check account',incompatible:'Needs an update'}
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
  const next = ()=>['incompatible','unknown'].includes(roster.states[id]) ? ''
    : (roster.states[id]==='missing' ? 'After installing it' : 'After signing in')+', return here and choose Check again.'
  function explain() {
    const state = roster.states[id]
    open.hidden=state==='incompatible' || state==='missing'
    instructions.textContent = state==='unknown' ? 'Could not verify the Z.AI login in OpenCode. Check the connection and refresh '+advisorsName+'.'
      : state==='incompatible' ? roster.codexIssue ?? 'Update Codex CLI and check again.'
      : state==='profile' ? path+' Check the selected local account. Nexus could not match this profile.'
      : state==='missing' ? (id==='glm' ? 'GLM Coding Plan uses OpenCode. Install OpenCode and connect Z.AI Coding Plan there.' :
        'Nexus could not find '+names[id]+' on this computer. Install its command-line app, open it once and sign in.')
      : id==='glm' ? 'OpenCode is installed. Connect Z.AI Coding Plan in OpenCode, then check again.'
      : apiAgent(id) ? (roster.usageOnly?.includes(id) ?
        'Orca tracks usage for '+names[id]+'. That connection only provides usage information. ' : '')+
        'If you already use '+names[id]+' in OpenCode, Nexus can use that login with Full tools.'
      : path+' Sign in to '+names[id]+'. If Orca only shows its usage, open '+names[id]+' in a terminal and sign in there.'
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
      : next()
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
  status.textContent = next()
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
    syncing ? 'Checking Orca…' : !roster.synced ? 'Nexus could not check your advisors. Make sure Orca is running, then choose Refresh from Orca.' : '',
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
  const adaptive=select('newFormat').value==='adaptive'
  const bounds=adaptiveBounds(count,{positions:true,chair:reviews,research:select('newAccess').value!=='chat'})
  el('formatHint').textContent = adaptive
    ? 'Advisors compare sources and methods, review each other’s answers without names and give final recommendations. Then an advisor who did not make a claim checks it against the evidence'+(reviews ? ' before '+chair.name+' recommends.' : '.')+
      (count>=2 ? ' '+ceilingText(bounds)+' Direct mentions use chat.' : '')
    : select('newFormat').value==='debate'
    ? 'Independent views, then anonymous peer review.'+(reviews ? ' '+chair.name+' reviews the evidence.' : '')+
      (count>=2 ? ' Up to '+debateRequests(count,{chair:reviews,research:select('newAccess').value!=='chat'})+' requests'+(select('newAccess').value!=='chat'?', one of them a web search before the first round':'')+'. Direct mentions use chat.' : '')
    : 'Replies appear as they arrive. Advisors can respond immediately.'
  if(select('newAccess').value!=='chat') el('formatHint').textContent+=' Nexus can read up to six cited pages or seven release records. Source checks use up to 7 requests within the displayed debate limit or when you request a Chat brief.'
  el('newChairHint').hidden = !room.chairId
  el('newChairHint').textContent = chair ? chair.name + (room.autoChair ? ' will chair this meeting.' : ' is available on request.') : 'Chairman unavailable'
  const ready = asksChair(area('question').value) || count >= 2
  btn('setupPhone').disabled=!!area('question').value || voice.listening==='question'
  btn('setupHistory').disabled=voice.listening==='question'
  btn('start').disabled = voice.listening==='question' || syncing || !ready || !area('question').value.trim()
  // Who can reach what, from the settings chosen here. Nothing is switched on by showing it.
  const invited=eligible(draft,select('newAccess').value,draftModels)
  el('toolHint').textContent=invited.length?toolLine({people:invited,access:select('newAccess').value as Access,viaOpenCode:roster?.viaOpenCode,
    chair:reviews?chair.name:undefined,name:id=>chatName(id,draftModels,draft)}):''
  const waits = draft.filter(id=>available.includes(id) && !invited.includes(id))
  el('startHint').textContent = !ready ? available.length<2 ? 'A meeting needs two advisors. Choose one under Advisors or More providers to connect it.'
      : waits.length ? waits.map(id=>chatName(id,draftModels,draft)).join(' and ')+(waits.length>1 ? ' need' : ' needs')+' Full tools. Change Tool access or invite another advisor.'
      : 'Invite at least two advisors.'
    : select('newAccess').value === 'full' ? fullWarning
    : 'Each participant uses its own account and usage limits.'
  // The closed options still state who is invited, the request ceiling and tool access.
  const chosen=(id:string)=>select(id).selectedOptions[0]?.textContent ?? ''
  el('optionsSummary').textContent=[count+(count===1?' advisor':' advisors'),
    chosen('newFormat')+(adaptive && count>=2 ? ', up to '+bounds.requests+' requests, '+Math.round(bounds.ms/60000)+' min limit'
      : select('newFormat').value==='debate' && count>=2 ? ', up to '+debateRequests(count,{chair:reviews,research:select('newAccess').value!=='chat'})+' requests' : ''),
    chosen('newAccess')].join(' · ')
  // A lineup that cannot start opens the options where it is fixed.
  if(!ready && !syncing) (el('meetingOptions') as HTMLDetailsElement).open=true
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
  el('chairTitle').textContent = linked ? 'Chair · ' + linked.bot.name : 'Chair'
  btn('manageChair').textContent = linked ? 'Manage' : pending ? 'Finish setup' : 'Set up'
  btn('manageChair').disabled = !!active || syncing
  btn('checkChair').hidden=!linked?.enabled
  btn('checkChair').disabled=!!active || syncing || checkingChair
  if(active) el('chairHealth').textContent=''
  el('chairHint').textContent = !linked ? pending ? 'Waiting for your new Orca bot.' : 'Optional · Pick one of your Orca bots or create a new one. It stays connected for all meetings.'
    : !linked.enabled ? 'Off' : !linked.available ? 'Unavailable · Check the bot in Orca, or choose another one in Manage.'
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
  // Adaptive is offered for a fresh structured meeting. An explicit choice of
  // Open chat or the fixed structured debate is kept.
  select('newFormat').value = room.format==='chat' ? 'chat' : room.length==='fixed' ? 'debate' : 'adaptive'
  select('newFocus').value = defaultFocus
  library.reset()
  el('replace').hidden = !room.messages.length && !room.notes
  drawPicker(true)
  ;(el('meetingOptions') as HTMLDetailsElement).open=false
  setupState()
  dialog.showModal()
  dialog.scrollTop = 0
  area('question').focus()
}

let drawnLineup=''
function lineup() {
  const chair = selectedChair()
  const members = room.people.map(id=>({label:seatName(id)+(available.includes(id)?'':' · unavailable'),identity:chatIdentity(id,room.models[id])}))
  if (chair) members.unshift({label:chair.name+' (chair)',identity:'chair'})
  const key=JSON.stringify(members)
  if(key===drawnLineup) return
  drawnLineup=key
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
  btn('peopleTab').title = members.map(m=>m.label).join(', ') || advisorsName+' and models'
}

const reviewExecution=executionPanel({
  room:()=>room,version:()=>({revision,session:room.sessionId??null}),
  saved:currentSaved,
  pending(value){
    if(approving===value) return
    approving=value
    controls()
  },
  problem:()=>changedElsewhere?conflictMessage:unsaved?'Unsaved changes. Close and retry save first.':
    active || savingPost || syncing || archiving || startingMeeting?'Wait for the meeting to finish saving.':
    topic.value || freshTopic || replyTo!==undefined?'Send or clear your unsent Chat draft first.':'',
  async mark(){
    if(active || archiving) return false
    // A plan the evidence does not support cannot be marked ready.
    const hold=!!sendPlan(room).problem && evidenceHold(room.review,room.messages)
    if(hold) notice(hold.line+' Reply with what you know, or start a new topic. Sending stays on hold.')
    else{
      room.state='ready'
      save()
      status.textContent=''
    }
    controls()
    details()
    return await writing && room.state==='ready'
  }
})

// Archive saves a copy to history and pauses the chat. The same button reopens the meeting.
async function toggleArchive() {
  if (active || savingPost || archiving || !room.messages.length) return
  if (meetingState(room)!=='archived') {
    if(voice.guardRecording()) return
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
    delete room.state
    save()
    controls()
  }
  status.textContent = ''
  details()
  btn('archive').focus()
}

function controls() {
  notifyActivity()
  library.sync()
  const busy = Boolean(active)
  const state = meetingState(room)
  const archived = state==='archived' || archiving
  select('meetingFocus').value=room.focus??defaultFocus
  select('meetingFocus').disabled=archived
  showStatus(room,state,busy || archiving,meetingStatus(room,liveActivity() ?? (approving?'approving':undefined)))
  const closed=state==='archived'
  btn('archive').hidden=!room.messages.length
  // Reopen keeps its word on narrow panels. The composer refers to it.
  btn('archive').classList.toggle('closed',closed)
  btn('archive').disabled=busy || savingPost || archiving
  btn('archive').title=closed?'Reopen meeting':'Archive meeting · Saves a copy to history and pauses the chat'
  btn('archive').setAttribute('aria-label',closed?'Reopen meeting':'Archive meeting')
  el('archiveLabel').textContent=closed?'Reopen':'Archive'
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
  btn('new').disabled = busy || savingPost || archiving
  btn('newTopic').disabled = savingPost
  btn('find').disabled = !room.messages.length
  el('mobileEmpty').hidden = !!room.messages.length || btn('phone').classList.contains('live')
  btn('mobileToggle').hidden = !el('mobileEmpty').hidden
  btn('save').disabled = !room.messages.length || !orca.files
  el('extras').hidden = !room.messages.length || busy || full || archived
  el('retries').replaceChildren()
  if (!busy && !full) for (const t of retryTargets(room)) {
    el('retries').append(action('Retry ' + seatName(t.agent), () => run(t.summary ? 'summary' : 'again', t.agent)))
  }
  updateDiscussionAction(advisors)
  const chair = selectedChair()
  chairControls()
  btn('guide').hidden = !chair
  btn('guide').disabled = savingPost
  const retry=chairRetry(room,chair)
  el('guideLabel').textContent = chair ? (retry?.check?'Check late reply from ':retry?'Retry ':'Ask ') + chair.name : 'Ask chair'
  btn('guide').onclick=()=>run(retry?'retryChair':'guide')
  const why=archived?'Reopen this meeting first.':busy || savingPost?'Wait for the current discussion.':full?'Meeting full. Export the transcript.':
    room.chairId && !chair?'Chair unavailable. Check Chair in '+advisorsName+'.':
    !room.chairId && !eligible(room.people,'chat').length?'Invite a chat advisor in '+advisorsName+'.':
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
  topic.placeholder = archived ? 'Choose Reopen to continue this meeting.' : noSpace ? 'Export and start a new meeting.' :
    !busy && pendingQuestion(room) ? 'Answer the open question…' :
    busy ? 'Jump in or @mention someone…' : 'Message the room or @mention someone…'
  updateSend()
  access.disabled = busy || savingPost || full || archived
  el('privacy').textContent = archived ? 'Archived locally · View saved copies in Plan.'
    : noSpace ? 'Meeting full. Copy or clear your draft before starting fresh.'
    : syncing ? 'Checking Orca…'
    : !ready ? 'Choose two participants in '+advisorsName+(chair ? ' or mention @'+chair.name : '')+'.'
    : access.value === 'full' ? fullWarning
    : guiding() ? 'Your message is added as a note for the next step. The meeting keeps running. A new topic or @mention asks before ending it.'
    : busy && adaptiveRun?.controller===active ? 'Sending now would end this meeting. You are asked first.'
    : busy ? 'Sending interrupts pending replies.'
    : room.autoChair && !chair ? 'Chair unavailable. Check '+advisorsName+'.'
    : room.people.some(needsFull) ? 'Full tools only · '+room.people.filter(needsFull).map(seatName).join(', ') : ''
  // Whether a note changed web search, said under the input where it was typed.
  const webLine = archived ? '' : webHint(room)
  const webOption=access.querySelector('option[value="web"]')
  if(webOption) webOption.textContent=webLine===webOffLine?'Web search off':'Web search on'
  // The chip under the input reads on or off at a glance.
  access.parentElement!.dataset.web=access.value==='chat' || webLine===webOffLine?'off':'on'
  drawWriters()
  el('webHint').textContent = webLine
  el('webHintRow').hidden = !webLine
  // One click undoes a note that turned web search off. It adds a visible line to the discussion and sends nothing.
  btn('webBack').disabled = savingPost
  btn('webBack').hidden = webLine !== webOffLine
  drawPicker()
  atlas.render()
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
    atlas.reveal()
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
    appendMessages(true)
    if (findText.value) searchChat(0,false)
    save()
    details()
  }
  noteBadges()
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
  const research=!request.passageAnswer && !request.check && evidenceFor(room,bot.id)
  const advisorEvidence=!request.passageAnswer && !request.check && advisorReports(room.messages)
  // In a reviewed topic every later chair request carries the review, so a follow-up is answered against the same evidence.
  const review=!request.passageAnswer && !request.check && !request.review && reviewApplies(room.review,room.messages)?chairReview(room.review,undefined,room.messages):''
  const payload={...request,focus:request.focus??defaultFocus,...(research?{research}:{}),...(advisorEvidence?{advisorEvidence}:{}),...(review?{review}:{})}
  if(request.check) return orca.plugin.request('room.chair',payload,{signal,timeoutMs:35000})
    .catch(()=>({error:'Could not check the late reply.',check:request.check}))
  const written=nowWriting('chair',bot.name,'logo')
  return measured(bot.name+' · Chair',bot.agent,()=>orca.plugin.request('room.chair',payload,{signal,timeoutMs:115000}))
    .catch(cause=>({error:requestFailure(cause).error+' Check the chair’s Home Chat before retrying.'})).finally(written)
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
      ...(request.purpose==='mention'?{replyTo:lastHost(room.messages)}:{}),
      summary:outcome==='decided' || (summary && outcome==='open'),at:Date.now()})
  }
  refresh()
}

function changeFocus(mode:FocusMode) {
  pen.finish()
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

type RunMode = 'send' | 'again' | 'deeper' | 'summary' | 'guide' | 'retryChair'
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
  if (direct && !chair) { notice('Your chairman is unavailable. Check Chair in '+advisorsName+'.'); return }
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
    notice('An invited advisor is unavailable. Reconnect in '+advisorsName+' before retrying.')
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
  if(mode==='deeper' && (active || fresh || nextAccess==='full' || !deeperOffer(room,eligibleNow,!!chair && room.autoChair))) return
  const recovery=mode==='again' && !retry ? debateRecovery(room,eligibleNow) : undefined
  if(recovery){
    if(recovery.action==='continue' && recovery.hostIndex!==room.messages.length-1) return
    const interrupted=room.messages[recovery.hostIndex]?.interrupted
    if(recovery.incomplete && !interrupted?.length){
      notice('Retry the unavailable opening before continuing the debate.')
      return 'advisors'
    }
    const original=room.messages[recovery.hostIndex]
    if(original===room.messages.at(-1) && original?.dispatch){
      if(original.dispatch.directChair && original.dispatch.directChair!==chair?.id){
        notice('The addressed chairman is unavailable. Check Chair in '+advisorsName+'.')
        return 'advisors'
      }
      if(original.dispatch.debate && eligibleNow.filter(id=>original.dispatch!.people.includes(id)).length<2){
        notice('Reconnect at least two of the original advisors before continuing this debate.')
        return 'advisors'
      }
    }
    if(interrupted?.length && recovery.action==='continue'){
      notice('Reconnect an interrupted advisor or check tool access in '+advisorsName+'.')
      return 'advisors'
    }
  }
  const ready=eligibleNow.length
  if(!chairOnly && !direct && ready<(summary || retry || (recovery && recovery.action!=='continue') ? 1 : 2)){
    if(interruptFull) notice('Full tools ends with this discussion. Stop and choose Full tools again, or invite two chat advisors.')
    else if(summary) notice('Invite a chat advisor or enable the chairman to summarize this discussion.')
    return
  }
  let debate = mode==='deeper'
  if (mode === 'send') {
    if(room.messages.length+1+Math.max(1,targeted.length+Number(direct))>capacity){
      if(!mobile) notice('There isn’t room for everyone you mentioned. Choose fewer names or start a new meeting.')
      return 'capacity'
    }
    if (topic.disabled || !input.trim()) return
    const format = fresh ? select('topicFormat').value : formatChoice(room)
    const text = input.trim()
    const boundary = fresh || startsTopic(text,chairName(),true)
    debate = format!=='chat' && (boundary || !room.messages.length) && !direct && !targeted.length
    if (debate && room.messages.length+1+ready*(format==='adaptive'?3:2)+Number(!!chair && room.autoChair)>capacity) {
      notice('Not enough space for a full debate. Start a new meeting or choose Open chat.')
      return 'capacity'
    }
    // A message typed while an Adaptive meeting runs guides its next steps.
    // One that would end the meeting asks first, and a phone cannot end it.
    if(active && adaptiveRun?.controller===active && !active.signal.aborted && !(adaptiveRun.started && room.adaptive?.stop)){
      if(guiding() && !boundary && !direct && !targeted.length && access.value!=='full') return addNote(text,mobile)
      if(mobile) return 'meeting'
      if(!replaceConfirmed){
        el('replaceWhy').textContent=!adaptiveRun.started?'The meeting is still gathering evidence, so a message now would restart it. Wait a moment to add a note instead.'
          :access.value==='full'?'Full tools is on for this discussion, so a message cannot be added as a note.'
          :boundary?'This reads as a new topic. To guide the running meeting instead, keep it and rephrase as a short note.'
          :'A message to one advisor or the chair starts a new exchange. Remove the @mention to add a note instead.'
        ;(el('replaceDialog') as HTMLDialogElement).showModal()
        return
      }
    }
    const priorState=room.state, priorFormat=room.format, priorLength=room.length, priorWrite=writing
    const priorPages=room.pageReview,priorReview=room.review, priorAdaptive=room.adaptive,priorCheck=room.factCheck
    if (fresh) {
      Object.assign(room,formatFields(format))
      if(format==='chat') delete room.length
    }
    if (active) {
      active.invalidate()
      access.value=nextAccess
    }
    const prefix = addRecipient ? '@' + seatName(recipient as Agent) + ' ' : ''
    const start=topicLayout(room.messages).at(-1)?.start ?? 0
    const priorResearch=room.research
    delete room.research
    // A review and its run belong to the topic they checked. A thank-you, a
    // request to continue or a chair request keeps them, so open evidence
    // still holds the decision. Only a new topic leaves them behind.
    if(boundary || !reviewApplies(room.review,room.messages)){
      delete room.review
      delete room.adaptive
    }
    delete room.state
    const post:Message={ postId:sessionId(), by: 'you', text: prefix + text, newTopic:boundary,
      dispatch:{debate,people:eligible(room.people,nextAccess),access:nextAccess as Access,...(direct ? {directChair:chair!.id} : {})},
      at: firstAt ?? Date.now(), ...(!boundary && reply !== undefined && reply>=start ? { replyTo:reply } : {}) }
    room.messages.push(post)
    delete room.pageReview
    if(boundary || room.messages.length===1){
      delete room.factCheck
      const scope=checkScope(room)
      if(scope && (scope.official || (debate && format==='adaptive')))
        room.factCheck={topic:scope.topic,at:scope.at,reason:'checking'}
    }
    refresh(!mobile)
    savingPost=true
    controls()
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
        const index=room.messages.indexOf(post)
        if(index>=0) room.messages.splice(index,1)
        if(priorPages) room.pageReview=priorPages
        if(priorCheck) room.factCheck=priorCheck
        else delete room.factCheck
        if(priorResearch) room.research=priorResearch
        if(priorReview) room.review=priorReview
        if(priorAdaptive) room.adaptive=priorAdaptive
        if(priorLength) room.length=priorLength
        else delete room.length
        room.pins=room.pins.filter(i=>i<room.messages.length)
        if(priorState) room.state=priorState
        else delete room.state
        if(priorFormat) room.format=priorFormat
        else delete room.format
        log.replaceChildren()
        appendMessages()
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
      controls()
      updateSend()
      return ok
    })
  } else if (active) return
  else if (mode==='again' && !retry && room.state) { delete room.state; save() }
  const job:Job = { people:room.people.filter(id=>available.includes(id)), viaOpenCode:roster.viaOpenCode, summary, continuing:mode==='again', retry, chair, debate,
    full:!mobile && access.value==='full' && !summary }
  const reviewSite = mode!=='deeper' && !chairOnly && !summary && (!direct || targeted.length>0) && (room.web || job.full)
  const project=library.context()
  if(project){
    job.project=project
    if(chairOnly) chairOnly.project=project
  }
  // Adaptive length applies to a structured debate the host just sent. Retries,
  // Recovery, summaries and mentions keep their existing paths. The extra
  // steps never use Full tools, even when the debate itself was granted them.
  const adaptive=(mode==='send' || mode==='deeper') && debate && room.length==='adaptive'
  void followUp(job,chairOnly,reviewSite && webOn(room) ? website(room.messages) : undefined,mode==='send'?writing:undefined,adaptive,mode==='deeper')
  return true
}

// Saved in the transcript and quoted into the requests that follow. No request is sent for it,
// nothing is interrupted and the request ceiling is unchanged.
function addNote(text:string,mobile:boolean):true|PhoneIssue{
  // Refused whole, with the reason. A note is never shortened to fit, and the draft is kept for the host to edit.
  const size=noteIssue(text,room.messages.slice(lastHost(room.messages)+1).filter(m=>m.by==='you' && m.note))
  if(size){
    if(!mobile) notice(size==='long'?'Note not added. It is longer than 1,200 characters. Shorten it and send it again.':
      'Note not added. This meeting’s notes are full. The meeting keeps running with the notes it has.')
    return size
  }
  const left=room.adaptive?Math.max(0,room.adaptive.requests.ceiling-room.adaptive.requests.used):capacity
  if(room.messages.length+2+left>capacity){
    if(!mobile) notice('Not enough room left in this meeting for a note. The meeting keeps running.')
    return 'full'
  }
  room.messages.push({by:'you',text,note:'pending',at:Date.now()})
  refresh(!mobile)
  if(!mobile){
    topic.value=''
    topic.style.height=''
    clearReply()
    notice('Note added. It will guide the next step. The meeting keeps running.')
  }
  return true
}

const lookupPassage:Lookup=async(c,signal)=>{
  if(signal.aborted || !await writing || signal.aborted || mayRead(room))return null
  const scope=checkScope(room)
  const index=citations(room,Infinity).findIndex(v=>v.message===c.message && v.url===c.url && v.claim===c.claim && v.passage===c.passage)
  if(!scope || scope.official || index<0)return null
  const {topic,at,generation}=scope
  return orca.plugin.request('room.passage',{session:room.sessionId,topic,at,generation,index,bundle:true},{signal,timeoutMs:10500})
}

// A manual retry may spend only the disclosed, unused allowance. Record
// the reservation before dispatch and recheck topic, permissions and Stop.
async function retryPages(controller:Discussion,topic:number,at:number,generation:number,displayOnly=false,reserved=0){
  const store=(check:CheckRun)=>{if(displayOnly)room.pageReview=check;else room.factCheck=check}
  const chair=selectedChair()
  const target=room,run=room.adaptive
  const current=()=>target===room && active===controller && !controller.signal.aborted &&
    checkScope(room)?.generation===generation && checkScope(room)?.at===at
  const original=room.messages[topic]?.dispatch?.people??room.people
  const seats=reviewSeats(room,available.filter(id=>original.includes(id)),roster.viaOpenCode)
  const ceiling=Math.min(room.people.length>=3?19:16,run?.requests.ceiling??Infinity)
  let used=0
  const remaining=()=>Math.min(7-used,ceiling-reserved-Math.max(run?.requests.used??0,room.usage?.reduce((n,u)=>n+u.requests,0)??0))
  const time=600000-(run?.ms??0)
  const stop=()=>{if(controller.activeMs>=time)controller.abort()}
  const timer=setInterval(stop,100)
  const spend=async(turn:Turn,kind:'recheck'|'review'|'chair',data?:string):Promise<Answer>=>controller.request(async()=>{
    if(!current() || remaining()<1 || controller.activeMs>=time || !await currentSaved().catch(()=>false))return {error:'Check unavailable'}
    used++
    if(run){run.requests.used++;run.requests[kind]++;save()}
    if(!await writing || !current())return {error:'Check stopped'}
    if(data && chair)return requestChair(chair,{botId:chair.id,purpose:'summary',passageAnswer:true,discussion:data},controller.signal)
    const final=finalTurn(room,turn,kind)
    if('error' in final)return final
    return measured(seatName(turn.agent)+' · Source check',turn.model??'',()=>orca.plugin.request('room.reply',final,{signal:controller.signal,timeoutMs:115000}))
  })
  try{
    if(!current())return
    if(time<=0 || remaining()<1){
      store({topic,at,pages:{attempts:0,found:0,batch:false,rows:[],stop:'limit'}})
      return
    }
    const pages=await checkPages(room,seats,controller.signal,(c,s)=>controller.request(()=>lookupPassage(c,s)),turn=>spend(turn,'review'),current,{
      left:remaining,
      alternate:s=>anotherSource(room,seats,turn=>spend(turn,'recheck'),s,()=>current() && !mayRead(room),save),
      writer:chair?.agent,
      write:chair && room.autoChair && seats.length?data=>spend({access:'chat',agent:seats[0],prompt:''},'chair',data):undefined
    })
    if(current())store({topic,at,pages:{...pages,requests:used}})
  }finally{
    clearInterval(timer)
    if(run && room===target)run.ms=Math.min(600000,run.ms+controller.activeMs)
  }
}

// Official retries never dispatch a provider request.
async function retryFacts(){
  const scope=checkScope(room)
  if(active || savingPost || archiving || syncing || freshTopic || !scope) return
  if(!scope.webOn){notice('Web search is off. Turn it on to check sources.');return}
  const target=room,controller=new Discussion()
  active=pageCheck=controller
  const {topic,at,generation}=scope
  const previous=room.factCheck
  let started=false
  try{
    status.textContent='Checking facts...'
    controls()
    if(!await currentSaved() || target!==room || controller.signal.aborted) return
    started=true
    room.factCheck={topic,at,reason:'checking'}
    refresh()
    if(!scope.official){await retryPages(controller,topic,at,generation);return}
    const result=await controller.request(()=>orca.plugin.request('room.checkFacts',
      {...(target.sessionId?{session:target.sessionId}:{}),revision,topic,at,generation},{signal:controller.signal,timeoutMs:10000}))
    const now=checkScope(room)
    if(target!==room || active!==controller || !now?.webOn || now.topic!==topic || now.at!==at || now.generation!==generation) return
    const read=result.official && cleanRead(result.record)
    room.factCheck={topic,at,...(read?{read}:{reason:'unavailable'})}
  }catch{
    if(!started) notice('Save the meeting before trying again.')
  }finally{
    if(active===controller){
      if(started && target===room){
        if(!webOn(room) || checkScope(room)?.generation!==generation) room.factCheck=previous
        else if(controller.signal.aborted || room.factCheck?.reason==='checking')
          room.factCheck={topic,at,reason:controller.signal.aborted?'stopped':'unavailable'}
        save()
        await writing
      }
      if(active===controller){active=undefined;status.textContent='';refresh()}
    }
  }
}

async function followUp(job:Job,chairOnly?:ChairRequest,url?:string,committed?:Promise<boolean>,adaptive=false,deeper=false) {
  const {summary,retry,chair} = job
  notice()
  const projectId=room.projectId
  const controller:Discussion = new Discussion(projectId && job.project ? async()=>{
    const current=await library.currentContext(projectId,job.project)
    if(current && room.projectId===projectId && library.context()===job.project) return true
    if(active===controller && !controller.signal.aborted)
      notice(room.projectId!==projectId || library.context()!==job.project
        ? 'Project memory changed here. Discussion stopped. Send a message to use the current context.' : projectConflict)
    return false
  }:undefined)
  active = controller
  adaptiveRun=adaptive?{controller,started:false}:undefined
  notifyActivity()
  const before = room.messages.length
  let saveFailed=false
  let outcome
  let page
  let ran:AdaptiveState|undefined
  // Active time includes research and rounds, but excludes host pauses.
  let searches=0
  const check=room.factCheck?.reason==='checking'?room.factCheck:undefined
  let record:CheckRun['read']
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
      // Only a freshly committed host post enters this branch. A standalone
      // research cancellation leaves the discussion and manual paths intact.
      if(check) status.textContent='Checking facts...'
      await controller.request(()=>researchSubmission({ // The clock and the request count start here, with the search.
        room,chair,project:job.project,storage:orca.storage,signal:controller.signal,
        people:job.people.filter(id=>!job.viaOpenCode?.includes(id)),
        changed:()=>{if(active===controller) controls()},
        search:(input,signal,official)=>controller.request(async()=>{
          signal.throwIfAborted()
          // Read again when the search actually leaves. Nothing goes out once the host has asked to stay local.
          if(!webOn(room)) return {error:'Not sent. The host asked to stay local.'}
          const {session,index,at}=input
          const stop=()=>{void orca.plugin.request('room.cancelResearch',{session,index,at},{timeoutMs:2000}).catch(()=>{})}
          signal.addEventListener('abort',stop,{once:true})
          try{
            const run=()=>orca.plugin.request('room.research',input,{signal,timeoutMs:16000})
            // Anonymous official records use no advisor quota.
            if(!official) searches++
            const answer=await (official?run():measured(seatName(input.agent)+' · Research',input.model,run))
            if(check && official && answer.official && !signal.aborted) record=cleanRead(answer.record)
            return answer
          }finally{signal.removeEventListener('abort',stop)}
        })
      })).catch(()=>undefined)
      if(active!==controller || controller.signal.aborted) return
      if(check && room.factCheck===check){
        const scope=checkScope(room)
        room.factCheck={topic:check.topic,at:check.at,...(record?{read:record}:
          {reason:!scope?.webOn?'offline':!scope.official?'unsupported':room.research?.status==='cancelled'?'stopped':'unavailable'})}
      }
      if(room.research) save()
    }
    // Both Plan's Create/Refresh action and Summarize enter here. Ordinary
    // Chat turns and merely opening a saved Plan never make a paid request.
    const checkDiscussion=async(reserved=0)=>{
      const scope=checkScope(room)
      if(!scope || scope.official || controller.signal.aborted || room.adaptive || room.review)return
      status.textContent='Checking facts...'
      pageCheck=controller
      controls()
      await writing
      if(!controller.signal.aborted && active===controller && await currentSaved().catch(()=>false))
        await retryPages(controller,scope.topic,scope.at,scope.generation,!room.factCheck,reserved)
      if(pageCheck===controller) pageCheck=undefined
      if(active===controller)save()
    }
    if(summary){
      const previous=room.factCheck?.pages??room.pageReview?.pages
      await checkDiscussion(1)
      const reviewed=room.factCheck?.pages??room.pageReview?.pages
      const text=checkedSummary(reviewed)
      // Do not ask a second writer to replace an independently checked brief.
      if(chair && room.autoChair && text && reviewed!==previous && !controller.signal.aborted &&
          active===controller && reviewed?.through===room.messages.length && room.messages.length<capacity){
        room.messages.push({by:'chair',chairName:chair.name,phase:'synthesis',text,at:Date.now(),summary:true,outcome:'open'})
        save()
        return
      }
    }
    if(controller.signal.aborted || active!==controller)return
    if (chairOnly && chair) {
      outcome=await callChair(chair,chairOnly,controller)
      return
    }
    if (url) {
      status.textContent = 'Capturing desktop and phone views…'
      controls()
      // A page read is a web request too. It is not made once the host has asked to stay local.
      page = await controller.request(async()=>webOn(room)?orca.plugin.request('room.page', { url }, { signal: controller.signal, timeoutMs: 36000 }):null).catch(() => null)
      if (controller.signal.aborted) return
      notice(page ? new URL(page.url).hostname + (page.capture ? ' · Desktop and phone views captured' : ' · Text only. Could not capture the layout.')
        : 'Could not read this page directly. Participants can still use web search.')
    }
    const usageLabel:Partial<Record<RequestKind,string>>={review:' · Evidence review',recheck:' · Recheck'}
    // The web choice and the notes are read again here, inside the callback that runs when the request actually leaves:
    // after the queue, after a pause and after the context check. Nothing built earlier is sent with web access once the
    // host has asked to stay local, and a recheck is then not sent at all.
    const send=(turn:Turn,signal:AbortSignal,completed?:(answer:Answer)=>void,kind?:RequestKind,final?:()=>Turn|{error:string})=>
      controller.request(async():Promise<Answer>=>{
        if(signal.aborted) return {error:'Meeting stopped.'}
        const built=final?final():turn
        const now='error' in built?built:finalTurn(room,built,kind)
        if('error' in now) return {error:now.error}
        const written=nowWriting(now.agent,seatName(now.agent),chatIdentity(now.agent,now.model),kind==='review' || kind==='recheck')
        return measured(seatName(now.agent)+(kind && usageLabel[kind] || ''),now.model??'',
          ()=>orca.plugin.request('room.reply', now, { signal, timeoutMs: 115000 })).finally(written)
      },completed)
    const consult=(request:ChairRequest,signal:AbortSignal)=>controller.request(()=>signal.aborted?Promise.resolve({error:'Meeting stopped.'}):requestChair(chair!,request,signal))
    const targetRoom=room
    if(adaptive && adaptiveRun?.controller===controller){
      adaptiveRun.started=true
      controls()
    }
    if(adaptive) ran=await adaptiveMeeting({room,lookup:(c,s)=>controller.request(()=>lookupPassage(c,s)),job:{...job,page},positions:true,deeper,signal:controller.signal,reply:send,consult,
      sources:()=>reviewSources(room,chair),now:()=>controller.activeMs,research:room.web,before:{ms:controller.activeMs,searches},
      tick:state=>{
        if(active!==controller || room!==targetRoom || state.stop) return
        status.textContent=adaptiveLine(state)
        const line=document.getElementById('atlasRun')
        if(line && !line.hidden) line.textContent='Adaptive · '+adaptiveSummary(state)
      },
      changed:state=>{
        if(active!==controller || room!==targetRoom) return
        // Round, step, time and requests beside the composer. The brief carries the reason.
        status.textContent=state.stop?'':adaptiveLine(state)
        refresh()
        save()
      }})
    if(ran?.stop==='incomplete') outcome='incomplete'
    // Nothing was sent when the adaptive run declined. The fixed format takes over.
    if(!ran && adaptiveRun?.controller===controller) adaptiveRun=undefined
    if(!ran && !deeper) outcome = await discuss(room, { ...job, page }, controller.signal,send,
      s => {
        if (active !== controller) return
        const speakers = s.thinking.map(seatName).join(', ')
        status.textContent = s.phase==='opening' || s.phase==='challenge'
          ? (s.phase==='opening' ? 'Independent views' : 'Challenges')+' · '+s.completed+' of '+(s.thinking.length+(s.completed??0))+' received'
          : s.moderating ? s.moderating + ' is reviewing the discussion…'
          : !speakers ? '' : summary ? speakers + ' is summarizing…'
          : speakers + (s.thinking.length === 1 ? ' is thinking…' : ' are thinking…')
        refresh()
      }, consult)
    if(!ran && !summary && job.debate && !job.retry && !deeper && !job.continuing)await checkDiscussion()
  } finally {
    if (page?.capture) void orca.plugin.request('room.release',{capture:page.capture}).catch(() => {})
    if (active === controller) {
      // Preserve the check corresponding to this discussion for Send.
      const finished=planResult(room)
      // A bare option or imperative has no asserted premise. Preserve plain
      // preference/action plans only when there is no supporting prose.
      const choice=finished && !room.review && !citations(room).length && finished.text.trim().split(/\r?\n/).every(line=>
        /^(?:Recommendation|Next step|Next action)\s*[-—:]\s*(?:[\p{L}]+|(?:Proceed|Wait|Reserve|Choose|Book|Schedule|Try|Pick|Use|Ask|Meet)(?: [\p{L}]+){1,3})\.?$/iu.test(line) &&
        !/\b(is|are|was|can|if|when|because|only|unless|not|since|after|before|requires|supports|works|costs|has|with)\b/i.test(line))
      if(!saveFailed && !choice && !room.factCheck && finished && room.messages.indexOf(finished)>=before &&
          finished.outcome!=='waiting' && !finished.error){
        const scope=checkScope(room)
        if(scope){
          room.factCheck=!controller.signal.aborted && room.pageReview?.pages?room.pageReview:{topic:scope.topic,at:scope.at,reason:controller.signal.aborted?'stopped':scope.webOn?'unsupported':'offline'}
          save()
        }
      }
      if(check && !saveFailed && (controller.signal.aborted || room.factCheck===check)){
        room.factCheck={topic:check.topic,at:check.at,reason:'stopped'}
        save()
      }
      if(outcome==='retryPassed' || (job.continuing && !retry) || controller.signal.aborted ||
          room.messages.slice(before).some(m=>m.passedChallenge)) save()
      // The discussion is closed behind the answer, so say here why an advisor is missing, such as a signed-out tool.
      const why=[...new Set(room.messages.slice(before).filter(m=>m.error && m.by!=='chair').map(m=>m.text))]
      if(outcome==='incomplete') notice(['Nexus needs answers from two advisors to finish.',...why,'Choose Retry once that is fixed, or ask a new question.'].join(' '))
      else if(!controller.signal.aborted && room.messages.slice(before).some(m=>m.alone)) notice([aloneNote,...why,'Choose Retry to add the missing answer.'].join(' '))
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
        if(/^Note added\./.test(el('notice').textContent??'')) notice()
        active=undefined
        status.textContent = unsaved ? '' : saveFailed ? 'Not sent · Save failed' : controller.signal.aborted ? 'Stopped · Reply to continue'
          : outcome==='pending' ? '' : room.messages.length === before ? (retry ? seatName(retry) + ' had nothing to add.' : 'Nobody had anything to add.')
          : outcome === 'paused' ? 'Discussion paused. Send a new question when ready.' : ''
        refresh()
      }
    }
  }
}

async function download(file: 'Brief' | 'Transcript') {
  try {
    // The full review, with sources and reviewers, travels with both exports.
    const data = (file === 'Brief' ? brief(room) : transcript(room.messages))+(room.review ? '\n'+reviewText(room.review) : '')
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

// One select offers three choices. Stored meetings keep format and length apart
// so every earlier meeting, board and phone start reads as before.
function formatFields(choice:string):{format:'chat'|'debate';length?:'adaptive'|'fixed'}{
  return choice==='chat' ? {format:'chat'} : {format:'debate',length:choice==='adaptive'?'adaptive':'fixed'}
}
function formatChoice(saved:{format?:'chat'|'debate';length?:'adaptive'|'fixed'}){
  return saved.format==='chat' ? 'chat' : saved.length==='adaptive' ? 'adaptive' : 'debate'
}
function ceilingText(bounds:ReturnType<typeof adaptiveBounds>){
  return 'Up to '+bounds.requests+' requests. Stops within '+Math.round(bounds.ms/60000)+' minutes. Up to '+bounds.rounds+
    ' automatic rounds check the most important gaps. Stop at any time.'
}
function topicHint(){
  const count=eligible(room.people,access.value).length
  const chair=selectedChair()
  const bounds=adaptiveBounds(count,{positions:true,chair:!!chair && room.autoChair,research:room.web})
  el('topicHint').textContent=select('topicFormat').value==='adaptive' && count>=2
    ? 'Up to '+bounds.requests+' requests · '+bounds.ms/60000+' min limit' : ''
}
function beginMeeting(people:Agent[],models:Models,preferences:Preferences,mode:string,format:string,focus:string=defaultFocus,projectId?:string) {
  voice.reset()
  room = { ...room, messages: [], notes: '', pins: [], people:[...people], models, preferences, web:mode!=='chat',
    ...formatFields(format),focus:isFocusMode(focus)?focus:defaultFocus }
  if(format==='chat') delete room.length
  delete room.review
  delete room.adaptive
  delete room.state
  delete room.name
  delete room.archiveSource
  delete room.factCheck
  delete room.pageReview
  delete room.usage
  delete room.research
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
  const stored=saved?meetingContent(saved):null
  const local=meetingContent(room)
  if(opened) return stored===opened.stored && local===opened.restored
  return stored===local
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
      delete restored.research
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
        notice('Reopened a copy. No requests sent. Review '+advisorsName+' before continuing.')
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
  // A chair may have gone offline since the phone showed the price.
  // Fewer requests fit the offer. Adding one requires a refreshed offer.
  if(format==='adaptive' && (input.ceiling??0)<adaptiveBounds(people.length,{positions:true,
    chair:!!selectedChair() && room.autoChair,research:web}).requests) return 'options'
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
  if(format!=='adaptive') delete room.length
  return sendOpening(previous,text,firstAt)
}

async function controlMeeting(action:PhoneControl):Promise<PhoneIssue|undefined>{
  if(savingPost) return 'busy'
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
  // The same step as the desktop button. It lifts the host's own note, never Chat only, and sends nothing.
  if(action==='webOn'){
    if(!room.web || webHint(room)!==webOffLine || room.messages.length>=capacity) return 'changed'
    room.messages.push(webBack(guiding()))
    refresh(false)
    return
  }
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
  if(action==='checkFacts'){
    if(active || freshTopic || !checkScope(room) || !webOn(room)) return 'changed'
    void retryFacts()
    return
  }
  if(action==='deeper') return run('deeper')===true?undefined:'changed'
  if(action==='answer' || action==='resumeViews' || action==='challenges'){
    if(active || freshTopic) return 'busy'
    // A stale recovery tap must never turn into a new paid chat round.
    const recovery=debateRecovery(room,eligible(room.people,access.value))
    if(action==='answer' && (recovery.hostIndex<0 || recovery.hostIndex!==room.messages.length-1)) return 'changed'
    if((action==='answer'?'continue':action)!==recovery.action || !recovery.canRun) return 'changed'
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
        // Pressed in an earlier topic, or before the web restriction last changed: refused, and the phone says so.
        : claim.control ? (claim.stamp!==controlStamp(room) ? 'changed' : await controlMeeting(claim.control))
        // Written as a note for a meeting that has since finished or been replaced: refused, never sent as a new request.
        : staleNote(claim.note,guiding(),room.messages) ? 'ended'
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
  btn('archive').onclick=()=>void toggleArchive()
  document.querySelectorAll('.advisorsName').forEach(name=>{name.textContent=advisorsName})
  btn('peopleTab').setAttribute('aria-label',advisorsName+' and models')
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
      const brief=atlasBrief(room),plain=brief.plain,d=plain?.decision
      const card=[plain?.advice??brief.text,...d?.why??[],d?.split,d?.weak,d?.change,d?.first??plain?.step,
        ...plain?.checked.map(f=>f.text)??[],...brief.recordSources??[]].filter(Boolean).join('\n\n')
      const data=transcript(room.messages)+'\n## Final card\n\n'+card+wholeText(brief)+'\n\n## Private notes\n\n'+room.notes+
        '\n\n## Unsent draft\n\n'+topic.value+'\n\n## Complete meeting record\n\n'+JSON.stringify(room,null,2)
      const suggestedName='Nexus private recovery.md',mimeType='text/markdown'
      if(orca.files) await orca.files.saveAs({suggestedName,mimeType,data})
      else {
        const a=document.createElement('a')
        a.download=suggestedName
        a.href=URL.createObjectURL(new Blob([data],{type:mimeType}))
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }
    }catch{notice('Export failed. Keep this panel open and try again.')}
  }
  // The host's own control. It lifts a note that turned web search off. It cannot switch on a meeting started as Chat only.
  btn('webBack').onclick = () => {
    if(!room.web || savingPost || !webHint(room).startsWith(webOffLine) || room.messages.length>=capacity) return
    room.messages.push(webBack(guiding()))
    refresh(true)
    controls()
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
  btn('again').onclick = () => run(btn('again').dataset.action==='deeper'?'deeper':'again')
  btn('recap').onclick = () => run('summary')
  btn('createPlan').onclick = () => {
    void run('summary')
  }
  btn('stop').onclick = () => active?.abort()
  btn('replaceKeep').onclick=()=>(el('replaceDialog') as HTMLDialogElement).close()
  btn('replaceConfirm').onclick=()=>{
    ;(el('replaceDialog') as HTMLDialogElement).close()
    replaceConfirmed=true
    try{void run('send')}finally{replaceConfirmed=false}
  }
  btn('resume').onclick = () => void controlMeeting('resume')
  btn('new').onclick = btn('openNew').onclick = newMeeting
  btn('back').onclick = () => dialog.close()
  select('newAccess').onchange = setupState
  select('newFormat').onchange = setupState
  select('topicFormat').onchange = topicHint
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
      el('startHint').textContent = 'Your chairman is unavailable. Check Chair in '+advisorsName+'.'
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
  const stored=data?meetingContent(data as Partial<Room>):null
  room=restore(data,[])
  const restored=meetingContent(room)
  if(stored!==restored) opened={stored,restored}
  // Paint saved history independently of slow account/bot checks. Keep the
  // controls inert until the actual lineup, permissions and handlers are ready.
  const preview=room.messages.length>0
  if(preview){
    document.body.inert=true
    el('title').textContent=title(room)
    status.textContent='Checking advisors and chair…'
    // Choose the saved brief or discussion before the first frame. Account
    // checks can take seconds and must not switch the visible pane.
    atlas.render()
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
  // Start a new installation with advisors that can join a normal meeting. Full tools stay an explicit choice.
  if(!Array.isArray((data as Room|null)?.people)) room.people=available.filter(id=>!cliNeedsFull(id)).slice(0,2)
  const initial = await setup.load().catch(()=>{notice('Chair unavailable. Refresh in '+advisorsName+'.');return undefined})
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
