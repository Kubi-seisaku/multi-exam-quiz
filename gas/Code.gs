/**
 * MultiExam Studio — Hardened Optional Google Apps Script Template
 *
 * 【セキュリティ改善点】
 * 1. フォルダIDをソースコードに直書きせず ScriptProperties ("FOLDER_ID") に保存
 * 2. リクエストパラメータによる任意 folderId 指定を廃止（Drive内の他フォルダ閲覧を防止）
 * 3. 任意の共有シークレット ("SYNC_TOKEN") 検証に対応（固定時間比較）
 * 4. 読み取り可能なMIMEタイプとファイルサイズ上限を制限
 * 5. エラー時の内部詳細漏洩を抑制
 *
 * 【デプロイ手順】
 * 1. https://script.google.com/ で「新しいプロジェクト」を作成し、このコードを貼り付け
 * 2. 左メニュー「プロジェクトの設定」→「スクリプト プロパティ」に以下を追加:
 *    - FOLDER_ID : 同期対象 Google Drive フォルダのID（必須）
 *    - SYNC_TOKEN : 任意の推測困難な文字列（推奨。未設定でも動作しますが「全員」公開時は設定推奨）
 * 3. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *    - 次のユーザーとして実行：自分
 *    - アクセスできるユーザー：自分のみ（ブラウザからクロスオリジン同期する場合は「全員」+ SYNC_TOKEN 必須推奨）
 * 4. 発行された URL（https://script.google.com/macros/s/.../exec）をアプリの同期設定欄に入力
 *
 * ※ 注意：Google Drive フォルダには、ご自身で作成・権利保有する問題ファイルのみを配置してください。
 */

const MAX_FILES_PER_SYNC = 15;
const MAX_FILE_BYTES = 512 * 1024; // 512 KB

function constantTimeEquals_(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const folderId = props.getProperty("FOLDER_ID");
    if (!folderId) {
      return jsonOut_({ ok: false, error: "FOLDER_ID is not configured in Script Properties." });
    }

    const params = (e && e.parameter) ? e.parameter : {};
    const expectedToken = props.getProperty("SYNC_TOKEN");
    if (expectedToken && !constantTimeEquals_(params.token || "", expectedToken)) {
      return jsonOut_({ ok: false, error: "Unauthorized" });
    }

    const afterRaw = String(params.after || "");
    const after = /^20\d{6}$/.test(afterRaw) ? afterRaw : "";
    const mode = params.mode === "list" ? "list" : "sync";

    const folder = DriveApp.getFolderById(folderId);
    const iter = folder.getFiles();
    const candidates = [];

    while (iter.hasNext()) {
      const file = iter.next();
      const name = String(file.getName() || "");
      const mime = file.getMimeType();
      const isDoc = mime === MimeType.GOOGLE_DOCS;
      const isText = mime === MimeType.PLAIN_TEXT || /\.(md|txt|json|csv)$/i.test(name);
      if (!isDoc && !isText) continue;

      if (!isDoc && file.getSize() > MAX_FILE_BYTES) continue;

      const m = name.match(/(20\d{6})/);
      const dateStr = m ? m[1] : "";
      if (after && dateStr && dateStr <= after) continue;

      candidates.push({ file: file, name: name, isDoc: isDoc, dateStr: dateStr });
    }

    candidates.sort(function (a, b) {
      return a.dateStr < b.dateStr ? 1 : -1;
    });

    if (mode === "list") {
      return jsonOut_({
        ok: true,
        count: candidates.length,
        files: candidates.map(function (c) {
          return { name: c.name, date: c.dateStr };
        }),
      });
    }

    const slice = candidates.slice(0, MAX_FILES_PER_SYNC);
    const results = slice.map(function (c) {
      const text = c.isDoc
        ? DocumentApp.openById(c.file.getId()).getBody().getText()
        : c.file.getBlob().getDataAsString("UTF-8");
      return {
        name: c.name,
        date: c.dateStr,
        text: text.length > MAX_FILE_BYTES ? text.slice(0, MAX_FILE_BYTES) : text,
      };
    });

    return jsonOut_({
      ok: true,
      hasMore: candidates.length > slice.length,
      files: results,
    });
  } catch (err) {
    console.error(err);
    return jsonOut_({ ok: false, error: "Sync request failed." });
  }
}
