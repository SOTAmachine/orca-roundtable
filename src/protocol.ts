export const cliIds = ['codex', 'claude', 'gemini', 'grok', 'antigravity', 'copilot', 'cursor', 'kimi', 'opencode', 'devin', 'glm'] as const
export const apiIds = ['opencodego','minimax','deepseek'] as const
export type ApiAgent = typeof apiIds[number]
export const ids = [...cliIds, ...apiIds] as const
export type Agent = typeof ids[number]
export type CliAgent = typeof cliIds[number]
export const names = { codex: 'Codex', claude: 'Claude', gemini: 'Gemini', grok: 'Grok', antigravity:'Antigravity', copilot:'Copilot', cursor:'Cursor', kimi:'Kimi', opencode:'OpenCode', opencodego:'OpenCode Go', devin:'Devin', minimax:'MiniMax', glm:'GLM', deepseek: 'DeepSeek', you: 'You', chair:'Chair' }
export const providerNames = {...names, copilot:'GitHub Copilot', grok:'Grok (xAI)', deepseek:'DeepSeek API',
  gemini:'Gemini CLI (legacy)', glm:'GLM Coding Plan'}
export const providerOrder:Agent[] = ['codex','claude','antigravity','gemini','grok','opencode','opencodego','devin','minimax','cursor','copilot','glm','deepseek','kimi']
export function apiAgent(id:unknown): id is ApiAgent { return apiIds.some(a=>a===id) }
export const freeDeepSeek = 'opencode/deepseek-v4.1-flash-free'
export function needsFull(id:Agent, model='') {
  return id==='cursor' || (id==='opencode' && model!==freeDeepSeek) || id==='devin' || id==='glm'
}
export const modelDefaults = {deepseek:'deepseek-flash',glm:'glm-5.3',minimax:'MiniMax-M2.7',opencodego:'deepseek-v4-pro'}
export type AgentState = 'ready' | 'local' | 'signin' | 'missing' | 'profile' | 'connect' | 'unverified' | 'incompatible' | 'unknown'
export type Roster = { states: Record<Agent, AgentState>; synced: boolean; deepSeekInOrca: boolean; codexIssue?:string; freeDeepSeekListed?:boolean; usageOnly?:Agent[]; viaOpenCode?:ApiAgent[]; extra?:string[] }
export function selectable(state: AgentState) { return state === 'ready' || state === 'local' || state === 'unverified' }
export function textAdvisor(id:Agent): id is Exclude<Agent,'codex'|'claude'|'gemini'|'grok'|'deepseek'> {
  return id!=='codex' && id!=='claude' && id!=='gemini' && id!=='grok' && id!=='deepseek'
}
export type Bot = { id:string; name:string; agent:string }
export type ChairCheck = {requestId:string;headerId:string}
export type ChairRequest = {check?:ChairCheck; botId:string; purpose:'guide'|'summary'|'moderate'|'mention'; discussion:string; remaining?:number; focus?:import('./focus.ts').FocusMode; project?:string }
export type ChairAnswer = {text:string; name:string} | {error:string;conflict?:boolean;notSent?:boolean;check?:ChairCheck}
export type BotList = {bots:Bot[]; error?:string}
export function chairIdentity(name:string, product:'Nexus'|'Parallax'|'Roundtable'='Nexus') {
  return 'You are ' + name + ', the advisory chair for ' + product + '. Keep independent views focused on the host’s question, surface disagreements and recommend a next step. Advise only. Never execute tasks or contact others.'
}
export type ChairSetup =
  | {step:'welcome'|'off'}
  | {step:'pending'; name:string; automatic:boolean; prepared?:boolean}
  | {step:'linked'; bot:Bot; enabled:boolean; automatic:boolean; available:boolean}
export type ChairAction =
  | {action:'status'|'skip'}
  | {action:'relink'|'begin'|'prepare'|'check'|'connect'; name:string; automatic:boolean}
  | {action:'unlink'; id:string}
  | {action:'update'; id:string; enabled:boolean; automatic:boolean}
export type ChairResult = ChairSetup | {error:string}
export type Page = { url: string; text: string; capture?: string }
export type Message = { by: Agent | 'you' | 'chair'; model?:string; qualified?:boolean; chairName?:string; text: string; at?: number; round?: number; summary?: boolean; error?: boolean; searched?: boolean; visual?: boolean; replyTo?: number; newTopic?: boolean
  phase?:'opening'|'challenge'|'synthesis'
  retryClosed?:boolean
  earlierReview?:boolean
  passedChallenge?:boolean
  interrupted?:Agent[]
  dispatch?:{debate:boolean;people:Agent[];directChair?:string}
  chairRetry?:Pick<ChairRequest,'botId'|'purpose'|'check'>
  outcome?:'open'|'waiting'|'research'|'decided'
}

// The seat routes replies. Its selected model determines the name in the room.
export function chatIdentity(id:Message['by'], model?:string) {
  if (id==='opencodego' && model==='') model=modelDefaults.opencodego
  if ((id==='opencode' || id==='opencodego') && typeof model==='string' &&
      /^(?:deepseek\/|(?:[^/]+\/)?deepseek(?:$|[-.:_]))/i.test(model)) return 'deepseek'
  return id
}
export function attribution(id:Agent, models:Partial<Models>, people:Agent[]):Pick<Message,'by'|'model'|'qualified'> {
  const model = id==='opencodego' && models[id]==='' ? modelDefaults.opencodego : models[id]
  if (chatIdentity(id,model)===id) return {by:id}
  const duplicate = people.some(other=>other!==id && chatIdentity(other,models[other])==='deepseek')
  return {by:id,model,...(duplicate?{qualified:true}:{})}
}
export function chatName(id:Agent, models:Partial<Models>, people:Agent[]) {
  return speaker(attribution(id,models,people))
}
export function speaker(m: Pick<Message,'by'|'model'|'qualified'|'chairName'>) {
  if (m.by==='chair' && m.chairName) return m.chairName
  const identity = chatIdentity(m.by,m.model)
  return names[identity]+(identity!==m.by && m.qualified ? ' ('+names[m.by]+')' : '')
}
export type Access = 'chat' | 'web' | 'full'
export type Models = Record<Agent, string>
export const effortLevels = ['none','minimal','low','medium','high','xhigh','max'] as const
export type Effort = typeof effortLevels[number]
export type Tuning = {effort?:Effort; fast?:boolean}
export type Preferences = Partial<Record<Agent,Tuning>>
export type ModelOption = {id:string; label:string; efforts:Effort[]; defaultEffort?:Effort; fast:boolean; isDefault?:boolean}
export type Catalog = {models:ModelOption[]; source:'orca'|'deepseek'|'suggestions'|'opencodego'|'minimax'}
export function supportsEffort(id:Agent, value:unknown):value is Effort {
  return effortLevels.some(e=>e===value) && (id==='codex' ||
    (id==='claude' && value!=='minimal' && value!=='none') || (id==='antigravity' && value!=='minimal'))
}
export function supportsFast(id:Agent) { return id==='codex' || id==='claude' }
export function tuningFor(id:Agent, value?:Tuning):Tuning {
  return {
    ...(supportsEffort(id,value?.effort) ? {effort:value.effort} : {}),
    ...(supportsFast(id) && typeof value?.fast==='boolean' ? {fast:value.fast} : {})
  }
}
export type Turn = { agent: Agent; prompt: string; access?: Access; model?: string; viaOpenCode?:boolean; capture?: string } & Tuning
export function validModel(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || /^[a-zA-Z0-9][a-zA-Z0-9._:/@+\[\]-]{0,159}$/.test(value))
}
export type Answer = ({ text: string; searched?: boolean } | { error: string }) & {meter?:import('./usage.ts').Meter}
export type SpeechRequest={action:'speak';text:string}|{action:'listen'|'finish'|'cancel';id:string}|{action:'microphoneSettings'}
export type SpeechResult={text?:string;truncated?:boolean;error?:string;permissionDenied?:boolean;engine?:'parakeet'}
export const maxPrompt = 24000
export const maxReply = 4000

export type PhoneStart = {text:string;people:Agent[];format:'chat'|'debate';web:boolean;models?:Partial<Models>;focus?:import('./focus.ts').FocusMode}
export const phoneControls = ['pause','resume','continue','resumeViews','challenges','retryChair','checkChair','brief','end'] as const
export type PhoneControl = typeof phoneControls[number] | `retryAdvisor:${number}`
export type PhoneActivity = 'checkChair'|'running'|'paused'|'idle'|'retryChair'|'archived'|'full'
export type PhoneLineup = {people:Agent[];chair:string;viaOpenCode:Agent[]}
export type PhoneIssue = 'options'|'dialog'|'busy'|'draft'|'archive'|'save'|'advisors'|'changed'|'tools'|'unavailable'|'shared'|'capacity'|'unclaimed'|'missing'|'ambiguous'
export type PhoneStatus = {enabled:boolean;ready:boolean;error?:string;workspaces?:{name:string;id:string}[]}

export const installedVersion='0.1.8'
export type UpdateInfo={installed:string;latest?:string;nextCheck:number;laterUntil?:number}

declare module 'orca' {
  interface PluginPanelEvents {
    'room.updateDeferred': UpdateInfo
    'room.speechLevel': {id:string;level:number}
    'room.mobileEnded': {}
    'room.mobileMessage': {id:string}
    'room.phoneChanged': {}
  }
  interface PluginRequests {
    'room.executionReview': {input:import('./execution.ts').Version;output:import('./execution.ts').Review}
    'room.executionSend': {input:import('./execution.ts').Confirmation;output:import('./execution.ts').Delivery}
    'room.updates': {input:{later?:string};output:UpdateInfo}
    'room.updatePage': {input:{version:string};output:boolean}
    'room.pasteText': {input:Record<string,never>;output:{text?:string}}
    'room.archiveEdit': {input:{key:string;expected:unknown;name?:string;confirmDelete?:true};output:{changed:boolean}}
    'room.commit': {input:{writeId?:string;expected:string|null;room:import('./meeting.ts').Room};output:{revision:string}|{changed:true}}
    'room.libraryCommit': {input:import('./project.ts').LibraryEdit;output:{changed:boolean}}
    'room.speech': {input:SpeechRequest;output:SpeechResult}
    'room.mobile': { input: {action:'status'|'open'|'offer'|'stop';firstAt?:number;participate?:boolean;manage?:boolean;activity?:PhoneActivity;chair?:string;viaOpenCode?:Agent[];people?:Agent[]}; output: {active:boolean;participate?:boolean;error?:string} }
    'room.phone': {input:{action:'enable'|'disable'|'status'|'reopen';workspace?:string};output:PhoneStatus}
    'room.mobileClaim': {input:{id:string};output:{text:string;firstAt:number;expires:number;start?:PhoneStart;control?:PhoneControl}|null}
    'room.phoneConfirm': {input:{id:string};output:boolean}
    'room.mobileAck': {input:{id:string;accepted:boolean;chair?:string;viaOpenCode?:Agent[];activity?:PhoneActivity;issue?:PhoneIssue};output:boolean}
    'room.mobileActivity': {input:{firstAt:number;activity:PhoneActivity;lineup?:PhoneLineup};output:boolean}
    'room.agents': { output: Agent[] }
    'room.openAccounts': { output:boolean }
    'room.roster': { output: Roster }
    'room.models': { input: {agent:Agent}; output: Catalog }
    'room.chairSetup': { input: ChairAction; output: ChairResult }
    'room.chairStatus': { input:{botId:string}; output:{ready:boolean;message:string} }
    'room.chair': { input: ChairRequest; output: ChairAnswer }
    'room.page': { input: { url: string }; output: Page | null }
    'room.release': { input: { capture: string }; output: boolean }
    'room.connect': { input: { apiKey: string; agent?:ApiAgent }; output: { error?: string } }
    'room.disconnect': { input: {agent:ApiAgent} | undefined; output: { error?: string } }
    'room.reply': { input: Turn; output: Answer }
  }
}
