// /stickerstat.html: growth lines (stickers, unique clubs) + top 20 clubs and countries. Clubs and countries come from /search-index.json
// (same counts as the collections), the line from stickers.found. Every DB string goes in via textContent.
(function () {
  var fmt = function (n) { return n.toLocaleString('en-GB'); };
  var plural = function (n, w) { return fmt(n) + ' ' + w + (n === 1 ? '' : 's'); };
  var chart = document.getElementById('st-chart');

  function founds(off, acc) { // 1000 rows per request (PostgREST max)
    return SH.get('stickers?select=found,club_id&order=id&limit=1000&offset=' + off).then(function (r) {
      acc = acc.concat(r); return r.length < 1000 ? acc : founds(off + 1000, acc);
    });
  }

  function row(it, line) {
    var li = SH.el('li'), a = SH.el('a', 'prow'), ico = SH.el('span', 'ico'), t = SH.el('span'), b = SH.el('b');
    a.href = it.url; ico.setAttribute('aria-hidden', 'true');
    if (it.k === 'country') ico.textContent = SH.flag(it.cc);
    else if (it.iconUrl) { var im = SH.el('img', 'crest'); im.src = it.iconUrl; im.alt = ''; im.loading = 'lazy'; ico.appendChild(im); }
    else ico.innerHTML = SH.ICON.club; // static markup only
    if (it.k === 'club' && SH.flag(it.cc)) { var fl = SH.el('span', 'flag', SH.flag(it.cc)); fl.setAttribute('aria-hidden', 'true'); b.appendChild(fl); }
    b.appendChild(document.createTextNode(it.name));
    t.appendChild(b); t.appendChild(SH.el('small', null, line));
    a.appendChild(ico); a.appendChild(t); li.appendChild(a); return li;
  }
  function top(items, k, id, kind) {
    var ul = document.getElementById(id);
    items.filter(function (x) { return x.k === k; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 20)
      .forEach(function (x) { ul.appendChild(row(x, kind + ', ' + plural(x.n, 'sticker'))); });
  }

  // Plain SVG lines + a hover/touch marker (date, totals), no Chart.js (Victor 01.12: wanted the point and date back).
  // Two series (Victor 16.12): stickers and unique clubs, on one scale in pieces (Victor: clubs sit below stickers); chips switch either off, never both.
  function draw(rows) {
    var undated = 0, days = {}, first = {}, clubs0 = 0, cdays = {};
    rows.forEach(function (r) {
      var d = r.found ? r.found.slice(0, 10) : '';
      if (d) days[d] = (days[d] || 0) + 1; else undated++;
      if (r.club_id != null && (!(r.club_id in first) || d < first[r.club_id])) first[r.club_id] = d; // '' (undated) sorts first
    });
    Object.keys(first).forEach(function (id) { var d = first[id]; if (d) cdays[d] = (cdays[d] || 0) + 1; else clubs0++; });
    var keys = Object.keys(days).sort(), t = function (d) { return Date.parse(d); };
    var t0 = t(keys[0]), span = t(keys[keys.length - 1]) - t0 || 1, total = rows.length, ctotal = Object.keys(first).length;
    var n = undated, c = clubs0, ys = function (v) { return (100 - v / total * 100).toFixed(2); }, yc = function (v) { return (100 - v / total * 100).toFixed(2); };
    var ps = ['0,' + ys(n)], pc = ['0,' + yc(c)], marks = [];
    keys.forEach(function (d) { // a club's first day is always a sticker day, so the sticker days are every step of both lines
      n += days[d]; c += cdays[d] || 0; var x = (t(d) - t0) / span * 100;
      marks.push({ x: x, ys: ys(n), yc: yc(c), d: d, n: n, c: c }); ps.push(x.toFixed(2) + ',' + ys(n)); pc.push(x.toFixed(2) + ',' + yc(c));
    });
    var ls = 'M' + ps.join(' L'), lc = 'M' + pc.join(' L'), area = function (l, k) { return '<path d="' + l + ' L100,100 L0,100 Z" class="st-area st-' + k + '"/>'; },
      line = function (l, k) { return '<path d="' + l + '" class="st-line st-' + k + '" vector-effect="non-scaling-stroke"/>'; };
    chart.innerHTML = '<div class="st-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' // fills under both lines
      + area(ls, 's') + area(lc, 'c') + line(ls, 's') + line(lc, 'c') + '</svg></div>';
    var axis = SH.el('div', 'st-axis');
    for (var y = new Date(t0).getUTCFullYear() + 1, last = new Date(t0 + span).getUTCFullYear(); y <= last; y++) {
      var s = SH.el('span', null, String(y)); s.style.left = ((Date.UTC(y, 0, 1) - t0) / span * 100) + '%'; axis.appendChild(s);
    }
    chart.appendChild(axis);
    var cap = SH.el('figcaption', null, 'Total stickers by the date each one was found, and unique clubs by the date of their first sticker. '
      + plural(undated, 'sticker') + ' have no date and count from the start.');
    chart.appendChild(cap);
    var plot = chart.firstChild; plot.setAttribute('role', 'img');
    var cur = SH.el('i', 'st-cur'), dot = SH.el('i', 'st-dot st-s'), dotc = SH.el('i', 'st-dot st-dot--c st-c'), tip = SH.el('span', 'st-tip');
    [cur, dot, dotc, tip].forEach(function (e) { e.hidden = true; e.setAttribute('aria-hidden', 'true'); plot.appendChild(e); });
    var on = { s: true, c: true }, m = null;
    var label = function () {
      var p = [];
      if (on.s) p.push(plural(m.n, 'sticker'));
      if (on.c) p.push(plural(m.c, 'club'));
      tip.textContent = new Date(m.d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + ' · ' + p.join(' · ');
    };
    var show = function (e) {
      var r = plot.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100, lo = 0, hi = marks.length - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (marks[mid].x < x) lo = mid + 1; else hi = mid; } // first mark at or after x
      if (lo > 0 && x - marks[lo - 1].x < marks[lo].x - x) lo--;
      m = marks[lo];
      cur.style.left = dot.style.left = dotc.style.left = tip.style.left = m.x + '%'; dot.style.top = m.ys + '%'; dotc.style.top = m.yc + '%';
      label();
      tip.classList.toggle('st-tip--l', m.x > 70); // near the right edge the label opens to the left
      cur.hidden = dot.hidden = dotc.hidden = tip.hidden = false;
    };
    plot.addEventListener('pointermove', show); plot.addEventListener('pointerdown', show);
    plot.addEventListener('pointerleave', function () { cur.hidden = dot.hidden = dotc.hidden = tip.hidden = true; });
    plot.setAttribute('aria-label', 'From ' + fmt(undated) + ' to ' + fmt(total) + ' stickers and from ' + fmt(clubs0) + ' to ' + fmt(ctotal) + ' clubs, '
      + keys[0].slice(0, 4) + ' to ' + keys[keys.length - 1].slice(0, 4));
    // Series chips above the plot: both on by default, the last one on cannot be switched off
    var bar = SH.el('div', 'chips st-chips');
    [['s', 'Stickers'], ['c', 'Clubs']].forEach(function (k) {
      var b = SH.el('button', 'chip'), sw = SH.el('i', 'st-sw st-sw--' + k[0]);
      b.type = 'button'; b.setAttribute('aria-pressed', 'true'); sw.setAttribute('aria-hidden', 'true');
      b.appendChild(sw); b.appendChild(document.createTextNode(k[1]));
      b.onclick = function () {
        if (on[k[0]] && !on[k[0] === 's' ? 'c' : 's']) return;
        on[k[0]] = !on[k[0]]; b.setAttribute('aria-pressed', String(on[k[0]]));
        chart.classList.toggle('no-' + k[0], !on[k[0]]); if (m && !tip.hidden) label();
      };
      bar.appendChild(b);
    });
    chart.insertBefore(bar, plot);
  }

  // Owner only, the same gate as /admin.html: no session or not the owner → "This page is not here" (DESIGN 7b)
  var wait = document.getElementById('st-wait'), notHere = function () { wait.textContent = 'This page is not here'; };
  var hasToken = false; try { hasToken = !!localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token'); } catch (e) {}
  if (!hasToken) return notHere();
  var gone = setTimeout(function () { if (!SH.me) notHere(); }, 8000);

  function load() {
    chart.innerHTML = '<p class="muted">Loading…</p>';
    Promise.all([SH.index(), founds(0, [])]).then(function (r) {
      var items = r[0], count = function (k) { return items.filter(function (x) { return x.k === k; }).length; };
      document.getElementById('st-sum').textContent = fmt(r[1].length) + ' stickers from ' + fmt(count('club')) + ' clubs in ' + fmt(count('country')) + ' countries.';
      ['st-clubs', 'st-countries'].forEach(function (id) { document.getElementById(id).textContent = ''; });
      top(items, 'club', 'st-clubs', 'Club'); top(items, 'country', 'st-countries', 'Country'); draw(r[1]);
    }, function () {
      chart.textContent = ''; var p = SH.el('p', 'muted', 'Could not load. '), a = SH.el('a', null, 'Try again');
      a.href = '#'; a.onclick = function (e) { e.preventDefault(); load(); }; p.appendChild(a); chart.appendChild(p);
    });
  }
  SH.onMe(function () {
    clearTimeout(gone);
    SH.rpc('is_owner').then(function (yes) {
      if (!yes) return notHere();
      wait.parentNode.remove(); document.querySelector('.stats').hidden = false; load();
    }, function () { wait.textContent = 'Could not load. Try again'; });
  });
})();
