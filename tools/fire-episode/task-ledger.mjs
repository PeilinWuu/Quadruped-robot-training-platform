import {MAP, validateAction} from './protocol.mjs';

const assert = (ok, message) => { if (!ok) throw Error(message); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const vector = value => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
const reasons = new Set(['arrived', 'unreachable', 'skill-executed', 'wait-complete',
  'resource-exhausted', 'report-recorded', 'episode-ended', 'busy', 'interrupted']);

// This module accepts execution facts only. It must never receive an Episode or full log.
export function executionFact(raw) {
  assert(raw && integer(raw.index) && integer(raw.startedTick) && integer(raw.endedTick)
    && raw.endedTick >= raw.startedTick, 'invalid execution time/index');
  assert(!validateAction(raw.action), 'invalid execution action');
  assert(vector(raw.from) && vector(raw.to), 'invalid execution pose');
  assert(typeof raw.mapVersion === 'string' && /^[a-f0-9]{64}$/.test(raw.mapVersion), 'invalid map version');
  const r = raw.result;
  assert(r && typeof r.ok === 'boolean' && reasons.has(r.reason)
    && r.action === raw.action.type, 'invalid execution receipt');
  const completed = {moveTo:'arrived',wait:'wait-complete',suppress:'skill-executed',report:'report-recorded',stop:'report-recorded'};
  assert(r.ok ? r.reason === completed[raw.action.type]
    : !Object.values(completed).includes(r.reason), 'receipt status/action mismatch');
  assert(r.reason !== 'unreachable' || raw.action.type === 'moveTo', 'unreachable is a movement receipt');
  assert(r.reason !== 'resource-exhausted' || raw.action.type === 'suppress', 'resource failure requires suppression');
  assert(r.used === undefined || Number.isFinite(r.used) && r.used >= 0
    && raw.action.type === 'suppress' && r.used <= raw.action.duration + 1e-8, 'invalid resource receipt');
  const result = {ok:r.ok, reason:r.reason, action:r.action};
  if (r.used !== undefined) result.used = r.used;
  return {index:raw.index, startedTick:raw.startedTick, endedTick:raw.endedTick,
    action:structuredClone(raw.action), result, from:[...raw.from], to:[...raw.to], mapVersion:raw.mapVersion};
}

export class TaskLedger {
  #events = [];

  append(raw) {
    const event = executionFact(raw), previous = this.#events.at(-1);
    assert(event.index === this.#events.length, 'execution index must be contiguous');
    assert(!previous || event.startedTick >= previous.endedTick, 'overlapping execution');
    this.#events.push(event);
    return structuredClone(event);
  }

  eventsAt(tick) {
    assert(integer(tick), 'invalid ledger query tick');
    return structuredClone(this.#events.filter(e => e.endedTick <= tick));
  }

  summarize(tick, {robot, mapVersion, recentLimit = 6} = {}) {
    assert(vector(robot) && /^[a-f0-9]{64}$/.test(mapVersion), 'invalid ledger query state');
    assert(Number.isInteger(recentLimit) && recentLimit >= 0 && recentLimit <= 20, 'invalid recent limit');
    const events = this.eventsAt(tick);
    const targets = MAP.targets.map(({id}) => {
      const rows = events.filter(e => e.action.type === 'suppress' && e.action.target === id);
      const executed = rows.filter(e => e.result.reason === 'skill-executed' && e.result.ok);
      const last = executed.at(-1);
      return {target:id, attempts:rows.length, completedSkills:executed.length,
        resourceUsed:rows.reduce((sum, e) => sum + (e.result.used ?? 0), 0),
        lastExecution:last ? {index:last.index, startedTick:last.startedTick, endedTick:last.endedTick,
          requestedDuration:last.action.duration, used:last.result.used ?? 0} : null,
        verificationPending:!!last};
    });
    const failedMoves = events.filter(e => e.action.type === 'moveTo' && !e.result.ok).map(e => ({
      index:e.index, viewpoint:e.action.viewpoint, reason:e.result.reason, tick:e.endedTick,
      from:e.from, mapVersion:e.mapVersion,
      sameStartAndMap:e.mapVersion === mapVersion && Math.hypot(e.from[0]-robot[0],e.from[1]-robot[1]) < .01,
    }));
    const reported = events.filter(e => e.action.type === 'report').at(-1);
    return {schema:'fire-task-ledger-v1', throughTick:tick, totalExecutions:events.length,
      visited:events.filter(e => e.action.type === 'moveTo' && e.result.ok && e.result.reason === 'arrived')
        .map(e => ({viewpoint:e.action.viewpoint, tick:e.endedTick})),
      targets, failedMoves, recentExecutions:recentLimit ? events.slice(-recentLimit) : [],
      lastReportedConclusion:reported?.action.conclusion ?? null,
      interpretation:'Execution facts only. A completed skill or reported conclusion does not verify its effect.'};
  }
}
