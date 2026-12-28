/**
 * MultiExam Studio — Core Application Engine
 * Local-first, multi-certification PWA quiz platform.
 */
(() => {
  "use strict";

  const PALETTES = window.MULTI_EXAM_PALETTES || {};
  const BUILTIN_EXAMS = Array.isArray(window.MULTI_EXAM_BUILTINS) ? window.MULTI_EXAM_BUILTINS : [];
  const SAMPLE_PACKS = window.MULTI_EXAM_SAMPLES || {};
  const Parser = window.MultiExamParser;
  const Storage = window.MultiExamStorage;
  const Docx = window.MultiExamDocx;

  const PALETTE_PAGE_SIZE = 50;
  const CHOICE_LABELS = ["A", "B", "C", "D", "E"];

  const $ = (id) => document.getElementById(id);

  // Immediately hide static JS-blocked warning since JS is executing
  const jsWarn = $("js-blocked-warning");
  if (jsWarn) jsWarn.hidden = true;

  function showRuntimeError(err) {
    const banner = $("runtime-error-banner");
    const msg = $("runtime-error-msg");
    if (banner && msg) {
      msg.textContent = err && err.message ? err.message : String(err);
      banner.hidden = false;
    }
  }

  function escapeHtml(str) {
    return String(str === null || str === undefined ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatRichText(str) {
    if (!str) return "";
    return escapeHtml(str)
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br>");
  }

  function remapExplanationChoices(text, choiceOrder) {
    if (!text || !Array.isArray(choiceOrder) || choiceOrder.length < 2 || choiceOrder.length > 5) return text;
    if (choiceOrder.every((k, i) => k === CHOICE_LABELS[i])) return text;

    const map = {};
    choiceOrder.forEach((origKey, idx) => { map[origKey] = CHOICE_LABELS[idx]; });
    const mark = (s) => s.replace(/[A-E]/g, (k) => `\uE000${k}\uE001`);

    let out = String(text);
    out = out.replace(/(RACI[^。\n]*?[（\(])([A-E])/g, (_, pre, k) => `${pre}\uE002${k}\uE003`);
    out = out.replace(/([（\(])([A-E](?:\s*[・、,とやおよび]\s*[A-E])*)([）\)：:])/g,
      (_, l, body, r) => l + mark(body) + r);
    out = out.replace(/(正解\s*(?:[：:]|は)\s*(?:\*\*)?)([A-E])/g,
      (_, pre, k) => pre + mark(k));
    out = out.replace(/(選択肢\s*)([A-E](?:\s*[・、,とやおよび]\s*[A-E])*)/g,
      (_, pre, body) => pre + mark(body));
    out = out.replace(/(^|[^A-Za-z0-9_\uE000-\uE003])([A-E](?:\s*[・、,とやおよび]\s*[A-E])*)(?=(?:\*\*)?[（\(][^\x00-\x7F])/g,
      (_, pre, body) => pre + mark(body));
    out = out.replace(/^(\s*(?:[-*・]\s*)?(?:\*\*)?)([A-E](?:\s*[・、,とやおよび]\s*[A-E])*)(?=(?:\*\*)?(?:[（\(：:]|[はがをのもやと](?![A-Za-z])))/gm,
      (_, pre, body) => pre + mark(body));
    out = out.replace(/(^|[、。．：\s・（\(「]|なぜ|では|より|一方、?|しかし、?|また、?|なお、?|本問の)([A-E](?:\s*[・、,とや]\s*[A-E])*)(?=(?:\*\*)?(?:\s*(?:は|が|を|に|も|の|へ|や|と|ではなく|でも|だけ|のみ|こそ|について|のように|が該当|が正解|が最も)|[：:]))/gm,
      (_, pre, body) => pre + mark(body));

    out = out.replace(/\uE000([A-E])\uE001/g, (_, k) => map[k] || k);
    out = out.replace(/\uE002([A-E])\uE003/g, (_, k) => k);
    return out;
  }

  function formatExplanationHtml(rawExp, choiceOrder) {
    if (!rawExp) return "";
    const remapped = remapExplanationChoices(rawExp, choiceOrder);
    const lines = String(remapped).split("\n");
    let html = "";
    let inList = false;

    const closeList = () => {
      if (inList) {
        html += "</ul>";
        inList = false;
      }
    };

    lines.forEach((rawLine) => {
      const line = rawLine.trim();
      if (!line) {
        closeList();
        return;
      }
      const cleanHeader = line.replace(/^\*\*|\*\*$/g, "").trim();
      if (/^【.+】$/.test(cleanHeader)) {
        closeList();
        html += `<div class="exp-section-title">${escapeHtml(cleanHeader.replace(/^【|】$/g, ""))}</div>`;
        return;
      }
      const bulletMatch = line.match(/^(?:[*-]\s+|・\s*)(.+)$/);
      if (bulletMatch) {
        if (!inList) {
          html += `<ul class="exp-list">`;
          inList = true;
        }
        html += `<li>${formatRichText(bulletMatch[1])}</li>`;
        return;
      }
      closeList();
      html += `<p class="exp-para">${formatRichText(line)}</p>`;
    });
    closeList();
    return html;
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function safeScrollTop() {
    try {
      if (document.activeElement && document.activeElement !== document.body && typeof document.activeElement.blur === "function") {
        document.activeElement.blur();
      }
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      if (document.documentElement) document.documentElement.scrollTop = 0;
      if (document.body) document.body.scrollTop = 0;
    } catch (_) {}
  }

  // App State
  let customExams = Storage.loadCustomExams();
  let ALL_EXAMS = [];
  let activeExam = null;
  let activePacks = []; // [{ pack, questions }]
  let activeQuestions = [];
  let questionMap = new Map();
  let history = { attempts: 0, bestPct: null, wrongIds: [], flaggedIds: [] };
  let syncConfig = { gasUrl: "", autoSync: false, lastSyncAt: null, lastAddedCount: 0 };
  let isSyncingNow = false;
  let examCountCache = new Map(); // examId -> question count

  const setupState = {
    examScope: "all", // 'all' | 'latest' | 'single'
    selectedPackId: "",
    limit: "all",
    splitSets: false,
    mode: "practice",
    domain: "all",
    approach: "all",
    review: "all",
    timerMode: "up",
    timerPreset: "30",
    timerMinutes: 30,
    shuffleQuestions: false,
    shuffleChoices: false,
  };

  let session = null;
  let timerInterval = null;
  let breakInterval = null;
  let breakRemaining = 10 * 60;
  let breakRunning = false;
  let modalConfirmCallback = null;
  let modalCancelCallback = null;
  let palettePage = 0;

  const screens = {
    home: $("screen-home"),
    quiz: $("screen-quiz"),
    break: $("screen-break"),
    results: $("screen-results"),
    help: $("screen-help"),
  };

  // Theme & Accent
  function getCurrentTheme() {
    return document.documentElement.getAttribute("data-theme") || "light";
  }

  function applyAccentForExam(exam, theme) {
    const pal = PALETTES[(exam && exam.accent) || "indigo"] || PALETTES.indigo;
    if (!pal) return;
    const t = pal[theme === "dark" ? "dark" : "light"];
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--primary", t.primary);
    rootStyle.setProperty("--primary-hover", t.hover);
    rootStyle.setProperty("--primary-soft", t.soft);
    rootStyle.setProperty("--primary-border", t.border);
    rootStyle.setProperty("--primary-fg", theme === "dark" ? "#0B1220" : "#FFFFFF");
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const isDark = theme === "dark";
    $("icon-sun").hidden = !isDark;
    $("icon-moon").hidden = isDark;
    const metaTheme = $("meta-theme-color");
    if (metaTheme) metaTheme.setAttribute("content", isDark ? "#131518" : "#F6F5F1");
    Storage.lsSet(Storage.KEYS.THEME, theme);
    applyAccentForExam(activeExam, theme);
  }

  function initTheme() {
    let theme = "light";
    const saved = Storage.lsGet(Storage.KEYS.THEME, null);
    if (saved === "dark" || saved === "light") theme = saved;
    else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) theme = "dark";
    applyTheme(theme);
  }

  function rebuildExamList() {
    customExams = Storage.loadCustomExams();
    ALL_EXAMS = [...BUILTIN_EXAMS, ...customExams];
  }

  async function refreshExamCounts() {
    const map = new Map();
    for (const ex of ALL_EXAMS) {
      const sample = SAMPLE_PACKS[ex.id];
      const baseCount = sample && Array.isArray(sample.questions) ? sample.questions.length : 0;
      const stored = await Storage.idbGetPacksForExam(ex.id);
      const customCount = stored.reduce((acc, r) => acc + (Array.isArray(r.questions) ? r.questions.length : 0), 0);
      map.set(ex.id, baseCount + customCount);
    }
    examCountCache = map;
    renderExamTabs();
  }

  function renderExamTabs() {
    const wrap = $("exam-tabs");
    if (!wrap) return;
    wrap.innerHTML = "";
    ALL_EXAMS.forEach((ex) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "exam-tab" + (activeExam && activeExam.id === ex.id ? " active" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(Boolean(activeExam && activeExam.id === ex.id)));

      const code = document.createElement("span");
      code.className = "exam-tab-code";
      code.textContent = ex.shortCode || "EX";

      const name = document.createElement("span");
      name.textContent = ex.name.replace(/\s*試験対策$/, "");

      const cnt = document.createElement("span");
      cnt.className = "exam-tab-count";
      const n = examCountCache.has(ex.id) ? examCountCache.get(ex.id) : 0;
      cnt.textContent = `${n}問`;

      btn.appendChild(code);
      btn.appendChild(name);
      btn.appendChild(cnt);
      btn.addEventListener("click", () => switchExam(ex.id));
      wrap.appendChild(btn);
      if (activeExam && activeExam.id === ex.id) {
        requestAnimationFrame(() => {
          const left = btn.offsetLeft - wrap.offsetLeft;
          const right = left + btn.offsetWidth;
          if (left < wrap.scrollLeft || right > wrap.scrollLeft + wrap.clientWidth) {
            wrap.scrollLeft = Math.max(0, left - 8);
          }
        });
      }
    });
  }

  async function loadCatalogForExam(exam) {
    const rows = [];
    const sample = SAMPLE_PACKS[exam.id];
    if (sample && sample.pack && Array.isArray(sample.questions) && sample.questions.length > 0) {
      rows.push({
        pack: Object.assign({ isSample: true }, sample.pack),
        questions: sample.questions.map((q) => Object.assign({}, q)),
      });
    }
    const stored = await Storage.idbGetPacksForExam(exam.id);
    stored.sort((a, b) => String((b.pack && b.pack.date) || "").localeCompare(String((a.pack && a.pack.date) || "")));
    stored.forEach((r) => {
      if (r && r.pack && Array.isArray(r.questions)) {
        rows.push({ pack: Object.assign({ isSample: false }, r.pack), questions: r.questions });
      }
    });

    activePacks = rows;
    const qMap = new Map();
    rows.forEach((row) => {
      row.questions.forEach((q) => qMap.set(q.id, q));
    });
    questionMap = qMap;
    activeQuestions = Array.from(qMap.values());
    examCountCache.set(exam.id, activeQuestions.length);
  }

  async function switchExam(examId) {
    const found = ALL_EXAMS.find((e) => e.id === examId) || ALL_EXAMS[0];
    if (!found) return;
    activeExam = found;
    Storage.lsSet(Storage.KEYS.ACTIVE_EXAM, found.id);
    applyAccentForExam(found, getCurrentTheme());

    await loadCatalogForExam(found);
    history = Storage.loadHistory(found.id);
    syncConfig = Storage.loadSyncConfig(found.id);

    // Reset exam-specific filter selections safely
    setupState.examScope = "all";
    setupState.selectedPackId = activePacks[0] ? activePacks[0].pack.id : "";
    setupState.limit = "all";
    setupState.domain = "all";
    setupState.approach = "all";
    setupState.review = "all";
    setupState.splitSets = Boolean(found.mockSplit && found.mockSplit.enabledByDefault);
    setupState.timerMinutes = Number(found.defaultTimerMinutes) || 30;
    setupState.timerPreset = String(setupState.timerMinutes);

    const gasInp = $("input-gas-url");
    if (gasInp) gasInp.value = syncConfig.gasUrl || "";
    const autoChk = $("opt-auto-sync");
    if (autoChk) autoChk.checked = Boolean(syncConfig.autoSync);

    clearImportStatus();
    renderExamTabs();
    renderExamDynamicControls();
    refreshHomeUI();
  }

  function renderExamDynamicControls() {
    const ex = activeExam;
    if (!ex) return;

    // Limit chips
    const limitWrap = $("limit-chips");
    limitWrap.innerHTML = "";
    const limits = Array.isArray(ex.limits) && ex.limits.length > 0 ? ex.limits : [5, 10, 30, 60];
    const allChip = document.createElement("button");
    allChip.type = "button";
    allChip.className = "chip active";
    allChip.dataset.value = "all";
    allChip.textContent = "全問";
    allChip.addEventListener("click", () => handleFilterChipClick("limit", "all"));
    limitWrap.appendChild(allChip);

    limits.forEach((n) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.dataset.value = String(n);
      const isMockTotal = ex.mockSplit && ex.mockSplit.totalQuestions === n;
      btn.textContent = isMockTotal ? `${n}問 (本番目安)` : `${n}問`;
      btn.addEventListener("click", () => handleFilterChipClick("limit", String(n)));
      limitWrap.appendChild(btn);
    });

    // Domain chips
    $("domain-filter-label").textContent = ex.domainLabel || "出題領域";
    const domWrap = $("domain-chips");
    domWrap.innerHTML = "";
    const domains = Array.isArray(ex.domains) ? ex.domains : [];
    $("domain-filter-group").hidden = domains.length === 0;
    if (domains.length > 0) {
      const def = document.createElement("button");
      def.type = "button";
      def.className = "chip active";
      def.dataset.value = "all";
      def.textContent = "全領域";
      def.addEventListener("click", () => handleFilterChipClick("domain", "all"));
      domWrap.appendChild(def);
      domains.forEach((d) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip";
        b.dataset.value = d.key;
        b.textContent = d.label;
        b.addEventListener("click", () => handleFilterChipClick("domain", d.key));
        domWrap.appendChild(b);
      });
    }

    // Approach / style chips
    const approaches = Array.isArray(ex.approaches) ? ex.approaches : [];
    $("approach-filter-group").hidden = approaches.length === 0;
    $("approach-filter-label").textContent = ex.approachLabel || "出題タイプ";
    const apWrap = $("approach-chips");
    apWrap.innerHTML = "";
    if (approaches.length > 0) {
      const def = document.createElement("button");
      def.type = "button";
      def.className = "chip active";
      def.dataset.value = "all";
      def.textContent = "すべて";
      def.addEventListener("click", () => handleFilterChipClick("approach", "all"));
      apWrap.appendChild(def);
      approaches.forEach((a) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip";
        b.dataset.value = a.key;
        b.textContent = a.label;
        b.addEventListener("click", () => handleFilterChipClick("approach", a.key));
        apWrap.appendChild(b);
      });
    }

    // Timer presets
    const tpWrap = $("timer-preset-chips");
    tpWrap.innerHTML = "";
    const presets = Array.isArray(ex.timerPresets) && ex.timerPresets.length > 0 ? ex.timerPresets : [15, 30, 45, 60];
    presets.forEach((m) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.dataset.value = String(m);
      b.textContent = `${m}分`;
      b.addEventListener("click", () => handleTimerPresetClick(String(m)));
      tpWrap.appendChild(b);
    });
    const customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.className = "chip";
    customBtn.dataset.value = "custom";
    customBtn.textContent = "自由設定";
    customBtn.addEventListener("click", () => handleTimerPresetClick("custom"));
    tpWrap.appendChild(customBtn);

    // Pack selector dropdown
    populatePackDropdown();
    renderPackList();

    // Update chip highlights
    updateChipGroupUI("examScope", setupState.examScope);
    updateChipGroupUI("limit", setupState.limit);
    updateChipGroupUI("domain", setupState.domain);
    updateChipGroupUI("approach", setupState.approach);
    updateChipGroupUI("review", setupState.review);
    syncTimerInputsUI();
  }

  function populatePackDropdown() {
    const sel = $("select-exam-date");
    if (!sel) return;
    sel.innerHTML = "";
    activePacks.forEach((row) => {
      const opt = document.createElement("option");
      opt.value = row.pack.id;
      const badge = row.pack.isSample ? "[サンプル] " : "";
      opt.textContent = `${badge}${row.pack.label}（${row.questions.length}問）`;
      sel.appendChild(opt);
    });
    if (activePacks.some((r) => r.pack.id === setupState.selectedPackId)) {
      sel.value = setupState.selectedPackId;
    } else if (activePacks[0]) {
      setupState.selectedPackId = activePacks[0].pack.id;
      sel.value = activePacks[0].pack.id;
    }
  }

  function renderPackList() {
    const wrap = $("pack-list");
    if (!wrap) return;
    wrap.innerHTML = "";
    if (activePacks.length === 0) {
      wrap.innerHTML = `<p class="empty-msg">まだ問題パックがありません。下から JSON / CSV / Markdown を読み込んでください。</p>`;
      return;
    }
    activePacks.forEach((row) => {
      const p = row.pack;
      const div = document.createElement("div");
      div.className = "pack-row";

      const info = document.createElement("div");
      info.className = "pack-info";
      const title = document.createElement("span");
      title.className = "pack-title";
      title.textContent = `${p.isSample ? "【初期サンプル】" : ""}${p.title || p.label}（${row.questions.length}問）`;
      const meta = document.createElement("span");
      meta.className = "pack-meta";
      const parts = [];
      if (p.source) parts.push(`出典: ${p.source}`);
      if (p.license) parts.push(`ライセンス: ${p.license}`);
      if (!p.isSample && p.importedAt) {
        const dt = new Date(p.importedAt);
        if (!Number.isNaN(dt.getTime())) parts.push(`取込: ${dt.toLocaleDateString("ja-JP")}`);
      }
      meta.textContent = parts.length > 0 ? parts.join(" ・ ") : p.isSample ? "本アプリ独自作成のオリジナル問題" : "ローカル保存データ";
      info.appendChild(title);
      info.appendChild(meta);
      div.appendChild(info);

      if (!p.isSample) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "btn btn-ghost btn-sm danger-text";
        delBtn.textContent = "削除";
        delBtn.addEventListener("click", () => {
          openConfirmModal(
            "問題パックの削除",
            `「${p.title || p.label}」（${row.questions.length}問）をこの端末から削除しますか？`,
            async () => {
              await Storage.idbDeletePack(activeExam.id, p.id);
              await loadCatalogForExam(activeExam);
              renderExamTabs();
              populatePackDropdown();
              renderPackList();
              refreshHomeUI();
            }
          );
        });
        div.appendChild(delBtn);
      }
      wrap.appendChild(div);
    });
  }

  function updateChipGroupUI(groupName, value) {
    const row = document.querySelector(`.chip-row[data-filter-group="${groupName}"]`);
    if (!row) return;
    row.querySelectorAll(".chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.value === value);
    });
  }

  function setStudyModeUI(mode) {
    setupState.mode = mode;
    document.querySelectorAll(".mode-card").forEach((c) => {
      const sel = c.dataset.mode === mode;
      c.classList.toggle("selected", sel);
      const radio = c.querySelector('input[type="radio"]');
      if (radio) radio.checked = sel;
    });
  }

  function isSplitEligible() {
    const ex = activeExam;
    if (!ex || !ex.mockSplit) return false;
    return setupState.limit === String(ex.mockSplit.totalQuestions) && activeQuestions.length >= ex.mockSplit.totalQuestions;
  }

  function syncTimerInputsUI() {
    updateChipGroupUI("timerMode", setupState.timerMode);
    const cdBox = $("timer-countdown-config");
    if (cdBox) cdBox.hidden = setupState.timerMode !== "down";
    const exPresets = activeExam && Array.isArray(activeExam.timerPresets) ? activeExam.timerPresets.map(String) : [];
    const presetVal = exPresets.includes(String(setupState.timerMinutes)) ? String(setupState.timerMinutes) : "custom";
    setupState.timerPreset = presetVal;
    updateChipGroupUI("timerPreset", presetVal);
    const inp = $("input-timer-minutes");
    if (inp && Number(inp.value) !== setupState.timerMinutes) inp.value = String(setupState.timerMinutes);

    const splitActive = isSplitEligible() && setupState.splitSets;
    const lbl = $("label-timer-minutes");
    if (lbl) {
      lbl.textContent = splitActive && activeExam.mockSplit
        ? `1セット（${activeExam.mockSplit.setSize}問）の制限時間：`
        : "制限時間（分）：";
    }
  }

  function getFilteredQuestions() {
    let allowedSet = null;
    if (setupState.examScope === "latest" && activePacks.length > 0) {
      const customFirst = activePacks.find((r) => !r.pack.isSample) || activePacks[0];
      allowedSet = new Set(customFirst.questions.map((q) => q.id));
    } else if (setupState.examScope === "single" && setupState.selectedPackId) {
      const hit = activePacks.find((r) => r.pack.id === setupState.selectedPackId);
      allowedSet = new Set(hit ? hit.questions.map((q) => q.id) : []);
    }

    return activeQuestions.filter((q) => {
      if (allowedSet && !allowedSet.has(q.id)) return false;
      if (setupState.domain !== "all" && q.domain !== setupState.domain) return false;
      if (setupState.approach !== "all" && q.approach !== setupState.approach) return false;
      if (setupState.review === "wrong" && !history.wrongIds.includes(q.id)) return false;
      if (setupState.review === "flagged" && !history.flaggedIds.includes(q.id)) return false;
      return true;
    });
  }

  function refreshHomeUI() {
    const ex = activeExam;
    if (!ex) return;

    $("brand-mark").textContent = ex.shortCode || "ME";
    $("brand-title").textContent = ex.name;
    $("brand-sub-count").textContent = `${activePacks.length}セット・${activeQuestions.length.toLocaleString()}問収録`;

    $("hero-kicker").textContent = ex.kicker || "オリジナル演習サンプル ＋ 自作問題パック対応（非公式）";
    $("home-title").textContent = ex.name;
    $("hero-desc-text").textContent = ex.description || "";
    $("spec-total-summary").textContent = `${activePacks.length}セット / 計${activeQuestions.length.toLocaleString()}問`;
    const domainNames = (ex.domains || []).map((d) => d.label.replace(/[（\(].*?[）\)]/g, "")).join("・");
    $("spec-domains-summary").textContent = domainNames || "汎用カテゴリ";
    $("hero-trademark-note").textContent = ex.trademarkNote || "本アプリは公式団体とは無関係の非公式学習ツールです。";
    $("btn-delete-custom-exam").hidden = Boolean(ex.isBuiltin);

    $("single-exam-select-wrap").hidden = setupState.examScope !== "single";

    const splitBox = $("split-set-box");
    const splitEligible = isSplitEligible();
    splitBox.hidden = !splitEligible;
    if (splitEligible && ex.mockSplit) {
      $("split-set-label").textContent = ex.mockSplit.label;
      $("split-set-desc").textContent = ex.mockSplit.description;
      $("opt-split-sets").checked = setupState.splitSets;
    }

    syncTimerInputsUI();

    $("stat-attempts").textContent = String(history.attempts);
    $("stat-best").textContent = history.bestPct !== null ? `${history.bestPct}%` : "--%";
    $("stat-wrong-count").textContent = String(history.wrongIds.length);
    $("stat-flag-count").textContent = String(history.flaggedIds.length);

    const wrongChip = $("chip-filter-wrong");
    const flagChip = $("chip-filter-flagged");
    wrongChip.textContent = `要復習のみ (${history.wrongIds.length})`;
    flagChip.textContent = `フラグのみ (${history.flaggedIds.length})`;
    wrongChip.disabled = history.wrongIds.length === 0;
    flagChip.disabled = history.flaggedIds.length === 0;

    if (setupState.review === "wrong" && history.wrongIds.length === 0) {
      setupState.review = "all";
      updateChipGroupUI("review", "all");
    }
    if (setupState.review === "flagged" && history.flaggedIds.length === 0) {
      setupState.review = "all";
      updateChipGroupUI("review", "all");
    }

    const matched = getFilteredQuestions();
    const limitNum = setupState.limit === "all" ? matched.length : Math.min(matched.length, Number(setupState.limit));
    const startBtn = $("btn-start-quiz");
    startBtn.disabled = matched.length === 0;

    if (matched.length === 0) {
      startBtn.textContent = "該当する問題がありません";
    } else if (splitEligible && setupState.splitSets && ex.mockSplit) {
      const mins = setupState.timerMode === "down" ? `${setupState.timerMinutes}分` : "制限なし";
      startBtn.textContent = `分割模試を開始（${ex.mockSplit.setSize}問×${mins}×${ex.mockSplit.setCount}セット）`;
    } else if (limitNum < matched.length) {
      startBtn.textContent = `この条件で開始する（${limitNum}問 / 対象${matched.length}問）`;
    } else {
      startBtn.textContent = `この条件で開始する（${matched.length}問）`;
    }

    const saved = Storage.loadSession(ex.id);
    const validSaved = saved && saved.items.every((it) => questionMap.has(it.qId)) ? saved : null;
    const banner = $("resume-banner");
    if (validSaved) {
      banner.hidden = false;
      const modeLabel = validSaved.split && validSaved.split.enabled
        ? `分割模試（セット${validSaved.split.currentSet + 1}/${validSaved.split.setCount}）`
        : validSaved.mode === "exam" ? "模擬試験モード" : "一問一答・演習モード";
      const answeredCount = validSaved.items.filter((it) => isItemAnswered(questionMap.get(it.qId), it)).length;
      $("resume-meta").textContent = `${modeLabel} ・ ${validSaved.currentIndex + 1} / ${validSaved.items.length}問（回答済 ${answeredCount}問）`;
    } else {
      banner.hidden = true;
    }
  }

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      if (!el) return;
      const active = key === name;
      el.hidden = !active;
      el.classList.toggle("active", active);
    });
    const inQuiz = name === "quiz";
    document.body.classList.toggle("in-quiz", inQuiz);
    $("header-progress-wrap").hidden = !inQuiz;
    $("top-progress-track").hidden = !inQuiz;
    $("btn-open-palette").hidden = !inQuiz;

    if (!inQuiz) stopTimer();
    if (name !== "break") stopBreakTimer();
    safeScrollTop();
  }

  // Question Evaluation Helpers
  function isItemAnswered(q, it) {
    if (!q || !it) return false;
    if (q.type === "match") {
      const prompts = q.matchPrompts || [];
      const sel = it.selectedMatch || {};
      return prompts.length > 0 && prompts.every((p) => Boolean(sel[p.key]));
    }
    if (q.type === "multi") {
      const sel = Array.isArray(it.selectedOrigKeys) ? it.selectedOrigKeys : [];
      return sel.length === (q.selectCount || 2);
    }
    return it.selectedOrigKey !== null && it.selectedOrigKey !== undefined;
  }

  function isItemCorrect(q, it) {
    if (!q || !it) return false;
    if (q.type === "match") {
      const prompts = q.matchPrompts || [];
      const sel = it.selectedMatch || {};
      return prompts.length > 0 && prompts.every((p) => sel[p.key] === q.answer[p.key]);
    }
    if (q.type === "multi") {
      const sel = Array.isArray(it.selectedOrigKeys) ? it.selectedOrigKeys.slice().sort() : [];
      const ans = Array.isArray(q.answer) ? q.answer.slice().sort() : [];
      return sel.length === ans.length && sel.every((v, i) => v === ans[i]);
    }
    return it.selectedOrigKey === q.answer;
  }

  function getCorrectDispLabel(q, it) {
    if (q.type === "match") {
      return (q.matchPrompts || []).map((p) => `${p.key}=${q.answer[p.key]}`).join(" / ");
    }
    if (q.type === "multi") {
      const ans = Array.isArray(q.answer) ? q.answer : [];
      return ans.map((ok) => CHOICE_LABELS[it.choiceOrder.indexOf(ok)] || ok).sort().join("・");
    }
    return CHOICE_LABELS[it.choiceOrder.indexOf(q.answer)] || q.answer;
  }

  function getUserDispLabel(q, it) {
    if (q.type === "match") {
      const sel = it.selectedMatch || {};
      if (!(q.matchPrompts || []).some((p) => sel[p.key])) return "未回答";
      return (q.matchPrompts || []).map((p) => `${p.key}=${sel[p.key] || "-"}`).join(" / ");
    }
    if (q.type === "multi") {
      const sel = Array.isArray(it.selectedOrigKeys) ? it.selectedOrigKeys : [];
      if (sel.length === 0) return "未回答";
      return sel.map((ok) => CHOICE_LABELS[it.choiceOrder.indexOf(ok)] || ok).sort().join("・");
    }
    return it.selectedOrigKey ? (CHOICE_LABELS[it.choiceOrder.indexOf(it.selectedOrigKey)] || it.selectedOrigKey) : "未回答";
  }

  function getActiveBounds() {
    if (session && session.split && session.split.enabled) {
      const sIdx = session.split.currentSet;
      const sz = session.split.setSize;
      const start = sIdx * sz;
      const end = Math.min(session.items.length, start + sz);
      return { start, end, totalInSet: end - start, setIdx: sIdx, totalSets: session.split.setCount };
    }
    return { start: 0, end: session.items.length, totalInSet: session.items.length, setIdx: 0, totalSets: 1 };
  }

  function startNewSession(questionList, customMode, applyLimit = true) {
    if (!questionList || questionList.length === 0) {
      showRuntimeError("開始できる問題が0件です。条件を見直してください。");
      return;
    }
    const mode = customMode || setupState.mode;
    let ordered = setupState.shuffleQuestions ? shuffleArray(questionList) : questionList.slice();
    if (applyLimit && setupState.limit !== "all") {
      const cap = Number(setupState.limit);
      if (cap > 0 && ordered.length > cap) {
        ordered = (!setupState.shuffleQuestions && setupState.examScope === "all")
          ? shuffleArray(ordered).slice(0, cap)
          : ordered.slice(0, cap);
      }
    }

    const items = ordered.map((q) => {
      if (q.type === "match") {
        return { qId: q.id, choiceOrder: [], selectedOrigKey: null, selectedOrigKeys: [], selectedMatch: {}, checked: false };
      }
      const origKeys = Object.keys(q.choices || {});
      return {
        qId: q.id,
        choiceOrder: setupState.shuffleChoices ? shuffleArray(origKeys) : origKeys,
        selectedOrigKey: null,
        selectedOrigKeys: [],
        selectedMatch: {},
        checked: false,
      };
    });

    const mins = Math.max(1, Math.min(600, Number($("input-timer-minutes").value || setupState.timerMinutes) || 30));
    setupState.timerMinutes = mins;
    const countdownSec = setupState.timerMode === "down" ? mins * 60 : 0;

    const ms = activeExam && activeExam.mockSplit;
    const useSplit = Boolean(applyLimit && ms && setupState.splitSets && items.length === ms.totalQuestions && ms.setCount > 1);

    session = {
      examId: activeExam.id,
      mode,
      items,
      currentIndex: 0,
      elapsedSeconds: 0,
      timerMode: setupState.timerMode,
      countdownTotal: countdownSec,
      split: useSplit
        ? {
            enabled: true,
            currentSet: 0,
            setSize: ms.setSize,
            setCount: ms.setCount,
            breakMinutes: ms.breakMinutes || 5,
            setElapsed: new Array(ms.setCount).fill(0),
            timedOutSets: new Array(ms.setCount).fill(false),
          }
        : { enabled: false },
      completed: false,
    };
    palettePage = 0;

    Storage.saveSession(activeExam.id, session);
    showScreen("quiz");
    renderQuizQuestion();
    startTimer();
  }

  // Timer
  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    if (!session || session.timerMode === "off") return;

    timerInterval = setInterval(() => {
      if (!session || session.completed) return;
      session.elapsedSeconds += 1;

      if (session.split && session.split.enabled) {
        const sIdx = session.split.currentSet;
        session.split.setElapsed[sIdx] = (session.split.setElapsed[sIdx] || 0) + 1;
        if (session.timerMode === "down" && session.countdownTotal > 0) {
          if (session.countdownTotal - session.split.setElapsed[sIdx] <= 0) {
            stopTimer();
            session.split.timedOutSets[sIdx] = true;
            Storage.saveSession(activeExam.id, session);
            handleTimeout();
            return;
          }
        }
      } else if (session.timerMode === "down" && session.countdownTotal > 0) {
        if (session.countdownTotal - session.elapsedSeconds <= 0) {
          stopTimer();
          Storage.saveSession(activeExam.id, session);
          handleTimeout();
          return;
        }
      }

      if (session.elapsedSeconds % 5 === 0) Storage.saveSession(activeExam.id, session);
      updateTimerDisplay();
    }, 1000);
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }

  function handleTimeout() {
    updateTimerDisplay();
    if (session.split && session.split.enabled && session.split.currentSet < session.split.setCount - 1) {
      openBreakScreen(true);
      return;
    }
    openConfirmModal(
      "制限時間終了",
      "設定した制限時間に達しました。このまま採点して結果画面へ進みますか？（キャンセルするとカウントアップで続行できます）",
      finalizeQuiz,
      () => {
        session.timerMode = "up";
        Storage.saveSession(activeExam.id, session);
        startTimer();
      }
    );
  }

  function updateTimerDisplay() {
    if (!session) return;
    const hTimer = $("header-timer");
    const sTimer = $("sidebar-timer");
    if (session.timerMode === "off") {
      hTimer.hidden = true;
      sTimer.hidden = true;
      return;
    }
    hTimer.hidden = false;
    sTimer.hidden = false;

    const elapsed = session.split && session.split.enabled
      ? session.split.setElapsed[session.split.currentSet] || 0
      : session.elapsedSeconds;

    let text = formatTime(elapsed);
    let warn = false;
    if (session.timerMode === "down" && session.countdownTotal > 0) {
      const rem = Math.max(0, session.countdownTotal - elapsed);
      text = `残 ${formatTime(rem)}`;
      warn = rem <= 300;
    }
    hTimer.textContent = text;
    hTimer.classList.toggle("timer-warn", warn);
    sTimer.textContent = text;
    sTimer.classList.toggle("timer-warn", warn);
  }

  function renderQuizQuestion() {
    if (!session) return;
    const bounds = getActiveBounds();
    if (session.currentIndex < bounds.start) session.currentIndex = bounds.start;
    if (session.currentIndex >= bounds.end) session.currentIndex = bounds.end - 1;

    const idx = session.currentIndex;
    const posInSet = idx - bounds.start;
    const item = session.items[idx];
    const q = questionMap.get(item.qId);
    if (!q) return;

    palettePage = Math.floor(posInSet / PALETTE_PAGE_SIZE);

    const setBadge = $("header-set-badge");
    if (session.split && session.split.enabled) {
      setBadge.hidden = false;
      setBadge.textContent = `セット ${bounds.setIdx + 1}/${bounds.totalSets}`;
      $("header-counter").textContent = `${posInSet + 1} / ${bounds.totalInSet}（計 ${idx + 1}/${session.items.length}）`;
    } else {
      setBadge.hidden = true;
      $("header-counter").textContent = `${idx + 1} / ${session.items.length}`;
    }

    const setSlice = session.items.slice(bounds.start, bounds.end);
    const answeredInSet = setSlice.filter((it) => isItemAnswered(questionMap.get(it.qId), it)).length;
    $("top-progress-fill").style.width = `${Math.round(((posInSet + 1) / bounds.totalInSet) * 100)}%`;

    if (session.split && session.split.enabled) {
      $("sidebar-mode-label").textContent = `分割模試 ・ セット ${bounds.setIdx + 1} / ${bounds.totalSets}`;
      $("sidebar-progress-text").textContent = `このセット回答 ${answeredInSet} / ${bounds.totalInSet}`;
    } else {
      $("sidebar-mode-label").textContent = session.mode === "exam" ? "本番形式・模擬試験" : "一問一答・演習モード";
      $("sidebar-progress-text").textContent = `回答済み ${answeredInSet} / ${bounds.totalInSet}`;
    }

    const isLastSet = bounds.setIdx >= bounds.totalSets - 1;
    const finishBtnText = session.split && session.split.enabled && !isLastSet
      ? `セット${bounds.setIdx + 1}を完了・次へ`
      : "採点して結果を見る";
    $("btn-sidebar-finish").textContent = finishBtnText;
    $("btn-drawer-finish").textContent = finishBtnText;
    $("btn-bottom-finish").textContent = session.split && session.split.enabled && !isLastSet ? "次セット" : "採点";

    $("q-badge-exam").textContent = q.examLabel || q.examDate || activeExam.shortCode;
    $("q-badge-domain").textContent = q.domainJa || q.domain || "一般";
    $("q-badge-approach").textContent = q.approach || "標準";
    $("q-badge-approach").hidden = !q.approach;

    const isFlagged = history.flaggedIds.includes(q.id);
    const flagBtn = $("btn-flag-question");
    flagBtn.setAttribute("aria-pressed", String(isFlagged));
    $("flag-btn-text").textContent = isFlagged ? "フラグ済み" : "見直しフラグ";

    $("q-number-label").textContent = `第${idx + 1}問`;
    $("q-topic-tag").textContent = q.tag || "";

    const passageEl = $("q-passage");
    if (q.passage) {
      passageEl.textContent = q.passage;
      passageEl.hidden = false;
    } else {
      passageEl.hidden = true;
      passageEl.textContent = "";
    }

    $("q-stem").textContent = q.stem;

    const instrEl = $("q-instruction");
    const choicesWrap = $("choices-list");
    const matchWrap = $("match-container");
    const showResult = session.mode === "practice" && item.checked;

    if (q.type === "match") {
      const prompts = q.matchPrompts || [];
      const opts = q.matchOptions || [];
      instrEl.hidden = false;
      instrEl.textContent = `各項目に対応する記号を選択してください${q.allowReuse ? "（重複選択可）" : ""}`;
      choicesWrap.hidden = true;
      choicesWrap.innerHTML = "";
      matchWrap.hidden = false;
      matchWrap.innerHTML = "";

      const optBox = document.createElement("div");
      optBox.className = "match-options-box";
      optBox.innerHTML = `<div class="match-options-title">選択肢一覧</div><div class="match-options-grid">${opts
        .map((o) => `<div class="match-opt-chip"><span class="match-opt-key">${escapeHtml(o.key)}</span><span>${escapeHtml(o.text)}</span></div>`)
        .join("")}</div>`;
      matchWrap.appendChild(optBox);

      const listDiv = document.createElement("div");
      listDiv.className = "match-prompts-list";
      const selMap = item.selectedMatch || {};
      prompts.forEach((p) => {
        const userVal = selMap[p.key] || "";
        const ansVal = q.answer[p.key];
        const rowDiv = document.createElement("div");
        rowDiv.className = "match-row";
        if (showResult) rowDiv.classList.add(userVal === ansVal ? "is-correct" : "is-wrong");

        const headDiv = document.createElement("div");
        headDiv.className = "match-prompt-head";
        headDiv.innerHTML = `<span class="match-prompt-key">${escapeHtml(p.key)}</span><span class="match-prompt-text">${escapeHtml(p.text)}</span>`;
        rowDiv.appendChild(headDiv);

        const selWrap = document.createElement("div");
        selWrap.className = "match-select-wrap";
        const sel = document.createElement("select");
        sel.className = "match-select";
        sel.disabled = showResult;
        sel.setAttribute("aria-label", `${p.key}の回答を選択`);
        const defOpt = document.createElement("option");
        defOpt.value = "";
        defOpt.textContent = "-- 選択してください --";
        sel.appendChild(defOpt);
        opts.forEach((o) => {
          const op = document.createElement("option");
          op.value = o.key;
          const usedElsewhere = !q.allowReuse && Object.entries(selMap).some(([k, v]) => k !== p.key && v === o.key);
          op.textContent = `${o.key}：${o.text}${usedElsewhere ? "（他で選択中）" : ""}`;
          if (userVal === o.key) op.selected = true;
          sel.appendChild(op);
        });
        sel.addEventListener("change", (e) => handleSelectMatch(p.key, e.target.value));
        selWrap.appendChild(sel);

        if (showResult) {
          const fb = document.createElement("div");
          fb.className = "match-feedback";
          const ansOpt = opts.find((o) => o.key === ansVal);
          fb.textContent = userVal === ansVal
            ? `✓ 正解（${ansVal}：${ansOpt ? ansOpt.text : ""}）`
            : `✕ 不正解（あなた: ${userVal || "未選択"} ／ 正解: ${ansVal}：${ansOpt ? ansOpt.text : ""}）`;
          selWrap.appendChild(fb);
        }
        rowDiv.appendChild(selWrap);
        listDiv.appendChild(rowDiv);
      });
      matchWrap.appendChild(listDiv);
    } else {
      matchWrap.hidden = true;
      matchWrap.innerHTML = "";
      choicesWrap.hidden = false;
      choicesWrap.innerHTML = "";

      const isMulti = q.type === "multi";
      const targetCnt = q.selectCount || 2;
      const selKeys = Array.isArray(item.selectedOrigKeys) ? item.selectedOrigKeys : [];
      if (isMulti) {
        instrEl.hidden = false;
        instrEl.textContent = `${targetCnt}つ選択してください（現在 ${selKeys.length} / ${targetCnt} 選択中）`;
      } else {
        instrEl.hidden = true;
      }

      const ansArr = isMulti && Array.isArray(q.answer) ? q.answer : [q.answer];
      item.choiceOrder.forEach((origKey, cIdx) => {
        const dispLabel = CHOICE_LABELS[cIdx] || origKey;
        const isSel = isMulti ? selKeys.includes(origKey) : item.selectedOrigKey === origKey;
        const isAns = ansArr.includes(origKey);

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "choice-btn";
        btn.setAttribute("role", isMulti ? "checkbox" : "radio");
        btn.setAttribute("aria-checked", String(isSel));
        btn.disabled = showResult;

        if (showResult) {
          if (isAns) btn.classList.add("is-correct");
          else if (isSel && !isAns) btn.classList.add("is-wrong");
        } else if (isSel) {
          btn.classList.add("selected");
        }

        const keySpan = document.createElement("span");
        keySpan.className = "choice-key";
        keySpan.textContent = dispLabel;

        const textSpan = document.createElement("span");
        textSpan.className = "choice-text";
        textSpan.textContent = q.choices[origKey] || "";

        btn.appendChild(keySpan);
        btn.appendChild(textSpan);
        btn.addEventListener("click", () => handleSelectChoice(origKey));
        choicesWrap.appendChild(btn);
      });
    }

    const answered = isItemAnswered(q, item);
    const checkBtn = $("btn-check-answer");
    const expBox = $("explanation-box");
    const inlinePrev = $("btn-inline-prev");
    const inlineNext = $("btn-inline-next");

    const isFirstInSet = idx === bounds.start;
    const isLastInSet = idx === bounds.end - 1;
    inlinePrev.disabled = isFirstInSet;

    const endLabel = session.split && session.split.enabled && !isLastSet
      ? `セット${bounds.setIdx + 1}を完了して次へ →`
      : "回答を確認・採点する";

    if (session.mode === "practice") {
      if (item.checked) {
        checkBtn.hidden = true;
        inlineNext.hidden = false;
        inlineNext.textContent = isLastInSet ? endLabel : "次の問題へ →";
        renderExplanationInto(expBox, q, item, bounds, isLastInSet, isLastSet);
        expBox.hidden = false;
      } else {
        checkBtn.hidden = false;
        checkBtn.disabled = !answered;
        inlineNext.hidden = true;
        expBox.hidden = true;
      }
    } else {
      checkBtn.hidden = true;
      expBox.hidden = true;
      inlineNext.hidden = false;
      inlineNext.textContent = isLastInSet ? endLabel : "次の問題へ →";
    }

    $("btn-prev").disabled = isFirstInSet;
    const bottomPrimary = $("btn-bottom-primary");
    if (session.mode === "practice" && !item.checked) {
      bottomPrimary.textContent = "解答を確認";
      bottomPrimary.disabled = !answered;
    } else if (isLastInSet) {
      bottomPrimary.textContent = session.split && session.split.enabled && !isLastSet ? `セット${bounds.setIdx + 1}完了` : "結果を見る";
      bottomPrimary.disabled = false;
    } else {
      bottomPrimary.textContent = "次へ →";
      bottomPrimary.disabled = false;
    }

    renderPaletteWithPager($("sidebar-palette-grid"), $("sidebar-palette-pager"), bounds);
    renderPaletteWithPager($("drawer-palette-grid"), $("drawer-palette-pager"), bounds);
  }

  function renderExplanationInto(container, q, item, bounds, isLastInSet, isLastSet) {
    const ok = isItemCorrect(q, item);
    const correctDisp = getCorrectDispLabel(q, item);
    const verdictEl = container.querySelector("#exp-verdict");
    verdictEl.className = `exp-verdict ${ok ? "correct" : "wrong"}`;
    verdictEl.textContent = ok
      ? `✓ 正解！（${correctDisp}）`
      : `✕ 不正解 — 正解は「${correctDisp}」です`;

    container.querySelector("#exp-body").innerHTML = formatExplanationHtml(q.exp, item.choiceOrder);
    const srcEl = container.querySelector("#exp-source");
    if (q.source) {
      srcEl.textContent = `出典・区分: ${q.source}`;
      srcEl.hidden = false;
    } else {
      srcEl.hidden = true;
    }

    const expNextBtn = container.querySelector("#btn-exp-next");
    expNextBtn.textContent = isLastInSet
      ? session.split && session.split.enabled && !isLastSet
        ? `セット${bounds.setIdx + 1}を完了して次へ →`
        : "採点して結果レポートを見る →"
      : "次の問題へ →";
  }

  function renderPaletteWithPager(gridEl, pagerEl, bounds) {
    if (!gridEl || !session) return;
    const totalInSet = bounds.totalInSet;
    const totalPages = Math.ceil(totalInSet / PALETTE_PAGE_SIZE);
    if (palettePage >= totalPages) palettePage = Math.max(0, totalPages - 1);

    const usePaging = totalInSet > 60;
    const relStart = usePaging ? palettePage * PALETTE_PAGE_SIZE : 0;
    const relEnd = usePaging ? Math.min(totalInSet, relStart + PALETTE_PAGE_SIZE) : totalInSet;

    if (usePaging && pagerEl) {
      pagerEl.hidden = false;
      pagerEl.innerHTML = "";
      const prevB = document.createElement("button");
      prevB.type = "button";
      prevB.className = "palette-pager-btn";
      prevB.textContent = "◀ 前";
      prevB.disabled = palettePage === 0;
      prevB.addEventListener("click", () => {
        if (palettePage > 0) {
          palettePage -= 1;
          renderPaletteWithPager(gridEl, pagerEl, bounds);
        }
      });
      const lbl = document.createElement("span");
      lbl.textContent = `${relStart + 1}〜${relEnd} / ${totalInSet}`;
      const nextB = document.createElement("button");
      nextB.type = "button";
      nextB.className = "palette-pager-btn";
      nextB.textContent = "次 ▶";
      nextB.disabled = palettePage >= totalPages - 1;
      nextB.addEventListener("click", () => {
        if (palettePage < totalPages - 1) {
          palettePage += 1;
          renderPaletteWithPager(gridEl, pagerEl, bounds);
        }
      });
      pagerEl.appendChild(prevB);
      pagerEl.appendChild(lbl);
      pagerEl.appendChild(nextB);
    } else if (pagerEl) {
      pagerEl.hidden = true;
    }

    gridEl.innerHTML = "";
    for (let relIdx = relStart; relIdx < relEnd; relIdx++) {
      const globalIdx = bounds.start + relIdx;
      const it = session.items[globalIdx];
      const q = questionMap.get(it.qId);
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "palette-cell";
      cell.textContent = String(globalIdx + 1);
      cell.setAttribute("aria-label", `${globalIdx + 1}問目へ移動`);

      if (globalIdx === session.currentIndex) cell.classList.add("current");
      if (session.mode === "practice" && it.checked) {
        cell.classList.add(isItemCorrect(q, it) ? "correct" : "wrong");
      } else if (isItemAnswered(q, it)) {
        cell.classList.add("answered");
      }
      if (history.flaggedIds.includes(q.id)) cell.classList.add("flagged");

      cell.addEventListener("click", () => {
        session.currentIndex = globalIdx;
        Storage.saveSession(activeExam.id, session);
        closeDrawer();
        renderQuizQuestion();
        safeScrollTop();
      });
      gridEl.appendChild(cell);
    }
  }

  function handleSelectChoice(origKey) {
    if (!session) return;
    const item = session.items[session.currentIndex];
    const q = questionMap.get(item.qId);
    if (!q || (session.mode === "practice" && item.checked)) return;
    if (q.type === "multi") {
      const limit = q.selectCount || 2;
      const cur = Array.isArray(item.selectedOrigKeys) ? item.selectedOrigKeys.slice() : [];
      const pos = cur.indexOf(origKey);
      if (pos !== -1) cur.splice(pos, 1);
      else {
        if (cur.length >= limit) cur.shift();
        cur.push(origKey);
      }
      item.selectedOrigKeys = cur;
    } else {
      item.selectedOrigKey = origKey;
    }
    Storage.saveSession(activeExam.id, session);
    renderQuizQuestion();
  }

  function handleSelectMatch(promptKey, optKey) {
    if (!session) return;
    const item = session.items[session.currentIndex];
    if (session.mode === "practice" && item.checked) return;
    if (!item.selectedMatch) item.selectedMatch = {};
    if (optKey) item.selectedMatch[promptKey] = optKey;
    else delete item.selectedMatch[promptKey];
    Storage.saveSession(activeExam.id, session);
    renderQuizQuestion();
  }

  function updateWrongTracker(qId, isCorrect) {
    const idx = history.wrongIds.indexOf(qId);
    if (isCorrect) {
      if (idx !== -1) history.wrongIds.splice(idx, 1);
    } else {
      if (idx === -1) history.wrongIds.push(qId);
    }
    Storage.saveHistory(activeExam.id, history);
  }

  function confirmPracticeAnswer() {
    if (!session) return;
    const item = session.items[session.currentIndex];
    const q = questionMap.get(item.qId);
    if (!q || !isItemAnswered(q, item) || item.checked) return;
    item.checked = true;
    updateWrongTracker(q.id, isItemCorrect(q, item));
    Storage.saveSession(activeExam.id, session);
    renderQuizQuestion();
    setTimeout(() => {
      const exp = $("explanation-box");
      if (exp && !exp.hidden && exp.scrollIntoView) {
        try { exp.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
      }
    }, 60);
  }

  function goToQuestion(delta) {
    if (!session) return;
    const bounds = getActiveBounds();
    const nextIdx = session.currentIndex + delta;
    if (nextIdx >= bounds.start && nextIdx < bounds.end) {
      session.currentIndex = nextIdx;
      Storage.saveSession(activeExam.id, session);
      renderQuizQuestion();
      safeScrollTop();
    } else if (nextIdx >= bounds.end) {
      requestFinishQuizOrSet();
    }
  }

  function toggleCurrentFlag() {
    if (!session) return;
    const qId = session.items[session.currentIndex].qId;
    const idx = history.flaggedIds.indexOf(qId);
    if (idx === -1) history.flaggedIds.push(qId);
    else history.flaggedIds.splice(idx, 1);
    Storage.saveHistory(activeExam.id, history);
    renderQuizQuestion();
  }

  function requestFinishQuizOrSet() {
    if (!session) return;
    const bounds = getActiveBounds();
    const setSlice = session.items.slice(bounds.start, bounds.end);
    const unanswered = setSlice.filter((it) => !isItemAnswered(questionMap.get(it.qId), it)).length;

    if (session.split && session.split.enabled && bounds.setIdx < bounds.totalSets - 1) {
      const setNum = bounds.setIdx + 1;
      if (unanswered > 0) {
        openConfirmModal(
          `第${setNum}セットを完了しますか？`,
          `第${setNum}セットに未回答が ${unanswered} 問あります。次のセットへ進むとこのセットは変更できなくなります。`,
          () => openBreakScreen(false)
        );
      } else {
        openBreakScreen(false);
      }
      return;
    }

    const totalUnanswered = session.items.filter((it) => !isItemAnswered(questionMap.get(it.qId), it)).length;
    const checkCount = session.split && session.split.enabled ? unanswered : totalUnanswered;
    if (checkCount > 0) {
      openConfirmModal(
        "採点・結果表示の確認",
        `まだ未回答の問題が ${checkCount} 問あります。このまま採点して結果画面へ進みますか？`,
        finalizeQuiz
      );
    } else {
      finalizeQuiz();
    }
  }

  // Break screen
  function openBreakScreen(timedOut) {
    stopTimer();
    const bounds = getActiveBounds();
    const setNum = bounds.setIdx + 1;
    const setSlice = session.items.slice(bounds.start, bounds.end);
    const answered = setSlice.filter((it) => isItemAnswered(questionMap.get(it.qId), it)).length;
    const flagged = setSlice.filter((it) => history.flaggedIds.includes(it.qId)).length;
    const elapsed = session.split.setElapsed[bounds.setIdx] || 0;

    $("break-badge").textContent = `セット ${setNum} / ${bounds.totalSets} 完了${timedOut ? "（時間終了）" : ""}`;
    $("break-title").textContent = `第${setNum}セット（${bounds.totalInSet}問）が終了しました`;
    $("break-summary").textContent = `回答済み ${answered} / ${bounds.totalInSet}問 ・ 所要時間 ${formatTime(elapsed)} ・ フラグ ${flagged}問`;
    $("btn-break-review-set").hidden = Boolean(timedOut);

    const bMins = session.split.breakMinutes || 5;
    $("break-timer-label").textContent = `休憩タイマー（任意・既定${bMins}分）`;
    $("btn-break-next-set").textContent = `セット ${setNum + 1} を開始する →`;

    stopBreakTimer();
    breakRemaining = bMins * 60;
    $("break-timer-display").textContent = formatTime(breakRemaining);
    $("btn-break-timer-toggle").textContent = "休憩タイマーを開始";
    showScreen("break");
  }

  function stopBreakTimer() {
    if (breakInterval) {
      clearInterval(breakInterval);
      breakInterval = null;
    }
    breakRunning = false;
  }

  function toggleBreakTimer() {
    if (breakRunning) {
      stopBreakTimer();
      $("btn-break-timer-toggle").textContent = "休憩タイマーを再開";
      return;
    }
    breakRunning = true;
    $("btn-break-timer-toggle").textContent = "休憩タイマーを一時停止";
    breakInterval = setInterval(() => {
      breakRemaining = Math.max(0, breakRemaining - 1);
      $("break-timer-display").textContent = formatTime(breakRemaining);
      if (breakRemaining <= 0) {
        stopBreakTimer();
        $("btn-break-timer-toggle").textContent = "休憩時間終了（00:00）";
      }
    }, 1000);
  }

  function startNextSet() {
    if (!session || !session.split || !session.split.enabled) return;
    stopBreakTimer();
    session.split.currentSet += 1;
    const bounds = getActiveBounds();
    session.currentIndex = bounds.start;
    palettePage = 0;
    Storage.saveSession(activeExam.id, session);
    showScreen("quiz");
    renderQuizQuestion();
    startTimer();
  }

  // Results
  function finalizeQuiz() {
    if (!session) return;
    stopTimer();
    stopBreakTimer();
    session.completed = true;
    Storage.clearSession(activeExam.id);

    let correctCount = 0;
    session.items.forEach((it) => {
      const q = questionMap.get(it.qId);
      const ok = isItemCorrect(q, it);
      if (ok) correctCount += 1;
      updateWrongTracker(q.id, ok);
    });

    const pct = Math.round((correctCount / session.items.length) * 100);
    history.attempts += 1;
    if (history.bestPct === null || pct > history.bestPct) history.bestPct = pct;
    Storage.saveHistory(activeExam.id, history);

    renderResultsScreen(correctCount, pct);
    showScreen("results");
  }

  function renderResultsScreen(correctCount, pct) {
    const total = session.items.length;
    const passLine = (activeExam && Number(activeExam.passThreshold)) || 70;
    const isPass = pct >= passLine;

    $("res-pct").textContent = `${pct}%`;
    $("res-frac").textContent = `${correctCount} / ${total}`;

    const ring = $("score-ring-fg");
    const circumference = 326.73;
    ring.classList.toggle("pass", isPass);
    ring.style.strokeDashoffset = String(circumference);
    setTimeout(() => {
      ring.style.strokeDashoffset = String(circumference * (1 - pct / 100));
    }, 40);

    const pill = $("res-status-pill");
    pill.textContent = isPass ? `目標ライン達成（目安 ${passLine}%以上）` : `要復習（目安 ${passLine}%以上）`;
    pill.className = `score-status-pill ${isPass ? "pass" : "review"}`;
    $("res-headline").textContent = pct >= 85
      ? "素晴らしい仕上がりです！"
      : isPass ? "合格ラインに到達しています" : "解説を確認して弱点を補強しましょう";

    const modeName = session.split && session.split.enabled
      ? `分割模試（${session.split.setCount}セット）`
      : session.mode === "exam" ? "模擬試験モード" : "演習モード";
    $("res-sub-meta").textContent = `${activeExam.name} ・ ${modeName} ・ 所要時間 ${formatTime(session.elapsedSeconds)}`;

    const wrongItems = session.items.filter((it) => !isItemCorrect(questionMap.get(it.qId), it));
    const retryWrongBtn = $("btn-retry-wrong");
    retryWrongBtn.hidden = wrongItems.length === 0;
    retryWrongBtn.textContent = `間違えた問題だけ復習 (${wrongItems.length}問)`;

    // Sets breakdown
    const setsCard = $("breakdown-sets-card");
    if (session.split && session.split.enabled) {
      setsCard.hidden = false;
      const rows = [];
      for (let s = 0; s < session.split.setCount; s++) {
        const start = s * session.split.setSize;
        const end = Math.min(session.items.length, start + session.split.setSize);
        const slice = session.items.slice(start, end);
        const ok = slice.filter((it) => isItemCorrect(questionMap.get(it.qId), it)).length;
        rows.push({
          label: `セット${s + 1}（第${start + 1}〜${end}問・所要 ${formatTime(session.split.setElapsed[s] || 0)}）`,
          ok,
          total: slice.length,
        });
      }
      renderBreakdownBars($("breakdown-sets"), rows, passLine);
    } else {
      setsCard.hidden = true;
    }

    // Dynamic Domain Breakdown
    $("breakdown-domain-title").textContent = `${activeExam.domainLabel || "領域"}別スコア`;
    const domainCounts = new Map();
    session.items.forEach((it) => {
      const q = questionMap.get(it.qId);
      const label = q.domainJa || q.domain || "その他";
      const cur = domainCounts.get(label) || { label, ok: 0, total: 0 };
      cur.total += 1;
      if (isItemCorrect(q, it)) cur.ok += 1;
      domainCounts.set(label, cur);
    });
    renderBreakdownBars($("breakdown-domain"), Array.from(domainCounts.values()), passLine);

    // Dynamic Approach Breakdown
    $("breakdown-approach-title").textContent = `${activeExam.approachLabel || "形式"}別スコア`;
    const apCounts = new Map();
    session.items.forEach((it) => {
      const q = questionMap.get(it.qId);
      const label = q.approach || "標準";
      const cur = apCounts.get(label) || { label, ok: 0, total: 0 };
      cur.total += 1;
      if (isItemCorrect(q, it)) cur.ok += 1;
      apCounts.set(label, cur);
    });
    renderBreakdownBars($("breakdown-approach"), Array.from(apCounts.values()), passLine);

    setReviewFilter("all");
  }

  function renderBreakdownBars(container, rows, passLine) {
    container.innerHTML = "";
    const valid = rows.filter((r) => r.total > 0);
    if (valid.length === 0) {
      container.innerHTML = `<p class="empty-msg">該当問題なし</p>`;
      return;
    }
    valid.forEach((r) => {
      const pct = Math.round((r.ok / r.total) * 100);
      const cls = pct >= passLine ? "good" : pct >= 50 ? "mid" : "low";
      const div = document.createElement("div");
      div.className = "bar-row";
      div.innerHTML = `
        <div class="bar-meta">
          <span>${escapeHtml(r.label)}</span>
          <span>${r.ok} / ${r.total} (${pct}%)</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill ${cls}"></div>
        </div>
      `;
      div.querySelector(".bar-fill").style.width = `${pct}%`;
      container.appendChild(div);
    });
  }

  function setReviewFilter(filter) {
    document.querySelectorAll("#review-filter-tabs .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.reviewFilter === filter);
    });

    const listEl = $("review-list");
    listEl.innerHTML = "";

    const filtered = session.items.filter((it) => {
      const q = questionMap.get(it.qId);
      if (filter === "wrong") return !isItemCorrect(q, it);
      if (filter === "flagged") return history.flaggedIds.includes(q.id);
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="empty-msg">該当する問題はありません。</p>`;
      return;
    }

    const maxShow = 200;
    filtered.slice(0, maxShow).forEach((it) => {
      const q = questionMap.get(it.qId);
      const ok = isItemCorrect(q, it);
      const isFlagged = history.flaggedIds.includes(q.id);

      const card = document.createElement("div");
      card.className = "review-item";

      const headBtn = document.createElement("button");
      headBtn.type = "button";
      headBtn.className = "review-item-head";
      headBtn.setAttribute("aria-expanded", "false");
      headBtn.innerHTML = `
        <div class="review-item-left">
          <div class="review-item-top">
            <span class="review-status ${ok ? "ok" : "ng"}">${ok ? "✓ 正解" : "✕ 不正解"}</span>
            <strong>${escapeHtml(q.examLabel || "")} 第${escapeHtml(q.num)}問</strong>
            <span class="badge">${escapeHtml(q.domainJa || q.domain || "")}</span>
            ${q.approach ? `<span class="badge">${escapeHtml(q.approach)}</span>` : ""}
            ${isFlagged ? `<span class="badge review-flag-badge">⚑ フラグ</span>` : ""}
            <span class="review-ans-meta">あなた: ${escapeHtml(getUserDispLabel(q, it))} / 正解: ${escapeHtml(getCorrectDispLabel(q, it))}</span>
          </div>
          <div class="review-stem-preview">${formatRichText(q.stem)}</div>
        </div>
        <span class="review-chevron">▼ 解説</span>
      `;

      const bodyDiv = document.createElement("div");
      bodyDiv.className = "review-item-body";
      bodyDiv.hidden = true;

      let html = "";
      if (q.passage) html += `<div class="q-passage">${formatRichText(q.passage)}</div>`;
      html += `<div class="review-full-stem">${formatRichText(q.stem)}</div>`;
      html += `<div class="review-choices-mini">`;
      if (q.type === "match") {
        const opts = q.matchOptions || [];
        const selMap = it.selectedMatch || {};
        (q.matchPrompts || []).forEach((p) => {
          const uVal = selMap[p.key] || "";
          const aVal = q.answer[p.key];
          const okRow = uVal === aVal;
          const aOpt = opts.find((o) => o.key === aVal);
          const uOpt = opts.find((o) => o.key === uVal);
          html += `<div class="review-match-row ${okRow ? "is-answer" : "is-user-wrong"}"><strong>${escapeHtml(p.key)}.</strong> ${escapeHtml(p.text)}<br><span>あなた: ${escapeHtml(uVal ? `${uVal}（${uOpt ? uOpt.text : ""}）` : "未回答")} ／ 正解: <strong>${escapeHtml(aVal)}（${escapeHtml(aOpt ? aOpt.text : "")}）</strong> ${okRow ? "✓" : "✕"}</span></div>`;
        });
      } else {
        const isMulti = q.type === "multi";
        const ansArr = isMulti && Array.isArray(q.answer) ? q.answer : [q.answer];
        const selArr = isMulti && Array.isArray(it.selectedOrigKeys) ? it.selectedOrigKeys : (it.selectedOrigKey ? [it.selectedOrigKey] : []);
        it.choiceOrder.forEach((origKey, idx) => {
          const dLbl = CHOICE_LABELS[idx] || origKey;
          const isAns = ansArr.includes(origKey);
          const isUserWrong = selArr.includes(origKey) && !isAns;
          const cls = isAns ? "is-answer" : isUserWrong ? "is-user-wrong" : "";
          const marker = isAns ? " ✓" : isUserWrong ? " ✕" : "";
          html += `<div class="review-choice-row ${cls}"><strong>${escapeHtml(dLbl)}.</strong> ${formatRichText(q.choices[origKey])}${marker}</div>`;
        });
      }
      html += `</div><div class="exp-body">${formatExplanationHtml(q.exp, it.choiceOrder)}</div>`;
      if (q.source) html += `<div class="exp-source">出典・区分: ${escapeHtml(q.source)}</div>`;
      bodyDiv.innerHTML = html;

      headBtn.addEventListener("click", () => {
        const expanded = !bodyDiv.hidden;
        bodyDiv.hidden = expanded;
        headBtn.setAttribute("aria-expanded", String(!expanded));
        headBtn.querySelector(".review-chevron").textContent = expanded ? "▼ 解説" : "▲ 閉じる";
      });

      card.appendChild(headBtn);
      card.appendChild(bodyDiv);
      listEl.appendChild(card);
    });

    if (filtered.length > maxShow) {
      const note = document.createElement("p");
      note.className = "overflow-note";
      note.textContent = `※ 表示負荷軽減のため先頭 ${maxShow} 問を表示しています（全 ${filtered.length} 問）`;
      listEl.appendChild(note);
    }
  }

  // Import Status & Helpers
  function setImportStatus(msg, isErr) {
    const el = $("import-status");
    el.hidden = false;
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isErr));
  }

  function clearImportStatus() {
    const el = $("import-status");
    if (el) {
      el.hidden = true;
      el.textContent = "";
    }
  }

  async function saveParsedPack(result, selectIt = true) {
    await Storage.idbPutPack(activeExam.id, result.pack, result.questions);
    await loadCatalogForExam(activeExam);
    renderExamTabs();
    populatePackDropdown();
    renderPackList();
    if (selectIt) {
      setupState.examScope = "single";
      setupState.selectedPackId = result.pack.id;
      updateChipGroupUI("examScope", "single");
      $("select-exam-date").value = result.pack.id;
    }
    refreshHomeUI();
  }

  async function syncFromGasEndpoint(isAuto) {
    const urlCheck = Parser.validateGasUrl(syncConfig.gasUrl);
    if (!urlCheck.ok || isSyncingNow) {
      if (!isAuto && !urlCheck.ok) setImportStatus(urlCheck.reason, true);
      return;
    }

    const tokenEl = $("input-gas-token");
    const token = tokenEl ? tokenEl.value.trim() : "";
    isSyncingNow = true;

    let addedPacks = 0;
    let addedQs = 0;
    try {
      const dates = activePacks
        .filter((r) => !r.pack.isSample && /^20\d{6}$/.test(r.pack.date))
        .map((r) => r.pack.date)
        .sort();
      let after = dates.length > 0 ? dates[dates.length - 1] : "";

      for (let loop = 0; loop < 10; loop++) {
        const u = new URL(urlCheck.url);
        if (after) u.searchParams.set("after", after);
        if (token) u.searchParams.set("token", token);

        const res = await fetch(u.toString(), { credentials: "omit", referrerPolicy: "no-referrer" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !data.ok) throw new Error((data && data.error) || "GAS同期エラー");

        const files = Array.isArray(data.files) ? data.files : [];
        if (files.length === 0) break;

        for (const f of files) {
          const parsed = Parser.parseQuestionPack(String(f.text || ""), {
            examProfile: activeExam,
            fileName: String(f.name || "sync.md"),
            titleHint: String(f.name || f.date || "同期セット"),
          });
          await saveParsedPack(parsed, false);
          addedPacks += 1;
          addedQs += parsed.questions.length;
          if (f.date && (!after || f.date > after)) after = String(f.date);
        }
        if (!data.hasMore) break;
      }

      syncConfig.lastSyncAt = new Date().toISOString();
      syncConfig.lastAddedCount = addedPacks;
      Storage.saveSyncConfig(activeExam.id, syncConfig);
      if (!isAuto || addedPacks > 0) {
        setImportStatus(
          addedPacks > 0 ? `新着 ${addedPacks}セット（${addedQs}問）を取り込みました！` : "最新の状態です（新着なし）。",
          false
        );
      }
    } catch (err) {
      if (!isAuto) setImportStatus(`同期エラー: ${err.message}`, true);
    } finally {
      isSyncingNow = false;
    }
  }

  // Filter click handlers
  function handleFilterChipClick(group, val) {
    setupState[group] = val;
    updateChipGroupUI(group, val);
    const autoNote = $("limit-auto-note");

    if (group === "limit" && activeExam && activeExam.mockSplit && val === String(activeExam.mockSplit.totalQuestions)) {
      const curCount = getFilteredQuestions().length;
      if (curCount < activeExam.mockSplit.totalQuestions && activeQuestions.length >= activeExam.mockSplit.totalQuestions) {
        setupState.examScope = "all";
        updateChipGroupUI("examScope", "all");
        autoNote.textContent = `※${activeExam.mockSplit.totalQuestions}問確保のため「すべてミックス」へ自動切替しました`;
        autoNote.hidden = false;
      } else {
        autoNote.hidden = true;
      }
      if (setupState.splitSets) {
        setStudyModeUI("exam");
        setupState.timerMode = "down";
        setupState.timerMinutes = activeExam.mockSplit.setMinutes;
      }
    } else if (group === "limit" || group === "examScope") {
      autoNote.hidden = true;
    }

    refreshHomeUI();
  }

  function handleTimerPresetClick(val) {
    setupState.timerPreset = val;
    if (val !== "custom") {
      setupState.timerMinutes = Number(val);
      $("input-timer-minutes").value = val;
    }
    refreshHomeUI();
  }

  // Modals & Drawers
  function openDrawer() { $("palette-drawer-backdrop").hidden = false; }
  function closeDrawer() { $("palette-drawer-backdrop").hidden = true; }

  function openConfirmModal(title, message, onOk, onCancel) {
    $("modal-title").textContent = title;
    $("modal-message").textContent = message;
    modalConfirmCallback = onOk;
    modalCancelCallback = onCancel || null;
    $("confirm-modal-backdrop").hidden = false;
  }

  function closeConfirmModal(invokeCancel) {
    $("confirm-modal-backdrop").hidden = true;
    const cancelCb = modalCancelCallback;
    modalConfirmCallback = null;
    modalCancelCallback = null;
    if (invokeCancel && cancelCb) cancelCb();
  }

  function openCustomExamModal() {
    const sel = $("ce-accent");
    sel.innerHTML = "";
    Object.values(PALETTES).forEach((p) => {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.label;
      sel.appendChild(opt);
    });
    $("ce-error").hidden = true;
    $("form-custom-exam").reset();
    $("ce-pass").value = "70";
    $("custom-exam-modal-backdrop").hidden = false;
  }

  function closeCustomExamModal() {
    $("custom-exam-modal-backdrop").hidden = true;
  }

  function openHelpScreen(targetSectionId) {
    if (!screens.quiz.hidden && session && !session.completed && activeExam) {
      Storage.saveSession(activeExam.id, session);
    }
    showScreen("help");
    if (targetSectionId) {
      requestAnimationFrame(() => {
        const target = $(targetSectionId);
        if (target && typeof target.scrollIntoView === "function") {
          try { target.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
        }
      });
    }
  }

  async function copyPromptText(btn, targetId) {
    const pre = $(targetId);
    if (!pre) return;
    const text = pre.textContent || "";
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (_) {}

    if (!ok) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch (_) {}
    }

    const orig = btn.dataset.origLabel || btn.textContent;
    btn.dataset.origLabel = orig;
    btn.textContent = ok ? "コピー済 ✓" : "選択してください";
    btn.classList.toggle("is-copied", ok);
    setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove("is-copied");
    }, 1800);
  }

  function openDataModal() {
    $("data-modal-status").hidden = true;
    $("data-modal-backdrop").hidden = false;
  }

  function closeDataModal() {
    $("data-modal-backdrop").hidden = true;
  }

  function setDataStatus(msg, isErr) {
    const el = $("data-modal-status");
    el.hidden = false;
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isErr));
  }

  function bindEvents() {
    $("btn-theme-toggle").addEventListener("click", () => {
      applyTheme(getCurrentTheme() === "dark" ? "light" : "dark");
    });

    $("btn-home").addEventListener("click", () => {
      if (!screens.quiz.hidden && session && !session.completed) Storage.saveSession(activeExam.id, session);
      refreshHomeUI();
      showScreen("home");
    });

    $("btn-add-exam").addEventListener("click", openCustomExamModal);
    $("btn-close-custom-exam").addEventListener("click", closeCustomExamModal);
    $("btn-cancel-custom-exam").addEventListener("click", closeCustomExamModal);
    $("custom-exam-modal-backdrop").addEventListener("click", (e) => {
      if (e.target === $("custom-exam-modal-backdrop")) closeCustomExamModal();
    });

    $("form-custom-exam").addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = $("ce-name").value.trim();
      const errEl = $("ce-error");
      if (!name) {
        errEl.textContent = "試験名を入力してください。";
        errEl.hidden = false;
        return;
      }
      const id = `custom_${Date.now()}`;
      const shortCode = ($("ce-short").value.trim() || name.slice(0, 2)).toUpperCase();
      const domainsRaw = $("ce-domains").value.split(/[,、]/).map((s) => s.trim()).filter(Boolean);
      const approachesRaw = $("ce-approaches").value.split(/[,、]/).map((s) => s.trim()).filter(Boolean);
      const passThreshold = Math.min(100, Math.max(1, Number($("ce-pass").value) || 70));

      const newExam = {
        id,
        shortCode,
        name,
        kicker: "カスタム作成プロファイル（端末ローカル保存）",
        description: $("ce-desc").value.trim() || `${name} の自作問題・演習セットを管理できます。`,
        accent: $("ce-accent").value || "slate",
        passThreshold,
        domainLabel: "分野・カテゴリ",
        domains: (domainsRaw.length > 0 ? domainsRaw : ["一般"]).map((d) => ({ key: d, label: d })),
        approachLabel: "出題タイプ",
        approaches: approachesRaw.map((a) => ({ key: a, label: a })),
        limits: [5, 10, 30, 60],
        timerPresets: [15, 30, 45, 60],
        defaultTimerMinutes: 30,
        mockSplit: null,
        trademarkNote: "各資格・検定の名称は各主催団体の商標または登録商標です。本アプリは非公式の個人学習ツールです。",
        isBuiltin: false,
      };

      const nextList = [...Storage.loadCustomExams(), newExam];
      Storage.saveCustomExams(nextList);
      rebuildExamList();
      closeCustomExamModal();
      await switchExam(newExam.id);
    });

    $("btn-delete-custom-exam").addEventListener("click", () => {
      if (!activeExam || activeExam.isBuiltin) return;
      openConfirmModal(
        "カスタム試験の削除",
        `「${activeExam.name}」と、その試験に取り込んだ問題・履歴をすべて削除しますか？`,
        async () => {
          const delId = activeExam.id;
          await Storage.clearExamData(delId);
          Storage.saveCustomExams(Storage.loadCustomExams().filter((e) => e.id !== delId));
          rebuildExamList();
          await refreshExamCounts();
          await switchExam("pmp");
        }
      );
    });

    // Help Page
    $("btn-open-help").addEventListener("click", () => openHelpScreen());
    $("btn-footer-help").addEventListener("click", () => openHelpScreen());
    $("btn-help-back").addEventListener("click", () => {
      refreshHomeUI();
      showScreen("home");
    });
    $("btn-help-go-import").addEventListener("click", () => {
      refreshHomeUI();
      showScreen("home");
      const det = $("importer-details");
      if (det) {
        det.open = true;
        requestAnimationFrame(() => {
          try { det.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
        });
      }
    });
    document.querySelectorAll("[data-help-jump]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = $(btn.dataset.helpJump);
        if (target && typeof target.scrollIntoView === "function") {
          try { target.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
        }
      });
    });
    document.querySelectorAll("[data-open-help]").forEach((btn) => {
      btn.addEventListener("click", () => openHelpScreen(btn.dataset.openHelp));
    });
    document.querySelectorAll(".btn-copy-prompt").forEach((btn) => {
      btn.addEventListener("click", () => copyPromptText(btn, btn.dataset.copyTarget));
    });

    // Data & Privacy Modal
    $("btn-open-data").addEventListener("click", openDataModal);
    $("btn-footer-privacy").addEventListener("click", openDataModal);
    $("btn-footer-legal").addEventListener("click", openDataModal);
    $("btn-close-data-modal").addEventListener("click", closeDataModal);
    $("data-modal-backdrop").addEventListener("click", (e) => {
      if (e.target === $("data-modal-backdrop")) closeDataModal();
    });

    $("btn-export-backup").addEventListener("click", async () => {
      try {
        const data = await Storage.exportAllBackup(ALL_EXAMS.map((e) => e.id));
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `multiexam-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setDataStatus("バックアップJSONを書き出しました。", false);
      } catch (err) {
        setDataStatus(`書き出しエラー: ${err.message}`, true);
      }
    });

    $("input-restore-backup").addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      try {
        if (f.size > Parser.MAX_IMPORT_BYTES) throw new Error("ファイルサイズが上限（10 MB）を超えています。");
        const parsed = Parser.parseJsonSafely(await f.text());
        await Storage.importAllBackup(parsed);
        rebuildExamList();
        await refreshExamCounts();
        await switchExam(activeExam.id);
        setDataStatus("バックアップを復元しました！", false);
      } catch (err) {
        setDataStatus(`復元エラー: ${err.message}`, true);
      }
    });

    $("btn-clear-current-exam").addEventListener("click", () => {
      openConfirmModal(
        "現在の試験データを消去",
        `「${activeExam.name}」の学習履歴・フラグ・取り込み済み問題パックを消去しますか？（初期サンプルは残ります）`,
        async () => {
          await Storage.clearExamData(activeExam.id);
          await switchExam(activeExam.id);
          setDataStatus(`「${activeExam.name}」のデータを消去しました。`, false);
        }
      );
    });

    $("btn-clear-all-data").addEventListener("click", () => {
      openConfirmModal(
        "全データの完全初期化",
        "すべての試験の履歴・フラグ・カスタム試験・追加問題パックを完全に消去します。よろしいですか？",
        async () => {
          await Storage.clearAllData();
          rebuildExamList();
          await refreshExamCounts();
          await switchExam("pmp");
          setDataStatus("すべての端末データを消去しました。", false);
        }
      );
    });

    // Mode & static filter groups
    document.querySelectorAll(".mode-card").forEach((card) => {
      card.addEventListener("click", () => setStudyModeUI(card.dataset.mode));
    });

    document.querySelectorAll('.chip-row[data-filter-group="examScope"] .chip').forEach((chip) => {
      chip.addEventListener("click", () => handleFilterChipClick("examScope", chip.dataset.value));
    });
    document.querySelectorAll('.chip-row[data-filter-group="review"] .chip').forEach((chip) => {
      chip.addEventListener("click", () => {
        if (!chip.disabled) handleFilterChipClick("review", chip.dataset.value);
      });
    });
    document.querySelectorAll('.chip-row[data-filter-group="timerMode"] .chip').forEach((chip) => {
      chip.addEventListener("click", () => {
        setupState.timerMode = chip.dataset.value;
        refreshHomeUI();
      });
    });

    $("select-exam-date").addEventListener("change", (e) => {
      setupState.selectedPackId = e.target.value;
      setupState.examScope = "single";
      updateChipGroupUI("examScope", "single");
      refreshHomeUI();
    });

    $("opt-split-sets").addEventListener("change", (e) => {
      setupState.splitSets = e.target.checked;
      if (activeExam && activeExam.mockSplit && isSplitEligible()) {
        setupState.timerMode = "down";
        setupState.timerMinutes = setupState.splitSets ? activeExam.mockSplit.setMinutes : activeExam.mockSplit.fullMinutes;
        $("input-timer-minutes").value = String(setupState.timerMinutes);
      }
      refreshHomeUI();
    });

    $("input-timer-minutes").addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10);
      if (!Number.isNaN(val) && val >= 1) {
        setupState.timerMinutes = Math.min(600, val);
        refreshHomeUI();
      }
    });

    $("opt-shuffle-questions").addEventListener("change", (e) => { setupState.shuffleQuestions = e.target.checked; });
    $("opt-shuffle-choices").addEventListener("change", (e) => { setupState.shuffleChoices = e.target.checked; });

    $("btn-start-quiz").addEventListener("click", () => {
      startNewSession(getFilteredQuestions(), setupState.mode, true);
    });

    $("btn-resume-session").addEventListener("click", () => {
      const saved = Storage.loadSession(activeExam.id);
      if (!saved || !saved.items.every((it) => questionMap.has(it.qId))) return;
      session = saved;
      showScreen("quiz");
      renderQuizQuestion();
      startTimer();
    });

    $("btn-discard-session").addEventListener("click", () => {
      Storage.clearSession(activeExam.id);
      refreshHomeUI();
    });

    $("btn-reset-history").addEventListener("click", () => {
      openConfirmModal(
        "学習履歴のリセット",
        `「${activeExam.name}」の完了回数・最高正答率・要復習・フラグを初期化しますか？`,
        () => {
          history = { attempts: 0, bestPct: null, wrongIds: [], flaggedIds: [] };
          Storage.saveHistory(activeExam.id, history);
          Storage.clearSession(activeExam.id);
          refreshHomeUI();
        }
      );
    });

    // Importer events
    $("input-import-files").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length === 0) return;

      let loadedFiles = 0;
      let loadedQs = 0;
      const errors = [];
      for (const f of files) {
        try {
          if (f.size > Parser.MAX_IMPORT_BYTES) throw new Error(`${f.name}: 上限10 MBを超えています`);
          if (Docx) {
            const unsupportedMsg = Docx.isUnsupportedGoogleOrLegacyDoc(f.name);
            if (unsupportedMsg) throw new Error(unsupportedMsg);
          }

          let rawText = "";
          let parseFileName = f.name;
          if (Docx && Docx.isDocxFile(f.name)) {
            const buf = await f.arrayBuffer();
            rawText = await Docx.extractDocxText(buf);
            // Omit .docx extension so JSON or Markdown inside Word is auto-detected seamlessly
            parseFileName = "";
          } else {
            rawText = await f.text();
          }

          const parsed = Parser.parseQuestionPack(rawText, {
            examProfile: activeExam,
            fileName: parseFileName,
            titleHint: f.name.replace(/\.(json|csv|md|txt|docx)$/i, ""),
          });
          await saveParsedPack(parsed, true);
          loadedFiles += 1;
          loadedQs += parsed.questions.length;
        } catch (err) {
          errors.push(`${f.name}: ${err.message}`);
        }
      }
      if (errors.length > 0 && loadedQs === 0) {
        setImportStatus(errors.join(" / "), true);
      } else if (errors.length > 0) {
        setImportStatus(`${loadedFiles}ファイル（${loadedQs}問）を取り込みました。一部エラー: ${errors.join(" / ")}`, true);
      } else {
        setImportStatus(`${loadedFiles}ファイルから ${loadedQs}問を「${activeExam.name}」に取り込みました！`, false);
      }
    });

    $("btn-import-paste").addEventListener("click", async () => {
      const title = $("input-import-title").value.trim();
      const text = $("input-import-text").value.trim();
      if (!text) {
        setImportStatus("問題テキストを貼り付けてください。", true);
        return;
      }
      try {
        const parsed = Parser.parseQuestionPack(text, {
          examProfile: activeExam,
          titleHint: title || "貼り付け問題セット",
        });
        await saveParsedPack(parsed, true);
        $("input-import-text").value = "";
        setImportStatus(`「${parsed.pack.title}」として ${parsed.questions.length}問を取り込みました！`, false);
      } catch (err) {
        setImportStatus(err.message, true);
      }
    });

    $("btn-save-sync-gas").addEventListener("click", () => {
      const rawUrl = $("input-gas-url").value.trim();
      const check = Parser.validateGasUrl(rawUrl);
      if (!check.ok) {
        setImportStatus(check.reason, true);
        return;
      }
      syncConfig.gasUrl = check.url;
      syncConfig.autoSync = Boolean($("opt-auto-sync").checked) && !$("input-gas-token").value.trim();
      $("opt-auto-sync").checked = syncConfig.autoSync;
      Storage.saveSyncConfig(activeExam.id, syncConfig);
      syncFromGasEndpoint(false);
    });

    $("btn-clear-sync-gas").addEventListener("click", () => {
      syncConfig.gasUrl = "";
      syncConfig.autoSync = false;
      Storage.saveSyncConfig(activeExam.id, syncConfig);
      $("input-gas-url").value = "";
      $("input-gas-token").value = "";
      $("opt-auto-sync").checked = false;
      setImportStatus("同期URL設定を削除しました。", false);
    });

    $("opt-auto-sync").addEventListener("change", (e) => {
      syncConfig.autoSync = Boolean(e.target.checked);
      Storage.saveSyncConfig(activeExam.id, syncConfig);
    });

    // Quiz controls
    $("btn-flag-question").addEventListener("click", toggleCurrentFlag);
    $("btn-check-answer").addEventListener("click", confirmPracticeAnswer);
    $("btn-exp-next").addEventListener("click", () => goToQuestion(1));
    $("btn-inline-prev").addEventListener("click", () => goToQuestion(-1));
    $("btn-inline-next").addEventListener("click", () => goToQuestion(1));
    $("btn-prev").addEventListener("click", () => goToQuestion(-1));
    $("btn-bottom-primary").addEventListener("click", () => {
      if (!session) return;
      const item = session.items[session.currentIndex];
      if (session.mode === "practice" && !item.checked) confirmPracticeAnswer();
      else goToQuestion(1);
    });
    $("btn-bottom-finish").addEventListener("click", requestFinishQuizOrSet);
    $("btn-sidebar-finish").addEventListener("click", requestFinishQuizOrSet);
    $("btn-sidebar-exit").addEventListener("click", () => {
      Storage.saveSession(activeExam.id, session);
      refreshHomeUI();
      showScreen("home");
    });

    $("btn-open-palette").addEventListener("click", openDrawer);
    $("btn-close-drawer").addEventListener("click", closeDrawer);
    $("palette-drawer-backdrop").addEventListener("click", (e) => {
      if (e.target === $("palette-drawer-backdrop")) closeDrawer();
    });
    $("btn-drawer-finish").addEventListener("click", () => { closeDrawer(); requestFinishQuizOrSet(); });
    $("btn-drawer-exit").addEventListener("click", () => {
      closeDrawer();
      Storage.saveSession(activeExam.id, session);
      refreshHomeUI();
      showScreen("home");
    });

    $("btn-break-timer-toggle").addEventListener("click", toggleBreakTimer);
    $("btn-break-review-set").addEventListener("click", () => {
      showScreen("quiz");
      renderQuizQuestion();
      startTimer();
    });
    $("btn-break-next-set").addEventListener("click", startNextSet);

    $("btn-modal-cancel").addEventListener("click", () => closeConfirmModal(true));
    $("btn-modal-ok").addEventListener("click", () => {
      const cb = modalConfirmCallback;
      closeConfirmModal(false);
      if (cb) cb();
    });
    $("confirm-modal-backdrop").addEventListener("click", (e) => {
      if (e.target === $("confirm-modal-backdrop")) closeConfirmModal(true);
    });

    $("btn-retry-wrong").addEventListener("click", () => {
      if (!session) return;
      const wrongQs = session.items
        .map((it) => questionMap.get(it.qId))
        .filter((q, idx) => !isItemCorrect(q, session.items[idx]));
      startNewSession(wrongQs, "practice", false);
    });

    $("btn-retry-same").addEventListener("click", () => {
      if (!session) return;
      const qs = session.items.map((it) => questionMap.get(it.qId));
      startNewSession(qs, session.mode, false);
    });

    $("btn-res-home").addEventListener("click", () => {
      refreshHomeUI();
      showScreen("home");
    });

    document.querySelectorAll("#review-filter-tabs .chip").forEach((chip) => {
      chip.addEventListener("click", () => setReviewFilter(chip.dataset.reviewFilter));
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("confirm-modal-backdrop").hidden) { closeConfirmModal(true); return; }
        if (!$("palette-drawer-backdrop").hidden) { closeDrawer(); return; }
        if (!$("custom-exam-modal-backdrop").hidden) { closeCustomExamModal(); return; }
        if (!$("data-modal-backdrop").hidden) { closeDataModal(); return; }
      }
      if (screens.quiz.hidden || !session) return;
      if (!$("confirm-modal-backdrop").hidden || !$("palette-drawer-backdrop").hidden ||
          !$("custom-exam-modal-backdrop").hidden || !$("data-modal-backdrop").hidden) {
        return;
      }
      const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : "";
      if (tag === "input" || tag === "textarea" || tag === "select") return;

      const item = session.items[session.currentIndex];
      const q = questionMap.get(item.qId);
      const keyMap = { "1": 0, "2": 1, "3": 2, "4": 3, "5": 4, a: 0, b: 1, c: 2, d: 3, e: 4 };
      const lower = e.key.toLowerCase();
      if (lower in keyMap && q && q.type !== "match") {
        const origKey = item.choiceOrder[keyMap[lower]];
        if (origKey) handleSelectChoice(origKey);
      } else if (e.key === "ArrowLeft") goToQuestion(-1);
      else if (e.key === "ArrowRight") goToQuestion(1);
      else if (lower === "f") toggleCurrentFlag();
      else if (e.key === "Enter" && session.mode === "practice" && !item.checked && isItemAnswered(q, item)) {
        e.preventDefault();
        confirmPracticeAnswer();
      }
    });
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch(() => {});
      });
    }
  }

  async function init() {
    try {
      rebuildExamList();
      initTheme();
      bindEvents();
      await refreshExamCounts();

      const savedExamId = Storage.lsGet(Storage.KEYS.ACTIVE_EXAM, "pmp");
      const initialId = ALL_EXAMS.some((e) => e.id === savedExamId) ? savedExamId : (ALL_EXAMS[0] ? ALL_EXAMS[0].id : "pmp");
      await switchExam(initialId);

      // Register SW (no inline script needed -> strict CSP!)
      registerServiceWorker();

      // Open help directly when accessed with #help
      if (window.location.hash === "#help") {
        openHelpScreen();
      }

      // Safe ?syncUrl= handling: ONLY accept valid GAS URL and ALWAYS ask explicit user confirmation
      try {
        const params = new URLSearchParams(window.location.search);
        const paramUrl = params.get("syncUrl");
        if (paramUrl) {
          const check = Parser.validateGasUrl(paramUrl);
          if (check.ok && check.url !== syncConfig.gasUrl) {
            openConfirmModal(
              "外部同期URLの確認",
              `URLパラメータから次の同期先が指定されています。ご自身のGoogle Apps Scriptである場合のみ許可してください。\n${check.url}`,
              () => {
                syncConfig.gasUrl = check.url;
                Storage.saveSyncConfig(activeExam.id, syncConfig);
                $("input-gas-url").value = check.url;
                syncFromGasEndpoint(false);
              }
            );
          }
        }
      } catch (_) {}

      if (syncConfig.gasUrl && syncConfig.autoSync && navigator.onLine !== false) {
        syncFromGasEndpoint(true);
      }
    } catch (err) {
      showRuntimeError(err);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
