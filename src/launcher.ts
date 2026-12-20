import type { OrcaWorkerApi } from 'orca/worker'
import { local } from './chair.ts'

// Orca derives the key from the publisher. A development folder uses "local".
// Only open the panel on a deliberate command, never on worker startup.
export function registerLauncher(orca:OrcaWorkerApi, call=local) {
  orca.commands.register('roundtable.open',(_args,{signal})=>openPanel(signal,call))
}

export async function openPanel(signal:AbortSignal,call=local) {
    try {
      const {plugins} = await call(['plugin','list'],signal)
      const matches = plugins.filter((p:any)=>
        typeof p?.pluginKey==='string' && /^(sotamachine|local)\.roundtable$/i.test(p.pluginKey) &&
        p.status==='running' && p.panels?.some((panel:any)=>panel.id==='roundtable') &&
        p.commands?.some((command:any)=>command.id==='roundtable.open'))
      if (matches.length!==1) return 'Choose Ariadne’s Wake in the right sidebar under More sidebar tabs.'
      if (signal.aborted) return
      await call(['plugin','open',matches[0].pluginKey,'--panel','roundtable'],signal)
    } catch {
      if (!signal.aborted) return 'Open a local workspace and try again, or choose Ariadne’s Wake in the right sidebar under More sidebar tabs.'
    }
}
