# 寻鲸 MCP 上线 Runbook（NineArtCloud/primordis）

> **状态：已发布 ✅**（2026-12-10）
> Registry：`io.github.NineArtCloud/whaleseek` v0.1.0，status = active
> 仓库：https://github.com/NineArtCloud/primordis （commit 82d4e5c）
> 端点：`https://whale.nexacoreddp.com/mcp`（Streamable HTTP，Bearer Key）

> 仓库已就绪：`https://github.com/NineArtCloud/primordis`（公开）
> 本目录：`mcp/whaleseek/` —— 寻鲸的 MCP 接入层
> 决策：**remote 形态**，不发布 npm/PyPI 包

## 一、当前配置

| 项目 | 值 |
|---|---|
| Registry 名称 | `io.github.NineArtCloud/whaleseek` |
| 版本 | `0.1.0`（`server.json` 与 `package.json` 一致） |
| 传输 | Streamable HTTP |
| 端点 | `https://whale.nexacoreddp.com/mcp` |
| 鉴权 | `Authorization: Bearer wk_live_xxx` |
| 仓库 | `https://github.com/NineArtCloud/primordis` |

**为什么用 GitHub 命名空间而不是域名命名空间**：GitHub 组织 `NineArtCloud` 已建好，`mcp-publisher login github` 走一次 OAuth 即可发布；域名命名空间 `com.nexacoreddp/*` 需要先在阿里云 DNS 加 TXT 记录。先上线，域名命名空间可作为二期——Registry 允许同一发布方发布多个名称。

## 二、把本目录放进仓库

```powershell
git clone https://github.com/NineArtCloud/primordis.git
cd primordis
# 把本目录整个复制为 primordis/mcp/whaleseek/
git add mcp/whaleseek
git commit -m "feat(mcp): add WhaleSeek MCP server metadata"
git push
```

网络不通 GitHub 时用网页上传：仓库页 → Add file → Upload files → 拖入 `mcp/whaleseek` 下所有文件。

## 三、发布到官方 Registry

```bash
# 1) 安装 CLI
brew install mcp-publisher        # macOS/Linux；Windows 用 WSL 或下 Windows 二进制

# 2) 在 mcp/whaleseek 目录里用 GitHub 账号登录
cd mcp/whaleseek
mcp-publisher login github

# 3) 发布
mcp-publisher publish
```

`mcp-publisher` 读取当前目录的 `server.json`，校验 `name` 与登录身份（`NineArtCloud` 组织或 `nca7159` 账号）一致后提交。

**命名空间与登录身份必须匹配**：`io.github.NineArtCloud/*` 要求登录账号对 `NineArtCloud` 组织有写权限。若只以个人账号 `nca7159` 登录，需改成 `io.github.nca7159/whaleseek`。

## 四、ModelScope MCP 广场

另一套系统，单独提交：

| 字段 | 填什么 |
|---|---|
| 名称 | 寻鲸 WhaleSeek |
| 传输 | Streamable HTTP |
| 地址 | `https://whale.nexacoreddp.com/mcp` |
| 鉴权 | Header `Authorization: Bearer <用户自己的 Key>` |
| 分类 | 商业/销售、数据检索 |
| 文档 | 本目录 `README.md` 的接入片段 |

注意：ModelScope 校验可能实际发一次请求，我们的端点返回 401 属正常；若它要求无鉴权握手，再单独开只读探测端点。

## 五、发布后自检

```bash
# Registry 能否查到
curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=whaleseek" | head -c 500

# 端点握手（带真 Key）
curl -s -X POST https://whale.nexacoreddp.com/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H 'authorization: Bearer wk_live_xxx' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"curl","version":"0"}}}'
```

## 六、版本纪律

发版时三处必须同时改：

```
mcp/whaleseek/server.json   → version
mcp/whaleseek/package.json  → version（若将来发 npm 包）
git tag                      → 建议与 version 一致
```

`mcpName` 必须与 `server.json` 的 `name` 完全一致，否则包所有权验证会失败。

## 七、二期可选：域名命名空间

若希望用户看到「服务名与域名同源」，可追加发布 `com.nexacoreddp/whaleseek`：

1. `mcp-publisher login dns --domain nexacoreddp.com`
2. 按提示在阿里云 DNS 加 TXT 记录（主机记录形如 `_mcp-registry`）
3. 把 `server.json` 的 `name` 改为 `com.nexacoreddp/whaleseek` 后 `publish`

两个名称可并存，互不影响。
