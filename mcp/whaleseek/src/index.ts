#!/usr/bin/env node
/**
 * 寻鲸 WhaleSeek · MCP 服务端入口（stdio）
 * stdout 专属 MCP 协议，日志一律走 stderr。
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { config } from "./config.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error(
    `[whaleseek] ready · data_mode=${config.dataMode} · speed=${config.speed} · node=${process.version}`,
  );

  const shutdown = async (signal: string): Promise<void> => {
    console.error(`[whaleseek] ${signal} received, shutting down`);
    await server.close().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  console.error("[whaleseek] fatal:", error instanceof Error ? error.stack : error);
  process.exit(1);
});
