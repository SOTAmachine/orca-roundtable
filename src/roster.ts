import { isAbsolute } from 'node:path'
import { local } from './chair.ts'
import { apiIds, ids, cliIds, freeDeepSeek, type ApiAgent, type Agent, type CliAgent, type Roster } from './protocol.ts'
import { applyLogins, openCodeAccounts } from './accounts.ts'
import { locate } from './providers.ts'
import { resolveCodex, type Selection } from './windowsCodex.ts'

// Account identifiers, paths and usage details must never cross the panel bridge.
export type Directory = { roster:Roster; homes:Partial<Record<'codex'|'claude',string>>; codex?:Extract<Selection,{file:string}> }
type Connected = boolean | readonly ApiAgent[]
export function directory(installed:any, accounts:any, connected:Connected,
  present:(id:CliAgent)=>boolean = id=>!!locate(id)): Directory {
  const enabled = Array.isArray(installed?.agents) ? new Set(installed.agents.map((a:any)=>a.id)) : null
  const limits = accounts?.rateLimits
  const states = {} as Roster['states']
  const homes: Directory['homes'] = {}
  for (const id of cliIds) {
    const runtime = id==='glm' ? 'opencode' : id
    if ((enabled && !enabled.has(runtime)) || !present(runtime)) {
      states[id] = 'missing'
      continue
    }
    const profile = accounts?.[runtime]
    const usage = limits?.[id]
    // A missing usage meter (notably Gemini) does not imply a signed-out CLI.
    states[id] = usage?.status === 'ok' ? 'ready' : 'local'
    // Only the system identity can safely be matched for these CLIs.
    if ((runtime==='opencode' || runtime==='devin') && profile?.activeAccountId && profile.activeAccountId!=='system') {
      states[id] = 'profile'
      continue
    }
    if (id === 'codex' || id === 'claude') {
      const selected = profile?.activeAccountIdsByRuntime
        ? profile.activeAccountIdsByRuntime.host : profile?.activeAccountId
      if (selected && selected !== 'system') {
        const match = profile.accounts?.find((a:any)=>a.id === selected && a.managedAuthRuntime !== 'wsl')
        if (typeof match?.home !== 'string' || !isAbsolute(match.home)) states[id] = 'profile'
        else {
          homes[id] = match.home
          states[id] = 'ready'
        }
      } else if (id === 'codex' && profile?.systemDefault?.hasAuth === true) states[id] = 'ready'
      else if (id === 'claude' && profile?.systemDefaultEmail) states[id] = 'ready'
    }
    if (id === 'antigravity') {
      const selected = profile?.selectedAccountId ?? profile?.activeAccountId
      const match = profile?.accounts?.find((a:any)=>a.id === selected)
      if (profile?.chatAgySignedOut) states[id] = 'signin'
      else if (selected && (!match || !profile.currentAccount?.email ||
        match.email !== profile.currentAccount.email)) states[id] = 'profile'
      else if (match || profile?.currentAccount?.identityKnown) states[id] = 'ready'
    }
    if (limits?.[id+'AuthConfigured'] === false ||
        (usage?.status !== 'ok' && /not signed in|no .+sign-in|sign in required/i.test(usage?.error ?? ''))) {
      states[id] = 'signin'
    }
  }
  if(states.glm!=='missing' && states.glm!=='profile') states.glm='unknown'
  const saved = typeof connected==='boolean' ? (connected ? ['deepseek'] : []) : connected
  for (const id of apiIds) states[id] = saved.includes(id) ? (id==='deepseek'?'ready':'unverified') : 'connect'
  const usageOnly:Agent[] = []
  if (limits?.minimaxApiKeyConfigured || limits?.minimaxCookieConfigured) usageOnly.push('minimax')
  if (limits?.opencodeGoApiKeyConfigured) usageOnly.push('opencodego')
  if (limits?.zcodePlanApiKeyConfigured) usageOnly.push('glm')
  if (limits?.deepseekApiKeyConfigured) usageOnly.push('deepseek')
  // Newly discovered agents are informational until they have a safe launch adapter.
  const extra = new Set<string>()
  for (const agent of enabled ? installed.agents : []) {
    if (agent?.id==='opencode2' && enabled?.has('opencode')) continue
    if (agent && !ids.includes(agent.id) && typeof agent.name==='string') extra.add(agent.name.slice(0,48))
  }
  for (const item of Object.values(limits ?? {}) as {provider?:string}[]) {
    const provider = item?.provider
    if (typeof provider==='string' && /^[a-z0-9-]{1,32}$/.test(provider) && provider!=='zcode' && provider!=='opencode-go' &&
        !ids.some(id=>id===provider)) extra.add(provider[0].toUpperCase()+provider.slice(1))
  }
  return { roster:{states,synced:!!enabled && !!accounts,deepSeekInOrca:usageOnly.includes('deepseek'),
    usageOnly,extra:[...extra]}, homes }
}

export async function discover(connected:Connected, signal:AbortSignal, call = local, list=openCodeAccounts,
  present?: (id:CliAgent)=>boolean,
  resolve:((signal:AbortSignal)=>Promise<Selection>)|undefined=process.platform==='win32' && !present ? resolveCodex : undefined) {
  const [agents,accounts,choice] = await Promise.all([
    call(['agent','installed'],signal).catch(()=>null),
    call(['account','list'],signal).catch(()=>null),
    resolve?.(signal)
  ])
  const result = directory(agents,accounts,connected,id=>id==='codex' && resolve ? !!choice : present?present(id):!!locate(id))
  const {roster} = result
  if(choice && roster.states.codex!=='missing'){
    if('file' in choice) result.codex=choice
    else if(roster.states.codex!=='profile'){
      roster.states.codex='incompatible'
      roster.codexIssue=choice.issue
    }
  }
  if (roster.synced && ['ready','local'].includes(roster.states.opencode)) {
    const [logins, catalog] = await Promise.all([
      list(signal).catch(()=>null),
      call(['agent','models','--agent','opencode'],AbortSignal.any([signal,AbortSignal.timeout(3500)])).catch(()=>null)
    ])
    if(logins) applyLogins(roster,logins)
    roster.freeDeepSeekListed = Array.isArray(catalog?.models) && catalog.models.some((m:any)=>m?.id===freeDeepSeek)
  }
  return result
}
