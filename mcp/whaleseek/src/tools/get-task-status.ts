import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { currentTenant } from "../context.js";
import { getTask, taskFromSnapshot, toPayload } from "../core/tasks.js";
import { renderStatusPayload } from "../lib/format.js";
import type { Task } from "../types.js";

const getTaskStatusSchema = {
  task_id: z.string().min(4).describe("find_customers 返回的任务 ID，形如 ws_xxxxxxxxxxxx"),
  include_results: z
    .boolean()
    .default(true)
    .describe("是否返回线索结果；任务进行中时返回已完成的部分。"),
  offset: z.number().int().min(0).default(0).describe("结果分页偏移，默认 0。"),
  limit: z.number().int().min(1).max(50).default(10).describe("单次返回条数，1-50，默认 10。"),
};

type GetTaskStatusArgs = z.infer<z.ZodObject<typeof getTaskStatusSchema>>;

export function registerGetTaskStatus(server: McpServer): void {
  server.registerTool(
    "get_task_status",
    {
      title: "查询任务进度与结果",
      description: [
        "查询 find_customers 发起的任务：返回进度百分比、当前阶段、作战方案、线索结果（企业、意向评分、决策人联系方式、邮件草稿）。",
        "任务进行中可反复轮询；完成后用 offset/limit 分页取全部线索。",
      ].join("\n"),
      inputSchema: getTaskStatusSchema,
      annotations: {
        title: "查询任务进度与结果",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args: GetTaskStatusArgs) => {
      const taskId = args.task_id.trim();
      const tenant = currentTenant();
      let task: Task | undefined = getTask(taskId);
      let fromSnapshot = false;

      // 内存里没有（服务重启 / 超过 TTL）→ 回落到数据库快照
      if (!task) {
        const snapshot = tenant?.loadTaskSnapshot?.(taskId) ?? null;
        task = taskFromSnapshot(snapshot) ?? undefined;
        fromSnapshot = Boolean(task);
      }
      const zh = task ? task.input.locale === "zh-CN" : true;

      if (task && task.workspace_id && tenant?.workspaceId && task.workspace_id !== tenant.workspaceId) {
        return {
          content: [
            {
              type: "text" as const,
              text: zh ? "该任务不属于当前工作区，无法查看。" : "This task belongs to another workspace.",
            },
          ],
          isError: true,
        };
      }

      if (!task) {
        return {
          content: [
            {
              type: "text" as const,
              text: zh
                ? `找不到任务 ${taskId}（内存与数据库都没有）。请重新调用 find_customers。`
                : `Task ${taskId} not found in memory or the task_history table. Call find_customers again.`,
            },
          ],
          isError: true,
        };
      }

      // 每次轮询顺手刷新快照：进行中的任务也能在重启后恢复
      try {
        tenant?.saveTaskSnapshot?.(task);
      } catch (error) {
        console.error("[whaleseek] task snapshot (poll) failed:", error);
      }

      const payload = toPayload(task, {
        offset: args.offset,
        limit: args.limit,
        includeResults: args.include_results,
      });
      if (fromSnapshot) {
        payload.warnings.push(
          zh
            ? "本次结果来自数据库快照（服务重启或超过内存保留期），不是实时任务对象。"
            : "Served from the task_history snapshot because the in-memory task expired.",
        );
      }

      return {
        content: [{ type: "text" as const, text: renderStatusPayload(payload, zh) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    },
  );
}
