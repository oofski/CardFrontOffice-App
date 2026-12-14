import { addMember } from '../../../../../tests/support/harness'
import { must, type ModuleFixture } from './types'

/** People: one of each record in workspace A that a People route takes an id for. */
export const peopleFixture: ModuleFixture = async ({ t, A, B, ids, bodies }) => {
  const base = `/api/o/${A.slug}/people`
  const me = must(await A.client.get(`${base}/me`), 'people me')
  ids.peopleStaffId = me.body.me.id

  // A second person on A's team, for a conversation.
  const mate = await addMember(t.app, A.client, A.slug, 'packer', 'Alpha Picker')
  const added = must(await A.client.post(`${base}/staff`, { userId: mate.userId, name: 'Alpha Picker', email: mate.email, role: 'packer' }), 'people staff add')

  const shift = must(await A.client.post(`${base}/schedule/shifts`, { staffId: ids.peopleStaffId, day: '2026-03-02', startTime: '09:00', endTime: '17:00' }), 'people shift')
  ids.peopleShiftId = shift.body.id

  const entry = must(await A.client.post(`${base}/hours/entries`, { staffId: ids.peopleStaffId, clockIn: '2026-03-02T09:00', clockOut: '2026-03-02T17:00' }), 'people entry')
  ids.peopleEntryId = entry.body.id

  const rate = must(await A.client.post(`${base}/pay/rates`, { staffId: ids.peopleStaffId, payType: 'hourly', hourlyRateCents: 2000, effectiveFrom: '2026-03-01' }), 'people rate')
  ids.peoplePayRateId = rate.body.id

  const thread = must(await A.client.post(`${base}/messages`, { participantIds: [added.body.id], body: 'Alpha private message' }), 'people thread')
  ids.peopleThreadId = thread.body.id

  must(await A.client.put(`${base}/signoff/person`, { staffId: added.body.id }), 'people signoff person')
  must(await A.client.post(`${base}/signoff/test`), 'people signoff test')
  const panel = must(await A.client.get(`${base}/signoff`), 'people signoff panel')
  ids.peopleSignoffId = panel.body.history[0].id

  // Bodies that pass validation, so B's requests reach the lookup.
  bodies['PATCH /people/staff/:peopleStaffId'] = { title: 'Taken over' }
  bodies['PATCH /people/hours/entries/:peopleEntryId'] = { clockIn: '2026-03-02T08:00', clockOut: '2026-03-02T17:00' }
  bodies['POST /people/messages/:peopleThreadId/messages'] = { body: 'From the wrong workspace' }
  bodies['POST /people/messages/:peopleThreadId/people'] = { staffIds: [ids.peopleStaffId] }

  // Some of B's own, so "nothing leaks" is not trivially true.
  must(await B.client.get(`/api/o/${B.slug}/people/me`), 'people me (B)')
}
