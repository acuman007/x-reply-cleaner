// content.js — X 灌水回复筛查
// v1.3.2：勾选条不再插入横向作者行；同时兼容旧版 X 网页（data-testid）与 2026 年 11–12 月灰度的新版 x-web 网页（几乎没有 data-testid）。
// v1.2.0：识别自己的疑似灌水回复 → 按文字 / 日期 / 曝光 / 回复率 / 互动率 / 内容类型预勾选 → 汇总清单与一键勾选。
// 删除只通过两种人工可控模式、走 X 页面正常点击：
//   模式一「一步到确认框」：打开菜单并点「删除」，停在 X 原生红色确认框前，绝不自动点确认；
//   模式二「慢速删已勾选」：用户二次确认后，随机间隔逐条删已勾选，有单批上限、可暂停/停止、异常自动熔断。
// 绝不调用任何接口，绝不静默批量删除。
(function () {
  "use strict";

  const R = globalThis.XReplyRules;
  if (!R) return;
  if (globalThis.__xrcLoaded) {
    if (typeof globalThis.__xrcEnsureOpen === "function") {
      globalThis.__xrcEnsureOpen();
    }
    return;
  }
  globalThis.__xrcLoaded = true;

  const SEL = {
    tweet: 'article[data-testid="tweet"]',
    text: '[data-testid="tweetText"]',
    userName: '[data-testid="User-Name"]',
    caret: '[data-testid="caret"]',
    like: '[data-testid="like"], [data-testid="unlike"]',
    reply: '[data-testid="reply"]',
    retweet: '[data-testid="retweet"], [data-testid="unretweet"]',
    bookmark: '[data-testid="bookmark"], [data-testid="removeBookmark"]',
    photo: '[data-testid="tweetPhoto"]',
    video: '[data-testid="videoPlayer"], [data-testid="videoComponent"]',
    gifPlayer: '[data-testid="gifPlayer"]',
    toast: '[data-testid="toast"]',
    switcher: '[data-testid="SideNav_AccountSwitcher_Button"]',
    quote: '[data-testid="quoteTweet"]',
    // v1.3.2 新版 x-web
    likeNew: '[data-engagement-action="like"]',
    replyNew: '[data-engagement-action="reply"]',
    retweetNew: '[data-engagement-action="retweet"]',
    bookmarkNew: '[data-engagement-action="bookmark"]',
    viewsNew: '[data-engagement-action="generic"]',
    textNew: 'div.whitespace-pre-wrap[dir="auto"], div[dir="auto"].whitespace-pre-wrap, div[lang].whitespace-pre-wrap',
    embedded: '[data-slot="embedded-tweet-frame"]',
    composer: 'form, [data-composer]',
  };

  // ---------- v1.3.2：新旧 DOM 通用判断 ----------
  // 元素所属的最近 <article>（新旧版都用裸 article 判断，不再依赖 data-testid="tweet"）
  function ownerArticle(el) {
    return el && el.closest ? el.closest("article") : null;
  }
  // 详情页回复框 <form><div data-composer="v1"> 可能嵌在 <article> 里，以及插件自己的勾选条，一律忽略
  function inIgnoredZone(el) {
    return !!(el && el.closest && el.closest("form, [data-composer], .xrc-bar, #xrc-panel"));
  }
  // 顶层推文 article：不是嵌套的引用帖 article，不在引用框里，也不在回复框里
  function isTopLevelArticle(a) {
    if (!a || a.tagName !== "ARTICLE") return false;
    const parentArt = a.parentElement && a.parentElement.closest("article");
    if (parentArt) return false;
    if (a.closest(SEL.embedded)) return false;
    if (a.closest(SEL.composer)) return false;
    return true;
  }
  // 统一的推文发现：旧版 article[data-testid="tweet"] 与新版裸 <article> 都包含在内，去重、保持文档顺序
  function findTweetArticles() {
    const out = [];
    for (const a of document.querySelectorAll("article")) {
      if (isTopLevelArticle(a)) out.push(a);
    }
    return out;
  }

  let settings = R.mergeSettings(null);
  // tweetId -> { checked, manual, flagged, reasons, protectedBy, date, outOfDateRange, deleted, order }
  const state = new Map();
  let orderCounter = 0;
  let cursorId = null; // 上次定位的 tweetId
  let scanTimer = null;
  let ui = null;
  let detectedHandle = "";

  // ---------- v1.3.0：中/英双语词典与温和引导 ----------
  const I18N = {
    zh: {
      capsule: "🧹 灌水筛查",
      capsuleTitle: "展开 X 灌水回复筛查",
      panelTitle: "X 灌水回复筛查",
      langBtn: "EN",
      langTitle: "Switch to English",
      settingsTitle: "规则设置",
      collapseTitle: "最小化折叠",
      exitTitle: "退出插件（彻底关闭浮窗并清掉勾选条；下次点浏览器工具栏图标可重新开启）",
      followPre: "好用么？关注 ",
      followPost: "，获取最新版本",
      followBtn: "关注",
      followDismiss: "不再提示",
      notOnReplies: "当前不在「回复」页：",
      gotoReplies: "去我的回复页",
      targetLabel: "目标账号：",
      handlePlaceholder: "@自动识别",
      dateRange: "日期范围（本地时间）",
      clearDates: "清空日期",
      startDate: "开始日期",
      endDate: "结束日期",
      dateJump: "按日期直达",
      dateJumpTitle: "跳到 X 搜索页，直接列出这段日期内你的全部回复",
      searchWindow: "搜索窗口",
      win0: "整段（默认）",
      win1: "1 天（从起始日）",
      win3: "3 天（从起始日）",
      win7: "7 天（从起始日）",
      prevChunk: "← 上一段",
      nextChunk: "下一段 →",
      quickJump: "快捷直达",
      d7: "7天前", d15: "15天前", d30: "30天前", d60: "60天前", d90: "90天前",
      datesHint: "「按日期直达」会打开 X 搜索；选 1/3/7 天窗口后会先直达起始日期，再用「下一段 →」往后逐段清。",
      statFlagged: "筛出疑似",
      statChecked: "剩余已勾选",
      statDeleted: "本次已删除",
      selectFlagged: "全选疑似水贴",
      clearChecked: "清空勾选",
      selectPage: "全选本页回复",
      listToggleOpen: "水贴汇总清单 ▴",
      listToggleClosed: "水贴汇总清单 ▾",
      listHead: "汇总清单（疑似水贴 + 已勾选）",
      mode1Btn: "一步到确认框（下一条）",
      mode1Title: "定位下一条已勾选，打开 ... 菜单并点删除，停在红色确认框前由你亲自确认",
      mode2Btn: "慢速删已勾选",
      mode2Title: "二次确认后，按随机间隔逐条删除已勾选回复",
      nextBtn: "定位下一条已勾选",
      menuCurBtn: "展开该条菜单",
      rescanBtn: "重新扫描",
      confirmGo: "确认开始",
      confirmCancel: "取消",
      pauseBtn: "暂停",
      resumeBtn: "继续",
      stopBtn: "立即停止",
      mainHint: "模式一停在 X 红色确认框前，由你亲自点最后的「删除」；模式二需你二次确认后才开始，随机间隔、单批上限、随时可停。插件不调用任何接口。",
      secText: "文字水贴规则",
      enableText: "启用文字水贴规则（纯表情/超短/模板词/重复水字）",
      shortLimit: "过短阈值（有效字数 ≤）",
      secProtect: "① 保护条件：满足任一条 → 绝不预选",
      protectViewsPre: "曝光量 ≥",
      noLimit: "不限",
      keepSuffix: "则保留",
      protectEngagePre: "高互动保留：点赞 ≥",
      orRepliesGe: "或 回复 ≥",
      totalEngGe: "总互动 ≥",
      rrGe: "回复率 ≥",
      orErGe: "% 或 互动率 ≥",
      pctKeepSuffix: "% 则保留",
      secLow: "② 低数据自动标为水贴（默认关闭）",
      viewsLe: "曝光量 ≤",
      rrLe: "回复率 ≤",
      erLe: "互动率 ≤",
      totalEngLe: "总互动数 ≤",
      logicRow: "文字规则与低数据的关系：",
      logicOr: "满足文字规则 或 低数据（OR）",
      logicAnd: "同时满足文字规则 且 低数据（AND）",
      secTypes: "③ 内容类型细节",
      typePhoto: "图片",
      typeGif: "GIF",
      typeVideo: "视频",
      typeQuote: "引用转发",
      optProtect: "保护不删",
      optAny: "不限",
      optOnly: "仅筛此类",
      typesNote: "「保护不删」：含该类型的回复绝不预选。「仅筛此类」：只预选包含所选类型之一的回复。「不限」：按文字/数据规则正常判定。",
      repliesOnly: "仅限回复模式",
      secSlow: "④ 慢速删（模式二）",
      batchLimit: "单批上限",
      batchSuffix: "条（1～50）",
      randomDelay: "随机间隔",
      delaySuffix: "秒（最少 3 秒）",
      wordsTitle: "模板词库（点击 × 删除，可添加自定义词）",
      wordPlaceholder: "添加自定义词，回车确认",
      addWordBtn: "添加",
      resetBtn: "恢复默认词库和设置",
      footerPre: "好用么？关注 ",
      footerPost: "，获取最新版本",
      // Inline bar
      barDelete: "待删",
      barMenu: "展开菜单",
      barMenuTitle: "只展开这条回复的“...”菜单，删除需你自己点击",
      tagOutDate: "不在日期范围",
      tagProtect: (p) => "保护：" + p,
      tagManual: (checked) => "手动" + (checked ? "勾选" : "取消"),
      // Flashes & status
      flNoChecked: "没有已勾选的回复",
      flNotVisibleAll: "已勾选的回复当前都不在页面上，请上下滚动页面让它重新加载",
      flNotVisibleOne: "这条当前不在页面上，请滚动页面",
      flNoCaret: "没找到这条的“...”按钮",
      flNeedHandleGoto: "未自动识别到账号，请先在下方填写你的 @用户名",
      flLocateFirst: "请先点「定位下一条已勾选」",
      flNeedHandleScan: "未识别到目标账号，请在上方填写你的 @用户名",
      flNoMatchTarget: (total, target) => "页面共 " + total + " 条推文，未匹配到 @" + target + "（可核对上方目标账号）",
      flScannedHit: (target, own, flagged) => "已扫描 @" + target + " 共 " + own + " 条，筛出 " + flagged + " 条疑似水贴",
      noDate: "无日期",
      flOutDatePart: (n, cfgSpan, pageSpan) => n + " 条不在日期范围（设置 " + cfgSpan + "，本页 " + pageSpan + "）",
      flProtPart: (n) => n + " 条命中保护条件",
      flScannedZero: (own, parts) => "已扫描 " + own + " 条，命中 0 条" + (parts.length ? "（" + parts.join("，") + "）" : "（均未命中当前水贴规则）"),
      flManualStop: "已手动停止",
      flDatesCleared: "已清空日期范围",
      winNeedStart: (d) => "请先选起始日期，点「按日期直达」会从起始日开始按 " + d + " 天切段",
      winStatus: (span, dateTo) => "当前窗口：" + span + (dateTo ? "（截止 " + dateTo + "）" : ""),
      flNeedHandle: "未识别到账号，请先填写你的 @用户名",
      flAtEnd: "已经到截止日期了",
      flAtStart: "已经在起始日期了",
      flSelectedFlagged: (n) => "已勾选 " + n + " 条疑似水贴（可在清单里取消不想删的）",
      flClearedChecked: "已清空勾选",
      flSelectedPage: (n) => "已勾选本页 " + n + " 条自己的回复",
      noText: "（无文字）",
      notOnPageTitle: "当前不在页面上",
      locateBtn: "定位",
      listCount: (total, checked) => "共 " + total + " 条，已勾选 " + checked + " 条",
      reasonStopped: "已停止",
      reasonNotOnPage: "该条当前不在页面上",
      reasonConfirmExists: "页面上已有确认框，请先处理它",
      reasonNoCaret: "找不到这条的“...”按钮",
      reasonNoDeleteItem: "没找到「删除 / Delete」菜单项",
      reasonNoConfirm: "没出现删除确认框",
      flMode2Running: "慢速删正在进行，请先停止",
      flMode2RunningShort: "慢速删正在进行",
      flHandleConfirmFirst: "请先在当前确认框里亲自点「删除」或「取消」",
      flNotVisibleScroll: "已勾选的回复当前都不在页面上，请滚动页面",
      flMode1Stop: (r) => "模式一停止：" + r,
      flMode1Ready: "已停在 X 的删除确认框前：请你亲自点红色「删除」，或点「取消」。",
      mode2ConfirmText: (total, vis, n, batch, minD, maxD) =>
        "将慢速删除已勾选的回复：当前已勾选 " + total + " 条（页面上可见 " + vis + " 条），本批最多删 " + n +
        " 条（单批上限 " + batch + "），每条之间随机等待 " + minD + "～" + maxD +
        " 秒。执行中可随时暂停或立即停止；遇到菜单缺失或限流提示会自动停止。确定开始？",
      secLeft: (s) => "（" + s + " 秒）",
      pausedPrefix: "已暂停 · ",
      stoppingText: "正在停止…",
      preparingText: "准备中…",
      batchLimitReached: (limit) => "已达到单批上限 " + limit + " 条，自动停止",
      rateLimitDetected: (err) => "检测到限流/错误提示，已自动停止：" + err,
      batchAllVisibleDone: "本批已处理完当前页面上所有已勾选的回复",
      processingItem: (idx, done, limit) => "正在处理第 " + idx + " 条（本批已删 " + done + "/" + limit + "）",
      autoStopReason: (r) => "自动停止：" + r,
      confirmClosed: "自动停止：确认框已被关闭，请手动检查",
      confirmNotDelete: "自动停止：确认框按钮不是「删除」，请手动检查",
      stillOnPage: "自动停止：删除后该条仍在页面上，请手动检查",
      waitingNext: (done, limit) => "本批已删 " + done + "/" + limit + "，等待下一条",
      exceptionStop: (e) => "自动停止：出现异常 " + e,
      mode2Summary: (msg, done, rem, skipped) =>
        msg + "。本批删除 " + done + " 条，剩余已勾选 " + rem + " 条" +
        (skipped ? "（其中 " + skipped + " 条当前不在页面上，已跳过）" : ""),
      exitedPlugin: "已退出插件",
      reopenedMsg: "浮窗已打开并重新扫描",
      openedMsg: "已开启并重新扫描当前页面",
      logicBothOff: "当前：文字规则和低数据条件都关闭，不会自动预选任何回复。",
      logicLowOnly: "当前：只按低数据条件预选（文字规则已关闭）。",
      logicTextOnly: "当前：只按文字规则预选（低数据条件未开启）。",
      logicBothAnd: "当前：必须同时满足文字规则和任一低数据条件，才会预选。",
      logicBothOr: "当前：满足文字规则，或满足任一低数据条件，就会预选。",
      logicPriority: " 保护条件和日期范围始终优先：被保护或不在日期内的绝不预选。",
      deleteWordTitle: "删除",
      detectedManual: "（手动）",
      detectedAuto: (h) => "自动识别：@" + h,
      detectedNone: "未识别，请手动填写",
    },
    en: {
      capsule: "🧹 Reply Cleaner",
      capsuleTitle: "Expand X Reply Cleaner",
      panelTitle: "X Reply Cleaner",
      langBtn: "中文",
      langTitle: "切换为中文",
      settingsTitle: "Rules & Settings",
      collapseTitle: "Minimize",
      exitTitle: "Exit extension (close panel & clear marks; click toolbar icon to reopen)",
      followPre: "Find it useful? Follow ",
      followPost: " for the latest version",
      followBtn: "Follow",
      followDismiss: "Dismiss",
      notOnReplies: "Not on Replies tab:",
      gotoReplies: "Go to Replies",
      targetLabel: "Handle:",
      handlePlaceholder: "@auto-detect",
      dateRange: "Date Range (Local Time)",
      clearDates: "Clear",
      startDate: "Start date",
      endDate: "End date",
      dateJump: "Jump by Date",
      dateJumpTitle: "Open X Search listing all your replies in this date range",
      searchWindow: "Window",
      win0: "Full range",
      win1: "1 day (from start)",
      win3: "3 days (from start)",
      win7: "7 days (from start)",
      prevChunk: "← Prev",
      nextChunk: "Next →",
      quickJump: "Quick Jump",
      d7: "7d ago", d15: "15d ago", d30: "30d ago", d60: "60d ago", d90: "90d ago",
      datesHint: '"Jump by Date" opens X Search; with a 1/3/7d window, step forward with "Next →".',
      statFlagged: "Flagged",
      statChecked: "Checked",
      statDeleted: "Deleted",
      selectFlagged: "Select Suspected",
      clearChecked: "Clear Selection",
      selectPage: "Select Page Replies",
      listToggleOpen: "Summary List ▴",
      listToggleClosed: "Summary List ▾",
      listHead: "Summary (Flagged + Checked)",
      mode1Btn: "Step to Confirm (Next)",
      mode1Title: "Locate next checked reply, open menu & click Delete, stop before X's red confirm dialog",
      mode2Btn: "Slow Delete Checked",
      mode2Title: "After confirmation, slowly delete checked replies with randomized delays",
      nextBtn: "Locate Next Checked",
      menuCurBtn: "Open Menu",
      rescanBtn: "Rescan",
      confirmGo: "Confirm & Start",
      confirmCancel: "Cancel",
      pauseBtn: "Pause",
      resumeBtn: "Resume",
      stopBtn: "Stop Now",
      mainHint: 'Mode 1 stops before X\'s red Delete modal so you confirm manually; Mode 2 requires confirmation, uses random delays & batch limits, and stops anytime. Zero API calls.',
      secText: "Text Filler Rules",
      enableText: "Enable text rules (emoji-only / short / templates / repetition)",
      shortLimit: "Short threshold (chars ≤)",
      secProtect: "1. Protection Rules (any match → never pre-selected)",
      protectViewsPre: "Views ≥",
      noLimit: "None",
      keepSuffix: "keep",
      protectEngagePre: "High engagement: Likes ≥",
      orRepliesGe: "or Replies ≥",
      totalEngGe: "Total eng. ≥",
      rrGe: "Reply rate ≥",
      orErGe: "% or Eng. rate ≥",
      pctKeepSuffix: "% keep",
      secLow: "2. Flag Low Metrics as Filler (off by default)",
      viewsLe: "Views ≤",
      rrLe: "Reply rate ≤",
      erLe: "Eng. rate ≤",
      totalEngLe: "Total eng. ≤",
      logicRow: "Combine text & low metrics:",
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
      typesNote: '"Protect": never pre-selected. "Only this": flag only matching types. "Any": follow text/metric rules.',
      repliesOnly: "Replies-only mode",
      secSlow: "4. Slow Delete (Mode 2)",
      batchLimit: "Batch limit",
      batchSuffix: "items (1–50)",
      randomDelay: "Random delay",
      delaySuffix: "sec (min 3s)",
      wordsTitle: "Filler Dictionary (click × to remove, or add custom words)",
      wordPlaceholder: "Add custom word, press Enter",
      addWordBtn: "Add",
      resetBtn: "Reset Defaults & Dictionary",
      footerPre: "Find it useful? Follow ",
      footerPost: " for the latest version",
      // Inline bar
      barDelete: "Delete",
      barMenu: "Open menu",
      barMenuTitle: 'Only opens this reply\'s "..." menu; you click Delete yourself',
      tagOutDate: "Outside date range",
      tagProtect: (p) => "Protected: " + p,
      tagManual: (checked) => checked ? "Manual check" : "Manual skip",
      // Flashes & status
      flNoChecked: "No checked replies",
      flNotVisibleAll: "No checked replies are visible on screen — scroll up/down to load them",
      flNotVisibleOne: "This reply is not currently visible — please scroll",
      flNoCaret: 'Could not find the "..." button for this reply',
      flNeedHandleGoto: "Handle not detected — please enter your @handle below",
      flLocateFirst: 'Click "Locate Next Checked" first',
      flNeedHandleScan: "Target handle not detected — please enter your @handle above",
      flNoMatchTarget: (total, target) => "Found " + total + " posts on page, none matching @" + target + " (check target handle above)",
      flScannedHit: (target, own, flagged) => "Scanned " + own + " replies by @" + target + ", flagged " + flagged + " suspected filler",
      noDate: "no date",
      flOutDatePart: (n, cfgSpan, pageSpan) => n + " outside date range (set " + cfgSpan + ", page " + pageSpan + ")",
      flProtPart: (n) => n + " protected by rules",
      flScannedZero: (own, parts) => "Scanned " + own + " replies, 0 flagged" + (parts.length ? " (" + parts.join("; ") + ")" : " (none matched current filler rules)"),
      flManualStop: "Stopped manually",
      flDatesCleared: "Date range cleared",
      winNeedStart: (d) => "Pick a start date first to step in " + d + "-day windows",
      winStatus: (span, dateTo) => "Window: " + span + (dateTo ? " (until " + dateTo + ")" : ""),
      flNeedHandle: "Handle not detected — please enter your @handle first",
      flAtEnd: "Already at the end date",
      flAtStart: "Already at the start date",
      flSelectedFlagged: (n) => "Checked " + n + " suspected filler replies (uncheck any in the list)",
      flClearedChecked: "Cleared all selections",
      flSelectedPage: (n) => "Checked " + n + " of your replies on this page",
      noText: "(no text)",
      notOnPageTitle: "Not currently on page",
      locateBtn: "Locate",
      listCount: (total, checked) => total + " total, " + checked + " checked",
      reasonStopped: "Stopped",
      reasonNotOnPage: "Reply is not currently visible on page",
      reasonConfirmExists: "A confirmation dialog is already open — handle it first",
      reasonNoCaret: 'Could not find "..." button',
      reasonNoDeleteItem: 'Could not find "Delete" menu item',
      reasonNoConfirm: "Delete confirmation dialog did not appear",
      flMode2Running: "Slow Delete is running — stop it first",
      flMode2RunningShort: "Slow Delete is already running",
      flHandleConfirmFirst: 'Please click "Delete" or "Cancel" on the open dialog first',
      flNotVisibleScroll: "No checked replies are visible — please scroll",
      flMode1Stop: (r) => "Mode 1 stopped: " + r,
      flMode1Ready: 'Stopped at X\'s Delete confirmation dialog — click red "Delete" or "Cancel" yourself.',
      mode2ConfirmText: (total, vis, n, batch, minD, maxD) =>
        "Slow Delete checked replies: " + total + " checked (" + vis + " visible), up to " + n +
        " this batch (limit " + batch + "), random " + minD + "–" + maxD +
        "s delay between items. Pause/stop anytime; auto-stops on missing menu or rate limit. Start?",
      secLeft: (s) => " (" + s + "s)",
      pausedPrefix: "Paused · ",
      stoppingText: "Stopping…",
      preparingText: "Preparing…",
      batchLimitReached: (limit) => "Reached batch limit (" + limit + "), auto-stopped",
      rateLimitDetected: (err) => "Rate limit / error detected, auto-stopped: " + err,
      batchAllVisibleDone: "Finished all visible checked replies on this page",
      processingItem: (idx, done, limit) => "Processing #" + idx + " (deleted " + done + "/" + limit + ")",
      autoStopReason: (r) => "Auto-stopped: " + r,
      confirmClosed: "Auto-stopped: confirmation dialog was closed",
      confirmNotDelete: 'Auto-stopped: dialog button is not "Delete"',
      stillOnPage: "Auto-stopped: reply remained on page after delete",
      waitingNext: (done, limit) => "Deleted " + done + "/" + limit + ", waiting for next",
      exceptionStop: (e) => "Auto-stopped: error " + e,
      mode2Summary: (msg, done, rem, skipped) =>
        msg + ". Deleted " + done + " this batch, " + rem + " checked remaining" +
        (skipped ? " (" + skipped + " off-screen skipped)" : ""),
      exitedPlugin: "Extension exited",
      reopenedMsg: "Panel opened and re-scanned",
      openedMsg: "Panel opened and re-scanned current page",
      logicBothOff: "Current: both text rules and low-metric rules are off — nothing will be auto-flagged.",
      logicLowOnly: "Current: flagging by low metrics only (text rules off).",
      logicTextOnly: "Current: flagging by text rules only (low metrics off).",
      logicBothAnd: "Current: must match BOTH text rules AND any low-metric rule to be flagged.",
      logicBothOr: "Current: flagged when matching text rules OR any low-metric rule.",
      logicPriority: " Protection rules & date range always take priority.",
      deleteWordTitle: "Remove",
      detectedManual: "(manual)",
      detectedAuto: (h) => "Auto: @" + h,
      detectedNone: "Not detected — enter manually",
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
    if (!ui) return;
    ui.querySelectorAll("[data-i18n]").forEach((el) => {
      const k = el.getAttribute("data-i18n");
      if (k) el.textContent = t(k);
    });
    ui.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const k = el.getAttribute("data-i18n-placeholder");
      if (k) el.setAttribute("placeholder", t(k));
    });
    ui.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const k = el.getAttribute("data-i18n-title");
      if (k) el.setAttribute("title", t(k));
    });
    const listBtn = ui.querySelector(".xrc-list-toggle");
    if (listBtn) listBtn.textContent = listOpen ? t("listToggleOpen") : t("listToggleClosed");
    const fb = ui.querySelector(".xrc-follow-banner");
    if (fb) fb.hidden = !!settings.followBannerDismissed;
    renderWindowControls();
    renderSettings();
    renderPanel();
    if (runner.active) renderRunStatus();
  }

  // ---------- 工具 ----------
  const storage = {
    get() {
      return new Promise((resolve) => {
        try {
          if (!chrome || !chrome.storage || !chrome.storage.local) {
            resolve({});
            return;
          }
          chrome.storage.local.get("xrcSettings", (res) => resolve((res && res.xrcSettings) || {}));
        } catch (e) { resolve({}); }
      });
    },
    set(obj, cb) {
      let done = false;
      const finish = () => { if (!done) { done = true; if (cb) cb(); } };
      try {
        if (chrome && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ xrcSettings: obj }, finish);
          if (cb) setTimeout(finish, 300);
          return;
        }
      } catch (e) { /* ignore */ }
      finish();
    },
  };

  function saveSettings(cb) {
    storage.set(settings, cb);
  }

  function normHandle(h) {
    return String(h || "").replace(/^@/, "").trim().toLowerCase();
  }

  function pathParts() {
    return location.pathname.split("/").filter(Boolean);
  }

  const RESERVED = new Set(["home", "explore", "notifications", "messages", "i", "search", "settings",
    "compose", "intent", "hashtag", "lists", "communities", "jobs", "tos", "privacy"]);

  function detectHandle() {
    const parts = pathParts();
    const sh = searchQueryHandle();
    if (sh) return sh;
    if (parts.length >= 2 && parts[1].toLowerCase() === "with_replies" && !RESERVED.has(parts[0].toLowerCase())) {
      return parts[0];
    }
    const sw = document.querySelector(SEL.switcher);
    if (sw) {
      const m = (sw.textContent || "").match(/@([A-Za-z0-9_]{1,15})/);
      if (m) return m[1];
      const av = sw.querySelector('[data-testid^="UserAvatar-Container-"]');
      if (av) {
        const id = av.getAttribute("data-testid") || "";
        const h = id.replace("UserAvatar-Container-", "");
        if (h && h !== "unknown") return h;
      }
    }
    // 备用：左侧「个人资料」链接
    const prof = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    if (prof) {
      const href = prof.getAttribute("href") || "";
      const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
      if (m) return m[1];
    }
    // v1.3.2 新版 x-web：左侧「个人资料 / Profile」导航链接
    for (const link of document.querySelectorAll('a[aria-label="Profile"], a[aria-label="个人资料"], a[aria-label="個人資料"], nav a[href^="/"], [role="navigation"] a[href^="/"]')) {
      const label = link.getAttribute("aria-label") || "";
      if (!/^(Profile|个人资料|個人資料)$/i.test(label.trim()) && !link.matches('a[aria-label="Profile"], a[aria-label="个人资料"], a[aria-label="個人資料"]')) continue;
      const href = link.getAttribute("href") || "";
      const m = href.match(/^\/([A-Za-z0-9_]{1,15})$/);
      if (m && !RESERVED.has(m[1].toLowerCase())) return m[1];
    }
    // v1.3.2 新版 x-web：侧边栏账号按钮里显示的 @handle
    for (const el of document.querySelectorAll('nav button, nav a, [role="navigation"] button, [role="navigation"] a, aside button, header button, button[aria-haspopup="menu"]')) {
      if (el.closest("article, main, #xrc-panel")) continue;
      const m = (el.textContent || "").match(/@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_])/);
      if (m) return m[1];
    }
    return "";
  }

  function targetHandle() {
    return normHandle(settings.targetHandle) || normHandle(detectedHandle);
  }

  // 搜索页且查询里含 filter:replies → 视同「回复」页（按日期直达跳到的就是这种页面）
  function onRepliesSearch() {
    const parts = pathParts();
    if (!parts.length || parts[0].toLowerCase() !== "search") return false;
    let q = "";
    try { q = new URLSearchParams(location.search).get("q") || ""; } catch (e) { q = location.search; }
    return /filter:replies/i.test(q);
  }

  function searchQueryHandle() {
    const p0 = pathParts()[0];
    if (!p0 || p0.toLowerCase() !== "search") return "";
    let q = "";
    try { q = new URLSearchParams(location.search).get("q") || ""; } catch (e) { /* ignore */ }
    const m = q.match(/(?:^|\s)from:([A-Za-z0-9_]{1,15})/i);
    return m ? m[1] : "";
  }

  function onWithReplies() {
    const parts = pathParts();
    return (parts.length >= 2 && parts[1].toLowerCase() === "with_replies") || onRepliesSearch();
  }

  function statusInfoFromHref(href) {
    const m = String(href || "").match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/);
    return m ? { handle: m[1], id: m[2] } : null;
  }

  // 新版引用卡片：article 内部的 div[role="link"][data-href*="/status/"]（外层时间线包裹 article 的 div[role="link"] 不算）
  function isNewQuoteLink(link, article) {
    if (!link || !article || link === article) return false;
    if (!article.contains(link)) return false;
    const dh = link.getAttribute("data-href") || "";
    return /\/status\/\d+/.test(dh);
  }

  function isInsideQuoteCard(el, article) {
    if (!el || !article) return false;
    // v1.3.2 新版：嵌套在本 article 里的引用帖 <article>，或引用框容器
    const owner = ownerArticle(el);
    if (owner && owner !== article && article.contains(owner)) return true;
    const emb = el.closest && el.closest(SEL.embedded);
    if (emb && article.contains(emb)) return true;
    const qt = el.closest(SEL.quote);
    if (qt && article.contains(qt) && qt !== article) return true;
    let linkCard = el.closest('div[role="link"]');
    while (linkCard && article.contains(linkCard) && linkCard !== article) {
      if (linkCard.querySelector(SEL.text) || linkCard.querySelector(SEL.userName)) {
        return true;
      }
      if (isNewQuoteLink(linkCard, article)) return true;
      linkCard = linkCard.parentElement && linkCard.parentElement.closest('div[role="link"]');
    }
    return false;
  }

  // 提取本条回复自身的 <time> 元素，避开嵌套引用帖里的 <time>
  function ownTimeElement(article) {
    const un = article.querySelector(SEL.userName);
    if (un && ownerArticle(un) === article && !isInsideQuoteCard(un, article) && !inIgnoredZone(un)) {
      const t = un.querySelector("time[datetime]") || un.querySelector("time");
      if (t && ownerArticle(t) === article && !isInsideQuoteCard(t, article)) return t;
    }
    for (const t of article.querySelectorAll("time[datetime], time")) {
      if (ownerArticle(t) !== article) continue;
      if (isInsideQuoteCard(t, article)) continue;
      if (inIgnoredZone(t)) continue;
      return t;
    }
    return null;
  }

  function ownDatetime(article) {
    const t = ownTimeElement(article);
    return t ? (t.getAttribute("datetime") || "") : "";
  }

  // 取这条推文自身的作者和 ID（优先本条推文的时间戳链接）
  function tweetIdentity(article) {
    const time = ownTimeElement(article);
    const a = time && time.closest('a[href*="/status/"]');
    if (a) {
      const info = statusInfoFromHref(a.getAttribute("href"));
      if (info) return info;
    }
    const un = article.querySelector(SEL.userName);
    if (un && ownerArticle(un) === article && !isInsideQuoteCard(un, article) && !inIgnoredZone(un)) {
      for (const link of un.querySelectorAll('a[href*="/status/"]')) {
        const info = statusInfoFromHref(link.getAttribute("href"));
        if (info) return info;
      }
      for (const link of un.querySelectorAll('a[href^="/"]')) {
        const m = (link.getAttribute("href") || "").match(/^\/([A-Za-z0-9_]{1,15})$/);
        if (m) {
          const any = article.querySelector('a[href*="/' + m[1] + '/status/"]');
          const info = any && statusInfoFromHref(any.getAttribute("href"));
          if (info) return info;
        }
      }
    }
    // ---------- v1.3.2 新版 x-web 兜底 ----------
    const usable = (link) => link && ownerArticle(link) !== undefined && !inIgnoredZone(link)
      && !(ownerArticle(link) && ownerArticle(link) !== article)
      && !isInsideQuoteCard(link, article)
      && !(link.closest(SEL.embedded) && article.contains(link.closest(SEL.embedded)));
    // 1) 时间线外层包裹 div[role="link"][data-href="/handle/status/id"]
    const wrapper = article.closest("[data-href]");
    if (wrapper && !article.contains(wrapper)) {
      const info = statusInfoFromHref(wrapper.getAttribute("data-href"));
      if (info && !wrapper.closest(SEL.embedded)) return info;
    }
    if (article.hasAttribute("data-href")) {
      const info = statusInfoFromHref(article.getAttribute("data-href"));
      if (info) return info;
    }
    // 2) 时间线里 article 旁边的隐藏链接 a[aria-hidden="true"][href*="/status/"]
    const parent = article.parentElement;
    if (parent) {
      // 只看紧挨着本 article 的前后兄弟节点，避免同一个列表容器里拿到别的推文的链接
      const sibs = [];
      for (let n = article.previousElementSibling; n; n = n.previousElementSibling) sibs.push(n);
      for (let n = article.nextElementSibling; n; n = n.nextElementSibling) sibs.push(n);
      for (const sib of sibs) {
        if (sib.tagName === "ARTICLE" || sib.querySelector("article")) continue;
        const links = [];
        if (sib.matches('a[aria-hidden="true"][href*="/status/"]')) links.push(sib);
        links.push(...sib.querySelectorAll('a[aria-hidden="true"][href*="/status/"]'));
        for (const link of links) {
          if (inIgnoredZone(link) || link.closest(SEL.embedded)) continue;
          const info = statusInfoFromHref(link.getAttribute("href"));
          if (info) return info;
        }
      }
    }
    // 3) 详情页主推文等：article 内部的状态链接（排除引用帖、回复框、插件勾选条）
    const own = [];
    for (const link of article.querySelectorAll('a[href*="/status/"]')) {
      if (ownerArticle(link) !== article) continue;
      if (!usable(link)) continue;
      const info = statusInfoFromHref(link.getAttribute("href"));
      if (info) own.push({ link, info });
    }
    if (own.length) {
      // 优先带 <time> 的链接，其次隐藏链接，再次第一个
      const withTime = own.find((o) => o.link.querySelector("time"));
      if (withTime) return withTime.info;
      const hidden = own.find((o) => o.link.getAttribute("aria-hidden") === "true");
      if (hidden) return hidden.info;
      return own[0].info;
    }
    return null;
  }

  function ownText(article) {
    // 只取属于本 article 的第一个 tweetText（排除引用帖里的文字）
    for (const el of article.querySelectorAll(SEL.text)) {
      const owner = ownerArticle(el);
      if (owner === article && !inIgnoredZone(el) && !isInsideQuoteCard(el, article) && !el.closest('[role="link"]')) {
        let t = "";
        for (const node of el.childNodes) t += nodeText(node);
        return t;
      }
    }
    // v1.3.2 新版 x-web：正文是 div.whitespace-pre-wrap
    for (const el of article.querySelectorAll(SEL.textNew)) {
      if (ownerArticle(el) !== article) continue;
      if (inIgnoredZone(el)) continue;
      if (isInsideQuoteCard(el, article)) continue;
      const rl = el.closest('[role="link"]');
      if (rl && article.contains(rl) && rl !== article) continue;
      // 跳过嵌套在另一个候选正文里的元素
      let t = "";
      for (const node of el.childNodes) t += nodeText(node);
      return t;
    }
    return "";
  }

  function nodeText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || "";
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    if (node.tagName === "IMG") return node.getAttribute("alt") || "";
    let t = "";
    for (const c of node.childNodes) t += nodeText(c);
    return t;
  }

  function ownEls(article, selector) {
    const out = [];
    for (const el of article.querySelectorAll(selector)) {
      if (ownerArticle(el) !== article) continue;
      if (inIgnoredZone(el)) continue;
      if (isInsideQuoteCard(el, article)) continue;
      out.push(el);
    }
    return out;
  }

  function quoteCards(article) {
    const cards = [];
    for (const qt of article.querySelectorAll(SEL.quote)) {
      if (ownerArticle(qt) === article && !inIgnoredZone(qt)) cards.push(qt);
    }
    for (const link of article.querySelectorAll('div[role="link"]')) {
      if (ownerArticle(link) !== article) continue;
      if (inIgnoredZone(link)) continue;
      if (link.querySelector(SEL.text) || link.querySelector(SEL.userName) || link.querySelector(SEL.photo)) cards.push(link);
      else if (isNewQuoteLink(link, article) && !isInsideQuoteCard(link.parentElement, article)) cards.push(link);
    }
    // v1.3.2 新版：嵌套引用帖 <article> 与引用框
    for (const nested of article.querySelectorAll("article")) {
      if (nested !== article && !inIgnoredZone(nested)) cards.push(nested);
    }
    for (const emb of article.querySelectorAll(SEL.embedded)) {
      if (!inIgnoredZone(emb) && !emb.parentElement.closest("article article")) cards.push(emb);
    }
    return cards;
  }

  function hasQuote(article) {
    return quoteCards(article).length > 0;
  }

  function isGifContainer(el) {
    if (!el) return false;
    if (el.matches && el.matches(SEL.gifPlayer)) return true;
    if (el.querySelector(SEL.gifPlayer)) return true;
    for (const v of el.querySelectorAll("video")) {
      if (/gif/i.test(v.getAttribute("aria-label") || "")) return true;
    }
    if (el.tagName === "VIDEO" && /gif/i.test(el.getAttribute("aria-label") || "")) return true;
    // GIF 徽章：容器内有独立的 "GIF" 文本
    for (const n of el.querySelectorAll("span, div")) {
      if ((n.textContent || "").trim() === "GIF") return true;
    }
    return false;
  }

  // 返回 { hasPhoto, hasGif, hasVideo, hasQuote }，避开引用帖内部媒体
  function mediaTypes(article) {
    const res = { hasPhoto: false, hasGif: false, hasVideo: false, hasQuote: hasQuote(article) };
    for (const ph of ownEls(article, SEL.photo)) {
      const holder = ph.parentElement || ph;
      if (isGifContainer(ph) || (holder !== article && isGifContainer(holder) && !holder.querySelector(SEL.video))) res.hasGif = true;
      else res.hasPhoto = true;
    }
    for (const g of ownEls(article, SEL.gifPlayer)) res.hasGif = true;
    for (const v of ownEls(article, "video")) {
      if (/gif/i.test(v.getAttribute("aria-label") || "")) res.hasGif = true;
    }
    for (const vd of ownEls(article, SEL.video)) {
      if (isGifContainer(vd)) res.hasGif = true;
      else res.hasVideo = true;
    }
    // 没有 video 元素但有 GIF 徽章的 tweetPhoto 已在上面处理

    // v1.3.2 新版 x-web 媒体
    const seenImg = new Set();
    for (const img of ownEls(article, 'a[data-engagement-action="media"] img, img[src*="pbs.twimg.com/media/"], img[src*="tweet_video_thumb"]')) {
      if (seenImg.has(img)) continue;
      seenImg.add(img);
      const src = img.getAttribute("src") || "";
      if (/profile_images|\/emoji\//i.test(src)) continue;
      const holder = img.closest('a[data-engagement-action="media"]') || img.parentElement || img;
      if (/tweet_video_thumb/.test(src) || isGifContainer(img) || (holder !== article && isGifContainer(holder))) res.hasGif = true;
      else res.hasPhoto = true;
    }
    for (const v of ownEls(article, '[aria-label="Video"]')) {
      if (v.tagName === "VIDEO") continue; // 已在上面按 video 处理
      if (isGifContainer(v)) res.hasGif = true;
      else res.hasVideo = true;
    }
    return res;
  }

  function hasMedia(article) {
    const m = mediaTypes(article);
    return m.hasPhoto || m.hasGif || m.hasVideo;
  }

  function parseCount(label) {
    const n = R.parseCompactNumber(label);
    return n === null ? 0 : n;
  }

  function countFrom(article, selector) {
    for (const el of ownEls(article, selector)) {
      const label = el.getAttribute("aria-label") || "";
      const fromLabel = parseCount(label);
      if (fromLabel) return fromLabel;
      return parseCount(el.textContent || "");
    }
    return 0;
  }

  // 曝光量：a[href*="/analytics"] 或 aria-label 含 views / 次查看 / 浏览；页面未显示则返回 null
  function viewsFrom(article) {
    const cands = ownEls(article, 'a[href*="/analytics"], ' + SEL.viewsNew + ', [aria-label*="view" i], [aria-label*="次查看"], [aria-label*="次檢視"], [aria-label*="浏览"], [aria-label*="瀏覽"]');
    for (const el of cands) {
      const label = el.getAttribute("aria-label") || "";
      if (label) {
        const n = R.parseCompactNumber(label);
        if (n !== null) return n;
      }
      const n2 = R.parseCompactNumber(el.textContent || "");
      if (n2 !== null) return n2;
      if ((el.getAttribute("href") || "").includes("/analytics")) return 0;
    }
    return null;
  }

  // 引用帖卡片里的指标不应混入：ownEls 已排除

  function isReplyTweet(article) {
    // 回复特征：出现「回复 @x」「Replying to @x」提示
    const txt = article.textContent || "";
    if (/回复\s*@|回覆\s*@|正在回复|Replying to/i.test(txt)) return true;
    // 详情页中，主推文下方的都是回复：若 URL 是 /status/ 且本条不是主推文
    const parts = pathParts();
    const idx = parts.indexOf("status");
    if (idx > 0 && parts[idx + 1]) {
      const id = tweetIdentity(article);
      if (id && id.id !== parts[idx + 1]) return true;
    }
    return false;
  }

  // ---------- 扫描 ----------
  function scheduleScan() {
    if (!settings.enabled) return;
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 150);
  }

  function scan() {
    if (!settings.enabled) return;
    try {
      ensurePanelMounted();
      detectedHandle = detectHandle() || detectedHandle;
      const target = targetHandle();
      const articles = findTweetArticles();
      for (const article of articles) {
        processArticle(article, target);
      }
      renderPanel();
    } catch (e) {
      try { console.warn("[xrc] scan error:", e); } catch (_) { /* ignore */ }
    }
  }

  function processArticle(article, target) {
    const id = tweetIdentity(article);
    const existingBar = article.querySelector(":scope > .xrc-bar, .xrc-bar");
    if (!id || !target || normHandle(id.handle) !== target) {
      if (existingBar) existingBar.remove();
      article.classList.remove("xrc-flagged", "xrc-checked", "xrc-located");
      return;
    }
    const mt = mediaTypes(article);
    const input = {
      text: ownText(article),
      hasPhoto: mt.hasPhoto,
      hasGif: mt.hasGif,
      hasVideo: mt.hasVideo,
      hasQuote: mt.hasQuote,
      likes: countFrom(article, SEL.like + ", " + SEL.likeNew),
      replies: countFrom(article, SEL.reply + ", " + SEL.replyNew),
      retweets: countFrom(article, SEL.retweet + ", " + SEL.retweetNew),
      bookmarks: countFrom(article, SEL.bookmark + ", " + SEL.bookmarkNew),
      views: viewsFrom(article),
      isReply: isReplyTweet(article),
      onWithReplies: onWithReplies(),
      datetime: ownDatetime(article) || R.snowflakeToIso(id.id),
    };
    const res = R.classify(input, settings);
    let st = state.get(id.id);
    if (!st) {
      st = {
        checked: false,
        manual: false,
        flagged: false,
        reasons: [],
        protectedBy: [],
        date: "",
        outOfDateRange: false,
        deleted: false,
        order: orderCounter++,
        metrics: null,
        text: "",
      };
      state.set(id.id, st);
    }
    st.flagged = res.flagged;
    st.reasons = res.reasons;
    st.protectedBy = res.protectedBy;
    st.date = res.date;
    st.outOfDateRange = res.outOfDateRange;
    st.metrics = res.metrics;
    st.text = input.text;
    st.deleted = false;
    if (!st.manual) st.checked = res.flagged;
    st.articleSeen = true;
    renderBar(article, id.id, st);
  }

  function renderBar(article, tweetId, st) {
    let bar = article.querySelector('.xrc-bar[data-xrc-id="' + tweetId + '"]');
    // 自己的每条回复都显示复选框，方便用户随时补勾未被自动筛出的回复
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "xrc-bar";
      bar.setAttribute("data-xrc-id", tweetId);
      bar.addEventListener("click", (e) => e.stopPropagation());
      bar.addEventListener("mousedown", (e) => e.stopPropagation());

      const label = document.createElement("label");
      label.className = "xrc-check";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "xrc-cb";
      cb.addEventListener("click", (e) => e.stopPropagation());
      cb.addEventListener("change", () => {
        const s = state.get(tweetId);
        if (!s) return;
        s.manual = true;
        s.checked = cb.checked;
        updateArticleClasses(article, s);
        renderPanel();
      });
      const cbText = document.createElement("span");
      cbText.className = "xrc-cb-text";
      cbText.textContent = t("barDelete");
      label.appendChild(cb);
      label.appendChild(cbText);
      bar.appendChild(label);

      const tags = document.createElement("span");
      tags.className = "xrc-tags";
      bar.appendChild(tags);

      const menuBtn = document.createElement("button");
      menuBtn.type = "button";
      menuBtn.className = "xrc-btn xrc-menu-btn";
      menuBtn.textContent = t("barMenu");
      menuBtn.title = t("barMenuTitle");
      menuBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        locateTweet(tweetId, true);
      });
      bar.appendChild(menuBtn);

      mountBar(article, bar);
    }
    if (bar.parentElement && isHorizontalFlex(bar.parentElement)) mountBar(article, bar);
    const cb = bar.querySelector(".xrc-cb");
    if (cb && cb.checked !== st.checked) cb.checked = st.checked;
    const cbTextEl = bar.querySelector(".xrc-cb-text");
    if (cbTextEl) cbTextEl.textContent = t("barDelete");
    const menuBtnEl = bar.querySelector(".xrc-menu-btn");
    if (menuBtnEl) { menuBtnEl.textContent = t("barMenu"); menuBtnEl.title = t("barMenuTitle"); }
    const lang = curLang();
    const tags = bar.querySelector(".xrc-tags");
    const html = [];
    if (st.date) html.push('<span class="xrc-tag xrc-tag-date">' + escapeHtml(st.date) + "</span>");
    for (const b of R.typeBadges(st.metrics, lang)) html.push('<span class="xrc-tag xrc-tag-type">' + escapeHtml(b) + "</span>");
    if (st.metrics) html.push('<span class="xrc-tag xrc-tag-metrics">' + escapeHtml(R.metricsSummary(st.metrics, lang)) + "</span>");
    if (st.outOfDateRange) html.push('<span class="xrc-tag xrc-tag-outdate">' + escapeHtml(t("tagOutDate")) + "</span>");
    for (const r of st.reasons) html.push('<span class="xrc-tag xrc-tag-hit">' + escapeHtml(r) + "</span>");
    for (const p of st.protectedBy) html.push('<span class="xrc-tag xrc-tag-protect">' + escapeHtml(t("tagProtect", p)) + "</span>");
    if (st.manual) html.push('<span class="xrc-tag xrc-tag-manual">' + escapeHtml(t("tagManual", st.checked)) + "</span>");
    const next = html.join("");
    if (tags && tags.innerHTML !== next) tags.innerHTML = next;
    updateArticleClasses(article, st);
  }

  // v1.3.2：横向 flex 行（作者名 + @handle + 时间 + 「…」同一行）里不能插入勾选条，
  // 否则会把 @handle 挤成省略号，并把勾选条挤成多行高框。
  function isHorizontalFlex(el) {
    if (!el || el.nodeType !== 1) return false;
    let cs;
    try { cs = getComputedStyle(el); } catch (_) { return false; }
    const d = cs.display;
    if (d !== "flex" && d !== "inline-flex") return false;
    const dir = cs.flexDirection || "row";
    return dir === "row" || dir === "row-reverse";
  }

  // 从作者锚点向上走，直到父级不再是横向 flex，返回「整行作者头部」这个节点。
  // 勾选条插在它后面，成为纵向内容列里的全宽兄弟节点（作者行与 Replying to / 正文之间）。
  function barInsertAfter(article) {
    const anchor = barAnchor(article);
    if (!anchor || !article.contains(anchor)) return null;
    let node = anchor;
    let guard = 0;
    while (guard++ < 16) {
      const parent = node.parentElement;
      if (!parent || parent === article || !article.contains(parent)) break;
      if (isInsideQuoteCard(parent, article) && parent !== anchor) break;
      if (!isHorizontalFlex(parent)) break;
      node = parent;
    }
    return node;
  }

  function mountBar(article, bar) {
    const after = barInsertAfter(article);
    const parent = after && after.parentElement;
    if (after && parent && (parent === article || article.contains(parent))) {
      if (bar.parentElement === parent && bar.previousSibling === after) return;
      parent.insertBefore(bar, after.nextSibling);
      return;
    }
    // 找不到作者行时挂到 article 顶部，保证勾选条一定能出现
    if (bar.parentElement !== article || article.firstChild !== bar) {
      article.insertBefore(bar, article.firstChild);
    }
  }

  // 勾选条锚点：旧版 User-Name → 新版 .x-middot-group（作者 · 时间 行）→ 含作者链接的头部行
  function barAnchor(article) {
    const un = article.querySelector(SEL.userName);
    if (un && ownerArticle(un) === article && !isInsideQuoteCard(un, article) && !inIgnoredZone(un)) return un;
    for (const g of article.querySelectorAll(".x-middot-group")) {
      if (ownerArticle(g) === article && !isInsideQuoteCard(g, article) && !inIgnoredZone(g)) return g;
    }
    const id = tweetIdentity(article);
    if (id) {
      const h = id.handle.toLowerCase();
      for (const a of article.querySelectorAll('a[href^="/"]')) {
        if (ownerArticle(a) !== article || isInsideQuoteCard(a, article) || inIgnoredZone(a)) continue;
        const href = (a.getAttribute("href") || "").toLowerCase();
        if (href === "/" + h || href.startsWith("/" + h + "/status/")) {
          // 取作者行：向上找到仍在 article 内、且包含该链接的较外层行
          let row = a;
          while (row.parentElement && row.parentElement !== article && !row.parentElement.matches("article")
            && row.parentElement.querySelectorAll("article").length === 0
            && row.parentElement.children.length <= 4 && row.parentElement.parentElement !== article) {
            row = row.parentElement;
          }
          return row;
        }
      }
    }
    return null;
  }

  function updateArticleClasses(article, st) {
    article.classList.toggle("xrc-flagged", !!st.flagged);
    article.classList.toggle("xrc-checked", !!st.checked);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function findArticleById(tweetId) {
    for (const article of findTweetArticles()) {
      const id = tweetIdentity(article);
      if (id && id.id === tweetId) return article;
    }
    return null;
  }

  // ---------- 定位 / 展开菜单 ----------
  function checkedIdsInOrder() {
    return Array.from(state.entries())
      .filter(([, s]) => s.checked && !s.deleted)
      .sort((a, b) => a[1].order - b[1].order)
      .map(([id]) => id);
  }

  function locateNext() {
    const ids = checkedIdsInOrder();
    if (!ids.length) {
      flash(t("flNoChecked"));
      return;
    }
    let idx = 0;
    if (cursorId) {
      const cur = ids.indexOf(cursorId);
      if (cur >= 0) idx = (cur + 1) % ids.length;
      else {
        const curOrder = state.get(cursorId) ? state.get(cursorId).order : -1;
        const after = ids.findIndex((id) => state.get(id).order > curOrder);
        idx = after >= 0 ? after : 0;
      }
    }
    // 优先定位当前页面上已渲染的那条；否则提示滚动
    for (let k = 0; k < ids.length; k++) {
      const id = ids[(idx + k) % ids.length];
      if (findArticleById(id)) {
        cursorId = id;
        locateTweet(id, false);
        return;
      }
    }
    cursorId = ids[idx];
    flash(t("flNotVisibleAll"));
  }

  function locateTweet(tweetId, openMenu) {
    const article = findArticleById(tweetId);
    if (!article) {
      flash(t("flNotVisibleOne"));
      return;
    }
    cursorId = tweetId;
    document.querySelectorAll(".xrc-located").forEach((el) => el.classList.remove("xrc-located"));
    document.querySelectorAll(".xrc-caret-hl").forEach((el) => el.classList.remove("xrc-caret-hl"));
    article.scrollIntoView({ behavior: "smooth", block: "center" });
    article.classList.add("xrc-located");
    const caret = ownCaret(article);
    if (caret) caret.classList.add("xrc-caret-hl");
    setTimeout(() => {
      article.classList.remove("xrc-located");
      if (caret) caret.classList.remove("xrc-caret-hl");
    }, 4000);
    if (openMenu && caret) {
      // 只点击这条回复自己的“...”按钮来展开菜单；后续删除与确认完全由用户操作。
      caret.click();
    } else if (openMenu && !caret) {
      flash(t("flNoCaret"));
    }
    renderPanel();
  }

  const NEW_CARET_SEL = 'button[aria-haspopup="menu"], [role="button"][aria-haspopup="menu"], button[aria-label="More"], button[aria-label="更多"], button[aria-label="更多选项"], button[aria-label="更多選項"], button[aria-label*="More" i]';

  function ownCaret(article) {
    for (const c of article.querySelectorAll(SEL.caret)) {
      if (ownerArticle(c) === article && !isInsideQuoteCard(c, article) && !inIgnoredZone(c)) return c;
    }
    // v1.3.2 新版 x-web：没有 data-testid="caret"，用 aria-haspopup / aria-label 找「更多」按钮
    const cands = [];
    for (const c of article.querySelectorAll(NEW_CARET_SEL)) {
      if (ownerArticle(c) !== article) continue;
      if (isInsideQuoteCard(c, article) || inIgnoredZone(c)) continue;
      if (c.hasAttribute("data-engagement-action") || c.closest("[data-engagement-action]")) continue;
      const label = (c.getAttribute("aria-label") || "").trim();
      // aria-haspopup 的按钮若带明显的互动含义则跳过
      if (label && !/more|更多/i.test(label) && c.getAttribute("aria-haspopup") === "menu" && /share|分享|grok|书签|bookmark/i.test(label)) continue;
      cands.push(c);
    }
    if (!cands.length) return null;
    const labeled = cands.filter((c) => /more|更多/i.test(c.getAttribute("aria-label") || ""));
    const pool = labeled.length ? labeled : cands;
    // 优先作者行（.x-middot-group 所在的头部）里的那个
    const mid = Array.from(article.querySelectorAll(".x-middot-group")).find((g) => ownerArticle(g) === article && !isInsideQuoteCard(g, article));
    if (mid) {
      let header = mid;
      for (let k = 0; k < 3 && header.parentElement && header.parentElement !== article; k++) {
        header = header.parentElement;
        const hit = pool.find((c) => header.contains(c));
        if (hit) return hit;
      }
    }
    return pool[0];
  }

  // 事件目标是否落在某条推文自己的「...」按钮上（新旧版）
  function caretFromEvent(t) {
    const classic = t.closest(SEL.caret);
    if (classic) return classic;
    const btn = t.closest('button, [role="button"]');
    if (!btn || btn.closest(".xrc-bar, #xrc-panel")) return null;
    const art = ownerArticle(btn);
    if (!art) return null;
    const top = isTopLevelArticle(art) ? art : art.closest("article");
    const own = ownCaret(art);
    return own === btn ? btn : null;
  }

  // ---------- 手动删除检测 ----------
  // 只有当 X 的删除确认框被【用户】点击、且该条原本已勾选的回复随后从 DOM 中消失时，才计为“已手动删除”。
  let lastMenuTweetId = null;
  let pendingDeleteId = null;
  let pendingDeleteAt = 0;

  document.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const caret = caretFromEvent(t);
    if (caret) {
      const art = ownerArticle(caret);
      const id = art && tweetIdentity(art);
      if (id) lastMenuTweetId = id.id;
      return;
    }
    const confirm = confirmFromEvent(t);
    if (confirm && (pendingConfirmId || lastMenuTweetId)) {
      if (pendingConfirmId) lastMenuTweetId = pendingConfirmId;
      pendingConfirmId = null;
      const label = (confirm.textContent || "").trim();
      if (/删除|刪除|Delete/i.test(label)) {
        pendingDeleteId = lastMenuTweetId;
        pendingDeleteAt = Date.now();
        setTimeout(checkPendingDeletion, 600);
        setTimeout(checkPendingDeletion, 1800);
      }
    }
  }, true);

  function checkPendingDeletion() {
    if (!pendingDeleteId) return;
    if (Date.now() - pendingDeleteAt > 8000) { pendingDeleteId = null; return; }
    const st = state.get(pendingDeleteId);
    if (!st) { pendingDeleteId = null; return; }
    if (!findArticleById(pendingDeleteId)) {
      // 只统计原本已勾选的回复
      if (!st.checked) { pendingDeleteId = null; return; }
      st.deleted = true;
      st.checked = false;
      if (cursorId === pendingDeleteId) cursorId = null;
      pendingDeleteId = null;
      renderPanel();
    }
  }

  // ---------- 浮窗 ----------
  function ensurePanelMounted() {
    if (!settings.enabled) return;
    if (!ui) {
      buildPanel();
      return;
    }
    const mountTarget = document.documentElement || document.body;
    if (!mountTarget) return;
    if (!ui.isConnected || !document.getElementById("xrc-panel")) {
      mountTarget.appendChild(ui);
    }
  }

  function buildPanel() {
    const existing = document.getElementById("xrc-panel");
    if (existing) existing.remove();

    const root = document.createElement("div");
    root.id = "xrc-panel";
    root.className = "xrc-panel";
    root.innerHTML = [
      '<button type="button" class="xrc-capsule" data-i18n-title="capsuleTitle" title="展开 X 灌水回复筛查"><span data-i18n="capsule">🧹 灌水筛查</span> <span class="xrc-cap-count">0</span></button>',
      '<div class="xrc-body">',
      '  <div class="xrc-head"><span class="xrc-title"><span data-i18n="panelTitle">X 灌水回复筛查</span> <small>v1.3.2</small></span>',
      '    <span class="xrc-head-btns"><button type="button" class="xrc-icon-btn xrc-lang-btn" data-i18n="langBtn" data-i18n-title="langTitle" title="Switch to English">EN</button>',
      '    <button type="button" class="xrc-icon-btn xrc-settings-toggle" data-i18n-title="settingsTitle" title="规则设置">⚙</button>',
      '    <button type="button" class="xrc-icon-btn xrc-collapse" data-i18n-title="collapseTitle" title="最小化折叠">—</button>',
      '    <button type="button" class="xrc-icon-btn xrc-exit" data-i18n-title="exitTitle" title="退出插件">×</button></span></div>',
      '  <div class="xrc-follow-banner"' + (settings.followBannerDismissed ? " hidden" : "") + '>',
      '    <div class="xrc-follow-text"><span data-i18n="followPre">好用么？关注 </span><a class="xrc-follow-link" href="https://x.com/CuiBono_pinap" target="_blank" rel="noopener noreferrer">@CuiBono_pinap</a><span data-i18n="followPost">，获取最新版本</span></div>',
      '    <div class="xrc-follow-btns"><button type="button" class="xrc-btn xrc-primary xrc-follow-go" data-i18n="followBtn">关注</button><button type="button" class="xrc-btn xrc-follow-dismiss" data-i18n="followDismiss">不再提示</button></div>',
      '  </div>',
      '  <div class="xrc-goto-wrap" hidden>',
      '    <span data-i18n="notOnReplies">当前不在「回复」页：</span>',
      '    <button type="button" class="xrc-btn xrc-primary xrc-goto-replies" data-i18n="gotoReplies">去我的回复页</button>',
      "  </div>",
      '  <div class="xrc-target"><span data-i18n="targetLabel">目标账号：</span><input type="text" class="xrc-handle" data-i18n-placeholder="handlePlaceholder" placeholder="@自动识别" spellcheck="false"><span class="xrc-detected"></span></div>',
      '  <div class="xrc-dates">',
      '    <div class="xrc-dates-head"><span data-i18n="dateRange">日期范围（本地时间）</span><button type="button" class="xrc-btn xrc-date-clear" data-i18n="clearDates">清空日期</button></div>',
      '    <div class="xrc-dates-inputs"><input type="date" class="xrc-date-from" data-i18n-title="startDate" title="开始日期"><span>～</span><input type="date" class="xrc-date-to" data-i18n-title="endDate" title="结束日期"><button type="button" class="xrc-btn xrc-primary xrc-date-jump" data-i18n="dateJump" data-i18n-title="dateJumpTitle" title="跳到 X 搜索页">按日期直达</button></div>',
      '    <div class="xrc-window-row"><span data-i18n="searchWindow">搜索窗口</span><select class="xrc-search-window"><option value="0" data-i18n="win0">整段（默认）</option><option value="1" data-i18n="win1">1 天（从起始日）</option><option value="3" data-i18n="win3">3 天（从起始日）</option><option value="7" data-i18n="win7">7 天（从起始日）</option></select><button type="button" class="xrc-btn xrc-chunk-prev" data-i18n="prevChunk" hidden>← 上一段</button><button type="button" class="xrc-btn xrc-chunk-next" data-i18n="nextChunk" hidden>下一段 →</button></div>',
      '    <div class="xrc-window-status" hidden></div>',
      '    <div class="xrc-quick-row"><span data-i18n="quickJump">快捷直达</span><button type="button" class="xrc-btn xrc-quick-day" data-days="7" data-i18n="d7">7天前</button><button type="button" class="xrc-btn xrc-quick-day" data-days="15" data-i18n="d15">15天前</button><button type="button" class="xrc-btn xrc-quick-day" data-days="30" data-i18n="d30">30天前</button><button type="button" class="xrc-btn xrc-quick-day" data-days="60" data-i18n="d60">60天前</button><button type="button" class="xrc-btn xrc-quick-day" data-days="90" data-i18n="d90">90天前</button></div>',
      '    <div class="xrc-dates-hint" data-i18n="datesHint">「按日期直达」会打开 X 搜索；选 1/3/7 天窗口后会先直达起始日期，再用「下一段 →」往后逐段清。</div>',
      "  </div>",
      '  <div class="xrc-stats">',
      '    <div><b class="xrc-n-flagged">0</b><span data-i18n="statFlagged">筛出疑似</span></div>',
      '    <div><b class="xrc-n-checked">0</b><span data-i18n="statChecked">剩余已勾选</span></div>',
      '    <div><b class="xrc-n-deleted">0</b><span data-i18n="statDeleted">本次已删除</span></div>',
      "  </div>",
      '  <div class="xrc-select-actions">',
      '    <button type="button" class="xrc-btn xrc-primary xrc-select-flagged" data-i18n="selectFlagged">全选疑似水贴</button>',
      '    <button type="button" class="xrc-btn xrc-clear-checked" data-i18n="clearChecked">清空勾选</button>',
      '    <button type="button" class="xrc-btn xrc-select-page" data-i18n="selectPage">全选本页回复</button>',
      '    <button type="button" class="xrc-btn xrc-list-toggle">水贴汇总清单 ▾</button>',
      "  </div>",
      '  <div class="xrc-list-wrap" hidden>',
      '    <div class="xrc-list-head"><span data-i18n="listHead">汇总清单（疑似水贴 + 已勾选）</span><span class="xrc-list-count"></span></div>',
      '    <div class="xrc-list"></div>',
      "  </div>",
      '  <div class="xrc-actions">',
      '    <button type="button" class="xrc-btn xrc-primary xrc-mode1" data-i18n="mode1Btn" data-i18n-title="mode1Title">一步到确认框（下一条）</button>',
      '    <button type="button" class="xrc-btn xrc-danger-outline xrc-mode2" data-i18n="mode2Btn" data-i18n-title="mode2Title">慢速删已勾选</button>',
      '    <button type="button" class="xrc-btn xrc-next" data-i18n="nextBtn">定位下一条已勾选</button>',
      '    <button type="button" class="xrc-btn xrc-menu-cur" data-i18n="menuCurBtn">展开该条菜单</button>',
      '    <button type="button" class="xrc-btn xrc-rescan" data-i18n="rescanBtn">重新扫描</button>',
      "  </div>",
      '  <div class="xrc-confirm" hidden>',
      '    <div class="xrc-confirm-text"></div>',
      '    <div class="xrc-confirm-btns"><button type="button" class="xrc-btn xrc-danger xrc-confirm-go" data-i18n="confirmGo">确认开始</button><button type="button" class="xrc-btn xrc-confirm-cancel" data-i18n="confirmCancel">取消</button></div>',
      "  </div>",
      '  <div class="xrc-run" hidden>',
      '    <div class="xrc-run-status"></div>',
      '    <div class="xrc-run-btns"><button type="button" class="xrc-btn xrc-run-pause" data-i18n="pauseBtn">暂停</button><button type="button" class="xrc-btn xrc-danger xrc-run-stop" data-i18n="stopBtn">立即停止</button></div>',
      "  </div>",
      '  <div class="xrc-hint" data-i18n="mainHint">模式一停在 X 红色确认框前，由你亲自点最后的「删除」；模式二需你二次确认后才开始，随机间隔、单批上限、随时可停。插件不调用任何接口。</div>',
      '  <div class="xrc-flash" hidden></div>',
      '  <div class="xrc-settings" hidden>',
      '    <div class="xrc-sec-title" data-i18n="secText">文字水贴规则</div>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-text-on"> <span data-i18n="enableText">启用文字水贴规则（纯表情/超短/模板词/重复水字）</span></label>',
      '    <label class="xrc-row"><span data-i18n="shortLimit">过短阈值（有效字数 ≤）</span><input type="number" min="0" max="200" class="xrc-short"></label>',
      '    <div class="xrc-sec-title" data-i18n="secProtect">① 保护条件：满足任一条 → 绝不预选</div>',
      '    <label class="xrc-row"><span data-i18n="protectViewsPre">曝光量 ≥</span> <input type="number" min="0" class="xrc-protect-views" data-i18n-placeholder="noLimit" placeholder="不限"> <span data-i18n="keepSuffix">则保留</span></label>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-protect-engage"> <span data-i18n="protectEngagePre">高互动保留：点赞 ≥</span> <input type="number" min="0" class="xrc-likes"> <span data-i18n="orRepliesGe">或 回复 ≥</span> <input type="number" min="0" class="xrc-replies"></label>',
      '    <label class="xrc-row"><span data-i18n="totalEngGe">总互动 ≥</span> <input type="number" min="0" class="xrc-engage-th" data-i18n-placeholder="noLimit" placeholder="不限"> <span data-i18n="keepSuffix">则保留</span></label>',
      '    <label class="xrc-row"><span data-i18n="rrGe">回复率 ≥</span> <input type="number" min="0" step="0.1" class="xrc-protect-rr" data-i18n-placeholder="noLimit" placeholder="不限"><span data-i18n="orErGe">% 或 互动率 ≥</span> <input type="number" min="0" step="0.1" class="xrc-protect-er" data-i18n-placeholder="noLimit" placeholder="不限"><span data-i18n="pctKeepSuffix">% 则保留</span></label>',
      '    <div class="xrc-sec-title" data-i18n="secLow">② 低数据自动标为水贴（默认关闭）</div>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-low-views-on"> <span data-i18n="viewsLe">曝光量 ≤</span> <input type="number" min="0" class="xrc-low-views"></label>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-low-rr-on"> <span data-i18n="rrLe">回复率 ≤</span> <input type="number" min="0" step="0.1" class="xrc-low-rr">%</label>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-low-er-on"> <span data-i18n="erLe">互动率 ≤</span> <input type="number" min="0" step="0.1" class="xrc-low-er">%</label>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-low-eng-on"> <span data-i18n="totalEngLe">总互动数 ≤</span> <input type="number" min="0" class="xrc-low-eng"></label>',
      '    <div class="xrc-row"><span data-i18n="logicRow">文字规则与低数据的关系：</span><select class="xrc-low-logic"><option value="or" data-i18n="logicOr">满足文字规则 或 低数据（OR）</option><option value="and" data-i18n="logicAnd">同时满足文字规则 且 低数据（AND）</option></select></div>',
      '    <div class="xrc-logic-note xrc-logic-text"></div>',
      '    <div class="xrc-sec-title" data-i18n="secTypes">③ 内容类型细节</div>',
      '    <label class="xrc-row xrc-type-row"><span data-i18n="typePhoto">图片</span> <select class="xrc-typePhoto"><option value="protect" data-i18n="optProtect">保护不删</option><option value="any" data-i18n="optAny">不限</option><option value="only" data-i18n="optOnly">仅筛此类</option></select></label>',
      '    <label class="xrc-row xrc-type-row"><span data-i18n="typeGif">GIF</span> <select class="xrc-typeGif"><option value="protect" data-i18n="optProtect">保护不删</option><option value="any" data-i18n="optAny">不限</option><option value="only" data-i18n="optOnly">仅筛此类</option></select></label>',
      '    <label class="xrc-row xrc-type-row"><span data-i18n="typeVideo">视频</span> <select class="xrc-typeVideo"><option value="protect" data-i18n="optProtect">保护不删</option><option value="any" data-i18n="optAny">不限</option><option value="only" data-i18n="optOnly">仅筛此类</option></select></label>',
      '    <label class="xrc-row xrc-type-row"><span data-i18n="typeQuote">引用转发</span> <select class="xrc-typeQuote"><option value="protect" data-i18n="optProtect">保护不删</option><option value="any" data-i18n="optAny">不限</option><option value="only" data-i18n="optOnly">仅筛此类</option></select></label>',
      '    <div class="xrc-logic-note" data-i18n="typesNote">「保护不删」：含该类型的回复绝不预选。「仅筛此类」：只预选包含所选类型之一的回复。「不限」：按文字/数据规则正常判定。</div>',
      '    <label class="xrc-row"><input type="checkbox" class="xrc-replies-only"> <span data-i18n="repliesOnly">仅限回复模式</span></label>',
      '    <div class="xrc-sec-title" data-i18n="secSlow">④ 慢速删（模式二）</div>',
      '    <label class="xrc-row"><span data-i18n="batchLimit">单批上限</span> <input type="number" min="1" max="50" class="xrc-batch"> <span data-i18n="batchSuffix">条（1～50）</span></label>',
      '    <label class="xrc-row"><span data-i18n="randomDelay">随机间隔</span> <input type="number" min="3" class="xrc-min-delay"> ～ <input type="number" min="3" class="xrc-max-delay"> <span data-i18n="delaySuffix">秒（最少 3 秒）</span></label>',
      '    <div class="xrc-words-title" data-i18n="wordsTitle">模板词库（点击 × 删除，可添加自定义词）</div>',
      '    <div class="xrc-word-add"><input type="text" class="xrc-word-input" data-i18n-placeholder="wordPlaceholder" placeholder="添加自定义词，回车确认"><button type="button" class="xrc-btn xrc-word-btn" data-i18n="addWordBtn">添加</button></div>',
      '    <div class="xrc-words"></div>',
      '    <button type="button" class="xrc-btn xrc-reset" data-i18n="resetBtn">恢复默认词库和设置</button>',
      "  </div>",
      '  <div class="xrc-footer"><span><span data-i18n="footerPre">好用么？关注 </span><a href="https://x.com/CuiBono_pinap" target="_blank" rel="noopener noreferrer">@CuiBono_pinap</a><span data-i18n="footerPost">，获取最新版本</span></span></div>',
      "</div>",
    ].join("");

    const mountTarget = document.documentElement || document.body;
    if (mountTarget) mountTarget.appendChild(root);
    ui = root;

    const q = (s) => root.querySelector(s);
    q(".xrc-capsule").addEventListener("click", () => setCollapsed(false));
    q(".xrc-lang-btn").addEventListener("click", () => {
      settings.lang = curLang() === "zh" ? "en" : "zh";
      saveSettings();
      applyLang();
      reclassify();
    });
    const dismissFollow = () => {
      settings.followBannerDismissed = true;
      saveSettings();
      const fb = q(".xrc-follow-banner");
      if (fb) fb.hidden = true;
    };
    q(".xrc-follow-go").addEventListener("click", () => {
      window.open("https://x.com/CuiBono_pinap", "_blank", "noopener,noreferrer");
      dismissFollow();
    });
    q(".xrc-follow-dismiss").addEventListener("click", dismissFollow);
    q(".xrc-collapse").addEventListener("click", () => setCollapsed(true));
    q(".xrc-exit").addEventListener("click", () => exitPlugin(true));
    q(".xrc-settings-toggle").addEventListener("click", () => {
      const s = q(".xrc-settings");
      s.hidden = !s.hidden;
      renderSettings();
    });
    q(".xrc-goto-replies").addEventListener("click", () => {
      detectedHandle = detectHandle() || detectedHandle;
      const h = targetHandle();
      if (h) {
        location.href = "/" + encodeURIComponent(h) + "/with_replies";
      } else {
        flash(t("flNeedHandleGoto"));
      }
    });
    q(".xrc-next").addEventListener("click", locateNext);
    q(".xrc-menu-cur").addEventListener("click", () => {
      if (cursorId && state.get(cursorId) && !state.get(cursorId).deleted) locateTweet(cursorId, true);
      else flash(t("flLocateFirst"));
    });
    q(".xrc-rescan").addEventListener("click", () => {
      detectedHandle = detectHandle() || detectedHandle;
      for (const [k, v] of state.entries()) {
        if (!v.deleted) state.delete(k);
      }
      clearBars();
      scan();
      const target = targetHandle();
      const totalArticles = findTweetArticles().length;
      let own = 0, flagged = 0, outDate = 0, prot = 0;
      for (const s of state.values()) {
        if (s.deleted) continue;
        own++;
        if (s.flagged) flagged++;
        else if (s.outOfDateRange) outDate++;
        else if (s.protectedBy && s.protectedBy.length) prot++;
      }
      if (!target) {
        flash(t("flNeedHandleScan"));
      } else if (own === 0) {
        flash(t("flNoMatchTarget", totalArticles, target));
      } else if (flagged > 0) {
        flash(t("flScannedHit", target, own, flagged));
      } else {
        const parts = [];
        if (outDate) {
          const dates = [];
          for (const s of state.values()) { if (!s.deleted && s.date) dates.push(s.date); }
          dates.sort();
          const pageSpan = dates.length ? (dates[0] === dates[dates.length - 1] ? dates[0] : dates[0] + "～" + dates[dates.length - 1]) : t("noDate");
          const cfgSpan = (settings.dateFrom || t("noLimit")) + "～" + (settings.dateTo || t("noLimit"));
          parts.push(t("flOutDatePart", outDate, cfgSpan, pageSpan));
        }
        if (prot) parts.push(t("flProtPart", prot));
        flash(t("flScannedZero", own, parts));
      }
    });
    q(".xrc-date-jump").addEventListener("click", () => jumpToDateSearch("start"));
    q(".xrc-chunk-prev").addEventListener("click", () => jumpToDateSearch("prev"));
    q(".xrc-chunk-next").addEventListener("click", () => jumpToDateSearch("next"));
    q(".xrc-quick-row").addEventListener("click", (e) => {
      const btn = e.target.closest(".xrc-quick-day");
      if (!btn) return;
      const days = parseInt(btn.getAttribute("data-days"), 10);
      if (!Number.isFinite(days) || days <= 0) return;
      jumpToDaysAgo(days);
    });
    q(".xrc-search-window").addEventListener("change", (e) => {
      settings.searchWindowDays = Number(e.target.value) || 0;
      settings.searchChunkStart = "";
      settings = R.mergeSettings(settings);
      saveSettings();
      renderWindowControls();
    });
    q(".xrc-select-flagged").addEventListener("click", selectAllFlagged);
    q(".xrc-clear-checked").addEventListener("click", clearAllChecked);
    q(".xrc-select-page").addEventListener("click", selectAllOnPage);
    q(".xrc-list-toggle").addEventListener("click", () => {
      listOpen = !listOpen;
      q(".xrc-list-wrap").hidden = !listOpen;
      q(".xrc-list-toggle").textContent = listOpen ? t("listToggleOpen") : t("listToggleClosed");
      renderList();
    });
    q(".xrc-list").addEventListener("change", (e) => {
      const cb = e.target.closest(".xrc-list-cb");
      if (!cb) return;
      setChecked(cb.getAttribute("data-id"), cb.checked);
    });
    q(".xrc-list").addEventListener("click", (e) => {
      const btn = e.target.closest(".xrc-list-locate");
      if (!btn) return;
      locateTweet(btn.getAttribute("data-id"), false);
    });
    q(".xrc-mode1").addEventListener("click", mode1Next);
    q(".xrc-mode2").addEventListener("click", mode2Ask);
    q(".xrc-confirm-go").addEventListener("click", mode2Start);
    q(".xrc-confirm-cancel").addEventListener("click", () => { q(".xrc-confirm").hidden = true; });
    q(".xrc-run-pause").addEventListener("click", (e) => { e.stopPropagation(); mode2TogglePause(); });
    const onStopBtn = (e) => { e.preventDefault(); e.stopPropagation(); mode2Stop(t("flManualStop")); };
    q(".xrc-run-stop").addEventListener("pointerdown", onStopBtn);
    q(".xrc-run-stop").addEventListener("click", onStopBtn);

    const handleInput = q(".xrc-handle");
    handleInput.addEventListener("change", () => {
      settings.targetHandle = handleInput.value.replace(/^@/, "").trim();
      saveSettings();
      clearBars();
      scan();
    });

    const onDateChange = () => {
      settings.dateFrom = R.normalizeDateStr(q(".xrc-date-from").value);
      settings.dateTo = R.normalizeDateStr(q(".xrc-date-to").value);
      settings.searchChunkStart = "";
      saveSettings();
      renderWindowControls();
      reclassify();
    };
    q(".xrc-date-from").addEventListener("change", onDateChange);
    q(".xrc-date-to").addEventListener("change", onDateChange);
    q(".xrc-date-clear").addEventListener("click", () => {
      settings.dateFrom = "";
      settings.dateTo = "";
      settings.searchChunkStart = "";
      q(".xrc-date-from").value = "";
      q(".xrc-date-to").value = "";
      saveSettings();
      renderWindowControls();
      reclassify();
      flash(t("flDatesCleared"));
    });

    const bindNum = (sel, key) => {
      q(sel).addEventListener("change", (e) => {
        settings[key] = e.target.value;
        settings = R.mergeSettings(settings);
        saveSettings();
        reclassify();
      });
    };
    bindNum(".xrc-short", "shortLimit");
    bindNum(".xrc-likes", "likeThreshold");
    bindNum(".xrc-replies", "replyThreshold");
    const bindBool = (sel, key) => {
      q(sel).addEventListener("change", (e) => {
        settings[key] = e.target.checked;
        saveSettings();
        reclassify();
      });
    };
    bindBool(".xrc-protect-engage", "protectHighEngagement");
    bindBool(".xrc-replies-only", "repliesOnly");

    const applyChange = () => { settings = R.mergeSettings(settings); saveSettings(); renderSettings(); reclassify(); };
    const bindOpt = (sel, key) => {
      q(sel).addEventListener("change", (e) => { settings[key] = e.target.value === "" ? null : e.target.value; applyChange(); });
    };
    const bindVal = (sel, key) => {
      q(sel).addEventListener("change", (e) => { settings[key] = e.target.value; applyChange(); });
    };
    const bindChk = (sel, key) => {
      q(sel).addEventListener("change", (e) => { settings[key] = e.target.checked; applyChange(); });
    };
    const bindSel = (sel, key) => {
      q(sel).addEventListener("change", (e) => { settings[key] = e.target.value; applyChange(); });
    };
    bindChk(".xrc-text-on", "textRulesEnabled");
    bindOpt(".xrc-protect-views", "protectViews");
    bindOpt(".xrc-engage-th", "engagementThreshold");
    bindOpt(".xrc-protect-rr", "protectReplyRate");
    bindOpt(".xrc-protect-er", "protectEngagementRate");
    bindChk(".xrc-low-views-on", "lowViewsEnabled");
    bindOpt(".xrc-low-views", "lowViewsMax");
    bindChk(".xrc-low-rr-on", "lowReplyRateEnabled");
    bindOpt(".xrc-low-rr", "lowReplyRateMax");
    bindChk(".xrc-low-er-on", "lowEngagementRateEnabled");
    bindOpt(".xrc-low-er", "lowEngagementRateMax");
    bindChk(".xrc-low-eng-on", "lowEngagementEnabled");
    bindOpt(".xrc-low-eng", "lowEngagementMax");
    bindSel(".xrc-low-logic", "lowDataLogic");
    for (const k of ["typePhoto", "typeGif", "typeVideo", "typeQuote"]) bindSel(".xrc-" + k, k);
    bindVal(".xrc-batch", "batchLimit");
    bindVal(".xrc-min-delay", "minDelaySec");
    bindVal(".xrc-max-delay", "maxDelaySec");

    const addWord = () => {
      const inp = q(".xrc-word-input");
      const w = inp.value.trim();
      if (!w) return;
      const n = R.normalizeWord(w);
      settings.removedWords = settings.removedWords.filter((x) => R.normalizeWord(x) !== n);
      if (!settings.customWords.some((x) => R.normalizeWord(x) === n) &&
          !R.DEFAULT_TEMPLATES.some((x) => R.normalizeWord(x) === n)) {
        settings.customWords.push(w);
      }
      inp.value = "";
      saveSettings();
      renderSettings();
      reclassify();
    };
    q(".xrc-word-btn").addEventListener("click", addWord);
    q(".xrc-word-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); addWord(); }
      e.stopPropagation();
    });
    q(".xrc-words").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-word]");
      if (!btn) return;
      const n = R.normalizeWord(btn.getAttribute("data-word"));
      settings.customWords = settings.customWords.filter((x) => R.normalizeWord(x) !== n);
      if (R.DEFAULT_TEMPLATES.some((x) => R.normalizeWord(x) === n) &&
          !settings.removedWords.some((x) => R.normalizeWord(x) === n)) {
        settings.removedWords.push(btn.getAttribute("data-word"));
      }
      saveSettings();
      renderSettings();
      reclassify();
    });
    q(".xrc-reset").addEventListener("click", () => {
      const keep = { targetHandle: settings.targetHandle, panelCollapsed: settings.panelCollapsed, lang: settings.lang, followBannerDismissed: settings.followBannerDismissed };
      settings = R.mergeSettings(keep);
      saveSettings();
      renderSettings();
      reclassify();
    });

    // 浮窗内的键盘事件不要触发 X 的快捷键
    root.addEventListener("keydown", (e) => e.stopPropagation());
    applyLang();
  }

  // ---------- v1.2.0：一键勾选 / 汇总清单 / 日期直达 ----------
  let listOpen = false;

  function renderWindowControls() {
    if (!ui) return;
    const sel = ui.querySelector(".xrc-search-window");
    const prevBtn = ui.querySelector(".xrc-chunk-prev");
    const nextBtn = ui.querySelector(".xrc-chunk-next");
    const statusEl = ui.querySelector(".xrc-window-status");
    if (sel && document.activeElement !== sel) sel.value = String(settings.searchWindowDays || 0);
    if (!settings.searchWindowDays) {
      if (prevBtn) prevBtn.hidden = true;
      if (nextBtn) nextBtn.hidden = true;
      if (statusEl) statusEl.hidden = true;
      return;
    }
    const win = R.computeSearchWindow(settings.dateFrom, settings.dateTo, settings.searchWindowDays, settings.searchChunkStart, curLang());
    if (win.error) {
      if (prevBtn) prevBtn.hidden = true;
      if (nextBtn) nextBtn.hidden = true;
      if (statusEl) {
        statusEl.textContent = t("winNeedStart", settings.searchWindowDays);
        statusEl.hidden = false;
      }
      return;
    }
    if (prevBtn) { prevBtn.hidden = false; prevBtn.disabled = !win.hasPrev; }
    if (nextBtn) { nextBtn.hidden = false; nextBtn.disabled = !win.hasNext; }
    if (statusEl) {
      const span = win.from === win.to ? win.from : (win.from + " ～ " + win.to);
      statusEl.textContent = t("winStatus", span, settings.dateTo);
      statusEl.hidden = false;
    }
  }

  function jumpToDaysAgo(days) {
    detectedHandle = detectHandle() || detectedHandle;
    const h = targetHandle();
    if (!h) { flash(t("flNeedHandle")); return; }
    const today = R.formatLocalDate(new Date());
    const target = R.addDays(today, -days);
    settings.dateFrom = "";
    settings.dateTo = target;
    settings.searchWindowDays = 0;
    settings.searchChunkStart = "";
    renderSettings();
    const url = R.buildDateSearchUrl(h, "", target, { exactUntil: true });
    saveSettings(() => { if (url) location.href = url; });
  }

  function jumpToDateSearch(mode) {
    detectedHandle = detectHandle() || detectedHandle;
    const h = targetHandle();
    if (!h) { flash(t("flNeedHandle")); return; }
    if (!settings.searchWindowDays) {
      const url = R.buildDateSearchUrl(h, settings.dateFrom, settings.dateTo);
      if (url) location.href = url;
      return;
    }
    const curWin = R.computeSearchWindow(settings.dateFrom, settings.dateTo, settings.searchWindowDays, settings.searchChunkStart, curLang());
    if (curWin.error) { flash(curWin.error); return; }
    let targetStart = curWin.from;
    if (mode === "start") {
      targetStart = R.computeSearchWindow(settings.dateFrom, settings.dateTo, settings.searchWindowDays, "").from;
    } else if (mode === "next") {
      if (!curWin.hasNext) { flash(t("flAtEnd")); return; }
      targetStart = curWin.nextStart;
    } else if (mode === "prev") {
      if (!curWin.hasPrev) { flash(t("flAtStart")); return; }
      targetStart = curWin.prevStart;
    }
    const nextWin = R.computeSearchWindow(settings.dateFrom, settings.dateTo, settings.searchWindowDays, targetStart, curLang());
    settings.searchChunkStart = nextWin.from;
    renderWindowControls();
    const url = R.buildDateSearchUrl(h, nextWin.from, nextWin.to);
    saveSettings(() => { if (url) location.href = url; });
  }

  function setChecked(id, checked) {
    const st = state.get(id);
    if (!st || st.deleted) return;
    st.manual = true;
    st.checked = !!checked;
    const art = findArticleById(id);
    if (art) {
      const cb = art.querySelector('.xrc-bar[data-xrc-id="' + id + '"] .xrc-cb');
      if (cb) cb.checked = st.checked;
      updateArticleClasses(art, st);
    }
    renderPanel();
  }

  function selectAllFlagged() {
    let n = 0;
    for (const st of state.values()) {
      if (st.deleted) continue;
      st.manual = true;
      st.checked = !!st.flagged;
      if (st.checked) n++;
    }
    syncBarsFromState();
    renderPanel();
    flash(t("flSelectedFlagged", n));
  }

  function clearAllChecked() {
    for (const st of state.values()) {
      if (st.deleted) continue;
      st.manual = true;
      st.checked = false;
    }
    syncBarsFromState();
    renderPanel();
    flash(t("flClearedChecked"));
  }

  function selectAllOnPage() {
    let n = 0;
    for (const art of findTweetArticles()) {
      const id = tweetIdentity(art);
      if (!id) continue;
      const st = state.get(id.id);
      if (!st || st.deleted || !art.querySelector(".xrc-bar")) continue;
      st.manual = true;
      st.checked = true;
      n++;
    }
    syncBarsFromState();
    renderPanel();
    flash(t("flSelectedPage", n));
  }

  function syncBarsFromState() {
    for (const bar of document.querySelectorAll(".xrc-bar")) {
      const id = bar.getAttribute("data-xrc-id");
      const st = state.get(id);
      if (!st) continue;
      const cb = bar.querySelector(".xrc-cb");
      if (cb) cb.checked = !!st.checked;
      const art = bar.closest("article");
      if (art) updateArticleClasses(art, st);
    }
  }

  function plainText(html) {
    const d = document.createElement("div");
    d.innerHTML = String(html || "");
    return (d.textContent || "").replace(/\s+/g, " ").trim();
  }

  function renderList() {
    if (!ui || !listOpen) return;
    const box = ui.querySelector(".xrc-list");
    if (!box) return;
    const items = Array.from(state.entries())
      .filter(([, st]) => !st.deleted && (st.flagged || st.checked))
      .sort((a, b) => a[1].order - b[1].order);
    const html = items.map(([id, st]) => {
      const lang = curLang();
      const badges = R.typeBadges(st.metrics, lang).map((b) => '<span class="xrc-tag xrc-tag-type">' + escapeHtml(b) + "</span>").join("");
      const reasons = st.reasons.map((r) => '<span class="xrc-tag xrc-tag-hit">' + escapeHtml(r) + "</span>").join("")
        + st.protectedBy.map((r) => '<span class="xrc-tag xrc-tag-protect">' + escapeHtml(t("tagProtect", r)) + "</span>").join("")
        + (st.manual ? '<span class="xrc-tag xrc-tag-manual">' + escapeHtml(t("tagManual", st.checked)) + "</span>" : "");
      const summary = plainText(st.text) || t("noText");
      const onPage = !!findArticleById(id);
      return '<div class="xrc-list-item' + (st.checked ? " xrc-list-checked" : "") + '" data-id="' + escapeHtml(id) + '">'
        + '<input type="checkbox" class="xrc-list-cb" data-id="' + escapeHtml(id) + '"' + (st.checked ? " checked" : "") + ">"
        + '<div class="xrc-list-main"><div class="xrc-list-meta">' + (st.date ? escapeHtml(st.date) + " · " : "")
        + escapeHtml(R.metricsSummary(st.metrics, lang)) + " " + badges + "</div>"
        + '<div class="xrc-list-text">' + escapeHtml(summary.length > 60 ? summary.slice(0, 60) + "…" : summary) + "</div>"
        + '<div class="xrc-list-reasons">' + reasons + "</div></div>"
        + '<button type="button" class="xrc-btn xrc-list-locate" data-id="' + escapeHtml(id) + '"' + (onPage ? "" : ' title="' + escapeHtml(t("notOnPageTitle")) + '"') + ">" + escapeHtml(t("locateBtn")) + "</button>"
        + "</div>";
    }).join("");
    if (box.innerHTML !== html) box.innerHTML = html;
    const c = ui.querySelector(".xrc-list-count");
    if (c) c.textContent = t("listCount", items.length, items.filter(([, st]) => st.checked).length);
  }

  // ---------- v1.2.0：删除模式（全部走页面正常点击） ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  async function stepPause(shouldAbort) {
    const end = Date.now() + rand(250, 700);
    while (Date.now() < end) {
      if (shouldAbort && shouldAbort()) return;
      await sleep(50);
    }
  }

  async function waitFor(fn, timeoutMs, shouldAbort) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (shouldAbort && shouldAbort()) return null;
      try { const v = fn(); if (v) return v; } catch (e) { /* ignore */ }
      await sleep(100);
    }
    return null;
  }

  function visibleCheckedIds() {
    return checkedIdsInOrder().filter((id) => !!findArticleById(id));
  }

  function nextVisibleCheckedId(afterId) {
    const all = checkedIdsInOrder();
    const vis = all.filter((id) => !!findArticleById(id));
    if (!vis.length) return null;
    if (!afterId) return vis[0];
    const curOrder = state.get(afterId) ? state.get(afterId).order : -1;
    const after = vis.find((id) => state.get(id).order > curOrder && id !== afterId);
    return after || vis.find((id) => id !== afterId) || (vis.includes(afterId) ? afterId : null);
  }

  function highlight(article) {
    document.querySelectorAll(".xrc-located").forEach((el) => el.classList.remove("xrc-located"));
    article.scrollIntoView({ behavior: "smooth", block: "center" });
    article.classList.add("xrc-located");
  }

  function closeOpenMenus() {
    // 彻底关闭 X 残留的确认弹窗 / 下拉菜单 / 遮罩层，防止页面卡死无法滚动或点击
    try {
      let cancelBtn = document.querySelector('[data-testid="confirmationSheetCancel"]');
      if (!cancelBtn && confirmButton()) {
        for (const dlg of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
          if (dlg.closest("#xrc-panel")) continue;
          for (const b of dlg.querySelectorAll('button, [role="button"]')) {
            if (/^(取消|Cancel)$/i.test((b.textContent || "").trim())) { cancelBtn = b; break; }
          }
          if (cancelBtn) break;
        }
      }
      if (cancelBtn) cancelBtn.click();
    } catch (e) { /* ignore */ }
    try {
      if (document.querySelector('[role="menu"], [data-testid="Dropdown"], [data-testid="confirmationSheetDialog"]')) {
        const mask = document.querySelector('[data-testid="mask"]');
        if (mask) mask.click();
      }
    } catch (e) { /* ignore */ }
    try {
      const ev = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true });
      (document.activeElement || document.body || document).dispatchEvent(ev);
      document.dispatchEvent(ev);
      window.dispatchEvent(ev);
    } catch (e) { /* ignore */ }
    try {
      if (!document.querySelector('[data-testid="confirmationSheetDialog"]')) {
        if (document.documentElement && document.documentElement.style.overflow === "hidden") {
          document.documentElement.style.overflow = "";
        }
        if (document.body && document.body.style.overflow === "hidden") {
          document.body.style.overflow = "";
        }
      }
    } catch (e) { /* ignore */ }
  }

  // 找到当前打开的菜单里文字恰为「删除 / Delete」的菜单项（排除「删除书签」等）
  function findDeleteMenuItem() {
    const items = document.querySelectorAll('[role="menuitem"]');
    for (const it of items) {
      const t = (it.textContent || "").replace(/\s+/g, " ").trim();
      if (/^(删除|刪除|Delete)$/i.test(t)) return it;
    }
    // v1.3.2 新版 x-web（Base UI 弹层）：菜单里的按钮 / menuitemcheckbox 等，文字必须恰好是「删除 / Delete」
    for (const menu of document.querySelectorAll('[role="menu"]')) {
      if (menu.closest("#xrc-panel, .xrc-bar")) continue;
      for (const it of menu.querySelectorAll('button, [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [data-slot*="menu-item"]')) {
        if (it.closest("#xrc-panel, .xrc-bar")) continue;
        const t = (it.textContent || "").replace(/\s+/g, " ").trim();
        if (/^(删除|刪除|Delete)$/i.test(t)) return it;
      }
    }
    return null;
  }

  const DELETE_LABEL_RE = /^(删除|刪除|Delete)$/i;
  function confirmButton() {
    const classic = document.querySelector('[data-testid="confirmationSheetConfirm"]');
    if (classic) return classic;
    // v1.3.2 新版 x-web：确认框是 role=dialog / alertdialog，确认按钮文字恰好为「删除 / Delete」
    for (const dlg of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      if (dlg.closest("#xrc-panel")) continue;
      for (const b of dlg.querySelectorAll('button, [role="button"]')) {
        const t = (b.textContent || "").replace(/\s+/g, " ").trim();
        if (DELETE_LABEL_RE.test(t)) return b;
      }
    }
    return null;
  }

  function confirmFromEvent(t) {
    const classic = t.closest('[data-testid="confirmationSheetConfirm"]');
    if (classic) return classic;
    const b = t.closest('button, [role="button"]');
    if (!b || b.closest("#xrc-panel, .xrc-bar")) return null;
    const dlg = b.closest('[role="dialog"], [role="alertdialog"]');
    if (!dlg) return null;
    return DELETE_LABEL_RE.test((b.textContent || "").replace(/\s+/g, " ").trim()) ? b : null;
  }

  const RATE_RE = /rate limit|too many|try again later|something went wrong|限制|稍后再试|稍後再試|出错|出錯|错误|錯誤|\berror\b/i;
  function detectRateOrError() {
    for (const t of document.querySelectorAll(SEL.toast + ', [role="alert"]')) {
      const txt = (t.textContent || "").trim();
      if (txt && RATE_RE.test(txt)) return txt.slice(0, 80);
    }
    return "";
  }

  // 打开某条的 ... 菜单并点击「删除」，停在确认框前。返回 { ok, reason }
  async function openDeleteConfirm(id, shouldAbort) {
    if (shouldAbort && shouldAbort()) return { ok: false, aborted: true, reason: t("reasonStopped") };
    const article = findArticleById(id);
    if (!article) return { ok: false, reason: t("reasonNotOnPage") };
    if (confirmButton()) return { ok: false, reason: t("reasonConfirmExists") };
    highlight(article);
    const caret = ownCaret(article);
    if (!caret) return { ok: false, reason: t("reasonNoCaret") };
    await stepPause(shouldAbort);
    if (shouldAbort && shouldAbort()) return { ok: false, aborted: true, reason: t("reasonStopped") };
    caret.click();
    const item = await waitFor(findDeleteMenuItem, 3000, shouldAbort);
    if (shouldAbort && shouldAbort()) { closeOpenMenus(); return { ok: false, aborted: true, reason: t("reasonStopped") }; }
    if (!item) { closeOpenMenus(); return { ok: false, reason: t("reasonNoDeleteItem") }; }
    await stepPause(shouldAbort);
    if (shouldAbort && shouldAbort()) { closeOpenMenus(); return { ok: false, aborted: true, reason: t("reasonStopped") }; }
    item.click();
    const confirm = await waitFor(confirmButton, 3000, shouldAbort);
    if (shouldAbort && shouldAbort()) { closeOpenMenus(); return { ok: false, aborted: true, reason: t("reasonStopped") }; }
    if (!confirm) { closeOpenMenus(); return { ok: false, reason: t("reasonNoConfirm") }; }
    return { ok: true, confirm };
  }

  let mode1Busy = false;
  let mode1LastId = null;
  async function mode1Next() {
    if (runner.active) { flash(t("flMode2Running")); return; }
    if (mode1Busy) return;
    if (confirmButton()) { flash(t("flHandleConfirmFirst")); return; }
    const id = nextVisibleCheckedId(mode1LastId || cursorId);
    if (!id) {
      const any = checkedIdsInOrder().length;
      flash(any ? t("flNotVisibleScroll") : t("flNoChecked"));
      return;
    }
    mode1Busy = true;
    try {
      const res = await openDeleteConfirm(id);
      if (!res.ok) { flash(t("flMode1Stop", res.reason)); return; }
      mode1LastId = id;
      cursorId = id;
      pendingConfirmId = id;
      flash(t("flMode1Ready"));
    } finally {
      mode1Busy = false;
      renderPanel();
    }
  }

  // 记录模式一打开的确认框对应的回复，用户亲自确认后计数
  let pendingConfirmId = null;

  const runner = {
    active: false,
    paused: false,
    stopRequested: false,
    deletedThisBatch: 0,
    limit: 15,
    skipped: [],
    statusText: "",
    countdownEnd: 0,
  };
  let runTicker = null;

  function mode2Ask() {
    if (runner.active) { flash(t("flMode2RunningShort")); return; }
    if (confirmButton()) { flash(t("reasonConfirmExists")); return; }
    const ids = checkedIdsInOrder();
    if (!ids.length) { flash(t("flNoChecked")); return; }
    const vis = visibleCheckedIds().length;
    const n = Math.min(settings.batchLimit, vis);
    const box = ui.querySelector(".xrc-confirm");
    ui.querySelector(".xrc-confirm-text").textContent =
      t("mode2ConfirmText", ids.length, vis, n, settings.batchLimit, settings.minDelaySec, settings.maxDelaySec);
    box.hidden = false;
  }

  function setRunStatus(text) {
    runner.statusText = text;
    renderRunStatus();
  }

  function renderRunStatus() {
    if (!ui) return;
    const el = ui.querySelector(".xrc-run-status");
    if (!el) return;
    let txt = runner.statusText;
    if (runner.active && runner.countdownEnd) {
      const left = Math.max(0, Math.ceil((runner.countdownEnd - Date.now()) / 1000));
      txt += t("secLeft", left);
    }
    if (runner.paused) txt = t("pausedPrefix") + txt;
    el.textContent = txt;
    const pb = ui.querySelector(".xrc-run-pause");
    if (pb) pb.textContent = runner.paused ? t("resumeBtn") : t("pauseBtn");
  }

  // 可暂停/停止的等待；返回 false 表示被停止
  async function interruptibleWait(ms) {
    const end = Date.now() + ms;
    let pauseAccum = 0;
    while (true) {
      if (runner.stopRequested) return false;
      if (runner.paused) { await sleep(150); pauseAccum += 150; continue; }
      if (Date.now() >= end + pauseAccum) return true;
      await sleep(120);
    }
  }

  function mode2TogglePause() {
    if (!runner.active) return;
    runner.paused = !runner.paused;
    renderRunStatus();
  }

  function mode2Stop(reason) {
    runner.stopRequested = true;
    runner.paused = false;
    runner.stopReason = reason || t("reasonStopped");
    closeOpenMenus();
    if (!runner.active) {
      if (ui) {
        const rb = ui.querySelector(".xrc-run-btns");
        if (rb) rb.hidden = true;
      }
      return;
    }
    setRunStatus(t("stoppingText"));
  }

  async function waitArticleGone(id, timeoutMs) {
    return !!(await waitFor(() => !findArticleById(id), timeoutMs, () => runner.stopRequested));
  }

  async function mode2Start() {
    if (runner.active) return;
    ui.querySelector(".xrc-confirm").hidden = true;
    if (confirmButton()) { flash(t("reasonConfirmExists")); return; }
    runner.active = true;
    runner.paused = false;
    runner.stopRequested = false;
    runner.deletedThisBatch = 0;
    runner.skipped = [];
    runner.limit = settings.batchLimit;
    runner.countdownEnd = 0;
    ui.querySelector(".xrc-run").hidden = false;
    const runBtns = ui.querySelector(".xrc-run-btns");
    if (runBtns) runBtns.hidden = false;
    setRunStatus(t("preparingText"));
    clearInterval(runTicker);
    runTicker = setInterval(renderRunStatus, 300);

    const attempted = new Set();
    let finishMsg = "";
    try {
      while (true) {
        if (runner.stopRequested) { finishMsg = runner.stopReason || t("reasonStopped"); break; }
        if (runner.paused) { await sleep(150); continue; }
        if (runner.deletedThisBatch >= runner.limit) { finishMsg = t("batchLimitReached", runner.limit); break; }
        const err = detectRateOrError();
        if (err) { finishMsg = t("rateLimitDetected", err); break; }

        const vis = visibleCheckedIds().filter((id) => !attempted.has(id));
        if (!vis.length) { finishMsg = t("batchAllVisibleDone"); break; }
        const id = vis[0];
        attempted.add(id);
        setRunStatus(t("processingItem", runner.deletedThisBatch + 1, runner.deletedThisBatch, runner.limit));
        const res = await openDeleteConfirm(id, () => runner.stopRequested);
        if (res.aborted || runner.stopRequested) { closeOpenMenus(); finishMsg = runner.stopReason || t("reasonStopped"); break; }
        if (!res.ok) { closeOpenMenus(); finishMsg = t("autoStopReason", res.reason); break; }
        if (runner.stopRequested) { closeOpenMenus(); finishMsg = runner.stopReason || t("reasonStopped"); break; }
        // 暂停：在点确认框之前等待继续或停止
        while (runner.paused && !runner.stopRequested) await sleep(150);
        if (runner.stopRequested) { closeOpenMenus(); finishMsg = runner.stopReason || t("reasonStopped"); break; }
        if (!document.contains(res.confirm)) { finishMsg = t("confirmClosed"); break; }
        const err2 = detectRateOrError();
        if (err2) { finishMsg = t("rateLimitDetected", err2); break; }
        await stepPause(() => runner.stopRequested);
        if (runner.stopRequested) { closeOpenMenus(); finishMsg = runner.stopReason || t("reasonStopped"); break; }
        const cLabel = (res.confirm.textContent || "").trim();
        if (!/删除|刪除|Delete/i.test(cLabel)) { finishMsg = t("confirmNotDelete"); break; }
        // 用户已二次确认开始慢速删：此处点击 X 原生确认框的「删除」
        res.confirm.click();
        const gone = await waitArticleGone(id, 6000);
        const err3 = detectRateOrError();
        if (err3) { finishMsg = t("rateLimitDetected", err3); break; }
        if (!gone) { finishMsg = t("stillOnPage"); break; }
        const st = state.get(id);
        if (st) { st.deleted = true; st.checked = false; }
        runner.deletedThisBatch++;
        renderPanel();

        if (runner.deletedThisBatch >= runner.limit) { finishMsg = t("batchLimitReached", runner.limit); break; }
        if (runner.stopRequested) { finishMsg = runner.stopReason || t("reasonStopped"); break; }
        const waitMs = rand(settings.minDelaySec, settings.maxDelaySec) * 1000;
        runner.countdownEnd = Date.now() + waitMs;
        setRunStatus(t("waitingNext", runner.deletedThisBatch, runner.limit));
        const cont = await interruptibleWait(waitMs);
        runner.countdownEnd = 0;
        if (!cont) { finishMsg = runner.stopReason || t("reasonStopped"); break; }
      }
    } catch (e) {
      finishMsg = t("exceptionStop", e && e.message ? e.message : e);
    }
    const remaining = checkedIdsInOrder();
    const notVisible = remaining.filter((id) => !findArticleById(id)).length;
    runner.active = false;
    runner.paused = false;
    runner.countdownEnd = 0;
    clearInterval(runTicker);
    closeOpenMenus();
    const rb = ui && ui.querySelector(".xrc-run-btns");
    if (rb) rb.hidden = true;
    const summary = t("mode2Summary", finishMsg, runner.deletedThisBatch, remaining.length, notVisible);
    setRunStatus(summary);
    flash(summary);
    setTimeout(() => { try { scan(); } catch (e) { /* ignore */ } }, 150);
  }

  function setCollapsed(v) {
    settings.panelCollapsed = !!v;
    saveSettings();
    renderPanel();
  }

  function teardownUI() {
    clearTimeout(scanTimer);
    scanTimer = null;
    clearBars();
    document.querySelectorAll(".xrc-located").forEach((a) => a.classList.remove("xrc-located"));
    if (ui && ui.parentNode) ui.parentNode.removeChild(ui);
    const orphan = document.getElementById("xrc-panel");
    if (orphan && orphan.parentNode) orphan.parentNode.removeChild(orphan);
  }

  function exitPlugin(persist) {
    mode2Stop(t("exitedPlugin"));
    closeOpenMenus();
    settings.enabled = false;
    if (persist) saveSettings();
    teardownUI();
  }

  function ensurePanelOpen(msg) {
    let changed = false;
    if (!settings.enabled) { settings.enabled = true; changed = true; }
    if (settings.panelCollapsed) { settings.panelCollapsed = false; changed = true; }
    if (changed) saveSettings();
    ensurePanelMounted();
    updateTheme();
    renderSettings();
    scan();
    if (msg) flash(msg);
  }

  globalThis.__xrcEnsureOpen = () => ensurePanelOpen(t("reopenedMsg"));

  function clearBars() {
    document.querySelectorAll(".xrc-bar").forEach((b) => b.remove());
    document.querySelectorAll(".xrc-flagged, .xrc-checked").forEach((a) => a.classList.remove("xrc-flagged", "xrc-checked"));
  }

  function reclassify() {
    // 设置变化后重新判定；用户手动改过的勾选保持不变（manual 标记）
    scan();
  }

  let flashTimer = null;
  function flash(msg) {
    if (!ui) return;
    const el = ui.querySelector(".xrc-flash");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { el.hidden = true; }, 3500);
  }

  function renderSettings() {
    if (!ui) return;
    const q = (s) => ui.querySelector(s);
    q(".xrc-short").value = settings.shortLimit;
    q(".xrc-likes").value = settings.likeThreshold;
    q(".xrc-replies").value = settings.replyThreshold;
    q(".xrc-protect-engage").checked = settings.protectHighEngagement;
    q(".xrc-replies-only").checked = settings.repliesOnly;
    const setV = (sel, v) => { const el = q(sel); if (el && document.activeElement !== el) el.value = (v === null || v === undefined) ? "" : v; };
    q(".xrc-text-on").checked = settings.textRulesEnabled;
    setV(".xrc-protect-views", settings.protectViews);
    setV(".xrc-engage-th", settings.engagementThreshold);
    setV(".xrc-protect-rr", settings.protectReplyRate);
    setV(".xrc-protect-er", settings.protectEngagementRate);
    q(".xrc-low-views-on").checked = settings.lowViewsEnabled; setV(".xrc-low-views", settings.lowViewsMax);
    q(".xrc-low-rr-on").checked = settings.lowReplyRateEnabled; setV(".xrc-low-rr", settings.lowReplyRateMax);
    q(".xrc-low-er-on").checked = settings.lowEngagementRateEnabled; setV(".xrc-low-er", settings.lowEngagementRateMax);
    q(".xrc-low-eng-on").checked = settings.lowEngagementEnabled; setV(".xrc-low-eng", settings.lowEngagementMax);
    q(".xrc-low-logic").value = settings.lowDataLogic;
    for (const k of ["typePhoto", "typeGif", "typeVideo", "typeQuote"]) q(".xrc-" + k).value = settings[k];
    setV(".xrc-batch", settings.batchLimit);
    setV(".xrc-min-delay", settings.minDelaySec);
    setV(".xrc-max-delay", settings.maxDelaySec);
    const logicEl = q(".xrc-logic-text");
    if (logicEl) {
      const lowOn = settings.lowViewsEnabled || settings.lowReplyRateEnabled || settings.lowEngagementRateEnabled || settings.lowEngagementEnabled;
      if (!settings.textRulesEnabled && !lowOn) logicEl.textContent = t("logicBothOff");
      else if (!settings.textRulesEnabled) logicEl.textContent = t("logicLowOnly");
      else if (!lowOn) logicEl.textContent = t("logicTextOnly");
      else if (settings.lowDataLogic === "and") logicEl.textContent = t("logicBothAnd");
      else logicEl.textContent = t("logicBothOr");
      logicEl.textContent += t("logicPriority");
    }
    const df = q(".xrc-date-from");
    const dt = q(".xrc-date-to");
    if (document.activeElement !== df) df.value = settings.dateFrom || "";
    if (document.activeElement !== dt) dt.value = settings.dateTo || "";
    renderWindowControls();
    const custom = new Set(settings.customWords.map(R.normalizeWord));
    const words = R.activeTemplates(settings);
    q(".xrc-words").innerHTML = words.map((w) =>
      '<span class="xrc-word' + (custom.has(w) ? " xrc-word-custom" : "") + '">' + escapeHtml(w) +
      '<button type="button" data-word="' + escapeHtml(w) + '" title="' + escapeHtml(t("deleteWordTitle")) + '">×</button></span>').join("");
  }

  function renderPanel() {
    if (!ui) return;
    ui.classList.toggle("xrc-collapsed", !!settings.panelCollapsed);
    let flagged = 0, checked = 0, deleted = 0;
    for (const s of state.values()) {
      if (s.deleted) { deleted++; continue; }
      if (s.flagged) flagged++;
      if (s.checked) checked++;
    }
    const q = (s) => ui.querySelector(s);
    q(".xrc-n-flagged").textContent = String(flagged);
    q(".xrc-n-checked").textContent = String(checked);
    q(".xrc-n-deleted").textContent = String(deleted);
    q(".xrc-cap-count").textContent = String(checked);
    const hi = q(".xrc-handle");
    if (document.activeElement !== hi) hi.value = settings.targetHandle ? "@" + settings.targetHandle : "";
    const df = q(".xrc-date-from");
    const dt = q(".xrc-date-to");
    if (document.activeElement !== df) df.value = settings.dateFrom || "";
    if (document.activeElement !== dt) dt.value = settings.dateTo || "";
    const target = targetHandle();
    q(".xrc-detected").textContent = settings.targetHandle
      ? t("detectedManual")
      : (target ? t("detectedAuto", target) : t("detectedNone"));
    const gotoWrap = q(".xrc-goto-wrap");
    if (gotoWrap) gotoWrap.hidden = onWithReplies();
    renderList();
  }

  // ---------- 主题 ----------
  function updateTheme() {
    if (!ui) return;
    try {
      const bg = document.body ? (getComputedStyle(document.body).backgroundColor || "") : "";
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      let dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      if (m) {
        const lum = (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
        dark = lum < 0.5;
      }
      ui.classList.toggle("xrc-dark", !!dark);
      document.documentElement.classList.toggle("xrc-dark-page", !!dark);
    } catch (e) { /* ignore */ }
  }

  // ---------- 启动 ----------
  async function init() {
    try {
      settings = R.mergeSettings(await storage.get());
      if (settings.enabled) {
        ensurePanelMounted();
        updateTheme();
        renderSettings();
        scan();
      }

      const mo = new MutationObserver((muts) => {
        if (!settings.enabled) return;
        ensurePanelMounted();
        let relevant = false;
        for (const m of muts) {
          const tgt = m.target;
          if (tgt instanceof Element && tgt.closest && tgt.closest("#xrc-panel, .xrc-bar")) continue;
          relevant = true;
          break;
        }
        if (!relevant) return;
        checkPendingDeletion();
        scheduleScan();
      });
      const obsRoot = document.body || document.documentElement;
      if (obsRoot) mo.observe(obsRoot, { childList: true, subtree: true });

      // SPA 路由变化监听（popstate + hashchange + 定时兜底）
      let lastUrl = location.pathname + location.search;
      const onRouteChange = () => {
        const cur = location.pathname + location.search;
        if (cur !== lastUrl) {
          lastUrl = cur;
          for (const [k, v] of state.entries()) {
            if (!v.deleted) state.delete(k);
          }
          clearBars();
          detectedHandle = detectHandle() || detectedHandle;
          ensurePanelMounted();
          scheduleScan();
        }
      };
      window.addEventListener("popstate", onRouteChange);
      window.addEventListener("hashchange", onRouteChange);
      setInterval(() => {
        if (!settings.enabled) return;
        ensurePanelMounted();
        onRouteChange();
        updateTheme();
      }, 800);

      try {
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area !== "local" || !changes.xrcSettings) return;
          settings = R.mergeSettings(changes.xrcSettings.newValue || {});
          if (!settings.enabled) {
            exitPlugin(false);
            return;
          }
          ensurePanelMounted();
          updateTheme();
          applyLang();
          clearBars();
          scan();
        });
      } catch (e) { /* ignore */ }

      try {
        chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
          if (msg && msg.type === "xrc:handle") {
            detectedHandle = detectHandle() || detectedHandle;
            sendResponse({ ok: true, handle: targetHandle() });
            return true;
          }
          if (msg && msg.type === "xrc:open") {
            ensurePanelOpen(t("openedMsg"));
            sendResponse({ ok: true, onWithReplies: onWithReplies(), handle: targetHandle() });
            return true;
          }
          if (msg && msg.type === "xrc:exit") {
            exitPlugin(true);
            sendResponse({ ok: true });
            return true;
          }
        });
      } catch (e) { /* ignore */ }
    } catch (e) {
      try { console.warn("[xrc] init error:", e); } catch (_) { /* ignore */ }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
