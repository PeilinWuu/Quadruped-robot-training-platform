import {ObservationMemory} from './observation-memory.mjs';
import {TaskLedger,executionFact} from './task-ledger.mjs';
import {buildContext,buildContextRequest} from './protocol-v3.mjs';
import {sanitizeInput} from './model-gateway.mjs';

const assert=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);

// A streaming public boundary for the render lab. The simulator remains a trusted
// client; this is not hardware attestation or a provider transport.
export class ContextSession {
  #id; #map; #memory; #ledger=new TaskLedger(); #state=null; #group=null; #captures=[];
  constructor(episodeId,mapVersion) {
    assert(/^[a-f0-9]{64}$/.test(mapVersion),'invalid map hash');
    this.#id=episodeId;this.#map=mapVersion;this.#memory=new ObservationMemory(episodeId);
  }
  capture({episodeId,proprioception,packets}) {
    assert(episodeId===this.#id,'cross-session capture');
    const clean=sanitizeInput({proprioception,packets,history:[]});
    const p=clean.proprioception;
    if(this.#state){
      assert(p.tick===this.#state.tick,'capture needs completed execution receipt');
      assert(same(p.robot,this.#state.robot)&&Math.abs(p.resources-this.#state.resources)<1e-7,'capture state differs from receipts');
      assert(same(p.lastAction,this.#state.lastAction),'capture last action differs from ledger');
    }else assert(p.tick===0&&p.lastAction===null,'session must start before any action');
    this.#group=this.#memory.register({episodeId:this.#id,proprioception:p,packets});
    this.#state=structuredClone(p);
    if(this.#captures.at(-1)?.groupId!==this.#group.groupId)this.#captures.push(structuredClone(this.#group));
    return this.preview();
  }
  executed(raw) {
    assert(this.#state,'initial capture required');
    const fact=executionFact(raw);
    assert(fact.mapVersion===this.#map,'map changed inside session');
    assert(fact.startedTick===this.#state.tick&&same(fact.from,this.#state.robot),'execution is not contiguous');
    assert((fact.result.used??0)<=this.#state.resources+1e-7,'resource overspend');
    assert(fact.action.type==='moveTo'||same(fact.from,fact.to),'non-motion action changed position');
    const stored=this.#ledger.append(fact);
    this.#state={...this.#state,tick:fact.endedTick,simTime:fact.endedTick*.05,
      robot:fact.to,resources:this.#state.resources-(fact.result.used??0),lastAction:fact.result};
    return stored;
  }
  #options(maxHistoricalGroups) {
    assert(this.#group&&this.#state.tick===this.#group.captureTick,'capture required after execution');
    return {episodeId:this.#id,memory:this.#memory,ledger:this.#ledger,currentGroupId:this.#group.groupId,
      proprioception:this.#state,mapVersion:this.#map,maxHistoricalGroups};
  }
  preview(maxHistoricalGroups=2) { return buildContext(this.#options(maxHistoricalGroups)); }
  inspect(config,prompt,maxHistoricalGroups=2) {
    const {request,requestSha256,attachments}=buildContextRequest({...this.#options(maxHistoricalGroups),config,prompt});
    return {mode:'local-preview-only',providerCalls:0,requestSha256,model:request.model,
      systemPrompt:prompt,metadataText:request.messages[1].content[0].text,attachments,
      parameters:{reasoning_effort:request.reasoning_effort,max_completion_tokens:request.max_completion_tokens,
        response_format:request.response_format,store:request.store,stream:request.stream}};
  }
  audit() {return {episodeId:this.#id,mapVersion:this.#map,captures:structuredClone(this.#captures),
    executions:this.#ledger.eventsAt(this.#state?.tick??0)};}
}
