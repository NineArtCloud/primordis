import { AsyncLocalStorage } from "node:async_hooks";
import type { Lead, Task } from "./types.js";

/**
 * 多租户上下文：stdio 本地模式没有上下文（不限量）；HTTP 云服务在每次请求前注入，
 * 用于配额扣减与任务归属校验。用 AsyncLocalStorage 传递，工具层无需改签名。
 */
export interface TenantMeter {
  /** 扣减前检查积分余额，不足时抛 QuotaError */
  checkRun(): void;
  /** 成功创建任务后扣减（一轮自动获客 = 10 积分） */
  consumeRun(taskId: string): void;
}

/** 落库快照：只存可重建任务的最小集合（完整 task 字段 + 线索） */
export interface TaskSnapshot {
  task: Partial<Task> & { what_you_sell?: string };
  leads: Lead[];
}

export interface TenantContext {
  workspaceId: string;
  plan: string;
  meter?: TenantMeter;
  /** 任务创建/轮询/完成时落库；云服务实现，stdio 模式没有 */
  saveTaskSnapshot?: (task: Task) => void;
  /** 内存里找不到任务时，从数据库快照恢复 */
  loadTaskSnapshot?: (taskId: string) => TaskSnapshot | null;
}

export class QuotaError extends Error {
  readonly code = "quota_exceeded";
  constructor(message: string) {
    super(message);
    this.name = "QuotaError";
  }
}

const storage = new AsyncLocalStorage<TenantContext>();

export function runWithTenant<T>(context: TenantContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function currentTenant(): TenantContext | undefined {
  return storage.getStore();
}
