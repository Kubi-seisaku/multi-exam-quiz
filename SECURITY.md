# セキュリティポリシー（SECURITY）

## 実装しているセキュリティ対策
1. **厳格な Content Security Policy (CSP)**
   - インラインスクリプト・インラインスタイルを排除し、`script-src 'self'` / `style-src 'self'` を徹底（`<meta>` および `_headers`）。
   - `connect-src` を `'self'` と Google Apps Script / Google Drive API の公式HTTPSドメインに限定。
2. **XSS・プロトタイプ汚染対策**
   - ユーザー入力・インポートデータはすべて `textContent` または HTML エスケープ経由で描画。
   - JSON パース時に `__proto__` / `constructor` / `prototype` キーを拒否。
   - 取り込みサイズ上限（10 MB）・問題数上限（5,000問）・項目長上限を設定。
3. **同期URL・秘密情報保護**
   - `?syncUrl=` クエリによるサイレント上書きを廃止し、URL検証（`https://script.google.com/macros/s/` 限定）と明示的な確認ダイアログを必須化。
   - APIキー・OAuthトークン・共有シークレットは `localStorage` / `IndexedDB` に保存しません。
   - `gas/Code.gs` テンプレートでは、フォルダIDのハードコードを廃止して `PropertiesService.getScriptProperties()` を使用し、クエリパラメータによる任意フォルダ参照を禁止しています。
4. **個人情報・著作物の混入防止**
   - `.gitignore` でレガシーデータ・バックアップJSON・環境ファイルを除外。
   - `tests/run_tests.mjs` および GitHub Actions CI で自動検査を実施。

## 脆弱性の報告
セキュリティ上の問題を発見された場合は、公開 Issue に詳細な攻撃手順を書き込む前に、GitHub の「Private vulnerability reporting」機能をご活用いただくか、リポジトリメンテナへお知らせください。

## サポートバージョン
最新の `main` ブランチを対象に修正・更新を行います。
