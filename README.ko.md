<div align="center">

<img src="docs/images/logo.png" width="120" alt="Desk Dream">

# Desk Dream

**데스크톱을 캔버스로 · Turn Your Desktop into a Canvas**

Windows 데스크톱 꾸미기 스위트: 런처, Dock, 데스크톱 펜스, 위젯, 배경화면, 데스크톱 펫, 다이내믹 아일랜드 — 모두 데스크톱 레이어에 마운트되어 부팅 즉시 사용 가능합니다.

[![Version](https://img.shields.io/badge/version-1.1.16-6366f1)](https://github.com/DeskDream/DeskDream/releases)
[![Electron](https://img.shields.io/badge/Electron-45-47848f)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61dafb)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6)](https://www.typescriptlang.org/)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0078d4)](https://github.com/DeskDream/DeskDream/releases)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[공식 사이트](https://www.deskdream.cv/) · [다운로드](https://github.com/DeskDream/DeskDream/releases/latest) · [문서](https://www.deskdream.cv/docs) · [플러그인 개발](https://www.deskdream.cv/plugin) · [포럼](https://www.zjp.cc/)**

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [English](README.en.md) · [日本語](README.ja.md) · **한국어**

<img src="docs/images/shot-hero.png" width="860" alt="Desk Dream 데스크톱 전경">

*다이내믹 아일랜드 + 음력 달력/날씨 보드 + 글래스 Dock + Live2D 펫을 한 화면에*

<br>

| Dock | 다이내믹 아일랜드 | 데스크톱 보드 |
| --- | --- | --- |
| <img src="docs/images/shot-dock.png" width="280"> | <img src="docs/images/shot-island.png" width="280"> | <img src="docs/images/shot-board.png" width="280"> |

| 런처 (16 검색 엔진) | Live2D 펫 "멍멍" | 스마트 배경화면 엔진 |
| --- | --- | --- |
| <img src="docs/images/shot-launcher.png" width="280"> | <img src="docs/images/shot-pet.png" width="280"> | <img src="docs/images/shot-wallpaper.png" width="280"> |

</div>

> 설계 목표: **확장 가능 · 개발 용이 · 기능 완비 · 경량**. 기능 추가의 권장 경로는 "페이지 하나 / 패키지 하나 추가"이지, 윈도우 오케스트레이션을 뜯어고치는 것이 아닙니다.

## ✨ 기능

| 모듈 | 설명 |
| --- | --- |
| 런처 | `Alt + Space` 전체 화면 앱 패널 — 앱 / 웹페이지 / 폴더, 검색, 방향키 조작 지원 |
| Dock | 화면 하단 앱 바: 고정 목록, 실행 상태 초록 점, 드래그 정렬, 길게 눌러 제거 |
| 데스크톱 펜스 | Fences 스타일의 데스크톱 파일 정리 존. 배경화면 위·아이콘 아래에 마운트, 그리드와 잠금 지원 |
| 위젯 | 달력 (음력 / 법정 공휴일·대체 공휴일 / 알림), 메모, 날씨 (7일 + 시간별 + 대기질), 시스템 모니터, 카운트다운, 스펙트럼, 할 일, 클립보드, 알림 센터, 스마트 검색 (16 엔진 / 접두사 단축 / 기록 / 통합 번역, 설정 패널에서 기본 엔진·토글 변경 가능); **카드 더블클릭(또는 미니 카드 클릭)으로 상세 펼치기, 우클릭/톱니 호버로 설정**: 황력(Almanac) / 24시간 날씨 / 할 일 전체 관리 |
| 배경화면 | 정적 / 동영상 / 동적 3종, 배경화면 패키지 프로토콜 (`wallpaper.json`), 시스템 배경화면 자동 복원 |
| 데스크톱 펫 | Live2D / 이미지 / MMD 모델, 4가지 형태: 전신 세워진 그림, 미니 팔로워, 플로팅 볼, 엣지 펜던트 |
| 다이내믹 아일랜드 | 상단 캡슐: 시계, 시스템 모니터, 미디어 컨트롤, 알림 푸시, 볼륨 OSD, 전체 화면 시 자동 물러남 |
| 컨트롤 센터 | 마스터 스위치, 외관 테마, 단축키 녹음, 시스템 통합, 앱 스토어 (위젯 / 펫 / 배경화면) |

UI 언어: **简体中文 · 繁體中文 · English · 日本語 · 한국어**

## 🛠 기술 스택

Electron 45 · React 18 · TypeScript · Vite (electron-vite) · koffi (Win32 FFI) · electron-builder

## 🚀 시작하기

필요 환경: Windows 10/11, Node.js 22+.

```bash
npm install
npm run dev
```

> 환경에 `ELECTRON_RUN_AS_NODE=1` 이 주입되어 있으면 Electron 이 순수 Node 로 실행되어 `electron.app undefined` 오류가 납니다. 그럴 땐:
> `env -u ELECTRON_RUN_AS_NODE npm run dev`

## 📦 자주 쓰는 명령어

| 명령어 | 용도 |
| --- | --- |
| `npm run dev` | 개발 모드 (메인 + preload + 렌더러 핫 리로드) |
| `npm run typecheck` | 메인 / 렌더러 두 tsconfig 타입 체크 |
| `npm run lint` | ESLint |
| `npm run check:ipc` | IPC 계약 검증: 채널·preload 구현·`index.d.ts` 삼자 일치 |
| `npm test` | Vitest 단위 테스트 |
| `npm run verify` | 위 4 항목 한 번에 실행 (커밋 전 권장) |
| `npm run build` | 프로덕션 빌드 → `out/` |
| `npm run pack` | 포터블 빌드 → `release/win-unpacked/` |
| `npm run dist` | NSIS 설치 프로그램 생성 |

## 🗂 디렉터리 구조

```
src/
  main/       메인 프로세스: 윈도우 오케스트레이션, 데스크톱 레이어, Dock, 펜스, 위젯, 배경화면, 펫, 아일랜드
  preload/    contextBridge API (구현 + index.d.ts 선언)
  renderer/   React 렌더러, ?page= 로 독립 윈도우 페이지 분기
  shared/     메인/렌더러 공유 순수 로직과 타입 (IPC, 레이아웃, 호버 중재, 위젯 메타데이터)
resources/    번들 배경화면 패키지와 펫 모델
scripts/      아이콘 / 배경화면 생성, IPC 검증
tests/        Vitest 단위 테스트
docs/         개발 문서
```

각 윈도우는 자기 페이지만 로드합니다: `src/renderer/src/main.tsx` 가 `?page=` 로 동적 import 하며, 페이지 목록은 그 파일 상단의 `PAGES` 를 참조하세요.

## 🧩 플러그인 생태계

플러그인은 두 형태입니다: **선언형 패키지** (순수 JSON, 호스트가 렌더링, 코드 실행 없음 — 위젯 / 아일랜드 패널 / 펜스 스킨 / Dock 스킨용) 과 **샌드박스 코드 플러그인** (HTML / JS 가 샌드박스 webview 에서 실행되며 `dd.*` 브리지 API 로 권한별 기능 획득).

- 패키지 표준과 검증 규칙: [docs/PLUGIN_PACKAGE.md](docs/PLUGIN_PACKAGE.md)
- 공식 샌드박스 예제 (테마 따라가기 / 저장소 / 알림 / 외부 열기): [examples/plugins/sample-live](examples/plugins/sample-live)
- 온라인 플러그인 가이드: https://www.deskdream.cv/plugin
- 서명 도구: `node scripts/sign-plugin.mjs` (genkeys / sign / verify)

## 📖 문서

- 개발 가이드: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)
- UI 테마 미리보기: [design/launcher-themes.html](design/launcher-themes.html)
- 온라인 문서: https://www.deskdream.cv/docs

## 📋 패키징 노트

- 런타임 의존은 `koffi` 하나뿐 (메인 프로세스가 FFI 로 Win32 호출); React / Pixi / three 등 프런트엔드 의존은 Vite 가 `out/` 에 번들하고 `devDependencies` 에 두어 electron-builder 의 이중 패키징을 회피.
- `electronLanguages` 는 `zh-CN` / `en-US` 만 유지하여 설치 폴더가 50 개 넘는 언어팩을 더 이상 포함하지 않음.
- 빌드 산출물에는 `docs/`, `design/`, `tests/` 가 포함되지 않음.

## License

MIT
