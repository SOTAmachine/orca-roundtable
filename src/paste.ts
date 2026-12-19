import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const execute=promisify(execFile)
async function readText(signal:AbortSignal){
  const options={signal,timeout:3500,maxBuffer:65536,encoding:'utf8' as const,windowsHide:true,shell:false}
  if(process.platform==='win32'){
    const root=process.env.SystemRoot
    if(!root || !isAbsolute(root)) return ''
    const program=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const script='[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);[Console]::Write([string](Get-Clipboard -Format Text -Raw))'
    return (await execute(program,['-NoProfile','-NonInteractive','-STA','-Command',script],options)).stdout
  }
  if(process.platform==='darwin') return (await execute('/usr/bin/pbpaste',[],options)).stdout
  if(process.platform==='linux'){
    if(process.env.WAYLAND_DISPLAY) return (await execute('/usr/bin/wl-paste',['--no-newline','--type','text'],options)).stdout
    return (await execute('/usr/bin/xclip',['-selection','clipboard','-out'],options)).stdout
  }
  return ''
}

// Only the desktop Paste action requests text. No clipboard polling, logs,
// storage, remote tab access, or caller-supplied program/command arguments.
export async function pasteText(panel:string,signal:AbortSignal,read=readText):Promise<{text?:string}>{
  if(panel!=='roundtable' || signal.aborted) return {}
  try{
    const text=await read(signal)
    if(!signal.aborted && text && text.length<=16000 && !text.includes('\0')) return {text}
  }catch{/* Leave the field intact and offer the keyboard shortcut. */}
  return {}
}
