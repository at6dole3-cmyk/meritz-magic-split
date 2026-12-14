"""기존 대시보드 index.html 을 브랜드 변수 템플릿으로 바꾼다(1회 변환 도구).

`templates/kr.template.html` ← meritz-kr-magic-split/index.html
`templates/us.template.html` ← meritz-magic-split/index.html

변환 뒤에는 이 파일을 다시 돌릴 필요가 없다. 공통 UI 를 고칠 때는 템플릿을 고치고
`sync_dashboards.py` 로 네 앱을 다시 만든다.
"""
from __future__ import annotations

import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
WORK = HERE.parent

BRAND_CSS = """
  /* ── 증권사 브랜드 테마 (magic-split-shared 가 생성) ── */
  .topbar { border-bottom: 2px solid var(--brand); }
  .brand { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .brand-logo { display: inline-flex; width: 26px; height: 26px; align-items: center; justify-content: center; flex: 0 0 auto; }
  .brand-logo svg { width: 26px; height: 26px; display: block; }
  .brand-title { color: var(--brand-dark); }
  .brand-title .split-red { color: var(--brand); }
  .brand-market { font-size: 10.5px; font-weight: 800; letter-spacing: 0.02em; color: var(--brand);
    background: var(--brand-soft); border: 1px solid var(--brand-line); border-radius: 999px;
    padding: 2px 7px; white-space: nowrap; }
  .btn-order { border-color: var(--brand); color: var(--brand); }
  .ticker-bar { background: var(--brand-soft); border-bottom: 1px solid var(--brand-line); }
  .acct-tag { color: var(--brand); }
  .broker-switch { display: flex; gap: 6px; overflow-x: auto; padding: 7px 14px; background: #fff;
    border-bottom: 1px solid var(--brand-line); position: sticky; top: 0; z-index: 19; scrollbar-width: none; }
  .broker-switch::-webkit-scrollbar { display: none; }
  .broker-switch .bs-label { flex: 0 0 auto; font-size: 10px; font-weight: 800; color: var(--muted);
    display: flex; align-items: center; padding-right: 2px; letter-spacing: 0.04em; }
  .bs-item { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 5px; text-decoration: none;
    font-size: 11.5px; font-weight: 800; padding: 5px 10px; border-radius: 999px; border: 1.5px solid;
    background: #fff; line-height: 1; }
  .bs-item span { font-size: 9.5px; font-weight: 700; opacity: 0.75; }
  .bs-meritz { color: #dc2626; border-color: #fca5a5; }
  .bs-kiwoom { color: #6d28d9; border-color: #d8b4fe; }
  .bs-kis { color: #0284c7; border-color: #7dd3fc; }
  .bs-item.current { color: #fff !important; border-color: transparent !important; }
  .bs-item.current span { opacity: 0.9; }
  .bs-meritz.current { background: #dc2626; }
  .bs-kiwoom.current { background: #6d28d9; }
  .bs-kis.current { background: #0284c7; }
"""

BRAND_VARS = """
    --brand: {{PRIMARY}};
    --brand-dark: {{PRIMARY_DARK}};
    --brand-soft: {{BRAND_SOFT}};
    --brand-line: {{BRAND_LINE}};"""

HEADER_OLD = """    <div class="brand">
      <div class="brand-title" id="headerTitle">메리츠 <span class="split-red">스플릿</span></div>
    </div>"""
HEADER_NEW = """    <div class="brand">
      <span class="brand-logo" aria-hidden="true">{{LOGO_SVG}}</span>
      <div class="brand-title" id="headerTitle">{{BRAND_NAME}} <span class="split-red">스플릿</span></div>
      <span class="brand-market">{{MARKET_BADGE}}</span>
    </div>"""


def convert(src: pathlib.Path, dst: pathlib.Path, template_kind: str) -> None:
    t = src.read_text(encoding="utf-8")
    original = t

    def rep(old: str, new: str, why: str = "") -> None:
        nonlocal t
        if old not in t:
            raise SystemExit(f"[{template_kind}] 못 찾음: {why or old[:60]}")
        t = t.replace(old, new)

    # -- head -------------------------------------------------------------
    rep("<title>메리츠 스플릿 · 차수 자동매매</title>",
        "<title>{{PAGE_TITLE}} · 차수 자동매매</title>", "title")
    rep('<meta name="description" content="메리츠증권 미국주식 차수 분할매매 대시보드. QQQ · SOXX · SPY · SCHD · MAGS 차수 현황 및 잔고 정보.">',
        '<meta name="description" content="{{DESCRIPTION}}">', "description")
    import re as _re
    t = _re.sub(r'<meta name="theme-color" content="#[0-9a-fA-F]{6}">',
                '<meta name="theme-color" content="{{PRIMARY}}">', t, count=1)
    if 'content="{{PRIMARY}}"' not in t:
        raise SystemExit(f"[{template_kind}] theme-color 못 찾음")
    rep('<meta name="apple-mobile-web-app-title" content="메리츠 스플릿">',
        '<meta name="apple-mobile-web-app-title" content="{{SHORT_NAME}}">', "apple title")

    # -- :root 색 ----------------------------------------------------------
    for key, placeholder in (("--bg", "BG"), ("--bg-soft", "BG_SOFT"), ("--line", "LINE"),
                             ("--blue", "PRIMARY")):
        import re
        pattern = re.compile(rf"(\n    {re.escape(key)}: )#[0-9a-fA-F]{{6}}(;)")
        if not pattern.search(t):
            raise SystemExit(f"[{template_kind}] :root 변수 없음: {key}")
        t = pattern.sub(rf"\g<1>{{{{{placeholder}}}}}\g<2>", t, count=1)
    rep("    --nav-h: 58px;\n  }", "    --nav-h: 58px;" + BRAND_VARS + "\n  }", "root vars")

    # -- 브랜드 CSS --------------------------------------------------------
    rep("</style>", BRAND_CSS + "</style>", "style end")

    # -- 헤더 + 스위처 -----------------------------------------------------
    rep(HEADER_OLD, HEADER_NEW, "header brand")
    rep("  </header>\n", "  </header>\n\n  {{SWITCHER}}\n", "switcher slot")

    # -- 증권사 이름 -------------------------------------------------------
    rep('<span>📢 <strong>메리츠</strong> 미국주식 스플릿',
        '<span>📢 <strong>{{BRAND_NAME}}</strong> {{MARKET_NAME}} 스플릿', "ticker")
    rep('id="acctTagBal">(메리츠 : REAL)', 'id="acctTagBal">({{BRAND_NAME}} : REAL)', "acct bal")
    rep('id="acctTagSteps">(메리츠 : REAL)', 'id="acctTagSteps">({{BRAND_NAME}} : REAL)', "acct steps")
    rep("<h2>직접 주문 (메리츠 실계좌)</h2>", "<h2>직접 주문 ({{BROKER_FULL}} 실계좌)</h2>", "order sheet")
    rep("""var titles = { balance: '메리츠 <span class="split-red">스플릿</span>'""",
        """var titles = { balance: '{{BRAND_NAME}} <span class="split-red">스플릿</span>'""", "titles")
    rep('titles[state.view] || "메리츠 스플릿";', 'titles[state.view] || "{{SHORT_NAME}}";', "title fallback")
    rep('var acctText = "(메리츠 : " + acctMasked + ")";',
        'var acctText = "({{BRAND_NAME}} : " + acctMasked + ")";', "acct js")
    rep('var msg = "메리츠 " + sym +', 'var msg = "{{BRAND_NAME}} " + sym +', "order msg")
    rep('toast(pat ? "메리츠 실시간 동기화 요청 + 새로고침 완료!"',
        'toast(pat ? "{{BRAND_NAME}} 실시간 동기화 요청 + 새로고침 완료!"', "toast")

    # -- 엔진 링크·형제 앱 이동 -------------------------------------------
    import re
    t = re.sub(r"https://github\.com/at6dole3-cmyk/(meritz|kiwoom|kis)-(kr-)?magic-split-engine/actions",
               "https://github.com/{{ENGINE_REPO}}/actions", t)
    t = re.sub(r'<button type="button" class="icon-btn" id="btnSwitchTab" title="[^"]*" style="([^"]*)">[^<]*</button>',
               '<button type="button" class="icon-btn" id="btnSwitchTab" title="{{SIBLING_LABEL}} 스플릿 이동" '
               'style="\\1"{{SIBLING_HIDDEN}}>{{SIBLING_TAG}}</button>', t)
    t = re.sub(r'window\.location\.href = "https://at6dole3-cmyk\.github\.io/(meritz|kiwoom|kis)-(kr-)?magic-split/";',
               'window.location.href = "{{SIBLING_URL}}";', t)

    # -- 빌드 표식 --------------------------------------------------------
    t = t.replace("<!doctype html>", "<!doctype html>\n<!-- {{BUILD_TAG}} -->", 1)

    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(t, encoding="utf-8")
    print(f"{template_kind}: {src.relative_to(WORK)} → {dst.relative_to(HERE)} "
          f"({len(original)} → {len(t)} bytes)")


def main() -> int:
    convert(WORK / "meritz-kr-magic-split" / "index.html", HERE / "templates" / "kr.template.html", "kr")
    convert(WORK / "meritz-magic-split" / "index.html", HERE / "templates" / "us.template.html", "us")
    return 0


if __name__ == "__main__":
    sys.exit(main())
