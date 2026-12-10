/** 运行期配置：全部来自环境变量，默认值保证开箱即用。
 *
 * 环境变量前缀统一为 `WHALESEEK_*`。历史版本把前缀拼成了 `WHALEEEK_*`（少一个 S），
 * 线上 .env 与用户配置里都是旧拼写。这里两种都读、新拼写优先，
 * 避免改名后线上「设了变量但不生效」再次发生。
 */

const PREFIX = "WHALESEEK_";
const LEGACY_PREFIX = "WHALEEEK_";

function readEnv(name: string): string | undefined {
  const fresh = process.env[`${PREFIX}${name}`];
  if (fresh !== undefined && fresh !== "") return fresh;
  const legacy = process.env[`${LEGACY_PREFIX}${name}`];
  if (legacy !== undefined && legacy !== "") return legacy;
  return undefined;
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
  const items = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length > 0 ? items : fallback;
}

/** 用户请求的数据模式（未做就绪校验） */
const requestedDataMode: "demo" | "live" = readEnv("DATA_MODE") === "live" ? "live" : "demo";

/** 真实检索通道：智谱 Web Search API（独立检索接口，不依赖模型是否决定联网） */
const searchKey = process.env.WHALESEEK_ZHIPU_API_KEY ?? process.env.ZHIPU_API_KEY ?? "";

/** live 模式就绪检查：没配检索通道时宁可按 demo 跑，也不谎报 live */
const liveIssue =
  requestedDataMode === "live" && !searchKey
    ? "已设置 data_mode=live，但没有配置 WHALESEEK_ZHIPU_API_KEY（或 ZHIPU_API_KEY），真实检索通道不可用"
    : "";

export const config = {
  /** 用户请求的模式，用于健康检查里区分「想开 live」与「实际在跑 live」 */
  requestedDataMode,
  /** 实际生效模式：demo = 内置演示数据；live = 公开网页真实检索 */
  dataMode: (requestedDataMode === "live" && !liveIssue ? "live" : "demo") as "demo" | "live",
  /** live 不可用的原因（为空表示就绪） */
  liveIssue,
  /** 流水线加速倍率：1 = 真实节奏（demo 约 8 秒跑完），10 = 演示用快速模式，0 = 立即完成 */
  speed: Math.max(0, num(readEnv("SPEED"), 1)),
  /** 任务结果在内存中的保留时长 */
  taskTtlMs: Math.max(60_000, num(readEnv("TASK_TTL_MS"), 2 * 60 * 60 * 1000)),
  /** 同时保留的任务上限，超出后淘汰最旧的已完成任务 */
  maxTasks: Math.max(20, num(readEnv("MAX_TASKS"), 500)),
  /** 邮件落款 */
  senderName: readEnv("SENDER_NAME") ?? "寻鲸客户成功团队",
  senderCompany: readEnv("SENDER_COMPANY") ?? "寻鲸 WhaleSeek",
  senderEmail: readEnv("SENDER_EMAIL") ?? "primordis@nexacoreddp.com",
  serverName: readEnv("SERVER_NAME") ?? "whaleseek",
  serverVersion: "0.1.0",
  /** 真实检索与官网校验参数 */
  live: {
    provider: "zhipu",
    searchKey,
    searchEndpoint:
      process.env.WHALESEEK_SEARCH_ENDPOINT ?? "https://open.bigmodel.cn/api/paas/v4/web_search",
    /** 国内客户：百度 + 搜狗索引；出海客户：搜狗 + Jina 索引（实测能出企业官网域名） */
    enginesDomestic: list(process.env.WHALESEEK_SEARCH_ENGINES_DOMESTIC, [
      "search_pro_baidu",
      "search_pro_sogou",
    ]),
    enginesOverseas: list(process.env.WHALESEEK_SEARCH_ENGINES_OVERSEAS, [
      "search_pro_sogou",
      "search_pro_jina",
    ]),
    overrideEngines: list(process.env.WHALESEEK_SEARCH_ENGINES, []),
    searchTimeoutMs: Math.max(5000, num(process.env.WHALESEEK_SEARCH_TIMEOUT_MS, 25_000)),
    /** 每轮任务最多为几家企业做「公开信号」检索（控制耗时与调用量） */
    signalLimit: Math.max(0, num(process.env.WHALESEEK_SIGNAL_LIMIT, 8)),
    /** 官网校验并发 */
    fetchConcurrency: Math.max(1, num(process.env.WHALESEEK_FETCH_CONCURRENCY, 5)),
    /** 单轮最多校验多少个候选域名 */
    verifyLimit: Math.max(5, num(process.env.WHALESEEK_VERIFY_LIMIT, 12)),
    /** 访问官网的超时与体积上限 */
    pageTimeoutMs: Math.max(3000, num(process.env.WHALESEEK_PAGE_TIMEOUT_MS, 8_000)),
    maxPageBytes: Math.max(100_000, num(process.env.WHALESEEK_MAX_PAGE_BYTES, 900_000)),
    userAgent:
      process.env.WHALESEEK_USER_AGENT ??
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  },
};

export type AppConfig = typeof config;
