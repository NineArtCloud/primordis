# ModelScope MCP 广场 · 提交材料

> 用途：把寻鲸登记到魔搭 ModelScope 的 MCP 广场。与官方 Registry 是两套系统，需单独提交。
> 官方 Registry 已上线：`io.github.NineArtCloud/whaleseek` v0.1.0

## 一、可直接粘贴的表单内容

**名称**

```
寻鲸 WhaleSeek
```

**简介（一句话，≤ 60 字）**

```
用一句「你卖什么」找到正在采购的海外买家，输出意向分、信号原句与联系人。
```

**详细说明**

```
寻鲸 WhaleSeek 是一个 AI 全球获客引擎的 MCP 服务。你只需用一句话描述自己卖什么
（例如「给德国汽车零部件厂供应精密轴承」），它会检索公开信息、识别采购信号、
给出意向分与匹配分，并保留每条判断的原句证据。

主要能力：
- find_customers：描述你卖什么，异步启动一轮获客，返回 task_id 与作战方案（ICP/关键词/检索式）
- get_task_status：按 task_id 取回线索（分页），含企业、信号原句、意向/匹配分、联系人、邮件草稿

接入方式：远程 Streamable HTTP，使用 Bearer API Key 鉴权。
计费：按积分计费，一轮完整获客 10 积分，消耗调用方自己账户的积分。
```

**服务地址**

```
https://whale.nexacoreddp.com/mcp
```

**传输方式**

```
Streamable HTTP
```

**鉴权配置**

```json
{
  "headers": {
    "Authorization": "Bearer <用户自己的 wk_live_ Key>"
  }
}
```

**分类**

```
商业 / 销售与营销；数据检索
```

**标签**

```
获客, 外贸, 销售线索, B2B, 采购信号, 意向评分
```

**仓库**

```
https://github.com/NineArtCloud/primordis
```

**官网**

```
https://whale.nexacoreddp.com/whaleseek/
```

**许可证**

```
MIT
```

## 一之二、数据源说明（**必须保留，不要删**）

> 这一节是为了避免对外承诺与实际能力不符。

**当前数据来源：公开网页检索**（智谱 web_search），不是企业名录库。

- 一次调用检索 6-7 条检索式、约 90 个网页，过滤聚合站与 B2B 平台后，产出 **2-6 家**真实企业
- 信号来自公开文本（招标公告、融资新闻、扩招信息等），每条保留命中原文
- **企业名录库尚未接入**：库里现有 43 家企业为公开信息样本，联系人 12 个
- 联系方式由公开信息下钻获得，带验证状态（已验证 / 存疑 / 无效）

对外**不要写**「4000 万企业库」「3 亿决策人」「实时监控全网」——这些是目标，不是现状。

## 二、客户端配置片段（放「使用说明」里）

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

## 三、提交前自检

| 检查项 | 怎么验 |
|---|---|
| 端点可达 | `curl -i https://whale.nexacoreddp.com/mcp` 应返回 405（GET 不接受） |
| 鉴权生效 | 不带 Key POST 应返回 401，提示需要 Bearer |
| 带 Key 能握手 | 见下方命令，应返回 jsonrpc 的 initialize 结果 |
| Key 怎么拿 | 控制台「API Key」卡片创建，只显示一次 |

```bash
curl -s -X POST https://whale.nexacoreddp.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H 'authorization: Bearer wk_live_xxx' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

## 四、可能被问到的问题

**Q：为什么端点需要鉴权，广场校验会不会失败？**
A：401 是预期行为。若平台校验要求「无鉴权也能握手」，需要额外开一个只读探测端点（返回工具列表、不返回数据），届时再定。

**Q：有没有免费额度？**
A：注册并验证邮箱后赠送 30 积分，可跑 3 轮完整获客。

**Q：数据合规怎么保证？**
A：只处理公开信息；触达前有抑制名单与地区合规分级；所有开发信带退订链接。
