# Flow
Windows x64、Node.js 24、npm を使用。docs/requirements.md と docs/architecture.md を確認する。
UI、コメント、資料、コミットは日本語、識別子は英語。v1 は閲覧専用。認証情報、実アカウントのレスポンス、キャッシュを記録・コミットしない。
npm ci 後 npm run dev:mock で検証。変更後に npm run lint、npm test、npm run build を実行する。実機検証とモック検証を区別する。
