import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { meter } from './usage.ts'
import { promisify } from 'node:util'
import { accessSync, constants, lstatSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { geminiConversation, visualInput } from './vision.ts'
import type { Images } from './capture.ts'
import { tmpdir, homedir } from 'node:os'
import { delimiter, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { advisorsName, freeDeepSeek, capReply, modelDefaults, names, textAdvisor, tuningFor, type Access, type CliAgent as Agent, type Answer, type Tuning } from './protocol.ts'

export type Command = { file: string; args: string[]; events?: boolean; accountHome?:string }
const windows = process.platform === 'win32'

export function flags(id: Agent, access: Access, model = '', settings?:Tuning): string[] {
  if (id==='glm' || id==='opencode') {
    const selection = id==='glm' ? 'zai-coding-plan/'+(model || modelDefaults.glm) : model
    return ['run','--format','json',...selection ? ['--model',selection] : []]
  }
  const choice = model ? ['--model', model] : []
  const {effort,fast} = tuningFor(id,settings)
  if (effort) choice.push(...(id==='codex' ? ['-c','model_reasoning_effort="'+effort+'"'] : ['--effort',effort]))
  if (fast !== undefined) choice.push(...(id==='codex' ? ['-c','service_tier="'+(fast?'priority':'default')+'"']
    : ['--settings',JSON.stringify({fastMode:fast})]))
  const full = access === 'full'
  if (id==='devin') return ['--permission-mode','normal',...choice,'--print']
  if (id === 'antigravity') {
    const settings = {toolPermission:'strict',allowNonWorkspaceAccess:false,
      permissions:{deny:['command(*)','mcp(*)','read_file(*)','write_file(*)','read_url(*)','execute_url(*)','download_url(*)']}}
    return ['--mode','plan','--sandbox','--no-server','--disable-slash-commands',
      '--settings',JSON.stringify(settings),'--input-format','stream-json','--output-format','stream-json',...choice]
  }
  if (id === 'kimi') return ['--agent-file',fileURLToPath(new URL('./advisor.md',import.meta.url)),
    '--output-format','text',...choice,'-p']
  if (id === 'copilot') return ['--silent','--no-ask-user','--available-tools=ask_user','--deny-tool=ask_user',...choice]
  if (id === 'cursor') return ['--mode','ask','--sandbox','enabled','--print','--output-format','json',...choice]
  if (id === 'codex') {
    return ['exec', '--ephemeral', '--skip-git-repo-check', '--no-subagents',
      '--sandbox', 'read-only', '--color', 'never', '--json', ...choice,
      ...full ? [] : ['--ignore-user-config', '--disable', 'shell_tool', '--disable', 'apps'],
      '-c', access === 'chat' ? 'web_search="disabled"' : 'web_search="live"', '-']
  }
  if (id === 'claude') {
    const web = 'WebSearch,WebFetch'
    const tools = full ? ['--tools', 'default', '--allowedTools', web] : ['--restricted', '--strict-mcp-config', '--tools',
      ...access === 'web' ? [web, '--allowedTools', web] : ['']]
    return ['-p', '--no-session-persistence', ...choice, ...tools, '--permission-prompts', 'none',
      '--verbose', '--output-format', 'stream-json']
  }
  if (id === 'grok') {
    // An empty --tools list can restore defaults. Explicitly deny tools in chat mode.
    const tools = full ? [] : access === 'web'
      ? ['--tools', 'web_search', '--deny', 'mcp__*', '--deny', 'FetchMcpResource']
      : ['--tools', 'none', '--disable-web-search', '--max-turns', '1', '--deny', '*']
    return ['--no-memory', '--no-subagents', '--permission-mode', 'dontAsk', ...choice,
      ...tools, '--output-format', 'stream-json', '-p']
  }
  // Keep policy files outside Gemini's per-request empty working directory.
  const policy = full ? [] : ['--policy', fileURLToPath(new URL(
    access === 'web' ? './search.toml' : './no-search.toml', import.meta.url))]
  return ['--approval-mode', 'plan', '--output-format', 'json', ...choice, ...policy,
    '--prompt', 'Reply to the discussion above.']
}

// Prefer Orca's packaged CLI over unrelated executables named "agent".
function managedRuntime(id:'cursor'|'kimi',args:string[]):Command|undefined {
  if (!windows || !process.env.APPDATA) return
  const root = join(process.env.APPDATA,'orca','agent-runtimes',id)
  let versions:string[]
  try { versions = readdirSync(root).filter(v=>/^\d+(?:\.\d+)+$/.test(v)) } catch { return }
  for (const version of versions.sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))) {
    const bin = join(root,version)
    if (id === 'kimi') {
      const file = join(bin,'kimi.exe')
      if (executable(file)) return {file,args}
    } else {
      const file = join(bin,'dist-package','node.exe')
      const script = join(bin,'dist-package','index.js')
      if (executable(file) && executable(script)) return {file,args:[script,...args]}
    }
  }
}

function executable(path: string) {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// npm creates shell shims on Windows. Launch the actual CLI executable instead.
export function openCodeExecutable(dir:string, platform:string, exists=executable) {
  return [
    '@opencode/cli/bin/opencode.exe',
    'opencode-ai/bin/opencode.exe',
    'opencode-ai/node_modules/opencode-windows-'+platform+'/bin/opencode.exe',
    'opencode-windows-'+platform+'/bin/opencode.exe'
  ].map(path=>join(dir,'node_modules',path)).find(exists)
}

// Resolve known binaries without feeding prompt text to a shell or npm's .cmd shims.
export function locate(id: Agent, access: Access = 'chat', model = '', settings?:Tuning, verifiedCodex?:string): Command | undefined {
  const args = flags(id, access, model, settings)
  if(id==='codex'){
    if(verifiedCodex) return {file:verifiedCodex,args,events:true}
    if(windows) return // Windows requires the worker's checked native executable.
  }
  if (id === 'cursor' || id === 'kimi') {
    const managed = managedRuntime(id,args)
    if (managed) return managed
  }
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(d => isAbsolute(d))
  dirs.push(join(homedir(), '.local', 'bin'))
  if (id==='opencode' || id==='glm') dirs.push(join(homedir(),'.opencode','bin'))
  if (id==='devin') dirs.push(join(homedir(),'.devin','bin'))
  if (id === 'grok') dirs.push(join(homedir(), '.grok', 'bin'))
  if (windows) {
    if (process.env.LOCALAPPDATA && id === 'antigravity') dirs.push(join(process.env.LOCALAPPDATA,'agy','bin'))
    if (process.env.APPDATA) dirs.push(join(process.env.APPDATA, 'npm'))
    if (process.env.ProgramFiles) dirs.push(join(process.env.ProgramFiles, 'nodejs'))
  } else {
    dirs.push('/opt/homebrew/bin', '/usr/local/bin')
  }
  const platform = process.arch === 'arm64' ? 'arm64' : 'x64'
  for (const dir of new Set(dirs)) {
    const binary = id==='glm' ? 'opencode' : id === 'antigravity' ? 'agy' : id === 'cursor' ? 'cursor-agent' : id
    const file = join(dir, binary + (windows ? '.exe' : ''))
    if (executable(file)) return { file, args, events: !textAdvisor(id) }
    if (id==='opencode' || id==='glm') {
      if (windows) {
        const native = openCodeExecutable(dir,platform)
        if (native) return {file:native,args}
      }
      continue
    }
    if (id==='devin') continue
    if (id === 'antigravity' || id === 'kimi' || id === 'copilot' || id === 'cursor') continue
    if (!windows || id === 'grok' || id === 'codex') continue
    const modules = join(dir, 'node_modules')
    const native = join(modules, '@anthropic-ai/claude-code/bin/claude.exe')
    if (id === 'claude' && executable(native)) return { file: native, args, events: true }
    const scripts = {
      claude: ['@anthropic-ai/claude-code/cli.js'],
      gemini: ['@google/gemini-cli/bundle/gemini.js', '@google/gemini-cli/dist/index.js']
    }
    for (const path of scripts[id]) {
      const script = join(modules, path)
      if (!executable(script)) continue
      const node = dirs.map(d => join(d, 'node.exe')).find(executable)
      if (node) return { file: node, args: [script, ...args], events: true }
    }
  }
}

// Verify the effective permission order in the same fresh folder as the turn.
// Unknown CLI versions or an ignored project config must never fall back to Build.
export function restrictedAdvisor(agents:unknown, name:string):boolean {
  if (!Array.isArray(agents)) return false
  const matches = agents.filter(a=>a?.id===name)
  const rules = matches[0]?.permissions
  if (matches.length!==1 || matches[0].mode!=='primary' || !Array.isArray(rules)) return false
  const deny = rules.findIndex(r=>r?.action==='*' && r.resource==='*' && r.effect==='deny')
  return deny>=0 && rules.slice(deny).every(r=>r?.effect==='deny')
}

async function advisorArgs(file:string,cwd:string,signal:AbortSignal) {
  const name = 'roundtable-'+randomUUID()
  const advisor = {description:'Text-only Nexus advisor',mode:'primary',
    prompt:'Give text advice only. Never use tools.',permissions:[{action:'*',resource:'*',effect:'deny'}]}
  writeFileSync(join(cwd,'opencode.json'),JSON.stringify({agents:{[name]:advisor}}),{flag:'wx',mode:0o600})
  const {stdout} = await promisify(execFile)(file,['debug','agents','--standalone'],{
    cwd,signal,windowsHide:true,shell:false,timeout:8000,maxBuffer:1_000_000,encoding:'utf8'
  })
  if (!restrictedAdvisor(JSON.parse(stdout),name)) throw Error()
  return ['run','--standalone','--archived','--title','Nexus','--format','json','--agent',name,'--model',freeDeepSeek]
}

export function freeLimit(stdout:string) {
  for (const line of stdout.split('\n')) {
    let row
    try { row = JSON.parse(line) } catch { continue }
    if (row?.type!=='error' || row.error?.type!=='provider.free-limit') continue
    const ms = row.error.retryAfterMs
    const retry = Number.isFinite(ms) && ms>0 && ms<=86400000
      ? 'Try again in about '+Math.ceil(ms/60000)+' min.' : 'Try again later.'
    return {error:'OpenCode free usage limit reached. '+retry+' No paid model was used.'}
  }
}


// Only target our still-running direct child's tree. Never use process
// names or a shell. Fall back to the direct child if taskkill is unavailable.
export function stopProvider(child:Pick<import('node:child_process').ChildProcess,'pid'|'exitCode'|'signalCode'|'kill'>,
    platform=process.platform, terminate=(pid:number,fallback:()=>void)=>{
      const root=process.env.SystemRoot
      if(!root) return fallback()
      execFile(join(root,'System32','taskkill.exe'),['/PID',String(pid),'/T','/F'],
        {windowsHide:true,shell:false,timeout:3000},error=>{if(error) fallback()})
    }){
  const alive=()=>child.exitCode===null && child.signalCode===null
  const fallback=()=>{if(alive()) child.kill('SIGKILL')}
  if(!alive()) return
  if(platform==='win32' && child.pid && Number.isInteger(child.pid) && child.pid>0){
    try{terminate(child.pid,fallback)}catch{fallback()}
  }else fallback()
}

export function watchProvider(signal:AbortSignal, timeout:number, agent:Agent, stop:(reason:string)=>void){
  const cancel=()=>stop('Stopped.')
  const timer=setTimeout(()=>stop(names[agent]+' timed out. Try a shorter question.'),timeout)
  signal.addEventListener('abort',cancel,{once:true})
  if(signal.aborted) cancel()
  return ()=>{
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
  }
}

export function parseOutput(id: Agent, stdout: string, events = false): Answer {
  let usage:ReturnType<typeof meter>={}
  let text = stdout.trim()
  let searched = false
  if (id==='opencode' || id==='glm') {
    text = ''
    for (const line of stdout.split('\n')) {
      let row
      try { row = JSON.parse(line) } catch { continue }
      if (row?.type==='error') { text=''; break }
      if (row?.type==='text' && typeof row.part?.text==='string') text=row.part.text.trim()
    }
  } else if (id === 'antigravity') {
    text = ''
    for (const line of stdout.split('\n')) {
      let row
      try { row = JSON.parse(line) } catch { continue }
      if (row?.event !== 'result') continue
      text = row.result?.status === 'SUCCESS' && typeof row.result.response === 'string' ? row.result.response.trim() : ''
    }
  } else if (id === 'cursor') {
    try {
      const row = JSON.parse(text)
      text = row?.type === 'result' && !row.is_error && typeof row.result === 'string' ? row.result.trim() : ''
    } catch { text = '' }
  } else if (id === 'gemini') {
    try {
      const json = JSON.parse(text)
      text = typeof json.response === 'string' && !json.error ? json.response.trim() : ''
      searched = json.stats?.tools?.byName?.google_web_search?.success > 0
      // Gemini's per-model total includes subtotals such as cached and
      // reasoning tokens. Never add those again or count default zero stats.
      const models=json.stats?.models
      if(models && typeof models==='object' && !Array.isArray(models)){
        const totals=Object.values(models).map((m:any)=>m?.tokens?.total)
        if(totals.length && totals.every(n=>Number.isSafeInteger(n) && n>0))
          usage=meter({total_tokens:totals.reduce((sum,n)=>sum+n,0)})
      }
    } catch {
      text = ''
    }
  } else if (events) {
    // Only surface the final answer, never tool inputs, private output or diagnostics.
    text = ''
    const searchCalls = new Set<string>()
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      let row
      try { row = JSON.parse(line) } catch { continue }
      if (id === 'codex') {
        if(row?.type==='turn.completed') usage=meter(row.usage)
        if (row?.type !== 'item.completed') continue
        if (row.item?.type === 'web_search' && !row.item.error &&
            (row.item.status===undefined || row.item.status==='completed')) searched = true
        if (row.item?.type === 'agent_message' && typeof row.item.text === 'string') text = row.item.text.trim()
      } else {
        if (id === 'grok' && row?.type === 'tool_call' && row.subtype === 'completed') {
          const tool = row.tool_call?.function
          if (tool?.name === 'web_search' && tool.result?.success) searched = true
        }
        if (id === 'claude' && Array.isArray(row?.message?.content)) {
          for (const item of row.message.content) {
            // A page read is web use as much as a search is. Both are tool events, never the advisor's own words.
            if (item?.type === 'tool_use' && (item.name === 'WebSearch' || item.name === 'WebFetch') && item.id) searchCalls.add(item.id)
            if (item?.type === 'tool_result' && !row.is_error && !item.is_error && searchCalls.has(item.tool_use_id)) searched = true
          }
        }
        if (row?.type === 'result') {
          usage=meter(row.usage,row.total_cost_usd)
          if(row.is_error || typeof row.result!=='string'){text='';continue}
          text = row.result.trim()
          // Grok can concatenate a pre-search progress update with the final answer.
          if (id === 'grok') text = text.replace(
            /^(?:looking (?:it|that|this) up|searching(?: the web)?|checking (?:now|sources)|let me (?:check|search|look (?:it|that|this) up))[.!…\s]*(?=\[\[(?:resolved|pass)\]\])/i,'')
        }
      }
    }
  }
  if (!text) return { error: names[id] + ' returned no answer. Check its CLI sign-in and try again.',...usage,...(searched?{searched:true}:{}) }
  return {text:capReply(text),...usage,...(searched?{searched:true}:{})}
}

export async function execute(id: Agent, command: Command, prompt: string, signal: AbortSignal,
  timeout = 105000, images?: Images): Promise<Answer> {
  if (signal.aborted) return { error: 'Stopped.' }
  const cwd = mkdtempSync(join(tmpdir(), 'roundtable-'))
  const restricted = id==='opencode' && command.args.includes(freeDeepSeek)
  try {
    let args = command.args
    let stdin = prompt
    if (restricted) {
      try {
        args = await advisorArgs(command.file,cwd,signal)
      } catch {
        return {error:signal.aborted ? 'Stopped.' : 'Could not verify text-only permissions for DeepSeek Free. Check OpenCode 2 in '+advisorsName+'.'}
      }
      if (signal.aborted) return {error:'Stopped.'}
    } else if (id === 'antigravity') {
      stdin = JSON.stringify({event:'user',message:{content:[{type:'text',text:prompt}]}}) + '\n'
    } else if (id==='devin') {
      // Noninteractive Devin cannot prompt to trust a workspace. Scope the flag to
      // this one Full tools invocation in an empty directory created by Nexus.
      if (!lstatSync(cwd).isDirectory() || readdirSync(cwd).length) return {error:'Devin requires an empty directory.'}
      args = ['--respect-workspace-trust','false',...args,prompt]
      stdin = ''
    } else if (id === 'kimi') {
      args = [...args,prompt]
      stdin = ''
    } else if (id === 'gemini') {
      // The trust exception belongs only to this freshly created turn directory.
      // Never put it in the reusable command or a global Gemini setting.
      if (!lstatSync(cwd).isDirectory() || readdirSync(cwd).length !== 0) {
        return { error: 'Gemini requires an empty temporary directory. Please retry.' }
      }
      args = [...args, '--skip-trust']
      if (images) {
        args.splice(args.indexOf('--output-format'),2)
        args.splice(args.indexOf('--prompt'),2)
        args.push('--acp')
      }
    } else if (images && !textAdvisor(id)) {
      const input = visualInput(id,args,prompt,images,cwd)
      args = input.args
      stdin = input.stdin
    }
    return await new Promise<Answer>((resolve) => {
      const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' }
      if (id === 'copilot') env.COPILOT_AUTO_UPDATE = 'false'
      if (command.accountHome && (id === 'claude' || id === 'codex')) {
        const keys = id === 'claude' ? ['CLAUDE_CONFIG_DIR','ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','CLAUDE_CODE_OAUTH_TOKEN']
          : ['CODEX_HOME','OPENAI_API_KEY','CODEX_API_KEY']
        for (const key of Object.keys(env)) if (keys.includes(key.toUpperCase())) delete env[key]
        env[keys[0]] = command.accountHome
      }
      for (const key of Object.keys(env)) if (key.toUpperCase() === 'DEEPSEEK_API_KEY') delete env[key]
      const child = spawn(command.file, args, {
        cwd, windowsHide: true, shell: false, stdio: 'pipe',
        env
      })
      let stdout = ''
      let stderr = ''
      let failure = ''
      const stop = (reason: string) => {
        if (failure) return
        failure = reason
        stopProvider(child)
      }
      const unwatch=watchProvider(signal,timeout,id,stop)
      child.stdin.on('error', () => { /* Early exit is reported by close. */ })
      let completed = false
      let size = 0
      const acp = id === 'gemini' && images ? geminiConversation(cwd, prompt, images,
        line => child.stdin.write(line), result => {
          completed = true
          stdout = result
          child.stdin.end()
          child.kill()
        }, stop) : undefined
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
        if (completed || failure) return
        size += chunk.length
        if (size >= (images ? 6500000 : 512000)) return stop('The response was too large.')
        if (acp) acp(chunk)
        else stdout += chunk
      })
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-8000)
      })
      child.once('error', () => { failure ||= 'Could not start ' + names[id] + '. Check its installation.' })
      child.once('close', code => {
        unwatch()
        if (failure) return resolve({ error: failure })
        if (restricted) {
          const limit = freeLimit(stdout)
          if (limit) return resolve(limit)
        }
        if (completed || code === 0) return resolve(parseOutput(id, stdout, command.events))
        // Provider diagnostics can contain private input. Only surface a category.
        const diagnostic = stderr + stdout
        const hint = /model.{0,60}(not found|not available|unavailable|unsupported|not supported|does not exist)|invalid.model/i.test(diagnostic) ? 'Select this advisor in '+advisorsName+' to check the model ID or use the provider default.'
          : /quota|rate.limit|usage limit|429/i.test(diagnostic) ? 'Usage limit reached. Try later.'
          : /sign.in|login|log in|authenticat|unauthorized|401/i.test(diagnostic) ? 'Sign in to '+names[id]+' again, then retry.'
          : /unknown option|unexpected argument|unknown argument/i.test(diagnostic) ? 'This CLI version does not support the requested options.'
          : 'Check the CLI in a terminal and try again.'
        // A failed terminal result may still report usage. Never expose its text.
        const usage=command.events ? parseOutput(id,stdout,true).meter : undefined
        resolve({ error: names[id] + ' exited (' + (code ?? 'interrupted') + '). ' + hint,...(usage?{meter:usage}:{}) })
      })
      if(!signal.aborted && !acp) child.stdin.end(stdin, 'utf8')
    })
  } finally {
    if (restricted) {
      try { unlinkSync(join(cwd,'opencode.json')) } catch { /* No temporary configuration left. */ }
    }
    const files = id === 'grok' ? ['visual-turn.json'] : id === 'codex' ? ['desktop.jpg','phone.jpg'] : []
    if (images) for (const file of files) {
      try { unlinkSync(join(cwd,file)) } catch { /* Not created or already deleted. */ }
    }
    // Only remove the empty temporary directory created for this turn.
    try { rmdirSync(cwd) } catch { /* A provider may have created its own files. */ }
  }
}
