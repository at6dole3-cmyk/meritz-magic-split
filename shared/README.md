# magic-split-shared — 네 대시보드의 공통 화면

매직스플릿 대시보드 4개 앱은 **한 벌의 템플릿**으로 만들어진다.
브랜드(증권사 색·로고·이름)와 시장(국내/미국)만 다르고, 화면·기능은 같다.

| 앱 | 저장소 | 브랜드 | 시장 | 템플릿 |
|---|---|---|---|---|
| 메리츠 국내 | `meritz-kr-magic-split` | 메리츠 레드 `#dc2626` | 국내 KR (원·5원 호가) | `templates/kr.template.html` |
| 키움 국내 | `kiwoom-kr-magic-split` | 키움 퍼플 `#6d28d9` | 국내 KR | `templates/kr.template.html` |
| 메리츠 미국 | `meritz-magic-split` | 메리츠 레드 `#dc2626` | 미국 US ($) | `templates/us.template.html` |
| 한투 미국 | `kis-magic-split` | 한투 블루 `#0284c7` | 미국 US ($) | `templates/us.template.html` |

이 폴더가 **정본**이다(공개 저장소 `meritz-kr-magic-split/shared/`). 네 앱의
`index.html`·`manifest.webmanifest`·`assets/favicon.svg`·아이콘 PNG 는 손으로 고치지 않고
`sync_dashboards.py` 가 만든다. 각 파일 첫 줄에 빌드 표식이 남는다.

```html
<!-- magic-split-shared:sha=83b55f093d app=kiwoom-kr -->
```

## 고칠 때

1. **화면·기능** — `templates/kr.template.html` 또는 `templates/us.template.html` 을 고친다.
   증권사 이름은 `{{BRAND_NAME}}`, 시장 이름은 `{{MARKET_NAME}}` 같은 자리표시로만 쓴다.
   (메리츠·키움·한투 같은 실제 이름을 템플릿에 직접 넣지 않는다.)
2. **브랜드(색·로고·이름·저장소)** — `brands.json` 만 고친다.
3. 네 앱을 다시 그린다.

```bash
python3 sync_dashboards.py --work-dir ..            # 렌더만
python3 sync_dashboards.py --work-dir .. --check    # 차이 확인(쓰지 않음)
python3 sync_dashboards.py --work-dir .. --push     # 커밋·푸시까지
python3 sync_dashboards.py --render-app kis-us --out ../kis-magic-split   # 한 앱만
```

## 자동 동기화

| 경로 | 언제 | 무엇을 |
|---|---|---|
| `.github/workflows/sync-dashboard.yml` (각 앱 저장소) | `shared/**` 푸시 · `repository_dispatch(sync-dashboard)` · 6시간마다 · 수동 | 이 저장소의 화면을 다시 그리고 바뀌면 커밋 |
| `.github/workflows/dispatch-shared.yml` (메리츠 저장소) | `shared/**` 푸시 · 수동 | 위 워크플로를 나머지 세 저장소에 `repository_dispatch` 로 알린다(선택: `SYNC_PAT`) |
| Pickle 스케줄 `🔄 매직스플릿 대시보드 동기화` | 30분마다 | 표식(sha)이 다른 앱을 찾아 다시 그리고 푸시 |

`index.html` 은 생성물이므로 **직접 고친 내용은 다음 동기화에서 덮인다.** 고칠 것은 이 폴더에서 고친다.

## 파일

| 파일 | 역할 |
|---|---|
| `brands.json` | 4개 앱의 브랜드·시장·저장소·워크플로 파일 이름 |
| `templates/kr.template.html` | 국내장 화면(메리츠 국내·키움 국내 공용) |
| `templates/us.template.html` | 미국장 화면(메리츠 미국·한투 미국 공용) |
| `sync_dashboards.py` | 렌더·아이콘·manifest·(선택) 커밋·푸시 |
| `make_templates.py` | 최초 1회 변환 도구(기존 index.html → 템플릿). 지금은 쓰지 않는다 |
| `workflows/` | 각 앱 저장소에 올릴 워크플로 파일(아래 설명) |
