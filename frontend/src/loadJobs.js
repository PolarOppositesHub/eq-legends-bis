/**
 * Full-screen wait overlay jobs.
 *
 * Catalog metadata and inventory import change what the rest of the window
 * can show, so those still cover the app. Best in Slot, icon fetches,
 * Simulator totals, and upgrade ranks run in the background. Covering the
 * window for those jobs left Item Search and Quest Hub visible but
 * uneditable: the restored query stayed in the box, the overlay sat on
 * top, and clicks never reached the field.
 */

export const BLOCKING_LOAD_IDS = ['meta', 'import']

const BLOCKING = new Set(BLOCKING_LOAD_IDS)

export function isBlockingLoadJob(job) {
  return !!(job && BLOCKING.has(job.id))
}

export function blockingLoadJobs(jobs) {
  return (Array.isArray(jobs) ? jobs : []).filter(isBlockingLoadJob)
}
