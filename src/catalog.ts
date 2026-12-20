import { integrations } from './accounts.ts'
import { local } from './chair.ts'
import { listDeepSeekModels } from './deepseek.ts'
import { planModels } from './planApi.ts'
import { apiAgent, modelDefaults, ids, effortLevels, supportsEffort, supportsFast, validModel, type Agent, type ModelOption, type Catalog } from './protocol.ts'

const suggestions: Partial<Record<Agent,string[]>> = {
  codex:['gpt-6.3-astra','gpt-6.2-astra','gpt-6.2-sol'],
  claude:['sonnet','opus','haiku'],
  gemini:['auto','gemini-3.5-flash','gemini-3.1-flash-lite','gemini-2.5-pro'],
  minimax:[modelDefaults.minimax,'MiniMax-M3','MiniMax-M2.5'],
  opencodego:[modelDefaults.opencodego,'glm-5.3'],glm:[modelDefaults.glm,'glm-5.3-flash','glm-5.4'],
  grok:['grok-4.7'],deepseek:['deepseek-flash','deepseek-v4-pro']
}

// Pass only the names and launch settings that Ariadne’s Wake can use. In particular,
// long-running and delegating modes are outside the scope of a single advisor reply.
export function options(agent:Agent, rows:unknown): ModelOption[] {
  const seen = new Set<string>()
  const models:ModelOption[] = []
  if (!Array.isArray(rows)) return models
  for (const row of rows) {
    const id = row?.id
    if (!validModel(id) || !id || seen.has(id) || id==='default') continue
    seen.add(id)
    const label = typeof row.label === 'string' && row.label.trim() ? row.label.trim().slice(0,120) : id
    const efforts = effortLevels.filter(e=>supportsEffort(agent,e) && Array.isArray(row.efforts) &&
      row.efforts.some((item:{value?:string})=>item?.value===e))
    models.push({id,label,efforts,fast:supportsFast(agent) && row.supportsFastMode===true,
      ...(row.isDefault===true ? {isDefault:true} : {}),
      ...(efforts.includes(row.defaultEffort) ? {defaultEffort:row.defaultEffort} : {})})
    if (models.length>=250) break
  }
  return models
}

export async function catalog(agent:Agent, signal:AbortSignal, key:()=>Promise<unknown>, call=local, viaOpenCode=false):Promise<Catalog> {
  if (!ids.includes(agent)) throw Error('Unknown advisor')
  try {
    const prefix = agent==='glm' || (viaOpenCode && apiAgent(agent)) ? integrations[agent]+'/' : ''
    let rows
    if (prefix) {
      const data = await call(['agent','models','--agent','opencode'],signal)
      rows = data.models.filter((row:{id?:string})=>typeof row?.id==='string' && row.id.startsWith(prefix))
        .map((row:ModelOption)=>({...row,id:row.id.slice(prefix.length)}))
    } else if (agent==='deepseek') rows = await listDeepSeekModels(await key(),signal)
    else if (agent==='minimax' || agent==='opencodego') rows = await planModels(agent,await key(),signal)
    else rows = (await call(['agent','models','--agent',agent],signal)).models
    const models = options(agent,rows)
    if (models.length) return {source:!prefix && apiAgent(agent)?agent:'orca',models}
  } catch { /* Manual IDs and defaults still work without model discovery. */ }
  return {source:'suggestions',models:options(agent,suggestions[agent]?.map(id=>({id})))}
}
