/** 文本/时间/格式化小工具 */

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function daysAgoISO(days: number, now = new Date()): string {
  const d = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function isoNow(): string {
  return new Date().toISOString();
}

export function uniq<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** 去掉重音，生成邮箱 local-part */
export function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

export function slugToken(text: string): string {
  return stripAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function employeeRange(n: number): string {
  if (n < 10) return "1-10";
  if (n < 50) return "11-50";
  if (n < 200) return "51-200";
  if (n < 500) return "201-500";
  if (n < 1000) return "501-1000";
  if (n < 5000) return "1001-5000";
  return "5000+";
}

export function rangeMidpoint(label: string): number {
  const map: Record<string, number> = {
    "1-10": 5,
    "11-50": 30,
    "51-200": 120,
    "201-500": 350,
    "501-1000": 750,
    "1001-5000": 3000,
    "5000+": 8000,
  };
  return map[label] ?? 0;
}

/** 中文数字转阿拉伯数字（只处理 1-99，够用于“三种语言”“5人团队”这类描述） */
export function cnNumber(text: string): number | null {
  const map: Record<string, number> = {
    一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5,
    六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  };
  const trimmed = text.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  if (trimmed.length === 1 && map[trimmed]) return map[trimmed] ?? null;
  const match = trimmed.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/);
  if (!match) return null;
  const tens = match[1] ? (map[match[1]] ?? 1) : 1;
  const ones = match[2] ? (map[match[2]] ?? 0) : 0;
  return tens * 10 + ones;
}

export function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

export function countBy<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of items) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function topEntries(record: Record<string, number>, n: number): Array<[string, number]> {
  return Object.entries(record)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}
