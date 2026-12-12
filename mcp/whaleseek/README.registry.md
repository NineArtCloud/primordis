# 寻鲸 WhaleSeek MCP 接入层

> 这是寻鲸的 **MCP 接入层**仓库：包含 `server.json` 元数据、客户端配置说明与示例。
> 获客引擎本体运行在云端（`https://whale.nexacoreddp.com/mcp`），不在本仓库分发。

## 这是什么

寻鲸是一个 AI 全球获客引擎：用一句「你卖什么」找到正在采购的海外买家，输出意向分、信号原句、联系人与开发信草稿。

本仓库用于向 **官方 MCP Registry** 与 **ModelScope MCP 广场** 发布服务元数据，让 Claude、Cursor、Cherry Studio 等客户端可以直接发现并接入。

## 快速接入

### 1. 拿 API Key

登录 [寻鲸控制台](https://whale.nexacoreddp.com/whaleseek/console/) → 「API Key」卡片 → 创建 Key（只显示一次）。

### 2. 客户端配置

**Claude Desktop / Cursor / Cherry Studio（streamable-http）：**

```json
{
  "mcpServers": {
    "whaleseek": {
      "type": "streamable-http",
      "url": "https://whale.nexacoreddp.com/mcp",
      "headers": {
        "Authorization": "Bearer wk_live_你的Key"
      }
    }
  }
}
```

### 3. 说一句话

```
帮我找德国汽车零部件厂的客户，预算 3 轮
```

客户端会调用寻鲸的任务接口，结果回到对话里。

## 数据来源与产出量级

当前基于**公开网页检索**（不是企业名录库）：一次调用产出 2-6 家真实企业，信号带命中原文，联系人带验证状态。企业名录库尚未接入，库内现有 43 家公开信息样本。

## 端点

| 项目 | 值 |
|---|---|
| 传输方式 | Streamable HTTP（POST，SSE 兼容） |
| 地址 | `https://whale.nexacoreddp.com/mcp` |
| 鉴权 | `Authorization: Bearer wk_live_xxx` |
| 会话 | 有状态，响应头返回 `mcp-session-id`，后续请求需带上；2 小时过期 |

未带 Key 时返回 `401 {"error":"缺少 API Key：Authorization: Bearer wk_live_xxx"}`。

## 工具

| 工具 | 作用 |
|---|---|
| `find_leads` | 描述你卖什么，返回按意向排序的线索 |
| `score_intent` | 提交信号集合，返回意向分与逐条理由 |
| `check_compliance` | 发送前合规检查（抑制名单、地区分级） |

## 计费

按积分计费，一轮完整获客 10 积分。接入方用自己的 Key，消耗自己账户的积分。

## 许可证

MIT（仅限本仓库的接入层文档与示例；云端服务另按服务条款提供）。
