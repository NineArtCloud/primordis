import { detectCategory } from "../data/categories.js";
import { truncate, uniq } from "../lib/text.js";
import type { BattlePlan, CompanySeed, FindCustomersInput, Market, SignalType } from "../types.js";

interface CountryDef {
  code: string;
  zh: string;
  en: string[];
}

/** 国家别名表：命中后按国家精确过滤（避免“德国”把整个欧洲都带出来） */
const COUNTRIES: CountryDef[] = [
  { code: "US", zh: "美国", en: ["us", "usa", "united states", "america", "u.s."] },
  { code: "CA", zh: "加拿大", en: ["canada"] },
  { code: "DE", zh: "德国", en: ["germany", "deutschland"] },
  { code: "FR", zh: "法国", en: ["france"] },
  { code: "GB", zh: "英国", en: ["uk", "united kingdom", "great britain", "england"] },
  { code: "IT", zh: "意大利", en: ["italy"] },
  { code: "ES", zh: "西班牙", en: ["spain"] },
  { code: "NL", zh: "荷兰", en: ["netherlands", "holland"] },
  { code: "SE", zh: "瑞典", en: ["sweden"] },
  { code: "PL", zh: "波兰", en: ["poland"] },
  { code: "CZ", zh: "捷克", en: ["czech", "czechia"] },
  { code: "AT", zh: "奥地利", en: ["austria"] },
  { code: "EE", zh: "爱沙尼亚", en: ["estonia"] },
  { code: "JP", zh: "日本", en: ["japan"] },
  { code: "KR", zh: "韩国", en: ["korea", "south korea"] },
  { code: "SG", zh: "新加坡", en: ["singapore"] },
  { code: "AU", zh: "澳大利亚", en: ["australia"] },
  { code: "VN", zh: "越南", en: ["vietnam"] },
  { code: "TH", zh: "泰国", en: ["thailand"] },
  { code: "AE", zh: "阿联酋", en: ["uae", "dubai", "united arab emirates"] },
  { code: "SA", zh: "沙特阿拉伯", en: ["saudi", "saudi arabia", "ksa", "沙特"] },
  { code: "IL", zh: "以色列", en: ["israel"] },
  { code: "MX", zh: "墨西哥", en: ["mexico"] },
  { code: "BR", zh: "巴西", en: ["brazil"] },
  { code: "AR", zh: "阿根廷", en: ["argentina"] },
  { code: "CN", zh: "中国", en: ["china", "mainland china"] },
  { code: "TW", zh: "中国台湾", en: ["taiwan"] },
  { code: "IN", zh: "印度", en: ["india"] },
];

/** 大区别名：命中后按 region 过滤 */
const REGION_ALIASES: Record<string, string[]> = {
  北美: ["北美", "北美洲", "north america", "north-america"],
  欧洲: ["欧洲", "欧州", "europe", "eu", "欧盟"],
  亚太: ["亚太", "亚洲", "asia pacific", "asia-pacific", "apac"],
  东南亚: ["东南亚", "southeast asia", "south-east asia", "asean"],
  中东: ["中东", "middle east", "middle-east", "gcc"],
  拉美: ["拉美", "拉丁美洲", "南美", "latin america", "latam"],
  中国: ["中国大陆", "国内", "mainland"],
  南亚: ["南亚", "south asia", "south-asia"],
};

const GLOBAL_TOKENS = ["全球", "全球市场", "全世界", "worldwide", "global", "anywhere", "*"];

const COUNTRY_BY_ALIAS = new Map<string, string>();
for (const country of COUNTRIES) {
  COUNTRY_BY_ALIAS.set(country.zh.toLowerCase(), country.code);
  COUNTRY_BY_ALIAS.set(country.code.toLowerCase(), country.code);
  for (const alias of country.en) COUNTRY_BY_ALIAS.set(alias.toLowerCase(), country.code);
}

const REGION_BY_ALIAS = new Map<string, string>();
for (const [region, aliases] of Object.entries(REGION_ALIASES)) {
  for (const alias of aliases) REGION_BY_ALIAS.set(alias.toLowerCase(), region);
}

const SIGNAL_LABEL: Record<SignalType, string> = {
  procurement: "公开招标 / 采购公告",
  hiring: "扩招与团队扩张",
  funding: "融资与预算增加",
  expansion: "扩产 / 进入新市场",
  tech_stack: "系统替换 / 技术选型",
  post: "高管公开发言",
};

export function extractTokens(text: string): { zh: string[]; en: string[] } {
  const raw = text
    .split(/[，,。.；;、/|\\\s（）()【】[\]“”"'’]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && part.length <= 12);

  const zh: string[] = [];
  const en: string[] = [];
  for (const token of raw) {
    if (/[\u4e00-\u9fa5]/.test(token)) zh.push(token);
    else if (/[a-zA-Z]{2,}/.test(token)) en.push(token);
  }
  return { zh: uniq(zh).slice(0, 6), en: uniq(en).slice(0, 6) };
}

export function productName(text: string): string {
  const cleaned = text
    .replace(/^(我想卖|我要卖|我们卖|我卖|我们做|我做|本公司|我们公司|我们)\s*/u, "")
    .replace(/^(是|做|生产|销售|提供|主营|专业提供|专注于)\s*/u, "")
    .trim();
  return truncate(cleaned.length > 0 ? cleaned : text, 28);
}

/** 从“给德国汽车零部件厂供应精密轴承”里抽出真正在卖的东西：精密轴承 */
export function productShort(text: string): string {
  const match = text.match(/(?:供应|提供|销售|生产|主营|代理|做|卖)\s*([^，,。；;、]{2,18})$/u);
  if (match && match[1]) return match[1].trim();
  return truncate(productName(text), 18);
}

export function defaultRegions(market: Market): string[] {
  if (market === "domestic") return ["中国"];
  if (market === "overseas") return ["北美", "欧洲", "东南亚", "中东"];
  return ["全球"];
}

export function matchesMarket(company: CompanySeed, market: Market): boolean {
  if (market === "domestic") return company.country_code === "CN";
  if (market === "overseas") return company.country_code !== "CN";
  return true;
}

export function matchesRegions(company: CompanySeed, filters: string[]): boolean {
  if (filters.length === 0) return true;

  const regionField = company.region.toLowerCase();
  const countryField = company.country.toLowerCase();
  const codeField = company.country_code.toLowerCase();

  for (const filter of filters) {
    const token = filter.trim().toLowerCase();
    if (!token) continue;
    if (GLOBAL_TOKENS.includes(token)) return true;

    // 1) 国家别名：精确到国家
    const countryCode = COUNTRY_BY_ALIAS.get(token);
    if (countryCode) {
      if (codeField === countryCode.toLowerCase()) return true;
      continue;
    }

    // 2) 大区别名：精确到 region
    const region = REGION_BY_ALIAS.get(token);
    if (region) {
      if (regionField === region.toLowerCase()) return true;
      continue;
    }

    // 3) 兜底：子串匹配（支持“德国的汽车厂”这类自然语言）
    if (token === codeField) return true;
    if (countryField.includes(token) || regionField.includes(token)) return true;
    if (countryField.length >= 2 && token.includes(countryField)) return true;
    if (regionField.length >= 2 && token.includes(regionField)) return true;
  }
  return false;
}

export function buildPlan(input: FindCustomersInput): BattlePlan {
  const category = detectCategory(input.what_you_sell);
  const tokens = extractTokens(input.what_you_sell);
  const product = productName(input.what_you_sell);
  const productShortName = productShort(input.what_you_sell);
  const advantages = input.advantages.length > 0 ? input.advantages : category.value_props;
  const regions = input.regions.length > 0 ? input.regions : defaultRegions(input.market);
  const industries = category.industries;
  const zh = input.locale === "zh-CN";

  const positionHead = industries.slice(0, 2).join(zh ? "、" : " / ");
  const positioning = zh
    ? `为${positionHead}客户提供「${productShortName}」，核心差异是${advantages.slice(0, 2).join("、")}。`
    : `A ${category.label_en} offer for ${positionHead} buyers: "${productShortName}", differentiated by ${advantages
        .slice(0, 2)
        .join(", ")}.`;

  const regionHint = regions[0] ?? (zh ? "全球" : "global");
  const kwEn = category.keywords_en[0] ?? "product";
  const kwEn2 = category.keywords_en[1] ?? category.label_en;
  const kwZh = category.keywords_zh[0] ?? product;
  const kwZh2 = category.keywords_zh[1] ?? category.label_zh;

  const searchQueries = uniq([
    `"${kwEn}" distributor ${regionHint}`,
    `"${kwEn2}" procurement manager linkedin ${regionHint}`,
    `${category.label_en} companies ${regionHint} 2026`,
    `"${tokens.en[0] ?? product}" buyer ${regionHint}`,
    `"${kwZh}" 采购 ${regionHint}`,
    `"${kwZh2}" 供应商 招标 ${regionHint}`,
    `${industries[0] ?? ""} 采购 负责人 ${regionHint}`,
    `site:linkedin.com/company ${category.label_en} ${regionHint}`,
  ]).filter((query) => query.trim().length > 6);

  const triggerTypes = uniq(category.signal_templates.map((tpl) => tpl.type));
  const triggers = triggerTypes.map((type) => SIGNAL_LABEL[type]);

  const targetCount = input.target_count;

  return {
    positioning,
    category_id: category.id,
    category_label: zh ? category.label_zh : category.label_en,
    icp: {
      industries,
      company_size: input.company_size.length > 0 ? input.company_size : ["11-50", "51-200", "201-500", "501-1000", "1001-5000"],
      regions,
      buyer_persona: {
        titles: category.titles.map((title) => (zh ? title.zh : title.en)),
        seniority: uniq(category.titles.map((title) => title.seniority)),
        triggers,
      },
    },
    keywords: {
      zh: uniq([...category.keywords_zh, ...tokens.zh]).slice(0, 8),
      en: uniq([...category.keywords_en, ...tokens.en]).slice(0, 8),
    },
    search_queries: searchQueries.slice(0, 8),
    disqualifiers: category.disqualifiers,
    channels: input.contact_channels,
    success_metrics: zh
      ? [
          `有效线索 ≥ ${targetCount} 条`,
          "A 级意向线索占比 ≥ 25%",
          "可验证邮箱覆盖率 ≥ 60%",
          "首轮触达回复率 ≥ 8%",
        ]
      : [
          `≥ ${targetCount} qualified leads`,
          "A-grade intent share ≥ 25%",
          "Verified email coverage ≥ 60%",
          "First-touch reply rate ≥ 8%",
        ],
  };
}
