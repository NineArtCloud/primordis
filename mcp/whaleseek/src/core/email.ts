import { config } from "../config.js";
import { truncate } from "../lib/text.js";
import type { ContactView, EmailDraft, EmailLanguage } from "../types.js";

interface EmailContext {
  company: string;
  industry: string;
  city: string;
  contact: ContactView;
  product: string;
  advantage: string;
  signalTitle: string;
  language: string;
}

const SUPPORTED: Array<Exclude<EmailLanguage, "auto">> = ["zh", "en", "ja", "es", "de", "fr"];

export function resolveEmailLanguage(input: EmailLanguage, contactLanguage: string): string {
  if (input !== "auto") return input;
  return SUPPORTED.includes(contactLanguage as (typeof SUPPORTED)[number]) ? contactLanguage : "en";
}

function firstName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts[0] ?? name;
}

function cleanSignal(ctx: EmailContext): string {
  return ctx.signalTitle.replace(ctx.company, "").replace(/^[\s，,。.：:\-—]+/, "").trim();
}

function subjectFor(language: string, ctx: EmailContext): string {
  const product = truncate(ctx.product, 16);
  switch (language) {
    case "zh":
      return `${ctx.company} × ${product}｜一个合作想法`;
    case "ja":
      return `${ctx.company} 様 × ${product} のご提案`;
    case "es":
      return `${ctx.company} × ${product}: una idea rápida`;
    case "de":
      return `${ctx.company} × ${product} – kurze Idee`;
    case "fr":
      return `${ctx.company} × ${product} : une idée rapide`;
    default:
      return `${ctx.company} × ${product} — a quick idea`;
  }
}

function bodyFor(language: string, ctx: EmailContext): string {
  const hi = firstName(ctx.contact.name);
  const signal = truncate(cleanSignal(ctx), 90);
  const signature = `${config.senderName}\n${config.senderCompany}\n${config.senderEmail}`;

  switch (language) {
    case "zh":
      return [
        `${ctx.contact.title_zh || ctx.contact.title} ${ctx.contact.name}，您好：`,
        ``,
        `注意到${ctx.company}${signal}。`,
        `我们做的「${ctx.product}」，主要帮${ctx.industry}团队解决${ctx.advantage}。`,
        ``,
        `如果 Q4 有相关规划，我可以把同行业的两个落地案例发您参考，15 分钟电话即可。`,
        ``,
        `祝好，`,
        signature,
      ].join("\n");
    case "ja":
      return [
        `${ctx.contact.name} 様`,
        ``,
        `${ctx.company} 様の「${signal}」を拝見しました。`,
        `弊社は「${ctx.product}」を提供しており、${ctx.industry}のお客様に${ctx.advantage}を実現しています。`,
        ``,
        `15分ほどお時間をいただけますでしょうか。`,
        ``,
        signature,
      ].join("\n");
    case "es":
      return [
        `Hola ${hi},`,
        ``,
        `Vi que ${ctx.company} ${signal}.`,
        `Trabajamos con equipos de ${ctx.industry} en ${ctx.product}: ${ctx.advantage}.`,
        ``,
        `¿Le parece si conversamos 15 minutos esta semana?`,
        ``,
        signature,
      ].join("\n");
    case "de":
      return [
        `Hallo ${hi},`,
        ``,
        `mir ist aufgefallen, dass ${ctx.company} ${signal}.`,
        `Wir unterstützen ${ctx.industry}-Teams mit ${ctx.product} – ${ctx.advantage}.`,
        ``,
        `Hätten Sie nächste Woche 15 Minuten für ein kurzes Gespräch?`,
        ``,
        signature,
      ].join("\n");
    case "fr":
      return [
        `Bonjour ${hi},`,
        ``,
        `J'ai vu que ${ctx.company} ${signal}.`,
        `Nous accompagnons les équipes ${ctx.industry} avec ${ctx.product} : ${ctx.advantage}.`,
        ``,
        `Auriez-vous 15 minutes cette semaine pour en parler ?`,
        ``,
        signature,
      ].join("\n");
    default:
      return [
        `Hi ${hi},`,
        ``,
        `I noticed ${ctx.company} ${signal}.`,
        `We help ${ctx.industry} teams with ${ctx.product} — ${ctx.advantage}.`,
        ``,
        `Open to a 15-minute call this week? Happy to send two case studies from your region first.`,
        ``,
        `Best,`,
        signature,
      ].join("\n");
  }
}

export function buildEmailDraft(ctx: EmailContext): EmailDraft {
  return {
    to: ctx.contact.email,
    language: ctx.language,
    subject: subjectFor(ctx.language, ctx),
    body: bodyFor(ctx.language, ctx),
  };
}
