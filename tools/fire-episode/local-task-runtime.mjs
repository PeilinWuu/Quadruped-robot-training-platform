const clone=structuredClone;

// Auditable handle for a bounded simulator skill. It owns lifecycle metadata;
// the episode remains the source of truth for robot motion and world state.
export class LocalTaskRuntime{
 constructor(episodeId){if(typeof episodeId!=='string'||!episodeId)throw Error('episode ID required');this.episodeId=episodeId;this.sequence=0;this.active=null;this.history=[];}
 start(action,tick,{maxDurationTicks=1200}={}){
  if(this.active?.status==='running')throw Error('local task already running');
  if(!Number.isInteger(tick)||tick<0||!Number.isInteger(maxDurationTicks)||maxDurationTicks<1||maxDurationTicks>1200)throw Error('invalid local task bound');
  const task={id:`${this.episodeId}/task-${++this.sequence}`,action:clone(action),status:'running',startedTick:tick,updatedTick:tick,finishedTick:null,maxDurationTicks,elapsedTicks:0,receipt:null};
  this.active=task;this.history.push(task);return this.snapshot();
 }
 progress(tick,executorState=null){
  const task=this.requireActive(tick);task.updatedTick=tick;task.elapsedTicks=tick-task.startedTick;
  task.executorState=executorState?clone(executorState):null;
  if(task.elapsedTicks>task.maxDurationTicks)return {timedOut:true,task:this.snapshot()};
  return {timedOut:false,task:this.snapshot()};
 }
 finish(tick,receipt){
  const task=this.requireActive(tick);task.updatedTick=tick;task.finishedTick=tick;task.elapsedTicks=tick-task.startedTick;
  task.receipt=clone(receipt);task.status=receipt?.reason==='operator-stop'?'cancelled':receipt?.ok?'succeeded':'failed';this.active=null;return this.snapshot(task);
 }
 cancel(tick,reason='operator-stop'){
  const task=this.requireActive(tick);task.updatedTick=tick;task.finishedTick=tick;task.elapsedTicks=tick-task.startedTick;task.status='cancelled';task.receipt={ok:false,reason,action:task.action.type};this.active=null;return this.snapshot(task);
 }
 requireActive(tick){if(!this.active||this.active.status!=='running')throw Error('no running local task');if(!Number.isInteger(tick)||tick<this.active.startedTick)throw Error('invalid task progress tick');return this.active;}
 snapshot(task=this.active){return task?clone(task):null;}
}
