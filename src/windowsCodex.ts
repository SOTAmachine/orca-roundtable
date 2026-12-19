import { execFile } from 'node:child_process'
import { mkdtemp, rmdir, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, win32 } from 'node:path'

// Only native executables. No PATH shell wrappers, npm staging folders or
// versioned WindowsApps directory scans. An explicit choice is exclusive.
export function nativeCandidates(env=process.env, home=homedir(), arch=process.arch) {
  if(env.ROUNDTABLE_CODEX_EXE) return [env.ROUNDTABLE_CODEX_EXE]
  const dirs=(env.PATH??'').split(';')
  dirs.push(win32.join(home,'.local','bin'))
  if(env.APPDATA) dirs.push(win32.join(env.APPDATA,'npm'))
  if(env.ProgramFiles) dirs.push(win32.join(env.ProgramFiles,'nodejs'))
  const platform=arch==='arm64'?'arm64':'x64'
  const triple=(platform==='arm64'?'aarch64':'x86_64')+'-pc-windows-msvc'
  const files:string[]=[]
  for(const dir of new Set(dirs)){
    if(!/^[a-z]:[\\/]/i.test(dir)) continue
    const scope=win32.join(dir,'node_modules','@openai')
    const vendor=['codex-win32-'+platform,'vendor',triple,'bin','codex.exe']
    files.push(win32.join(dir,'codex.exe'),
      win32.join(scope,'codex','node_modules','@openai',...vendor),
      win32.join(scope,...vendor))
  }
  return files
}

export async function binaryId(file:string) {
  try {
    const s=await stat(file,{bigint:true})
    if(s.isFile()) return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
  } catch { /* missing, removed or inaccessible */ }
}

// Keep all CLI input fixed, close stdin and never inherit the workspace or
// provider secrets. Only the package lookup runs a fixed PowerShell script.
async function read(file:string,args:string[],signal:AbortSignal,timeout:number) {
  signal.throwIfAborted()
  const cwd=await mkdtemp(join(tmpdir(),'roundtable-check-'))
  try {
    const {SystemRoot,LOCALAPPDATA,USERPROFILE,ProgramFiles,ProgramData}=process.env
    return await new Promise<string>((resolve,reject)=>{
      const child=execFile(file,args,{cwd,signal,timeout,windowsHide:true,shell:false,
        maxBuffer:65536,encoding:'utf8',env:{SystemRoot,LOCALAPPDATA,USERPROFILE,ProgramFiles,ProgramData,
          TEMP:tmpdir(),TMP:tmpdir(),NO_COLOR:'1'}},(error,stdout,stderr)=>{
        if(error) reject({killed:error.killed,stderr})
        else resolve(stdout)
      })
      child.stdin?.end()
    })
  } finally { await rmdir(cwd).catch(()=>{}) }
}

export async function registeredCodex(signal:AbortSignal) {
  const root=process.env.SystemRoot
  if(!root) return
  const ps=win32.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const script="[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-AppxPackage -Name OpenAI.Codex -ErrorAction Stop | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' | Select-Object -First 1 -ExpandProperty InstallLocation"
  const dir=(await read(ps,['-NoProfile','-NonInteractive','-Command',script],signal,2200)).trim()
  if(/^[a-z]:[\\/][^\r\n]+$/i.test(dir)) return win32.join(dir,'app','resources','codex.exe')
}

type Probe = 'ok'|'unsupported'|'timeout'|'failed'
export async function probe(file:string,signal:AbortSignal,run=read):Promise<Probe> {
  try {
    const help=await run(file,['exec','--no-subagents','--help'],signal,1800)
    return /^\s*--no-subagents(?:[ \t]|$)/m.test(help)?'ok':'unsupported'
  } catch(error){
    const e=error as {stderr?:string;killed?:boolean}
    if(e?.killed || signal.aborted) return 'timeout'
    return /(?:unexpected argument|unknown (?:option|argument)) ['"]?--no-subagents\b/i.test(e?.stderr??'')?'unsupported':'failed'
  }
}

export type Selection = {file:string;identity:string} | {issue:string} | undefined
const verified=new Map<string,string>()
export function invalidateCodex(file:string){verified.delete(file)}

export async function resolveCodex(signal:AbortSignal,options={
  candidates:nativeCandidates(), explicit:!!process.env.ROUNDTABLE_CODEX_EXE,
  desktop:registeredCodex, identify:binaryId, check:probe,
  version:(file:string,signal:AbortSignal)=>read(file,['--version'],signal,900)
}):Promise<Selection>{
  const {explicit,candidates,identify,check,desktop,version}=options
  let failure:{file:string;reason:Probe}|undefined
  const seen=new Set<string>()
  async function consider(file:string) {
    if(signal.aborted || !/^[a-z]:[\\/]/i.test(file) || win32.basename(file).toLowerCase()!=='codex.exe' || seen.has(file.toLowerCase())) return
    seen.add(file.toLowerCase())
    const identity=await identify(file)
    if(!identity) return
    if(verified.get(file)===identity) return {file,identity}
    verified.delete(file)
    const reason=await check(file,signal)
    if(reason==='ok' && !signal.aborted && await identify(file)===identity){
      if(verified.size>=16) verified.clear()
      verified.set(file,identity)
      return {file,identity}
    }
    failure??={file,reason}
  }
  for(const file of explicit?candidates.slice(0,1):candidates){
    const choice=await consider(file)
    if(choice) return choice
    if(signal.aborted) break
  }
  if(!explicit && !signal.aborted){
    const file=await desktop(signal).catch(()=>undefined)
    if(file){
      const choice=await consider(file)
      if(choice) return choice
    }
  }
  if(!failure && !explicit && !signal.aborted) return
  const output=failure && !signal.aborted ? await version(failure.file,signal).catch(()=>'') : ''
  const number=/^(?:codex-cli |codex )?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/i.exec(output.trim())?.[1]
  const reason=signal.aborted || failure?.reason==='timeout'?'timed out checking'
    :failure?.reason==='unsupported'?'does not support':'could not verify'
  const fix=explicit?'Check ROUNDTABLE_CODEX_EXE or update the selected CLI.':'Update Codex CLI or select a compatible codex.exe.'
  return {issue:'Codex'+(number?' '+number:'')+' '+reason+' --no-subagents. '+fix}
}
