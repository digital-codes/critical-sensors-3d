/** Window event the idle demo loop dispatches at every stage change (every
 *  camera-view change, main.ts loopTick) so an embedder can refresh its
 *  remote data in step with the idle cadence. The www DataPane reloads the
 *  sensor series on it — an unattended dashboard stays current for days
 *  without a page reload. */
export const IDLE_STAGE_EVENT = 'wiese3d:idle-stage';

/** Event payload: the idle stage that just became active. */
export interface IdleStageDetail {
  stage: string;
}
