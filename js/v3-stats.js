// /stickerstat.html: growth line + top 20 clubs and countries. Clubs and countries come from /search-index.json
// (same counts as the collections), the line from stickers.found. Every DB string goes in via textContent.
(function () {
  var fmt = function (n) { return n.toLocaleString('en-GB'); };
  var plural = function (n, w) { return fmt(n) + ' ' + w + (n === 1 ? '' : 's'); };
  var chart = document.getElementById('st-chart');

  function founds(off, acc) { // 1000 rows per request (PostgREST max)
    return SH.get('stickers?select=found&order=id&limit=1000&offset=' + off).then(function (r) {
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

  // ponytail: plain SVG line, no Chart.js and no hover tooltip; add a tooltip if people ask for exact dates
  function draw(rows) {
    var undated = 0, days = {};
    rows.forEach(function (r) { if (r.found) { var d = r.found.slice(0, 10); days[d] = (days[d] || 0) + 1; } else undated++; });
    var keys = Object.keys(days).sort(), t = function (d) { return Date.parse(d); };
    var t0 = t(keys[0]), span = t(keys[keys.length - 1]) - t0 || 1, total = rows.length, n = undated, pts = ['0,' + (100 - undated / total * 100).toFixed(2)];
    keys.forEach(function (d) { n += days[d]; pts.push(((t(d) - t0) / span * 100).toFixed(2) + ',' + (100 - n / total * 100).toFixed(2)); });
    var line = 'M' + pts.join(' L');
    chart.innerHTML = '<div class="st-plot"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
      + '<path d="' + line + ' L100,100 L0,100 Z" class="st-area"/><path d="' + line + '" class="st-line" vector-effect="non-scaling-stroke"/></svg></div>';
    var axis = SH.el('div', 'st-axis');
    for (var y = new Date(t0).getUTCFullYear() + 1, last = new Date(t0 + span).getUTCFullYear(); y <= last; y++) {
      var s = SH.el('span', null, String(y)); s.style.left = ((Date.UTC(y, 0, 1) - t0) / span * 100) + '%'; axis.appendChild(s);
    }
    chart.appendChild(axis);
    var cap = SH.el('figcaption', null, 'Total stickers by the date each one was found. ' + plural(undated, 'sticker') + ' have no date and count from the start.');
    chart.appendChild(cap);
    var plot = chart.firstChild; plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', 'From ' + fmt(undated) + ' to ' + fmt(total) + ' stickers, ' + keys[0].slice(0, 4) + ' to ' + keys[keys.length - 1].slice(0, 4));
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
