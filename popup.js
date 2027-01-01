// popup.js — 设置面板（与页面浮窗共用 chrome.storage.local 的 xrcSettings）v1.3.2
(function () {
  "use strict";
  const R = globalThis.XReplyRules;
  const $ = (id) => document.getElementById(id);
  let settings = R.mergeSettings(null);

  const I18N = {
    zh: {
      title: "X 灌水回复筛查",
      desc: "在 x.com 打开你的「回复」页或「按日期直达」的搜索页，右下角会出现筛查浮窗。删除有两种人工可控模式，都在浮窗里操作。",
      openPanel: "开启 / 打开浮窗（扫描当前 X 页）",
      exitPlugin: "退出插件（彻底关闭浮窗并清掉标记）",
      targetHandle: "目标账号",
      handlePlaceholder: "留空 = 自动识别",
      dateRange: "日期范围（本地时间）",
      clearDates: "清空日期",
      startDate: "开始日期",
      endDate: "结束日期",
      dateJump: "按日期直达（打开 X 搜索列出该时间段的回复）",
      d7: "7天前", d15: "15天前", d30: "30天前", d60: "60天前", d90: "90天前",
      dateHint: "按回复发布日期（本地时间）筛选，留空表示不限。「按日期直达」会先保存设置再跳转。",
      secText: "文字水贴规则",
      enableText: "启用文字水贴规则",
      shortLimit: "过短阈值（有效字数 ≤）",
      secProtect: "① 保护条件：满足任一条 → 绝不预选",
      protectViewsPre: "曝光量 ≥",
      noLimit: "不限",
      keepSuffix: "则保留",
      protectEngage: "高互动保留",
      likesGe: "点赞 ≥",
      orRepliesGe: "或 回复 ≥",
      totalEngGe: "总互动 ≥",
      rrGe: "回复率 ≥",
      erGe: "互动率 ≥",
      secLow: "② 低数据自动标为水贴（默认关闭）",
      viewsLe: "曝光量 ≤",
      rrLe: "回复率 ≤",
      erLe: "互动率 ≤",
      totalEngLe: "总互动数 ≤",
      logicLabel: "关系",
      logicOr: "文字规则 或 低数据（OR）",
      logicAnd: "文字规则 且 低数据（AND）",
      secTypes: "③ 内容类型细节",
      typePhoto: "图片",
      typeGif: "GIF",
      typeVideo: "视频",
      typeQuote: "引用转发",
      optProtect: "保护不删",
      optAny: "不限",
      optOnly: "仅筛此类",
      typesHint: "「保护不删」绝不预选；「仅筛此类」只预选包含所选类型之一的回复；「不限」按文字/数据规则判定。",
      repliesOnly: "仅限回复模式",
      secSlow: "④ 慢速删（模式二）",
      batchLimit: "单批上限",
      batchUnit: "条",
      randomDelay: "随机间隔",
      secUnit: "秒",
      save: "保存",
      reset: "恢复默认",
      authorPre: "好用么？关注 ",
      authorPost: "，获取最新版本",
      stSwitchToX: "请先切换到 x.com 页面再点击此按钮",
      stOpened: "浮窗已打开并重新扫描当前 X 页",
      stInjected: "已向当前 X 页注入并弹出浮窗",
      stInjectFail: "注入失败，请刷新一下 x.com 页面后再试",
      stRefreshX: "请刷新一下 x.com 页面以加载浮窗",
      stExited: "已退出插件，X 页面浮窗和勾选条已清除；随时点上方按钮重新开启",
      stDatesCleared: "已清空日期，点「保存」生效",
      stNeedHandle: "请先填写目标账号 @用户名",
      stJumpedDays: (d, dt) => "已直达 " + d + " 天前（" + dt + "）",
      stOpenedSearch: "已打开按日期搜索页",
      stSaved: "已保存",
      stReset: "已恢复默认",
      langBtn: "EN",
    },
    en: {
      title: "X Reply Cleaner",
      desc: "Open your X Replies tab or a Date Jump search page — the floating panel appears bottom-right with two human-controlled delete modes.",
      openPanel: "Open Panel (Scan Current X Page)",
      exitPlugin: "Exit Extension (Close Panel & Clear Marks)",
      targetHandle: "Target Handle",
      handlePlaceholder: "Blank = auto-detect",
      dateRange: "Date Range (Local Time)",
      clearDates: "Clear",
      startDate: "Start date",
      endDate: "End date",
      dateJump: "Jump by Date (Open X Search for Replies)",
      d7: "7d ago", d15: "15d ago", d30: "30d ago", d60: "60d ago", d90: "90d ago",
      dateHint: "Filter by local post date (blank = no limit). Date Jump saves settings first.",
      secText: "Text Filler Rules",
      enableText: "Enable text filler rules",
      shortLimit: "Short threshold (chars ≤)",
      secProtect: "1. Protection Rules (any match → never pre-selected)",
      protectViewsPre: "Views ≥",
      noLimit: "None",
      keepSuffix: "keep",
      protectEngage: "Protect high engagement",
      likesGe: "Likes ≥",
      orRepliesGe: "or Replies ≥",
      totalEngGe: "Total eng. ≥",
      rrGe: "Reply rate ≥",
      erGe: "Eng. rate ≥",
      secLow: "2. Flag Low Metrics as Filler (off by default)",
      viewsLe: "Views ≤",
      rrLe: "Reply rate ≤",
      erLe: "Eng. rate ≤",
      totalEngLe: "Total eng. ≤",
      logicLabel: "Logic",
      logicOr: "Text rules OR Low metrics (OR)",
      logicAnd: "Text rules AND Low metrics (AND)",
      secTypes: "3. Media & Content Types",
      typePhoto: "Photo",
      typeGif: "GIF",
      typeVideo: "Video",
      typeQuote: "Quote",
      optProtect: "Protect",
      optAny: "Any",
      optOnly: "Only this",
      typesHint: '"Protect" never pre-selects; "Only this" flags only matching types; "Any" follows text/metric rules.',
      repliesOnly: "Replies-only mode",
      secSlow: "4. Slow Delete (Mode 2)",
      batchLimit: "Batch limit",
      batchUnit: "items",
      randomDelay: "Random delay",
      secUnit: "sec",
      save: "Save",
      reset: "Reset",
      authorPre: "Find it useful? Follow ",
      authorPost: " for the latest version",
      stSwitchToX: "Please switch to an x.com tab first",
      stOpened: "Panel opened and re-scanned current X page",
      stInjected: "Injected and opened panel on current X page",
      stInjectFail: "Injection failed — please refresh x.com and try again",
      stRefreshX: "Please refresh x.com to load the panel",
      stExited: "Extension exited and marks cleared. Click above to re-enable anytime.",
      stDatesCleared: "Dates cleared — click Save to apply",
      stNeedHandle: "Please enter your target @handle first",
      stJumpedDays: (d, dt) => "Jumped to " + d + "d ago (" + dt + ")",
      stOpenedSearch: "Opened X date search page",
      stSaved: "Saved",
      stReset: "Reset to defaults",
      langBtn: "中文",
    },
  };

  function curLang() {
    return R.resolveLang(settings.lang);
  }
  function t(key, ...args) {
    const dict = I18N[curLang()] || I18N.zh;
    const v = dict[key];
    return typeof v === "function" ? v(...args) : (v !== undefined ? v : key);
  }

  function applyLang() {
    const lang = curLang();
    document.documentElement.lang = lang === "en" ? "en" : "zh-CN";
    document.title = t("title");
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (k) el.textContent = t(k);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const k = el.getAttribute("data-i18n-placeholder");
      if (k) el.setAttribute("placeholder", t(k));
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const k = el.getAttribute("data-i18n-title");
      if (k) el.setAttribute("title", t(k));
    });
    const lb = $("langToggle");
    if (lb) lb.textContent = t("langBtn");
  }

  const OPT_FIELDS = {
    protectViews: "protectViews", engageTh: "engagementThreshold", protectRR: "protectReplyRate", protectER: "protectEngagementRate",
    lowViews: "lowViewsMax", lowRR: "lowReplyRateMax", lowER: "lowEngagementRateMax", lowEng: "lowEngagementMax",
  };
  const NUM_FIELDS = { short: "shortLimit", likes: "likeThreshold", replies: "replyThreshold", batch: "batchLimit", minDelay: "minDelaySec", maxDelay: "maxDelaySec" };
  const CHK_FIELDS = {
    textOn: "textRulesEnabled", engage: "protectHighEngagement", repliesOnly: "repliesOnly",
    lowViewsOn: "lowViewsEnabled", lowRROn: "lowReplyRateEnabled", lowEROn: "lowEngagementRateEnabled", lowEngOn: "lowEngagementEnabled",
  };
  const SEL_FIELDS = { lowLogic: "lowDataLogic", typePhoto: "typePhoto", typeGif: "typeGif", typeVideo: "typeVideo", typeQuote: "typeQuote" };

  function fill(s) {
    $("handle").value = s.targetHandle ? "@" + s.targetHandle : "";
    $("dateFrom").value = s.dateFrom || "";
    $("dateTo").value = s.dateTo || "";
    for (const [id, key] of Object.entries(OPT_FIELDS)) $(id).value = s[key] === null || s[key] === undefined ? "" : s[key];
    for (const [id, key] of Object.entries(NUM_FIELDS)) $(id).value = s[key];
    for (const [id, key] of Object.entries(CHK_FIELDS)) $(id).checked = !!s[key];
    for (const [id, key] of Object.entries(SEL_FIELDS)) $(id).value = s[key];
    applyLang();
  }

  function collect() {
    const next = Object.assign({}, settings, {
      targetHandle: $("handle").value.replace(/^@/, "").trim(),
      dateFrom: $("dateFrom").value,
      dateTo: $("dateTo").value,
      panelCollapsed: false,
      enabled: true,
    });
    for (const [id, key] of Object.entries(OPT_FIELDS)) next[key] = $(id).value === "" ? null : $(id).value;
    for (const [id, key] of Object.entries(NUM_FIELDS)) next[key] = $(id).value;
    for (const [id, key] of Object.entries(CHK_FIELDS)) next[key] = $(id).checked;
    for (const [id, key] of Object.entries(SEL_FIELDS)) next[key] = $(id).value;
    delete next.protectMedia;
    return R.mergeSettings(next);
  }

  let statusTimer = null;
  function status(msg, isWarn) {
    const el = $("status");
    el.textContent = msg;
    el.classList.toggle("warn", !!isWarn);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { el.textContent = ""; el.classList.remove("warn"); }, 3500);
  }

  function isXUrl(url) {
    return /^https:\/\/(x\.com|twitter\.com)\//i.test(String(url || ""));
  }

  async function activeTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs && tabs[0];
    } catch (e) { return null; }
  }

  async function openPanelOnActiveTab(silentIfNotX) {
    if (!chrome || !chrome.tabs) return false;
    const tab = await activeTab();
    if (!tab || !tab.id || !isXUrl(tab.url)) {
      if (!silentIfNotX) status(t("stSwitchToX"), true);
      return false;
    }
    try {
      const resp = await chrome.tabs.sendMessage(tab.id, { type: "xrc:open" });
      if (resp && resp.ok) {
        if (!silentIfNotX) status(t("stOpened"));
        return true;
      }
    } catch (e) {
      // 内容脚本尚未注入
    }
    try {
      if (chrome.scripting) {
        await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["styles.css"] });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["rules.js", "content.js"] });
        try {
          await chrome.tabs.sendMessage(tab.id, { type: "xrc:open" });
        } catch (_) { /* init auto-opens */ }
        if (!silentIfNotX) status(t("stInjected"));
        return true;
      }
    } catch (e) {
      if (!silentIfNotX) status(t("stInjectFail"), true);
      return false;
    }
    if (!silentIfNotX) status(t("stRefreshX"), true);
    return false;
  }

  function saveSettings(cb) {
    settings = collect();
    chrome.storage.local.set({ xrcSettings: settings }, () => {
      fill(settings);
      if (cb) cb();
    });
  }

  chrome.storage.local.get("xrcSettings", (res) => {
    settings = R.mergeSettings((res && res.xrcSettings) || {});
    fill(settings);
  });

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.xrcSettings) return;
      settings = R.mergeSettings(changes.xrcSettings.newValue || {});
      fill(settings);
    });
  } catch (e) { /* ignore */ }

  $("langToggle").addEventListener("click", () => {
    const nextLang = curLang() === "zh" ? "en" : "zh";
    settings = R.mergeSettings(Object.assign({}, settings, { lang: nextLang }));
    chrome.storage.local.set({ xrcSettings: settings }, () => {
      applyLang();
    });
  });

  $("openPanel").addEventListener("click", () => {
    settings = R.mergeSettings(Object.assign({}, settings, { enabled: true, panelCollapsed: false }));
    chrome.storage.local.set({ xrcSettings: settings }, () => {
      openPanelOnActiveTab(false);
    });
  });

  $("exitPlugin").addEventListener("click", async () => {
    settings = R.mergeSettings(Object.assign({}, settings, { enabled: false }));
    chrome.storage.local.set({ xrcSettings: settings }, async () => {
      const tab = await activeTab();
      if (tab && tab.id && isXUrl(tab.url)) {
        try { await chrome.tabs.sendMessage(tab.id, { type: "xrc:exit" }); } catch (e) { /* ignore */ }
      }
      status(t("stExited"));
    });
  });

  $("clearDates").addEventListener("click", () => {
    $("dateFrom").value = "";
    $("dateTo").value = "";
    status(t("stDatesCleared"));
  });

  $("quickDays").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-days]");
    if (!btn) return;
    const days = parseInt(btn.getAttribute("data-days"), 10);
    if (!Number.isFinite(days) || days <= 0) return;
    const target = R.addDays(R.formatLocalDate(new Date()), -days);
    $("dateFrom").value = "";
    $("dateTo").value = target;
    settings.searchWindowDays = 0;
    settings.searchChunkStart = "";
    saveSettings(async () => {
      let h = settings.targetHandle;
      const tab = await activeTab();
      if (!h && tab && isXUrl(tab.url)) {
        try {
          const resp = await chrome.tabs.sendMessage(tab.id, { type: "xrc:handle" });
          if (resp && resp.handle) h = resp.handle;
        } catch (_) { /* ignore */ }
      }
      if (!h) { status(t("stNeedHandle"), true); return; }
      const url = R.buildDateSearchUrl(h, "", target, { exactUntil: true });
      if (tab && tab.id && chrome.tabs.update) chrome.tabs.update(tab.id, { url });
      else chrome.tabs.create({ url });
      status(t("stJumpedDays", days, target));
    });
  });

  $("dateJump").addEventListener("click", async () => {
    saveSettings(async () => {
      let h = settings.targetHandle;
      const tab = await activeTab();
      if (!h && tab && isXUrl(tab.url)) {
        try {
          const resp = await chrome.tabs.sendMessage(tab.id, { type: "xrc:handle" });
          if (resp && resp.handle) h = resp.handle;
        } catch (e) { /* ignore */ }
        if (!h) {
          const m = String(tab.url).match(/^https:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/with_replies/i);
          if (m) h = m[1];
        }
      }
      if (!h) { status(t("stNeedHandle"), true); return; }
      const url = R.buildDateSearchUrl(h, settings.dateFrom, settings.dateTo);
      if (tab && tab.id && chrome.tabs.update) chrome.tabs.update(tab.id, { url });
      else chrome.tabs.create({ url });
      status(t("stOpenedSearch"));
    });
  });

  $("save").addEventListener("click", () => {
    saveSettings(() => {
      status(t("stSaved"));
      openPanelOnActiveTab(true);
    });
  });

  $("reset").addEventListener("click", () => {
    settings = R.mergeSettings({
      panelCollapsed: false,
      lang: settings.lang,
      followBannerDismissed: settings.followBannerDismissed,
    });
    chrome.storage.local.set({ xrcSettings: settings }, () => {
      fill(settings);
      status(t("stReset"));
    });
  });
})();
