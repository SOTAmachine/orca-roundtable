import type { OrcaWorkerApi } from 'orca/worker'
import { ids, apiIds, apiAgent, needsFull, freeDeepSeek, type ApiAgent, maxPrompt, names, selectable, textAdvisor, validModel, supportsEffort, supportsFast } from './protocol.ts'
import { catalog } from './catalog.ts'
import { discover } from './roster.ts'
import { execute, locate } from './providers.ts'
import { deepSeek, validKey, verifyKey } from './deepseek.ts'
import { readPage } from './page.ts'
import { captureSite, type Images } from './capture.ts'
import { randomUUID } from 'node:crypto'
import { openAccounts, openCodeModel } from './accounts.ts'
import { local, configuredChair, consultChair, setupChair } from './chair.ts'
import { planReply } from './planApi.ts'
import { mobileController } from './mobile.ts'
import { registerLauncher } from './launcher.ts'

let closeMobile:(()=>void)|undefined
export function deactivate() { closeMobile?.(); closeMobile=undefined }

const secret = (agent:ApiAgent)=>agent+'-api-key'
export default function activate(orca: OrcaWorkerApi) {
  registerLauncher(orca)
  closeMobile = mobileController(orca)
  let setupQueue = Promise.resolve()
  orca.panels.handle('room.chairSetup', (input, {signal}) => {
    const result = setupQueue.then(()=>setupChair(orca.storage,input,signal))
    setupQueue = result.then(()=>{})
    return result
  })
  orca.panels.handle('room.chair', async (request, {signal}) => {
    await setupQueue
    const chair = await configuredChair(orca.storage)
    if (!chair || request?.botId !== chair.bot.id || (request.purpose === 'moderate' && !chair.automatic)) {
      return {error:'This chairman is not enabled for that request.'}
    }
    return consultChair(request,signal)
  })
  const protectedStore = async () => (await orca.host.call('secrets.protection', {})).status === 'os-keyring'
  const readKey = async (id:ApiAgent) => await protectedStore() ? orca.secrets.get(secret(id)) : null
  orca.panels.handle('room.openAccounts',(_, {signal})=>openAccounts(signal,local))
  orca.panels.handle('room.models',async (input,{signal})=>{
    const id = input?.agent
    const viaOpenCode = apiAgent(id) && (await directory()).roster.viaOpenCode?.includes(id)
    return catalog(id,signal,()=>apiAgent(id)?readKey(id):Promise.resolve(null),local,viaOpenCode)
  })
  // Keep images in the worker. Only an opaque handle crosses the panel bridge.
  const captures = new Map<string, Images>()
  orca.panels.handle('room.page', async (input, { signal }) => {
    if (typeof input?.url !== 'string' || input.url.length > 2048 || signal.aborted) return null
    const result = await captureSite(input.url,signal, message => orca.log(message)).catch(() => {
      orca.log('Browser capture failed to initialize')
      return null
    })
    if (signal.aborted) return null
    if (!result) return readPage(input.url,signal)
    const capture = randomUUID()
    if (captures.size >= 4) captures.delete(captures.keys().next().value!)
    captures.set(capture,result.images)
    setTimeout(() => captures.delete(capture), 18 * 60_000).unref()
    return { ...result.page, capture }
  })
  orca.panels.handle('room.release', input => captures.delete(input?.capture))
  // Share a single read across parallel speakers. Explicit refresh always bypasses the cache.
  let pending: ReturnType<typeof discover> | undefined
  let expires = 0
  function directory(refresh = false) {
    if (!pending || refresh || Date.now() >= expires) {
      expires = Date.now() + 15000
      pending = Promise.all(apiIds.map(async id=>validKey(await readKey(id).catch(()=>null))?id:null))
        .then(keys=>discover(keys.filter((id):id is ApiAgent=>id!==null),AbortSignal.timeout(8500)))
    }
    return pending
  }
  orca.panels.handle('room.roster', async () => (await directory(true)).roster)
  orca.panels.handle('room.agents', async () => {
    const {roster} = await directory()
    return ids.filter(id=>selectable(roster.states[id]))
  })
  orca.panels.handle('room.connect', async (input, { signal }) => {
    try {
      if (!await protectedStore()) return { error: 'OS-protected storage is unavailable. No key was saved.' }
      const id = input?.agent ?? 'deepseek'
      if (!apiAgent(id) || !validKey(input?.apiKey)) return { error: 'Enter a valid API key.' }
      // A public model list cannot verify a private key. Only DeepSeek verifies on save.
      const check = id==='deepseek' ? await verifyKey(input.apiKey,signal) : {error:undefined}
      if (check.error || signal.aborted) return { error: check.error ?? 'Stopped.' }
      await orca.secrets.set(secret(id), input.apiKey)
      pending = undefined
      return {}
    } catch {
      return { error: 'Could not save the key in Orca’s protected storage.' }
    }
  })
  orca.panels.handle('room.disconnect', async input => {
    const id = input?.agent ?? 'deepseek'
    if (!apiAgent(id)) return {error:'Unknown provider.'}
    try {
      await orca.secrets.delete(secret(id))
      pending = undefined
      return {}
    } catch {
      return { error: 'Could not remove the DeepSeek key. Try again.' }
    }
  })
  orca.panels.handle('room.reply', async (turn, { signal }) => {
    if (!turn || !ids.includes(turn.agent) || typeof turn.prompt !== 'string' ||
        !turn.prompt.trim() || turn.prompt.length > maxPrompt) {
      return { error: 'Invalid speaker or prompt.' }
    }
    const { agent, prompt, access = 'chat', model = '' } = turn
    if (!['chat', 'web', 'full'].includes(access) || !validModel(model) ||
        (turn.effort !== undefined && !supportsEffort(agent,turn.effort)) ||
        (turn.fast !== undefined && (!supportsFast(agent) || typeof turn.fast !== 'boolean'))) {
      return { error: 'Invalid tool mode or model ID.' }
    }
    if (turn.viaOpenCode) {
      if (!apiAgent(agent) || access!=='full' || turn.capture) return {error:'OpenCode connections require Full tools and accept text only.'}
      const {roster} = await directory()
      if (!roster.viaOpenCode?.includes(agent)) return {error:'Connection changed. Refresh from Orca in People.'}
      const command = locate('opencode','full',openCodeModel(agent,model))
      if (!command) return {error:'OpenCode unavailable. Refresh from Orca in People.'}
      return execute('opencode',command,prompt,signal)
    }
    if (textAdvisor(agent) && turn.capture) return { error:'This advisor accepts page text only.' }
    const images = turn.capture && access !== 'chat' ? captures.get(turn.capture) : undefined
    if (turn.capture && !images) return { error:'Website images expired. Retry to capture the page again.' }
    if (apiAgent(agent)) {
      const key = await readKey(agent).catch(()=>null)
      return agent==='deepseek' ? deepSeek(key,prompt,access,model,signal,fetch,images)
        : planReply(agent,key,model,prompt,signal)
    }
    const {roster,homes} = await directory()
    const state = roster.states[agent]
    if (state === 'signin') return {error:'Sign in to ' + names[agent] + ' and refresh People.'}
    if (state === 'profile') return {error:'Could not match the selected Orca account. Check People.'}
    if (state === 'missing') return {error:names[agent] + ' is unavailable. Refresh People.'}
    if (agent==='opencode' && model===freeDeepSeek && !roster.freeDeepSeekListed) {
      return {error:'DeepSeek Free is unavailable in OpenCode. Refresh from Orca in People. No paid model was used.'}
    }
    if (needsFull(agent,model) && access!=='full') return {error:names[agent]+' requires Full tools because it can read files.'}
    const command = locate(agent, access, model, turn)
    if (!command) return { error: names[agent] + ' is unavailable. Check the CLI installation.' }
    if (agent === 'codex' || agent === 'claude') command.accountHome = homes[agent]
    return execute(agent, command, prompt, signal, 105000, images)
  })
}
