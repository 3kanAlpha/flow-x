# 構成
v2 の[ポスト作成](post-composer.md)は、アカウントの永続セッションを共有する専用 WebContentsView で X の投稿画面を表示する。Main が本人照合、下書き、画面の破棄、送信結果の観測を担当し、送信は利用者が X の画面で行う。

electron-vite と TypeScript strict。Main が X の読み取り、セッション、SQLite、通知を担当。Xの画面には preload を付けない。正規化後に限定した IPC を介して React に渡す。X固有の変更はアダプターで吸収し、未知の入力を検証する（2種類の X Web クライアントの差分は [x-clients.md](x-clients.md) を参照）。
React、Zustand、Tailwind、Radix、Lucide、TanStack Virtual、dnd-kit を使用。モックは独立したデータ領域を使う。
取得失敗時は列単位で最終成功時刻と再試行を表示し、キャッシュを保持する。認証情報や生データをログに含めない。非表示の更新は抑制し、制限時は停止する。
開発は npm run dev または npm run dev:mock。配布は npm run dist で NSIS と portable。自動更新なし。
