// v3 home: a random five in the hero (new five each visit) + the city map with a finder. Read-only, no requests to the DB.
// "My StickerHunt" for a member (SPEC: Home): up to 4 cards from what they follow and the collections they made, with "N new".
// N new = stickers approved (collection: items added) after last_seen_at, which mark_seen moves when the member opens that page.
// Visitor, or anything failing: the static block stays (heading + Sign in).
(function () {
  var box = document.querySelector('[data-my]');
  if (!box || !window.SH) return;
  var CARD_TYPES = { club: 1, city: 1, country: 1, collection: 1 }; // people are not collections: they stay on /me.html
  var plural = function (n, w) { return n.toLocaleString('en-GB') + ' ' + w + (n === 1 ? '' : 's'); };
  var img = function (u) { if (!u) return SH.el('i'); var i = SH.el('img'); i.src = u; i.alt = ''; i.loading = 'lazy'; return i; };
  var OWN_ICON = /^https:\/\/rbmeslzlbsolkxnvesqb\.supabase\.co\/storage\/v1\/object\/public\/stickers\/icons\//;

  function card(c) {
    var li = SH.el('li'), a = SH.el('a', 'cc'); a.href = c.url;
    var cov = SH.el('span', 'cover cover--col'), side = SH.el('span', 'col-s');
    cov.appendChild(img(c.imgs[0])); side.appendChild(img(c.imgs[1])); side.appendChild(img(c.imgs[2])); cov.appendChild(side);
    var ic = SH.el('span', 'col-flag' + (c.crest || c.svg ? ' col-crest' : ''));
    ic.setAttribute('aria-hidden', 'true');
    if (c.crest) { var ci = SH.el('img'); ci.src = c.crest; ci.alt = ''; ci.width = ci.height = 28; ic.appendChild(ci); }
    else if (c.svg) ic.innerHTML = c.svg; // static markup from SH.ICON
    else if (c.col) ic.appendChild(SH.colIcon(c.col));
    else ic.textContent = c.emoji || '⚽';
    cov.appendChild(ic);
    if (c.isPrivate) cov.appendChild(SH.el('span', 'tag tag--do badge', 'Private'));
    if (c.fresh) cov.appendChild(SH.el('span', 'tag tag--do badge badge--r', c.fresh + ' new'));
    var t1 = SH.el('span', 't1');
    if (c.flag) { var f = SH.el('span', 'flag', c.flag); f.setAttribute('aria-hidden', 'true'); t1.appendChild(f); }
    t1.appendChild(document.createTextNode(c.name));
    a.appendChild(cov); a.appendChild(t1); a.appendChild(SH.el('span', 't2', c.line));
    li.appendChild(a); return li;
  }

  function colCard(col, mine) {
    var items = (col.collection_items || []).slice().sort(function (x, y) { return x.added_at < y.added_at ? 1 : -1; });
    var by = mine ? 'By you' : 'By ' + ((col.profiles && col.profiles.display_name) || 'a member');
    return { url: '/c/' + col.id, name: col.name, col: col, emoji: col.icon_emoji, isPrivate: col.is_private, items: items,
      imgs: items.map(function (x) { return x.stickers && SH.thumb(x.stickers.image_url); }).filter(Boolean).slice(0, 3),
      line: by + ', ' + plural(items.length, 'sticker') };
  }

  function fill(db, follows, index) {
    var me = SH.actor();
    var byKey = {}; index.forEach(function (x) { byKey[x.k + ':' + x.key] = x; });
    var f = follows.filter(function (r) { return CARD_TYPES[r.target_type]; }).slice(0, 12); // ponytail: 12 count queries at most
    var colIds = f.filter(function (r) { return r.target_type === 'collection'; }).map(function (r) { return +r.target_key; });
    var COLS = 'id,name,icon_emoji,icon_url,is_private,owner_id,profiles(display_name),collection_items(added_at,stickers(image_url))';
    var ask = function (q) { return q.then(function (r) { if (r.error) throw r.error; return r; }); };
    return Promise.all([
      colIds.length ? ask(db.from('collections').select(COLS).in('id', colIds)) : { data: [] },
      ask(db.from('collections').select(COLS).eq('owner_id', me).order('created_at', { ascending: false }).limit(4)),
      Promise.all(f.map(function (r) {
        var since = r.last_seen_at || r.created_at, k = r.target_key, q;
        if (r.target_type === 'collection') q = db.from('collection_items').select('sticker_id', { count: 'exact', head: true }).eq('collection_id', +k).gt('added_at', since);
        else {
          q = db.from('stickers').select(r.target_type === 'country' ? 'id,clubs!inner(country)' : 'id', { count: 'exact', head: true }).eq('status', 'approved').gt('approved_at', since);
          q = r.target_type === 'club' ? q.eq('club_id', +k) : r.target_type === 'city' ? q.eq('city_slug', k) : q.eq('clubs.country', k);
        }
        return ask(q).then(function (x) { return x.count || 0; }, function () { return 0; }); // one failed count: no badge, not a broken block
      }))
    ]).then(function (res) {
      var cols = {}; (res[0].data || []).forEach(function (c) { cols[c.id] = c; });
      var cards = [];
      f.forEach(function (r, i) {
        var c;
        if (r.target_type === 'collection') { var col = cols[+r.target_key]; if (!col) return; c = colCard(col, col.owner_id === me); }
        else {
          var x = byKey[r.target_type + ':' + r.target_key]; if (!x) return;
          var kind = r.target_type === 'club' ? 'Club' : r.target_type === 'city' ? 'City' : 'Country';
          c = { url: x.url, name: SH.noFlag ? SH.noFlag(x.name) : x.name, imgs: x.imgs.slice(0, 3), line: kind + ', ' + plural(x.n, 'sticker'),
            flag: r.target_type === 'city' ? '' : SH.flag(x.cc), crest: x.iconUrl, svg: r.target_type === 'city' ? SH.ICON.city : r.target_type === 'club' ? SH.ICON.club : '' };
          if (r.target_type === 'country') { c.emoji = c.flag; c.flag = ''; }
        }
        c.fresh = res[2][i]; c.order = i; cards.push(c);
      });
      cards.sort(function (a, b) { return (b.fresh > 0) - (a.fresh > 0) || b.fresh - a.fresh || a.order - b.order; });
      var seen = {}; cards.forEach(function (c) { seen[c.url] = 1; });
      (res[1].data || []).forEach(function (col) { var c = colCard(col, true); if (!seen[c.url]) cards.push(c); });
      return cards.slice(0, 4);
    });
  }

  function member() {
    var head = box.querySelector('.head > a:last-child'), p = box.querySelector('p');
    if (head) head.textContent = 'See all'; // a member never sees "Sign in" here
    Promise.all([SH.db(), SH.loadFollows(), SH.index()]).then(function (r) { return fill(r[0], r[1], r[2]); }).then(function (cards) {
      if (!cards.length) { if (p) p.textContent = 'Follow clubs, cities and collections, and their new stickers show up here.'; return; }
      var ul = SH.el('ul', 'grid grid--c grid--row');
      cards.forEach(function (c) { ul.appendChild(card(c)); });
      if (p) p.replaceWith(ul); else box.appendChild(ul);
    }).catch(function () {
      if (p) p.textContent = 'Your follows and collections are on your page.';
    });
  }
  // this file loads after Leaflet (unpkg): sign-in may already be done by the time it runs
  if (SH.me) member(); else document.addEventListener('sh:me', member);
})();

(function () {
  // ── rotation ──
  var rot = document.querySelector('[data-rot]');
  var items = []; try { items = JSON.parse(rot.dataset.rot); } catch (e) {}
  if (rot && items.length > 1) {
    var five = items.slice().sort(function () { return Math.random() - 0.5; }).slice(0, 5); // ponytail: sort-shuffle is biased, fine for 5 of 40
    var esc = function (t) { var d = document.createElement('div'); d.textContent = t; return d.innerHTML; };
    rot.innerHTML = five.map(function (s, i) { return '<img src="' + s.img + '" alt=""' + (i ? ' loading="lazy"' : ' class="on"') + '>'; }).join('') +
      '<a class="rot-cap" href="/stickers/' + five[0].id + '.html"></a><span class="rot-n" role="group" aria-label="Stickers">' + five.map(function (_, i) { return '<button type="button" aria-label="Sticker ' + (i + 1) + '"' + (i ? '' : ' class="on"') + '></button>'; }).join('') + '</span>';
    var imgs = rot.querySelectorAll('img'), dots = rot.querySelectorAll('.rot-n button'), cap = rot.querySelector('.rot-cap'), n = 0;
    var show = function (i) {
      imgs[n].classList.remove('on'); dots[n].classList.remove('on'); n = i; imgs[n].classList.add('on'); dots[n].classList.add('on');
      var s = five[n]; cap.href = '/stickers/' + s.id + '.html';
      cap.innerHTML = '<b><span class="flag" aria-hidden="true">' + s.flag + '</span>' + esc(s.club) + '</b>' + (s.city ? '<span class="sm">Found in ' + esc(s.city) + '</span>' : '');
    };
    show(0);
    // every 5 s (Victor 01.12, 2 s was too fast; with reduced motion the fade is off in CSS, the change stays); a dot or a press on the
    // photo switches at once and restarts the 5 s
    var timer = 0, next = function () { show((n + 1) % five.length); };
    var run = function () { clearInterval(timer); timer = setInterval(function () { if (!document.hidden) next(); }, 5000); };
    dots.forEach(function (d, i) { d.addEventListener('click', function () { show(i); run(); }); });
    imgs.forEach(function (im) { im.addEventListener('click', function () { next(); run(); }); });
    run();
  }

  // ── city map ──
  var el = document.getElementById('map');
  if (!el || typeof L === 'undefined') return; // no Leaflet: the city links stay (DESIGN 7b)
  var pts = []; try { pts = JSON.parse(el.dataset.cities); } catch (e) {}
  if (!pts.length) return;
  var list = el.querySelector('.map-list');
  var map = L.map(el, { scrollWheelZoom: false, zoomControl: false }); // + / − top right: the city field covers top left
  L.control.zoom({ position: 'topright' }).addTo(map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  el.classList.add('is-on'); if (list) list.remove();
  var block = el.parentNode, peek = null, msg = null;
  var open = function (p) {
    if (!peek) { peek = document.createElement('a'); peek.className = 'peek'; block.appendChild(peek); }
    peek.href = '/cities/' + p.s + '.html';
    peek.innerHTML = '<img alt=""><span><b></b><br><span class="sm muted"></span></span>';
    var pi = peek.querySelector('img'); pi.src = p.i || p.img; pi.classList.toggle('crest', !!p.i); // the city's coat of arms when there is one
    peek.querySelector('b').textContent = p.n;
    peek.querySelector('.muted').textContent = p.c.toLocaleString('en-GB') + ' sticker' + (p.c === 1 ? '' : 's');
  };
  pts.forEach(function (p) { L.circleMarker([p.la, p.lo], { radius: Math.min(14, 5 + Math.sqrt(p.c)), color: '#1b1b1b', weight: 1, fillColor: '#1b1b1b', fillOpacity: 0.8 }).addTo(map).on('click', function () { open(p); }); });
  map.fitBounds(L.latLngBounds(pts.map(function (p) { return [p.la, p.lo]; })), { padding: [30, 30] });
  var form = block.querySelector('.mapfind');
  form.addEventListener('submit', function (e) {
    var q = form.q.value.trim().toLowerCase(); if (!q) { e.preventDefault(); return; } // empty query: nothing happens (DESIGN 7b)
    var p = pts.filter(function (x) { return x.n.toLowerCase() === q; })[0] || pts.filter(function (x) { return x.n.toLowerCase().indexOf(q) === 0; })[0];
    e.preventDefault();
    if (msg) { msg.remove(); msg = null; }
    if (!p) { msg = document.createElement('p'); msg.className = 'mapfind-msg'; msg.textContent = 'No stickers in this city yet'; block.appendChild(msg); return; }
    map.setView([p.la, p.lo], 12); open(p);
  });
})();

// Help identify: a random sticker without a club on each visit (the HTML holds up to 24; the first one is the no-JS frame).
(function () {
  var box = document.querySelector('[data-idf]'); if (!box) return;
  var all; try { all = JSON.parse(box.dataset.idf); } catch (e) { return; }
  if (!all || all.length < 2) return;
  var x = all[Math.floor(Math.random() * all.length)], url = '/stickers/' + x.id + '.html';
  var img = box.querySelector('.idf-h-big img'), lead = box.querySelector('.idf-h-txt .lead');
  img.src = x.img; img.alt = 'Sticker #' + x.id + ', club unknown' + (x.city ? ', ' + x.city : '');
  box.querySelector('.idf-h-big .t2').textContent = x.city || '';
  lead.textContent = (x.t ? x.t + '. ' : '') + 'Name the club if you know it.';
  box.querySelectorAll('.idf-h a[href^="/stickers/"]').forEach(function (a) { a.href = url; });
})();
