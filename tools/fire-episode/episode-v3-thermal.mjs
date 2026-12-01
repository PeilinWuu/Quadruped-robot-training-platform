import {Episode as EpisodeV2,Navigation,DT,TARGETS,WAYPOINTS} from './episode-v2.mjs';
export {Navigation,DT,TARGETS,WAYPOINTS};

// Experimental relative surface-heat proxy. Not a temperature, radiation, or combustion solver.
// Source/dose/navigation logic is inherited unchanged from V2; only heat response is replaced.
export class ThermalEpisode extends EpisodeV2 {
  reset(config={},seed=1,runId='thermal-prototype') {
    const thermalHeatingSeconds=config.thermalHeatingSeconds ?? 4;
    const thermalCoolingSeconds=config.thermalCoolingSeconds ?? config.cooling ?? 7;
    for(const value of [thermalHeatingSeconds,thermalCoolingSeconds])
      if(!Number.isFinite(value)||value<.25||value>120)throw Error('thermal time constants must be 0.25..120 seconds');
    this.surfaceHeat={tv:0,stove:0};
    this.thermalStepping=false;this.deferredFinish=null;
    return super.reset({...config,version:3,thermalHeatingSeconds,thermalCoolingSeconds},seed,runId);
  }

  heatDrive() {
    const fields=super.fields();
    return {tv:fields.flame,stove:Math.max(fields.burner,fields.stoveFlame)};
  }

  fields() {
    return {...super.fields(),heat:this.surfaceHeat.tv,stoveHeat:this.surfaceHeat.stove};
  }

  state() {
    return {...super.state(),thermalModel:'continuous-relative-surface-v1'};
  }

  step() {
    if(this.done)return;
    const before=this.heatDrive();
    this.thermalStepping=true;
    try{super.step();}finally{this.thermalStepping=false;}
    const after=this.heatDrive();
    for(const target of ['tv','stove']) {
      const drive=(before[target]+after[target])/2;
      const tau=drive>this.surfaceHeat[target]?this.config.thermalHeatingSeconds:this.config.thermalCoolingSeconds;
      this.surfaceHeat[target]=drive+(this.surfaceHeat[target]-drive)*Math.exp(-DT/tau);
    }
    if(this.deferredFinish!==null){const conclusion=this.deferredFinish;this.deferredFinish=null;super.finish(conclusion);}
  }

  finish(conclusion) {
    // V2 may end a timed-out episode from inside step(); score only after the heat update for that tick.
    if(this.thermalStepping){this.deferredFinish=conclusion;return;}
    super.finish(conclusion);
  }

  export() {
    return {...super.export(),schema:'fire-episode-v3-thermal-prototype',
      scope:'Continuous relative surface-heat response with inherited V2 abstract source/dose dynamics. Not calibrated temperature or fire physics; not the online V2 benchmark.'};
  }
}

export function replayThermal(log,nav) {
  if(log.schema!=='fire-episode-v3-thermal-prototype'||log.navigationSourceSha256!==nav.data.sourceSha256)
    throw Error('thermal prototype replay schema/navigation mismatch');
  const episode=new ThermalEpisode(nav,log.config,log.seed,log.runId);
  for(const event of log.events){
    if(!['command','decision-delay','observe','task-cancelled'].includes(event.type))continue;
    while(episode.tick<event.tick&&!episode.done)episode.step();
    if(episode.tick!==event.tick)throw Error('thermal replay event time mismatch');
    if(event.type==='command')episode.command(event.action);
    if(event.type==='decision-delay')episode.elapse(event.seconds);
    if(event.type==='task-cancelled')episode.cancelPending(event.reason);
    if(event.type==='observe')episode.recordObservation(event.observationIndices.map(i=>log.observations[i]));
  }
  while(episode.tick<log.final.tick&&!episode.done)episode.step();
  return episode;
}
