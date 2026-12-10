import { CATEGORY_BY_ID } from "../data/categories.js";
import { COMPANIES } from "../data/companies.js";
import { intBetween, makeRng, pickN, seedOf } from "../lib/hash.js";
import { clamp, daysAgoISO, employeeRange, truncate, uniq } from "../lib/text.js";
import type {
  CategoryProfile,
  CompanySeed,
  CompanyView,
  ContactView,
  FindCustomersInput,
  Lead,
  ScoreView,
  Seniority,
  SignalType,
  SignalView,
  TitleSeed,
} from "../types.js";
import { buildEmailDraft, resolveEmailLanguage } from "./email.js";
import { matchesMarket, matchesRegions, productName, productShort } from "./plan.js";

const FIRST_NAMES: Record<string, string[]> = {
  北美: ["Emily", "Michael", "Jason", "Sarah", "Daniel", "Rachel", "Thomas", "Megan", "Brian", "Laura"],
  欧洲: ["Lukas", "Anna", "Pierre", "Clara", "Oliver", "Sofia", "Jonas", "Ingrid", "Marco", "Elena"],
  亚太: ["Kenji", "Yuki", "Min-jun", "Wei", "Priya", "Emma", "Hiroshi", "Grace", "Haruto", "Ji-woo"],
  东南亚: ["Minh", "Siriporn", "Budi", "Aisha", "Rizal", "Chai", "Mai", "Anh"],
  中东: ["Omar", "Layla", "Ahmed", "Sara", "Yousef", "Noor"],
  拉美: ["Carlos", "Mariana", "Diego", "Camila", "Rafael", "Lucia"],
  南亚: ["Arjun", "Priya", "Rahul", "Ananya", "Vikram", "Neha"],
};

const LAST_NAMES: Record<string, string[]> = {
  北美: ["Carter", "Reyes", "Lee", "Whitfield", "Brooks", "Kim", "Alvarez", "Foster", "Nguyen", "Patel"],
  欧洲: ["Weber", "Schmidt", "Dubois", "Moreau", "Bennett", "Rossi", "van Dijk", "Larsen", "Novak", "Kowalski"],
  亚太: ["Sato", "Tanaka", "Park", "Chen", "Nair", "Wilson", "Ito", "Lim", "Yamamoto", "Choi"],
  东南亚: ["Nguyen", "Chai", "Santoso", "Rahman", "Tan", "Pham", "Lim", "Tran"],
  中东: ["Al-Farsi", "Haddad", "Mansour", "Khalil", "Nasser", "Saleh"],
  拉美: ["Mendes", "Silva", "Fernández", "Rojas", "Costa", "Ramírez"],
  南亚: ["Sharma", "Iyer", "Mehta", "Gupta", "Reddy", "Kapoor"],
};

const CN_CONTACTS = [
  { name: "王磊", handle: "leiwang" },
  { name: "李婷", handle: "tingli" },
  { name: "张伟", handle: "weizhang" },
  { name: "陈静", handle: "jingchen" },
  { name: "刘洋", handle: "yangliu" },
  { name: "赵敏", handle: "minzhao" },
  { name: "孙浩", handle: "haosun" },
  { name: "周雪", handle: "xuezhou" },
];

const CALLING_CODE: Record<string, string> = {
  US: "1", CA: "1", DE: "49", FR: "33", GB: "44", IT: "39", ES: "34", NL: "31",
  SE: "46", PL: "48", CZ: "420", AT: "43", EE: "372", JP: "81", KR: "82", SG: "65",
  AU: "61", AE: "971", SA: "966", IL: "972", MX: "52", BR: "55", AR: "54", CN: "86",
  IN: "91", VN: "84", TH: "66", TW: "886",
};

const SIGNAL_WEIGHT: Record<SignalType, number> = {
  procurement: 36,
  expansion: 28,
  funding: 24,
  hiring: 20,
  tech_stack: 16,
  post: 12,
};

const SENIORITY_RANK: Record<Seniority, number> = {
  decision_maker: 3,
  influencer: 2,
  gatekeeper: 1,
};

function languageForCountry(code: string): string {
  const map: Record<string, string> = {
    DE: "de", AT: "de", FR: "fr", ES: "es", MX: "es", AR: "es",
    JP: "ja", CN: "zh", TW: "zh",
  };
  return map[code] ?? "en";
}

function phoneFor(code: string, rng: () => number): string {
  const four = () => String(intBetween(rng, 1000, 9999));
  const two = () => String(intBetween(rng, 10, 99));
  const country = CALLING_CODE[code] ?? "00";
  switch (code) {
    case "US":
    case "CA":
      return `+1 (${intBetween(rng, 201, 989)}) 555-01${two()}`;
    case "DE":
      return `+49 30 5550 ${four()}`;
    case "FR":
      return `+33 1 55 55 ${two()} ${two()}`;
    case "GB":
      return `+44 20 5550 ${four()}`;
    case "CN":
      return `+86 755 5550 ${four()}`;
    case "JP":
      return `+81 3 5550 ${four()}`;
    case "SG":
      return `+65 6555 ${four()}`;
    case "AU":
      return `+61 2 5550 ${four()}`;
    default:
      return `+${country} 555 ${four()}`;
  }
}

function toCompanyView(company: CompanySeed): CompanyView {
  return {
    name: company.name,
    domain: company.domain,
    country: company.country,
    country_code: company.country_code,
    region: company.region,
    city: company.city,
    industry: company.industry,
    employees: company.employees,
    employee_range: employeeRange(company.employees),
    revenue: company.revenue,
    founded: company.founded,
    description: company.description,
    linkedin: `https://www.linkedin.com/company/${company.domain.split(".")[0]}`,
  };
}

function fillTemplate(text: string, company: CompanySeed, product: string): string {
  return text
    .replaceAll("{company}", company.name)
    .replaceAll("{city}", company.city)
    .replaceAll("{country}", company.country)
    .replaceAll("{product}", product);
}

function buildSignals(
  company: CompanySeed,
  category: CategoryProfile,
  product: string,
  rng: () => number,
): SignalView[] {
  const templates = category.signal_templates;
  const count = clamp(company.employees >= 500 ? 3 : 1 + Math.floor(rng() * 2), 1, templates.length);
  const chosen = pickN(rng, templates, count);
  // 两次取样取较小值，让信号日期向近期倾斜（越新越可信）
  const days = chosen
    .map(() => Math.min(intBetween(rng, 2, 90), intBetween(rng, 2, 90)))
    .sort((a, b) => a - b);

  return chosen.map((tpl, index) => ({
    type: tpl.type,
    title: fillTemplate(tpl.text, company, product),
    detail: fillTemplate(tpl.text, company, product),
    source: tpl.source,
    date: daysAgoISO(days[index] ?? 30),
    weight: clamp(SIGNAL_WEIGHT[tpl.type] + intBetween(rng, -4, 4), 5, 40),
  }));
}

function buildContacts(
  company: CompanySeed,
  category: CategoryProfile,
  input: FindCustomersInput,
  rng: () => number,
): ContactView[] {
  const count = company.employees >= 500 ? 3 : 2;
  const titles = [...category.titles].sort((a, b) => SENIORITY_RANK[b.seniority] - SENIORITY_RANK[a.seniority]);
  const pickedTitles: TitleSeed[] = [];
  for (let i = 0; i < count; i += 1) {
    const title = titles[i % titles.length];
    if (title) pickedTitles.push(title);
  }

  const channels = new Set(input.contact_channels);
  const language = languageForCountry(company.country_code);

  return pickedTitles.map((title, index) => {
    let name: string;
    let handle: string;

    if (company.region === "中国") {
      const person = pickN(rng, CN_CONTACTS, 1)[0] ?? { name: "王磊", handle: "leiwang" };
      name = person.name;
      handle = person.handle;
    } else {
      const pool = FIRST_NAMES[company.region] ?? FIRST_NAMES["北美"]!;
      const lastPool = LAST_NAMES[company.region] ?? LAST_NAMES["北美"]!;
      const first = pickN(rng, pool, 1)[0] ?? "Alex";
      const last = pickN(rng, lastPool, 1)[0] ?? "Smith";
      name = `${first} ${last}`;
      handle = `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, "");
    }

    const emailRoll = rng();
    const emailStatus: ContactView["email_status"] =
      emailRoll < 0.58 ? "verified" : emailRoll < 0.84 ? "catch_all" : "unverified";
    const hasEmail = rng() > 0.06;
    const email = hasEmail && channels.has("email") ? `${handle}@${company.domain}` : null;

    return {
      name,
      title: title.en,
      title_zh: title.zh,
      seniority: title.seniority,
      email,
      email_status: email ? emailStatus : "missing",
      linkedin: channels.has("linkedin")
        ? `https://www.linkedin.com/in/${handle.replace(/\./g, "-")}-${intBetween(rng, 1000, 9999)}`
        : null,
      phone: channels.has("phone") ? phoneFor(company.country_code, rng) : null,
      language,
      source: channels.has("email") ? "企业官网 + 公开邮箱库" : `LinkedIn（${index === 0 ? "决策人" : "相关人"}）`,
    };
  });
}

function recencyFactor(days: number): number {
  if (days <= 14) return 1;
  if (days <= 30) return 0.88;
  if (days <= 60) return 0.7;
  return 0.5;
}

function daysSince(iso: string): number {
  return Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 86_400_000));
}

function scoreLead(
  company: CompanySeed,
  contacts: ContactView[],
  signals: SignalView[],
  input: FindCustomersInput,
  plan: { category_id: string },
  rng: () => number,
): ScoreView {
  const category = CATEGORY_BY_ID[plan.category_id];

  let fit = 45;
  if (category?.industries.includes(company.industry)) fit += 15;
  if (input.regions.length === 0) fit += 5;
  else if (matchesRegions(company, input.regions)) fit += 10;
  if (input.company_size.length === 0) fit += 5;
  else if (input.company_size.includes(employeeRange(company.employees))) fit += 10;
  if (company.buys[0] === plan.category_id) fit += 8;
  if (company.buys.length >= 3) fit += 4;
  fit = clamp(Math.round(fit + rng() * 6), 30, 98);

  const strongest = signals.reduce(
    (max, signal) => Math.max(max, signal.weight * recencyFactor(daysSince(signal.date))),
    0,
  );
  const breadth = signals.length;
  const hasDecisionMaker = contacts.some((contact) => contact.seniority === "decision_maker" && contact.email);
  const intent = clamp(
    Math.round(strongest * 1.35 + breadth * 8 + (hasDecisionMaker ? 10 : 0) + rng() * 5),
    5,
    98,
  );

  const total = Math.round(intent * 0.65 + fit * 0.35);
  const grade: ScoreView["grade"] = total >= 75 ? "A" : total >= 55 ? "B" : "C";
  return { intent, fit, total, grade };
}

export function relevance(company: CompanySeed, category: CategoryProfile, input: FindCustomersInput): number {
  let score = 0;
  if (company.buys.includes(category.id)) score += 40;
  if (category.industries.includes(company.industry)) score += 20;
  if (input.company_size.length === 0 || input.company_size.includes(employeeRange(company.employees))) {
    score += 12;
  }
  score += seedOf(company.domain, input.what_you_sell) % 9;
  return score;
}

export function selectCompanies(
  input: FindCustomersInput,
  categoryId: string,
  limit: number,
): CompanySeed[] {
  const category = CATEGORY_BY_ID[categoryId] ?? CATEGORY_BY_ID["generic"]!;
  const excluded = new Set(
    input.exclude_domains.map((domain) =>
      domain.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").trim(),
    ),
  );

  const candidates = COMPANIES.filter(
    (company) =>
      matchesMarket(company, input.market) &&
      matchesRegions(company, input.regions) &&
      !excluded.has(company.domain.toLowerCase()),
  );

  return candidates
    .map((company) => ({ company, score: relevance(company, category, input) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.company);
}

const SIGNAL_REASON: Record<SignalType, { zh: string; en: string }> = {
  procurement: { zh: "公开招标", en: "an open tender" },
  hiring: { zh: "团队扩招", en: "team expansion" },
  funding: { zh: "新融资", en: "new funding" },
  expansion: { zh: "扩产/新市场", en: "expansion" },
  tech_stack: { zh: "系统选型", en: "tech stack change" },
  post: { zh: "高管公开发言", en: "public statement" },
};

export function buildLead(
  company: CompanySeed,
  categoryId: string,
  input: FindCustomersInput,
  index: number,
): Lead {
  const category = CATEGORY_BY_ID[categoryId] ?? CATEGORY_BY_ID["generic"]!;
  const product = productName(input.what_you_sell);
  const rng = makeRng(seedOf(company.domain, input.what_you_sell, String(index)));
  const zh = input.locale === "zh-CN";

  const signals = buildSignals(company, category, product, rng);
  const contacts = buildContacts(company, category, input, rng);
  const score = scoreLead(company, contacts, signals, input, { category_id: categoryId }, rng);

  const topSignal =
    signals.length === 0 ? undefined : [...signals].sort((a, b) => b.weight - a.weight)[0];
  const primaryContact = contacts.find((contact) => contact.seniority === "decision_maker") ?? contacts[0];
  const signalBrief = topSignal
    ? topSignal.title.replace(company.name, "").replace(/^[\s，,。.：:、-]+/, "").trim()
    : "";

  const reason = zh
    ? [
        topSignal ? `命中「${truncate(signalBrief || topSignal.title, 42)}」` : "匹配目标行业",
        `${company.industry}属于重点行业`,
        `${employeeRange(company.employees)} 人规模符合 ICP`,
      ].join("；")
    : [
        topSignal ? `Matched signal: ${truncate(signalBrief || topSignal.title, 70)}` : "Industry match",
        `${company.industry} is a target industry`,
        `${employeeRange(company.employees)} employees fits the ICP`,
      ].join("; ");

  const nextAction = zh
    ? `先用${primaryContact?.language ?? "en"}语邮件联系${primaryContact?.name ?? "采购负责人"}（${primaryContact?.title_zh ?? "决策人"}），以「${SIGNAL_REASON[topSignal?.type ?? "post"].zh}」切入。`
    : `Email ${primaryContact?.name ?? "the buying lead"} (${primaryContact?.title ?? "decision maker"}) in ${primaryContact?.language ?? "en"}, opening with ${SIGNAL_REASON[topSignal?.type ?? "post"].en}.`;

  const emailDraft =
    input.auto_write_email && primaryContact
      ? buildEmailDraft({
          company: company.name,
          industry: company.industry,
          city: company.city,
          contact: primaryContact,
          product: productShort(input.what_you_sell),
          advantage: (input.advantages[0] ?? category.value_props[0] ?? "更低的综合成本"),
          signalTitle: topSignal?.title ?? "recent expansion",
          language: resolveEmailLanguage(input.email_language, primaryContact.language),
        })
      : null;

  return {
    lead_id: `lead_${seedOf(company.domain, input.what_you_sell).toString(36)}`,
    company: toCompanyView(company),
    contacts,
    score,
    signals,
    reason,
    next_action: nextAction,
    email_draft: emailDraft,
    status: "new",
  };
}

export function sortLeads(leads: Lead[], strategy: FindCustomersInput["sort_strategy"]): Lead[] {
  const sorted = [...leads];
  switch (strategy) {
    case "fit":
      sorted.sort((a, b) => b.score.fit - a.score.fit || b.score.intent - a.score.intent);
      break;
    case "recent_signal":
      sorted.sort(
        (a, b) =>
          (b.signals[0] ? Date.parse(b.signals[0].date) : 0) -
            (a.signals[0] ? Date.parse(a.signals[0].date) : 0) || b.score.total - a.score.total,
      );
      break;
    case "company_size":
      sorted.sort((a, b) => b.company.employees - a.company.employees);
      break;
    case "intent":
    default:
      sorted.sort((a, b) => b.score.intent - a.score.intent || b.score.total - a.score.total);
      break;
  }
  return sorted;
}

export function summarize(leads: Lead[], filteredOut: number) {
  const qualified = leads.length;
  const highIntent = leads.filter((lead) => lead.score.grade === "A").length;
  const contactsWithEmail = leads.reduce(
    (sum, lead) => sum + lead.contacts.filter((contact) => contact.email).length,
    0,
  );
  const verifiedEmails = leads.reduce(
    (sum, lead) => sum + lead.contacts.filter((contact) => contact.email_status === "verified").length,
    0,
  );
  const emailsDrafted = leads.filter((lead) => lead.email_draft).length;
  const avgIntent =
    qualified === 0 ? 0 : Math.round(leads.reduce((sum, lead) => sum + lead.score.intent, 0) / qualified);

  const byRegion: Record<string, number> = {};
  const byIndustry: Record<string, number> = {};
  for (const lead of leads) {
    byRegion[lead.company.region] = (byRegion[lead.company.region] ?? 0) + 1;
    byIndustry[lead.company.industry] = (byIndustry[lead.company.industry] ?? 0) + 1;
  }

  return {
    leads_found: qualified,
    leads_qualified: qualified,
    filtered_out: filteredOut,
    high_intent: highIntent,
    contacts_with_email: contactsWithEmail,
    verified_emails: verifiedEmails,
    emails_drafted: emailsDrafted,
    avg_intent: avgIntent,
    by_region: byRegion,
    by_industry: byIndustry,
  };
}

export function uniqueIndustries(count: number): string[] {
  return uniq(COMPANIES.map((company) => company.industry)).slice(0, count);
}

