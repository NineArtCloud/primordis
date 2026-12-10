/**
 * 寻鲸 WhaleSeek · 共享类型定义
 * 所有对外（MCP 工具出参）与对内（流水线）的数据结构都在这里收敛。
 */

export type Market = "global" | "overseas" | "domestic";
export type SortStrategy = "intent" | "fit" | "recent_signal" | "company_size";
export type ContactChannel = "email" | "linkedin" | "phone";
export type EmailLanguage = "auto" | "zh" | "en" | "ja" | "es" | "de" | "fr";
export type Locale = "zh-CN" | "en-US";

export type TaskStatus =
  | "queued"
  | "planning"
  | "searching"
  | "scoring"
  | "enriching"
  | "completed"
  | "failed";

export type SignalType =
  | "procurement"
  | "hiring"
  | "funding"
  | "expansion"
  | "tech_stack"
  | "post";

export type Seniority = "decision_maker" | "influencer" | "gatekeeper";

/** find_customers 入参（工具层会补默认值） */
export interface FindCustomersInput {
  what_you_sell: string;
  market: Market;
  regions: string[];
  advantages: string[];
  sort_strategy: SortStrategy;
  target_count: number;
  company_size: string[];
  exclude_domains: string[];
  contact_channels: ContactChannel[];
  auto_write_email: boolean;
  email_language: EmailLanguage;
  locale: Locale;
}

export interface TitleSeed {
  en: string;
  zh: string;
  seniority: Seniority;
}

/** 行业画像：决定“谁买你的东西” */
export interface CategoryProfile {
  id: string;
  label_zh: string;
  label_en: string;
  /** 用于识别“我卖什么”的关键词（小写匹配） */
  match: string[];
  /** 会采购这类产品的下游行业 */
  industries: string[];
  titles: TitleSeed[];
  keywords_zh: string[];
  keywords_en: string[];
  value_props: string[];
  disqualifiers: string[];
  signal_templates: {
    type: SignalType;
    text: string;
    source: string;
  }[];
}

/** 内置企业库的静态字段（联系方式与信号在运行时按种子生成） */
export interface CompanySeed {
  name: string;
  domain: string;
  country: string;
  country_code: string;
  region: string;
  city: string;
  industry: string;
  employees: number;
  revenue: string;
  founded: number;
  description: string;
  /** 该企业可能采购的品类 id */
  buys: string[];
}

export interface SignalView {
  type: SignalType;
  title: string;
  detail: string;
  source: string;
  /** 公开来源链接（live 模式才有，便于客户自己复核） */
  url?: string;
  date: string;
  weight: number;
}

export interface CompanyView {
  name: string;
  domain: string;
  country: string;
  country_code: string;
  region: string;
  city: string;
  industry: string;
  employees: number;
  employee_range: string;
  revenue: string;
  founded: number;
  description: string;
  linkedin: string;
}

export interface ContactView {
  name: string;
  title: string;
  title_zh: string;
  seniority: Seniority;
  email: string | null;
  email_status: "verified" | "catch_all" | "unverified" | "missing";
  linkedin: string | null;
  phone: string | null;
  language: string;
  source: string;
}

export interface EmailDraft {
  to: string | null;
  language: string;
  subject: string;
  body: string;
}

export interface ScoreView {
  intent: number;
  fit: number;
  total: number;
  grade: "A" | "B" | "C";
}

export interface Lead {
  lead_id: string;
  company: CompanyView;
  contacts: ContactView[];
  score: ScoreView;
  signals: SignalView[];
  reason: string;
  next_action: string;
  email_draft: EmailDraft | null;
  status: "new";
}

export interface BattlePlan {
  positioning: string;
  category_id: string;
  category_label: string;
  icp: {
    industries: string[];
    company_size: string[];
    regions: string[];
    buyer_persona: {
      titles: string[];
      seniority: Seniority[];
      triggers: string[];
    };
  };
  keywords: { zh: string[]; en: string[] };
  search_queries: string[];
  disqualifiers: string[];
  channels: string[];
  success_metrics: string[];
}

export interface TaskProgress {
  percent: number;
  stage: string;
  stage_index: number;
  stage_total: number;
  message: string;
}

export interface TaskSummary {
  leads_found: number;
  leads_qualified: number;
  filtered_out: number;
  high_intent: number;
  contacts_with_email: number;
  verified_emails: number;
  emails_drafted: number;
  avg_intent: number;
  by_region: Record<string, number>;
  by_industry: Record<string, number>;
}

export interface DigitalEmployee {
  id: string;
  name: string;
  role: string;
  /** emoji 头像，便于在聊天客户端里展示 */
  avatar: string;
}

export interface Task {
  task_id: string;
  status: TaskStatus;
  created_at: string;
  updated_at: string;
  /** 任务创建时的数据模式：服务中途切 live/demo 时，老任务仍按原模式解读结果 */
  data_mode?: "demo" | "live";
  /** 云服务里标识归属工作区；stdio 本地模式为 null */
  workspace_id: string | null;
  input: FindCustomersInput;
  employee: DigitalEmployee;
  plan: BattlePlan | null;
  progress: TaskProgress;
  leads: Lead[];
  filtered_out: number;
  summary: TaskSummary | null;
  warnings: string[];
  error: string | null;
}

/** get_task_status 的出参载荷 */
export interface TaskStatusPayload {
  task_id: string;
  status: TaskStatus;
  is_done: boolean;
  data_mode: "demo" | "live";
  created_at: string;
  updated_at: string;
  elapsed_ms: number;
  employee: DigitalEmployee;
  plan: BattlePlan | null;
  progress: TaskProgress;
  summary: TaskSummary | null;
  total_results: number;
  offset: number;
  limit: number;
  results: Lead[];
  next_poll_after_ms: number | null;
  warnings: string[];
  error: string | null;
}
