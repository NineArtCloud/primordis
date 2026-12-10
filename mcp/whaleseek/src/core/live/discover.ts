/**
 * live 模式主流程：真实网页检索 → 域名清洗 → 官网核验 → 公开信号/邮箱 → 线索评分。
 *
 * 设计原则（对应 docs/产品问题清单.md P0-1）：
 *   1. 不把内置演示企业伪装成真实客户；
 *   2. 每条线索都能追到公开网页：官网域名必须真实可访问，信号带来源链接；
 *   3. 拿不到就如实标注（「未检索到公开采购信号」「邮箱未验证可达性」），不编造。
 */

import { config } from "../../config.js";
import { CATEGORY_BY_ID } from "../../data/categories.js";
import { seedOf } from "../../lib/hash.js";
import { clamp, truncate } from "../../lib/text.js";
import type {
  CategoryProfile,
  ContactView,
  FindCustomersInput,
  Lead,
  ScoreView,
  SignalType,
  SignalView,
  Task,
  TaskStatus,
} from "../../types.js";
import { buildEmailDraft, resolveEmailLanguage } from "../email.js";
import { extractTokens, productShort } from "../plan.js";
import { sortLeads } from "../prospect.js";
import { webSearch, type SearchHit } from "./search.js";
import { isBlockedHost, loadSite, normalizeHost, type SiteProfile } from "./site.js";

export interface LiveDeps {
  search?: typeof webSearch;
  loadSite?: typeof loadSite;
  now?: () => Date;
}

export interface LiveUpdate {
  (status: TaskStatus, percent: number, stageIndex: number, message: string): void;
}

export interface LiveResult {
  leads: Lead[];
  filteredOut: number;
  warnings: string[];
  stats: {
    queries: number;
    hits: number;
    candidateDomains: number;
    verifiedSites: number;
    signals: number;
  };
}

interface Candidate {
  host: string;
  hits: SearchHit[];
  score: number;
  country: (typeof COUNTRY_BY_TLD)[string] | null;
}

interface VerifiedCompany extends Candidate {
  profile: SiteProfile;
  match: number;
}

const SIGNAL_WEIGHT: Record<SignalType, number> = {
  procurement: 36,
  expansion: 30,
  funding: 24,
  hiring: 20,
  tech_stack: 16,
  post: 10,
};

const TRIGGERS: Array<{ type: SignalType; pattern: RegExp }> = [
  { type: "procurement", pattern: /招标|中标|询价|采购公告|采购意向|tender|procurement|request for (proposal|quotation)|rfp\b|rfq\b/i },
  { type: "expansion", pattern: /扩产|扩建|新厂|新工厂|新基地|投产|产能|增资扩产|expansion|expand|new (plant|factory)|capacity (increase|expansion)/i },
  { type: "funding", pattern: /融资|投资|注资|募资|funding|raised|investment|invest(ed|ment)?\b|finanzierung/i },
  { type: "hiring", pattern: /招聘|扩招|招工|急招|hiring|recruit|stellenangebot|job (opening|fair)|careers?\b/i },
  { type: "tech_stack", pattern: /数字化|系统升级|erp\b|mes\b|智能工厂|digitali[sz]ation|automation upgrade/i },
];

const COUNTRY_BY_TLD: Record<string, { country: string; code: string; region: string; language: string }> = {
  de: { country: "德国", code: "DE", region: "欧洲", language: "de" },
  at: { country: "奥地利", code: "AT", region: "欧洲", language: "de" },
  ch: { country: "瑞士", code: "CH", region: "欧洲", language: "de" },
  fr: { country: "法国", code: "FR", region: "欧洲", language: "fr" },
  it: { country: "意大利", code: "IT", region: "欧洲", language: "it" },
  es: { country: "西班牙", code: "ES", region: "欧洲", language: "es" },
  nl: { country: "荷兰", code: "NL", region: "欧洲", language: "nl" },
  se: { country: "瑞典", code: "SE", region: "欧洲", language: "en" },
  pl: { country: "波兰", code: "PL", region: "欧洲", language: "en" },
  cz: { country: "捷克", code: "CZ", region: "欧洲", language: "en" },
  uk: { country: "英国", code: "GB", region: "欧洲", language: "en" },
  us: { country: "美国", code: "US", region: "北美", language: "en" },
  ca: { country: "加拿大", code: "CA", region: "北美", language: "en" },
  mx: { country: "墨西哥", code: "MX", region: "拉美", language: "es" },
  br: { country: "巴西", code: "BR", region: "拉美", language: "en" },
  ar: { country: "阿根廷", code: "AR", region: "拉美", language: "es" },
  jp: { country: "日本", code: "JP", region: "亚太", language: "ja" },
  kr: { country: "韩国", code: "KR", region: "亚太", language: "en" },
  sg: { country: "新加坡", code: "SG", region: "亚太", language: "en" },
  au: { country: "澳大利亚", code: "AU", region: "亚太", language: "en" },
  tw: { country: "中国台湾", code: "TW", region: "亚太", language: "zh" },
  cn: { country: "中国", code: "CN", region: "中国", language: "zh" },
  in: { country: "印度", code: "IN", region: "南亚", language: "en" },
  vn: { country: "越南", code: "VN", region: "东南亚", language: "en" },
  th: { country: "泰国", code: "TH", region: "东南亚", language: "en" },
  ae: { country: "阿联酋", code: "AE", region: "中东", language: "en" },
  sa: { country: "沙特阿拉伯", code: "SA", region: "中东", language: "en" },
  il: { country: "以色列", code: "IL", region: "中东", language: "en" },
};

const MULTI_SUFFIXES = ["co.uk", "com.cn", "com.au", "co.jp", "com.br", "co.kr", "com.sg", "com.mx", "com.tr", "co.in", "co.za"];

/** 通用域名（.com/.net）没有国别信息时，用标题/摘要里的国名兜底（只认明确出现的） */
const COUNTRY_EVIDENCE: Array<{ code: string; pattern: RegExp }> = [
  { code: "DE", pattern: /德国|germany|deutschland/i },
  { code: "AT", pattern: /奥地利|austria|österreich/i },
  { code: "CH", pattern: /瑞士|switzerland|schweiz/i },
  { code: "FR", pattern: /法国|france/i },
  { code: "GB", pattern: /英国|united kingdom|\buk\b|england/i },
  { code: "IT", pattern: /意大利|italy|italia/i },
  { code: "ES", pattern: /西班牙|spain|españa/i },
  { code: "NL", pattern: /荷兰|netherlands|nederland/i },
  { code: "SE", pattern: /瑞典|sweden/i },
  { code: "PL", pattern: /波兰|poland/i },
  { code: "CZ", pattern: /捷克|czech/i },
  { code: "US", pattern: /美国|united states|\busa\b|\bu\.s\./i },
  { code: "CA", pattern: /加拿大|canada/i },
  { code: "MX", pattern: /墨西哥|mexico/i },
  { code: "BR", pattern: /巴西|brazil/i },
  { code: "JP", pattern: /日本|japan/i },
  { code: "KR", pattern: /韩国|korea/i },
  { code: "SG", pattern: /新加坡|singapore/i },
  { code: "AU", pattern: /澳大利亚|australia/i },
  { code: "IN", pattern: /印度|india/i },
  { code: "VN", pattern: /越南|vietnam/i },
  { code: "TH", pattern: /泰国|thailand/i },
  { code: "AE", pattern: /阿联酋|uae|dubai/i },
  { code: "SA", pattern: /沙特|saudi/i },
  { code: "IL", pattern: /以色列|israel/i },
  { code: "CN", pattern: /中国|china|mainland/i },
];

function countryFromEvidence(text: string, preferredCode: string | null): (typeof COUNTRY_BY_TLD)[string] | null {
  const matched = COUNTRY_EVIDENCE.filter((entry) => entry.pattern.test(text));
  if (matched.length === 0) return null;
  const preferred = preferredCode ? matched.find((entry) => entry.code === preferredCode) : null;
  const code = (preferred ?? matched[0]!).code;
  return Object.values(COUNTRY_BY_TLD).find((item) => item.code === code) ?? null;
}

function countryFromHost(host: string): (typeof COUNTRY_BY_TLD)[string] | null {
  const lower = host.toLowerCase();
  const multi = MULTI_SUFFIXES.find((suffix) => lower.endsWith(`.${suffix}`));
  const tld = multi ? multi.split(".").pop()! : lower.split(".").pop()!;
  return COUNTRY_BY_TLD[tld] ?? (multi ? COUNTRY_BY_TLD[multi.split(".").pop()!] ?? null : null);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasKeyword(text: string, keyword: string): boolean {
  if (!keyword) return false;
  if (/[\u4e00-\u9fa5]/.test(keyword)) return text.includes(keyword);
  if (keyword.length < 3) return false;
  return new RegExp(`\\b${escapeRegExp(keyword)}\\b`, "i").test(text);
}

export function matchKeywords(text: string, keywords: string[]): number {
  let count = 0;
  for (const keyword of keywords) {
    if (hasKeyword(text, keyword)) count += 1;
  }
  return count;
}

function keywordList(category: CategoryProfile, input: FindCustomersInput): string[] {
  const tokens = extractTokens(input.what_you_sell);
  const raw = [
    ...category.industries,
    category.label_zh,
    category.label_en,
    ...category.keywords_zh,
    ...category.keywords_en,
    ...tokens.zh,
    ...tokens.en,
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const keyword = item.trim();
    if (keyword.length < 2 || keyword.length > 24) continue;
    if (seen.has(keyword.toLowerCase())) continue;
    seen.add(keyword.toLowerCase());
    out.push(keyword);
    if (out.length >= 32) break;
  }
  return out;
}

/** 用户句子里明确提到的下游行业优先（“给德国汽车零部件厂供应轴承”→ 汽车零部件，而不是品类默认的工业自动化） */
export function targetIndustry(category: CategoryProfile, whatYouSell: string): string {
  for (const industry of category.industries) {
    if (whatYouSell.includes(industry)) return industry;
  }
  return category.industries[0] ?? category.label_zh;
}

export function buildLiveQueries(
  input: FindCustomersInput,
  category: CategoryProfile,
  regions: string[],
  zh: boolean,
): string[] {
  const region = regions.find((item) => item && !/全球|worldwide|global/i.test(item)) ?? (zh ? "全球" : "global");
  const industryZh = targetIndustry(category, input.what_you_sell);
  const industryEn = category.label_en;
  const product = productShort(input.what_you_sell);
  const queryList = zh
    ? [
        `${region} ${industryZh} 公司 官网`,
        `${industryEn} companies ${region} official website`,
        `${product} ${region} 供应商 厂家 联系方式`,
      ]
    : [
        `${industryEn} companies ${region} official website`,
        `${region} ${industryZh} company official site`,
        `${product} suppliers ${region} contact`,
      ];
  const seen = new Set<string>();
  return queryList
    .map((query) => query.replace(/\s+/g, " ").trim())
    .filter((query) => {
      if (query.length < 6 || seen.has(query)) return false;
      seen.add(query);
      return true;
    })
    .slice(0, 3);
}

/** 从域名推品牌名：拿不到企业名时的兜底，比“Press Information/首页”这类标题可靠 */
export function brandFromHost(host: string): string {
  const root = (host.split(".")[0] ?? host).replace(/^www$/i, "");
  if (!root) return host;
  if (root.length <= 4) return root.toUpperCase();
  return root
    .replace(/[-_]+/g, " ")
    .replace(/\b[a-z]/g, (char) => char.toUpperCase())
    .trim();
}

const GENERIC_TITLE = /^(总部|地址|关于|新闻|产品|解决方案|服务|首页|主页|官网|press|news|products?|solutions?|services?|welcome|home|search|jobs?|careers?|contact|imprint|impressum)\b/i;

/** 从搜索标题里尽量抽出企业名；抽不到时退回域名 */
export function cleanCompanyName(title: string, siteName: string, host: string, siteTitle = ""): string {
  const candidates = [siteName, title, siteTitle]
    .map((item) =>
      item
        .trim()
        .replace(/^(首页|主页|官方网站|官网|公司简介|关于我们|关于|集团简介|Home|Welcome)\s*[-–—:：]?\s*/i, ""),
    )
    .filter(Boolean)
    .filter((item) => !/^(关于我们|关于|首页|主页|官网|官方网站|联系我们|contact|home|welcome)$/i.test(item));
  const legal = /([\u4e00-\u9fa5A-Za-z0-9（）()&.,'\-·\s]{2,44}?(?:股份有限公司|有限责任公司|有限公司|集团|GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|S\.A\.|B\.V\.|PLC))/i;
  for (const text of candidates) {
    const match = text.match(legal);
    if (match?.[1]) {
      const name = match[1].replace(/\s+/g, " ").trim();
      if (name.length >= 3) return truncate(name, 60);
    }
  }

  // 标题里的品牌片段：2–4 个词、首字母大写、不含 for/in/the 这类连接词，才当企业名
  for (const text of candidates) {
    const segments = text
      .split(/\s*[|｜·•]\s*|\s+[-–—]\s+/)
      .map((segment) => segment.replace(/\s{2,}.*$/, "").replace(/\s*(官方网站|官网|官方網站|Official Site|Home)$/i, "").trim())
      .filter(Boolean);
    for (const segment of segments) {
      if (segment.length < 3 || segment.length > 60) continue;
      if (GENERIC_TITLE.test(segment)) continue;
      if (/www\.|\.(com|cn|de|net|org)\b|…|\.\.\.$/.test(segment)) continue;
      const words = segment.split(/\s+/);
      const connector = /\b(für|for|in|of|the|and|mit|und|der|die|das|your|our|we|a|an|to|on|at)\b/i.test(segment);
      const looksLikeName =
        words.length >= 2 &&
        words.length <= 4 &&
        words.every((word) => /^[A-Z0-9ÄÖÜ]/.test(word)) &&
        !connector;
      if (looksLikeName) return truncate(segment, 60);
    }
  }

  // 中文标题没有公司后缀时（如“中国卤味周黑鸭”），只要主体是中文就比域名拼音更像企业名
  for (const text of [title, siteTitle]) {
    if (!/[\u4e00-\u9fa5]/.test(text)) continue;
    const segment = text
      .split(/\s*[|｜·•]\s*|\s+[-–—]\s+/)[0]
      ?.replace(/\s{2,}.*$/, "")
      .replace(/\s*(官方网站|官网|官方網站|Official Site)$/i, "")
      .trim();
    if (!segment || segment.length > 24 || !/[\u4e00-\u9fa5]/.test(segment)) continue;
    if (GENERIC_TITLE.test(segment) || /官网|首页|主页/.test(segment)) continue;
    return truncate(segment, 60);
  }

  return brandFromHost(host);
}

function contactLabel(local: string, zh: boolean): { name: string; label: string; seniority: ContactView["seniority"] } {
  const generic: Record<string, [string, string]> = {
    info: ["信息咨询", "General enquiries"],
    sales: ["销售团队", "Sales team"],
    contact: ["商务联系", "Business contact"],
    hello: ["商务联系", "Business contact"],
    office: ["公司办公室", "Office"],
    vertrieb: ["销售团队", "Sales team"],
    einkauf: ["采购部", "Procurement"],
    purchase: ["采购部", "Procurement"],
    procurement: ["采购部", "Procurement"],
    kontakt: ["商务联系", "Business contact"],
    service: ["客户服务", "Customer service"],
    business: ["商务合作", "Business development"],
    bd: ["商务合作", "Business development"],
    enquiry: ["业务咨询", "Enquiries"],
    enquiries: ["业务咨询", "Enquiries"],
    team: ["业务团队", "Business team"],
    mail: ["商务联系", "Business contact"],
    hi: ["商务联系", "Business contact"],
  };
  const mapped = generic[local];
  if (mapped) return { name: zh ? mapped[0] : mapped[1], label: zh ? "公开邮箱联系人" : "Public mailbox", seniority: "gatekeeper" };
  const pretty = local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
  return { name: pretty || local, label: zh ? "公开邮箱联系人" : "Public contact", seniority: "gatekeeper" };
}

function contactsFor(
  profile: SiteProfile,
  info: (typeof COUNTRY_BY_TLD)[string] | null,
  input: FindCustomersInput,
  zh: boolean,
): ContactView[] {
  const wantsEmail = input.contact_channels.includes("email");
  const wantsPhone = input.contact_channels.includes("phone");
  const language = info?.language ?? (["de", "fr", "es", "ja", "zh"].includes(profile.lang.split("-")[0] ?? "") ? profile.lang.split("-")[0]! : "en");
  const contacts: ContactView[] = [];

  if (wantsEmail) {
    for (const email of profile.emails.slice(0, 3)) {
      const local = email.split("@")[0] ?? "";
      const { name, label, seniority } = contactLabel(local, zh);
      contacts.push({
        name,
        title: label,
        title_zh: label,
        seniority,
        email,
        email_status: "unverified",
        linkedin: null,
        phone: null,
        language,
        source: profile.url,
      });
    }
  }

  if (wantsPhone && profile.phones.length > 0) {
    const phone = profile.phones[0]!;
    if (contacts.length > 0) contacts[0]!.phone = phone;
    else
      contacts.push({
        name: zh ? "企业总机" : "Main line",
        title: zh ? "公开电话" : "Public phone",
        title_zh: "公开电话",
        seniority: "gatekeeper",
        email: null,
        email_status: "missing",
        linkedin: null,
        phone,
        language,
        source: profile.url,
      });
  }

  return contacts;
}

function recencyFactor(days: number): number {
  if (days <= 14) return 1;
  if (days <= 30) return 0.88;
  if (days <= 60) return 0.7;
  return 0.5;
}

function daysSince(date: string, now: Date): number {
  const parsed = Date.parse(date);
  if (!Number.isFinite(parsed)) return 45;
  return Math.max(0, Math.round((now.getTime() - parsed) / 86_400_000));
}

export function scoreLiveLead(input: {
  match: number;
  signals: SignalView[];
  contacts: ContactView[];
  regionMatched: boolean;
  now: Date;
}): ScoreView {
  const hasEmail = input.contacts.some((contact) => contact.email);
  const hasPhone = input.contacts.some((contact) => contact.phone);
  const fit = clamp(
    40 + Math.min(24, input.match * 4) + (input.regionMatched ? 10 : 0) + (hasEmail ? 6 : 0) + (hasPhone ? 2 : 0),
    30,
    95,
  );
  const strongest = input.signals.reduce(
    (max, signal) => Math.max(max, signal.weight * recencyFactor(daysSince(signal.date, input.now))),
    0,
  );
  const intent = clamp(
    Math.round(strongest * 1.35 + input.signals.length * 8 + (hasEmail ? 8 : 0) + (input.signals.length === 0 ? 0 : 4)),
    5,
    98,
  );
  const total = Math.round(intent * 0.65 + fit * 0.35);
  const grade: ScoreView["grade"] = total >= 75 ? "A" : total >= 55 ? "B" : "C";
  return { intent, fit, total, grade };
}

function classifySignal(text: string): { type: SignalType; weight: number } | null {
  for (const trigger of TRIGGERS) {
    if (trigger.pattern.test(text)) return { type: trigger.type, weight: SIGNAL_WEIGHT[trigger.type] };
  }
  return null;
}

const GENERIC_NAME_KEYS = new Set([
  "餐饮", "管理", "有限", "公司", "集团", "供应", "品牌", "连锁", "食品", "实业", "贸易",
  "科技", "中国", "武汉", "湖北", "北京", "上海", "广东", "深圳", "广州", "杭州", "成都",
  "南京", "天津", "重庆", "苏州", "长沙", "郑州", "西安", "青岛", "宁波", "佛山", "东莞",
  "国际", "发展", "控股", "投资", "服务", "供应链", "文化", "网络",
]);

/** 企业名里的品牌主体：去掉地域前缀与公司后缀，用于检索信号 */
export function brandOf(name: string): string {
  const base = name
    .replace(/(股份有限公司|有限责任公司|有限公司|集团|公司)$/u, "")
    .replace(/\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|S\.A\.|B\.V\.|PLC)\b/gi, "")
    .trim();
  const stripped = base
    .replace(/^(中国|武汉|湖北|北京|上海|广东|深圳|广州|杭州|成都|南京|天津|重庆|苏州|无锡|长沙|郑州|西安|青岛|宁波|佛山|东莞)/u, "")
    .replace(/(餐饮管理|供应链管理|供应链|餐饮|食品|连锁|品牌|管理|实业|贸易|科技|集团|控股)$/u, "")
    .replace(/\s+(China|Germany|Deutschland|USA|Europe|Asia|中国区|中国)$/i, "")
    .trim();
  return stripped || base || name;
}

function nameKeys(name: string): string[] {
  const brand = brandOf(name);
  const keys = new Set<string>([name, brand]);
  if (/[\u4e00-\u9fa5]/.test(brand)) {
    // 中文品牌常被媒体缩写：生成 3–4 字连续片段（跳过通用词）作为匹配键
    for (const size of [3, 4]) {
      for (let index = 0; index + size <= brand.length; index += 1) {
        const key = brand.slice(index, index + size);
        if (!GENERIC_NAME_KEYS.has(key)) keys.add(key);
      }
    }
  } else {
    // 英文名不做单词级匹配（"Hitachi" 会命中 Hitachi India）；只认完整品牌/前 2–3 个词的短语
    const phrase = signalSearchName(name);
    if (phrase) keys.add(phrase);
  }
  return [...keys].filter((key) => key.length >= 2).slice(0, 32);
}

/** 德文变音（ä/ö/ü/ß）与空格写法统一：Dräxlmaier = Draexlmaier，Elring Klinger = ElringKlinger */
function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fa5]/g, "");
}

function mentionsCompany(text: string, keys: string[]): boolean {
  const normalized = normalizeForMatch(text);
  return keys.some((key) => {
    const needle = normalizeForMatch(key);
    return needle.length >= 2 && normalized.includes(needle);
  });
}

/** 用于检索信号的名称：中文取品牌主体；英文至少两个词，单词品牌不做信号检索（重名太多） */
export function signalSearchName(name: string): string {
  const brand = brandOf(name);
  if (/[\u4e00-\u9fa5]/.test(brand)) return brand;
  const words = brand.split(/\s+/).filter((word) => word.length >= 3);
  if (words.length >= 2) return words.slice(0, 3).join(" ");
  // 单词品牌只有足够长才算可区分（Draexlmaier 可以，WEISS / HQW 这种重名太多，不做信号检索）
  return brand.length >= 6 ? brand : "";
}

async function findSignals(
  company: VerifiedCompany & { name: string },
  search: typeof webSearch,
  engines: string[],
  zh: boolean,
  errors: string[],
): Promise<SignalView[]> {
  const searchName = signalSearchName(company.name);
  if (!searchName) return [];
  const keys = nameKeys(company.name);
  // 中文检索对海外企业常只返回中文转写（“德科斯米尔”），命中率低；海外企业改用英文检索式
  const countryCode = countryFromHost(company.host)?.code ?? company.country?.code ?? "";
  const useZhQuery = zh && countryCode === "CN";
  const query = useZhQuery
    ? `"${searchName}" 扩产 招聘 投资 采购 招标 2026`
    : `"${searchName}" expansion hiring investment tender 2026`;
  const result = await search(query, {
    engines,
    count: 8,
    apiKey: config.live.searchKey,
    endpoint: config.live.searchEndpoint,
    timeoutMs: config.live.searchTimeoutMs,
  });
  errors.push(...result.errors);

  const signals: SignalView[] = [];
  const seen = new Set<string>();
  const consider = (hit: SearchHit) => {
    const hitHost = normalizeHost(hit.url);
    if (!hitHost || isBlockedHost(hitHost)) return;
    const text = `${hit.title} ${hit.snippet}`;
    if (!mentionsCompany(text, keys)) return;
    const type = classifySignal(text);
    if (!type) return;
    const key = hit.url.replace(/[#?].*$/, "");
    if (seen.has(key)) return;
    seen.add(key);
    signals.push({
      type: type.type,
      title: truncate(hit.title || hit.snippet, 80),
      detail: `${truncate(hit.snippet, 160)}${hit.date ? "" : "（检索结果未标注发布日期）"}\n${hit.url}`,
      source: hit.media || normalizeHost(hit.url) || "",
      url: hit.url,
      date: hit.date,
      weight: type.weight,
    });
  };

  for (const hit of result.hits) consider(hit);
  // 检索结果没命中时，退回发现阶段命中过该企业的结果（通常只有公司简介，不含采购信号）
  if (signals.length === 0) {
    for (const hit of company.hits) {
      if (normalizeHost(hit.url) === company.host) continue;
      consider(hit);
    }
  }

  return signals
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 2);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

function pickIndustry(category: CategoryProfile, profile: SiteProfile, fallback: string): string {
  const text = `${profile.title} ${profile.description} ${profile.text.slice(0, 3000)}`;
  for (const industry of category.industries) {
    if (text.includes(industry)) return industry;
  }
  return fallback;
}

function uniqueByHost(hits: SearchHit[], keywords: string[], regionCode: string | null): Candidate[] {
  const map = new Map<string, Candidate>();
  for (const hit of hits) {
    const host = normalizeHost(hit.url);
    if (!host || isBlockedHost(host)) continue;
    const text = `${hit.title} ${hit.snippet}`;
    const keywordHit = matchKeywords(text, keywords) > 0;
    const country = countryFromHost(host);
    const regionMatch = Boolean(regionCode && country?.code === regionCode);
    const legalName = /有限公司|集团|GmbH|AG\b|Inc\.?\b|Ltd\.?\b|LLC|Corp\.?\b/.test(hit.title);
    const delta = 2 + (keywordHit ? 3 : 0) + (regionMatch ? 2 : 0) + (legalName ? 1 : 0);
    const existing = map.get(host);
    if (existing) {
      existing.hits.push(hit);
      existing.score += delta;
    } else {
      map.set(host, { host, hits: [hit], score: delta, country });
    }
  }
  return [...map.values()].sort((a, b) => b.score - a.score);
}

function regionCodeFor(regions: string[]): string | null {
  const alias: Record<string, string> = {
    德国: "DE", 法国: "FR", 英国: "GB", 美国: "US", 加拿大: "CA", 日本: "JP", 韩国: "KR",
    新加坡: "SG", 澳大利亚: "AU", 中国: "CN", 印度: "IN", 越南: "VN", 泰国: "TH",
    阿联酋: "AE", 沙特: "SA", 沙特阿拉伯: "SA", 墨西哥: "MX", 巴西: "BR", 意大利: "IT",
    西班牙: "ES", 荷兰: "NL", 瑞典: "SE", 波兰: "PL", 捷克: "CZ", 奥地利: "AT",
  };
  for (const region of regions) {
    const code = alias[region.trim()];
    if (code) return code;
  }
  return null;
}

/**
 * 跑一轮 live 获客。返回线索与告警；进度通过 update 回调实时反映到任务状态。
 * 检索通道不可用或完全没有结果时抛错（任务标 failed），绝不回退到演示数据。
 */
export async function runLiveDiscovery(
  task: Task,
  update: LiveUpdate,
  deps: LiveDeps = {},
): Promise<LiveResult> {
  const input = task.input;
  const zh = input.locale === "zh-CN";
  const plan = task.plan!;
  const category = CATEGORY_BY_ID[plan.category_id] ?? CATEGORY_BY_ID["generic"]!;
  const keywords = keywordList(category, input);
  const industry = targetIndustry(category, input.what_you_sell);
  const regions = input.regions.length > 0 ? input.regions : plan.icp.regions;
  const regionCode = regionCodeFor(regions);
  const domestic = input.market === "domestic" || regions.some((region) => /中国|国内|mainland/i.test(region));
  const engines =
    config.live.overrideEngines.length > 0
      ? config.live.overrideEngines
      : domestic
        ? config.live.enginesDomestic
        : config.live.enginesOverseas;
  const search = deps.search ?? webSearch;
  const siteLoader = deps.loadSite ?? loadSite;
  const now = deps.now ? deps.now() : new Date();
  const errors: string[] = [];

  // 1. 检索
  const queries = buildLiveQueries(input, category, regions, zh);
  if (queries.length === 0) throw new Error("无法生成检索式：请补充「我卖什么」或目标地域");

  const hits: SearchHit[] = [];
  for (let index = 0; index < queries.length; index += 1) {
    const query = queries[index]!;
    update("searching", 24 + index * 4, 2, zh
      ? `正在公开检索（${index + 1}/${queries.length}）：${query}`
      : `Searching the web (${index + 1}/${queries.length}): ${query}`);
    const result = await search(query, {
      engines,
      count: 10,
      apiKey: config.live.searchKey,
      endpoint: config.live.searchEndpoint,
      timeoutMs: config.live.searchTimeoutMs,
    });
    hits.push(...result.hits);
    errors.push(...result.errors);
  }

  if (hits.length === 0 && engines.join(",") !== "search_std") {
    const fallback = await search(queries[0]!, {
      engines: ["search_std"],
      count: 10,
      apiKey: config.live.searchKey,
      endpoint: config.live.searchEndpoint,
      timeoutMs: config.live.searchTimeoutMs,
    });
    hits.push(...fallback.hits);
    errors.push(...fallback.errors);
  }

  if (hits.length === 0) {
    throw new Error(
      zh
        ? `真实检索通道没有返回结果（引擎：${engines.join("/")}）。请稍后重试或联系管理员检查检索额度。`
        : `Live search returned no results (engines: ${engines.join("/")}). Retry later or ask an admin to check the search quota.`,
    );
  }

  // 2. 域名清洗
  const candidates = uniqueByHost(hits, keywords, regionCode);
  update("searching", 40, 2, zh
    ? `检索到 ${hits.length} 条网页结果，识别出 ${candidates.length} 个候选企业域名，开始逐家核验官网`
    : `${hits.length} results, ${candidates.length} candidate domains; verifying official sites`);

  if (candidates.length === 0) {
    const warnings = [zh
      ? "本轮检索只命中内容站/招聘站，没有可核验的企业官网。建议换一种产品描述或放宽地域后重试。"
      : "Search only returned directories/job boards, no verifiable company sites. Try a different description or wider regions."];
    return { leads: [], filteredOut: 0, warnings, stats: { queries: queries.length, hits: hits.length, candidateDomains: 0, verifiedSites: 0, signals: 0 } };
  }

  // 3. 官网核验（并发，带关键词匹配）
  const pool = candidates.slice(0, config.live.verifyLimit);
  let checked = 0;
  const verifiedRaw = await mapLimit(pool, config.live.fetchConcurrency, async (candidate) => {
    const profile = await siteLoader(candidate.host, {
      timeoutMs: config.live.pageTimeoutMs,
      maxBytes: config.live.maxPageBytes,
      userAgent: config.live.userAgent,
      contactPages: 0,
    });
    checked += 1;
    if (checked % 4 === 0) {
      update("searching", 40 + Math.min(10, Math.round((checked / pool.length) * 10)), 2, zh
        ? `已核验 ${checked}/${pool.length} 个官网`
        : `Verified ${checked}/${pool.length} sites`);
    }
    if (!profile.ok || profile.text.length < 200) return null;
    const match = matchKeywords(`${profile.title} ${profile.description} ${profile.text}`, keywords);
    if (match === 0 && candidate.hits.length < 2) return null;
    return { ...candidate, profile, match } as VerifiedCompany;
  });
  const verified = verifiedRaw.filter((item): item is VerifiedCompany => item !== null);
  update("searching", 50, 2, zh
    ? `锁定 ${verified.length} 家可核验企业（已剔除域名失效/无关站点 ${pool.length - verified.length} 个）`
    : `Locked ${verified.length} verified companies (${pool.length - verified.length} dropped)`);

  if (verified.length === 0) {
    const warnings = [zh
      ? "候选域名都能检索到，但没有一家官网通过内容校验（可能已下线或与目标行业无关）。建议调整产品描述后重试。"
      : "No candidate site passed content verification. Try a different product description."];
    return { leads: [], filteredOut: 0, warnings, stats: { queries: queries.length, hits: hits.length, candidateDomains: candidates.length, verifiedSites: 0, signals: 0 } };
  }

  // 4. 公开信号 + 联系页补全（只对排名靠前的企业做，控制调用量与耗时）
  const named = verified.map((company) => ({
    ...company,
    name: cleanCompanyName(
      company.hits[0]?.title ?? "",
      company.profile.siteName,
      company.host,
      company.profile.title,
    ),
  }));
  const signalTargets = named.slice(0, Math.min(config.live.signalLimit, Math.max(input.target_count, 4)));
  const signalMap = new Map<string, SignalView[]>();
  const profileMap = new Map<string, SiteProfile>();
  let doneSignals = 0;
  await mapLimit(signalTargets, 2, async (company) => {
    const [signals, profile] = await Promise.all([
      findSignals(company, search, engines, zh, errors),
      siteLoader(company.host, {
        timeoutMs: config.live.pageTimeoutMs,
        maxBytes: config.live.maxPageBytes,
        userAgent: config.live.userAgent,
        contactPages: 2,
      }),
    ]);
    signalMap.set(company.host, signals);
    if (profile.ok) profileMap.set(company.host, profile);
    doneSignals += 1;
    update("scoring", 60 + Math.min(12, Math.round((doneSignals / signalTargets.length) * 12)), 3, zh
      ? `正在检索公开信号：${company.name}（${doneSignals}/${signalTargets.length}）`
      : `Checking public signals: ${company.name} (${doneSignals}/${signalTargets.length})`);
  });

  // 5. 组装线索
  const leads: Lead[] = [];
  let filteredOut = 0;
  for (const company of named) {
    const signals = signalMap.get(company.host) ?? [];
    const profile = profileMap.get(company.host) ?? company.profile;
    const info =
      countryFromEvidence(
        `${company.hits[0]?.title ?? ""} ${company.hits[0]?.snippet ?? ""} ${profile.description} ${profile.text.slice(0, 1500)}`,
        regionCode,
      ) ??
      countryFromHost(company.host) ??
      company.country;
    const contacts = contactsFor(profile, info, input, zh);
    const hasEmail = contacts.some((contact) => contact.email);
    if (signals.length === 0 && !hasEmail) {
      filteredOut += 1;
      continue;
    }

    const regionMatched = Boolean(regionCode && info?.code === regionCode);
    const score = scoreLiveLead({ match: company.match, signals, contacts, regionMatched, now });
    const topSignal = [...signals].sort((a, b) => b.weight - a.weight)[0];
    const primary = contacts.find((contact) => contact.email) ?? contacts[0];
    const name = company.name;
    const industryForLead = pickIndustry(category, profile, industry);
    const country = info?.country ?? (zh ? "未标注" : "Unknown");
    const region = info?.region ?? (zh ? "未标注" : "Unknown");
    const city = "";

    const reasonBits = zh
      ? [
          `官网已核验${profile.title ? `（${truncate(profile.title, 40)}）` : ""}`,
          company.match > 0 ? `页面命中 ${company.match} 个匹配词` : "",
          topSignal ? `公开信号：${truncate(topSignal.title, 50)}` : "暂未检索到公开采购信号",
          hasEmail ? `官网公开邮箱 ${contacts.filter((contact) => contact.email).length} 个（未验证可达性）` : "官网未公开邮箱",
        ]
      : [
          `Official site verified${profile.title ? ` (${truncate(profile.title, 40)})` : ""}`,
          company.match > 0 ? `${company.match} keyword matches on site` : "",
          topSignal ? `Public signal: ${truncate(topSignal.title, 50)}` : "No public buying signal found",
          hasEmail ? `${contacts.filter((contact) => contact.email).length} public email(s), deliverability not verified` : "No public email",
        ];

    const nextAction = zh
      ? primary?.email
        ? `先用${primary.language}语邮件联系 ${primary.email}（官网公开邮箱，发送前核实收件人），以「${topSignal?.title ?? "公开业务信息"}」切入。`
        : primary?.phone
          ? `拨打 ${primary.phone} 转采购/供应链负责人；官网上没有公开邮箱，建议同时填联系表单。`
          : `到 ${profile.url} 的联系页面留言，或在下一轮用更具体的产品词补全联系人。`
      : primary?.email
        ? `Email ${primary.email} in ${primary.language} (public mailbox, verify the recipient first), opening with "${topSignal?.title ?? "your public activity"}".`
        : primary?.phone
          ? `Call ${primary.phone} and ask for procurement; no public email found, also use the website contact form.`
          : `Use the contact form at ${profile.url}, or rerun with a more specific product phrase to enrich contacts.`;

    const emailDraft =
      input.auto_write_email && primary?.email
        ? buildEmailDraft({
            company: name,
            industry: industryForLead,
            city: city || country,
            contact: primary,
            product: productShort(input.what_you_sell),
            advantage: input.advantages[0] ?? category.value_props[0] ?? "更低的综合成本",
            signalTitle: topSignal?.title ?? (zh ? "公开业务信息" : "your public activity"),
            language: resolveEmailLanguage(input.email_language, primary.language),
          })
        : null;

    leads.push({
      lead_id: `lead_${seedOf(company.host, input.what_you_sell).toString(36)}`,
      company: {
        name,
        domain: company.host,
        country,
        country_code: info?.code ?? "",
        region,
        city,
        industry: industryForLead,
        employees: 0,
        employee_range: zh ? "未标注" : "n/a",
        revenue: "",
        founded: 0,
        description: truncate(profile.description || profile.title || "", 200),
        linkedin: "",
      },
      contacts,
      score,
      signals,
      reason: reasonBits.filter(Boolean).join(zh ? "；" : "; "),
      next_action: nextAction,
      email_draft: emailDraft,
      status: "new",
    });
  }

  const sorted = sortLeads(leads, input.sort_strategy).slice(0, input.target_count);
  update("enriching", 90, 4, zh
    ? `已生成 ${sorted.length} 条线索，正在整理公开邮箱与邮件草稿`
    : `Built ${sorted.length} leads; assembling public contacts and drafts`);

  const warnings: string[] = [];
  warnings.push(zh
    ? "数据模式：live。企业来自公开网页检索，并逐家访问官网校验；联系方式取自官网公开页面，邮箱可达性未验证（发信前请人工确认）。"
    : "Data mode: live. Companies come from public web search and each official site was fetched; contacts are public pages only, deliverability is not verified.");
  if (errors.length > 0) {
    warnings.push(zh
      ? `检索过程中有 ${errors.length} 个引擎/请求失败（已自动降级）：${truncate(errors[0] ?? "", 120)}`
      : `${errors.length} search request(s) failed and were skipped: ${truncate(errors[0] ?? "", 120)}`);
  }
  if (sorted.length < input.target_count) {
    warnings.push(zh
      ? `目标 ${input.target_count} 条，实际 ${sorted.length} 条：公开检索只找到 ${sorted.length} 家可核验企业，建议放宽地域、换产品描述或提高目标数量后重跑。`
      : `Target ${input.target_count}, got ${sorted.length} verified companies. Widen regions or adjust the product description.`);
  }

  return {
    leads: sorted,
    filteredOut,
    warnings,
    stats: {
      queries: queries.length,
      hits: hits.length,
      candidateDomains: candidates.length,
      verifiedSites: verified.length,
      signals: [...signalMap.values()].reduce((sum, list) => sum + list.length, 0),
    },
  };
}
