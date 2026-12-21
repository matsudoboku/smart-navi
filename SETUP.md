# Smart Navi 職員共有の試験導入

職員試験版は staff.html です。通常版は index.html のままです。本番の main に統合する前に架空の現場とテスト用写真だけで確認します。共有対象は選んだ地点です。職員の移動経路や現在地の常時共有は行いません。

## 1. Firebase だけで地図共有を試す

1. [Firebase コンソール](https://console.firebase.google.com/)で組織管理のアカウントから専用プロジェクトを作成します。Spark を維持し、Analytics は不要です。請求先の登録は行いません。
2. Authentication のログイン方法で「メール／パスワード」のみ有効にします。「ユーザーを追加」からテストユーザーを作り、UID を控えます。最初の管理者は手動で登録します。新規利用申請だけでは共有データを利用できません。
3. Firestore Database を本番モードで作成します。データベース ID は (default)、ロケーションは組織の要件に合わせます。東京は asia-northeast1 です。ロケーションは後から変更できません。「ルール」に [firestore.rules](firestore.rules) の全文を貼って公開します。テストモードは使いません。
4. Firestore の「データ」でコレクション staff を作成します。ドキュメント ID を先ほどの UID と完全に一致させ、文字列フィールド role に admin、editor、viewer のいずれかを設定します。職員ごとに繰り返します。管理者は全現場を編集、編集者は自分の現場だけ編集、閲覧者は閲覧のみです。全員が全現場と写真を閲覧できます。既存の権限変更・利用停止は管理コンソールで行います。
5. プロジェクト設定からウェブアプリ（&lt;/&gt;）を登録します。Hosting は不要です。[staff-config.js](staff-config.js) に firebaseConfig の apiKey、authDomain、projectId、appId を転記します。これらは公開用です。秘密鍵・職員のメール・パスワード・名簿はリポジトリやチャットに記載しません。
6. ブランチのフォルダで python3 -m http.server 8765 --bind 127.0.0.1 を実行し、http://127.0.0.1:8765/staff.html を開きます。従来の共通パスワードは使えません。地図タップ → 現場を登録 → 職員に共有。別のブラウザで「その他 → 現場一覧」を確認します。写真設定が空でもここまで試せます。

### 職員の利用申請と承認

- 既存プロジェクトでは firestore.rules の最新版を Firebase で公開します。機能確認用の features/enrollment は空のままにします。管理者の再登録は不要です。
- 職員は staff.html の「新規利用申請」で本人のメールと12文字以上のパスワードを登録します。メールのリンクを開き、元の画面で「メール確認後に進む」を押して氏名を入力し、申請を送信します。画面を閉じた場合は登録した情報でログインして再開できます。
- 管理者は「その他 → 職員管理・利用申請」で確認します。誰でも申請可能なので、申請に記載の氏名だけで判断せず、別の連絡手段で本人のメールを確認してください。一般職員または閲覧専用で承認するか、却下できます。承認通知メールは送信されません。
- 氏名・メール・申請日時・審査状態は applications に保存されます。却下後も認証アカウントと申請記録は残ります。再申請を認める場合は管理者が該当 UID の却下済み申請を削除します。不要な記録は庁内規定に従い整理してください。異動時には staff と Authentication の両方で停止を行ってください。

## 2. Supabase の写真共有

1. [Supabase](https://supabase.com/dashboard) で専用の Free プロジェクトを作成します。東京など許可されたリージョンを選びます。DB パスワードは管理者が保管します。既存の公開バケットや緩いポリシーのあるプロジェクトは使いません。
2. SQL Editor で [bucket.sql](supabase/bucket.sql) を一度実行し、Storage の site-photos が非公開であることを確認します。一般ユーザー向けの Storage ポリシーは追加しません。
3. Edge Functions の Secrets に FIREBASE_PROJECT_ID（Firebase の projectId）と APP_ORIGIN（試験時は http://127.0.0.1:8765 、公開時は https://matsudoboku.github.io ）を設定します。末尾のスラッシュや /smart-navi は含めません。SUPABASE_URL と SUPABASE_SERVICE_ROLE_KEY は関数内の標準環境変数です。管理用キーをブラウザに渡さないでください。
4. Edge Functions のエディターで site-photo を新規作成し、[index.ts](supabase/functions/site-photo/index.ts) を全文貼ってデプロイします。この関数だけ Verify JWT with legacy secret をオフにします。Supabase JWT の代わりに Firebase ID トークンを Firestore REST に渡し、ルールで本人・名簿・現場の権限を照合します。CLI 利用時は [config.toml](supabase/config.toml) で設定済みです。Supabase Auth のユーザー作成は不要です。
5. staff-config.js の photoEndpoint に https://プロジェクト参照ID.supabase.co/functions/v1/site-photo を記入します。新規現場の保存後、または既存ピンをタップ後、枠を選んで写真を登録します。1現場3枠、各300KiB以下のJPEGです。再描画で元画像のメタデータを引き継ぎません。撮影された顔・車両番号などは自動で隠れません。

## 3. 公開前と運用時の確認

- 名簿なし・閲覧者・編集者2名・管理者で閲覧、登録、他人の編集拒否、写真の上書きと削除を確認します。職員を外すときは staff の該当文書を先に削除し、Authentication でアカウントも無効化します。既に表示・保存された情報は遠隔消去できません。
- 写真の取得・登録は手動です。写真サービス停止中もピンの登録・編集は可能です。写真設定時の現場削除は写真を先に削除します。途中で失敗した場合は一部だけ消えることがあるため再試行します。両サービス間の更新は一括処理できません。管理者は孤立した写真や容量も確認します。
- Firestore は起動時に全現場を同期します。写真操作にも名簿と現場の読み取りが発生します。Firebase と Supabase の無料枠、通信量、関数の呼び出し数、未使用時の休止に注意してください。有料プランや Google Cloud の請求先は不要です。
- 試験時は個人情報・実際の業務情報を入れず、私物スマホ、外部クラウド、外部地図・経路検索への座標送信、保存期間、バックアップについて庁内で確認してください。路線図やソースは公開のままです。既存のお気に入りや検索履歴は端末に残り、ログアウトしても消えません。
- 公開時は APP_ORIGIN を公開先に変更し、設定済みブランチを main に統合して GitHub Pages の配信後に再確認します。旧版のキャッシュが残る場合はページを開き直します。旧版から共有データへの権限は付与されません。

## 開発用テスト

Node.js 24 で node tests/photos.mjs を実行します。関数の外部通信は模擬応答です。Firestore ルールはローカルの専用 Firestore エミュレーターをポート8767で起動し、firebase@11.10.0 と @firebase/rules-unit-testing@4 を導入して node tests/rules.mjs を実行します。テスト対象の demo-navi データは初期化されます。
