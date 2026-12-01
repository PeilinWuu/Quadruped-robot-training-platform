// Development baseline only. Public image statistics and static map, never Episode.
export class RulePolicy {
 constructor(){this.phase='scan';this.target=null;this.cold=[];this.normal=[];this.lastHeat=null;this.lastApplied=null;this.unknownSince=null;this.decisions=[];this.attempts=0;}
 decide({proprioception:p,packets,map}){
  const sensor=id=>packets.find(s=>s.sensorId===id&&s.valid&&s.ageSeconds<=3);
  const fixed=sensor('fixed-rgb'),thermal=sensor('robot-thermal');
  const tv=thermal?.cues?.tv,stove=fixed?.cues?.stove,rgb=fixed?.cues?.tv;
  const emit=(action,reason)=>{this.decisions.push({tick:p.tick,phase:this.phase,action,reason});return action;};
  const wait=reason=>emit({type:'wait',duration:3},reason);
  const unknown=reason=>{this.cold=[];this.unknownSince??=p.simTime;return p.simTime-this.unknownSince>=24?emit({type:'report',conclusion:'unresolved'},reason+'；补充观察预算已用尽'):wait(reason+'；等待下一次有效观测');};
  const apply=reason=>{if(p.resources<5||this.attempts>=3)return emit({type:'report',conclusion:'unresolved'},'剩余资源或尝试次数不足，保留未确认结论');this.attempts++;this.phase='verify';this.lastApplied=p.simTime;this.lastHeat=thermal?.cues?.[this.target]?.meanHeat??null;this.cold=[];return emit({type:'suppress',target:this.target,duration:5},reason);};
  if(p.done)return null;
  if(p.simTime>100)return emit({type:'report',conclusion:'unresolved'},'观察时间预算已用尽');
  if(this.phase==='scan'){
   if(stove?.visible&&stove.warmChangeFraction>.005){this.target='stove';this.phase='apply';return emit({type:'moveTo',viewpoint:map.skills.stove},'同一炉头出现暖色扩展，不能沿用正常用火结论');}
   if(tv?.visible&&tv.hotFraction>.015||rgb?.visible&&rgb.changeFraction>.018&&!tv?.visible){this.target='tv';this.phase='inspect';return emit({type:'moveTo',viewpoint:'inspect'},'电视区域存在变化或热异常，获取现场证据');}
   const normalStove=stove?.visible&&stove.blueChangeFraction>.0005&&stove.warmChangeFraction<=.005;
   const normalTv=tv?.visible&&tv.hotFraction<.015;
   if(normalStove||normalTv){this.normal.push(p.simTime);if(p.simTime>=map.normalObservationWindow&&this.normal.length>=2&&p.simTime-this.normal.at(-2)>=2)return emit({type:'report',conclusion:'normal'},'观察窗口内重复正常证据，未发现需要处置的异常');}
   else this.normal=[];
   return wait('积累时间证据；未见不等于无火');
  }
  if(this.phase==='inspect'){
   if(!tv?.visible){this.phase='inspect-operate';return emit({type:'moveTo',viewpoint:map.skills.tv},'现场目标被遮挡，换到第二视点');}
   if(tv.hotFraction<=.015){this.phase='scan';return wait('画面变化未伴随热异常，继续复核');}
   this.phase='apply';return emit({type:'moveTo',viewpoint:map.skills.tv},'现场热异常确认，进入作业点');
  }
  if(this.phase==='inspect-operate'){
   if(!tv?.visible)return unknown('换位后目标仍不可见');
   this.unknownSince=null;if(tv.hotFraction<=.015){this.phase='scan';return wait('补充观察未确认热异常');}
   this.phase='apply';
  }
  if(this.phase==='apply'){
   if(p.lastAction?.ok===false)return emit({type:'report',conclusion:'unresolved'},'作业位置不可达');
   return apply('执行有资源预算的抽象技能，结果由后续图像确认');
  }
  const cue=thermal?.cues?.[this.target],rgbTarget=fixed?.cues?.[this.target];
  if(this.target==='stove'&&rgbTarget?.visible&&rgbTarget.warmChangeFraction>.005&&p.simTime-this.lastApplied>=6)return apply('固定监控仍见异常暖色活动，增加处置');
  if(!cue?.visible)return unknown('缺少可见热证据，不能确认余热消退');
  this.unknownSince=null;
  const delta=this.lastHeat===null?0:cue.meanHeat-this.lastHeat;this.lastHeat=cue.meanHeat;
  if(delta>.08||cue.meanHeat>.7&&p.simTime-this.lastApplied>=6&&delta>-.04)return apply(delta>.08?'热状态再次上升，重新处置':'热状态持续不降，原处置可能不足');
  const cold=cue.hotFraction<.015&&(!rgbTarget?.visible||rgbTarget.warmChangeFraction<.005);
  if(cold)this.cold.push(p.simTime);else this.cold=[];
  if(this.cold.length>=2&&this.cold.at(-1)-this.cold[0]>=2)return emit({type:'report',conclusion:'controlled'},'两次间隔复核均为可见低热状态');
  return wait('继续观察残烟和余热变化');
 }
}
