# Antigravity Context HUD

[English](docs/README_EN.md)

Antigravity 2.xの左サイドバー下部(設定ボタンの上)に、現在開いている会話のコンテキストウィンドウ使用率・キャッシュ効率・直近ステップ推移を常時表示するModです。
ローカルの`transcript.jsonl`とローカルRPCを直接参照して表示するため、モデルのQuotaは一切消費しません。

- ダウンロード: [antigravity-context-hud-main.zip](https://github.com/Feldschlacht/antigravity-context-hud/archive/refs/heads/main.zip)

| 通常表示 | 折り畳み時 |
| :---: | :---: |
| ![通常表示](docs/images/preview.png) | ![折り畳み時](docs/images/collapsed.png) |

## 仕様
- **折り畳み時**:
  - 使用率(%)・最終応答からの経過時間(5分以上は黄色強調)、200k/350kトークン目盛り付きのプログレスバーを表示します。自動圧縮発生時は圧縮回数バッジも表示。
  - ホバーツールチップでトークン数・最新キャッシュ率・短縮モデル名を確認できます。
  - クリックで詳細パネルを展開します。
- **展開時**:
  - **使用率(%) + プログレスバー**: 実測入力トークン数(`input_tokens + cache_read_tokens`)をもとに小数第1位まで表示します(整数時は`.0`省略)。
  - **コピーボタン**: 現在のコンテキスト要約をクリップボードへコピーできます。
  - **キャッシュ効率行**: 最新キャッシュ率・累計キャッシュ率・最終応答からの経過時間を表示します。
  - **コンテキスト内訳バー**: 4区分実測(`システム`/`ルール・スキル`/`ツール・MCP`/`会話`)のカラー積み上げバーを表示します。各区間のホバーツールチップで詳細を確認できます。
  - **自動圧縮履歴**: 自動圧縮(`CHECKPOINT`)が1回以上発生した場合、履歴を表示します。
  - **直近ステップ一覧**: 最大30件の応答ステップをターン別に降順表示します。各ターン群の下端にターン開始時刻・前ターンからの経過時間(5分以上は黄色強調)を配置します。各行にはキャッシュヒット分(緑)＋新規計算分(オレンジ)の2色バーを表示します。
  - 新しい会話画面など、会話IDが確定していない画面では自動で非表示になります。
- **多言語対応**:
  - Antigravityの表示言語に合わせて日本語/英語を自動で切り替えます。

## 使い方
- **インストール**: ZIPを展開し、`install.bat`を実行してAntigravityを再起動します。
- **アンインストール**: `uninstall.bat`を実行します。
- Node.jsが未導入の環境でも、インストール済みの`Antigravity.exe`をランタイムとして自動利用するため追加導入は不要です。

## 注意事項
- 公式アップデートが適用されると`app.asar`が上書きされ、Modが外れます。その際は再度`install.bat`を実行してください。
- 公式アップデート後のMod再適用を自動化したい場合は、兄弟プロジェクトの[antigravity-mod-watcher](https://github.com/Feldschlacht/antigravity-mod-watcher)を利用する、もしくはAntigravity自身にタスク作成を相談して環境に合わせた常駐監視を組むことをおすすめします。
- Antigravity日本語化Mod(`antigravity-ja`)やクォータHUD([antigravity-quota-hud](https://github.com/Feldschlacht/antigravity-quota-hud))との共存に対応しています。
  - Modウォッチャーを使わず個別に導入する場合もそのまま併用できます。
  - ただし日本語化Modと併用する場合は、日本語化Modよりも後に本Modを導入することを推奨します(日本語化Mod側は、本Modとの共存を想定していないため)。

## 謝辞
Electronの`app.asar`への安全なパッチ手法について、kimura様によるAntigravity日本語化Modの解説記事から知見をいただきました。感謝申し上げます。
- 参考: https://note.com/cozy_auklet6005/n/n31d619524bcc
