// Keep the current discussion, including any unpublished independent answers.
// A provider already working may finish and charge for the request. Its result
// (or error) waits here until the host resumes or stops the discussion.
export class Discussion extends AbortController {
  private readonly canSend?:()=>Promise<boolean>
  constructor(canSend?:()=>Promise<boolean>){super();this.canSend=canSend}
  private waiting?:Promise<void>
  private readonly started=Date.now()
  private pausedAt?:number
  private pausedMs=0
  get activeMs(){return Math.max(0,(this.pausedAt ?? Date.now())-this.started-this.pausedMs)}
  private pauseVersion=0
  private release?:()=>void
  private cancelled?:Promise<never>
  // Some providers finish long after the host stops waiting. Keep a single
  // cancellation listener for the whole board, including concurrent requests.
  private interruptible<T>(pending:Promise<T>){
    this.cancelled??=new Promise<never>((_,reject)=>{
      if(this.signal.aborted) reject(this.signal.reason)
      else this.signal.addEventListener('abort',()=>reject(this.signal.reason),{once:true})
    })
    return Promise.race([pending,this.cancelled])
  }
  get paused(){return !!this.waiting}
  pause(){
    if(this.paused || this.signal.aborted) return
    this.pausedAt=Date.now()
    this.pauseVersion++
    this.waiting=new Promise(resolve=>{this.release=resolve})
  }
  resume(){
    if(this.pausedAt!==undefined) this.pausedMs+=Math.max(0,Date.now()-this.pausedAt)
    this.pausedAt=undefined
    this.waiting=undefined
    this.release?.()
    this.release=undefined
  }
  override abort(reason?:unknown){
    super.abort(reason)
    this.resume()
  }
  invalidate(){
    this.abort(Object.assign(new DOMException('Superseded','AbortError'),{superseded:true}))
  }
  async request<T>(send:()=>Promise<T>,completed?:(value:T)=>void):Promise<T>{
    let version:number
    do {
      while(this.waiting) await this.waiting
      this.signal.throwIfAborted()
      version=this.pauseVersion
      if(this.canSend && !await this.interruptible(this.canSend())) this.invalidate()
      this.signal.throwIfAborted()
      // A pause and resume can both occur before the check returns.
    } while(version!==this.pauseVersion)
    try {
      const value=await this.interruptible(send())
      if(!this.signal.aborted) completed?.(value)
      return value
    }
    finally {
      while(this.waiting) await this.waiting
      this.signal.throwIfAborted()
    }
  }
}
