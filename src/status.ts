import { atlasBrief } from './atlasView.ts'
import type { Room } from './meeting.ts'
import { meetingState } from './outcomes.ts'
import type { PhoneActivity } from './protocol.ts'

export type Status='Discussing'|'Checking facts'|'Needs you'|'Done'

// The one status shown beside the meeting title and on the phone. Nexus works it out each time and never saves it.
// A label saved by an older version is read only for display. It cannot open or settle a question, a hold or a plan.
export function meetingStatus(room:Room,activity?:PhoneActivity):Status{
  if(activity==='checking') return 'Checking facts'
  if(activity==='running' || activity==='paused') return 'Discussing'
  const {state:label,...real}=room
  if(label==='archived') return 'Done'
  if(meetingState({messages:room.messages})==='waiting') return 'Needs you'
  // A send the host started and has not approved yet. A plan that merely could be sent asks for nothing.
  if(activity==='approving') return 'Needs you'
  const {kind}=atlasBrief(real)
  // A finished Adaptive meeting shows its answer even when some of it could not be confirmed.
  return label==='ready' || label==='decided' || kind==='answer' || kind==='research' && !!room.adaptive?.stop ? 'Done' : 'Discussing'
}
