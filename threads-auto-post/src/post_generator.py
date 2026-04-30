import os
import time
import anthropic
import requests
from datetime import datetime

THEMES = {
    0: {
        "name": "モリンガの栄養・効能",
        "instruction": "モリンガが持つ驚くべき栄養価（鉄分・ビタミン・アミノ酸など）や具体的な健康効果について、数字や比較を使いながら発信してください。",
    },
    1: {
        "name": "農家の裏話・栽培現場",
        "instruction": "天草・合志市の農場での栽培の様子、農家ならではのこだわり、農薬不使用の理由など、生産者視点の話を親しみやすく伝えてください。",
    },
    2: {
        "name": "商品紹介",
        "instruction": "モリンガGABA（機能性表示食品）、モリンガ茶、モリンガパウダー、モリンガオイルのいずれか1つを選んで詳しく紹介してください。商品ページURLを含めること: https://amakusa-moringa.com/",
    },
    3: {
        "name": "レシピ・使い方",
        "instruction": "モリンガパウダーやモリンガ茶を日常に取り入れる簡単なレシピや活用方法を1つ具体的に紹介してください。",
    },
    4: {
        "name": "よくある質問・お客様の声",
        "instruction": "「副作用は？」「妊娠中でも飲める？」「味は？」など、よくある質問に回答するか、お客様が喜びそうな情報を親しみやすく伝えてください。",
    },
    5: {
        "name": "天草・熊本の風土",
        "instruction": "天草の豊かな自然環境、熊本の農業の魅力、モリンガが育つ環境の素晴らしさについて、写真で見たくなるような描写で伝えてください。",
    },
    6: {
        "name": "HP誘導・まとめ",
        "instruction": "週のまとめとして、モリンガの魅力を凝縮して伝え、HPへの誘導を自然に促してください。必ずURL https://amakusa-moringa.com/ を含めること。",
    },
}

SYSTEM_PROMPT = """あなたは天草モリンガファームの公式SNS担当者です。

【ブランド情報】
- 2006年から熊本・天草でモリンガを栽培する生産農家直営ブランド
- 農薬・化学肥料不使用、国産にこだわった安全なモリンガ製品
- 商品ラインナップ：モリンガGABA（機能性表示食品）、モリンガ茶、モリンガパウダー、モリンガオイル、モリンガの種
- ターゲット：健康・美容・安全性を重視する30〜60代の方

【トーン】
- 親しみやすく、信頼感がある
- 農家として誠実・正直な言葉を使う
- 押しつけがましくなく、自然に興味を持ってもらう
- 体験談や具体的な数字を交えて説得力を出す"""

def generate_post(day_of_week: int | None = None) -> str:
    if day_of_week is None:
        day_of_week = datetime.now().weekday()

    theme = THEMES[day_of_week]
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

    user_prompt = f"""今日のテーマ：【{theme["name"]}】

{theme["instruction"]}

【投稿ルール】
- Threadsらしい自然な日本語
- 400文字以内（短くてOK）
- 改行を活用して読みやすく
- 絵文字を3〜5個使用
- ハッシュタグを末尾に3〜5個（#モリンガ #天草モリンガ #国産モリンガ #健康食品 などから選択）
- 本文とハッシュタグの間は1行空ける

投稿文のみを出力してください。説明や前置きは不要です。"""

    message = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=1024,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": user_prompt}],
    )
    return message.content[0].text.strip()


def post_to_threads(text: str) -> dict:
    user_id = os.environ["THREADS_USER_ID"]
    access_token = os.environ["THREADS_ACCESS_TOKEN"]
    base_url = "https://graph.threads.net/v1.0"

    # Step 1: コンテナ作成
    create_res = requests.post(
        f"{base_url}/{user_id}/threads",
        params={
            "media_type": "TEXT",
            "text": text,
            "access_token": access_token,
        },
        timeout=30,
    )
    create_res.raise_for_status()
    creation_id = create_res.json()["id"]

    # Step 2: 30秒待機（Threads API の推奨）
    time.sleep(30)

    # Step 3: 公開
    publish_res = requests.post(
        f"{base_url}/{user_id}/threads_publish",
        params={
            "creation_id": creation_id,
            "access_token": access_token,
        },
        timeout=30,
    )
    publish_res.raise_for_status()
    return publish_res.json()


def main():
    print(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] 投稿処理を開始します")

    day = datetime.now().weekday()
    theme_name = THEMES[day]["name"]
    print(f"今日のテーマ: {theme_name}")

    print("Claude APIで投稿文を生成中...")
    post_text = generate_post(day)
    print(f"\n--- 生成された投稿文 ---\n{post_text}\n{'─' * 30}")

    print("Threadsに投稿中...")
    result = post_to_threads(post_text)
    print(f"投稿完了！ ID: {result.get('id', '不明')}")


if __name__ == "__main__":
    main()
