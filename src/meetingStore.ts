import type { OrcaWorkerApi } from 'orca/worker'
import type { Room } from './meeting.ts'
import { capacity } from './meeting.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { libraryFrom, libraryKey } from './project.ts'
import { registerExecution } from './executionWorker.ts'
import type { local } from './chair.ts'
import { pieceLimit, piecesLimit } from './transfer.ts'

// Each panel has its own save queue. Serialize the read and write together
// in the shared worker so two panels cannot both commit the same revision.
export function registerMeetingStore(orca:OrcaWorkerApi,call?:typeof local) {
  let queue=Promise.resolve()
  function serialize<T>(write:()=>Promise<T>){
    const result=queue.then(write)
    queue=result.then(()=>{},()=>{})
    return result
  }
  registerExecution(orca,serialize,call)
  // A meeting larger than one Orca message arrives in order as pieces of its JSON. The last request names the
  // handler. It then runs exactly as if the request had arrived whole, with the same checks.
  type Handler=(input:any,context:any)=>unknown
  const large=new Map<string,Handler>()
  const uploads=new Map<string,{total:number;pieces:string[]}>()
  const handle=((name:string,handler:Handler)=>{
    large.set(name,handler)
    return orca.panels.handle(name as 'room.commit',handler as never)
  }) as typeof orca.panels.handle
  const interrupted='The save was interrupted. Retry it.'
  orca.panels.handle('room.piece',({id,index,total,text},{panel})=>{
    const key=panel.id+':'+id
    if(index===0 && /^[a-f0-9]{32}$/.test(id) && Number.isInteger(total) && total>0 && total<=piecesLimit){
      uploads.delete(key)
      if(uploads.size>=8) uploads.delete(uploads.keys().next().value!)
      uploads.set(key,{total,pieces:[]})
    }
    const upload=uploads.get(key)
    if(panel.contributionId!=='roundtable' || !upload || upload.total!==total || upload.pieces.length!==index || index>=total ||
      typeof text!=='string' || text.length>pieceLimit){
      uploads.delete(key)
      throw Error(interrupted)
    }
    return {received:upload.pieces.push(text)}
  })
  orca.panels.handle('room.joined',async({id,name},context)=>{
    const key=context.panel.id+':'+id,upload=uploads.get(key),handler=large.get(name)
    uploads.delete(key)
    if(!handler || !upload || upload.pieces.length!==upload.total) throw Error(interrupted)
    return handler(JSON.parse(upload.pieces.join('')),context)
  })
  handle('room.archiveSave',({key,room},{signal,panel})=>
    serialize(async()=>{
      if(panel.contributionId!=='roundtable' || !/^archive-v1-\d+-[a-f0-9]{32}$/.test(key) ||
        !Array.isArray(room?.messages) || room.messages.length>capacity) throw Error('Invalid archive')
      if(await orca.storage.get(key)) throw Error('Archive already exists')
      signal.throwIfAborted()
      await orca.storage.set(key,room)
      return {saved:true as const}
    }))
  handle('room.commit',({expected,room,writeId},{signal,panel})=>
    serialize(async()=>{
      if(panel.contributionId!=='roundtable' || !Array.isArray(room?.messages) || room.messages.length>capacity)
        throw Error('Invalid meeting')
      const saved=await orca.storage.get('meeting-v1') as (Room & {revision?:string})|null
      signal.throwIfAborted()
      if(writeId && !/^[a-f0-9]{32}$/.test(writeId)) throw Error('Invalid save ID')
      if(writeId && saved?.revision===writeId) return isDeepStrictEqual(saved,{...room,revision:writeId}) ? {revision:writeId} : {changed:true as const}
      if((saved?.revision ?? saved?.sessionId ?? null)!==expected) return {changed:true as const}
      const revision=writeId || randomUUID()
      await orca.storage.set('meeting-v1',{...room,revision})
      return {revision}
    }))
  // Renames and explicit deletes share a queue and compare the exact
  // preview, so an old panel cannot erase a newer version or the live room.
  handle('room.archiveEdit',({key,expected,name,confirmDelete},{panel,signal})=>
    serialize(async()=>{
      if(panel.contributionId!=='roundtable' || !/^archive-v1-\d+-[a-f0-9]{32}$/.test(key)) throw Error('Invalid archive')
      const saved=await orca.storage.get(key)
      signal.throwIfAborted()
      if(!saved || typeof saved!=='object' || !isDeepStrictEqual(saved,expected)) return {changed:true}
      if(confirmDelete===true && name===undefined) await orca.storage.delete(key)
      else if(!confirmDelete && typeof name==='string' && name.trim() && name.length<=90)
        await orca.storage.set(key,{...saved,name:name.trim()})
      else throw Error('Invalid archive edit')
      return {changed:false}
    }))
  // Editing a rate or a board must never write a panel's cached copy of
  // project memory. Reject concurrent changes within the same section.
  orca.panels.handle('room.libraryCommit',({section,expected,value},{signal,panel})=>
    serialize(async()=>{
      if(panel.contributionId!=='roundtable' || !['rate','projects','boards'].includes(section))
        throw Error('Invalid library section')
      const saved=libraryFrom(await orca.storage.get(libraryKey))
      signal.throwIfAborted()
      if(!isDeepStrictEqual(saved[section]??null,expected)) return {changed:true}
      const updated=libraryFrom({...saved,[section]:value})
      if(!isDeepStrictEqual(updated[section]??null,value)) throw Error('Invalid library update')
      await orca.storage.set(libraryKey,updated)
      return {changed:false}
    }))
}
