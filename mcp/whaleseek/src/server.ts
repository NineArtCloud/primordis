import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { config } from "./config.js";
import { registerFindCustomers } from "./tools/find-customers.js";
import { registerGetTaskStatus } from "./tools/get-task-status.js";

const INSTRUCTIONS = [
  "寻鲸 WhaleSeek：B2B 获客 MCP。用户只要说清楚“我卖什么”，就能拿到真实企业、决策人联系方式、意向评分与多语言邮件草稿。",
  "",
  "使用约定：",
  "1. 用户表达“找客户 / 找买家 / 拓客 / 出海找客户 / 想要线索名单”时，调用 find_customers。",
  "2. 先只追问最必要的信息（卖什么）；market、regions、advantages、sort_strategy 有默认值，用户没提就不要反复确认。",
  "3. find_customers 会立即返回 task_id 与作战方案，随后必须调用 get_task_status 轮询，直到 status=completed。",
  "4. 取结果时用 offset/limit 分页；给用户呈现时优先展示 A 级线索、决策人邮箱与邮件草稿。",
  "5. 如果用户说“帮我发邮件”，先确认收件人与草稿，再走企业的发信通道；本服务只生成草稿，不直接发送。",
].join("\n");

export function createServer(): McpServer {
  const server = new McpServer(
    {
      name: config.serverName,
      title: "寻鲸 WhaleSeek",
      version: config.serverVersion,
    },
    { instructions: INSTRUCTIONS },
  );

  registerFindCustomers(server);
  registerGetTaskStatus(server);

  return server;
}
