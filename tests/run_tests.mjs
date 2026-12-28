/**
 * Automated Verification Suite (Node built-in test runner)
 * - Validates exam catalog & all sample question packs (schema, answers, unique IDs)
 * - Tests JSON, CSV, and Markdown parsers (incl. legacy mock-exam format)
 * - Tests security defenses (prototype pollution, size caps, GAS URL validation, no unsafe inline scripts)
 * - Scans repository text files for accidental PII, secrets, or copyrighted textbook names
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");

function loadBrowserScripts(files) {
  const sandbox = {
    Blob,
    DecompressionStream,
    TextDecoder,
    DataView,
    Uint8Array,
    ArrayBuffer,
    console,
    URL,
    TextEncoder,
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    JSON,
    Error,
    isNaN,
    parseInt,
    parseFloat,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const rel of files) {
    const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

const env = loadBrowserScripts([
  "js/exams.js",
  "js/docx-reader.js",
  "js/parser.js",
  "js/samples/pmp.js",
  "js/samples/it-passport.js",
  "js/samples/stats.js",
  "js/samples/toeic.js",
  "js/samples/marketing.js",
]);

function buildMinimalZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const rawBuf = Buffer.from(e.content, "utf8");
    const method = e.compress ? 8 : 0;
    const dataBuf = e.compress ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const lf = Buffer.alloc(30);
    lf.writeUInt32LE(0x04034b50, 0);
    lf.writeUInt16LE(20, 4);
    lf.writeUInt16LE(method, 8);
    lf.writeUInt32LE(dataBuf.length, 18);
    lf.writeUInt32LE(rawBuf.length, 22);
    lf.writeUInt16LE(nameBuf.length, 26);
    locals.push(lf, nameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    centrals.push(cd, nameBuf);

    offset += lf.length + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  const zip = Buffer.concat([...locals, cdBuf, eocd]);
  return zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
}

test("Built-in exam catalog covers all 5 target certifications", () => {
  const ids = Array.from(env.MULTI_EXAM_BUILTINS.map((e) => e.id));
  assert.deepEqual(ids, ["pmp", "it-passport", "stats", "toeic", "marketing"]);
  for (const ex of env.MULTI_EXAM_BUILTINS) {
    assert.ok(ex.name && ex.shortCode && ex.accent && ex.trademarkNote);
    assert.ok(env.MULTI_EXAM_PALETTES[ex.accent], `Missing palette ${ex.accent}`);
    assert.ok(Array.isArray(ex.domains) && ex.domains.length >= 3);
  }
});

test("All sample packs are valid, unique, and properly keyed", () => {
  const seenIds = new Set();
  for (const ex of env.MULTI_EXAM_BUILTINS) {
    const sample = env.MULTI_EXAM_SAMPLES[ex.id];
    assert.ok(sample && sample.pack && Array.isArray(sample.questions), `Missing sample pack for ${ex.id}`);
    assert.equal(sample.questions.length, 12, `Expected 12 sample Qs for ${ex.id}`);

    const domainKeys = new Set(ex.domains.map((d) => d.key));
    const approachKeys = new Set(ex.approaches.map((a) => a.key));

    for (const q of sample.questions) {
      assert.ok(!seenIds.has(q.id), `Duplicate ID: ${q.id}`);
      seenIds.add(q.id);
      assert.equal(q.examId, ex.id);
      assert.ok(domainKeys.has(q.domain), `Invalid domain ${q.domain} in ${q.id}`);
      assert.ok(approachKeys.has(q.approach), `Invalid approach ${q.approach} in ${q.id}`);
      assert.ok(q.stem.trim().length > 5);
      assert.ok(q.exp.trim().length > 5);

      if (q.type === "match") {
        const optKeys = new Set(q.matchOptions.map((o) => o.key));
        for (const p of q.matchPrompts) {
          assert.ok(optKeys.has(q.answer[p.key]), `Invalid match answer in ${q.id}`);
        }
      } else if (q.type === "multi") {
        assert.ok(Array.isArray(q.answer) && q.answer.length >= 2);
        for (const a of q.answer) assert.ok(q.choices[a], `Invalid multi answer ${a} in ${q.id}`);
      } else {
        assert.ok(q.choices[q.answer], `Invalid single answer ${q.answer} in ${q.id}`);
      }
    }
  }
});

test("JSON parser handles valid template and blocks prototype pollution", () => {
  const tpl = fs.readFileSync(path.join(ROOT, "docs/sample-pack-template.json"), "utf8");
  const profile = env.MULTI_EXAM_BUILTINS.find((e) => e.id === "it-passport");
  const parsed = env.MultiExamParser.parseQuestionPack(tpl, { examProfile: profile, fileName: "sample.json" });
  assert.equal(parsed.questions.length, 2);
  assert.equal(parsed.questions[0].answer, "B");
  assert.equal(parsed.questions[1].type, "multi");
  assert.deepEqual(Array.from(parsed.questions[1].answer), ["A", "C"]);

  const malicious = '{"__proto__":{"polluted":true},"questions":[{"stem":"Q?","choices":{"A":"1","B":"2"},"answer":"A"}]}';
  const safeRes = env.MultiExamParser.parseQuestionPack(malicious, { examProfile: profile, fileName: "test.json" });
  assert.equal(safeRes.questions.length, 1);
  assert.equal(({}).polluted, undefined);
});

test("CSV parser parses quoted commas, newlines, BOM, and Japanese headers", () => {
  const csv = '\uFEFF問題文,A,B,C,D,正解,解説,分野\r\n"Line 1\nLine ""2"", test",OptA,OptB,OptC,OptD,C,"Explanation, ok",Strategy\r\n';
  const profile = env.MULTI_EXAM_BUILTINS.find((e) => e.id === "it-passport");
  const res = env.MultiExamParser.parseQuestionPack(csv, { examProfile: profile, fileName: "pack.csv" });
  assert.equal(res.questions.length, 1);
  assert.equal(res.questions[0].stem, 'Line 1\nLine "2", test');
  assert.equal(res.questions[0].answer, "C");
  assert.equal(res.questions[0].domain, "Strategy");
});

test("Markdown parser supports universal and legacy mock-exam format", () => {
  const md = [
    "### 第1問【人（People）｜アジャイル】",
    "チーム内の障害が継続している場合、最初にとるべき行動はどれか？",
    "A. 放置する",
    "B. 関係者と対話して障害を取り除く",
    "C. 全員を叱責する",
    "D. プロジェクトを隠蔽する",
    "【正解】B",
    "【解説】サーバントリーダーとして障害除去を行います。",
  ].join("\n");
  const pmp = env.MULTI_EXAM_BUILTINS.find((e) => e.id === "pmp");
  const res = env.MultiExamParser.parseQuestionPack(md, { examProfile: pmp, titleHint: "テスト_20261229.md" });
  assert.equal(res.questions.length, 1);
  assert.equal(res.pack.date, "20261229");
  assert.equal(res.questions[0].domain, "People");
  assert.equal(res.questions[0].approach, "アジャイル");
  assert.equal(res.questions[0].answer, "B");
});

test("GAS URL validator blocks non-HTTPS and non-GAS endpoints", () => {
  const v = env.MultiExamParser.validateGasUrl;
  assert.equal(v("https://script.google.com/macros/s/AKfycb123/exec").ok, true);
  assert.equal(v("http://script.google.com/macros/s/AKfycb123/exec").ok, false);
  assert.equal(v("https://evil.example.com/macros/s/123/exec").ok, false);
  assert.equal(v("javascript:alert(1)").ok, false);
  assert.equal(v("https://script.google.com/home").ok, false);
});

test("DOCX reader extracts stored & deflated Word XML and rejects invalid files", async () => {
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>',
    "<w:p><w:r><w:t>### 第1問【ストラテジ系｜用語・知識】</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>著作権で保護されるものはどれか？</w:t></w:r><w:del><w:r><w:delText>削除済みテキスト</w:delText></w:r></w:del></w:p>",
    "<w:p><w:r><w:t>Ａ．プログラム表現</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>Ｂ．単なるアイデア</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>Ｃ．自然法則そのもの</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>Ｄ．未公開の価格方針のみ</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>【答え】A</w:t></w:r></w:p>",
    "<w:p><w:r><w:t>【解説】著作権は表現物を保護します。</w:t></w:r></w:p>",
    "</w:body></w:document>",
  ].join("");

  const ipProfile = env.MULTI_EXAM_BUILTINS.find((e) => e.id === "it-passport");
  for (const compress of [false, true]) {
    const ab = buildMinimalZip([{ name: "word/document.xml", content: xml, compress }]);
    const extracted = await env.MultiExamDocx.extractDocxText(ab);
    assert.ok(!extracted.includes("削除済みテキスト"), "Track-change deleted text must be ignored");
    const parsed = env.MultiExamParser.parseQuestionPack(extracted, { examProfile: ipProfile, titleHint: "Word読込テスト" });
    assert.equal(parsed.questions.length, 1);
    assert.equal(parsed.questions[0].domain, "Strategy");
    assert.equal(parsed.questions[0].answer, "A");
  }

  // Missing document.xml & invalid archive checks
  const badZip = buildMinimalZip([{ name: "other.txt", content: "hello", compress: false }]);
  await assert.rejects(() => env.MultiExamDocx.extractDocxText(badZip), /document\.xml/);
  assert.match(env.MultiExamDocx.isUnsupportedGoogleOrLegacyDoc("notes.gdoc"), /\.docx/);
  assert.match(env.MultiExamDocx.isUnsupportedGoogleOrLegacyDoc("old.doc"), /\.docx/);
  assert.throws(() => env.MultiExamParser.parseQuestionPack("{}", { fileName: "sample.gdoc" }), /\.gdoc/);
});

test("Help page includes required guides, copyable prompts, and valid example JSON/MD", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('id="screen-help"'));
  assert.ok(html.includes('NotebookLM'));
  assert.ok(html.includes('data-copy-target="prompt-md"'));
  assert.ok(html.includes('data-copy-target="prompt-json"'));
  assert.ok(html.includes('id="help-mobile"'));

  const jsonMatch = html.match(/<pre id="prompt-json"[^>]*>([\s\S]*?)<\/pre>/);
  assert.ok(jsonMatch);
  const rawJson = jsonMatch[1].match(/\{[\s\S]*\}/)[0].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const toeic = env.MULTI_EXAM_BUILTINS.find((e) => e.id === "toeic");
  const parsedJson = env.MultiExamParser.parseQuestionPack(rawJson, { examProfile: toeic, fileName: "prompt.json" });
  assert.equal(parsedJson.questions.length, 1);

  const mdMatch = html.match(/<pre id="prompt-md"[^>]*>([\s\S]*?)<\/pre>/);
  assert.ok(mdMatch);
  const rawMd = mdMatch[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  const parsedMd = env.MultiExamParser.parseQuestionPack(rawMd, { examProfile: toeic, titleHint: "prompt_md" });
  assert.equal(parsedMd.questions.length, 1);
  assert.equal(parsedMd.questions[0].answer, "B");
});

test("index.html obeys strict CSP (no inline scripts, event handlers, or inline styles)", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
  assert.ok(!/onclick=|onchange=|onload=|onerror=/i.test(html), "Inline event handler found");
  assert.ok(!/\sstyle="/i.test(html), "Inline style attribute found");
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const [, attrs, body] of scriptTags) {
    assert.ok(/\ssrc="/i.test(attrs), "Inline <script> tag without src found");
    assert.equal(body.trim(), "", "Script tag with src must have empty body");
  }
});

test("No personal emails, hardcoded credentials, Drive IDs, or legacy dataset references", () => {
  const patterns = [
    { label: "Google API key", re: /AIza[0-9A-Za-z_-]{20,}/ },
    { label: "GitHub token", re: /gh[pousr]_[0-9A-Za-z]{20,}/ },
    { label: "OpenAI-style key", re: /sk-[0-9A-Za-z_-]{20,}/ },
    { label: "Hardcoded GAS FOLDER_ID", re: /FOLDER_ID\s*=\s*["'][0-9A-Za-z_-]{15,}["']/ },
    { label: "Email address", re: /[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
    { label: "Legacy standalone file ref", re: /pmp-quiz-standalone|textbook_questions\.js/ },
  ];
  const walk = (dir) => {
    const out = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === ".git" || ent.name === "node_modules") continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walk(full));
      else if (/\.(html|css|js|mjs|gs|json|md|webmanifest|yml)$/.test(ent.name) || ent.name === "_headers") {
        if (path.relative(ROOT, full) === "tests/run_tests.mjs") continue;
        out.push(full);
      }
    }
    return out;
  };
  for (const file of walk(ROOT)) {
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    for (const { label, re } of patterns) {
      assert.ok(!re.test(content), `${label} detected in ${rel}`);
    }
  }
});
