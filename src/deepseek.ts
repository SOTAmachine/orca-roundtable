import { advisorsName, capReply, type Access, type Answer } from './protocol.ts'
import type { Images } from './capture.ts'
import { meter } from './usage.ts'

export function validKey(key: unknown): key is string {
  return typeof key === 'string' && /^[!-~]{8,512}$/.test(key)
}

// Only contact DeepSeek's fixed origin. Never follow redirects or surface a raw API error.
async function request(key: unknown, signal: AbortSignal, send: typeof fetch, body?: object, vision = false) {
  if (!validKey(key)) return { error: 'Connect a DeepSeek API key in '+advisorsName+'.' }
  if (signal.aborted) return { error: 'Stopped.' }
  const timer = AbortSignal.timeout(body ? 105000 : 12000)
  try {
    const path = vision ? '/chat/completions' : body ? '/anthropic/v1/messages' : '/models'
    const response = await send('https://api.deepseek.com' + path, {
      method: body ? 'POST' : 'GET',
      headers: body && !vision ? { 'x-api-key': key, 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01' }
        : { Authorization: 'Bearer ' + key, 'Content-Type':'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([signal, timer]),
      body: body ? JSON.stringify(body) : undefined
    })
    if (!response.ok) {
      await response.body?.cancel()
      const hints: Record<number, string> = {
        400: 'Check the model ID and tool support in '+advisorsName+'.',
        401: 'Check your DeepSeek API key.',
        402: 'Insufficient DeepSeek API balance.',
        403: 'Access denied. Check the key and account permissions.',
        404: 'Check the model ID in '+advisorsName+'.',
        429: 'Rate limit reached. Try again later.'
      }
      return { error: 'DeepSeek (' + response.status + '). ' + (hints[response.status] ?? 'Try again later.') }
    }
    const data = await response.json()
    return { data }
  } catch {
    return { error: signal.aborted ? 'Stopped.' : timer.aborted ? 'DeepSeek timed out.' : 'Could not reach DeepSeek. Try again.' }
  }
}

export async function listDeepSeekModels(key:unknown, signal:AbortSignal, send=fetch) {
  const result = await request(key,signal,send)
  return result.data?.data
}

export async function verifyKey(key: unknown, signal: AbortSignal, send = fetch): Promise<{ error?: string }> {
  const result = await request(key, signal, send)
  if (result.error) return { error: result.error }
  return Array.isArray(result.data?.data) ? {} : { error: 'Could not verify the DeepSeek key.' }
}

export async function deepSeek(key: unknown, prompt: string, access: Access, model: string,
  signal: AbortSignal, send = fetch, images?: Images): Promise<Answer> {
  const tools = ['deepseek_web_search']
  if (access === 'full') tools.push('deepseek_read_url')
  const content = images ? [{ type:'text', text:prompt }, ...images.map(data => ({
    type:'image_url', image_url:{url:'data:image/jpeg;base64,' + data}
  }))] : prompt
  const result = await request(key, signal, send, {
    model: model || 'deepseek-flash',
    max_tokens: 4096,
    stream: false,
    thinking: { type: 'disabled' },
    messages: [{ role: 'user', content }],
    ...(access === 'chat' ? {} : { tools: tools.map(name => images ? {type:name} : { type: name, name }) })
  }, !!images)
  if (result.error) return { error: result.error }
  const data = result.data
  const parts: string[] = []
  if (images) {
    const answer = data?.choices?.[0]?.message?.content
    if (typeof answer === 'string') parts.push(answer)
  } else if (Array.isArray(data?.content)) {
    for (const block of data.content) {
      if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    }
  }
  const text = parts.join('\n').trim()
  if (!text || data?.error) return { error: 'DeepSeek returned no answer. Try again.' }
  return {text:capReply(text,data.stop_reason==='max_tokens'),...meter(data.usage),...(data.usage?.server_tool_use?.web_search_requests > 0?{searched:true}:{})}
}
