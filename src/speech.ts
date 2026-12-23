import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { localRecognizer, transcribeLocal } from './localRecognizer.ts'
import type { SpeechRequest, SpeechResult } from './protocol.ts'
// Longest text read aloud or dictated at once.
const maxReply=4000

// Fixed scripts only. Reading text is passed via stdin, never as PowerShell source.
const preamble = "$ErrorActionPreference='Stop';[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);[Console]::InputEncoding=[Text.UTF8Encoding]::new($false);Add-Type -AssemblyName System.Speech;"
const listen = preamble + String.raw`
# Only numeric levels leave the process during recording.
$access=$null
try {
  $access=[Windows.Devices.Enumeration.DeviceAccessInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]::CreateFromDeviceClass([Windows.Devices.Enumeration.DeviceClass,Windows.Devices.Enumeration,ContentType=WindowsRuntime]::AudioCapture).CurrentStatus
} catch {}
if($access -in @("DeniedByUser","DeniedBySystem")){exit 33}
$engine=[System.Speech.Recognition.SpeechRecognitionEngine]::new()
try {
  $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $engine.SetInputToDefaultAudioDevice()
  $null=Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier phrase
  $null=Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier complete
  $null=Register-ObjectEvent $engine SpeechRecognitionRejected -SourceIdentifier rejected
  $reader=[IO.StreamReader]::new([Console]::OpenStandardInput())
  $finish=$reader.ReadLineAsync()
  $clock=[Diagnostics.Stopwatch]::StartNew()
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  $stopping=$false
  while($true){
    $done=Get-Event -SourceIdentifier complete -ErrorAction SilentlyContinue
    if($done){
      if($done.SourceEventArgs.Error){throw $done.SourceEventArgs.Error}
      break
    }
    if(!$stopping -and ($finish.IsCompleted -or $clock.Elapsed.TotalSeconds -ge 90)){
      $stopping=$true
      $engine.RecognizeAsyncStop()
    }
    if(!$stopping){[Console]::WriteLine('L'+$engine.AudioLevel)}
    Start-Sleep -Milliseconds 100
  }
  if($env:ROUNDTABLE_LOCAL_ASR -eq '1'){
    # Include rejected phrases as well. Windows may segment the audio
    # correctly even when its own transcription fails.
    try {
      $audio=[IO.MemoryStream]::new()
      foreach($eventRow in (Get-Event)){
        if($eventRow.SourceIdentifier -notin @('phrase','rejected')){continue}
        $audioPart=$eventRow.SourceEventArgs.Result.Audio
        if($null -eq $audioPart){continue}
        $format=$audioPart.Format
        if($format.BitsPerSample -ne 16 -or $format.ChannelCount -ne 1){throw 'Incompatible audio'}
        if($audio.Length -gt 0 -and $rate -ne $format.SamplesPerSecond){throw 'Audio format changed'}
        $rate=$format.SamplesPerSecond
        $audioPart.WriteToAudioStream($audio)
        $gap=2*[int]($rate/5)
        $audio.Write([byte[]]::new($gap),0,$gap)
      }
      if($audio.Length -gt 0){[Console]::WriteLine('A'+$format.SamplesPerSecond+':'+[Convert]::ToBase64String($audio.ToArray()))}
      $audio.Dispose()
    } catch { } # Retain the Windows result on unsupported input formats.
  }
  $phrases=Get-Event -SourceIdentifier phrase -ErrorAction SilentlyContinue
  [Console]::WriteLine('T'+(($phrases | ForEach-Object {$_.SourceEventArgs.Result.Text}) -join ' '))
} catch [System.UnauthorizedAccessException] {exit 33} finally {$engine.Dispose()}
`
const speak = preamble + [
  '$reader=[System.Speech.Synthesis.SpeechSynthesizer]::new();',
  'try {$reader.Speak([Console]::In.ReadToEnd())} finally {$reader.Dispose()}'
].join('')

type Capture={cancel:AbortController;enhanced?:boolean;id:string;owner:string;finish?:()=>void;level:(value:number)=>void}
type Run=(command:string,data:string,signal:AbortSignal,timeout:number,capture?:Capture)=>Promise<string>
const native:Run=async(command,data,signal,timeout,capture)=>{
  const root=process.env.SystemRoot
  if(process.platform!=='win32' || !root || !isAbsolute(root)) throw Error()
  const exe=join(root,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const recognizer=capture?localRecognizer():undefined
  return new Promise<string>((resolve,reject)=>{
    const child=execFile(exe,['-NoLogo','-NonInteractive','-NoProfile','-Command',command],
      {windowsHide:true,shell:false,timeout,maxBuffer:recognizer?16000000:64000,signal,
        env:{...process.env,ROUNDTABLE_LOCAL_ASR:recognizer?'1':'0'},encoding:'utf8'},
      (error,stdout)=>{
        if(error) return reject(error)
        if(!capture) return resolve(stdout)
        const rows=stdout.split(/\r?\n/)
        const line=rows.find(row=>row.startsWith('T'))
        const audio=rows.find(row=>row.startsWith('A'))
        if(recognizer && audio && !signal.aborted){
          resolve(transcribeLocal(recognizer,audio,signal).then(text=>{
            capture.enhanced=true
            return text
          },()=>line?.slice(1)??''))
          return
        }
        if(line===undefined) return reject(Error('Incomplete dictation'))
        resolve(line.slice(1))
      })
    child.stdin?.on('error',()=>{})
    if(!capture) {child.stdin?.end(data,'utf8');return}
    capture.finish=()=>child.stdin?.end('finish\n')
    let tail='',ended=false,last=-1,quiet=0
    child.stdout?.setEncoding('utf8').on('data',(chunk:string)=>{
      if(ended) return
      const rows=(tail+chunk).split(/\r?\n/)
      tail=rows.pop()!
      if(tail.startsWith('A')){ended=true;tail=''}
      for(const row of rows){
        if(signal.aborted || !/^L\d{1,3}$/.test(row)) continue
        const level=Math.min(100,Number(row.slice(1)))
        // Drain the visible history after speech, then leave silence still.
        if(level<=1 && last<=1 && ++quiet>9) continue
        if(level>1) quiet=0
        last=level
        capture.level(level)
      }
    })
  })
}

let active=false
let recording:Capture|undefined
export function cancelRecording(){recording?.cancel.abort()}
export async function localSpeech(input:SpeechRequest,signal:AbortSignal,run:Run=native,
  owner='',post?:(id:string,level:number)=>void):Promise<SpeechResult>{
  if(input?.action==='cancel'){
    if(recording && recording.id===input.id && recording.owner===owner) cancelRecording()
    return {}
  }
  if(input?.action==='finish'){
    if(!recording || recording.owner!==owner || recording.id!==input.id || !recording.finish)
      return {error:'No matching recording.'}
    recording.finish()
    recording.finish=undefined
    return {}
  }
  if(active || signal.aborted) return {error:'Stop the current voice action first.'}
  if(input?.action==='microphoneSettings'){
    // Only an explicit click on the inline recovery button opens Settings.
    try{
      await run("$ErrorActionPreference='Stop'; Start-Process -FilePath 'ms-settings:privacy-microphone'",'',signal,5000)
      return {}
    }catch{return {error:'Open Windows Settings → Privacy & security → Microphone.'}}
  }
  const listening=input?.action==='listen'
  const data=input?.action==='speak'?input.text:''
  if(!listening && (typeof data!=='string' || !data.trim() || data.length>maxReply))
    return {error:'Select a single reply to read.'}
  if(listening){
    const id=input.id
    if(!id || typeof id!=='string' || id.length>80) return {error:'Invalid dictation request.'}
    const cancel=new AbortController()
    signal=AbortSignal.any([signal,cancel.signal])
    recording={id,owner,cancel,level:value=>{
      if(signal.aborted) return
      try{post?.(id,value)}catch{cancel.abort()}
    }}
  }
  active=true
  try{
    const text=(await run(listening?listen:speak,data,signal,listening?100000:170000,recording)).trim()
    if(signal.aborted) return {error:'Stopped.'}
    if(!listening) return {}
    if(!text) return {error:'No speech recognized. Try again or use keyboard dictation.'}
    // Keep extra words available for manual copying when the draft is full.
    const transcript=text.length>maxReply
      ? {text:text.slice(0,maxReply).replace(/[\uD800-\uDBFF]$/,''),truncated:true}
      : {text}
    return recording?.enhanced ? {...transcript,engine:'parakeet'} : transcript
  }catch(error){
    if(signal.aborted) return {error:'Stopped.'}
    if(listening && (error as {code?:unknown})?.code===33)
      return {permissionDenied:true,error:'Allow microphone access for desktop apps in Windows, then click the mic again.'}
    return {error:listening?'Local Windows dictation unavailable. Check microphone access or use keyboard dictation.':'Could not play this reply with the local Windows voice.'}
  } finally {recording=undefined;active=false}
}
