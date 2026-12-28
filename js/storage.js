/**
 * Local-First Storage Wrapper (localStorage + IndexedDB)
 * Zero external transmission. Supports per-exam scoping, backup export/import, and full erasure.
 */
(() => {
  "use strict";

  const KEYS = {
    ACTIVE_EXAM: "multi_exam_active_id_v1",
    THEME: "multi_exam_theme_v1",
    CUSTOM_EXAMS: "multi_exam_custom_profiles_v1",
    HISTORY_PREFIX: "multi_exam_history_v1_",
    SESSION_PREFIX: "multi_exam_session_v1_",
    SYNC_PREFIX: "multi_exam_sync_v1_",
  };

  const IDB_NAME = "multi_exam_studio_db_v1";
  const IDB_STORE = "question_packs";
  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

  function safeJsonParse(raw, fallback) {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw, (k, v) => (FORBIDDEN_KEYS.has(k) ? undefined : v));
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function lsGet(key, fallback) {
    try {
      return safeJsonParse(localStorage.getItem(key), fallback);
    } catch (_) {
      return fallback;
    }
  }

  function lsSet(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      return false;
    }
  }

  function lsRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {}
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          const store = db.createObjectStore(IDB_STORE, { keyPath: "storageKey" });
          store.createIndex("by_exam", "examId", { unique: false });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  function makePackKey(examId, packId) {
    return `${examId}::${packId}`;
  }

  async function idbGetPacksForExam(examId) {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const index = tx.objectStore(IDB_STORE).index("by_exam");
        const req = index.getAll(examId);
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
    } catch (_) {
      return [];
    }
  }

  async function idbGetAllPacks() {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve([]);
      });
    } catch (_) {
      return [];
    }
  }

  async function idbPutPack(examId, pack, questions) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put({
        storageKey: makePackKey(examId, pack.id),
        examId,
        pack,
        questions,
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function idbDeletePack(examId, packId) {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(makePackKey(examId, packId));
      tx.oncomplete = () => resolve(true);
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function idbDeleteAllForExam(examId) {
    const rows = await idbGetPacksForExam(examId);
    if (rows.length === 0) return;
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      rows.forEach((r) => store.delete(r.storageKey));
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async function idbClearAll() {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
      });
    } catch (_) {}
  }

  function loadHistory(examId) {
    const raw = lsGet(KEYS.HISTORY_PREFIX + examId, null);
    if (!raw || typeof raw !== "object") {
      return { attempts: 0, bestPct: null, wrongIds: [], flaggedIds: [] };
    }
    return {
      attempts: Math.max(0, Number(raw.attempts) || 0),
      bestPct: raw.bestPct === null || raw.bestPct === undefined ? null : Math.min(100, Math.max(0, Number(raw.bestPct) || 0)),
      wrongIds: Array.isArray(raw.wrongIds) ? raw.wrongIds.filter((x) => typeof x === "string") : [],
      flaggedIds: Array.isArray(raw.flaggedIds) ? raw.flaggedIds.filter((x) => typeof x === "string") : [],
    };
  }

  function saveHistory(examId, history) {
    return lsSet(KEYS.HISTORY_PREFIX + examId, history);
  }

  function loadSession(examId) {
    const raw = lsGet(KEYS.SESSION_PREFIX + examId, null);
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.items) || raw.completed) return null;
    return raw;
  }

  function saveSession(examId, session) {
    if (!session) return false;
    return lsSet(KEYS.SESSION_PREFIX + examId, session);
  }

  function clearSession(examId) {
    lsRemove(KEYS.SESSION_PREFIX + examId);
  }

  function loadSyncConfig(examId) {
    const raw = lsGet(KEYS.SYNC_PREFIX + examId, null);
    if (!raw || typeof raw !== "object") {
      return { gasUrl: "", autoSync: false, lastSyncAt: null, lastAddedCount: 0 };
    }
    // Intentionally never persist API keys or OAuth tokens in localStorage.
    return {
      gasUrl: typeof raw.gasUrl === "string" ? raw.gasUrl : "",
      autoSync: Boolean(raw.autoSync),
      lastSyncAt: typeof raw.lastSyncAt === "string" ? raw.lastSyncAt : null,
      lastAddedCount: Math.max(0, Number(raw.lastAddedCount) || 0),
    };
  }

  function saveSyncConfig(examId, cfg) {
    return lsSet(KEYS.SYNC_PREFIX + examId, {
      gasUrl: typeof cfg.gasUrl === "string" ? cfg.gasUrl : "",
      autoSync: Boolean(cfg.autoSync),
      lastSyncAt: cfg.lastSyncAt || null,
      lastAddedCount: Number(cfg.lastAddedCount) || 0,
    });
  }

  function loadCustomExams() {
    const list = lsGet(KEYS.CUSTOM_EXAMS, []);
    return Array.isArray(list) ? list.filter((e) => e && typeof e === "object" && typeof e.id === "string" && typeof e.name === "string") : [];
  }

  function saveCustomExams(list) {
    return lsSet(KEYS.CUSTOM_EXAMS, Array.isArray(list) ? list : []);
  }

  async function exportAllBackup(allExamIds) {
    const histories = {};
    const syncConfigs = {};
    allExamIds.forEach((id) => {
      histories[id] = loadHistory(id);
      const s = loadSyncConfig(id);
      if (s.gasUrl) {
        syncConfigs[id] = { gasUrl: s.gasUrl, autoSync: s.autoSync };
      }
    });
    const packs = await idbGetAllPacks();
    return {
      schemaVersion: 1,
      app: "MultiExamStudio",
      exportedAt: new Date().toISOString(),
      note: "本ファイルには端末ローカルの学習履歴とインポート済み問題パックが含まれます。第三者の著作物を含む場合はSNS等で公開しないでください。",
      activeExamId: lsGet(KEYS.ACTIVE_EXAM, "pmp"),
      theme: lsGet(KEYS.THEME, "light"),
      customExams: loadCustomExams(),
      histories,
      syncConfigs,
      packs: packs.map((r) => ({ examId: r.examId, pack: r.pack, questions: r.questions })),
    };
  }

  async function importAllBackup(backupObj) {
    if (!backupObj || typeof backupObj !== "object" || backupObj.app !== "MultiExamStudio") {
      throw new Error("MultiExam Studio のバックアップJSON形式ではありません。");
    }
    if (Array.isArray(backupObj.customExams)) {
      const cleaned = backupObj.customExams
        .filter((e) => e && typeof e.id === "string" && typeof e.name === "string" && !FORBIDDEN_KEYS.has(e.id))
        .slice(0, 50);
      saveCustomExams(cleaned);
    }
    if (backupObj.histories && typeof backupObj.histories === "object") {
      Object.entries(backupObj.histories).forEach(([examId, h]) => {
        if (FORBIDDEN_KEYS.has(examId) || !h || typeof h !== "object") return;
        saveHistory(examId, {
          attempts: Math.max(0, Number(h.attempts) || 0),
          bestPct: h.bestPct === null || h.bestPct === undefined ? null : Math.min(100, Math.max(0, Number(h.bestPct) || 0)),
          wrongIds: Array.isArray(h.wrongIds) ? h.wrongIds.filter((x) => typeof x === "string") : [],
          flaggedIds: Array.isArray(h.flaggedIds) ? h.flaggedIds.filter((x) => typeof x === "string") : [],
        });
      });
    }
    if (Array.isArray(backupObj.packs)) {
      for (const row of backupObj.packs.slice(0, 200)) {
        if (!row || !row.examId || !row.pack || !row.pack.id || !Array.isArray(row.questions)) continue;
        if (FORBIDDEN_KEYS.has(row.examId)) continue;
        await idbPutPack(String(row.examId), row.pack, row.questions);
      }
    }
    return true;
  }

  async function clearExamData(examId) {
    lsRemove(KEYS.HISTORY_PREFIX + examId);
    lsRemove(KEYS.SESSION_PREFIX + examId);
    lsRemove(KEYS.SYNC_PREFIX + examId);
    await idbDeleteAllForExam(examId);
  }

  async function clearAllData() {
    try {
      const toRemove = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith("multi_exam_")) toRemove.push(k);
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    } catch (_) {}
    await idbClearAll();
  }

  const root = typeof window !== "undefined" ? window : globalThis;
  root.MultiExamStorage = {
    KEYS,
    lsGet,
    lsSet,
    lsRemove,
    loadHistory,
    saveHistory,
    loadSession,
    saveSession,
    clearSession,
    loadSyncConfig,
    saveSyncConfig,
    loadCustomExams,
    saveCustomExams,
    idbGetPacksForExam,
    idbPutPack,
    idbDeletePack,
    exportAllBackup,
    importAllBackup,
    clearExamData,
    clearAllData,
  };
})();
