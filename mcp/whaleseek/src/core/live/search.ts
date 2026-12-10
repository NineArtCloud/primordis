/**
 * 真实网页检索通道（智谱 Web Search API）。
 *
 * 这是独立检索接口：POST /api/paas/v4/web_search，直接返回搜索结果（标题 / 链接 / 摘要 / 时间），
 * 不依赖大模型「是否决定联网」，因此可复现、可测试。
 *
 * 引擎选择（实测 2026-11-13）：
 *   - search_pro_sogou / search_pro_jina：出海检索能返回企业官网域名（.de / .com）
 *   - search_pro_baidu / search_pro_sogou：国内检索能返回餐饮/制造企业官网
 *   - search_std：覆盖面广但内容站多，用作兜底
 */

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  media: string;
  date: string;
  engine: string;
}

export interface SearchOptions {
  engines?: string[];
  count?: number;
  timeoutMs?: number;
  apiKey?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

export interface SearchResult {
  hits: SearchHit[];
  errors: string[];
}

interface RawSearchItem {
  title?: unknown;
  link?: unknown;
  content?: unknown;
  media?: unknown;
  publish_date?: unknown;
}

const DEFAULT_ENDPOINT = "https://open.bigmodel.cn/api/paas/v4/web_search";
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
const cache = new Map<string, { at: number; hits: SearchHit[] }>();
/** 余额不足/限流的引擎临时下线，避免每个查询都重复失败 */
const disabledEngines = new Map<string, number>();
const ENGINE_COOLDOWN_MS = 10 * 60 * 1000;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** 把接口返回的 search_result 数组转成统一命中结构；导出以便单测 */
export function parseSearchResponse(payload: unknown, engine: string): SearchHit[] {
  const data = payload as { search_result?: unknown; error?: unknown } | null;
  if (!data || !Array.isArray(data.search_result)) return [];
  return data.search_result
    .map((item) => {
      const raw = (item ?? {}) as RawSearchItem;
      return {
        title: str(raw.title).trim(),
        url: str(raw.link).trim(),
        snippet: str(raw.content).trim(),
        media: str(raw.media).trim(),
        date: normalizeDate(str(raw.publish_date)),
        engine,
      };
    })
    .filter((hit) => hit.url.startsWith("http") && (hit.title.length > 0 || hit.snippet.length > 0));
}

/** 搜索接口的日期格式不统一：2026-11-11 / 2026/11/02 / 2026年6月24日 */
export function normalizeDate(value: string): string {
  const text = value.trim();
  if (!text) return "";
  const iso = text.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString().slice(0, 10) : "";
}

async function searchEngine(
  query: string,
  engine: string,
  options: SearchOptions,
): Promise<SearchHit[]> {
  const apiKey = options.apiKey ?? "";
  if (!apiKey) throw new Error("未配置检索 API Key");
  const fetchImpl = options.fetchImpl ?? fetch;
  const body = JSON.stringify({ search_query: query, search_engine: engine, count: options.count ?? 10 });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetchImpl(options.endpoint ?? DEFAULT_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        accept: "application/json",
      },
      body,
      signal: AbortSignal.timeout(options.timeoutMs ?? 25_000),
    });
    if (res.ok) {
      const json = (await res.json()) as unknown;
      return parseSearchResponse(json, engine);
    }
    const text = await res.text().catch(() => "");
    // 429/5xx 重试一次；4xx（鉴权、参数）不重试
    if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      continue;
    }
    throw new Error(`${engine} 检索失败：HTTP ${res.status} ${text.slice(0, 160)}`);
  }
  return [];
}

/** 多引擎并发检索并合并；单引擎失败不影响其它引擎，错误一并返回用于告警 */
export async function webSearch(query: string, options: SearchOptions = {}): Promise<SearchResult> {
  const requested = options.engines && options.engines.length > 0 ? options.engines : ["search_std"];
  const now = Date.now();
  for (const [engine, until] of disabledEngines) {
    if (until <= now) disabledEngines.delete(engine);
  }
  const available = requested.filter((engine) => !disabledEngines.has(engine));
  const engines = available.length > 0 ? available : requested;
  const cacheKey = `${engines.join("+")}|${options.count ?? 10}|${query}`;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { hits: cached.hits, errors: [] };
  }

  const errors: string[] = [];
  const settled = await Promise.all(
    engines.map(async (engine) => {
      try {
        return await searchEngine(query, engine, options);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/429|余额不足|无可用资源包|quota|rate limit/i.test(message)) {
          disabledEngines.set(engine, Date.now() + ENGINE_COOLDOWN_MS);
        }
        errors.push(message);
        return [] as SearchHit[];
      }
    }),
  );

  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const list of settled) {
    for (const hit of list) {
      const key = hit.url.replace(/[#?].*$/, "").replace(/\/+$/, "").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push(hit);
    }
  }

  if (hits.length > 0) {
    cache.set(cacheKey, { at: Date.now(), hits });
    if (cache.size > CACHE_MAX) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) cache.delete(oldest[0]);
    }
  }

  return { hits, errors };
}
