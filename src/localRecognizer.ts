import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse } from 'node:path'
import { pathToFileURL } from 'node:url'

// Optional Windows enhancement. Only use an already installed, local Orca
// English engine and model. Do not download anything or contact a service.
export function windowsRecognizer(env:NodeJS.ProcessEnv,exe:string,exists:(file:string)=>boolean){
  const {APPDATA,LOCALAPPDATA,ORCA_CLI_COMMAND,SystemRoot}=env
  // Orca's Windows worker can omit ProgramFiles and the CLI path.
  const ProgramFiles=env.ProgramFiles ?? env.PROGRAMFILES ??
    (SystemRoot && isAbsolute(SystemRoot) ? join(parse(SystemRoot).root,'Program Files') : undefined)
  if(!APPDATA || !isAbsolute(APPDATA)) return
  const model=join(APPDATA,'orca','speech-models','parakeet-unified-en-0.6b','parakeet-unified-en-0.6b-Q8_0.gguf')
  if(!exists(model)) return
  const resources=[
    ORCA_CLI_COMMAND && join(dirname(ORCA_CLI_COMMAND),'..'),
    join(dirname(exe),'resources'),
    LOCALAPPDATA && join(LOCALAPPDATA,'Programs','orca','resources'),
    ProgramFiles && join(ProgramFiles,'Orca','resources')
  ]
  const engine=resources.filter((dir):dir is string=>!!dir && isAbsolute(dir) && basename(dir)==='resources')
    .map(dir=>join(dir,'node_modules','transcribe-cpp','dist','index.js')).find(exists)
  const node=basename(exe).toLowerCase()==='node.exe'?exe:
    ProgramFiles && join(ProgramFiles,'nodejs','node.exe')
  if(engine && node && isAbsolute(node) && exists(node)) return {node,engine:pathToFileURL(engine).href,model}
}

export function localRecognizer(){
  if(process.platform!=='win32' || process.arch!=='x64') return
  return windowsRecognizer(process.env,process.execPath,existsSync)
}

export function resampleSpeech(source:Buffer,rate:number){
  if(!Number.isInteger(rate) || rate<8000 || rate>48000 || source.length%2 || source.length<2 || source.length>rate*2*120)
    throw Error('Unexpected microphone format')
  const samples=source.length/2
  const output=new Float32Array(Math.round(samples*16000/rate))
  for(let i=0;i<output.length;i++){
    const pos=i*rate/16000
    const left=Math.floor(pos)
    const a=source.readInt16LE(left*2)
    const b=source.readInt16LE(Math.min(left+1,samples-1)*2)
    output[i]=(a+(b-a)*(pos-left))/32768
  }
  return output
}

// Isolate native dependencies from the Orca worker. PCM travels only over
// stdin, never on the command line, in a file, or across the panel bridge.
const decode=`
const {TranscribeModel}=await import(process.argv[1])
const buffers=[]
for await (const chunk of process.stdin) buffers.push(chunk)
const bytes=Buffer.concat(buffers)
const pcm=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4)
const model=await TranscribeModel.load(process.argv[2],{backend:'cpu'})
try{
  const result=await model.transcribe(pcm)
  process.stdout.write(JSON.stringify(result.text))
}finally{model.dispose()}
`

export async function transcribeLocal(config:NonNullable<ReturnType<typeof localRecognizer>>,line:string,signal:AbortSignal){
  signal.throwIfAborted()
  const separator=line.indexOf(':')
  if(separator<2 || separator>6) throw Error('Invalid microphone format')
  const pcm=resampleSpeech(Buffer.from(line.slice(separator+1),'base64'),Number(line.slice(1,separator)))
  return new Promise<string>((resolve,reject)=>{
    const child=execFile(config.node,['--input-type=module','-e',decode,config.engine,config.model],
      {shell:false,windowsHide:true,timeout:16000,signal,encoding:'utf8',maxBuffer:128000},
      (error,stdout)=>{
        if(!error){
          try{
            const result=JSON.parse(stdout)
            if(typeof result==='string' && result.trim()) return resolve(result.trim())
          }catch{}
        }
        reject(Error('Local transcription unavailable'))
      })
    child.stdin?.on('error',()=>{}).end(Buffer.from(pcm.buffer))
  })
}
