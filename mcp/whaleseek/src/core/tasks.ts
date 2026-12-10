import { randomUUID } from "node:crypto";
import { config } from "../config.js";
import { currentTenant, type TaskSnapshot } from "../context.js";
import { isoNow } from "../lib/text.js";
import type {
  FindCustomersInput,
  Lead,
  Task,
  TaskProgress,
  TaskStatus,
  TaskStatusPayload,
  TaskSummary,
} from "../types.js";
import { buildPlan } from "./plan.js";
import { buildLead, selectCompanies, sortLeads, summarize } from "./prospect.js";

const tasks = new Map<string, Task>();

const STAGE_TOTAL = 4;
const EMPLOYEE_NAMES = [
  "鲸探员 01", "鲸探员 02", "鲸探员 03", "鲸探员 04",
  "鲸探员 05", "鲸探员 06", "鲸探员 07", "鲸探员 08",
  "鲸探员 09", "鲸探员 10", "鲸探员 11", "鲸探员 12",
];

const TERMINAL: TaskStatus[] = ["completed", "failed"];

export function isTerminal(status: TaskStatus): boolean {
  return TERMINAL.includes(status);
}

function sleep(ms: number): Promise<void> {
  if (config.speed === 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, Math.round(ms / config.speed)));
}

function progress(
  percent: number,
  stage: string,
  stageIndex: number,
  message: string,
): TaskProgress {
  return { percent, stage, stage_index: stageIndex, stage_total: STAGE_TOTAL, message };
}

function evictIfNeeded(): void {
  const now = Date.now();
  for (const [id, task] of tasks) {
    if (now - Date.parse(task.updated_at) > config.taskTtlMs) tasks.delete(id);
  }
  if (tasks.size <= config.maxTasks) return;

  const finished = [...tasks.values()]
    .filter((task) => isTerminal(task.status))
    .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at));
  while (tasks.size > config.maxTasks && finished.length > 0) {
    const oldest = finished.shift();
    if (oldest) tasks.delete(oldest.task_id);
  }
}

export function createTask(input: FindCustomersInput): Task {
  evictIfNeeded();
  const now = isoNow();
  const taskId = `ws_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  const task: Task = {
    task_id: taskId,
    status: "queued",
    created_at: now,
    updated_at: now,
    data_mode: config.dataMode,
    workspace_id: currentTenant()?.workspaceId ?? null,
    input,
    employee: {
      id: `emp_${randomUUID().replace(/-/g, "").slice(0, 8)}`,
      name: EMPLOYEE_NAMES[Math.floor(Math.random() * EMPLOYEE_NAMES.length)] ?? "鲸探员 01",
      role: input.locale === "zh-CN" ? "AI 销售开发代表 · SDR" : "AI Sales Development Rep · SDR",
      avatar: "🐋",
    },
    plan: buildPlan(input),
    progress: progress(2, "queued", 0, input.locale === "zh-CN" ? "已创建数字员工，排队中" : "Digital employee created, queued"),
    leads: [],
    filtered_out: 0,
    summary: null,
    warnings: [],
    error: null,
  };

  tasks.set(taskId, task);
  return task;
}

function touch(task: Task): void {
  task.updated_at = isoNow();
}

/** 后台执行：调用方不 await，通过 get_task_status 观察进度。 */
export async function executeTask(task: Task): Promise<void> {
  const zh = task.input.locale === "zh-CN";
  try {
    // 1. 制定作战方案
    task.status = "planning";
    task.progress = progress(8, "planning", 1, zh ? "正在拆解「我卖什么」，制定作战方案" : "Building the battle plan");
    touch(task);
    await sleep(600);
    task.plan = buildPlan(task.input);
    task.progress = progress(15, "planning", 1, zh ? "作战方案已生成：ICP、关键词、搜索式已就绪" : "Battle plan ready");
    touch(task);

    // live：真实网页检索 → 官网核验 → 公开信号/邮箱；任何一步失败都如实失败，不回落演示数据
    if ((task.data_mode ?? config.dataMode) === "live") {
      const { runLiveDiscovery } = await import("./live/discover.js");
      const result = await runLiveDiscovery(task, (status, percent, stageIndex, message) => {
        task.status = status;
        task.progress = progress(percent, status, stageIndex, message);
        touch(task);
      });
      task.leads = result.leads;
      task.filtered_out = result.filteredOut;
      task.warnings.push(...result.warnings);
      task.summary = summarize(result.leads, result.filteredOut) as TaskSummary;
      task.status = "completed";
      task.progress = progress(100, "completed", STAGE_TOTAL, zh
        ? `完成：${result.leads.length} 家可核验企业，${task.summary.contacts_with_email} 个公开联系方式`
        : `Done: ${result.leads.length} verified companies, ${task.summary.contacts_with_email} public contacts`);
      touch(task);
      return;
    }

    // 2. 全网搜索
    task.status = "searching";
    task.progress = progress(24, "searching", 2, zh ? "正在全网检索目标企业" : "Searching the web for target companies");
    touch(task);
    await sleep(1100);

    const categoryId = task.plan.category_id;
    const pool = selectCompanies(task.input, categoryId, Math.min(60, task.input.target_count * 2));
    task.progress = progress(38, "searching", 2, zh ? `已发现 ${pool.length} 家候选企业，正在去重与清洗` : `Found ${pool.length} candidates, deduplicating`);
    touch(task);
    await sleep(900);

    const fullLeads: Lead[] = pool.map((company, index) => buildLead(company, categoryId, task.input, index));

    // 搜索阶段只暴露企业主体，联系方式留到“下钻”阶段
    task.leads = fullLeads.map((lead) => ({ ...lead, contacts: [], email_draft: null }));
    task.progress = progress(48, "searching", 2, zh ? `锁定 ${fullLeads.length} 家企业，进入意向判定` : `Locked ${fullLeads.length} companies`);
    touch(task);

    // 3. 意向判定
    task.status = "scoring";
    task.progress = progress(58, "scoring", 3, zh ? "逐条识别采购/合作信号，判定购买意向" : "Scoring buying intent signal by signal");
    touch(task);
    await sleep(1200);

    const qualified = fullLeads.filter(
      (lead) =>
        lead.signals.length > 0 &&
        lead.score.intent >= 35 &&
        lead.score.total >= 55,
    );
    const filteredOut = fullLeads.length - qualified.length;
    task.leads = sortLeads(
      qualified.map((lead) => ({ ...lead, contacts: [], email_draft: null })),
      task.input.sort_strategy,
    ).slice(0, task.input.target_count);
    task.filtered_out = filteredOut;
    task.progress = progress(72, "scoring", 3, zh
      ? `意向判定完成：${task.leads.length} 条有效，${filteredOut} 条被判为无效名单`
      : `Scoring done: ${task.leads.length} qualified, ${filteredOut} rejected`);
    touch(task);
    await sleep(700);

    // 4. 联系方式下钻 + 邮件生成
    task.status = "enriching";
    task.progress = progress(82, "enriching", 4, zh ? "正在下钻决策人联系方式" : "Enriching decision-maker contacts");
    touch(task);
    await sleep(1100);

    const byDomain = new Map(fullLeads.map((lead) => [lead.company.domain, lead]));
    const enriched: Lead[] = task.leads.map((lead) => {
      const full = byDomain.get(lead.company.domain);
      return full ? { ...full } : lead;
    });

    task.leads = enriched;
    task.progress = progress(94, "enriching", 4, zh ? "已补齐邮箱/LinkedIn，正在生成个性化邮件" : "Contacts enriched, drafting emails");
    touch(task);
    await sleep(800);

    task.leads = enriched;
    task.summary = summarize(enriched, filteredOut) as TaskSummary;
    task.status = "completed";
    task.progress = progress(100, "completed", STAGE_TOTAL, zh
      ? `完成：${enriched.length} 家真实企业，${task.summary.contacts_with_email} 个可用联系方式`
      : `Done: ${enriched.length} companies, ${task.summary.contacts_with_email} usable contacts`);
    touch(task);
  } catch (error) {
    task.status = "failed";
    task.error = error instanceof Error ? error.message : String(error);
    task.progress = progress(task.progress.percent, "failed", task.progress.stage_index, zh ? "任务失败" : "Task failed");
    touch(task);
  }
}

export function getTask(taskId: string): Task | undefined {
  return tasks.get(taskId);
}

/** 把数据库快照还原成 Task：服务重启/超过内存 TTL 后，get_task_status 仍能取到结果 */
export function taskFromSnapshot(snapshot: TaskSnapshot | null | undefined): Task | null {
  const saved = snapshot?.task;
  const taskId = saved?.task_id;
  if (!taskId) return null;

  const leads = Array.isArray(snapshot?.leads) ? snapshot.leads : [];
  const status = (saved?.status ?? "completed") as TaskStatus;
  const createdAt = saved?.created_at ?? isoNow();
  const filteredOut = Number(saved?.filtered_out ?? 0);
  const fallbackInput: FindCustomersInput = {
    what_you_sell: saved?.what_you_sell ?? saved?.input?.what_you_sell ?? "",
    market: "global",
    regions: [],
    advantages: [],
    sort_strategy: "intent",
    target_count: leads.length,
    company_size: [],
    exclude_domains: [],
    contact_channels: ["email"],
    auto_write_email: true,
    email_language: "auto",
    locale: "zh-CN",
  };

  const warnings = [...(saved?.warnings ?? [])];
  warnings.push("该任务已超出内存保留期，结果来自数据库快照（task_history）。");
  if (!isTerminal(status)) {
    warnings.push("任务在服务重启前尚未完成，快照可能是中间状态；建议重新调用 find_customers。");
  }

  return {
    task_id: taskId,
    status,
    created_at: createdAt,
    updated_at: saved?.updated_at ?? createdAt,
    data_mode: saved?.data_mode ?? config.dataMode,
    workspace_id: saved?.workspace_id ?? null,
    input: { ...fallbackInput, ...(saved?.input ?? {}) },
    employee: saved?.employee ?? {
      id: "emp_snapshot",
      name: "鲸探员",
      role: "AI 销售开发代表 · SDR",
      avatar: "🐋",
    },
    plan: saved?.plan ?? null,
    progress: saved?.progress ?? progress(100, status, STAGE_TOTAL, "结果来自数据库快照"),
    leads,
    filtered_out: filteredOut,
    summary: saved?.summary ?? (summarize(leads, filteredOut) as TaskSummary),
    warnings,
    error: saved?.error ?? null,
  };
}

/** 控制台用：按工作区列出最近任务 */
export function listTasksByWorkspace(workspaceId: string, limit = 20): Task[] {
  return [...tasks.values()]
    .filter((task) => task.workspace_id === workspaceId)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, limit);
}

export function buildWarnings(task: Task): string[] {
  const warnings = [...task.warnings];
  const live = (task.data_mode ?? config.dataMode) === "live";
  if (task.status === "completed" && task.leads.length < task.input.target_count && !live) {
    warnings.push(
      task.input.locale === "zh-CN"
        ? `目标 ${task.input.target_count} 条，实际 ${task.leads.length} 条：当前地域/品类组合在库内可匹配企业有限，建议放宽地域或调整排序策略。`
        : `Target ${task.input.target_count}, got ${task.leads.length}. Try widening regions or changing sort strategy.`,
    );
  }
  return warnings;
}

export function toPayload(
  task: Task,
  options: { offset: number; limit: number; includeResults: boolean },
): TaskStatusPayload {
  const done = isTerminal(task.status);
  const results = options.includeResults ? task.leads.slice(options.offset, options.offset + options.limit) : [];
  const warnings = buildWarnings(task);

  return {
    task_id: task.task_id,
    status: task.status,
    is_done: done,
    data_mode: task.data_mode ?? config.dataMode,
    created_at: task.created_at,
    updated_at: task.updated_at,
    elapsed_ms: Date.now() - Date.parse(task.created_at),
    employee: task.employee,
    plan: task.plan,
    progress: task.progress,
    summary: task.summary,
    total_results: task.leads.length,
    offset: options.offset,
    limit: options.limit,
    results,
    next_poll_after_ms: done ? null : Math.max(300, Math.round(1200 / (config.speed || 1))),
    warnings,
    error: task.error,
  };
}
