import { isBusinessDate } from '../time'

/**
 * REMINDERS and TO-DOS: the two things on Home that are not a view of another
 * module. Ported from RM's ownerDashboard.
 *
 * A REMINDER is an inbox: somebody on the floor writes it TO whoever runs the
 * workspace. It carries who sent it, and the inbox's job is to deal with it.
 * One-directional on purpose: no threads, no replies.
 *
 * A TO-DO is a line on one person's own list: something they (or a manager
 * who put it there) said would be done. Folding the two into one list would
 * make a screen that cannot tell a request apart from a plan.
 */

export type HomeReminderStatus = 'open' | 'done'

export interface HomeReminder {
  id: string
  body: string
  fromId: string | null
  fromName: string | null
  status: HomeReminderStatus
  /** Optional business day the sender is flagging it for. */
  dueDate: string | null
  /** The sender's flag. Not a priority queue: it just sorts first. */
  urgent: boolean
  createdAt: string
  doneAt: string | null
  doneById: string | null
  doneByName: string | null
}

/** Longest a reminder may be. A paragraph is a conversation, not a reminder. */
export const HOME_REMINDER_MAX_LENGTH = 500
/** Done reminders stay listed this long, so a wrong tick can be seen and put back. */
export const HOME_REMINDER_DONE_DAYS = 14
/** The inbox lists at most this many. */
export const HOME_REMINDER_LIST_LIMIT = 100

export function homeValidateReminder(input: { body: string; dueDate?: string | null }): string | null {
  const body = (input.body ?? '').trim()
  if (!body) return 'Write the reminder first.'
  if (body.length > HOME_REMINDER_MAX_LENGTH) return `Keep it under ${HOME_REMINDER_MAX_LENGTH} characters; this is ${body.length}.`
  if (input.dueDate && !isBusinessDate(input.dueDate)) return 'A due date has to be a real date.'
  return null
}

/**
 * Open first, urgent above that, then OLDEST first: a reminder that has sat for
 * a week is the one most likely to be forgotten, so it rises rather than sinks.
 * Done ones follow, most recently ticked first.
 */
export function homeSortReminders<T extends Pick<HomeReminder, 'status' | 'urgent' | 'createdAt' | 'doneAt' | 'id'>>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'open' ? -1 : 1
    if (a.status === 'open' && a.urgent !== b.urgent) return a.urgent ? -1 : 1
    if (a.status === 'done') return (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || a.id.localeCompare(b.id)
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  })
}

export interface HomeTodo {
  id: string
  body: string
  done: boolean
  /** Whose list it is on. */
  assigneeId: string
  assigneeName: string | null
  /** Who put it there (themselves, or a manager). */
  createdById: string | null
  createdByName: string | null
  createdAt: string
  doneAt: string | null
}

/** Longest a to-do may be. A paragraph is a project, not a line on a list. */
export const HOME_TODO_MAX_LENGTH = 200

export function homeValidateTodo(body: string): string | null {
  const text = (body ?? '').trim()
  if (!text) return 'Write the task first.'
  if (text.length > HOME_TODO_MAX_LENGTH) return `Keep it under ${HOME_TODO_MAX_LENGTH} characters; this is ${text.length}.`
  return null
}

/** Open first, oldest first; done ones sink, most recently ticked at the top of that group. */
export function homeSortTodos<T extends Pick<HomeTodo, 'done' | 'createdAt' | 'doneAt' | 'id'>>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1
    if (a.done) return (b.doneAt ?? '').localeCompare(a.doneAt ?? '') || a.id.localeCompare(b.id)
    return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  })
}
