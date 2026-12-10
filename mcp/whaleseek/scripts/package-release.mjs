#!/usr/bin/env node
/**
 * 打包可下载的 MCP 客户端包（零依赖 ZIP 写入器，STORE 模式）。
 * 产物：
 *   downloads/whaleseek-mcp-<version>.zip   # dist + README + SKILL.md + 配置样例
 *   downloads/SKILL.md                      # 单独下载
 *   downloads/mcp-config.example.json       # 单独下载
 *   downloads/latest.json                   # 版本信息
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const OUT_DIR = path.join(ROOT, "downloads");
fs.mkdirSync(OUT_DIR, { recursive: true });

const MCP_CONFIG = {
  mcpServers: {
    whaleseek: {
      type: "http",
      url: "https://www.nexacoreddp.com/mcp",
      headers: { Authorization: "Bearer wk_live_REPLACE_WITH_YOUR_KEY" },
    },
    "whaleseek-local": {
      command: "node",
      args: ["<解压目录>/dist/index.js"],
      env: { WHALESEEK_DATA_MODE: "demo", WHALESEEK_SPEED: "1" },
    },
  },
};

/* ------------------------------- zip writer ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

function createZip(entries) {
  const now = new Date();
  const { time, day } = dosDateTime(now);
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name.replace(/\\/g, "/"), "utf8");
    const data = entry.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuffer, eocd]);
}

/* --------------------------------- files --------------------------------- */

function walk(dir, base = dir) {
  const out = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) out.push(...walk(full, base));
    else out.push({ name: path.relative(base, full), data: fs.readFileSync(full) });
  }
  return out;
}

if (!fs.existsSync(path.join(ROOT, "dist", "index.js"))) {
  console.error("✗ 找不到 dist/index.js，请先执行 pnpm build");
  process.exit(1);
}

const entries = [
  ...walk(path.join(ROOT, "dist")).map((entry) => ({ ...entry, name: `dist/${entry.name}` })),
  { name: "package.json", data: fs.readFileSync(path.join(ROOT, "package.json")) },
  { name: "README.md", data: fs.readFileSync(path.join(ROOT, "README.md")) },
  { name: "SKILL.md", data: fs.readFileSync(path.join(ROOT, "skill", "SKILL.md")) },
  { name: ".env.example", data: fs.readFileSync(path.join(ROOT, ".env.example")) },
  { name: "mcp-config.example.json", data: Buffer.from(JSON.stringify(MCP_CONFIG, null, 2), "utf8") },
  { name: "INSTALL.md", data: Buffer.from(INSTALL_MD(), "utf8") },
];

const zipName = `whaleseek-mcp-${pkg.version}.zip`;
fs.writeFileSync(path.join(OUT_DIR, zipName), createZip(entries));
fs.writeFileSync(path.join(OUT_DIR, "SKILL.md"), fs.readFileSync(path.join(ROOT, "skill", "SKILL.md")));
fs.writeFileSync(path.join(OUT_DIR, "mcp-config.example.json"), JSON.stringify(MCP_CONFIG, null, 2));
fs.writeFileSync(
  path.join(OUT_DIR, "latest.json"),
  JSON.stringify({ version: pkg.version, file: zipName, size: fs.statSync(path.join(OUT_DIR, zipName)).size }, null, 2),
);

const size = (fs.statSync(path.join(OUT_DIR, zipName)).size / 1024).toFixed(1);
console.log(`✓ downloads/${zipName} (${size} KB, ${entries.length} files)`);
console.log("✓ downloads/SKILL.md, mcp-config.example.json, latest.json");

function INSTALL_MD() {
  return `# 寻鲸 WhaleSeek MCP · 安装说明

## 方式 A：托管服务（推荐，无需安装）

1. 打开 https://www.nexacoreddp.com/console/ 注册并创建 API Key
2. 在 MCP 客户端配置：

\`\`\`json
{
  "mcpServers": {
    "whaleseek": {
      "type": "http",
      "url": "https://www.nexacoreddp.com/mcp",
      "headers": { "Authorization": "Bearer wk_live_xxx" }
    }
  }
}
\`\`\`

## 方式 B：本地 stdio

\`\`\`bash
npm install --omit=dev
node dist/index.js
\`\`\`

或直接引用解压目录里的 \`dist/index.js\`。

## 积分

注册赠送 15 积分，够跑 1 轮完整获客（一轮 10 积分）。充值套餐与价格见官网 /whaleseek/#pricing 。
`;
}
