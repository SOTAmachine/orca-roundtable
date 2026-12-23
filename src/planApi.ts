import { validKey } from './deepseek.ts'
import { meter } from './usage.ts'
import { advisorsName, capReply, modelDefaults, names, type Answer } from './protocol.ts'

type Plan = 'minimax' | 'opencodego'
const endpoints = {
  minimax:'https://api.minimax.io/anthropic/v1',
  opencodego:'https://opencode.ai/inference/go/openai/v1'
}

export async function planModels(agent:Plan, key:unknown, signal:AbortSignal, send=fetch) {
  if (!validKey(key)) return []
  const url = agent==='opencodego' ? 'https://opencode.ai/inference/go/v1/models' : endpoints.minimax+'/models'
  const response = await send(url,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
    headers: agent==='minimax' ? {Authorization:'Bearer '+key,'anthropic-version':'2023-06-01'} : {}})
  if (!response.ok) { await response.body?.cancel(); return [] }
  const rows = (await response.json())?.data
  return Array.isArray(rows) ? rows.filter(row=>!row?.deprecated && !/embed|whisper|speech|image/i.test(row?.id)) : []
}

// Only a single text input crosses the HTTPS boundary. No web tools or tool execution.
export async function planReply(agent:Plan, key:unknown, model:string, prompt:string, signal:AbortSignal, send=fetch):Promise<Answer> {
  const name = names[agent]
  if (!validKey(key)) return {error:'Connect '+name+' in '+advisorsName+'.'}
  if (signal.aborted) return {error:'Stopped.'}
  const mini = agent==='minimax'
  const headers:Record<string,string> = {'Content-Type':'application/json'}
  headers.Authorization = 'Bearer '+key
  if (mini) headers['anthropic-version'] = '2023-06-01'
  try {
    const response = await send(endpoints[agent]+(mini?'/messages':'/chat/completions'),{
      method:'POST',redirect:'error',headers,signal:AbortSignal.any([signal,AbortSignal.timeout(105000)]),
      body:JSON.stringify({model:model || modelDefaults[agent],messages:[{role:'user',content:prompt}],max_tokens:4096,stream:false})
    })
    if (!response.ok) {
      await response.body?.cancel()
      const hint = response.status===401 || response.status===403 ? 'Check your key and plan in '+advisorsName+'.'
        : response.status===429 ? 'Rate limit reached. Try later.' : 'Check the model and account.'
      return {error:name+' ('+response.status+'). '+hint}
    }
    const data = await response.json()
    const content = mini ? data?.content?.filter((part:{type:string})=>part?.type==='text')
      .map((part:{text:string})=>part.text).join('\n') : data?.choices?.[0]?.message?.content
    const text = typeof content==='string' ? content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi,'').trim() : ''
    if (!text) return {error:name+' returned no answer. Check the selected model.'}
    return {text:capReply(text,data?.stop_reason==='max_tokens' || data?.choices?.[0]?.finish_reason==='length'),...meter(data?.usage)}
  } catch {
    return {error:signal.aborted?'Stopped.':'Could not reach '+name+'. Check the connection and try again.'}
  }
}
