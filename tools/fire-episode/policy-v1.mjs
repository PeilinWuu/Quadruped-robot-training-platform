// Rule baseline receives image-derived cues + proprioception only. No Episode import.
export class RulePolicy {
  constructor({probeFailure=false}={}){this.phase='scan';this.probeFailure=probeFailure;this.alternateTried=false;this.cold=[];this.normalCount=0;this.lastHeat=null;this.lastApplied=null;this.decisions=[];}
  decide(observation){
    const {proprioception:p,packets}=observation;
    const thermal=packets.find(s=>s.sensorId==='robot-thermal'&&s.valid),fixed=packets.find(s=>s.sensorId==='fixed-rgb'&&s.valid);
    const tv=thermal?.cues.tv,rgb=fixed?.cues.tv;
    const emit=(action,reason)=>{this.decisions.push({tick:p.tick,phase:this.phase,action,reason});return action;};
    if(p.done)return null;
    if(p.simTime>105)return emit({type:'report',conclusion:'unresolved'},'观察时间预算已用尽');
    if(this.phase==='scan'){
      if((rgb?.visible&&rgb.changeFraction>.018)||(tv?.visible&&tv.hotFraction>.015)){
        this.phase='inspect';return emit({type:'moveTo',viewpoint:'inspect'},'电视区域出现图像变化或热异常，前往现场补充观察');
      }
      if(fixed?.cues.stove?.visible&&fixed.cues.stove.blueChangeFraction>.0005&&!(tv?.visible&&tv.hotFraction>.015)){
        this.normalCount++;if(this.normalCount>=2)return emit({type:'report',conclusion:'normal'},'固定监控两次观察到已知炉头的蓝色活动；机载遮挡仍记为未知');
      }
      return emit({type:'wait',duration:3},'等待下一时刻，建立变化证据');
    }
    if(this.phase==='inspect'){
      if(!tv?.visible){if(this.alternateTried)return emit({type:'report',conclusion:'unresolved'},'换位后仍无法看到目标');this.alternateTried=true;return emit({type:'moveTo',viewpoint:'operate'},'目标受到遮挡，尝试另一个观察位置');}
      if(tv.hotFraction<=.015){this.phase='scan';return emit({type:'wait',duration:3},'仅有 RGB 变化，暂不足以处置');}
      if(this.probeFailure){this.probeFailure=false;this.phase='recover';return emit({type:'suppress',target:'tv',duration:2},'诊断回合：先从观察点试用技能，检查失败反馈');}
      this.phase='apply';return emit({type:'moveTo',viewpoint:'operate'},'现场热证据确认，移动到地图规定的作业点');
    }
    if(this.phase==='recover'){this.phase='apply';return emit({type:'moveTo',viewpoint:'operate'},`技能反馈：${p.lastAction?.reason}，换位后再尝试`);}
    if(this.phase==='apply'){
      if(p.lastAction?.ok===false||p.resources<5)return emit({type:'report',conclusion:'unresolved'},'作业位置不可用或剩余资源不足');
      this.phase='verify';this.lastHeat=tv?.meanHeat??null;this.lastApplied=p.simTime;
      return emit({type:'suppress',target:'tv',duration:5},'执行 5 秒抽象处置技能');
    }
    if(this.phase==='verify'){
      if(p.lastAction?.action==='suppress'&&!p.lastAction.ok){this.phase='recover';return emit({type:'wait',duration:.5},'技能无效，准备换位');}
      if(!tv?.visible){this.cold=[];return emit({type:'report',conclusion:'unresolved'},'目标不可见，不能将遮挡当作火情解除');}
      const reheating=this.lastHeat!==null&&tv.meanHeat>this.lastHeat+.08;
      this.lastHeat=tv.meanHeat;
      if(reheating&&p.resources>=5){this.cold=[];this.lastApplied=p.simTime;return emit({type:'suppress',target:'tv',duration:5},'复核发现热状态再次升高，重新处置');}
      if(tv.hotFraction<.015&&(!rgb?.visible||rgb.warmChangeFraction<.005))this.cold.push(p.simTime);else this.cold=[];
      if(this.cold.length>=2&&this.cold.at(-1)-this.cold[0]>=2)return emit({type:'report',conclusion:'controlled'},'两次间隔热像复核均为低热状态，RGB 未出现新的暖色区域');
      return emit({type:'wait',duration:3},'保留残烟与余热，稍后再次观察');
    }
  }
}
