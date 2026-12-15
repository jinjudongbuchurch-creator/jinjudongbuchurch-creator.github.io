#!/usr/bin/env python3
"""매일 아침 GitHub Actions에서 최신 설교·묵상·쇼츠 링크만 index.html에 자동 갱신."""
import html
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

CHANNEL_ID = "UC6uPi5WibPAKvw5ivva2Q8Q"
SHORTS_URL = f"https://www.youtube.com/channel/{CHANNEL_ID}/shorts"
SHORTS_LIMIT = 6
EXT = ' target="_blank" rel="noopener noreferrer"'
NS = {
    "a": "http://www.w3.org/2005/Atom",
    "yt": "http://www.youtube.com/xml/schemas/2015",
}


def sp(s: str) -> str:
    return re.sub(r"\s+", "", s or "")


def fetch_xml(url: str):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return ET.fromstring(resp.read())


def fetch_latest_video(playlist_id: str, match_text: str = ""):
    if not playlist_id:
        return None
    try:
        root = fetch_xml(f"https://www.youtube.com/feeds/videos.xml?playlist_id={playlist_id}")
    except Exception as ex:
        print(f"warn: playlist {playlist_id} fetch failed: {ex}", file=sys.stderr)
        return None
    entries = []
    for entry in root.findall("a:entry", NS):
        vid = entry.findtext("yt:videoId", default="", namespaces=NS).strip()
        title = entry.findtext("a:title", default="", namespaces=NS).strip()
        published = entry.findtext("a:published", default="", namespaces=NS).strip()
        link_el = entry.find("a:link", NS)
        href = link_el.attrib.get("href", "") if link_el is not None else ""
        if not vid or "/shorts/" in href:
            continue
        entries.append((published, vid, title))
    if not entries:
        return None
    needle = sp(match_text)
    if needle:
        matched = [x for x in entries if needle in sp(x[2])]
        if matched:
            matched.sort(key=lambda x: x[0], reverse=True)
            return matched[0][1], matched[0][2]
    entries.sort(key=lambda x: x[0], reverse=True)
    return entries[0][1], entries[0][2]


def fetch_shorts(channel_id: str, limit: int = 6):
    items = []
    for url, shorts_only in [
        (f"https://www.youtube.com/feeds/videos.xml?playlist_id=UUSH{channel_id[2:]}", False),
        (f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}", True),
    ]:
        try:
            root = fetch_xml(url)
            for entry in root.findall("a:entry", NS):
                vid = entry.findtext("yt:videoId", default="", namespaces=NS).strip()
                title = entry.findtext("a:title", default="", namespaces=NS).strip()
                link_el = entry.find("a:link", NS)
                href = link_el.attrib.get("href", "") if link_el is not None else ""
                if shorts_only and "/shorts/" not in href:
                    continue
                if vid:
                    items.append((vid, title))
                if len(items) >= limit:
                    break
            if items:
                break
        except Exception as ex:
            print(f"warn: shorts fetch failed ({url}): {ex}", file=sys.stderr)
    return items


def render_shorts_section(shorts):
    e = html.escape
    if not shorts:
        return None
    cards = []
    for vid, title in shorts:
        clean_title = title or "진주동부성결교회 쇼츠"
        thumb = f"https://i.ytimg.com/vi/{e(vid)}/hqdefault.jpg"
        cards.append(
            f'<article class="sh-card">'
            f'<button class="sh-play" type="button" data-vid="{e(vid)}" aria-label="{e(clean_title)} 재생">'
            f'<img src="{thumb}" alt="{e(clean_title)}" loading="lazy">'
            f'<span class="sh-badge" aria-hidden="true">▶</span>'
            f'</button>'
            f'<p class="sh-cap">{e(clean_title)}</p>'
            f'</article>'
        )
    cards.append(
        f'<a class="sh-more" href="{e(SHORTS_URL)}"{EXT}>'
        f'<span>▶</span><b>쇼츠 전체 보기</b><small>유튜브 채널</small></a>'
    )
    return (
        '<section class="shorts" id="shorts">'
        '<div class="sec-head"><h2>1분 말씀 · 쇼츠</h2>'
        f'<a class="more" href="{e(SHORTS_URL)}"{EXT}>전체 보기 ›</a></div>'
        '<p class="sh-sub">카드를 누르면 이 자리에서 바로 재생됩니다 · 옆으로 넘겨 보세요</p>'
        f'<div class="sh-rail">{"".join(cards)}</div>'
        '</section>'
    )


def update_button_href(doc: str, marker: str, new_href: str) -> str:
    pattern = rf"(<!-- {marker}_START -->.*?href=\")([^\"]*)(\".*?<!-- {marker}_END -->)"
    return re.sub(pattern, rf"\g<1>{html.escape(new_href)}\g<3>", doc, count=1, flags=re.S)


def main():
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "index.html")
    doc = path.read_text(encoding="utf-8")
    updated = doc

    # 1. 설교 영상 버튼 갱신
    m_sermon = re.search(r'id="btn-sermon"[^>]*data-playlist="([^"]*)"[^>]*data-match="([^"]*)"', doc)
    if m_sermon:
        pid, match_text = m_sermon.group(1), html.unescape(m_sermon.group(2))
        res = fetch_latest_video(pid, match_text=match_text)
        if res:
            url = f"https://www.youtube.com/watch?v={res[0]}&list={pid}"
            updated = update_button_href(updated, "SERMON_BTN", url)
            print(f"sermon -> {res[0]} ({res[1]})")

    # 2. 묵상 영상 버튼 갱신
    m_qt = re.search(r'id="btn-qt"[^>]*data-playlist="([^"]*)"', doc)
    if m_qt:
        pid = m_qt.group(1)
        res = fetch_latest_video(pid)
        if res:
            url = f"https://www.youtube.com/watch?v={res[0]}&list={pid}"
            updated = update_button_href(updated, "QT_BTN", url)
            print(f"qt -> {res[0]} ({res[1]})")

    # 3. 1분 말씀 · 쇼츠 레일 갱신
    shorts = fetch_shorts(CHANNEL_ID, limit=SHORTS_LIMIT)
    section_html = render_shorts_section(shorts)
    if section_html:
        updated = re.sub(
            r"(<!-- SHORTS_SECTION_START -->).*?(<!-- SHORTS_SECTION_END -->)",
            lambda m: f"{m.group(1)}{section_html}{m.group(2)}",
            updated,
            count=1,
            flags=re.S,
        )
        print(f"shorts -> {len(shorts)} items")

    if updated != doc:
        path.write_text(updated, encoding="utf-8")
        print("index.html updated")
    else:
        print("index.html unchanged")


if __name__ == "__main__":
    main()
