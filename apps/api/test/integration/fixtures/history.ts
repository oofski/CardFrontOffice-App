import { must, type ModuleFixture } from './types'

/**
 * History: its routes take no ids (a record's history is a query string), so
 * there is nothing for B to reach for by id. Activity is recorded in both
 * workspaces so the raw-query check sees real rows.
 */
export const historyFixture: ModuleFixture = async ({ A, B }) => {
  must(await A.client.post(`/api/o/${A.slug}/history/activity/ping`, { device: 'alpha-device-1' }), 'activity ping in A')
  must(await B.client.post(`/api/o/${B.slug}/history/activity/ping`, { device: 'bravo-device-1' }), 'activity ping in B')
}
