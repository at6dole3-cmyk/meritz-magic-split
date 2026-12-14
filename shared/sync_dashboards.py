"""매직스플릿 대시보드 4개 앱을 한 벌의 템플릿 + 브랜드 정의로 만든다.

    shared/
      brands.json                  증권사별 브랜드(색·이름·저장소·시장)
      templates/kr.template.html   국내장 화면 (메리츠·키움 공용)
      templates/us.template.html   미국장 화면 (메리츠·한투 공용)
      sync_dashboards.py           이 파일

쓰임
  · 로컬에서 네 저장소를 한 번에 갱신
        python sync_dashboards.py --work-dir ..            # 렌더만
        python sync_dashboards.py --work-dir .. --push     # 커밋·푸시까지
  · 저장소 하나만 갱신(GitHub Actions 가 자기 저장소를 다시 그릴 때)
        python sync_dashboards.py --render-app kis-us --out .
  · 바뀐 것이 있는지만 확인(CI 검사)
        python sync_dashboards.py --work-dir .. --check

브랜드마다 바뀌는 것은 brands.json 값뿐이다. 그래서 메리츠 화면(템플릿)을 고치고
이 스크립트를 돌리면 키움·한투도 **자기 색·로고·이름은 그대로** 두고 함께 갱신된다.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
KST = timezone(timedelta(hours=9))

TOKEN_RE = re.compile(r"\{\{[A-Z_]+\}\}")
BUILD_RE = re.compile(r"<!-- magic-split-shared:sha=[0-9a-f]+ app=[a-z\-]+(?: built=[^ ]+)? -->")


# ---------------------------------------------------------------------------
# 브랜드 그림 — 증권사마다 모양·색·글자가 다르다(공식 로고가 아니라 구분용 심볼)
# ---------------------------------------------------------------------------
def logo_svg(app: dict, size: int = 64) -> str:
    color = app["logo_bg"]
    letter = app.get("logo_letter") or "S"
    shape = app["broker"]
    if shape == "kiwoom":            # 원
        base = f'<circle cx="32" cy="32" r="30" fill="{color}"/>'
    elif shape == "kis":             # 모서리 다른 사각형(위 오른쪽을 깎음)
        base = f'<path d="M8 0h38l18 18v38a8 8 0 0 1-8 8H8a8 8 0 0 1-8-8V8a8 8 0 0 1 8-8z" fill="{color}"/>'
    else:                            # 메리츠: 둥근 사각형
        base = f'<rect width="64" height="64" rx="16" fill="{color}"/>'
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" '
        f'aria-label="{app["broker_full"]} {app["market_badge"]}">'
        f'{base}'
        f'<text x="32" y="33" text-anchor="middle" dominant-baseline="central" '
        f'font-family="Pretendard, Apple SD Gothic Neo, Noto Sans KR, sans-serif" '
        f'font-size="30" font-weight="900" fill="#ffffff">{letter}</text>'
        f'</svg>\n'
    )


def png_icon(app: dict, size: int, path: Path) -> None:
    """PWA 아이콘 — 브랜드 색 바탕 + 흰 글자. PIL 이 없으면 건너뛴다."""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except Exception:  # noqa: BLE001
        return
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    color = app["logo_bg"]
    radius = int(size * 0.24) if app["broker"] != "kiwoom" else size // 2
    if app["broker"] == "kiwoom":
        draw.ellipse((0, 0, size - 1, size - 1), fill=color)
    else:
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=color)
    font = None
    for candidate in ("/root/.fonts/Pretendard-Black.ttf",
                      "/root/.fonts/Pretendard-ExtraBold.ttf",
                      "/usr/share/fonts/pickle-hwp/NotoSansCJKkr-Regular.otf"):
        try:
            font = ImageFont.truetype(candidate, int(size * 0.5))
            break
        except Exception:  # noqa: BLE001
            continue
    if font is None:
        font = ImageFont.load_default()
    text = app.get("logo_letter") or "S"
    box = draw.textbbox((0, 0), text, font=font)
    w, h = box[2] - box[0], box[3] - box[1]
    draw.text(((size - w) / 2 - box[0], (size - h) / 2 - box[1]), text, font=font, fill="#ffffff")
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


# ---------------------------------------------------------------------------
# 렌더
# ---------------------------------------------------------------------------
def switcher_html(brands: dict, app: dict) -> str:
    items = []
    for item in brands["switcher"]:
        current = item["id"] == app["id"]
        cls = "broker-dd-item" + (" current" if current else "")
        aria = ' aria-current="page"' if current else ""
        check = '<span class="dd-check">✓</span>' if current else ""
        dot = f'<span class="broker-dot" style="background:{item["color"]}"></span>'
        items.append(
            f'          <a class="{cls}" href="{item["url"]}"{aria}>'
            f'{dot}<span class="dd-label">{item["label"]}</span>{check}</a>'
        )
    return (
        '<div class="broker-dd" id="brokerDd">\n'
        f'        <button type="button" class="broker-dd-btn" id="brokerDdBtn" aria-expanded="false">{app["market_badge"]} <span class="dd-caret">▾</span></button>\n'
        '        <div class="broker-dd-menu" id="brokerDdMenu" hidden>\n'
        + "\n".join(items)
        + '\n        </div>\n      </div>'
    )


def app_url(brands: dict, app_id: str) -> str:
    for item in brands["switcher"]:
        if item["id"] == app_id:
            return item["url"]
    return ""


def sibling_of(brands: dict, app: dict) -> dict | None:
    """같은 증권사의 다른 시장 앱(없으면 None)."""
    for other in brands["apps"]:
        if other["id"] != app["id"] and other["broker"] == app["broker"]:
            return other
    return None


def render(brands: dict, app: dict, template: str, build_tag: str) -> str:
    sibling = sibling_of(brands, app)
    tokens = {
        "PAGE_TITLE": app["page_title"],
        "DESCRIPTION": app["description"],
        "SHORT_NAME": app["short_name"],
        "BRAND_NAME": app["brand_name"],
        "BROKER_FULL": app["broker_full"],
        "MARKET_NAME": app["market_name"],
        "MARKET_BADGE": app["market_badge"],
        "PRIMARY": app["primary"],
        "PRIMARY_DARK": app["primary_dark"],
        "BG": app["bg"],
        "BG_SOFT": app["bg_soft"],
        "LINE": app["line"],
        "BRAND_SOFT": app["brand_soft"],
        "BRAND_LINE": app["brand_line"],
        "ENGINE_REPO": app["engine_repo"],
        "ENGINE_REPO_NAME": app["engine_repo"].split("/")[-1],
        "APP_REPO": app["repo"],
        "APP_REPO_NAME": app["repo"].split("/")[-1],
        "WORKFLOW_FILE": app["workflow_file"],
        "LOGO_SVG": logo_svg(app),
        "SWITCHER": switcher_html(brands, app),
        "SIBLING_URL": app_url(brands, sibling["id"]) if sibling else "",
        "SIBLING_LABEL": sibling["market_badge"] if sibling else "",
        "SIBLING_TAG": sibling["market_badge"].split(" ")[0] + " ↗" if sibling else "",
        "SIBLING_HIDDEN": "" if sibling else " hidden",
        "BUILD_TAG": build_tag,
    }
    html = template
    for key, value in tokens.items():
        html = html.replace("{{" + key + "}}", str(value))
    leftover = TOKEN_RE.findall(html)
    if leftover:
        raise SystemExit(f"{app['id']}: 채우지 못한 자리표시 {sorted(set(leftover))}")
    return html


def manifest_for(app: dict) -> str:
    data = {
        "name": app["page_title"],
        "short_name": app["short_name"],
        "description": app["description"],
        "start_url": "./",
        "scope": "./",
        "display": "standalone",
        "background_color": app["bg"],
        "theme_color": app["primary"],
        "lang": "ko",
        "icons": [
            {"src": "assets/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": "assets/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
            {"src": "assets/favicon.svg", "sizes": "any", "type": "image/svg+xml"},
        ],
    }
    return json.dumps(data, ensure_ascii=False, indent=2) + "\n"


def write_if_changed(path: Path, text: str) -> bool:
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return True


def render_app(brands: dict, app: dict, out: Path, build_tag: str, with_icons: bool = True) -> list[Path]:
    """한 앱의 index.html · favicon · 아이콘 · manifest 를 out 디렉터리에 쓴다."""
    template_path = HERE / "templates" / f"{app['template']}.template.html"
    template = template_path.read_text(encoding="utf-8")
    changed: list[Path] = []
    if write_if_changed(out / "index.html", render(brands, app, template, build_tag)):
        changed.append(out / "index.html")
    if write_if_changed(out / "manifest.webmanifest", manifest_for(app)):
        changed.append(out / "manifest.webmanifest")
    svg_path = out / "assets" / "favicon.svg"
    svg = logo_svg(app)
    if not svg_path.exists() or svg_path.read_text(encoding="utf-8") != svg:
        svg_path.parent.mkdir(parents=True, exist_ok=True)
        svg_path.write_text(svg, encoding="utf-8")
        changed.append(svg_path)
    if with_icons:
        for size, name in ((192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")):
            png_icon(app, size, out / "assets" / name)
        changed.append(out / "assets" / "icon-192.png")   # 생성 파일은 항상 최신으로 본다
    return changed


def git(repo: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(["git", *args], cwd=str(repo), capture_output=True, text=True, check=check)


def push_repo(repo: Path, message: str) -> str:
    status = git(repo, "status", "--porcelain").stdout.strip()
    if not status:
        return "변경 없음"
    git(repo, "add", "-A")
    git(repo, "-c", "user.name=at6dole3-cmyk",
        "-c", "user.email=at6dole3@gmail.com", "commit", "-m", message)
    for attempt in range(1, 4):
        pull = git(repo, "pull", "--rebase", "--autostash", "origin", "HEAD", check=False)
        if pull.returncode != 0:
            git(repo, "rebase", "--abort", check=False)
            pull = git(repo, "pull", "--no-rebase", "--no-edit", "origin", "HEAD", check=False)
            if pull.returncode != 0:
                return f"pull 실패: {pull.stderr.strip()[:160]}"
        push = git(repo, "push", check=False)
        if push.returncode == 0:
            return "푸시 완료"
        if attempt == 3:
            return f"push 실패: {push.stderr.strip()[:160]}"
    return "푸시 실패"


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="매직스플릿 대시보드 동기화")
    p.add_argument("--shared-dir", default=str(HERE), help="brands.json·templates 가 있는 폴더")
    p.add_argument("--work-dir", default=str(HERE.parent), help="앱 저장소들이 있는 상위 폴더")
    p.add_argument("--render-app", help="이 앱 하나만 렌더(예: kis-us)")
    p.add_argument("--out", default=".", help="--render-app 의 출력 폴더")
    p.add_argument("--only", default="", help="쉼표로 앱 id 지정(예: kiwoom-kr,kis-us)")
    p.add_argument("--push", action="store_true", help="바뀐 저장소를 커밋·푸시")
    p.add_argument("--check", action="store_true", help="차이가 있으면 exit 2 (파일은 쓰지 않음)")
    p.add_argument("--no-icons", action="store_true", help="PNG 아이콘 생성 생략")
    args = p.parse_args(argv)

    shared = Path(args.shared_dir).resolve()
    brands = json.loads((shared / "brands.json").read_text(encoding="utf-8"))
    template_bytes = b"".join((shared / "templates" / n).read_bytes()
                              for n in ("kr.template.html", "us.template.html")
                              if (shared / "templates" / n).exists())
    sha = hashlib.sha1(template_bytes + json.dumps(brands.get("apps"), sort_keys=True).encode()).hexdigest()[:10]
    stamp = datetime.now(KST).strftime("%Y-%m-%dT%H:%M")

    def tag(app: dict) -> str:
        return f"magic-split-shared:sha={sha} app={app['id']}"

    apps = {a["id"]: a for a in brands["apps"]}

    # -- 한 앱만(저장소 안에서 자기 화면 다시 그리기) ----------------------
    if args.render_app:
        app = apps.get(args.render_app)
        if app is None:
            raise SystemExit(f"알 수 없는 앱: {args.render_app} (가능: {', '.join(apps)})")
        out = Path(args.out).resolve()
        if args.check:
            template = (shared / "templates" / f"{app['template']}.template.html").read_text(encoding="utf-8")
            current = (out / "index.html").read_text(encoding="utf-8") if (out / "index.html").exists() else ""
            want = render(brands, app, template, tag(app))
            same = BUILD_RE.sub("", current) == BUILD_RE.sub("", want)
            print(f"{app['id']}: {'같음' if same else '다름'}")
            return 0 if same else 2
        changed = render_app(brands, app, out, tag(app), with_icons=not args.no_icons)
        print(f"{app['id']}: {len(changed)}개 파일 갱신 → {out}")
        return 0

    # -- 여러 앱 -------------------------------------------------------------
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    work = Path(args.work_dir).resolve()
    targets = [a for a in brands["apps"] if not only or a["id"] in only]
    for app in targets:
        repo_dir = work / app["repo"].split("/")[-1]
        if not repo_dir.exists():
            print(f"· {app['id']}: 폴더 없음({repo_dir}) — 건너뜀")
            continue
        if args.check:
            template = (shared / "templates" / f"{app['template']}.template.html").read_text(encoding="utf-8")
            current = (repo_dir / "index.html").read_text(encoding="utf-8")
            same = BUILD_RE.sub("", current) == BUILD_RE.sub("", render(brands, app, template, tag(app)))
            print(f"· {app['id']}: {'같음' if same else '다름'}")
            if not same:
                continue
            continue
        changed = render_app(brands, app, repo_dir, tag(app), with_icons=not args.no_icons)
        rel = [c.relative_to(repo_dir).as_posix() for c in changed if c.exists()]
        print(f"· {app['id']}: {len(rel)}개 갱신 {rel}")
        if args.push and rel:
            result = push_repo(repo_dir, f"chore(brand): 공통 대시보드 동기화 ({app['id']} · {stamp})")
            print(f"  ↳ {result}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
