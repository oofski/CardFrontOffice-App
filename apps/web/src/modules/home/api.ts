import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { HomeRecurringDue, HomeReminder, HomeTodo } from '@cfo/domain'
import { api, orgApi } from '../../lib/api'
import { useEntitlements, usePermission, useWorkspace } from '../../lib/session'

/** Response shapes from apps/api/src/modules/home/routes.ts. */

export interface RemindersResponse {
  reminders: HomeReminder[]
  open: number
  urgent: number
}

export interface TodosResponse {
  who: string
  todos: HomeTodo[]
}

export interface RecurringJob {
  id: string
  title: string
  everyDays: number
  anchorDate: string
  leadDays: number
  lastDoneOn: string | null
  previousDoneOn: string | null
  lastDoneByName: string | null
  active: boolean
  assigneeId: string
  assigneeName: string | null
  createdByName: string | null
  everyLabel: string
  due: HomeRecurringDue | null
}

export interface RecurringResponse {
  who: string
  today: string
  tasks: RecurringJob[]
  due: HomeRecurringDue[]
}

export interface HomePerson {
  userId: string
  name: string
  roleLabel: string
  isMe: boolean
}

export interface BriefState {
  day: string
  due: boolean
  fromHour: number
  forYou: boolean
}

/** Every home query key starts here, so one invalidate refreshes the page. */
export function homeKey(slug: string, ...rest: string[]): string[] {
  return ['ws', slug, 'home', ...rest]
}

/** What this person may do on Home, asked once. */
export function useHomeAccess() {
  const ent = useEntitlements()
  const inbox = usePermission('home.inbox')
  const assign = usePermission('home.assign')
  const lists = ent.can('home.reminders')
  return { lists, inbox: lists && inbox, assign: lists && assign, dashboard: ent.can('home.dashboard') }
}

export function useReminders(enabled = true) {
  const ws = useWorkspace()
  return useQuery({
    queryKey: homeKey(ws.org.slug, 'reminders'),
    queryFn: () => api.get<RemindersResponse>(orgApi(ws.org.slug, '/home/reminders')),
    enabled,
    refetchInterval: 60_000
  })
}

export function useTodos(who = 'me', enabled = true) {
  const ws = useWorkspace()
  return useQuery({
    queryKey: homeKey(ws.org.slug, 'todos', who),
    queryFn: () => api.get<TodosResponse>(orgApi(ws.org.slug, `/home/todos?who=${encodeURIComponent(who)}`)),
    enabled
  })
}

export function useRecurring(who = 'me', enabled = true) {
  const ws = useWorkspace()
  return useQuery({
    queryKey: homeKey(ws.org.slug, 'recurring', who),
    queryFn: () => api.get<RecurringResponse>(orgApi(ws.org.slug, `/home/recurring?who=${encodeURIComponent(who)}`)),
    enabled
  })
}

export function usePeople(enabled = true) {
  const ws = useWorkspace()
  return useQuery({
    queryKey: homeKey(ws.org.slug, 'people'),
    queryFn: () => api.get<HomePerson[]>(orgApi(ws.org.slug, '/home/people')),
    enabled,
    staleTime: 60_000
  })
}

/** A write under /home that refreshes every home list when it lands. */
export function useHomeWrite<V>(send: (slug: string, v: V) => Promise<unknown>, after?: () => void) {
  const ws = useWorkspace()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: V) => send(ws.org.slug, v),
    onSuccess: () => {
      after?.()
      void qc.invalidateQueries({ queryKey: homeKey(ws.org.slug) })
    }
  })
}

export const homeApi = {
  sendReminder: (slug: string, v: { body: string; urgent: boolean }) => api.post<HomeReminder>(orgApi(slug, '/home/reminders'), v),
  setReminder: (slug: string, v: { id: string; status: 'open' | 'done' }) => api.patch<HomeReminder>(orgApi(slug, `/home/reminders/${v.id}`), { status: v.status }),
  deleteReminder: (slug: string, id: string) => api.del(orgApi(slug, `/home/reminders/${id}`)),
  addTodo: (slug: string, v: { body: string; assigneeId?: string }) => api.post<HomeTodo>(orgApi(slug, '/home/todos'), v),
  patchTodo: (slug: string, v: { id: string; body?: string; done?: boolean; assigneeId?: string }) => {
    const { id, ...rest } = v
    return api.patch<HomeTodo>(orgApi(slug, `/home/todos/${id}`), rest)
  },
  deleteTodo: (slug: string, id: string) => api.del(orgApi(slug, `/home/todos/${id}`)),
  clearDone: (slug: string, who?: string) => api.post<{ cleared: number }>(orgApi(slug, '/home/todos/clear-done'), who ? { who } : {}),
  addJob: (slug: string, v: { title: string; everyDays: number; anchorDate: string; leadDays: number; assigneeId?: string }) => api.post<RecurringJob>(orgApi(slug, '/home/recurring'), v),
  patchJob: (slug: string, v: { id: string; title?: string; everyDays?: number; anchorDate?: string; leadDays?: number; active?: boolean; assigneeId?: string }) => {
    const { id, ...rest } = v
    return api.patch<RecurringJob>(orgApi(slug, `/home/recurring/${id}`), rest)
  },
  tickJob: (slug: string, v: { id: string; occurrence: string }) => api.post<RecurringJob>(orgApi(slug, `/home/recurring/${v.id}/done`), { occurrence: v.occurrence }),
  undoJob: (slug: string, v: { id: string; occurrence: string }) => api.post<RecurringJob>(orgApi(slug, `/home/recurring/${v.id}/undo`), { occurrence: v.occurrence }),
  deleteJob: (slug: string, id: string) => api.del(orgApi(slug, `/home/recurring/${id}`)),
  brief: (slug: string) => api.get<BriefState>(orgApi(slug, '/home/brief')),
  closeBrief: (slug: string, day: string) => api.post<{ day: string }>(orgApi(slug, '/home/brief/close'), { day })
}
