/**
 * Local-First DOCX Text Extractor (Zero Dependencies / Offline / Strict CSP Safe)
 * Extracts plain text from Microsoft Word (.docx) and Google Docs exported .docx files
 * using native Web DecompressionStream("deflate-raw") and DOMParser.
 *
 * Security:
 * - Reads ONLY word/document.xml (no arbitrary file extraction, no path traversal)
 * - Enforces compressed/uncompressed size caps (ZIP bomb defense)
 * - Uses XML DOMParser (never executes scripts or injects HTML)
 */
(() => {
  "use strict";

  const MAX_DOCX_BYTES = 10 * 1024 * 1024; // 10 MB archive limit
  const MAX_XML_BYTES = 20 * 1024 * 1024; // 20 MB uncompressed word/document.xml limit
  const MAX_ZIP_ENTRIES = 1000;
  const TARGET_ENTRY = "word/document.xml";

  function readUint16LE(view, offset) {
    return view.getUint16(offset, true);
  }

  function readUint32LE(view, offset) {
    return view.getUint32(offset, true);
  }

  function findEOCD(bytes, view) {
    // End of Central Directory signature: 0x06054b50
    const minOffset = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minOffset; i--) {
      if (readUint32LE(view, i) === 0x06054b50) {
        return i;
      }
    }
    return -1;
  }

  function locateZipEntry(arrayBuffer, targetName) {
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw new Error("ファイルが空です。");
    }
    if (arrayBuffer.byteLength > MAX_DOCX_BYTES) {
      throw new Error("Wordファイルのサイズが上限（10 MB）を超えています。");
    }

    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const eocdOffset = findEOCD(bytes, view);
    if (eocdOffset === -1) {
      throw new Error("有効な .docx（Word）形式のファイルではありません。旧 .doc 形式の場合は .docx で保存し直してください。");
    }

    const totalEntries = readUint16LE(view, eocdOffset + 10);
    const cdOffset = readUint32LE(view, eocdOffset + 16);
    if (totalEntries === 0 || totalEntries > MAX_ZIP_ENTRIES) {
      throw new Error("不正または大きすぎるアーカイブ構成のため読み込めません。");
    }
    if (cdOffset >= bytes.length) {
      throw new Error(".docx の内部構造を読み取れませんでした。");
    }

    const decoder = new TextDecoder("utf-8");
    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > bytes.length) break;
      const sig = readUint32LE(view, ptr);
      if (sig !== 0x02014b50) break; // Central Directory header signature

      const method = readUint16LE(view, ptr + 10);
      const compSize = readUint32LE(view, ptr + 20);
      const uncompSize = readUint32LE(view, ptr + 24);
      const nameLen = readUint16LE(view, ptr + 28);
      const extraLen = readUint16LE(view, ptr + 30);
      const commentLen = readUint16LE(view, ptr + 32);
      const localHeaderOffset = readUint32LE(view, ptr + 42);

      if (ptr + 46 + nameLen > bytes.length) break;
      const entryName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

      if (entryName === targetName) {
        if (uncompSize > MAX_XML_BYTES) {
          throw new Error("文書本体が大きすぎるため安全のため読み込みを中止しました。");
        }
        if (localHeaderOffset + 30 > bytes.length || readUint32LE(view, localHeaderOffset) !== 0x04034b50) {
          throw new Error(".docx の文書ヘッダーが破損しています。");
        }
        const lfNameLen = readUint16LE(view, localHeaderOffset + 26);
        const lfExtraLen = readUint16LE(view, localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
        const dataEnd = dataStart + compSize;
        if (dataEnd > bytes.length || dataStart < 0) {
          throw new Error(".docx の文書データ長が不正です。");
        }
        return { method, data: bytes.subarray(dataStart, dataEnd), uncompSize };
      }

      ptr += 46 + nameLen + extraLen + commentLen;
    }

    throw new Error(".docx 内に本文データ（word/document.xml）が見つかりませんでした。");
  }

  async function inflateRawWithLimit(compressedBytes, maxBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("お使いのブラウザは .docx 解凍（DecompressionStream）に未対応です。最新版の Safari / Chrome をご利用いただくか、Markdown / TXT 形式で読み込んでください。");
    }
    const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch (_) {}
        throw new Error("展開後の文書サイズが上限（20 MB）を超えたため中止しました。");
      }
      chunks.push(value);
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const ch of chunks) {
      out.set(ch, offset);
      offset += ch.byteLength;
    }
    return out;
  }

  function decodeXmlEntities(str) {
    return str
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(parseInt(n, 10)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&amp;/g, "&");
  }

  function extractTextFromWordXmlFallback(xmlStr) {
    // Pure-string fallback for non-DOM environments (e.g., Node.js unit tests)
    const strippedDel = xmlStr.replace(/<w:del\b[\s\S]*?<\/w:del>/g, "");
    const paragraphs = strippedDel.split(/<\/w:p>/);
    const lines = [];
    for (const p of paragraphs) {
      const tokens = p.replace(/<w:tab\b[^>]*\/>/g, "\t").replace(/<w:(?:br|cr)\b[^>]*\/>/g, "\n");
      let line = "";
      const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|\n|\t/g;
      let m;
      while ((m = re.exec(tokens)) !== null) {
        if (m[1] !== undefined) line += decodeXmlEntities(m[1]);
        else line += m[0];
      }
      if (line.length > 0 || lines.length > 0) lines.push(line);
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function extractTextFromWordXml(xmlStr) {
    if (typeof DOMParser === "undefined") {
      return extractTextFromWordXmlFallback(xmlStr);
    }
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, "application/xml");
    const parseErr = doc.getElementsByTagName("parsererror");
    if (parseErr && parseErr.length > 0) {
      throw new Error(".docx のXML解析に失敗しました。ファイルが破損している可能性があります。");
    }

    const bodyNodes = doc.getElementsByTagNameNS("*", "body");
    const body = bodyNodes.length > 0 ? bodyNodes[0] : doc.documentElement;
    const paragraphs = body.getElementsByTagNameNS("*", "p");
    const lines = [];

    const walkParagraph = (node, out) => {
      for (let i = 0; i < node.childNodes.length; i++) {
        const child = node.childNodes[i];
        if (child.nodeType !== 1) continue;
        const local = child.localName;
        if (local === "del" || local === "instrText" || local === "delText") continue;
        if (local === "t") {
          out.push(child.textContent || "");
        } else if (local === "tab") {
          out.push("\t");
        } else if (local === "br" || local === "cr") {
          out.push("\n");
        } else {
          walkParagraph(child, out);
        }
      }
    };

    for (let i = 0; i < paragraphs.length; i++) {
      const buf = [];
      walkParagraph(paragraphs[i], buf);
      lines.push(buf.join(""));
    }

    return lines.join("\n").replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  async function extractDocxText(arrayBuffer) {
    const entry = locateZipEntry(arrayBuffer, TARGET_ENTRY);
    let xmlBytes;
    if (entry.method === 0) {
      xmlBytes = entry.data;
    } else if (entry.method === 8) {
      xmlBytes = await inflateRawWithLimit(entry.data, MAX_XML_BYTES);
    } else {
      throw new Error(`未対応の圧縮方式（method ${entry.method}）のため読み込めませんでした。`);
    }
    const xmlText = new TextDecoder("utf-8").decode(xmlBytes);
    const plain = extractTextFromWordXml(xmlText);
    if (!plain) {
      throw new Error("Word文書からテキストを抽出できませんでした。");
    }
    return plain;
  }

  function isDocxFile(fileName) {
    return /\.docx$/i.test(String(fileName || ""));
  }

  function isUnsupportedGoogleOrLegacyDoc(fileName) {
    const name = String(fileName || "");
    if (/\.gdoc$/i.test(name)) {
      return "Google ドキュメントのショートカットファイル（.gdoc）自体は直接読み込めません。ブラウザでその Google ドキュメントを開き、「ファイル → ダウンロード → Microsoft Word (.docx) または Markdown (.md)」で保存してから選択してください（方法Cの Google Apps Script 同期を使うと変換不要で取り込めます）。";
    }
    if (/\.doc$/i.test(name)) {
      return "旧 Word 形式（.doc）には未対応です。Word または Google ドキュメントで開き、新しい .docx 形式またはテキスト / Markdown で保存し直してから読み込んでください。";
    }
    return "";
  }

  const root = typeof window !== "undefined" ? window : globalThis;
  root.MultiExamDocx = {
    MAX_DOCX_BYTES,
    MAX_XML_BYTES,
    locateZipEntry,
    extractTextFromWordXml,
    extractDocxText,
    isDocxFile,
    isUnsupportedGoogleOrLegacyDoc,
  };
})();
