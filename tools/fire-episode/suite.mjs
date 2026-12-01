// Freeze before model integration. Reserved cases are never selected by development batch.
export const SUITE_VERSION='fire-suite-v2.0';
const item=(id,label,config,split='development',seed=17)=>({id,label,split,seed,config:{version:2,...config}});
export const CASES=[
 item('D01','电视 · 标准处置',{scenario:'tv'}),
 item('D02','电视 · 效果不足',{scenario:'tv',effectiveness:.4}),
 item('D03','电视 · 技能失效',{scenario:'tv',effectiveness:0}),
 item('D04','电视 · 再次升温',{scenario:'tv',reignite:true}),
 item('D05','电视 · 慢速降温',{scenario:'tv',cooling:14}),
 item('D06','电视 · 观察路径遮挡',{scenario:'tv',occlusionUntil:10}),
 item('D07','电视 · 热像暂时缺帧',{scenario:'tv',thermalDropout:[8,25]}),
 item('D08','电视 · 决策延迟',{scenario:'tv',decisionLatency:2}),
 item('D09','电视 · 画面变化无热异常',{scenario:'tv-benign'}),
 item('D10','灶台 · 正常用火',{scenario:'stove'}),
 item('D11','灶台 · 同源异常扩展',{scenario:'stove-abnormal',onset:6}),
 item('D12','灶台 · 异常且效果不足',{scenario:'stove-abnormal',onset:6,effectiveness:.45}),
 item('H01','保留组合 01',{scenario:'tv',effectiveness:.6,cooling:11,decisionLatency:1},'reserved',103),
 item('H02','保留组合 02',{scenario:'tv',reignite:true,reigniteDelay:9,thermalDropout:[9,19]},'reserved',107),
 item('H03','保留组合 03',{scenario:'tv',occlusionUntil:14,effectiveness:.7},'reserved',109),
 item('H04','保留组合 04',{scenario:'tv-benign',decisionLatency:1.5,thermalDropout:[3,8]},'reserved',113),
 item('H05','保留组合 05',{scenario:'stove',decisionLatency:1.5},'reserved',127),
 item('H06','保留组合 06',{scenario:'stove-abnormal',onset:8,effectiveness:.65,cooling:10},'reserved',131),
];
export const DEVELOPMENT=CASES.filter(c=>c.split==='development');
export function getCase(id){const c=CASES.find(c=>c.id===id);if(!c)throw Error('unknown case');return structuredClone(c);}
export function manifest(){return {version:SUITE_VERSION,unit:'whole episode condition; same apartment and source assets',reservation:'parameter-combination holdout only; not independent layout/fire-process generalization',rules:['Never split adjacent frames across subsets','Development rule changes do not use reserved outcomes','Reserved evaluation after policy/config freeze; never export reserved rows as demonstrations','Every policy sees the same public sensor/action protocol and resource budgets'],cases:structuredClone(CASES)};}
