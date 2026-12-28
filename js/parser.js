/**
 * Multi-Format Question Pack Parser & Strict Sanitizer
 * Supports: JSON Packs, CSV (RFC 4180), Universal Markdown/TXT, and Legacy Mock Exam Markdown/TXT.
 * Security: size caps, prototype-pollution key rejection, strict type normalization, no HTML injection.
 */
(() => {
  "use strict";

  const MAX_IMPORT_BYTES = 10 * 1024 * 1024; // 10 MB
  const MAX_QUESTIONS_PER_PACK = 5000;
  const MAX_FIELD_LEN = 20000;
  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const CHOICE_KEYS = ["A", "B", "C", "D", "E"];

  function cleanStr(value, maxLen = MAX_FIELD_LEN) {
    if (value === null || value === undefined) return "";
    const s = String(value).replace(/\u0000/g, "").trim();
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function safeIdPart(raw, fallback) {
    const s = cleanStr(raw, 80)
      .replace(/[^A-Za-z0-9_\-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "");
    return s || fallback;
  }

  function isSafeKey(k) {
    return typeof k === "string" && k.length > 0 && !FORBIDDEN_KEYS.has(k);
  }

  function sanitizeUrl(raw) {
    const s = cleanStr(raw, 500);
    if (!s) return "";
    try {
      const u = new URL(s);
      if (u.protocol === "https:" || u.protocol === "http:") return u.href;
    } catch (_) {}
    return "";
  }

  function parseJsonSafely(text) {
    return JSON.parse(text, (key, val) => {
      if (FORBIDDEN_KEYS.has(key)) return undefined;
      return val;
    });
  }

  function normalizeQuestion(raw, idx, ctx) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    const stem = cleanStr(raw.stem || raw.question || raw.body, MAX_FIELD_LEN);
    if (!stem) return null;

    const passage = cleanStr(raw.passage || raw.context || "", MAX_FIELD_LEN);
    const seq = Number.isFinite(Number(raw.num)) && Number(raw.num) > 0 ? Math.floor(Number(raw.num)) : idx + 1;
    const rawId = cleanStr(raw.id, 120);
    const qId = rawId
      ? `${ctx.examId}:${safeIdPart(rawId, `${ctx.setId}-${seq}`)}`
      : `${ctx.examId}:${ctx.setId}-${seq}`;

    const domain = cleanStr(raw.domain || raw.category || "", 80) || ctx.defaultDomain;
    const domainJa = cleanStr(raw.domainJa || raw.domainLabel || ctx.domainLabelMap[domain] || domain, 100);
    const approach = cleanStr(raw.approach || raw.style || raw.subCategory || "", 60) || ctx.defaultApproach;
    const part = cleanStr(raw.part || "A", 16) || "A";
    const tag = cleanStr(raw.tag || "", 200);
    const exp = cleanStr(raw.exp || raw.explanation || "", MAX_FIELD_LEN);
    const qType = cleanStr(raw.type || "single", 16).toLowerCase();

    const base = {
      id: qId,
      num: seq,
      examId: ctx.examId,
      examDate: ctx.setId,
      examLabel: ctx.setLabel,
      part,
      domain,
      domainJa,
      approach,
      tag,
      stem,
      exp,
      source: cleanStr(raw.source || ctx.meta.source || "", 200),
    };
    if (passage) base.passage = passage;

    if (qType === "match") {
      const prompts = Array.isArray(raw.matchPrompts)
        ? raw.matchPrompts
            .slice(0, 12)
            .map((p, pi) => ({
              key: cleanStr(p && p.key, 8) || CHOICE_KEYS[pi] || String(pi + 1),
              text: cleanStr(p && p.text, 1000),
            }))
            .filter((p) => p.text)
        : [];
      const options = Array.isArray(raw.matchOptions)
        ? raw.matchOptions
            .slice(0, 12)
            .map((o, oi) => ({
              key: cleanStr(o && o.key, 8) || String(oi + 1),
              text: cleanStr(o && o.text, 1000),
            }))
            .filter((o) => o.text)
        : [];
      const ansObj = Object.create(null);
      if (raw.answer && typeof raw.answer === "object" && !Array.isArray(raw.answer)) {
        const validOptKeys = new Set(options.map((o) => o.key));
        prompts.forEach((p) => {
          if (isSafeKey(p.key) && Object.prototype.hasOwnProperty.call(raw.answer, p.key)) {
            const val = cleanStr(raw.answer[p.key], 8);
            if (validOptKeys.has(val)) ansObj[p.key] = val;
          }
        });
      }
      if (prompts.length === 0 || options.length === 0 || Object.keys(ansObj).length !== prompts.length) {
        return null;
      }
      return Object.assign(base, {
        type: "match",
        allowReuse: Boolean(raw.allowReuse),
        matchPrompts: prompts,
        matchOptions: options,
        answer: Object.assign({}, ansObj),
      });
    }

    const choicesObj = Object.create(null);
    if (raw.choices && typeof raw.choices === "object" && !Array.isArray(raw.choices)) {
      Object.keys(raw.choices).forEach((k) => {
        const uk = cleanStr(k, 8).toUpperCase();
        if (CHOICE_KEYS.includes(uk) && isSafeKey(k)) {
          const val = cleanStr(raw.choices[k], 4000);
          if (val) choicesObj[uk] = val;
        }
      });
    } else if (Array.isArray(raw.choices)) {
      raw.choices.slice(0, 5).forEach((val, ci) => {
        const txt = cleanStr(val, 4000);
        if (txt) choicesObj[CHOICE_KEYS[ci]] = txt;
      });
    }

    const availableKeys = CHOICE_KEYS.filter((k) => Boolean(choicesObj[k]));
    if (availableKeys.length < 2) return null;

    if (qType === "multi" || Array.isArray(raw.answer)) {
      const ansArr = Array.isArray(raw.answer)
        ? raw.answer
        : String(raw.answer || "")
            .split(/[,\s・、/|]+/)
            .filter(Boolean);
      const uniqueAns = Array.from(
        new Set(ansArr.map((a) => cleanStr(a, 8).toUpperCase()).filter((a) => availableKeys.includes(a)))
      );
      if (uniqueAns.length < 2) {
        if (uniqueAns.length === 1) {
          return Object.assign(base, {
            type: "single",
            selectCount: 1,
            choices: Object.assign({}, choicesObj),
            answer: uniqueAns[0],
          });
        }
        return null;
      }
      const selectCount = Math.min(
        availableKeys.length,
        Math.max(uniqueAns.length, Number(raw.selectCount) || uniqueAns.length)
      );
      return Object.assign(base, {
        type: "multi",
        selectCount,
        choices: Object.assign({}, choicesObj),
        answer: uniqueAns,
      });
    }

    const answer = cleanStr(raw.answer, 8).toUpperCase();
    if (!availableKeys.includes(answer)) return null;

    return Object.assign(base, {
      type: "single",
      selectCount: 1,
      choices: Object.assign({}, choicesObj),
      answer,
    });
  }

  function buildContext(examProfile, titleHint, rawMeta = {}) {
    const examId = (examProfile && examProfile.id) || safeIdPart(rawMeta.examId, "custom");
    const domains = (examProfile && Array.isArray(examProfile.domains) && examProfile.domains) || [];
    const approaches = (examProfile && Array.isArray(examProfile.approaches) && examProfile.approaches) || [];
    const domainLabelMap = Object.create(null);
    domains.forEach((d) => { domainLabelMap[d.key] = d.label; });

    const setTitle = cleanStr(rawMeta.title || rawMeta.setLabel || titleHint || "追加問題セット", 120);
    const dateMatch = setTitle.match(/(20\d{6})/);
    const setId = rawMeta.setId
      ? safeIdPart(rawMeta.setId, `pack_${Date.now()}`)
      : dateMatch
      ? dateMatch[1]
      : `pack_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const setLabel = cleanStr(
      rawMeta.setLabel || (dateMatch ? `${dateMatch[1].slice(0, 4)}/${dateMatch[1].slice(4, 6)}/${dateMatch[1].slice(6, 8)}` : setTitle),
      120
    );

    return {
      examId,
      setId,
      setLabel,
      defaultDomain: domains[0] ? domains[0].key : "General",
      defaultApproach: approaches[0] ? approaches[0].key : "一般",
      domainLabelMap,
      meta: {
        title: setTitle,
        author: cleanStr(rawMeta.author || "", 120),
        source: cleanStr(rawMeta.source || "", 200),
        license: cleanStr(rawMeta.license || "", 120),
        copyrightNote: cleanStr(rawMeta.copyrightNote || "", 400),
        url: sanitizeUrl(rawMeta.url || ""),
      },
    };
  }

  function parseJsonPack(rawText, examProfile, titleHint) {
    const parsed = parseJsonSafely(rawText);
    let items = [];
    let meta = {};
    if (Array.isArray(parsed)) {
      items = parsed;
    } else if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.questions)) items = parsed.questions;
      else throw new Error("JSONに questions 配列が見つかりません。");
      meta = {
        examId: parsed.examId,
        setId: parsed.setId || (parsed.set && parsed.set.id),
        setLabel: parsed.setLabel || (parsed.set && parsed.set.label),
        title: parsed.title || (parsed.set && parsed.set.title) || titleHint,
        author: parsed.author,
        source: parsed.source,
        license: parsed.license,
        copyrightNote: parsed.copyrightNote,
        url: parsed.url,
      };
    } else {
      throw new Error("不正なJSON構造です。");
    }

    if (items.length > MAX_QUESTIONS_PER_PACK) {
      throw new Error(`1回の取り込み上限（${MAX_QUESTIONS_PER_PACK}問）を超えています。`);
    }

    const ctx = buildContext(examProfile, titleHint, meta);
    const questions = [];
    items.forEach((raw, idx) => {
      const q = normalizeQuestion(raw, idx, ctx);
      if (q) questions.push(q);
    });

    if (questions.length === 0) {
      throw new Error("有効な問題データが見つかりませんでした。stem / choices / answer を確認してください。");
    }

    return {
      pack: {
        id: ctx.setId,
        examId: ctx.examId,
        date: ctx.setId,
        label: ctx.setLabel,
        title: ctx.meta.title,
        count: questions.length,
        source: ctx.meta.source,
        author: ctx.meta.author,
        license: ctx.meta.license,
        copyrightNote: ctx.meta.copyrightNote,
        importedAt: new Date().toISOString(),
        isSample: false,
      },
      questions,
    };
  }

  // RFC 4180 CSV parser (handles quoted newlines, escaped quotes, UTF-8 BOM)
  function parseCsvRows(text) {
    const clean = String(text || "").replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (clean[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r") {
          if (clean[i + 1] === "\n") i += 1;
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else if (ch === "\n") {
          row.push(field);
          rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
  }

  function parseCsvPack(rawText, examProfile, titleHint) {
    const rows = parseCsvRows(rawText);
    if (rows.length < 2) throw new Error("CSVにヘッダー行とデータ行が必要です。");

    const rawHeaders = rows[0].map((h) => cleanStr(h, 40).toLowerCase());
    const headerMap = {
      id: ["id", "問題id"],
      part: ["part", "パート", "区分"],
      domain: ["domain", "category", "分野", "領域"],
      approach: ["approach", "style", "形式", "タイプ", "アプローチ"],
      tag: ["tag", "タグ", "テーマ"],
      passage: ["passage", "本文", "長文", "context"],
      stem: ["stem", "question", "問題文", "設問"],
      a: ["a", "choice_a", "選択肢a"],
      b: ["b", "choice_b", "選択肢b"],
      c: ["c", "choice_c", "選択肢c"],
      d: ["d", "choice_d", "選択肢d"],
      e: ["e", "choice_e", "選択肢e"],
      type: ["type", "種別"],
      answer: ["answer", "正解", "解答"],
      exp: ["exp", "explanation", "解説"],
      source: ["source", "出典"],
    };

    const col = Object.create(null);
    Object.entries(headerMap).forEach(([canon, aliases]) => {
      const idx = rawHeaders.findIndex((h) => aliases.includes(h));
      if (idx !== -1) col[canon] = idx;
    });

    if (col.stem === undefined || col.answer === undefined || col.a === undefined || col.b === undefined) {
      throw new Error("CSV必須列（stem/問題文, A, B, answer/正解）が不足しています。");
    }

    const ctx = buildContext(examProfile, titleHint, { title: titleHint || "CSV問題セット" });
    const questions = [];
    const dataRows = rows.slice(1, MAX_QUESTIONS_PER_PACK + 1);

    dataRows.forEach((cells, idx) => {
      const get = (k) => (col[k] !== undefined && col[k] < cells.length ? cells[col[k]] : "");
      const choices = {};
      ["A", "B", "C", "D", "E"].forEach((ck) => {
        const val = cleanStr(get(ck.toLowerCase()), 4000);
        if (val) choices[ck] = val;
      });
      const ansRaw = cleanStr(get("answer"), 30);
      const isMulti = (cleanStr(get("type"), 16).toLowerCase() === "multi") || /[,・、/|]/.test(ansRaw);
      const q = normalizeQuestion(
        {
          id: get("id"),
          num: idx + 1,
          part: get("part") || "A",
          domain: get("domain"),
          approach: get("approach"),
          tag: get("tag"),
          passage: get("passage"),
          stem: get("stem"),
          choices,
          type: isMulti ? "multi" : "single",
          answer: isMulti ? ansRaw.split(/[,\s・、/|]+/).filter(Boolean) : ansRaw,
          exp: get("exp"),
          source: get("source"),
        },
        idx,
        ctx
      );
      if (q) questions.push(q);
    });

    if (questions.length === 0) {
      throw new Error("CSVから有効な問題を認識できませんでした。");
    }

    return {
      pack: {
        id: ctx.setId,
        examId: ctx.examId,
        date: ctx.setId,
        label: ctx.setLabel,
        title: ctx.meta.title,
        count: questions.length,
        source: "",
        author: "",
        license: "",
        copyrightNote: "",
        importedAt: new Date().toISOString(),
        isSample: false,
      },
      questions,
    };
  }

  function detectDomainFromHeader(hdrLine, qNum, examProfile) {
    const domains = (examProfile && Array.isArray(examProfile.domains) && examProfile.domains) || [];
    for (const d of domains) {
      if (hdrLine.includes(d.label) || hdrLine.includes(d.key)) {
        return { domain: d.key, domainJa: d.label };
      }
      const shortLbl = d.label.replace(/[（\(].*?[）\)]/g, "").trim();
      if (shortLbl && hdrLine.includes(shortLbl)) {
        return { domain: d.key, domainJa: d.label };
      }
    }
    if (examProfile && examProfile.id === "pmp") {
      if (hdrLine.includes("人") || hdrLine.includes("People")) return { domain: "People", domainJa: "人（People）" };
      if (hdrLine.includes("ビジネス環境") || hdrLine.includes("Business")) {
        return { domain: "Business Environment", domainJa: "ビジネス環境（Business Env）" };
      }
      if (hdrLine.includes("プロセス") || hdrLine.includes("Process")) return { domain: "Process", domainJa: "プロセス（Process）" };
      if (qNum <= 12) return { domain: "People", domainJa: "人（People）" };
      if (qNum > 27) return { domain: "Business Environment", domainJa: "ビジネス環境（Business Env）" };
      return { domain: "Process", domainJa: "プロセス（Process）" };
    }
    const def = domains[0] || { key: "General", label: "一般" };
    return { domain: def.key, domainJa: def.label };
  }

  function detectApproachFromText(text, examProfile) {
    const approaches = (examProfile && Array.isArray(examProfile.approaches) && examProfile.approaches) || [];
    for (const a of approaches) {
      if (text.includes(a.label) || text.includes(a.key)) return a.key;
    }
    if (examProfile && examProfile.id === "pmp") {
      if (text.includes("ハイブリッド")) return "ハイブリッド";
      if (text.includes("アジャイル") || text.includes("スクラム")) return "アジャイル";
      if (text.includes("予測型") || text.includes("ウォーターフォール")) return "予測型";
    }
    return approaches[0] ? approaches[0].key : "一般";
  }

  // Markdown / Plain Text Parser (universal + legacy Japanese mock-exam + Word/Google Docs compatible)
  function parseMarkdownPack(rawText, examProfile, titleHint) {
    let text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    text = text.replace(/\\([#*\-=\[\]+_.`>])/g, "$1").replace(/`/g, "").replace(/\\/g, "");
    // Normalize full-width choice letters & smart punctuation often exported from Word / Google Docs
    text = text.replace(/^\s*([Ａ-Ｅ])(?=[．.\)）：:\s])/gm, (_, ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
    text = text.replace(/^\s*(?:[-*・]\s*)?([Ａ-Ｅ])(?=[．.\)）：:\s])/gm, (m, ch) => m.replace(ch, String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)));
    text = text.replace(/【答え】/g, "【正解】").replace(/答え[：:]/g, "正解：").replace(/回答[：:]/g, "正解：");

    const dateMatch =
      String(titleHint || "").match(/(20\d{6})/) ||
      text.slice(0, 300).match(/(20\d{2})年(\d{1,2})月(\d{1,2})日/);
    let setId = "";
    let setLabel = "";
    if (dateMatch && dateMatch.length === 2) {
      setId = dateMatch[1];
      setLabel = `${setId.slice(0, 4)}/${setId.slice(4, 6)}/${setId.slice(6, 8)}`;
    } else if (dateMatch && dateMatch.length === 4) {
      setId = `${dateMatch[1]}${dateMatch[2].padStart(2, "0")}${dateMatch[3].padStart(2, "0")}`;
      setLabel = `${dateMatch[1]}/${dateMatch[2].padStart(2, "0")}/${dateMatch[3].padStart(2, "0")}`;
    } else {
      setId = `pack_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      setLabel = cleanStr(titleHint || "追加問題セット", 120);
    }

    const ctx = buildContext(examProfile, titleHint, { setId, setLabel, title: titleHint || setLabel });

    const qPat = /^\s*(?:[-*]\s*)?(?:#{1,4}\s*)?(?:\*\*)?(第\s*\d+\s*問|問\s*\d+|Q\s*\d+)\s*([【（\(].*?)?(?:\*\*)?\s*$/gm;
    const matches = [];
    let m;
    while ((m = qPat.exec(text)) !== null) {
      matches.push(m);
      if (matches.length >= MAX_QUESTIONS_PER_PACK) break;
    }

    const questions = [];
    for (let i = 0; i < matches.length; i++) {
      const start = matches[i].index;
      const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
      const block = text.slice(start, end).trim();
      const hdrLine = matches[i][0];
      const qNum = parseInt(matches[i][1].replace(/\D/g, ""), 10) || i + 1;
      const rawTag = matches[i][2] || "";
      const tag = rawTag.replace(/\*/g, "").trim().replace(/^[【（\(]|[】）\)]$/g, "").trim();

      const body = block.split("\n").slice(1).join("\n").replace(/\n(?:[-_]{3,})\s*$/m, "").trim();
      const mA = body.match(/(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?A(?:\*\*)?(?:[.\):]\s+|[．）：]\s*)/m);
      if (!mA) continue;

      const preChoice = body.slice(0, mA.index).replace(/  +\n/g, "\n").trim();
      let passage = "";
      let stem = preChoice;
      const passageMatch = preChoice.match(/^【本文】\s*\n([\s\S]+?)\n\s*(?:【設問】|---)\s*\n([\s\S]+)$/);
      if (passageMatch) {
        passage = passageMatch[1].trim();
        stem = passageMatch[2].trim();
      }

      const rest = body.slice(mA.index).trim();
      const cPat = /^\s*(?:[-*]\s*)?(?:\*\*)?([A-E])(?:\*\*)?(?:[.\):]\s+|[．）：]\s*)/gm;
      const cMatches = [];
      let cm;
      while ((cm = cPat.exec(rest)) !== null) {
        const expected = CHOICE_KEYS[cMatches.length];
        if (cm[1] === expected) cMatches.push(cm);
        else if (cMatches.length >= 4 && cm[1] === "A") break;
      }
      if (cMatches.length < 4) continue;

      const choices = {};
      for (let c = 0; c < cMatches.length - 1; c++) {
        choices[CHOICE_KEYS[c]] = rest
          .slice(cMatches[c].index + cMatches[c][0].length, cMatches[c + 1].index)
          .replace(/  +\n/g, "\n")
          .replace(/\n/g, " ")
          .trim();
      }

      const lastKey = CHOICE_KEYS[cMatches.length - 1];
      const afterLast = rest.slice(cMatches[cMatches.length - 1].index + cMatches[cMatches.length - 1][0].length);
      const mExp = afterLast.match(
        /^\s*(?:[-*]\s*)?(?:#{1,4}\s*)?\*{0,2}(?:【解答(?:[・と]解説)?】|解答[・と]解説[：:]?|【正解】|正解[：:]|Answer[：:]|【解説】|【各選択肢の考察】)/im
      );

      let lastVal = "";
      let expRaw = "";
      if (mExp) {
        lastVal = afterLast.slice(0, mExp.index).trim();
        expRaw = afterLast.slice(mExp.index).trim();
      } else {
        const linesAfter = afterLast.split("\n");
        lastVal = linesAfter[0].trim();
        expRaw = linesAfter.slice(1).join("\n").trim();
      }
      choices[lastKey] = lastVal
        .replace(/  +\n/g, "\n")
        .replace(/\n/g, " ")
        .replace(/\s*(?:#{1,4}\s*)?\*{0,2}(?:【解答(?:[・と]解説)?】|解答[・と]解説[：:]?)\*{0,2}\s*$/, "")
        .trim();

      let answer = null;
      for (const ap of [
        /【正解】\s*\*?\*?([A-E](?:\s*[・、,]\s*[A-E])*)/,
        /正解[：:]\s*\*?\*?([A-E](?:\s*[・、,]\s*[A-E])*)/,
        /Answer[：:]\s*\*?\*?([A-E](?:\s*[・、,]\s*[A-E])*)/i,
        /([A-E])[：:]\s*最も適切です/,
        /([A-E])（正解）/,
      ]) {
        const ma = expRaw.match(ap);
        if (ma) {
          const picked = ma[1].match(/[A-E]/g) || [];
          answer = picked.length > 1 ? Array.from(new Set(picked)) : picked[0];
          break;
        }
      }
      if (!answer) continue;

      const expClean = expRaw
        .replace(/  +\n/g, "\n")
        .replace(/^\s*(?:[-*]\s*)?(?:#{1,4}\s*)?(?:\*\*)?(?:【解答(?:[・と]解説)?】|解答[・と]解説[：:]?)(?:\*\*)?\s*\n*/, "")
        .replace(/^\s*(?:[-*]\s*)?(?:\*\*)?(?:【正解】\s*[A-E・、,\s]+|正解[：:]\s*[A-E・、,\s]+|Answer[：:]\s*[A-E・、,\s]+)(?:\*\*)?\s*\n*/i, "")
        .replace(/\n(?:[-_]{3,})\s*$/m, "")
        .trim();

      const dom = detectDomainFromHeader(hdrLine, qNum, examProfile);
      const approach = detectApproachFromText(`${hdrLine} ${stem.slice(0, 140)}`, examProfile);
      const seq = questions.length + 1;

      const norm = normalizeQuestion(
        {
          id: `${setId}-${seq}`,
          num: seq,
          part: qNum <= 15 ? "A" : "B",
          domain: dom.domain,
          domainJa: dom.domainJa,
          approach,
          tag,
          passage,
          stem,
          choices,
          type: Array.isArray(answer) ? "multi" : "single",
          answer,
          exp: expClean,
        },
        questions.length,
        ctx
      );
      if (norm) questions.push(norm);
    }

    if (questions.length === 0) {
      throw new Error("Markdown/テキスト形式から問題を認識できませんでした。書式（第1問 / A.〜D. / 【正解】 / 【解説】）を確認してください。");
    }

    return {
      pack: {
        id: ctx.setId,
        examId: ctx.examId,
        date: ctx.setId,
        label: ctx.setLabel,
        title: ctx.meta.title,
        count: questions.length,
        source: "",
        author: "",
        license: "",
        copyrightNote: "",
        importedAt: new Date().toISOString(),
        isSample: false,
      },
      questions,
    };
  }

  function parseQuestionPack(rawText, options = {}) {
    const text = String(rawText || "");
    const byteLen = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(text).length : text.length * 2;
    if (byteLen === 0) throw new Error("入力データが空です。");
    if (byteLen > MAX_IMPORT_BYTES) {
      throw new Error("ファイルサイズが上限（10 MB）を超えています。");
    }

    const fileName = cleanStr(options.fileName || options.titleHint || "", 200);
    const titleHint = cleanStr(options.titleHint || fileName.replace(/\.(json|csv|md|txt|docx)$/i, ""), 120);
    const lowerName = fileName.toLowerCase();
    const trimmed = text.replace(/^\uFEFF/, "").trim();
    const examProfile = options.examProfile || null;

    if (lowerName.endsWith(".gdoc")) {
      throw new Error("Google ドキュメントのショートカット（.gdoc）は直接読み込めません。「ファイル → ダウンロード → Microsoft Word (.docx) / Markdown (.md)」で保存してから読み込んでください。");
    }
    if (lowerName.endsWith(".doc")) {
      throw new Error("旧 Word 形式（.doc）には未対応です。.docx / .md / .txt で保存し直してから読み込んでください。");
    }
    if (lowerName.endsWith(".json") || (!lowerName.endsWith(".csv") && !lowerName.endsWith(".md") && !lowerName.endsWith(".txt") && !lowerName.endsWith(".docx") && (trimmed.startsWith("{") || trimmed.startsWith("[")))) {
      return parseJsonPack(trimmed, examProfile, titleHint);
    }
    if (lowerName.endsWith(".csv")) {
      return parseCsvPack(trimmed, examProfile, titleHint);
    }
    return parseMarkdownPack(trimmed, examProfile, titleHint);
  }

  function validateGasUrl(rawUrl) {
    const s = cleanStr(rawUrl, 500);
    if (!s) return { ok: false, reason: "URLを入力してください。" };
    let u;
    try {
      u = new URL(s);
    } catch (_) {
      return { ok: false, reason: "URLの形式が正しくありません。" };
    }
    if (u.protocol !== "https:") {
      return { ok: false, reason: "HTTPSのURLのみ許可されています。" };
    }
    if (u.hostname !== "script.google.com" || !u.pathname.startsWith("/macros/s/")) {
      return {
        ok: false,
        reason: "セキュリティ保護のため、Google Apps Script（https://script.google.com/macros/s/...）のURLのみ設定できます。",
      };
    }
    return { ok: true, url: u.href };
  }

  const root = typeof window !== "undefined" ? window : globalThis;
  root.MultiExamParser = {
    MAX_IMPORT_BYTES,
    MAX_QUESTIONS_PER_PACK,
    cleanStr,
    safeIdPart,
    parseJsonSafely,
    parseQuestionPack,
    parseJsonPack,
    parseCsvPack,
    parseCsvRows,
    parseMarkdownPack,
    normalizeQuestion,
    validateGasUrl,
  };
})();
