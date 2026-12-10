/**
 * live 模式测试：纯函数 + 可注入依赖的完整流水线（不联网、不碰生产数据）。
 *
 * 运行：node test/live.test.mjs
 */
process.env.WHALESEEK_DATA_MODE = "live";
process.env.WHALESEEK_ZHIPU_API_KEY = "test-key";
process.env.WHALESEEK_SPEED = "0";

import assert from "node:assert/strict";
import http from "node:http";

const { normalizeHost, isBlockedHost, extractEmails, extractPhones, parsePageMeta, fetchPage } =
  await import("../dist/core/live/site.js");
const { normalizeDate, parseSearchResponse } = await import("../dist/core/live/search.js");
const { buildLiveQueries, cleanCompanyName, matchKeywords, scoreLiveLead, runLiveDiscovery } =
  await import("../dist/core/live/discover.js");
const { createTask, toPayload } = await import("../dist/core/tasks.js");
const { config } = await import("../dist/config.js");

try {
  // ---------- 工具函数 ----------
  assert.equal(normalizeHost("https://www.Example.COM/path?q=1"), "example.com");
  assert.equal(normalizeHost("example.de"), "example.de");
  assert.equal(normalizeHost("http://192.168.1.1/"), null);
  assert.equal(normalizeHost("不是域名"), null);
  assert.equal(isBlockedHost("baike.baidu.com"), true);
  assert.equal(isBlockedHost("jobui.com"), true);
  assert.equal(isBlockedHost("cailinji.com"), false);
  console.log("✓ host normalize / blocklist");

  assert.deepEqual(extractEmails(`<a href="mailto:info@foo.de?subject=x">信</a> sales@foo.de info@2x.png`).sort(), [
    "info@foo.de",
    "sales@foo.de",
  ]);
  assert.equal(extractEmails("noreply@foo.de").length, 0);
  assert.ok(extractPhones(`<a href="tel:+49 30 1234567">call</a>`)[0].includes("49"));
  const meta = parsePageMeta("<html lang='de-DE'><title> Foo GmbH </title><meta name='description' content='Zulieferer'>");
  assert.equal(meta.title, "Foo GmbH");
  assert.equal(meta.lang, "de-de");
  assert.equal(meta.description, "Zulieferer");
  console.log("✓ email / phone / meta extraction");

  assert.equal(normalizeDate("2026年6月24日"), "2026-06-24");
  assert.equal(normalizeDate("2026/11/02"), "2026-11-02");
  assert.equal(normalizeDate(""), "");
  const parsed = parseSearchResponse(
    { search_result: [{ title: "T", link: "https://x.de/a", content: "C", publish_date: "2026-10-01" }] },
    "search_pro_sogou",
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].date, "2026-10-01");
  assert.equal(parsed[0].engine, "search_pro_sogou");
  console.log("✓ search payload parsing");

  assert.equal(cleanCompanyName("首页-武汉蔡林记餐饮管理有限公司", "", "whclj.cn"), "武汉蔡林记餐饮管理有限公司");
  assert.equal(cleanCompanyName("DT Spare Parts - 改善工作的好品牌", "", "dt-spareparts.com"), "DT Spare Parts");
  assert.ok(matchKeywords("我们生产汽车零部件和轴承", ["汽车零部件", "轴承"]) === 2);

  const score = scoreLiveLead({
    match: 3,
    signals: [
      { type: "procurement", title: "招标", detail: "", source: "x", date: "2026-11-01", weight: 36 },
    ],
    contacts: [{ email: "info@x.de" }],
    regionMatched: true,
    now: new Date("2026-11-13T00:00:00Z"),
  });
  assert.ok(score.intent >= 40 && score.total >= 55, `score ${JSON.stringify(score)}`);
  console.log("✓ name cleaning / keyword match / scoring");

  // ---------- 本地 HTTP：真实抓取与解析 ----------
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.url === "/impressum") {
      res.end("<html><body>Impressum: kontakt@foo-gmbh.de, Tel +49 30 1234567</body></html>");
      return;
    }
    res.end(
      "<html lang='de'><head><title>Foo GmbH</title><meta name='description' content='Zulieferer fuer Automotive'></head>" +
        "<body>Foo GmbH ist Zulieferer. <a href='/impressum'>Impressum</a></body></html>",
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const page = await fetchPage(`http://127.0.0.1:${port}/`, { fetchImpl: fetch });
  assert.equal(page.ok, true);
  assert.equal(parsePageMeta(page.html).title, "Foo GmbH");
  const impressum = await fetchPage(`http://127.0.0.1:${port}/impressum`, { fetchImpl: fetch });
  assert.deepEqual(extractEmails(impressum.html), ["kontakt@foo-gmbh.de"]);
  await new Promise((resolve) => server.close(resolve));
  console.log("✓ local page fetch / parse");

  // ---------- 完整 live 流水线（注入假检索 + 假官网） ----------
  assert.equal(config.dataMode, "live", "测试环境应处于 live 模式");

  const profiles = {
    "cailinji.com": {
      host: "cailinji.com", url: "https://cailinji.com", ok: true,
      title: "武汉蔡林记热干面-官方网站", description: "武汉连锁餐饮品牌", siteName: "蔡林记",
      lang: "zh-cn", text: "蔡林记 武汉 连锁餐饮 热干面 供应链 采购 ".repeat(12), emails: ["info@cailinji.com"],
      phones: ["+86 27 8888 8888"], pages: ["https://cailinji.com"], error: "",
    },
    "zhouheiya.cn": {
      host: "zhouheiya.cn", url: "https://zhouheiya.cn", ok: true,
      title: "中国卤味周黑鸭", description: "卤味连锁", siteName: "周黑鸭",
      lang: "zh-cn", text: "周黑鸭 卤味 连锁餐饮 门店 扩产 ".repeat(12), emails: [],
      phones: [], pages: ["https://zhouheiya.cn"], error: "",
    },
    "idrink.com.cn": {
      host: "idrink.com.cn", url: "https://idrink.com.cn", ok: true,
      title: "吾饮良品-官方网站", description: "连锁茶饮品牌", siteName: "吾饮良品",
      lang: "zh-cn", text: "吾饮良品 连锁餐饮 茶饮 加盟 门店 ".repeat(12), emails: ["sales@idrink.com.cn"],
      phones: [], pages: ["https://idrink.com.cn"], error: "",
    },
  };

  const fakeLoadSite = async (host) =>
    profiles[host] ?? {
      host, url: `https://${host}`, ok: false, title: "", description: "", siteName: "",
      lang: "", text: "", emails: [], phones: [], pages: [], error: "HTTP 404",
    };

  const calls = [];
  const fakeSearch = async (query, options) => {
    calls.push({ query, engines: options.engines });
    const signalQuery = query.includes("扩产") || query.includes("expansion");
    if (signalQuery) {
      return {
        hits: [
          {
            title: "周黑鸭宣布新建 20 亿级工厂，2027 年投产",
            url: "https://news.hubeidaily.net/wh/123",
            snippet: "周黑鸭扩产，新建工厂预计 2027 年投产",
            media: "湖北日报",
            date: "2026-10-01",
            engine: "search_pro_baidu",
          },
        ],
        errors: [],
      };
    }
    return {
      hits: [
        { title: "首页-武汉蔡林记餐饮管理有限公司", url: "https://cailinji.com/", snippet: "武汉 连锁餐饮 热干面", media: "", date: "", engine: "search_pro_baidu" },
        { title: "中国卤味周黑鸭", url: "https://www.zhouheiya.cn/", snippet: "卤味 连锁 门店", media: "", date: "2026-11-11", engine: "search_pro_baidu" },
        { title: "吾饮良品官网", url: "https://idrink.com.cn/", snippet: "连锁茶饮 武汉", media: "", date: "", engine: "search_pro_sogou" },
        { title: "武汉餐饮连锁十大品牌", url: "https://www.cnpp.cn/rank/1", snippet: "榜单", media: "", date: "", engine: "search_std" },
        { title: "已经下线的站点", url: "https://dead-site.example/", snippet: "餐饮", media: "", date: "", engine: "search_std" },
      ],
      errors: ["search_std 检索失败：HTTP 500"],
    };
  };

  const task = createTask({
    what_you_sell: "给武汉连锁餐饮品牌供应预制菜和供应链服务",
    market: "domestic",
    regions: ["武汉"],
    advantages: ["当日达"],
    sort_strategy: "intent",
    target_count: 5,
    company_size: [],
    exclude_domains: [],
    contact_channels: ["email", "phone"],
    auto_write_email: true,
    email_language: "auto",
    locale: "zh-CN",
  });

  const updates = [];
  const result = await runLiveDiscovery(
    task,
    (status, percent, stage, message) => updates.push({ status, percent, stage, message }),
    { search: fakeSearch, loadSite: fakeLoadSite, now: () => new Date("2026-11-13T00:00:00Z") },
  );

  assert.ok(updates.length >= 3, "应持续上报进度");
  assert.equal(result.leads.length, 3, `应保留 3 家可核验企业，实际 ${result.leads.length}`);
  assert.deepEqual(result.leads.map((lead) => lead.company.domain).sort(), ["cailinji.com", "idrink.com.cn", "zhouheiya.cn"]);
  assert.ok(!result.leads.some((lead) => lead.company.domain.endsWith("example")), "不应保留失效域名");

  const zhou = result.leads.find((lead) => lead.company.domain === "zhouheiya.cn");
  assert.equal(zhou.signals.length, 1, "周黑鸭应有 1 条真实公开信号");
  assert.equal(zhou.signals[0].type, "expansion");
  assert.ok(zhou.signals[0].url.startsWith("https://news.hubeidaily.net/"), "信号必须带来源链接");
  assert.equal(zhou.contacts.length, 0, "没有公开邮箱时不要编造联系人");

  const cai = result.leads.find((lead) => lead.company.domain === "cailinji.com");
  assert.equal(cai.contacts[0].email, "info@cailinji.com");
  assert.equal(cai.contacts[0].email_status, "unverified", "公开邮箱不能标成已验证");
  assert.ok(cai.email_draft?.subject, "有邮箱时应生成邮件草稿");

  assert.ok(result.warnings.some((warning) => warning.includes("live")), "应标注 live 数据来源");
  assert.ok(result.warnings.some((warning) => warning.includes("失败")), "部分引擎失败应告警");
  assert.ok(result.filteredOut >= 0);

  const payload = toPayload(task, { offset: 0, limit: 10, includeResults: true });
  assert.equal(payload.data_mode, "live");
  console.log(
    `✓ live pipeline: ${result.leads.length} leads / ${result.filteredOut} filtered / ${result.stats.verifiedSites} verified`,
  );

  // ---------- 检索通道完全不可用：必须失败，不能回落到演示数据 ----------
  const deadTask = createTask({
    what_you_sell: "给德国汽车零部件厂供应精密轴承",
    market: "overseas",
    regions: ["德国"],
    advantages: [],
    sort_strategy: "intent",
    target_count: 5,
    company_size: [],
    exclude_domains: [],
    contact_channels: ["email"],
    auto_write_email: true,
    email_language: "auto",
    locale: "zh-CN",
  });
  await assert.rejects(
    () =>
      runLiveDiscovery(deadTask, () => {}, {
        search: async () => ({ hits: [], errors: ["down"] }),
        loadSite: fakeLoadSite,
      }),
    /没有返回结果/,
    "检索无结果时应抛错",
  );
  console.log("✓ empty search fails loudly (no demo fallback)");

  console.log("\nALL LIVE CHECKS PASSED");
} catch (error) {
  console.error("LIVE TEST FAILED:", error);
  process.exit(1);
}
