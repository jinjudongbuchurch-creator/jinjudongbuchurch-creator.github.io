#!/usr/bin/env python3
"""매일 아침 GitHub Actions에서 최신 설교·묵상·쇼츠 링크만 index.html에 자동 갱신."""
import html
import re
import sys
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

CHANNEL_ID = "UC6uPi5WibPAKvw5ivva2Q8Q"
WORSHIP_PLAYLIST_ID = "PLCShxgOen7jpWrgtVYnei1Tjixt3JceCt"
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


<<<<<<< Updated upstream
def _read_feed_entries(url: str):
    root = fetch_xml(url)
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
    return entries


def _date_tokens(yymmdd: str):
    if yymmdd and len(yymmdd) == 6 and yymmdd.isdigit():
        yy, mm, dd = yymmdd[:2], yymmdd[2:4], yymmdd[4:6]
        return [yymmdd, f"20{yy}.{mm}.{dd}", f"20{yy}-{mm}-{dd}"]
    return []


def fetch_sermon_video(channel_id: str, playlist_id: str, match_text: str = "", sermon_date: str = ""):
    """설교 영상 우선순위 연결:
    1순위: 설교 재생목록 중 이번 주 본문(match_text) 또는 날짜 일치 편집 설교
    2순위: 채널 RSS 중 당주 주일 오전 전체예배(YYMMDD 주일예배, '오후' 제외)
    3순위: 재생목록 최신 영상 vs 채널 최신 주일 오전 전체예배 중 더 최신 영상
    """
    playlist_entries = []
    if playlist_id:
        try:
            playlist_entries = _read_feed_entries(
                f"https://www.youtube.com/feeds/videos.xml?playlist_id={playlist_id}"
            )
        except Exception as ex:
            print(f"warn: playlist {playlist_id} fetch failed: {ex}", file=sys.stderr)

    needle = sp(match_text)
    d_toks = _date_tokens(sermon_date)

    # 1순위: 편집 설교 재생목록 본문 또는 날짜 일치
    if playlist_entries and (needle or d_toks):
        matched = [
            x
            for x in playlist_entries
            if (needle and needle in sp(x[2])) or any(tok in x[2] for tok in d_toks)
        ]
        if matched:
            matched.sort(key=lambda x: x[0], reverse=True)
            vid, title = matched[0][1], matched[0][2]
            return vid, title, f"https://www.youtube.com/watch?v={vid}&list={playlist_id}"

    # 2순위: 채널 RSS 당주 주일 오전 전체예배(오후 제외)
    sunday_entries = []
    if channel_id:
        try:
            ch_entries = _read_feed_entries(
                f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}"
            )
            sunday_entries = [
                x
                for x in ch_entries
                if "오후" not in x[2]
                and ("주일예배" in sp(x[2]) or "주일오전예배" in sp(x[2]))
            ]
        except Exception as ex:
            print(f"warn: channel {channel_id} fetch failed: {ex}", file=sys.stderr)

        if sunday_entries and d_toks:
            matched_sun = [x for x in sunday_entries if any(tok in x[2] for tok in d_toks)]
            if matched_sun:
                matched_sun.sort(key=lambda x: x[0], reverse=True)
                vid, title = matched_sun[0][1], matched_sun[0][2]
                return vid, title, f"https://www.youtube.com/watch?v={vid}"

    # 3순위: 폴백
    if playlist_entries:
        playlist_entries.sort(key=lambda x: x[0], reverse=True)
    if sunday_entries:
        sunday_entries.sort(key=lambda x: x[0], reverse=True)
    if sunday_entries and (
        not playlist_entries or sunday_entries[0][0][:10] > playlist_entries[0][0][:10]
    ):
        vid, title = sunday_entries[0][1], sunday_entries[0][2]
        return vid, title, f"https://www.youtube.com/watch?v={vid}"
    if playlist_entries:
        vid, title = playlist_entries[0][1], playlist_entries[0][2]
        return vid, title, f"https://www.youtube.com/watch?v={vid}&list={playlist_id}"
    return None


def fetch_latest_video(playlist_id: str, match_text: str = ""):
=======
def fetch_playlist_entries(playlist_id: str, exclude_keywords=()):
>>>>>>> Stashed changes
    if not playlist_id:
        return []
    try:
        root = fetch_xml(f"https://www.youtube.com/feeds/videos.xml?playlist_id={playlist_id}")
    except Exception as ex:
        print(f"warn: playlist {playlist_id} fetch failed: {ex}", file=sys.stderr)
        return []
    entries = []
    for entry in root.findall("a:entry", NS):
        vid = entry.findtext("yt:videoId", default="", namespaces=NS).strip()
        title = entry.findtext("a:title", default="", namespaces=NS).strip()
        published = entry.findtext("a:published", default="", namespaces=NS).strip()
        link_el = entry.find("a:link", NS)
        href = link_el.attrib.get("href", "") if link_el is not None else ""
        if not vid or "/shorts/" in href:
            continue
        if any(k in title for k in exclude_keywords):
            continue
        entries.append((published, vid, title))
    entries.sort(key=lambda x: x[0], reverse=True)
    return entries


def fetch_latest_video(playlist_id: str, match_text: str = ""):
    entries = fetch_playlist_entries(playlist_id)
    if not entries:
        return None
    needle = sp(match_text)
    if needle:
        matched = [x for x in entries if needle in sp(x[2])]
        if matched:
            return matched[0][1], matched[0][2]
    return entries[0][1], entries[0][2]


def fetch_best_sermon(edit_pid: str, worship_pid: str, match_text: str = ""):
    """설교 편집본과 주일예배 전체 영상 중 더 최신 주일 설교를 자동 선택.
    - 주일에 예배 전체 영상이 먼저 올라오면 즉시 연결
    - 이후 설교 편집본이 올라오면 편집본으로 자동 전환
    """
    edits = fetch_playlist_entries(edit_pid)
    worships = fetch_playlist_entries(worship_pid, exclude_keywords=("오후예배",))
    latest_edit = edits[0] if edits else None
    latest_wor = worships[0] if worships else None
    wor_date = latest_wor[0][:10] if latest_wor else ""

    if latest_edit:
        needle = sp(match_text)
        if needle:
            matched = [x for x in edits if needle in sp(x[2]) and x[0][:10] >= wor_date]
            if matched:
                return matched[0][1], matched[0][2], edit_pid
        if latest_edit[0][:10] >= wor_date:
            return latest_edit[1], latest_edit[2], edit_pid

    if latest_wor:
        return latest_wor[1], latest_wor[2], worship_pid
    return None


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

<<<<<<< Updated upstream
    # 1. 설교 영상 버튼 갱신 (편집 설교 1순위 -> 당주 주일 오전 전체예배 2순위 -> 폴백)
    m_sermon_tag = re.search(r"<a\b[^>]*\bid=\"btn-sermon\"[^>]*>", doc)
    if m_sermon_tag:
        tag = m_sermon_tag.group(0)
        m_pid = re.search(r'data-playlist="([^"]*)"', tag)
        m_match = re.search(r'data-match="([^"]*)"', tag)
        m_date = re.search(r'data-date="([^"]*)"', tag)
        pid = html.unescape(m_pid.group(1)) if m_pid else ""
        match_text = html.unescape(m_match.group(1)) if m_match else ""
        sermon_date = html.unescape(m_date.group(1)) if m_date else ""
        res = fetch_sermon_video(CHANNEL_ID, pid, match_text=match_text, sermon_date=sermon_date)
        if res:
            updated = update_button_href(updated, "SERMON_BTN", res[2])
            print(f"sermon -> {res[0]} ({res[1]})")
=======
    # 1. 설교 영상 버튼 갱신 (주일예배 전체 -> 설교 편집본 자동 전환)
    m_sermon = re.search(r'id="btn-sermon"[^>]*data-playlist="([^"]*)"[^>]*data-match="([^"]*)"', doc)
    if m_sermon:
        pid, match_text = m_sermon.group(1), html.unescape(m_sermon.group(2))
        m_wor = re.search(r'id="btn-sermon"[^>]*data-worship-playlist="([^"]*)"', doc)
        wor_pid = m_wor.group(1) if m_wor else WORSHIP_PLAYLIST_ID
        res = fetch_best_sermon(pid, wor_pid, match_text=match_text)
        if res:
            url = f"https://www.youtube.com/watch?v={res[0]}&list={res[2]}"
            updated = update_button_href(updated, "SERMON_BTN", url)
            print(f"sermon -> {res[0]} ({res[1]}) [list={res[2]}]")
>>>>>>> Stashed changes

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
