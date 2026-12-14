import { must, type ModuleFixture } from './types'

/** Home: one reminder, one to-do and one repeating job in workspace A, for B to reach for. */
export const homeFixture: ModuleFixture = async ({ A, B, ids, bodies }) => {
  const base = `/api/o/${A.slug}/home`
  const reminder = must(await A.client.post(`${base}/reminders`, { body: 'Alpha: restock the sleeves', urgent: true }), 'home reminder')
  ids.reminderId = reminder.body.id
  const todo = must(await A.client.post(`${base}/todos`, { body: 'Alpha: call the bank' }), 'home todo')
  ids.todoId = todo.body.id
  const job = must(await A.client.post(`${base}/recurring`, { title: 'Alpha: run payroll', everyDays: 14, anchorDate: '2026-01-07' }), 'home recurring job')
  ids.taskId = job.body.id

  // Something in B too, so "nothing back" is not trivially true.
  must(await B.client.post(`/api/o/${B.slug}/home/todos`, { body: 'Bravo: count the boxes' }), 'home todo in B')

  bodies['PATCH /home/reminders/:reminderId'] = { status: 'done' }
  bodies['PATCH /home/todos/:todoId'] = { done: true }
  bodies['PATCH /home/recurring/:taskId'] = { title: 'renamed by the wrong workspace' }
  bodies['POST /home/recurring/:taskId/done'] = { occurrence: '2026-01-07' }
  bodies['POST /home/recurring/:taskId/undo'] = { occurrence: '2026-01-07' }
}
