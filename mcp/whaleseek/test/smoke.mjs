/**
 * 端到端冒烟测试（进程内传输，不需要 spawn 子进程，沙箱环境也能跑）。
 * 真实拉起 createServer()，跑完 find_customers → get_task_status 全流程。
 *
 * 运行：node test/smoke.mjs
 */
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

// 必须在 import server（进而 import config）之前设置
process.env.WHALEEEK_SPEED = process.env.WHALEEEK_SPEED ?? "40";
process.env.WHALEEEK_DATA_MODE = "demo";

const { createServer } = await import("../dist/server.js");

const server = createServer();
const client = new Client({ name: "whaleseek-smoke", version: "0.1.0" });
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

await server.connect(serverTransport);
await client.connect(clientTransport);

async function waitForTask(taskId, { includeResults = true, limit = 10 } = {}) {
  let payload;
  let text = "";
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await client.callTool({
      name: "get_task_status",
      arguments: { task_id: taskId, include_results: includeResults, offset: 0, limit },
    });
    payload = status.structuredContent;
    text = status.content?.[0]?.text ?? "";
    if (payload.is_done) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return { payload, text };
}

try {
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name).sort(),
    ["find_customers", "get_task_status"],
    "应暴露两个工具",
  );
  console.log("✓ tools/list:", tools.map((tool) => tool.name).join(", "));

  // ---------- 案例 1：出海 + 指定国家，验证地域过滤 ----------
  const deStarted = await client.callTool({
    name: "find_customers",
    arguments: {
      what_you_sell: "给德国汽车零部件厂供应精密轴承",
      market: "overseas",
      regions: ["德国"],
      advantages: ["交期 4 周", "CE 认证齐全"],
      sort_strategy: "intent",
      target_count: 6,
    },
  });
  assert.ok(!deStarted.isError, "find_customers 不应返回错误");
  const deCreated = deStarted.structuredContent;
  assert.ok(deCreated.task_id.startsWith("ws_"));
  assert.equal(deCreated.plan.category_id, "industrial");
  assert.ok(deCreated.plan.search_queries.length > 0, "应同步返回作战方案");
  console.log("✓ find_customers:", deCreated.task_id, "|", deCreated.employee.name, "|", deCreated.plan.category_label);

  const { payload: dePayload, text: deText } = await waitForTask(deCreated.task_id, { limit: 5 });
  assert.equal(dePayload.status, "completed");
  assert.ok(dePayload.results.length >= 2, "德国工业品类应至少找到 2 家");
  assert.ok(
    dePayload.results.every((lead) => lead.company.country_code === "DE"),
    `地域过滤失效：${dePayload.results.map((lead) => `${lead.company.name}(${lead.company.country_code})`).join(", ")}`,
  );
  const deLead = dePayload.results[0];
  assert.ok(deLead.contacts.length > 0 && deLead.contacts.some((contact) => contact.email));
  assert.ok(deLead.email_draft?.subject);
  assert.equal(deLead.email_draft.language, "de", "德国客户邮件应为德语");
  assert.ok(deLead.signals.length > 0 && deLead.score.intent > 0);
  console.log(
    "✓ region filter:",
    `${dePayload.results.length} leads, all DE`,
    `| top: ${deLead.company.name} (intent ${deLead.score.intent}, ${deLead.score.grade})`,
  );

  // ---------- 案例 2：全球 + 排序策略 + 分页 + 多语言 ----------
  const globStarted = await client.callTool({
    name: "find_customers",
    arguments: {
      what_you_sell: "做跨境独立站代运营，帮品牌做出海增长",
      market: "global",
      advantages: ["按效果付费", "7 天起量"],
      sort_strategy: "recent_signal",
      target_count: 20,
    },
  });
  const globCreated = globStarted.structuredContent;
  assert.ok(globCreated.task_id.startsWith("ws_"));

  const { payload: globPayload } = await waitForTask(globCreated.task_id, { limit: 5 });
  assert.equal(globPayload.status, "completed");
  assert.ok(globPayload.results.length > 0);
  assert.ok(globPayload.summary.leads_qualified >= 5, "全球市场线索应不少于 5 条");
  assert.equal(globPayload.data_mode, "demo");

  const page2 = await client.callTool({
    name: "get_task_status",
    arguments: { task_id: globCreated.task_id, include_results: true, offset: 5, limit: 5 },
  });
  assert.equal(page2.structuredContent.offset, 5);
  assert.ok(page2.structuredContent.results.length > 0, "offset=5 应仍有结果");
  console.log(
    "✓ global task:",
    `${globPayload.summary.leads_qualified} leads / ${globPayload.summary.filtered_out} filtered`,
    `| page2 ${page2.structuredContent.results.length} rows`,
    `| avg intent ${globPayload.summary.avg_intent}`,
  );

  const languages = new Set(
    globPayload.results.map((lead) => lead.email_draft?.language).filter(Boolean),
  );
  console.log("✓ email languages:", [...languages].join(", "));

  // ---------- 错误处理 ----------
  const missing = await client.callTool({
    name: "get_task_status",
    arguments: { task_id: "ws_does_not_exist" },
  });
  assert.equal(missing.isError, true, "不存在的任务应返回 isError");
  console.log("✓ error handling: unknown task → isError");

  console.log("\n----- 渲染样例（前 30 行）-----");
  console.log(deText.split("\n").slice(0, 30).join("\n"));

  console.log("\nALL CHECKS PASSED");
} finally {
  await client.close();
  await server.close();
}
