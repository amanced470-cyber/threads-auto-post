# 天草モリンガファーム — Threads 自動投稿

毎日 09:00 に Claude API で投稿文を自動生成し、Threads に投稿します。

---

## セットアップ手順

### ① Threads アクセストークンを取得する

1. [Meta for Developers](https://developers.facebook.com/) にログイン
2. 「マイアプリ」→「アプリを作成」→ タイプ：**その他** → カテゴリ：**消費者**
3. 作成したアプリで「Threads API」を追加
4. 「Threads API」→「ユーザートークンの生成」から以下を取得：
   - **ユーザーID**（数字のID）
   - **長期アクセストークン**（60日有効）

---

### ② GitHub にリポジトリを作成する

1. [github.com](https://github.com) で新しいリポジトリを作成（例：`threads-auto-post`）
2. このフォルダの中身をそのままアップロード（または `git push`）

---

### ③ GitHub Secrets に認証情報を登録する

リポジトリの **Settings → Secrets and variables → Actions → New repository secret** で以下を追加：

| 名前 | 値 |
|------|----|
| `ANTHROPIC_API_KEY` | Anthropic の API キー |
| `THREADS_USER_ID` | Threads のユーザーID（数字） |
| `THREADS_ACCESS_TOKEN` | Threads の長期アクセストークン |

---

### ④ 動作確認（手動テスト）

1. GitHubリポジトリの **Actions** タブを開く
2. 「毎日スレッズ投稿」ワークフローを選択
3. 「Run workflow」ボタンで手動実行
4. ログを確認して投稿が成功しているか確認

---

## 投稿スケジュール（テーマローテーション）

| 曜日 | テーマ |
|------|--------|
| 月曜 | モリンガの栄養・効能 |
| 火曜 | 農家の裏話・栽培現場 |
| 水曜 | 商品紹介 |
| 木曜 | レシピ・使い方 |
| 金曜 | よくある質問・お客様の声 |
| 土曜 | 天草・熊本の風土 |
| 日曜 | HP誘導・まとめ |

---

## ⚠️ トークン更新（50日ごとに必要）

Threads のアクセストークンは **60日で期限切れ** になります。
50日ごとに以下を実行してトークンを更新してください：

```bash
THREADS_ACCESS_TOKEN=<現在のトークン> python src/refresh_token.py
```

出力された新しいトークンを GitHub Secrets の `THREADS_ACCESS_TOKEN` に更新してください。

---

## ファイル構成

```
threads-auto-post/
├── .github/
│   └── workflows/
│       └── daily_post.yml     # GitHub Actions（毎日09時実行）
├── src/
│   ├── post_generator.py      # 投稿生成・送信メインスクリプト
│   └── refresh_token.py       # トークン更新スクリプト
├── requirements.txt
└── README.md
```
