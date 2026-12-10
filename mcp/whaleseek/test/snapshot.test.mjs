/**
 * P0-2 测试：任务结果落库 / 重启后从快照恢复。
 * 不连数据库：用注入的 tenant 快照 map 模拟 task_history。
 *
 * 运行：node test/snapshot.test.mjs
 */
process.env.WHALESEEK_DATA_MODE = "demo";
process.env.WHALESEEK_SPEED = "0";

import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const { createServer } = await import("../dist/server.js");
const { runWithTenant } = await import("../dist/context.js");
const { createTask, executeTask, taskFromSnapshot } = await import("../dist/core/tasks.js");

const input = {
  what_you_sell: "给德国汽车零部件厂供应精密轴承",
  market: "overseas",
  regions: ["德国"],
  advantages: ["交期 4 周"],
  sort_strategy: "intent",
  target_count: 6,
  company_size: [],
  exclude_domains: [],
  contact_channels: ["email"],
  auto_write_email: true,
  email_language: "auto",
  locale: "zh-CN",
};

const workspaceId = "ws_snapshot_test";

try {
  // ---------- 1. 快照还原 ----------
  const owner = {
    workspaceId,
    plan: "credits",
    snapshots: new Map(),
    saveTaskSnapshot(task) {
      this.snapshots.set(task.task_id, JSON.parse(JSON.stringify({ task, leads: task.leads })));
    },
    loadTaskSnapshot(taskId) {
      return this.snapshots.get(taskId) ?? null;
    },
  };

  const task = runWithTenant(owner, () => createTask(input));
  assert.equal(task.workspace_id, workspaceId);
  await runWithTenant(owner, () => executeTask(task));
  assert.equal(task.status, "completed");
  assert.ok(task.leads.length > 0);

  owner.saveTaskSnapshot(task);
  assert.equal(owner.snapshots.size, 1, "任务完成应写入快照");

  const snapshot = JSON.parse(JSON.stringify({ task, leads: task.leads }));
  snapshot.task.task_id = "ws_snapshot0001";
  const restored = taskFromSnapshot(snapshot);
  assert.equal(restored?.task_id, "ws_snapshot0001");
  assert.equal(restored?.status, "completed");
  assert.equal(restored?.leads.length, task.leads.length);
  assert.ok(restored?.plan, "快照应保留作战方案");
  assert.ok(restored?.summary, "快照应保留结果概览");
  assert.ok(restored?.warnings.some((w) => w.includes("快照")), "应提示结果来自快照");
  assert.equal(taskFromSnapshot(null), null);
  console.log("✓ snapshot restore:", `${restored?.leads.length} leads, plan/summary preserved`);

  // ---------- 2. MCP：内存没有 → 读快照 ----------
  const server = createServer();
  const client = new Client({ name: "snapshot-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const snapshotTenant = {
    workspaceId,
    plan: "credits",
    loadTaskSnapshot: (taskId) => (taskId === "ws_snapshot0001" ? snapshot : null),
    saveTaskSnapshot: () => {},
  };

  const fromSnapshot = await runWithTenant(snapshotTenant, () =>
    client.callTool({
      name: "get_task_status",
      arguments: { task_id: "ws_snapshot0001", include_results: true, offset: 0, limit: 5 },
    }),
  );
  const payload = fromSnapshot.structuredContent;
  assert.ok(!fromSnapshot.isError, "快照任务应能取到");
  assert.equal(payload.task_id, "ws_snapshot0001");
  assert.equal(payload.status, "completed");
  assert.ok(payload.results.length > 0, "快照应返回线索");
  assert.ok(payload.results.length <= 5, "分页应生效");
  assert.equal(payload.data_mode, "demo");
  assert.ok(payload.warnings.some((w) => w.includes("数据库快照")), "应标注来自快照");
  console.log("✓ MCP fallback: snapshot task served", `${payload.results.length} rows`);

  // ---------- 3. MCP：内存任务读取时刷新快照 ----------
  const saved = [];
  const liveTenant = {
    workspaceId,
    plan: "credits",
    loadTaskSnapshot: () => null,
    saveTaskSnapshot: (current) => saved.push(current.task_id),
  };
  const live = await runWithTenant(liveTenant, () =>
    client.callTool({
      name: "get_task_status",
      arguments: { task_id: task.task_id, include_results: true, offset: 0, limit: 3 },
    }),
  );
  assert.ok(!live.isError);
  assert.deepEqual(saved, [task.task_id], "轮询内存任务时应刷新快照");
  console.log("✓ MCP poll: snapshot refreshed on read");

  // ---------- 4. 内存与快照都没有 → isError ----------
  const missing = await runWithTenant(
    { workspaceId, plan: "credits", loadTaskSnapshot: () => null, saveTaskSnapshot: () => {} },
    () => client.callTool({ name: "get_task_status", arguments: { task_id: "ws_missing0001" } }),
  );
  assert.equal(missing.isError, true);
  console.log("✓ MCP missing: isError when neither memory nor snapshot has it");

  await client.close();
  await server.close();
  console.log("\nALL SNAPSHOT CHECKS PASSED");
} catch (error) {
  console.error("SNAPSHOT TEST FAILED:", error);
  process.exit(1);
}
