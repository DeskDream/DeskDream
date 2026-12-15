<div align="center">

<img src="docs/images/logo.png" width="120" alt="Desk Dream">

# Desk Dream

**デスクトップをキャンバスに · Turn Your Desktop into a Canvas**

Windows デスクトップ美化スイート：ランチャー、Dock、デスクトップフェンス、ウィジェット、壁紙、デスクトップペット、ダイナミックアイランド——すべてデスクトップ層にマウントされ、起動時からすぐ使えます。

[![Version](https://img.shields.io/badge/version-1.1.16-6366f1)](https://github.com/DeskDream/DeskDream/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848f)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4)](https://github.com/DeskDream/DeskDream/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[公式サイト](https://www.deskdream.cv/) · [ダウンロード](https://github.com/DeskDream/DeskDream/releases/latest) · [ドキュメント](https://www.deskdream.cv/docs) · [プラグイン開発](https://www.deskdream.cv/plugin) · [フォーラム](https://www.zjp.cc/)**

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md) · **日本語** · [한국어](README.ko.md)

<img src="docs/images/shot-hero.png" width="860" alt="Desk Dream デスクトップ全景">

*ダイナミックアイランド + 旧暦カレンダー/天気ボード + ガラス風 Dock + Live2D ペットを一画面に*

<br>

| Dock | ダイナミックアイランド | デスクトップボード |
| --- | --- | --- |
| <img src="docs/images/shot-dock.png" width="280"> | <img src="docs/images/shot-island.png" width="280"> | <img src="docs/images/shot-board.png" width="280"> |

| ランチャー（16 検索エンジン） | Live2D ペット「萌萌」 | スマート壁紙エンジン |
| --- | --- | --- |
| <img src="docs/images/shot-launcher.png" width="280"> | <img src="docs/images/shot-pet.png" width="280"> | <img src="docs/images/shot-wallpaper.png" width="280"> |

</div>

> 設計目標：**拡張しやすく、開発しやすく、機能は充実、そして軽量**。機能追加の推奨アプローチは「ページを 1 枚 / パッケージを 1 つ追加する」ことであり、ウィンドウ編成の作り直しではありません。

## ✨ 機能

| モジュール | 説明 |
| --- | --- |
| ランチャー | `Alt + Space` の全画面アプリパネル。アプリ / Web ページ / フォルダ、検索、方向キー操作に対応 |
| Dock | 画面下部のアプリバー。ピン留めリスト、実行状態の緑ドット、ドラッグで並べ替え、長押しで削除 |
| デスクトップフェンス | Fences 風のデスクトップファイル整理ゾーン。壁紙の上・アイコンの下にマウントし、グリッドとロックに対応 |
| ウィジェット | カレンダー（旧暦 / 祝日・振替休日 / リマインダー）、メモ、天気（7 日 + 時間別 + 大気質量）、システムモニター、カウントダウン、スペクトラム、ToDo、クリップボード、通知センター、スマート検索（16 エンジン / プレフィックスショートカット / 履歴 / 統合翻訳、設定パネルで既定エンジンやオン・オフを変更可）；**カードをダブルクリック（またはミニカードをクリック）で詳細展開、右クリック / 歯車ホバーで設定**：黄暦 / 24 時間天気 / ToDo 全管理 |
| 壁紙 | 静止画 / 動画 / 動的の 3 種、壁紙パッケージプロトコル（`wallpaper.json`）、システム壁紙の自動復元 |
| デスクトップペット | Live2D / 画像 / MMD モデル。4 形態：デスクトップ全身立ち絵、ミニフォロワー、フローティングボール、エッジペンダント |
| ダイナミックアイランド | 上部カプセル：時計、システムモニター、メディアコントロール、通知プッシュ、音量 OSD、全画面時は自動退避 |
| コントロールセンター | マスター切替、外観テーマ、ショートカット録画、システム統合、アプリストア（ウィジェット / ペット / 壁紙） |

UI 言語：**简体中文 · 繁體中文 · English · 日本語 · 한국어**

## 🛠 技術スタック

Electron 45 · React 18 · TypeScript · Vite (electron-vite) · koffi（Win32 FFI）· electron-builder

## 🚀 はじめに

必要環境：Windows 10/11、Node.js 22+。

```bash
npm install
npm run dev
```

> 環境によって `ELECTRON_RUN_AS_NODE=1` が注入されている場合、Electron は純 Node として起動し `electron.app undefined` エラーが出ます。その場合は：
> `env -u ELECTRON_RUN_AS_NODE npm run dev`

## 📦 よく使うコマンド

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発モード（メイン + preload + レンダラー熱更新） |
| `npm run typecheck` | メイン / レンダラー両方の tsconfig 型チェック |
| `npm run lint` | ESLint |
| `npm run check:ipc` | IPC 契約検証：チャネル、preload 実装、`index.d.ts` の三者整合 |
| `npm test` | Vitest 単体テスト |
| `npm run verify` | 上記 4 項目を一括実行（コミット前に推奨） |
| `npm run build` | 本番ビルド → `out/` |
| `npm run pack` | ポータブルビルド → `release/win-unpacked/` |
| `npm run dist` | NSIS インストーラーを生成 |

## 🗂 ディレクトリ構成

```
src/
  main/       メインプロセス：ウィンドウ編成、デスクトップ層、Dock、フェンス、ウィジェット、壁紙、ペット、アイランド
  preload/    contextBridge API（実装 + index.d.ts 宣言）
  renderer/   React レンダラー。?page= で独立ウィンドウページに分岐
  shared/     メイン/レンダラー共有の純粋ロジックと型（IPC、レイアウト、ホバー仲裁、ウィジェットメタデータ）
resources/    同梱壁紙パッケージとペットモデル
scripts/      アイコン / 壁紙生成、IPC 検証
tests/        Vitest 単体テスト
docs/         開発ドキュメント
```

各ウィンドウは自分のページだけを読み込みます：`src/renderer/src/main.tsx` が `?page=` で動的 import し、ページ一覧は同ファイル先頭の `PAGES` を参照。

## 🧩 プラグインエコシステム

プラグインには 2 形態あります：**宣言型パッケージ**（純 JSON、ホストが描画、コード実行なし——ウィジェット / アイランドパネル / フェンススキン / Dock スキン向け）と**サンドボックス型コードプラグイン**（HTML / JS がサンドボックス webview で動作し、`dd.*` ブリッジ API で権限ごとに能力を申請）。

- パッケージ標準と検証ルール：[docs/PLUGIN_PACKAGE.md](docs/PLUGIN_PACKAGE.md)
- 公式サンドボックス例（テーマ追従 / ストレージ / 通知 / 外部オープン）：[examples/plugins/sample-live](examples/plugins/sample-live)
- オンラインプラグインガイド：https://www.deskdream.cv/plugin
- 署名ツール：`node scripts/sign-plugin.mjs`（genkeys / sign / verify）

## 📖 ドキュメント

- 開発ガイド：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- UI テーマプレビュー：[design/launcher-themes.html](design/launcher-themes.html)
- オンラインドキュメント：https://www.deskdream.cv/docs

## 📋 パッケージングノート

- ランタイム依存は `koffi` のみ（メインプロセスが FFI 経由で Win32 を呼び出し）；React / Pixi / three などのフロントエンド依存は Vite が `out/` にバンドルし、`devDependencies` に置いて electron-builder の二重パッケージを回避。
- `electronLanguages` は `zh-CN` / `en-US` のみを保持し、インストールフォルダに 50 以上の言語パックを含めない。
- ビルド成果物に `docs/`、`design/`、`tests/` は含まれません。

## License

MIT
