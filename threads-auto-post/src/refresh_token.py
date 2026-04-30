"""
Threads アクセストークンを更新するスクリプト。
長期トークンは60日で期限切れになるため、50日ごとに実行してください。

使い方:
  THREADS_ACCESS_TOKEN=<現在のトークン> python src/refresh_token.py
"""

import os
import requests
from datetime import datetime


def refresh_threads_token(current_token: str) -> str:
    res = requests.get(
        "https://graph.threads.net/refresh_access_token",
        params={
            "grant_type": "th_refresh_token",
            "access_token": current_token,
        },
        timeout=30,
    )
    res.raise_for_status()
    data = res.json()
    return data["access_token"]


def main():
    current_token = os.environ.get("THREADS_ACCESS_TOKEN")
    if not current_token:
        print("エラー: 環境変数 THREADS_ACCESS_TOKEN が設定されていません")
        return

    print("トークンを更新中...")
    new_token = refresh_threads_token(current_token)

    print("\n✅ 新しいアクセストークン:")
    print(new_token)
    print(f"\n更新日時: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    print("\n⚠️  GitHubリポジトリの Secrets > THREADS_ACCESS_TOKEN をこの値に更新してください")


if __name__ == "__main__":
    main()
