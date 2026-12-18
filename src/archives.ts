import { restore, transcript, type Room } from './meeting.ts'
import { ids } from './protocol.ts'
import { brief, title } from './brief.ts'

const prefix = 'archive-v1-'

// Archive only on the host's explicit selection. Reading a snapshot never replaces the active room.
export async function archive(room:Room) {
  await orca.storage.set(prefix+Date.now(),structuredClone(room))
}

export async function listArchives() {
  const list = document.getElementById('archiveList')!
  list.textContent = 'Loading…'
  try {
    const keys = (await orca.storage.keys()).filter(k=>k.startsWith(prefix)).sort().reverse()
    list.replaceChildren()
    if (!keys.length) list.textContent = 'Choose Archived in the status menu to save a local copy.'
    for (const key of keys) {
      const item = document.createElement('details')
      const heading = document.createElement('summary')
      const date = new Date(Number(key.slice(prefix.length))).toLocaleString()
      heading.textContent = date
      const content = document.createElement('div')
      item.append(heading,content)
      list.append(item)
      try {
        const saved = restore(await orca.storage.get(key),[...ids])
        heading.textContent = title(saved)+' · '+date
        item.ontoggle = ()=>{
          content.replaceChildren()
          if (!item.open) return
          for (const name of ['Brief','Transcript'] as const) {
            const button = document.createElement('button')
            button.textContent = 'Export '+name.toLowerCase()
            button.disabled = !orca.files
            button.onclick = async()=>{
              try {
                await orca.files?.saveAs({suggestedName:name+'.md',mimeType:'text/markdown',
                  data:name==='Brief'?brief(saved):transcript(saved.messages)})
              } catch { button.textContent='Export failed · Retry' }
            }
            content.append(button)
          }
          const body = document.createElement('p')
          body.textContent = transcript(saved.messages)
          content.append(body)
          if (saved.notes) {
            const notes = document.createElement('p')
            notes.textContent = 'Private notes\n'+saved.notes
            content.append(notes)
          }
        }
      } catch { heading.textContent = date+' · Could not read archived meeting' }
    }
  } catch { list.textContent = 'Could not load your local archive.' }
}
