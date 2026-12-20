import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { locate } from './providers.ts'
import { apiIds, modelDefaults, type ApiAgent, type Roster } from './protocol.ts'

export const integrations = {opencodego:'opencode-go',minimax:'minimax',deepseek:'deepseek',glm:'zai-coding-plan'}

// Only match explicit provider identifiers in OpenCode's account listing. Model
// catalogs, account display names and Orca's billing meters do not prove access.
export function linkedProviders(list:any) {
  const rows = Array.isArray(list) ? list : list?.accounts ?? list?.integrations ?? list?.providers
  if (!Array.isArray(rows)) return []
  const known = new Set<string>()
  for (const row of rows) {
    if (!row || row.active===false || row.connected===false || row.disabled===true) continue
    // OpenCode 2 groups account records under the integration ID. An empty
    // group or a bare ID from a model catalog is not a connected account.
    if (Array.isArray(row.connections)) {
      if (typeof row.id==='string' && row.connections.some((c:any)=>c && typeof c.type==='string' &&
          c.type && c.active!==false && c.connected!==false && c.disabled!==true)) known.add(row.id)
      continue
    }
    const id = row.integrationID ?? row.integrationId ?? row.integration ?? row.providerID ?? row.providerId ?? row.provider
    if (typeof id==='string') known.add(id)
    else if (typeof id?.id==='string') known.add(id.id)
  }
  return [...apiIds,'glm' as const].filter(id=>known.has(integrations[id]))
}

export async function openCodeAccounts(signal:AbortSignal) {
  const command = locate('opencode')
  if (!command) throw Error('OpenCode unavailable')
  const {stdout} = await promisify(execFile)(command.file,['auth','list','--format','json'],{
    cwd:tmpdir(), signal, windowsHide:true, shell:false, timeout:3000, maxBuffer:256000, encoding:'utf8'
  })
  const list=JSON.parse(stdout)
  if(!Array.isArray(list) && !Array.isArray(list?.accounts ?? list?.integrations ?? list?.providers))
    throw Error('Unrecognized OpenCode login list')
  return linkedProviders(list)
}

export function applyLogins(roster:Roster, logins:(ApiAgent|'glm')[]) {
  if (!roster.synced || !['ready','local'].includes(roster.states.opencode)) return
  if(['unknown','signin','ready'].includes(roster.states.glm)) roster.states.glm=logins.includes('glm')?'ready':'signin'
  // Keep intentionally saved direct connections stable. No automatic billing switch.
  roster.viaOpenCode = apiIds.filter(id=>logins.includes(id) && roster.states[id]==='connect')
  for (const id of roster.viaOpenCode) roster.states[id]='ready'
}

export function openCodeModel(id:ApiAgent, model:string) {
  const prefix = integrations[id]+'/'
  return model.startsWith(prefix) ? model : prefix+(model || modelDefaults[id])
}

type Call = (args:string[],signal:AbortSignal)=>Promise<any>

// Invoked only from the explicit settings button. Use the exact native menu path,
// in one window, and stop at the account list. Never select a provider or sign in.
export async function openAccounts(signal:AbortSignal, call:Call) {
  const session = randomUUID()
  let windowId = ''
  let rows:string[] = []
  async function read(action:string,...args:string[]) {
    signal.throwIfAborted()
    const result = await call(['computer',action,'--app','Orca','--session',session,'--no-screenshot',
      ...(windowId ? ['--window-id',windowId] : []),...args],signal)
    const snapshot = result?.snapshot
    const id = String(snapshot?.window?.id ?? '')
    if (!id || id==='none' || (windowId && windowId!==id) || typeof snapshot.treeText!=='string') throw Error()
    windowId = id
    rows = snapshot.treeText.split('\n').map((line:string)=>line.trim())
  }
  function one(pattern:RegExp) {
    const matches = rows.filter(row=>pattern.test(row))
    if (matches.length!==1) throw Error()
    return matches[0].split(' ')[0]
  }
  try {
    await read('get-app-state','--max-elements','100')
    one(/^\d+ window Orca$/)
    if (!rows.some(row=>/^\d+ button Close settings$/.test(row))) {
      if (rows.some(row=>/^\d+ (dialog|menu) /.test(row))) return false
      await read('perform-secondary-action','--action','Expand','--element-index',
        one(/^\d+ button Account, Secondary Actions: Expand$/),'--full-tree')
      one(/^\d+ menu Account$/)
      await read('click','--element-index',one(/^\d+ menu item Settings$/),'--full-tree')
    }
    one(/^\d+ button Close settings$/)
    if (!rows.some(row=>/^\d+ heading AI Accounts$/.test(row))) {
      await read('click','--element-index',one(/^\d+ button AI Provider Accounts$/),'--full-tree')
    }
    one(/^\d+ heading AI Accounts$/)
    return true
  } catch { return false }
}
