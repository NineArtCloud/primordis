import type { BattlePlan, Lead, TaskProgress, TaskStatusPayload, TaskSummary } from "../types.js";

export function progressBar(percent: number, width = 18): string {
  const filled = Math.round((Math.min(100, Math.max(0, percent)) / 100) * width);
  return `${"█".repeat(filled)}${"░".repeat(Math.max(0, width - filled))}`;
}

export function renderPlan(plan: BattlePlan, zh: boolean): string {
  const lines: string[] = [];
  lines.push(zh ? "## 作战方案" : "## Battle plan");
  lines.push(`${zh ? "定位" : "Positioning"}: ${plan.positioning}`);
  lines.push(`${zh ? "目标行业" : "Target industries"}: ${plan.icp.industries.join(zh ? "、" : ", ")}`);
  lines.push(`${zh ? "目标地域" : "Target regions"}: ${plan.icp.regions.join(zh ? "、" : ", ")}`);
  lines.push(`${zh ? "企业规模" : "Company size"}: ${plan.icp.company_size.join(", ")}`);
  lines.push(`${zh ? "关键决策人" : "Buyer persona"}: ${plan.icp.buyer_persona.titles.slice(0, 4).join(zh ? " / " : " / ")}`);
  if (plan.icp.buyer_persona.triggers.length > 0) {
    lines.push(`${zh ? "关注信号" : "Buying triggers"}: ${plan.icp.buyer_persona.triggers.join(zh ? "、" : ", ")}`);
  }
  lines.push(`${zh ? "搜索式" : "Search queries"}:`);
  plan.search_queries.forEach((query, index) => lines.push(`  ${index + 1}. ${query}`));
  if (plan.disqualifiers.length > 0) {
    lines.push(`${zh ? "无效名单规则" : "Disqualifiers"}: ${plan.disqualifiers.join(zh ? "；" : "; ")}`);
  }
  return lines.join("\n");
}

export function renderProgress(progress: TaskProgress, zh: boolean): string {
  return [
    `${progressBar(progress.percent)} ${progress.percent}%`,
    `${zh ? "阶段" : "Stage"} ${progress.stage_index}/${progress.stage_total} · ${progress.stage}`,
    progress.message,
  ].join("\n");
}

export function renderSummary(summary: TaskSummary, zh: boolean): string {
  const regions = Object.entries(summary.by_region)
    .sort((a, b) => b[1] - a[1])
    .map(([region, count]) => `${region} ${count}`)
    .join(zh ? "、" : ", ");

  return zh
    ? [
        `- 有效线索 ${summary.leads_qualified} 家，过滤无效名单 ${summary.filtered_out} 家`,
        `- 高意向 A 级 ${summary.high_intent} 家，平均意向分 ${summary.avg_intent}`,
        `- 可用联系方式 ${summary.contacts_with_email} 个（其中已验证 ${summary.verified_emails} 个）`,
        `- 已生成邮件草稿 ${summary.emails_drafted} 封`,
        regions ? `- 地域分布：${regions}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    : [
        `- ${summary.leads_qualified} qualified leads, ${summary.filtered_out} rejected`,
        `- ${summary.high_intent} A-grade leads, average intent ${summary.avg_intent}`,
        `- ${summary.contacts_with_email} usable contacts (${summary.verified_emails} verified)`,
        `- ${summary.emails_drafted} email drafts ready`,
        regions ? `- Regions: ${regions}` : "",
      ]
        .filter(Boolean)
        .join("\n");
}

function emailStatusBadge(status: string, zh: boolean): string {
  const map: Record<string, [string, string]> = {
    verified: ["已验证", "verified"],
    catch_all: ["可投递", "catch-all"],
    unverified: ["待验证", "unverified"],
    missing: ["缺失", "missing"],
  };
  const pair = map[status] ?? ["未知", "unknown"];
  return pair[zh ? 0 : 1] ?? status;
}

export function renderLead(lead: Lead, index: number, zh: boolean): string {
  const { company, score, contacts, signals } = lead;
  const lines: string[] = [];

  lines.push(
    `### ${index}. ${company.name} · ${score.grade} ${zh ? "级" : ""}（${zh ? "意向" : "intent"} ${score.intent} / ${zh ? "匹配" : "fit"} ${score.fit}）`,
  );
  const meta = [
    company.region,
    company.country,
    company.city,
    company.industry,
    company.employees > 0 ? `${company.employees} ${zh ? "人" : "employees"}` : "",
    company.revenue,
    company.founded > 0 ? `${zh ? "成立" : "founded"} ${company.founded}` : "",
  ].filter((part) => part && part !== "未标注" && part !== "Unknown" && part !== "n/a");
  if (meta.length > 0) lines.push(meta.join(" · "));
  lines.push(`${zh ? "官网" : "Website"}: https://${company.domain}`);
  lines.push(`${zh ? "推荐理由" : "Why"}: ${lead.reason}`);

  if (signals.length > 0) {
    lines.push(zh ? "信号：" : "Signals:");
    for (const signal of signals) {
      const link = signal.url ? ` · ${signal.url}` : "";
      const date = signal.date || (zh ? "日期未标注" : "date n/a");
      lines.push(`- ${date} [${signal.type}] ${signal.title}（${signal.source}${link}）`);
    }
  }

  if (contacts.length === 0) {
    lines.push(zh ? "联系人：官网未公开邮箱/电话，建议走联系表单" : "Contacts: none public; use the website contact form");
  } else {
    lines.push(zh ? "决策人：" : "Contacts:");
    for (const contact of contacts) {
      const email = contact.email ? `${contact.email}（${emailStatusBadge(contact.email_status, zh)}）` : zh ? "邮箱待补" : "email missing";
      lines.push(`- ${contact.name} · ${zh ? contact.title_zh : contact.title} · ${email}`);
      if (contact.linkedin) lines.push(`  LinkedIn: ${contact.linkedin}`);
      if (contact.phone) lines.push(`  ${zh ? "电话" : "Phone"}: ${contact.phone}`);
    }
  }

  if (lead.email_draft) {
    lines.push(`${zh ? "邮件草稿" : "Email draft"}（${lead.email_draft.language}）:`);
    lines.push(`  ${zh ? "主题" : "Subject"}: ${lead.email_draft.subject}`);
    for (const bodyLine of lead.email_draft.body.split("\n")) {
      lines.push(`  ${bodyLine}`);
    }
  }

  lines.push(`${zh ? "建议动作" : "Next action"}: ${lead.next_action}`);
  return lines.join("\n");
}

export function renderStatusPayload(payload: TaskStatusPayload, zh: boolean): string {
  const lines: string[] = [];
  const icon = payload.status === "completed" ? "✅" : payload.status === "failed" ? "❌" : "🐋";
  lines.push(`${icon} ${zh ? "任务" : "Task"} ${payload.task_id} · ${payload.status} · ${(payload.elapsed_ms / 1000).toFixed(1)}s`);
  lines.push(renderProgress(payload.progress, zh));
  lines.push("");
  lines.push(
    zh
      ? `数字员工：${payload.employee.avatar} ${payload.employee.name}（${payload.employee.role}）`
      : `Digital employee: ${payload.employee.avatar} ${payload.employee.name} (${payload.employee.role})`,
  );

  if (payload.summary) {
    lines.push("");
    lines.push(zh ? "## 结果概览" : "## Summary");
    lines.push(renderSummary(payload.summary, zh));
  }

  if (payload.plan && payload.results.length === 0 && !payload.is_done) {
    lines.push("");
    lines.push(renderPlan(payload.plan, zh));
  }

  if (payload.results.length > 0) {
    lines.push("");
    lines.push(
      zh
        ? `## 线索结果（${payload.offset + 1}-${payload.offset + payload.results.length} / ${payload.total_results}）`
        : `## Leads (${payload.offset + 1}-${payload.offset + payload.results.length} of ${payload.total_results})`,
    );
    payload.results.forEach((lead, index) => {
      lines.push("");
      lines.push(renderLead(lead, payload.offset + index + 1, zh));
    });

    if (payload.offset + payload.results.length < payload.total_results) {
      lines.push("");
      lines.push(
        zh
          ? `还有 ${payload.total_results - payload.offset - payload.results.length} 条：再次调用 get_task_status 并设置 offset=${payload.offset + payload.results.length} 继续翻页。`
          : `${payload.total_results - payload.offset - payload.results.length} more: call get_task_status with offset=${payload.offset + payload.results.length}.`,
      );
    }
  } else if (payload.is_done && payload.status === "completed") {
    lines.push("");
    lines.push(zh ? "没有符合条件的线索，建议放宽地域或换一个排序策略重试。" : "No leads matched. Try widening regions or another sort strategy.");
  }

  if (!payload.is_done && payload.next_poll_after_ms) {
    lines.push("");
    lines.push(
      zh
        ? `建议 ${Math.round(payload.next_poll_after_ms / 100) / 10}s 后再次调用 get_task_status。`
        : `Poll again in ${Math.round(payload.next_poll_after_ms / 100) / 10}s.`,
    );
  }

  for (const warning of payload.warnings) {
    lines.push("");
    lines.push(`⚠️ ${warning}`);
  }

  if (payload.data_mode === "demo") {
    lines.push("");
    lines.push(
      zh
        ? "ℹ️ 演示数据（demo）：企业与联系方式为内置样例，接入真实数据源后自动切换。"
        : "ℹ️ Demo data: companies and contacts are built-in samples. Switch data mode to live once providers are wired.",
    );
  }

  return lines.join("\n");
}
