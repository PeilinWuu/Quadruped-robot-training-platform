import {MAP} from './protocol.mjs';
import {sanitizeInput, hash} from './model-gateway.mjs';

// Offline request construction only. No credentials, provider transport, or live rollout switch.
export function buildContext({episodeId, memory, ledger, currentGroupId, proprioception,
  mapVersion, maxHistoricalGroups = 2}) {
  const current = memory.group({episodeId,groupId:currentGroupId,atTick:proprioception.tick});
  const packets = current.packets.map(p => ({...p,
    image:memory.image({episodeId,observationId:p.observationId,atTick:proprioception.tick})}));
  const clean = sanitizeInput({proprioception:{...proprioception,
    lastAction:ledger.eventsAt(proprioception.tick).at(-1)?.result ?? null},packets,history:[]});
  const tick = clean.proprioception.tick;
  return {protocol:'fire-policy-v3-offline', map:structuredClone(MAP),
    proprioception:clean.proprioception,
    taskLedger:ledger.summarize(tick,{robot:clean.proprioception.robot,mapVersion}),
    observations:memory.select({episodeId,currentGroupId,decisionTick:tick,
      executions:ledger.eventsAt(tick),maxHistoricalGroups})};
}

export function buildContextRequest({memory, episodeId, config, prompt, ...options}) {
  const context = buildContext({...options,memory,episodeId});
  // Resolve every image using the registry; never accept image payloads/paths supplied in the context.
  const metadata = structuredClone(context), attachments = [], seen = new Set();
  const groups = [metadata.observations.current,...metadata.observations.historical];
  if (groups.length > 3 || groups.some(g => g.packets.length !== 3)) throw Error('image budget exceeded');
  for (const group of groups) for (const p of group.packets) {
    const trusted = memory.resolve({episodeId,observationId:p.observationId,atTick:context.proprioception.tick});
    if (JSON.stringify(trusted) !== JSON.stringify(p)) throw Error('observation reference tampered');
    if (seen.has(p.observationId)) throw Error('duplicate image reference');
    seen.add(p.observationId);
    if (p.valid) {
      attachments.push({observationId:p.observationId, sensorId:p.sensorId, tick:p.captureTick,
        role:group === metadata.observations.current ? 'current' : 'historical',
        image:memory.image({episodeId,observationId:p.observationId,atTick:context.proprioception.tick}),
        sha256:p.sha256});
      p.attachment = attachments.length;
    }
  }
  const content = [{type:'text',text:JSON.stringify(metadata)}];
  for (const p of attachments) content.push({type:'text',text:`Attachment ${p.role}: ${p.sensorId}; capture tick ${p.tick}; ${p.observationId}`},
    {type:'image_url',image_url:{url:p.image,detail:'high'}});
  const request = {model:config.model,messages:[{role:'system',content:prompt},{role:'user',content}],
    stream:false,store:false,reasoning_effort:config.reasoningEffort,
    max_completion_tokens:config.maxCompletionTokens,response_format:{type:'json_object'}};
  return {request,requestSha256:hash(JSON.stringify(request)),
    attachments:attachments.map(({image,...p})=>p)};
}
