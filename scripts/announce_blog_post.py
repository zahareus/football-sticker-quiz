"""Announce a blog post on Threads + Instagram via Zernio; the n8n bridge (piiy3pq16pWYa6rY) copies it to X via Buffer.

    source ~/.config/zernio.env && python3 scripts/announce_blog_post.py <slug> "<EN text, <=255 chars>" [--now] [--dry-run]

Default: the next free Tue/Fri 18:00 Europe/Madrid slot after the last scheduled blog announcement (2 a week).
--now publishes immediately. Image = original jpeg of the post's cover sticker. Skips a slug already announced.
"""
import datetime as dt, json, os, re, sys, urllib.request
from zoneinfo import ZoneInfo

API, TZ = 'https://zernio.com/api/v1', ZoneInfo('Europe/Madrid')
ACCOUNTS = [{'platform': 'threads', 'accountId': '68cb167f666e6297f4476af7'},  # bridge triggers on threads only
            {'platform': 'instagram', 'accountId': '68cb166e666e6297f4476af6'}]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def req(method, path, body=None, headers=None):
    key = os.environ.get('ZERNIO_KEY') or sys.exit('source ~/.config/zernio.env first')
    r = urllib.request.Request(API + path, method=method, data=json.dumps(body).encode() if body else None,
                               headers={'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', **(headers or {})})
    return json.load(urllib.request.urlopen(r, timeout=120))


def cover_image(slug):
    md = open(os.path.join(ROOT, 'content', 'blog', slug + '.md'), encoding='utf-8').read()
    sid = re.search(r'^cover:\s*(\d+)', md, re.M).group(1)
    page = open(os.path.join(ROOT, 'stickers', sid + '.html'), encoding='utf-8').read()
    web = re.search(r'og:image" content="([^"]+)_web\.webp"', page).group(1)
    for ext in ('jpeg', 'jpg', 'JPG', 'png'):  # the original upload, not the webp derivative
        try:
            urllib.request.urlopen(urllib.request.Request(f'{web}.{ext}', method='HEAD'), timeout=30)
            return f'{web}.{ext}'
        except Exception:
            pass
    sys.exit(f'no original image for sticker {sid}')


def next_slot(posts, now):
    taken = [dt.datetime.fromisoformat(p['scheduledFor'].replace('Z', '+00:00')) for p in posts if p.get('scheduledFor')]
    day = max(taken + [now]).astimezone(TZ).date() + dt.timedelta(days=1)
    while day.weekday() not in (1, 4):  # Tuesday, Friday
        day += dt.timedelta(days=1)
    return dt.datetime.combine(day, dt.time(18, 0), TZ)


def main():
    bad = [a for a in sys.argv[1:] if a.startswith('-') and a not in ('--now', '--dry-run')]
    if bad:  # a mistyped --dry-run must not post for real
        sys.exit(f'unknown flag: {bad}')
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    if len(args) != 2:
        sys.exit(__doc__)
    slug, text = args
    link = f'https://stickerhunt.club/blog/{slug}.html'
    if len(text) + 2 + 23 > 280:  # X counts any link as 23
        sys.exit(f'text too long for X: {len(text) + 25}/280')
    try:  # the post must be live before its link is shared
        urllib.request.urlopen(urllib.request.Request(link, method='HEAD', headers={'User-Agent': 'stickerhunt-announce'}), timeout=30)  # the site 403s the default Python UA
    except Exception as e:
        sys.exit(f'{link} is not live: {e}')
    # every blog announcement in any status (server-side search), for the duplicate check and the slot
    announced = req('GET', '/posts?search=stickerhunt.club/blog/&limit=100')['posts']
    if any(link in p.get('content', '') for p in announced):
        sys.exit(f'{slug} is already announced (any status); delete it in Zernio first to redo')
    body = {'content': f'{text}\n\n{link}', 'mediaItems': [{'type': 'image', 'url': cover_image(slug)}],
            'platforms': ACCOUNTS}
    if '--now' in sys.argv:
        body['publishNow'] = True
    else:  # no queuedFromProfile: a fixed time must not shift the daily sticker queue
        body['scheduledFor'] = next_slot(announced, dt.datetime.now(dt.timezone.utc)).astimezone(dt.timezone.utc).isoformat()
        body['timezone'] = 'Europe/Madrid'
    if '--dry-run' in sys.argv:
        print(json.dumps(body, indent=1, ensure_ascii=False))
        return
    p = req('POST', '/posts', body, {'Idempotency-Key': 'announce-' + slug})['post']  # a retried POST cannot double-post
    print(p['_id'], p.get('status'), p.get('scheduledFor'), [(q['platform'], q.get('status')) for q in p['platforms']])


if __name__ == '__main__':
    main()
