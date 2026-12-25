// v3 search on top of js/v3-app.js (SH): /search.html?q= (noindex) and the filters of /collections/ (static, indexed).
// Clubs, countries and cities come from /search-index.json (SH.index); collections of people from REST (public only).
// Every string goes in via textContent; the only innerHTML is SH.ICON (static markup).
(function () {
  if (!window.SH) return;
  var el = SH.el, K = SH.KIND, STEP = 24;
  var plural = function (n, w) { return n.toLocaleString('en-GB') + ' ' + w + (n === 1 ? '' : 's'); };

  function card(it) {
    var li = el('li'), a = el('a', 'cc'); a.href = it.url;
    var cov = el('span', 'cover cover--col'), side = el('span', 'col-s');
    var im = function (u) { if (!u) return el('i'); var i = el('img'); i.src = u; i.alt = ''; i.width = i.height = 300; i.loading = 'lazy'; i.decoding = 'async'; return i; };
    cov.appendChild(im(it.imgs[0])); side.appendChild(im(it.imgs[1])); side.appendChild(im(it.imgs[2])); cov.appendChild(side);
    var b = el('span', it.k === 'club' || it.k === 'city' ? 'col-flag col-crest' : 'col-flag');
    if (it.iconUrl) { var ci = el('img'); ci.src = it.iconUrl; ci.alt = ''; ci.width = ci.height = 28; ci.loading = 'lazy'; b.appendChild(ci); } // crest / coat of arms
    else if (it.col) b.appendChild(SH.colIcon(it.col));
    else if (SH.ICON[it.k]) b.innerHTML = SH.ICON[it.k]; else b.textContent = it.k === 'country' ? SH.flag(it.cc) : (it.icon || '⚽');
    b.setAttribute('aria-hidden', 'true'); cov.appendChild(b);
    var t1 = el('span', 't1');
    if (it.k === 'club' && SH.flag(it.cc)) { var f = el('span', 'flag', SH.flag(it.cc)); f.setAttribute('aria-hidden', 'true'); t1.appendChild(f); }
    t1.appendChild(document.createTextNode(it.name));
    a.appendChild(cov); a.appendChild(t1); a.appendChild(el('span', 't2', it.line || K[it.k][0] + ', ' + plural(it.n, 'sticker')));
    li.appendChild(a); return li;
  }
  // collections of people → the same shape as index items
  function fromRest(c) {
    var items = c.collection_items || [], n = items.length;
    return { k: 'collection', name: c.name, icon: c.icon_emoji, col: c, url: '/c/' + c.id, n: n, newest: c.id, cc: '', f: SH.fold(c.name),
      imgs: items.map(function (x) { return x.stickers && SH.thumb(x.stickers.image_url); }).filter(Boolean).slice(0, 3),
      line: 'By ' + ((c.profiles && c.profiles.display_name) || 'a member') + ', ' + plural(n, 'sticker') };
  }
  // Grows a grid STEP at a time as the loader scrolls into view (DESIGN §5 endless feed).
  function endless(ul, after, list, draw) {
    var shown = 0, p = el('p', 'loader', 'More load as you scroll'), io;
    var more = function () { list.slice(shown, shown + STEP).forEach(function (x) { ul.appendChild(draw(x)); }); shown += STEP; if (shown >= list.length) { p.remove(); if (io) io.disconnect(); } };
    ul.textContent = ''; more();
    if (shown < list.length) {
      after.after(p);
      io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) more(); }, { rootMargin: '600px' }); io.observe(p);
    }
    return function () { p.remove(); if (io) io.disconnect(); };
  }
  function chips(parent, opts, on) { // opts: [[value, label, count]]
    var box = el('div', 'chips'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Kind');
    opts.forEach(function (o, i) {
      var b = el('button', 'chip', o[1]); b.type = 'button'; b.setAttribute('aria-pressed', i ? 'false' : 'true');
      b.appendChild(el('span', 'num', o[2].toLocaleString('en-GB')));
      b.addEventListener('click', function () { box.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); }); on(o[0]); });
      box.appendChild(b);
    });
    parent.appendChild(box); return box;
  }

  // ── /collections/: page 1 only (numbered pages stay as written, A to Z, for search engines) ──
  var grid = document.getElementById('cl-grid');
  if (grid && location.pathname === '/collections/') {
    var head = document.getElementById('cl'), cs = document.getElementById('cs'), stop = function () {};
    Promise.all([SH.index(), SH.get('collections?select=id,name,icon_emoji,profiles(display_name),collection_items(stickers(image_url))&is_private=eq.false&order=created_at.desc&limit=200').catch(function () { return []; })])
      .then(function (r) {
        var all = r[0].concat(r[1].map(fromRest)), kind = 'all';
        var count = function (k) { return all.filter(function (x) { return x.k === k; }).length; };
        var opts = [['all', 'All', all.length], ['club', 'Clubs', count('club')], ['country', 'Countries', count('country')], ['city', 'Cities', count('city')], ['collection', 'Made by people', count('collection')]]
          .filter(function (o) { return o[2]; });
        chips(head, opts, function (k) { kind = k; draw(); });
        var fl = el('div', 'filters'), sel = function (id, label, list) {
          var l = el('label', 'visually-hidden', label), s = el('select'); l.htmlFor = s.id = id;
          list.forEach(function (o) { var x = el('option', null, o[1]); x.value = o[0]; s.appendChild(x); });
          s.addEventListener('change', draw); fl.appendChild(l); fl.appendChild(s); return s;
        };
        var countries = all.filter(function (x) { return x.k === 'country'; }).sort(function (a, b) { return a.name.localeCompare(b.name, 'en'); });
        var cSel = sel('cl-c', 'Country', [['', 'Country: any']].concat(countries.map(function (c) { return [c.cc, c.name]; })));
        var oSel = sel('cl-o', 'Order', [['n', 'Most stickers first'], ['az', 'A to Z'], ['new', 'Newest first']]);
        head.appendChild(fl);
        var pager = document.querySelector('[data-pager]'); if (pager) pager.remove(); // the endless list replaces it
        var empty = el('div'); empty.hidden = true; empty.appendChild(el('p', null, 'No collections match'));
        var clear = el('button', 'btn', 'Clear filters'); clear.type = 'button'; empty.appendChild(clear); grid.after(empty);
        clear.addEventListener('click', function () { cs.value = ''; cSel.value = ''; head.querySelector('.chip').click(); });
        cs.form.addEventListener('submit', function (e) { e.preventDefault(); draw(); }); // here the field searches only collections
        var t = 0; cs.addEventListener('input', function () { clearTimeout(t); t = setTimeout(draw, 150); });
        function draw() {
          var q = cs.value.trim(), list = SH.fold(q).length >= 2 ? SH.match(all, q) : all.slice();
          list = list.filter(function (x) { return (kind === 'all' || x.k === kind) && (!cSel.value || x.cc === cSel.value); });
          if (oSel.value === 'az') list.sort(function (a, b) { return a.name.localeCompare(b.name, 'en'); });
          else if (oSel.value === 'new') list.sort(function (a, b) { return b.newest - a.newest; });
          else if (!q) list.sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name, 'en'); }); // a search keeps its ranking
          stop(); empty.hidden = !!list.length; stop = endless(grid, grid, list, card);
        }
        draw();
      }).catch(function (e) { if (window.console) console.warn('collections filters off:', e); }); // index down: the static A to Z page stays
    return;
  }

  // ── /search.html?q= ──
  var sr = document.getElementById('sr'); if (!sr) return;
  var q = (new URLSearchParams(location.search).get('q') || '').trim().slice(0, 80), sq = document.getElementById('sq');
  sq.value = q;
  if (SH.fold(q).length < 2) { sq.focus(); return; }
  document.getElementById('sr-h').textContent = q; // no flag can come in: h1 is what the person typed
  document.title = q + ' | Search | StickerHunt';
  var wait = el('p', 'muted', 'Searching…'); sr.appendChild(wait);
  var main = sr.parentNode, blocks = [];

  Promise.all([SH.index(), SH.findCollections(q, 24).catch(function () { return []; })]).then(function (r) {
    wait.remove();
    var hits = SH.match(r[0], q), guess = hits.typo && !r[1].length;
    var found = (hits.typo && !guess ? [] : hits).concat(r[1].map(fromRest)); // an exact collection name beats guesses
    if (!found.length || guess) {
      sr.appendChild(el('p', 'intro', guess ? 'No exact match. The closest names are below. If yours is not there, add its first sticker.'
        : 'Nothing found. If you have a photo of a sticker of this club, add it: its collection appears with the first sticker.'));
      var row = el('div', 'actrow'), add = el('a', 'btn btn--primary', 'Add a sticker'), see = el('a', 'btn btn--strong', 'See all collections');
      add.href = '/add.html'; see.href = '/collections/'; row.appendChild(add); if (!guess) row.appendChild(see); sr.appendChild(row);
      if (!guess) return;
    }
    var kinds = ['club', 'city', 'country', 'collection'].filter(function (k) { return found.some(function (x) { return x.k === k; }); });
    var of = function (k) { return found.filter(function (x) { return x.k === k; }); };
    chips(sr, [['all', 'All', found.length]].concat(kinds.map(function (k) { return [k, K[k][1], of(k).length]; })), show);
    var stopFeed = function () {};
    function section(title, id, cls) {
      var s = el('section', cls), h = el('div', 'head'), h2 = el('h2', null, title); h2.id = id;
      s.setAttribute('aria-labelledby', id); h.appendChild(h2); s.appendChild(h); main.appendChild(s); blocks.push(s); return s;
    }
    function show(k) {
      blocks.forEach(function (b) { b.remove(); }); blocks = []; stopFeed();
      (k === 'all' ? kinds : [k]).forEach(function (kk) {
        var s = section(K[kk][1], 'r-' + kk, 'tight'), ul = el('ul', 'grid grid--c'); s.appendChild(ul);
        if (k === 'all') of(kk).slice(0, 4).forEach(function (x) { ul.appendChild(card(x)); });
        else stopFeed = endless(ul, ul, of(kk), card);
      });
      if (k === 'all') feed(found);
    }
    // Stickers of the clubs and cities found, newest first (the same grouping as their pages: club_id; city = start of location)
    function feed(list) {
      var clubs = list.filter(function (x) { return x.k === 'club'; }).slice(0, 30).map(function (x) { return x.key; });
      var cities = list.filter(function (x) { return x.k === 'city'; }).slice(0, 5).map(function (x) { return 'location.ilike."' + x.name.replace(/["\\*%,()]/g, '') + '*"'; });
      var or = (clubs.length ? ['club_id.in.(' + clubs.join(',') + ')'] : []).concat(cities);
      if (!or.length) return;
      var s = section('Stickers', 'r-s'), ul = el('ul', 'grid'); s.appendChild(ul);
      var off = 0, busy = false, p = el('p', 'loader', 'More stickers load as you scroll'), io;
      function page() {
        if (busy) return; busy = true;
        SH.get('stickers?select=id,image_url,location,clubs(name,country)&status=eq.approved&or=' + encodeURIComponent('(' + or.join(',') + ')') + '&order=id.desc&limit=' + STEP + '&offset=' + off)
          .then(function (rows) {
            rows.forEach(function (x) {
              var li = el('li'), a = el('a', 'tile'); a.href = '/stickers/' + x.id + '.html';
              var i = el('img'); i.src = SH.thumb(x.image_url); i.alt = ''; i.width = i.height = 300; i.loading = 'lazy'; a.appendChild(i);
              var club = x.clubs ? SH.noFlag(x.clubs.name) : 'Club unknown', t1 = el('span', 't1');
              if (x.clubs && SH.flag(x.clubs.country.toUpperCase())) { var f = el('span', 'flag', SH.flag(x.clubs.country.toUpperCase())); f.setAttribute('aria-hidden', 'true'); t1.appendChild(f); }
              t1.appendChild(document.createTextNode(club)); a.appendChild(t1); a.appendChild(el('span', 't2', String(x.location || '').split(',')[0]));
              li.appendChild(a); ul.appendChild(li);
            });
            off += rows.length; busy = false;
            if (rows.length < STEP) { p.remove(); if (io) io.disconnect(); if (!off) s.remove(); }
          }, function () { busy = false; p.remove(); if (io) io.disconnect(); if (!off) s.remove(); });
      }
      s.appendChild(p); io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) page(); }, { rootMargin: '600px' }); io.observe(p);
      stopFeed = function () { if (io) io.disconnect(); };
    }
    show('all');
  }, function () { wait.textContent = 'Search is not available right now. Try again'; });
})();
