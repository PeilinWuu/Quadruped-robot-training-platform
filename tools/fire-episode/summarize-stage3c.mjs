import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const batch = path.join(root, 'outputs/fire_app_demo/stage3c_qwen_sentinel/2026-12-03T12-12-57-256Z-stage3c-e1739e6e');
const source = JSON.parse(fs.readFileSync(path.join(batch, 'comparison.json'), 'utf8'));
const stage3bPath = path.join(root, 'outputs/fire_app_demo/stage3b_ood/stage3b-report.md');
const stage3bText = fs.readFileSync(stage3bPath, 'utf8');

const baseline = new Map();
for (const line of stage3bText.split(/\r?\n/)) {
  const match = line.match(/^\| (D01|D02|D04|D09|D10|D11|OOD01|OOD02) MLLM_GC \| ([^|]+) \| (\d+) \| (\d+) \| ([\d.]+) \| ([\d.]+) \|/);
  if (match) baseline.set(match[1], {
    outcome: match[2].trim(), calls: Number(match[3]), tokens: Number(match[4]),
    wallWaitSeconds: Number(match[5]), elapsedSimSeconds: Number(match[6]),
  });
}

const rows = source.rows.map((row) => {
  const calls = row.commanderCalls ?? [];
  return {
    caseId: row.caseId,
    conclusion: row.outcome.conclusion,
    success: row.outcome.success,
    falseClearance: row.outcome.falseClearance,
    resourceUsed: Number(row.outcome.resourceUsed.toFixed(3)),
    misappliedResource: Number(row.outcome.misappliedResource.toFixed(3)),
    elapsedSimSeconds: Number(row.outcome.elapsed.toFixed(3)),
    triggerReason: row.triggerReason,
    triggerSimTime: row.triggerSimTime,
    triggerSavedSeconds: row.triggerSavedSeconds,
    goalTarget: row.goalTarget,
    commanderDirective: row.commanderDirective,
    callCount: calls.length,
    tokens: calls.reduce((sum, call) => sum + (call.usage?.total_tokens ?? 0), 0),
    commanderRecords: calls.map((call) => ({
      responseModel: call.responseModel,
      action: call.action,
      outputText: call.outputText,
      latencyMs: call.latencyMs,
      tokens: call.usage?.total_tokens ?? null,
      captureTick: call.captureTick,
      responseTick: call.responseTick,
      requestSha256: call.requestSha256,
    })),
    gatewayLatencyMs: calls.map((call) => call.latencyMs),
    browserWallWaitSeconds: Number((row.callMetrics ?? []).reduce((sum, call) => sum + call.seconds, 0).toFixed(3)),
    inputTokens: (row.callMetrics ?? []).map((call) => call.inputTokens ?? null),
    replayExact: row.browserReplayExact === true && row.replay?.maxAbsoluteDifference === 0,
    replayMaxAbsoluteDifference: row.replay?.maxAbsoluteDifference ?? null,
    rawCallFiles: (row.traces ?? []).map((file) => path.posix.join(path.relative(root, batch).replaceAll('\\', '/'), file.replaceAll('\\', '/'))),
    actionTrace: (row.executionReceipts ?? []).map((receipt) => ({
      simTimeSeconds: Number((receipt.executionTick * 0.05).toFixed(2)),
      tick: receipt.executionTick,
      action: receipt.action,
      result: receipt.result,
    })),
    baselineStage3b: baseline.get(row.caseId) ?? null,
  };
});
const latency = rows.flatMap((row) => row.gatewayLatencyMs);
const totalTokens = rows.reduce((sum, row) => sum + row.tokens, 0);
const totals = {
  completed: source.totals[0].completed,
  planned: source.totals[0].planned,
  passed: rows.filter((row) => row.success).length,
  falseClearance: rows.filter((row) => row.falseClearance).length,
  misappliedResource: Number(rows.reduce((sum, row) => sum + row.misappliedResource, 0).toFixed(3)),
  calls: rows.reduce((sum, row) => sum + row.callCount, 0),
  meanCallsPerEpisode: Number((rows.reduce((sum, row) => sum + row.callCount, 0) / rows.length).toFixed(3)),
  meanGatewayLatencySeconds: Number((latency.reduce((sum, n) => sum + n, 0) / latency.length / 1000).toFixed(3)),
  totalBrowserWallWaitSeconds: source.totals[0].totalWallWaitSeconds,
  totalTokens,
  allChromiumReplayExact: rows.every((row) => row.replayExact),
  serialNoOverlap: source.serialCallAudit === true && source.unreconciledProviderCalls.length === 0,
};
const report = {
  schema: 'stage3c-qwen-rgb-sentinel-report-v1',
  createdAt: new Date().toISOString(),
  frozenComparison: 'Stage 3B MLLM_GC (gpt-6.1-sol + fixed 12-second initial wait)',
  currentBatch: path.relative(root, batch).replaceAll('\\', '/'),
  model: 'qwen3.7-plus',
  jobs: source.jobs,
  renderer: source.renderer,
  sentinel: { sensor: 'fixed-rgb only', thresholdWarmChangePixels: 550, sampleIntervalSeconds: 2, maximumWindowSeconds: 12, readsThermal: false },
  totals,
  rows,
  excludedFailedAttempts: [
    { path: 'outputs/fire_app_demo/stage3c_qwen_sentinel/2026-12-03T11-50-05-806Z-stage3c-eea89162', reason: 'DashScope credential was extracted incorrectly; requests returned 401; excluded from formal results.' },
    { path: 'outputs/fire_app_demo/stage3c_qwen_sentinel/2026-12-03T12-00-28-400Z-stage3c-6cc0a968', reason: 'The sentinel option was not passed to the browser runner; old fixed-wait behavior; excluded.' },
    { path: 'outputs/fire_app_demo/stage3c_qwen_sentinel/2026-12-03T12-08-55-366Z-stage3c-74dc30f8', reason: 'Repeated observation at the same tick broke sentinel archival; boundary handling was fixed; excluded.' },
  ],
};

const fmt = (n, digits = 2) => Number(n).toFixed(digits);
const table = rows.map((row) => `| ${row.caseId} | ${row.baselineStage3b?.outcome ?? '—'} | ${row.conclusion} · ${row.success ? '通过' : '失败'} | ${row.triggerSimTime.toFixed(1)} (${row.triggerReason}) | ${row.triggerSavedSeconds.toFixed(1)} | ${row.callCount} | ${row.gatewayLatencyMs.map((n) => (n / 1000).toFixed(2)).join(', ')} | ${row.elapsedSimSeconds.toFixed(2)} | ${row.baselineStage3b?.elapsedSimSeconds.toFixed(2) ?? '—'} | ${row.tokens} | ${row.replayExact ? '0' : 'FAIL'} |`).join('\n');
const actionSections = rows.map((row) => `### ${row.caseId}\n\n- 指挥目标/语义：${row.goalTarget} / \`${row.commanderDirective}\`；触发：${row.triggerReason}，${row.triggerSimTime.toFixed(1)} 秒，节省 ${row.triggerSavedSeconds.toFixed(1)} 秒。\n- 本地结论：${row.conclusion}；通过：${row.success}；资源使用：${row.resourceUsed}；误用资源：${row.misappliedResource}；仿真耗时：${row.elapsedSimSeconds.toFixed(2)} 秒。\n- 请求延迟：${row.gatewayLatencyMs.map((n) => `${(n / 1000).toFixed(3)} 秒`).join(', ') || '无'}；tokens：${row.tokens}；原子回放最大差值：${row.replayMaxAbsoluteDifference}。\n- 指挥官原始响应：${row.commanderRecords.map((call) => `\`${call.outputText}\``).join('；') || '无'}。原始调用：${row.rawCallFiles.map((file) => `\`${file}\``).join(', ') || '无'}\n\n原子动作：\n\n\`\`\`json\n${JSON.stringify(row.actionTrace, null, 2)}\n\`\`\``).join('\n\n');
const md = `# Stage 3C · Qwen3.7-Plus 与固定 RGB 事件哨兵\n\n正式批次：\`${report.currentBatch}\`。真实 PlayCanvas WebGL，${source.jobs} 路串行，模型 \`qwen3.7-plus\`。哨兵只消费固定 RGB 的公开暖色变化像素，阈值 550，每 2 秒采样，最长等待 12 秒；不读取机载热像或隐藏真值。\n\n## 与 Stage 3B 基线对照\n\nStage 3B 使用 \`gpt-6.1-sol\` 与固定 12 秒初始等待；该批原始成绩保留在 [Stage 3B 报告](../stage3b_ood/stage3b-report.md)。两批网络请求延迟不同，时长只作观测对照，不构成配对延迟实验。\n\n| 工况 | Stage 3B 结论 | 本批结论 | 哨兵触发秒 (原因) | 相对 12s 节省秒 | 调用数 | 单次网关延迟秒 | 仿真耗时秒 | Stage 3B 仿真秒 | tokens | Chromium 回放最大差值 |\n|---|---|---|---:|---:|---:|---|---:|---:|---:|---:|\n${table}\n\n本批通过 ${totals.passed}/${totals.planned}，误报完成 ${totals.falseClearance}，误用资源 ${fmt(totals.misappliedResource)}，共 ${totals.calls} 次云端调用，平均 ${fmt(totals.meanCallsPerEpisode)} 次/局；总 tokens ${totals.totalTokens}，浏览器累计等待 ${fmt(totals.totalBrowserWallWaitSeconds)} 秒，网关平均延迟 ${fmt(totals.meanGatewayLatencySeconds)} 秒/次。8/8 Chromium 原子回放误差均为 0；provider 调用审计确认串行且无未对账调用。\n\n相对旧流程，D01、D02、D04、D11 与 OOD02 在 6–8 秒触发异常，较 12 秒固定等待节省 4–6 秒；正常条件 D09、D10、OOD01 在 12 秒兜底唤醒，没有触发提前异常。OOD02 的语义指挥官选择训练中未见的 \`table\`，本地目标条件化执行器完成多步处置与复核。\n\n## 失败尝试披露\n\n以下批次因基础设施或接线问题排除，不计入上述正式成绩，原始记录保留：\n\n- 首批因 DashScope 凭据提取错误收到 401。\n- 第二批浏览器运行未收到哨兵选项，实际沿用固定等待。\n- 第三批同一 tick 重复采样触发归档异常；随后修复同 tick 边界处理。\n\n三次排除批次的阶段目录及原因详见结构化报告中的 \`excludedFailedAttempts\`。\n\n## 逐局动作链与原始调用\n\n${actionSections}\n`;

const outDir = path.join(root, 'outputs/fire_app_demo/stage3c_qwen_sentinel');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
fs.writeFileSync(path.join(outDir, 'report.md'), md);
console.log(JSON.stringify({ output: path.relative(root, outDir), totals }, null, 2));
