import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Images } from './capture.ts'
import type { CliAgent } from './protocol.ts'

function blocks(prompt: string, images: Images) {
  return [{ type:'text', text:prompt }, ...images.map(data => ({ type:'image', mimeType:'image/jpeg', data }))]
}

export function visualInput(id: Exclude<CliAgent,'gemini'>, args: string[], prompt: string, images: Images, cwd: string) {
  if (id === 'codex') {
    const paths = images.map((data,i) => {
      const path = join(cwd,i ? 'phone.jpg' : 'desktop.jpg')
      writeFileSync(path,data,{ encoding:'base64', flag:'wx', mode:0o600 })
      return path
    })
    return { args:[...args.slice(0,-1), '--image',paths[0],'--image',paths[1],'-'], stdin:prompt }
  }
  if (id === 'grok') {
    // A .json prompt file accepts content blocks without putting the transcript or images in argv.
    const path = join(cwd,'visual-turn.json')
    writeFileSync(path,JSON.stringify(blocks(prompt,images)),{ flag:'wx',mode:0o600 })
    return { args:[...args.slice(0,-1),'--prompt-file',path], stdin:'' }
  }
  const content = [{ type:'text',text:prompt }, ...images.map(data => ({
    type:'image',source:{ type:'base64',media_type:'image/jpeg',data }
  }))]
  return { args:[...args,'--input-format','stream-json'],
    stdin: JSON.stringify({type:'user',message:{role:'user',content}}) + '\n' }
}

// Gemini's ACP accepts inline images. Keep the trusted cwd empty, the same plan
// policy and an empty client capability list. Never grant a permission request.
export function geminiConversation(cwd: string, prompt: string, images: Images,
  write: (line:string) => void, finish: (answer:string) => void, fail: (reason:string) => void) {
  let text = ''
  let phase = 1
  let session = ''
  let buffer = ''
  const send = (packet: object) => write(JSON.stringify({ jsonrpc:'2.0', ...packet }) + '\n')
  const unavailable = () => fail('Gemini could not process the images in plan mode. Check its CLI version and sign-in.')
  function packet(row: any) {
    if (row?.method === 'session/update' && row.params?.sessionId === session) {
      const update = row.params.update
      if (update?.sessionUpdate === 'agent_message_chunk' && update.content?.type === 'text' &&
          typeof update.content.text === 'string') text += update.content.text
      return
    }
    if (row?.method && row.id != null) {
      if (row.method === 'session/request_permission') send({id:row.id,result:{outcome:{outcome:'cancelled'}}})
      else send({id:row.id,error:{code:-32601,message:'Unsupported'}})
      return
    }
    if (row?.id !== phase) return
    if (!row.result || row.error) return unavailable()
    if (phase === 1) {
      if (!row.result.agentCapabilities?.promptCapabilities?.image) return unavailable()
      send({id:++phase, method:'session/new',params:{cwd,mcpServers:[]}})
    } else if (phase === 2) {
      if (row.result.modes?.currentModeId !== 'plan' || !row.result.sessionId) return unavailable()
      session = row.result.sessionId
      send({id:++phase,method:'session/prompt',params:{sessionId:session,prompt:blocks(prompt,images)}})
    } else if (phase === 3) {
      phase++
      if (!text.trim()) return unavailable()
      finish(JSON.stringify({response:text}))
    }
  }
  send({id:1, method:'initialize',params:{protocolVersion:1,clientCapabilities:{}}})
  return (chunk: string) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      let row
      try { row = JSON.parse(line) } catch { continue }
      packet(row)
    }
  }
}
