// Fixed before rendering. Capture times depend on commands, never hidden source events.
export const LAB_VERSION = 'thermal-render-lab-v1';
export const CONDITIONS = [
  {id:'effective',label:'标准处置',config:{}},
  {id:'ineffective',label:'处置无效',config:{effectiveness:0}},
  {id:'partial',label:'部分有效',config:{effectiveness:.4}},
  {id:'slow-cooling',label:'缓慢冷却',config:{cooling:14}},
  {id:'reignition',label:'再次升温',config:{reignite:true}},
];
export const ENGINES = ['v2','continuous'];
export const SCRIPT = [
  {label:'初始',action:null},
  {label:'观察 6 秒',action:{type:'wait',duration:6}},
  {label:'到达处置视点',action:{type:'moveTo',viewpoint:'operate'}},
  {label:'处置结束',action:{type:'suppress',target:'tv',duration:5}},
  ...[3,6,9,15,30].map((offset,i,all)=>({label:`处置后 ${offset} 秒`,
    action:{type:'wait',duration:offset-(all[i-1]??0)}})),
];
