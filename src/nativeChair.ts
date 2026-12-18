import { randomUUID } from 'node:crypto'
import { chairIdentity } from './protocol.ts'

type Call = (args:string[], signal:AbortSignal)=>Promise<any>

// Orca's bot offer command needs an existing bot chat. Instead prepare only the
// local New bot dialog, stopping before the owner's Create button.
export async function prepareNativeChair(name:string, signal:AbortSignal, call:Call) {
  const session = randomUUID()
  let windowId = ''
  let rows:string[] = []
  async function read(action:string, ...params:string[]) {
    signal.throwIfAborted()
    const result = await call(['computer',action,'--app','Orca','--session',session,
      '--no-screenshot',...(windowId ? ['--window-id',windowId] : []),...params],signal)
    const snapshot = result?.snapshot
    const id = String(snapshot?.window?.id ?? '')
    if (!id || id === 'none' || (windowId && id !== windowId) || typeof snapshot.treeText !== 'string') throw Error()
    windowId = id
    rows = snapshot.treeText.split('\n').map((s:string)=>s.trim())
  }
  function find(pattern:RegExp) {
    const found = rows.filter(line=>pattern.test(line))
    if (found.length !== 1) throw Error()
    return found[0].split(' ')[0]
  }
  async function expand(pattern:RegExp) {
    await read('perform-secondary-action','--action','Expand','--element-index',find(pattern),'--full-tree')
  }
  function form() {
    find(/^\d+ dialog New bot$/)
    find(/^\d+ heading New bot$/)
    find(/^\d+ text Local (Windows|Mac|macOS|Linux)$/)
    find(/^\d+ button (?:\(disabled\) )?Create$/)
    find(/^\d+ button Link to a project,/)
  }
  try {
    await read('get-app-state','--max-elements','120')
    find(/^\d+ window Orca$/)
    if (rows.some(row=>/^\d+ (dialog|menu) /.test(row))) return false
    if (!rows.some(row=>/^\d+ button New bot or group,/.test(row))) {
      const workspaces = find(/^\d+ button Workspaces$/)
      await read('click','--element-index',workspaces,'--full-tree')
    }
    find(/^\d+ text Bots$/)
    await expand(/^\d+ button New bot or group, Secondary Actions: Expand$/)
    find(/^\d+ menu New bot or group$/)
    await expand(/^\d+ menu item New bot, Secondary Actions: Expand$/)
    form()
    const blankIdentity = /^\d+ edit Identity, Secondary Actions: SetValue$/
    find(blankIdentity)
    await read('set-value','--element-index',find(/^\d+ edit Name, Secondary Actions: SetValue$/),
      '--value',name,'--full-tree')
    form()
    const named = () => rows.some(row=>row.replace(/^\d+ /,'') === 'edit Name '+name+', Secondary Actions: SetValue')
    if (!named()) return false
    await read('set-value','--element-index',find(blankIdentity),'--value',chairIdentity(name),'--full-tree')
    form()
    return named() && rows.some(row=>row.replace(/^\d+ /,'').startsWith('edit Identity '+chairIdentity(name).split('.')[0]+'.'))
  } catch {
    // Localization, unavailable accessibility actions or an edited draft:
    // return to guided setup without clicking, logging or retrying any field.
    return false
  }
}
