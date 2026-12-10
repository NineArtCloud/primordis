/**
 * 官网核验与公开信息抽取：把检索命中的域名变成「可解释的企业」。
 *
 * 只用企业官网公开页面（首页 + 联系/关于/Impressum 页），不调用任何付费补全服务。
 * 所有失败都返回结构化结果，不抛异常——调用方据此决定是否保留该企业。
 */

export interface PageFetch {
  ok: boolean;
  url: string;
  status: number;
  contentType: string;
  html: string;
  error: string;
}

export interface SiteProfile {
  host: string;
  url: string;
  ok: boolean;
  title: string;
  description: string;
  siteName: string;
  lang: string;
  text: string;
  emails: string[];
  phones: string[];
  pages: string[];
  error: string;
}

export interface SiteOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  userAgent?: string;
  /** 最多再抓几个联系/关于页 */
  contactPages?: number;
}

/** 搜索结果里大量内容站/招聘站/电商站，必须在域名词表里剔除 */
const BLOCKED_HOSTS = new Set<string>([
  // 搜索引擎/百科/问答
  "baike.baidu.com", "zhidao.baidu.com", "baidu.com", "wikipedia.org", "wikiwand.com",
  "zhihu.com", "zhihu.com", "so.com", "sogou.com", "bing.com", "google.com",
  // 内容站/文库/资讯
  "doczj.com", "doc88.com", "docin.com", "book118.com", "renrendoc.com", "mayiwenku.com",
  "wenku.baidu.com", "m.book118.com", "max.book118.com", "11467.com", "cnblogs.com",
  "csdn.net", "jianshu.com", "sohu.com", "sina.com.cn", "sina.cn", "163.com", "qq.com",
  "toutiao.com", "thepaper.cn", "ifeng.com", "huanqiu.com", "people.com.cn",
  "xinhuanet.com", "chinadaily.com.cn", "gmw.cn", "ce.cn", "yicai.com", "caixin.com",
  "stcn.com", "21jingji.com", "jiemian.com", "eastmoney.com", "cls.cn", "cctv.com",
  "cnr.cn", "cnautonews.com", "ithome.com", "autohome.com.cn", "d1ev.com", "gasgoo.com",
  "reuters.com", "bloomberg.com", "cnbc.com", "ft.com", "nytimes.com", "wsj.com",
  "autonews.com", "automotive-news.com", "wardsauto.com", "wardsauto.com",
  // 内容农场/榜单/黄页
  "shouye-wang.com", "jingshangbao.cn", "waimaoribao.com", "de1919.com", "dy1905.net",
  "cnpp.cn", "designclub.com.cn", "kywh.com.cn", "chinacapac.com", "52wmb.com",
  "industrystock.cn", "industrystock.de", "europages.com", "europages.cn", "kompass.com",
  "alibaba.com", "1688.com", "made-in-china.com", "globalsources.com", "tradekey.com",
  "indiamart.com", "amazon.com", "amazon.de", "ebay.com", "etsy.com", "tmall.com",
  "taobao.com", "jd.com", "pinduoduo.com", "dianping.com", "meituan.com", "ctrip.com",
  "you.ctrip.com", "tripadvisor.com", "tripadvisor.cn", "mafengwo.cn",
  // B2B 平台/企业名录（不是目标企业官网）
  "jdzj.com", "lxzj.com", "hc360.com", "makepolo.com", "b2b168.com", "qy6.com",
  "cnal.com", "gongye360.com", "china.cn", "cn.china.cn", "b2b.baidu.com",
  "northdata.de", "unternehmensregister.de", "wer-zu-wem.de", "firmenwissen.de",
  "creditreform.de", "moneyhouse.ch", "dnb.com", "bizapedia.com", "opencorporates.com",
  // 企业数据聚合/融资数据库（AI 生成的档案页，不能当公开信号）
  "alion.io", "bouncewatch.com", "crunchbase.com", "pitchbook.com", "zoominfo.com",
  "apollo.io", "rocketreach.co", "leadiq.com", "signalhire.com", "owler.com",
  "tracxn.com", "growjo.com", "similarweb.com", "comparably.com", "theorg.com",
  "qcc.com", "tianyancha.com", "qichamao.com", "aiqicha.baidu.com", "kanzhun.com",
  "quanzhi.com", "qianlima.com", "vzkoo.com", "referralrecruits.com", "chinabidding.cn",
  "lieju.com", "qizhidao.com", "58.com", "ganji.com", "baixing.com", "huangye.baidu.com",
  // 招标/新闻聚合
  "bidsfactory.com", "sightsinplus.com", "builtin.com", "tendersinfo.com", "globaltenders.com",
  "biddetail.com", "tenderdetail.com",
  // 招聘/职场
  "51job.com", "zhaopin.com", "liepin.com", "zhipin.com", "job5156.com", "jobui.com",
  "hbggzp.cn", "directhr.cn", "indeed.com", "glassdoor.com", "stepstone.de", "monster.com", "linkedin.com",
  "xing.com", "dianzhang.zhipin.com", "jobs.51job.com", "job1001.com",
  // 社交/视频
  "weibo.com", "weixin.qq.com", "mp.weixin.qq.com", "facebook.com", "instagram.com",
  "twitter.com", "x.com", "youtube.com", "tiktok.com", "pinterest.com", "reddit.com",
  // 政府/学校/组织
  "gov.cn", "gov", "edu.cn", "edu", "mil", "org.cn", "ac.cn",
  // 字典/百科类
  "iciba.com", "cambridge.org", "merriam-webster.com", "britannica.com", "youdao.com",
  "dict.cn", "thefreedictionary.com", "wordreference.com", "collinsdictionary.com",
  // 域名停放/建站
  "sedo.com", "dan.com", "afternic.com", "hugedomains.com", "godaddy.com", "namecheap.com",
]);

const PARKED_PATTERN =
  /domain (is )?for sale|buy this domain|this domain is available|parked domain|domain parking|hugedomains|afternic|sedo\.com/i;

const PLACEHOLDER_PATTERN =
  /welcome to nginx|apache2? (ubuntu )?default page|it works!|网站建设中|页面建设中|coming soon|under construction|404 not found|page not found/i;

/** 从 URL 或域名里取出可比较的 host；去掉 www.，拒绝 IP 与非法 host */
export function normalizeHost(input: string): string | null {
  let raw = input.trim();
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    let host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (host.startsWith("www.")) host = host.slice(4);
    if (!host.includes(".")) return null;
    if (/^\d+(\.\d+){3}$/.test(host)) return null;
    if (!/^[a-z0-9.-]+$/.test(host)) return null;
    return host;
  } catch {
    return null;
  }
}

export function isBlockedHost(host: string): boolean {
  if (!host) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  // 政府/学校站（含 .gov.cn、.gov.uk、ppra.gov.pk 这类多级后缀）
  if (/(^|\.)gov\./.test(host) || host.endsWith(".gov") || /(^|\.)edu\./.test(host) || host.endsWith(".edu")) {
    return true;
  }
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", euro: "€", copy: "©",
  reg: "®", trade: "™", middot: "·", times: "×", laquo: "«", raquo: "»", deg: "°",
};

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match);
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function metaContent(html: string, key: string): string {
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:name|property)=["']${key}["']`, "i"),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]).trim();
  }
  return "";
}

export interface PageMeta {
  title: string;
  description: string;
  siteName: string;
  lang: string;
}

export function parsePageMeta(html: string): PageMeta {
  const title =
    decodeEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "")
      .replace(/\s+/g, " ")
      .trim() ||
    metaContent(html, "og:title");
  const description =
    metaContent(html, "description") || metaContent(html, "og:description") || "";
  const siteName = metaContent(html, "og:site_name");
  const lang = (html.match(/<html[^>]+lang=["']([^"']+)["']/i)?.[1] ?? "").trim();
  return {
    title: title.slice(0, 200),
    description: description.slice(0, 400),
    siteName: siteName.slice(0, 120),
    lang: lang.slice(0, 12).toLowerCase(),
  };
}

const JUNK_EMAIL = /^(noreply|no-reply|donotreply|do-not-reply|postmaster|abuse|webmaster|privacy|dpo|unsubscribe|bounce|mailer-daemon)@/i;
const PREFERRED_EMAIL = /^(info|sales|contact|hello|office|mail|enquiry|enquiries|vertrieb|einkauf|kontakt|service|business|bd|purchase|procurement|team|hi)@/i;

function emailAllowed(email: string): boolean {
  const lower = email.toLowerCase();
  const local = lower.split("@")[0] ?? "";
  if (lower.length < 6 || lower.length > 90) return false;
  if (local.length > 24) return false;
  if (/^(xx|xxx|test|your|name|email|user|admin|demo)$/i.test(local)) return false;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(lower)) return false;
  if (JUNK_EMAIL.test(lower)) return false;
  if (/clouver|sentry|analytics|tracking|newsletter/i.test(local)) return false;
  if (/@(example|domain|yourdomain|your-domain|email|test|localhost|sentry|wixpress|wordpress)\./i.test(lower)) return false;
  if (/@2x|\.(png|jpe?g|gif|webp|svg|css|js)$/i.test(lower)) return false;
  if (lower.startsWith(".") || lower.includes("..")) return false;
  return true;
}

const EMAIL_RE = /^[a-z0-9._%+-]{1,40}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,4}$/i;

export function extractEmails(html: string): string[] {
  // 大页面（2MB+ 官网）上不能用全文非锚定邮箱正则：实测会回溯到分钟级并卡死 Node。
  // 先截断，再按分隔符切 token 逐个校验；mailto: 单独提取（带 ?subject 也能取到）。
  const text = html
    .slice(0, 1_200_000)
    .replace(/\s*[[(]\s*at\s*[\])]\s*/gi, "@")
    .replace(/\s*[[(]\s*dot\s*[\])]\s*/gi, ".");
  const found = new Set<string>();

  const add = (candidate: string) => {
    const email = candidate
      .trim()
      .replace(/^mailto:/i, "")
      .replace(/%40/gi, "@")
      .replace(/^["'<]+|["'>]+$/g, "")
      .replace(/[.,;:!?]+$/, "");
    if (email && EMAIL_RE.test(email) && emailAllowed(email)) found.add(email.toLowerCase());
  };

  for (const token of text.split(/[\s<>"'`=;,|\\^]+/)) {
    if (token.length < 6 || token.length > 120 || !token.includes("@")) continue;
    add(token);
  }
  for (const match of text.matchAll(/mailto:([^"'>\s]{3,120})/gi)) {
    add((match[1] ?? "").split("?")[0] ?? "");
  }

  return [...found]
    .sort((a, b) => {
      const pa = PREFERRED_EMAIL.test(a) ? 0 : 1;
      const pb = PREFERRED_EMAIL.test(b) ? 0 : 1;
      return pa - pb || a.length - b.length;
    })
    .slice(0, 4);
}

export function extractPhones(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const phone = (match[1] ?? "").replace(/[^\d+]/g, "").trim();
    if (phone.replace(/\D/g, "").length >= 6) found.add(phone);
  }
  for (const match of html.matchAll(/(?:\+|00)\d[\d\s().-]{7,18}\d/g)) {
    const phone = (match[0] ?? "").replace(/\s+/g, " ").trim();
    if (phone.replace(/\D/g, "").length >= 7) found.add(phone);
  }
  return [...found].slice(0, 2);
}

function decodeBody(buffer: ArrayBuffer, contentType: string): string {
  const bytes = new Uint8Array(buffer);
  const head = new TextDecoder("utf-8").decode(bytes.slice(0, 4096));
  const metaCharset = head.match(/charset=["']?([\w-]+)/i)?.[1];
  const headerCharset = contentType.match(/charset=([\w-]+)/i)?.[1];
  let charset = (headerCharset ?? metaCharset ?? "utf-8").toLowerCase();
  if (charset === "gb2312" || charset === "gbk") charset = "gb18030";
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

export async function fetchPage(url: string, options: SiteOptions = {}): Promise<PageFetch> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 12_000;
  const controller = new AbortController();
  const work = (async (): Promise<PageFetch> => {
    const res = await fetchImpl(url, {
      redirect: "follow",
      headers: {
        "user-agent": options.userAgent ?? "Mozilla/5.0 (compatible; WhaleSeekBot/1.0)",
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
        "accept-language": "zh-CN,zh;q=0.9,en;q=0.8,de;q=0.7",
      },
      signal: controller.signal,
    });
    const contentType = res.headers.get("content-type") ?? "";
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      return { ok: false, url: res.url || url, status: res.status, contentType, html: "", error: `HTTP ${res.status}` };
    }
    const buffer = await res.arrayBuffer();
    const bytes = buffer.byteLength > (options.maxBytes ?? 900_000) ? buffer.slice(0, options.maxBytes ?? 900_000) : buffer;
    return {
      ok: true,
      url: res.url || url,
      status: res.status,
      contentType,
      html: decodeBody(bytes, contentType),
      error: "",
    };
  })();

  // 硬超时：即使底层 DNS/连接卡住（abort 不一定能取消），也不让任务无限等待
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<PageFetch>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve({ ok: false, url, status: 0, contentType: "", html: "", error: `timeout ${timeoutMs}ms` });
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } catch (error) {
    return {
      ok: false,
      url,
      status: 0,
      contentType: "",
      html: "",
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (timer) clearTimeout(timer);
    // 超时后底层请求仍可能继续，挂个兜底 catch，避免未处理的 rejection
    work.catch(() => {});
  }
}

function resolveSameSite(href: string, base: string, host: string): string | null {
  try {
    const url = new URL(href, base);
    if (!/^https?:$/.test(url.protocol)) return null;
    const target = normalizeHost(url.hostname);
    if (!target) return null;
    if (target !== host && !target.endsWith(`.${host}`) && !host.endsWith(`.${target}`)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const CONTACT_WORDS = /contact|kontakt|impressum|about|联系|关于|获取报价|询价|contacto|contatti|contactez|お問い合わせ|support/i;

/** 首页里的联系/关于链接 + 按国别常见的固定路径 */
export function contactCandidates(html: string, baseUrl: string, host: string): string[] {
  const urls = new Set<string>();
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,160}?)<\/a>/gi)) {
    const href = match[1] ?? "";
    const label = htmlToText(match[2] ?? "");
    if (!CONTACT_WORDS.test(`${href} ${label}`)) continue;
    const resolved = resolveSameSite(href, baseUrl, host);
    if (resolved) urls.add(resolved);
  }
  const paths = host.endsWith(".de") || host.endsWith(".at") || host.endsWith(".ch")
    ? ["/impressum", "/kontakt", "/contact"]
    : host.endsWith(".cn")
      ? ["/contact", "/about", "/lianxi"]
      : ["/contact", "/contact-us", "/about-us"];
  for (const path of paths) {
    const resolved = resolveSameSite(path, baseUrl, host);
    if (resolved) urls.add(resolved);
  }
  return [...urls].slice(0, 6);
}

/** 抓首页 + 少量联系页，汇总公开邮箱/电话 */
export async function loadSite(host: string, options: SiteOptions = {}): Promise<SiteProfile> {
  const empty: SiteProfile = {
    host, url: `https://${host}`, ok: false, title: "", description: "", siteName: "", lang: "",
    text: "", emails: [], phones: [], pages: [], error: "",
  };
  const first = await fetchPage(`https://${host}`, options);
  const page = first.ok ? first : await fetchPage(`http://${host}`, options);
  if (!page.ok) return { ...empty, error: page.error || `HTTP ${page.status}`, pages: [page.url] };

  const finalHost = normalizeHost(page.url) ?? host;
  if (isBlockedHost(finalHost)) {
    return { ...empty, error: `跳转到非企业站点：${finalHost}`, pages: [page.url] };
  }

  const meta = parsePageMeta(page.html);
  const text = htmlToText(page.html).slice(0, 20_000);
  if (PARKED_PATTERN.test(`${meta.title} ${text.slice(0, 500)}`)) {
    return { ...empty, title: meta.title, error: "域名停放/待售页面", pages: [page.url] };
  }
  if (PLACEHOLDER_PATTERN.test(`${meta.title} ${text.slice(0, 300)}`)) {
    return { ...empty, title: meta.title, error: "占位页/默认页", pages: [page.url] };
  }

  const pages = [page.url];
  let html = page.html;
  let emails = extractEmails(html);
  let phones = extractPhones(html);

  const wanted = Math.max(0, options.contactPages ?? 2);
  if (wanted > 0 && emails.length === 0) {
    const candidates = contactCandidates(html, page.url, finalHost).slice(0, wanted);
    for (const candidate of candidates) {
      const sub = await fetchPage(candidate, options);
      pages.push(sub.url);
      if (!sub.ok) continue;
      html += `\n${sub.html}`;
      emails = [...new Set([...emails, ...extractEmails(sub.html)])].slice(0, 4);
      if (phones.length === 0) phones = extractPhones(sub.html);
    }
  }

  return {
    host,
    url: page.url,
    ok: true,
    title: meta.title,
    description: meta.description,
    siteName: meta.siteName,
    lang: meta.lang,
    text,
    emails,
    phones,
    pages,
    error: "",
  };
}
