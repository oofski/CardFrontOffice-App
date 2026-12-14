/** History: pure logic shared by the API and the screens. Every export is prefixed history/HISTORY_ so modules never collide. */
export * from './words'
export * from './activity'

/** Lines per page of the timeline, and the most one request may ask for. */
export const HISTORY_PAGE = 100
export const HISTORY_PAGE_MAX = 200
/** The activity summary covers at most this many days. */
export const HISTORY_ACTIVITY_MAX_RANGE_DAYS = 92
