"""Announce a blog post on Threads + Instagram via Zernio; the n8n bridge (piiy3pq16pWYa6rY) copies it to X via Buffer.

The schedule lives on the site (28.12.2026): a post has `date`, `time` and `announce: <EN text, <=255 chars>` in its front
matter, and vercel-deploy.yml runs --due after every deploy, which announces it as soon as its page answers 200.

    source ~/.config/zernio.env && python3 scripts/announce_blog_post.py --slot      # the next free slot for a new post
    source ~/.config/zernio.env && python3 scripts/announce_blog_post.py --due [--dry-run]

By hand, for a post without `announce:`:

    source ~/.config/zernio.env && python3 scripts/announce_blog_post.py <slug> "<EN text, <=255 chars>" [--now] [--dry-run]

Default: the next free Tue/Fri 18:00 Europe/Madrid slot after the last scheduled blog announcement (2 a week).
--now publishes immediately. Image = original jpeg of the post's cover sticker. Skips a slug already announced.
"""
import datetime as dt, glob, json, os, re, sys, time, urllib.request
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


def blog_posts():  # slug, Madrid publication time, announcement text
    for f in sorted(glob.glob(os.path.join(ROOT, 'content', 'blog', '*.md'))):
        head = open(f, encoding='utf-8').read().split('\n---')[0]
        meta = dict(re.findall(r'^(\w+):[ \t]*(.*?)[ \t]*$', head, re.M))
        if meta.get('draft') != 'true':
            at = dt.datetime.fromisoformat(f"{meta['date']}T{meta.get('time') or '00:00'}").replace(tzinfo=TZ)
            yield os.path.basename(f)[:-3], at, meta.get('announce')


def next_slot(posts, now):  # after everything planned: Zernio (the old way) and posts waiting on the site
    taken = [dt.datetime.fromisoformat(p['scheduledFor'].replace('Z', '+00:00')) for p in posts if p.get('scheduledFor')]
    taken += [at for _, at, _ in blog_posts()]
    day = max(taken + [now]).astimezone(TZ).date() + dt.timedelta(days=1)
    while day.weekday() not in (1, 4):  # Tuesday, Friday
        day += dt.timedelta(days=1)
    return dt.datetime.combine(day, dt.time(18, 0), TZ)


def is_live(link):
    try:
        urllib.request.urlopen(urllib.request.Request(f'{link}?nc={time.time():.0f}', method='HEAD', headers={'User-Agent': 'stickerhunt-announce'}), timeout=30)
        return True
    except Exception:
        return False


def announce_due(dry):
    now = dt.datetime.now(TZ)
    # 3 days: a missed day is caught up, an old post never goes out by surprise. The page file = the site build has it.
    due = [(s, t) for s, at, t in blog_posts() if t and now - dt.timedelta(days=3) < at <= now and os.path.exists(os.path.join(ROOT, 'blog', s + '.html'))]
    # asked on every run, due or not: a dead key shows now, not on the day of a post
    announced, failed = req('GET', '/posts?search=stickerhunt.club/blog/&limit=100')['posts'], []
    if not due:
        return print(f'nothing to announce ({len(announced)} earlier announcements in Zernio)')
    for slug, text in due:
        link = f'https://stickerhunt.club/blog/{slug}.html'
        old = next((p for p in announced if link in p.get('content', '')), None)
        if old:  # never sent twice; a half-failed one is for a human to finish in Zernio
            print(f'{slug}: already announced, {old.get("status")}')
            if old.get('status') in ('failed', 'partial'):
                failed.append(f'{slug}: Zernio {old["_id"]} is {old["status"]}, finish it by hand')
            continue
        for _ in range(20):  # the deploy that carries the page may still be building: up to 10 minutes
            if is_live(link):
                break
            time.sleep(0 if dry else 30)
        else:
            failed.append(f'{slug} is not live')
            continue
        try:
            send(slug, text, link, dry)
        except Exception as e:  # one bad post must not hold back the next
            failed.append(f'{slug}: {e}')
    if failed:
        sys.exit('; '.join(failed))


def send(slug, text, link, dry):
    if len(text) + 2 + 23 > 280:
        raise ValueError(f'text too long for X: {len(text) + 25}/280')
    body = {'content': f'{text}\n\n{link}', 'mediaItems': [{'type': 'image', 'url': cover_image(slug)}], 'platforms': ACCOUNTS, 'publishNow': True}
    if dry:
        return print(json.dumps(body, indent=1, ensure_ascii=False))
    p = req('POST', '/posts', body, {'Idempotency-Key': 'announce-' + slug})['post']
    for _ in range(18):  # publishing takes a while: up to 3 minutes. Zernio answers 2xx even when a platform failed
        if p.get('status') in ('published', 'failed', 'partial'):
            break
        time.sleep(10)
        p = req('GET', '/posts/' + p['_id'])['post']
    states = [(q['platform'], q.get('status')) for q in p['platforms']]
    print(p['_id'], p.get('status'), states)
    if p.get('status') != 'published':
        raise RuntimeError(f'Zernio {p["_id"]} is {p.get("status")} {states}, finish it by hand')


def main():
    if sys.argv[1:] == ['--slot']:
        return print(next_slot(req('GET', '/posts?search=stickerhunt.club/blog/&limit=100')['posts'], dt.datetime.now(dt.timezone.utc)))
    if sys.argv[1:2] == ['--due'] and sys.argv[2:] in ([], ['--dry-run']):
        return announce_due(len(sys.argv) == 3)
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
