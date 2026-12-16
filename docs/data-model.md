# 保存仕様
Electron userData 配下に settings.json（外観、アカウント、ウィンドウ）、workspaces.json（列、順序、幅、選択）、filters.json（共通フィルター）、data/flow.db（取得元別のキャッシュと閲覧位置）、Partitions（セッション）、logs（診断情報）を置く。
設定にはバージョンを付ける。詳細パネルは復元しない。アカウント削除時はそのキャッシュとセッションを削除し、列は未設定として残す。JSONの移行対象はレイアウトと設定のみ。認証、ポスト、既読状態は含めない。
