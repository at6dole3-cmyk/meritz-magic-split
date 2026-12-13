# 메리츠 매직스플릿 · 메리츠증권 미국주식 차수 자동매매 대시보드

미국 주식·ETF 를 차수(1~50차)로 나눠 사고, 차수마다 **수수료를 반영한 목표가**에서 개별 익절하는
매직스플릿 대시보드입니다. 실제 주문은 비공개 엔진 저장소(`meritz-magic-split-engine`)의
GitHub Actions 가 메리츠증권 Open API 로 냅니다.

- 웹앱(공개): <https://at6dole3-cmyk.github.io/meritz-magic-split/>
- 엔진(비공개): `at6dole3-cmyk/meritz-magic-split-engine`

## 이 앱이 하는 일

- 1~50차 매트릭스 — 셀의 숫자는 **수수료를 뺀 실수령 수익률**
- 차수별 매수 트리거(직전 차수 체결가 대비 / 1차 기준가 누적)와 익절 목표가
- 매매 진행 게이지 · 체결 로그 · 수동 체결 입력(`+ 체결 내역 입력`)
- 설정(수수료·차수·A/M 모드)을 비공개 저장소의 `config/settings.json` 에 저장
- GitHub Issue 체결 알림(하루 1개 이슈 + 체결마다 댓글 → 알림 메일)

## 안전 — 메리츠는 모의계좌가 없습니다

메리츠증권 Open API 공식 FAQ: 모의투자 환경이 없고, 앱키에 묶인 계좌가 곧 실계좌입니다.
그래서 이 앱과 엔진은 **주문 없이 기록만 남기는 `DRY_RUN` 을 기본값**으로 두고,
실주문은 비공개 저장소 Variables 세 가지가 모두 갖춰져야만 나갑니다.

`DRY_RUN=false` · `REAL_TRADING_ENABLED=true` · `MAX_CAPITAL_USD`(운용 상한)

이 웹사이트에는 메리츠 앱키가 없습니다. 키는 엔진 저장소 Secrets 에만 있습니다.

## GitHub 연결

설정 → GitHub 연결에 Fine-grained PAT 를 넣으면(이 브라우저에만 저장) 엔진 저장소의
`config/settings.json`·`state/positions.json` 을 읽고 씁니다. PAT 권한은 대상 저장소의
**Contents: RW**, **Actions: RW** 입니다.

## 한투 매직스플릿과의 차이

계좌·저장소·상태가 모두 분리되어 있고, 색도 다릅니다(한투 보라 / 메리츠 크림슨).
두 앱을 동시에 열어 두어도 어느 쪽인지 헷갈리지 않게 만들었습니다.
