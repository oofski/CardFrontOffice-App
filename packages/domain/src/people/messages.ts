/**
 * TEAM MESSAGES: conversations between people in the workspace.
 *
 * Two people make a direct conversation, more make a group, and a broadcast
 * goes to everybody on the team at the moment it is sent. Only the people in
 * a conversation can read it or reply.
 */

export type PeopleThreadKind = 'direct' | 'group' | 'broadcast'
export const PEOPLE_THREAD_KINDS: readonly PeopleThreadKind[] = ['direct', 'group', 'broadcast']

export function peopleIsThreadKind(v: unknown): v is PeopleThreadKind {
  return PEOPLE_THREAD_KINDS.includes(v as PeopleThreadKind)
}

/** How long a message may be. */
export const PEOPLE_MESSAGE_MAX = 4000
/** How long a conversation's name may be. */
export const PEOPLE_THREAD_TITLE_MAX = 120
/** How much of the newest message the conversation list keeps. */
export const PEOPLE_MESSAGE_PREVIEW = 280

/** What to call a conversation for one reader: its name, "Everyone", or the other people in it. */
export function peopleThreadTitle(
  thread: { title: string; kind: PeopleThreadKind; participants: readonly { staffId: string; name: string }[] },
  readerStaffId: string
): string {
  if (thread.title.trim()) return thread.title.trim()
  if (thread.kind === 'broadcast') return 'Everyone'
  const others = thread.participants.filter((p) => p.staffId !== readerStaffId)
  if (others.length === 0) return 'Just you'
  if (others.length <= 3) return others.map((p) => p.name).join(', ')
  return `${others[0]!.name} and ${others.length - 1} others`
}

export function peopleValidateMessage(body: string | null | undefined): string | null {
  const text = (body ?? '').trim()
  if (!text) return 'Type something first.'
  if (text.length > PEOPLE_MESSAGE_MAX) return `That is longer than a message can be (${PEOPLE_MESSAGE_MAX.toLocaleString('en-US')} characters).`
  return null
}

export function peopleValidateThread(input: { title?: string | null; participantIds: readonly string[]; body?: string | null }): string | null {
  const people = (input.participantIds ?? []).filter((id) => !!id?.trim())
  if (people.length === 0) return 'Pick at least one person.'
  if ((input.title ?? '').length > PEOPLE_THREAD_TITLE_MAX) return 'That name is too long.'
  if (input.body != null && input.body.trim()) return peopleValidateMessage(input.body)
  return null
}

/** Two people (the author included) make a direct conversation; more make a group. */
export function peopleThreadKindFor(peopleCount: number): PeopleThreadKind {
  return peopleCount <= 2 ? 'direct' : 'group'
}
