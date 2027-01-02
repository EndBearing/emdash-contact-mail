# Contact Mail

[EmDash](https://emdashcms.com) のサンドボックスで動く、お問い合わせフォームのプラグインです。**メールで届け、サイトには何も保存しません。**

[English README](./README.md)

名前・メールアドレス・本文は、データベースに保存しません。残すのは送信の記録（日時・フォーム・結果・文字数）だけで、90 日で消えます。

- **フォームを複数作れる**：それぞれ好きな URL に出せます（例：`/contact`、`/work/apply`）
- **項目は 11 種類**：1 行テキスト、複数行テキスト、メール、電話、URL、数値、日付、プルダウン、ラジオ、チェックボックス、同意のチェック（同意事項にはリンクなどの HTML が使えます）。入力チェックのプリセット付きで、ブラウザとサーバーの両方でチェックします
- **入力 → 確認 → 完了**の 3 画面
- **メールを編集できる**：管理者宛と、送り主への自動返信。`{{name}}` や `{{all_fields}}` で値を差し込めます
- **スパム対策**：Cloudflare Turnstile、わなの欄、送り主ごとの 1 時間あたりの上限（IP はハッシュにして数え、そのままは残しません）
- **管理画面は日本語・英語**：公開フォームも、フォームごとに日本語・英語を選べます

メールが送れなかったときは何も保存せず、送り主に「送れなかった」と伝えます。

## 入れ方

1. **サイトのメール送信を設定する**（管理画面の Settings → Email。SMTP など）。このプラグインは、その設定でメールを送ります。
2. **Cloudflare Turnstile の鍵を作る**（Cloudflare のダッシュボード → Turnstile → ウィジェットを追加）。
3. **登録所からプラグインを入れて、許可する**（メールの送信、`challenges.cloudflare.com` への確認、フォーム用の公開の窓口）。
4. **サイトにフォームのページを足す**。パッケージを 1 つ入れて、設定に 1 行足すだけです。

   ```sh
   npm install emdash-contact-mail
   ```

   ```js
   // astro.config.mjs
   import contactMail from "emdash-contact-mail/astro";

   integrations: [emdash({ /* … */ }), contactMail({ layout: "./src/layouts/Base.astro" })],
   ```

   サンドボックスのプラグインはページを足せないため、この小さな Astro のインテグレーションが足します。
   - `layout` は省略できます。指定したレイアウトには `title`・`description`・`lang` が渡るので、`<slot />` を描いてください。
   - プラグインの ID は自動で見つけます。
   - 同じ URL にほかのページがあっても、フォームが優先されます。
   - 見た目は `--cm-*` の CSS 変数で変えられます。
5. 管理画面のサイドメニュー **Contact Mail → Settings** で、送信先と Turnstile の 2 つの鍵を入れる。
6. **Contact Mail → Forms** で、最初のフォーム（`/contact`）を調整して、ページを開く。

Settings の「設定の状態」がすべて ✅ になれば、準備完了です。

### 登録所を使わずに入れる

```sh
npm install emdash-contact-mail
```

```js
// astro.config.mjs
import contactMail from "emdash-contact-mail";            // プラグイン本体
import contactMailPages from "emdash-contact-mail/astro"; // フォームのページ

integrations: [
	emdash({ sandboxed: [contactMail], sandboxRunner: "@emdash-cms/sandbox-workerd/sandbox" }),
	contactMailPages({ layout: "./src/layouts/Base.astro" }),
],
```

### 自分のページに置く

インテグレーションを足さずに、フォームの部品だけを使うこともできます。

```astro
---
import ContactMailForm from "emdash-contact-mail/astro/ContactMailForm.astro";
import { loadContactForm } from "emdash-contact-mail/astro/runtime";
const loaded = await loadContactForm(Astro.locals, Astro.url, "/contact");
---
{loaded && <ContactMailForm config={loaded.config} api={loaded.api} />}
```

## よくある質問

**メールに返信するには？**
管理者宛メールの返信先（Reply-To）は、初期設定でフォームの「メールアドレス」項目になります。届いたメールの「返信」を押すと、送信者に返信できます。
返信先にする項目は、「フォーム → 管理者宛メール」の「返信先（Reply-To）にする項目」で変えられます。
メールアドレス項目がないフォームでは、返信先を設定できません。「項目」タブでメールアドレス項目を足してください。

**何か保存されますか？**
送信の記録（日時・フォーム名・結果・失敗の理由・入力の文字数）だけです。90 日で消えます。送信回数の上限のため、送り主の IP を、サイトごとのソルト付きでハッシュにした値を、2 日ほど残します。

**メールが送れなかったときは？**
何も保存しません。送り主には、時間をおいて送り直すようにエラーを出し、送信記録に失敗を残します。7 日以内の直近 10 件のうち 3 件以上が失敗したとき、または最新 3 件がすべて失敗したときは、送信記録とダッシュボードのウィジェットに警告を出します（スパム用のわなと送信回数の上限は数えません）。警告は既存の送信記録から計算するだけで、新しいデータは保存しません。

**自動返信を悪用されませんか？**
自動返信は、フォームに入力されたアドレスに送るため、他人のアドレスを入れられることがあります。Turnstile と回数の上限がかかりますが、本文に自由入力の項目を入れないことをおすすめします。

**プラグイン一覧の「Plugin pages」ボタンでエラーになる。**
EmDash 1.6 の不具合で、このボタンはページ名なしでプラグインを開きます。サイドメニューの Contact Mail から開いてください。

**ブラウザの「戻る」で、フォームの画面から出てしまう。**
Block Kit で作った管理画面は、画面を移っても URL が変わりません。各画面の上にある戻るボタンを使ってください。

## セキュリティ

脆弱性は、公開の Issue ではなく endbear.dev@gmail.com に連絡してください。

## 開発

```sh
npm install
npm run validate
npm run typecheck
npm run test     # EmDash の本番と同じサンドボックスで動かして確かめる
npm run build
```

文言は `src/i18n.ts`（言語ごとの辞書）にあります。言語を足すときは、同じキーの辞書を足して `LANGS` に加えます。

## 公開

プラグイン本体は EmDash の登録所に、Astro のインテグレーションは npm に公開します（同じパッケージ）。

```sh
npm run registry:login -- あなたのハンドル
npm run registry:publish   # EmDash の登録所
npm publish                # npm（emdash-contact-mail）
```

公開のたびに `package.json` の `version` を上げます。`capabilities`・`allowedHosts`・`storage` を変えたときは必ず上げてください。

## ライセンス

MIT
