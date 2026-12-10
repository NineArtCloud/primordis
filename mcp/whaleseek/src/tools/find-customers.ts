import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { config } from "../config.js";
import { QuotaError, currentTenant } from "../context.js";
import { createTask, executeTask } from "../core/tasks.js";
import { renderPlan } from "../lib/format.js";
import type { FindCustomersInput } from "../types.js";

const findCustomersSchema = {
  what_you_sell: z
    .string()
    .min(4)
    .max(200)
    .describe("一句话描述你卖什么，越具体越好。例如：给德国汽车零部件厂供应精密轴承、做跨境独立站代运营。"),
  market: z
    .enum(["global", "overseas", "domestic"])
    .default("global")
    .describe("市场模式：global=全球，overseas=出海（只看海外企业），domestic=国内。"),
  regions: z
    .array(z.string())
    .max(10)
    .default([])
    .describe("目标地域，可填国家/地区中英文，如 [\"德国\",\"北美\",\"东南亚\"]；留空则按 market 模式自动覆盖。"),
  advantages: z
    .array(z.string())
    .max(5)
    .default([])
    .describe("你的产品优势，1-3 条，用于个性化推荐理由与邮件，如 [\"交期 4 周\",\"CE 认证齐全\"]。"),
  sort_strategy: z
    .enum(["intent", "fit", "recent_signal", "company_size"])
    .default("intent")
    .describe("排序策略：intent=购买意向优先，fit=匹配度优先，recent_signal=最新信号优先，company_size=公司规模优先。"),
  target_count: z
    .number()
    .int()
    .min(5)
    .max(50)
    .default(20)
    .describe("期望线索数量，5-50，默认 20。"),
  company_size: z
    .array(z.enum(["1-10", "11-50", "51-200", "201-500", "501-1000", "1001-5000", "5000+"]))
    .default([])
    .describe("目标企业规模，留空表示不限。"),
  exclude_domains: z
    .array(z.string())
    .max(50)
    .default([])
    .describe("要排除的域名，避免把已有客户/竞品再推一遍。"),
  contact_channels: z
    .array(z.enum(["email", "linkedin", "phone"]))
    .default(["email", "linkedin"])
    .describe("希望下钻的联系方式渠道。"),
  auto_write_email: z
    .boolean()
    .default(true)
    .describe("是否为每条线索自动生成个性化邮件草稿（含多语言）。"),
  email_language: z
    .enum(["auto", "zh", "en", "ja", "es", "de", "fr"])
    .default("auto")
    .describe("邮件语言；auto 表示按客户所在国家自动选择。"),
  locale: z
    .enum(["zh-CN", "en-US"])
    .default("zh-CN")
    .describe("返回文案语言。"),
};

type FindCustomersArgs = z.infer<z.ZodObject<typeof findCustomersSchema>>;

function normalize(args: FindCustomersArgs): FindCustomersInput {
  return {
    what_you_sell: args.what_you_sell.trim(),
    market: args.market,
    regions: args.regions.map((region) => region.trim()).filter(Boolean),
    advantages: args.advantages.map((advantage) => advantage.trim()).filter(Boolean),
    sort_strategy: args.sort_strategy,
    target_count: args.target_count,
    company_size: args.company_size,
    exclude_domains: args.exclude_domains.map((domain) => domain.trim()).filter(Boolean),
    contact_channels: args.contact_channels,
    auto_write_email: args.auto_write_email,
    email_language: args.email_language,
    locale: args.locale,
  };
}

export function registerFindCustomers(server: McpServer): void {
  server.registerTool(
    "find_customers",
    {
      title: "寻找潜在客户",
      description: [
        "输入“我卖什么”即可自动获客：创建数字员工 → 生成作战方案（ICP/关键词/搜索式）→ 全网搜索真实企业 → 逐条判定购买意向 → 下钻决策人联系方式 → 生成多语言邮件草稿。",
        "调用后会立即返回 task_id 与作战方案，线索由 get_task_status 异步取回。",
        "适用人群：B2B 销售、市场、创业者。支持出海模式、目标地域、产品优势与排序策略。",
      ].join("\n"),
      inputSchema: findCustomersSchema,
      annotations: {
        title: "寻找潜在客户",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args: FindCustomersArgs) => {
      const input = normalize(args);
      const tenant = currentTenant();

      try {
        tenant?.meter?.checkRun();
      } catch (error) {
        if (error instanceof QuotaError) {
          return {
            content: [{ type: "text" as const, text: error.message }],
            isError: true,
          };
        }
        throw error;
      }

      const task = createTask(input);
      tenant?.meter?.consumeRun(task.task_id);
      // 先落一条快照（排队中），任务完成后再覆盖为最终结果；服务重启后仍能查到任务
      try {
        tenant?.saveTaskSnapshot?.(task);
      } catch (error) {
        console.error("[whaleseek] task snapshot (queued) failed:", error);
      }
      void executeTask(task).then(() => {
        try {
          tenant?.saveTaskSnapshot?.(task);
        } catch (error) {
          console.error("[whaleseek] task snapshot (final) failed:", error);
        }
      });

      const zh = input.locale === "zh-CN";
      const etaSeconds =
        config.speed === 0
          ? 0
          : Math.round((600 + 1100 + 900 + 1200 + 700 + 1100 + 800) / 1000 / config.speed);

      const lines: string[] = [];
      lines.push(zh ? "🐋 寻鲸已派出数字员工，开始找客户" : "🐋 WhaleSeek dispatched a digital employee");
      lines.push("");
      lines.push(zh ? `任务 ID：${task.task_id}` : `Task ID: ${task.task_id}`);
      lines.push(
        zh
          ? `数字员工：${task.employee.avatar} ${task.employee.name}（${task.employee.role}）`
          : `Employee: ${task.employee.avatar} ${task.employee.name} (${task.employee.role})`,
      );
      lines.push(zh ? `预计耗时：约 ${etaSeconds} 秒` : `ETA: ~${etaSeconds}s`);
      lines.push(zh ? `数据模式：${config.dataMode}` : `Data mode: ${config.dataMode}`);
      lines.push("");
      if (task.plan) {
        lines.push(renderPlan(task.plan, zh));
        lines.push("");
      }
      lines.push(
        zh
          ? `下一步：调用 get_task_status（task_id=\"${task.task_id}\"）查看进度；完成后会返回企业名单、决策人联系方式、意向评分与邮件草稿。`
          : `Next: call get_task_status with task_id="${task.task_id}" to watch progress and fetch companies, contacts, intent scores and email drafts.`,
      );

      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
        structuredContent: {
          task_id: task.task_id,
          status: task.status,
          is_done: false,
          data_mode: config.dataMode,
          employee: task.employee,
          plan: task.plan,
          eta_seconds: etaSeconds,
          next_step: {
            tool: "get_task_status",
            arguments: { task_id: task.task_id, include_results: true, offset: 0, limit: 10 },
            poll_after_ms: 1200,
          },
        },
      };
    },
  );
}
