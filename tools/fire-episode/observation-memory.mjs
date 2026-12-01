import {sanitizeInput, hash} from './model-gateway.mjs';
import {SENSOR_IDS} from './protocol.mjs';

const assert = (ok, message) => { if (!ok) throw Error(message); };
const integer = value => Number.isSafeInteger(value) && value >= 0;

// An owned registry of already captured public packets, not a user-supplied file lookup.
// Images stay private; callers receive immutable references with server-computed hashes.
export class ObservationMemory {
  #episodeId;
  #groups = [];
  #packets = new Map();
  #maxGroups;

  constructor(episodeId, {maxGroups = 100} = {}) {
    assert(typeof episodeId === 'string' && episodeId.length > 0 && episodeId.length <= 200, 'invalid episode id');
    assert(integer(maxGroups) && maxGroups > 0 && maxGroups <= 1000, 'invalid memory capacity');
    this.#episodeId = episodeId;
    this.#maxGroups = maxGroups;
  }

  #checkEpisode(episodeId) { assert(episodeId === this.#episodeId, 'cross-episode memory access'); }

  register({episodeId, proprioception, packets}) {
    this.#checkEpisode(episodeId);
    assert(packets.every(p => p.episodeId === undefined || p.episodeId === episodeId), 'cross-episode capture');
    // Deliberately no history, cues, filename, arbitrary text, scenario or scoring fields.
    const clean = sanitizeInput({proprioception, packets, history:[]});
    const tick = clean.packets[0].tick;
    assert(clean.proprioception.tick === tick, 'register at capture time, not decision time');
    assert(!this.#groups.length || tick >= this.#groups.at(-1).captureTick, 'out-of-order capture');
    const normalized = clean.packets.map(p => {
      const packet = structuredClone(p), image = p.valid ? p.image : null;
      delete packet.image;
      delete packet.ageSeconds;
      const bytes = image ? Buffer.from(image.slice(22), 'base64') : null;
      return {packet, image, sha256:bytes ? hash(bytes) : null, bytes:bytes?.length ?? 0};
    });
    const digest = hash(JSON.stringify(normalized.map(({packet, sha256, bytes}) => ({packet,sha256,bytes}))));
    const previous = this.#groups.at(-1);
    if (previous?.captureTick === tick && previous.digest === digest) {
      return this.group({episodeId, groupId:previous.groupId, atTick:tick});
    }
    assert(this.#groups.length < this.#maxGroups, 'observation memory capacity exceeded');
    const groupId = `capture-${hash(this.#episodeId+'\0'+tick+'\0'+digest)}`, packetIds = [];
    for (const item of normalized) {
      const observationId = `obs-${hash(groupId+'\0'+item.packet.sensorId)}`;
      this.#packets.set(observationId, {...item, groupId, observationId});
      packetIds.push(observationId);
    }
    this.#groups.push({groupId, captureTick:tick, digest, packetIds});
    return this.group({episodeId, groupId, atTick:tick});
  }

  resolve({episodeId, observationId, atTick}) {
    this.#checkEpisode(episodeId);
    assert(integer(atTick), 'invalid observation query time');
    const item = this.#packets.get(observationId);
    assert(item, 'unknown observation reference');
    assert(item.packet.tick <= atTick, 'future observation rejected');
    return structuredClone({observationId, groupId:item.groupId, ...item.packet,
      captureTick:item.packet.tick, ageSeconds:(atTick-item.packet.tick)*.05,
      sha256:item.sha256, bytes:item.bytes});
  }

  image({episodeId, observationId, atTick}) {
    const ref = this.resolve({episodeId, observationId, atTick});
    return ref.valid ? this.#packets.get(observationId).image : null;
  }

  group({episodeId, groupId, atTick}) {
    this.#checkEpisode(episodeId);
    const group = this.#groups.find(g => g.groupId === groupId);
    assert(group, 'unknown capture reference');
    return {groupId, captureTick:group.captureTick,
      packets:group.packetIds.map(observationId => this.resolve({episodeId, observationId, atTick}))};
  }

  select({episodeId, currentGroupId, decisionTick, executions = [], maxHistoricalGroups = 2}) {
    this.#checkEpisode(episodeId);
    assert(integer(maxHistoricalGroups) && maxHistoricalGroups <= 2, 'history budget must be 0..2');
    const current = this.group({episodeId, groupId:currentGroupId, atTick:decisionTick});
    assert(this.#groups.filter(g => g.captureTick <= decisionTick).at(-1)?.groupId === currentGroupId,
      'current observation must be the latest registered capture');
    const available = this.#groups.filter(g => g.captureTick < current.captureTick);
    const chosen = [];
    const add = (group, reason) => {
      if (!group || chosen.length >= maxHistoricalGroups || chosen.some(g => g.groupId === group.groupId)) return;
      chosen.push({...this.group({episodeId, groupId:group.groupId, atTick:decisionTick}), selectionReason:reason});
    };
    const last = executions.filter(e => e.endedTick <= current.captureTick && e.action.type === 'suppress'
      && e.result.ok && e.result.reason === 'skill-executed').at(-1);
    if (last) {
      add(available.filter(g => g.captureTick <= last.startedTick).at(-1), 'before-latest-completed-skill');
      add(available.find(g => g.captureTick >= last.endedTick), 'first-capture-after-latest-completed-skill');
    }
    // Recency fallback is based only on capture times, never effectiveness or scoring.
    for (const group of [...available].reverse()) add(group, 'recent-distinct-capture');
    chosen.sort((a,b) => a.captureTick-b.captureTick);
    const references = [current,...chosen].flatMap(g => g.packets);
    assert(current.packets.map(p=>p.sensorId).join() === SENSOR_IDS.join(), 'invalid sensor group');
    return {mode:maxHistoricalGroups ? 'event-history' : 'ledger-only', current, historical:chosen,
      budgets:{maxHistoricalGroups, maxImages:3*(1+maxHistoricalGroups)},
      imageCount:references.filter(p=>p.valid).length,
      interpretation:'Historical images retain capture times. Recall is not a new observation; missing current sensors stay missing.'};
  }
}
