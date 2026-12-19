import type { OrcaWorkerApi } from 'orca/worker'
import type { Room } from './meeting.ts'
import { capacity } from './meeting.ts'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { libraryFrom, libraryKey } from './project.ts'

// Each panel has its own save queue. Serialize the read and write together
// in the shared worker so two panels cannot both commit the same revision.
export function registerMeetingStore(orca:OrcaWorkerApi) {
  let queue=Promise.resolve()
  function serialize<T>(write:()=>Promise<T>){
    const result=queue.then(write)
    queue=result.then(()=>{},()=>{})
    return result
  }
  orca.panels.handle('room.commit',({expected,room},{signal,panel})=>
    serialize(async()=>{
      if(panel.contributionId!=='roundtable' || !Array.isArray(room?.messages) || room.messages.length>capacity)
        throw Error('Invalid meeting')
      const saved=await orca.storage.get('meeting-v1') as (Room & {revision?:string})|null
      signal.throwIfAborted()
      if((saved?.revision ?? saved?.sessionId ?? null)!==expected) return {changed:true as const}
      const revision=randomUUID()
      await orca.storage.set('meeting-v1',{...room,revision})
      return {revision}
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
