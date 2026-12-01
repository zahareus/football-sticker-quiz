// v3 people pages on top of js/v3-app.js (SH), all noindex and drawn in the browser (SPEC §2):
//   /me.html           my profile: Stickers (incl. In review / Not accepted), Collections (+ New), Following, Followers; Edit profile, Sign out
//   /u.html?id=<uuid>  someone's profile: Stickers, Collections (public only); Follow
//   /c/<n> (rewrite → api/c.js → c.html; old /c.html?id=<n> works too)     a collection: own → Edit / Delete; others → Follow. A private one of someone else = "not here".
// Every DB string goes in via textContent. Signed-in reads go with the person's token (RLS shows own private rows).
(function () {
  if (!window.SH) return;
  var root = document.querySelector('main'), wait = document.getElementById('pp-wait');
  var put = function (x) { root.insertBefore(x, wait.parentNode); }; // straight into <main>: v3.css spaces main > section
  var cpath = location.pathname.match(/^\/c\/(\d{1,18})\/?$/); // /c/<id>: a collection's own address (Victor 01.12)
  var page = cpath ? 'c' : location.pathname.replace(/^\/|\.html$/g, ''), q = new URLSearchParams(location.search);
  var SBP = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/';
  var PEND = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
  var el = SH.el, nf = SH.noFlag;
  var flagOf = function (s) { var m = String(s || '').match(/\p{Regional_Indicator}{2}/u); return m ? m[0] : ''; };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  var say = function (t) { wait.textContent = t; wait.hidden = !t; };
  var notHere = function () { say('This page is not here'); };

  // Same thumbnails as the static tiles (scripts/v3/pages.js squareImg → /img/…_thumb.webp)
  function thumb(u) {
    if (!u || u.indexOf(SBP) !== 0) return u;
    return '/img/' + u.slice(SBP.length).replace(/%2F/gi, '/').replace(/\.[^./]+$/, '') + '_thumb.webp?v=2026-05-27';
  }
  // REST with the person's token when signed in, the public key otherwise
  function rest(path) {
    if (!SH.me) return SH.get(path);
    return SH.db().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      var t = r.data.session && r.data.session.access_token;
      if (!t) return SH.get(path);
      return fetch(SH.SB + '/rest/v1/' + path, { headers: { apikey: SH.KEY, Authorization: 'Bearer ' + t } })
        .then(function (x) { if (!x.ok) throw new Error(x.status); return x.json(); });
    });
  }
  var inList = function (a) { return 'in.(' + a.map(function (x) { return encodeURIComponent('"' + String(x).replace(/"/g, '') + '"'); }).join(',') + ')'; };

  // ── tiles and rows (the same markup as the static pages) ──
  function tile(href, src, club, t2) {
    var li = el('li'), a = el('a', 'tile'); a.href = href;
    if (src) { var i = el('img'); i.src = src; i.alt = ''; i.width = i.height = 300; i.loading = 'lazy'; a.appendChild(i); }
    else a.appendChild(el('span', 'cover'));
    var t1 = el('span', 't1'), f = flagOf(club);
    if (f) { var fs = el('span', 'flag', f); fs.setAttribute('aria-hidden', 'true'); t1.appendChild(fs); }
    t1.appendChild(document.createTextNode(club ? nf(club) : 'Club unknown'));
    a.appendChild(t1); a.appendChild(el('span', 't2', t2 || ''));
    li.appendChild(a); return li;
  }
  function plusTile(href, t1, t2, onClick) {
    var li = el('li'), a = el('a', 'tile'); a.href = href;
    var c = el('span', 'cover cover--empty');
    c.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 4v12M4 10h12"/></svg>'; // static markup
    a.appendChild(c); a.appendChild(el('span', 't1', t1)); a.appendChild(el('span', 't2', t2));
    if (onClick) a.addEventListener('click', function (e) { e.preventDefault(); onClick(); });
    li.appendChild(a); return li;
  }
  function card(col, mine) {
    var li = el('li'), a = el('a', 'cc'); a.href = '/c/' + col.id;
    var cov = el('span', 'cover cover--col'), side = el('span', 'col-s');
    var imgs = (col.collection_items || []).map(function (x) { return x.stickers && x.stickers.image_url; }).filter(Boolean);
    var im = function (u) { if (!u) return el('i'); var i = el('img'); i.src = thumb(u); i.alt = ''; i.loading = 'lazy'; return i; };
    cov.appendChild(im(imgs[0])); side.appendChild(im(imgs[1])); side.appendChild(im(imgs[2])); cov.appendChild(side);
    var ic = el('span', 'col-flag'); ic.appendChild(SH.colIcon(col)); ic.setAttribute('aria-hidden', 'true'); cov.appendChild(ic);
    if (col.is_private) cov.appendChild(el('span', 'tag tag--do badge', 'Private'));
    var n = (col.collection_items || []).length;
    a.appendChild(cov); a.appendChild(el('span', 't1', col.name));
    a.appendChild(el('span', 't2', (mine ? 'By you, ' : '') + plural(n, 'sticker')));
    li.appendChild(a); return li;
  }
  function row(href, ico, name, line, followKey) {
    var li = el('li'), a = el('a', 'prow'); a.href = href;
    a.appendChild(ico); var t = el('span'); t.appendChild(el('b', null, name)); t.appendChild(el('small', null, line)); a.appendChild(t);
    li.appendChild(a);
    if (followKey) { var b = el('a', 'btn btn--sm', 'Follow'); b.href = '/me.html'; b.dataset.action = 'follow'; b.dataset.key = followKey; b.setAttribute('aria-label', 'Follow ' + name); li.appendChild(b); }
    return li;
  }
  var ICONS = SH.SB + '/storage/v1/object/public/stickers/icons/';
  var crest = function (u) { if (!u || u.indexOf(ICONS) !== 0) return null; var i = el('img', 'crest'); i.src = u; i.alt = ''; return i; }; // own Storage only
  var ico = function (t) { var s = el('span', 'ico', t); s.setAttribute('aria-hidden', 'true'); return s; };
  var avatar = function (p, cls) {
    if (p && p.avatar_url) { var i = el('img', cls || 'ini'); i.src = p.avatar_url; i.alt = ''; i.referrerPolicy = 'no-referrer'; return i; }
    var s = el('span', cls || 'ini', ((p && p.display_name) || '?').charAt(0).toUpperCase()); s.setAttribute('aria-hidden', 'true'); return s;
  };
  function grid(items) { var ul = el('ul', 'grid'); items.forEach(function (x) { ul.appendChild(x); }); return ul; }
  function head(cover, kind, title, line, about, actions) {
    var h = el('section', 'chead'); h.appendChild(cover);
    var id = el('div', 'chead-id'); if (kind) id.appendChild(kind);
    var h1 = el('h1', null, title); id.appendChild(h1); if (line) id.appendChild(el('p', 'sm muted num', line));
    h.appendChild(id);
    var b = el('div', 'chead-body'); if (about) b.appendChild(el('p', 'about', about)); h.appendChild(b); // always there: the actions keep their row
    var act = el('div', 'chead-act'); actions.forEach(function (x) { act.appendChild(x); }); h.appendChild(act);
    return h;
  }
  function btn(text, cls, fn) { var b = el('button', 'btn ' + (cls || ''), text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function shareBtn() {
    var a = el('a', 'btn btn--icon'); a.href = location.href; a.dataset.action = 'share'; a.setAttribute('aria-label', 'Share');
    a.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v10M6 7l4-4 4 4"/><path d="M4 11v5h12v-5"/></svg>'; // static markup
    return a;
  }

  // ── a profile ──
  function profile(uid, mine) {
    Promise.all([
      rest('profiles?select=id,display_name,avatar_url,country&id=eq.' + uid),
      rest('stickers?select=id,image_url,location,clubs(name)&author_id=eq.' + uid + '&order=id.desc&limit=1000'), // ponytail: one request; the biggest author has 431. Paginate if anyone nears 1000 (PostgREST max rows)
      rest('collections?select=id,name,icon_emoji,icon_url,is_private,collection_items(added_at,stickers(image_url))&collection_items.order=added_at.desc&owner_id=eq.' + uid + '&order=created_at.desc'), // ponytail: all items to count them; people's collections are small
      mine ? SH.rpc('my_stickers', {}, true) : Promise.resolve([]),
      rest('follows?select=follower_id&target_type=eq.user&target_key=eq.' + uid + '&limit=1000') // follower lists are public (014)
    ]).then(function (r) {
      var p = r[0][0]; if (!p) return notHere();
      var stickers = r[1], cols = r[2], waiting = r[3];
      return (p.country ? SH.get('countries?select=name&code=eq.' + encodeURIComponent(p.country)) : Promise.resolve([])).then(function (c) {
        say('');
        document.title = (mine ? 'My StickerHunt' : p.display_name || 'Member') + ' | StickerHunt';
        var cover = el('span', 'cover cover--author'); cover.appendChild(avatar(p, ''));
        var kind = mine ? el('p', 'kind', 'My StickerHunt') : el('p', 'kind', 'Member');
        var n = stickers.length;
        var line = (n >= 1000 ? '1000+ stickers' : plural(n, 'sticker')) + ' added, ' + plural(cols.length, 'collection') + ', ' + plural(r[4].length, 'follower');
        var about = c[0] ? 'From ' + c[0].name + '.' : '';
        var acts = mine ? [btn('Edit profile', '', function () { edit(p); }), shareBtn()]
          : [SH.me && SH.me.id === uid ? null : (function () { var b = el('a', 'btn btn--primary', 'Follow'); b.href = '/me.html'; b.dataset.action = 'follow'; b.dataset.key = 'user:' + uid; return b; })(), shareBtn()].filter(Boolean);
        put(head(cover, kind, p.display_name || 'Member', line, about, acts));
        var tabs = mine ? ['Stickers', 'Collections', 'Following', 'Followers'] : ['Stickers', 'Collections'];
        var nav = el('nav', 'tabs'); nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'Profile');
        var body = el('section'); body.setAttribute('aria-live', 'polite');
        var show = function (t) {
          nav.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-selected', String(b.textContent === t)); });
          body.textContent = '';
          if (t === 'Stickers') stickersTab(body, stickers, waiting, mine);
          if (t === 'Collections') collectionsTab(body, cols, mine);
          if (t === 'Following') followingTab(body);
          if (t === 'Followers') followersTab(body, uid);
          history.replaceState(null, '', location.pathname + location.search + '#' + t.toLowerCase());
        };
        tabs.forEach(function (t) { var b = el('button', null, t); b.type = 'button'; b.setAttribute('role', 'tab'); b.addEventListener('click', function () { show(t); }); nav.appendChild(b); });
        put(nav); put(body);
        var want = (location.hash.slice(1) || '').toLowerCase();
        show(tabs.filter(function (t) { return t.toLowerCase() === want; })[0] || (mine ? 'Collections' : 'Stickers'));
        SH.markFollows(root);
      });
    }).catch(function (err) { if (!SH.lost(err, root)) say('Could not load. Try again'); });
  }

  function stickersTab(body, stickers, waiting, mine) {
    var items = mine ? [plusTile('/add.html', 'Add a sticker', 'Found one? Add it here')] : [];
    var STATE = { pending: 'In review', rejected: 'Not accepted' };
    var pend = waiting.map(function (s) { return s.image_url.indexOf(PEND) === 0 ? decodeURIComponent(s.image_url.slice(PEND.length)) : null; }).filter(Boolean);
    (pend.length ? SH.db().then(function (c) { return c.storage.from('stickers-pending').createSignedUrls(pend, 3600); }).then(function (r) { return r.data || []; }).catch(function () { return []; }) : Promise.resolve([]))
      .then(function (signed) {
        var by = {}; signed.forEach(function (x) { if (x.signedUrl) by[x.path] = x.signedUrl; });
        waiting.forEach(function (s) { // the ones that need action stand first, a state instead of the city
          var path = s.image_url.indexOf(PEND) === 0 ? decodeURIComponent(s.image_url.slice(PEND.length)) : '';
          items.push(tile('/s.html?id=' + s.id, by[path] || thumb(s.image_url), s.club_name, STATE[s.status] || s.status));
        });
        stickers.forEach(function (s) { items.push(tile('/stickers/' + s.id + '.html', thumb(s.image_url), s.clubs && s.clubs.name, String(s.location || '').split(',')[0])); });
        if (items.length) body.appendChild(grid(items)); else body.appendChild(el('p', 'muted', 'No stickers yet'));
      });
  }
  function collectionsTab(body, cols, mine) {
    var items = mine ? [plusTile('#', 'New collection', 'Public or private', function () {
      SH.collectionForm({ title: 'Create a collection', submit: 'Create the collection', done: function (v) {
        return SH.createCollection(v).then(function (id) { location.href = '/c/' + id; });
      } });
    })] : [];
    cols.forEach(function (c) { items.push(card(c, mine)); });
    var ul = grid(items); ul.className = 'grid grid--c';
    if (items.length) body.appendChild(ul); else body.appendChild(el('p', 'muted', 'No public collections yet'));
  }
  function followingTab(body) {
    SH.loadFollows().then(function (rows) {
      if (!rows.length) { body.appendChild(el('p', 'muted', 'Nothing here yet. Follow clubs, cities and people to see them here')); return; }
      var keys = {}; rows.forEach(function (r) { (keys[r.target_type] = keys[r.target_type] || []).push(r.target_key); });
      var L = [
        ['user', 'People', function (k) { return rest('profiles?select=id,display_name,avatar_url&id=' + inList(k)).then(function (x) { return x.map(function (p) { return row('/u.html?id=' + p.id, avatar(p), p.display_name || 'Member', 'Member', 'user:' + p.id); }); }); }],
        ['club', 'Clubs', function (k) { return SH.get('clubs?select=id,name,icon_url&id=' + inList(k)).then(function (x) { return x.map(function (c) { return row('/clubs/' + c.id + '.html', crest(c.icon_url) || ico(flagOf(c.name) || '⚽'), nf(c.name), 'Club', 'club:' + c.id); }); }); }],
        ['country', 'Countries', function (k) { return SH.get('countries?select=code,name,flag&code=' + inList(k)).then(function (x) { return x.map(function (c) { return row('/countries/' + c.code + '.html', ico(c.flag || ''), c.name, 'Country', 'country:' + c.code); }); }); }],
        ['city', 'Cities', function (k) { return SH.get('cities?select=slug,name,icon_url&slug=' + inList(k)).then(function (x) { return x.map(function (c) { return row('/cities/' + c.slug + '.html', crest(c.icon_url) || ico('📍'), c.name, 'City', 'city:' + c.slug); }); }); }],
        ['collection', 'Collections', function (k) { return rest('collections?select=id,name,icon_emoji,icon_url&id=' + inList(k)).then(function (x) { return x.map(function (c) { var ci = ico(''); ci.appendChild(SH.colIcon(c)); return row('/c/' + c.id, ci, c.name, 'Collection', 'collection:' + c.id); }); }); }]
      ].filter(function (g) { return keys[g[0]]; }); // an empty block is removed (DESIGN 7b)
      return Promise.all(L.map(function (g) { return g[2](keys[g[0]]); })).then(function (lists) {
        lists.forEach(function (rowsOf, i) {
          if (!rowsOf.length) return;
          body.appendChild(el('h2', 'list-label', L[i][1]));
          var ul = el('ul', 'part'); rowsOf.forEach(function (x) { ul.appendChild(x); }); body.appendChild(ul);
        });
        SH.markFollows(body);
      });
    }).catch(function () { body.appendChild(el('p', 'muted', 'Could not load. Try again')); });
  }
  function followersTab(body, uid) {
    rest('follows?select=follower_id&target_type=eq.user&target_key=eq.' + uid + '&order=created_at.desc&limit=200').then(function (f) {
      if (!f.length) { body.appendChild(el('p', 'muted', 'No followers yet')); return; }
      return rest('profiles?select=id,display_name,avatar_url&id=' + inList(f.map(function (x) { return x.follower_id; }))).then(function (ps) {
        var ul = el('ul', 'part');
        ps.forEach(function (p) { var li = row('/u.html?id=' + p.id, avatar(p), p.display_name || 'Member', 'Member', 'user:' + p.id); var b = li.querySelector('.btn'); b.dataset.back = '1'; ul.appendChild(li); });
        body.appendChild(ul); SH.markFollows(body);
        ul.querySelectorAll('[data-back]').forEach(function (b) { if (b.textContent === 'Follow') b.textContent = 'Follow back'; });
      });
    }).catch(function () { body.appendChild(el('p', 'muted', 'Could not load. Try again')); });
  }

  function edit(p) {
    var d = SH.dialog('Edit profile');
    var form = el('form', 'stack'); form.noValidate = true;
    var field = function (id, label, e) { var f = el('div', 'field'), l = el('label', null, label); l.htmlFor = e.id = id; f.appendChild(l); f.appendChild(e); return f; };
    var name = el('input'); name.maxLength = 40; name.value = p.display_name || '';
    var cc = el('select'); var none = el('option', null, 'Not shown'); none.value = ''; cc.appendChild(none);
    SH.get('countries?select=code,name&order=name').then(function (cs) {
      cs.forEach(function (c) { var o = el('option', null, c.name); o.value = c.code; cc.appendChild(o); }); cc.value = p.country || '';
    }).catch(function () {});
    var nameF = field('pn', 'Name', name), err = el('p', 'err'); err.hidden = true; nameF.appendChild(err);
    // avatar (032 set_avatar): a square 256 px image into the profile's own folder; previewed before Save
    var blob = null, av = el('div', 'icon-row'), pic = el('span', 'icon-big'), file = el('input'), aerr = el('p', 'err'); aerr.hidden = true;
    var drawPic = function (src) { pic.textContent = ''; if (src) { var i = el('img', 'colimg'); i.src = src; i.alt = ''; i.referrerPolicy = 'no-referrer'; pic.appendChild(i); } else pic.textContent = (p.display_name || '?').charAt(0).toUpperCase(); };
    drawPic(p.avatar_url); file.type = 'file'; file.accept = 'image/*'; file.hidden = true; pic.setAttribute('aria-hidden', 'true');
    var up = el('button', 'btn btn--sm', 'Change photo'); up.type = 'button'; up.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = ''; if (!f) return; aerr.hidden = true;
      SH.squareIcon(f).then(function (b) { blob = b; drawPic(URL.createObjectURL(b)); }, function () { aerr.textContent = 'This image cannot be read here. Try a JPG or PNG'; aerr.hidden = false; });
    });
    [pic, up, file].forEach(function (x) { av.appendChild(x); });
    var go = el('button', 'btn btn--primary btn--wide', 'Save'); go.type = 'submit';
    var out = btn('Sign out', 'btn--wide', function () { SH.db().then(function (c) { try { localStorage.removeItem('sh-act-as'); } catch (e) {} return c.auth.signOut(); }).then(function () { location.href = '/'; }); });
    [av, aerr, nameF, field('pc', 'Country', cc), go, out].forEach(function (x) { form.appendChild(x); });
    form.addEventListener('submit', function (e) {
      e.preventDefault(); err.hidden = true;
      var n = name.value.trim(); if (!n) { err.textContent = 'Give your name'; err.hidden = false; return; }
      go.disabled = true;
      (blob ? SH.uploadColIcon(blob).then(function (u) { return SH.rpc('set_avatar', { p_url: u }, true); }) : Promise.resolve())
        .then(function () { return SH.rpc('update_profile', { p_display_name: n, p_country: cc.value || null }, true); })
        .then(function () { location.reload(); }, function (er) {
        go.disabled = false;
        if (SH.lost(er, go)) return d.close();
        if (blob && /avatar|image|upload|mime|size|exceed|row-level/i.test(String(er.message))) { aerr.textContent = 'Photo not saved. Try another JPG or PNG'; aerr.hidden = false; return; }
        err.textContent = /reserved/.test(er.message) ? 'This name is taken by the site. Pick another' : 'Up to 40 letters, no special characters'; err.hidden = false;
      });
    });
    d.body.appendChild(form);
  }

  // ── a collection ──
  function collection(id) {
    rest('collections?select=id,name,description,icon_emoji,icon_url,is_private,owner_id,profiles(display_name)&id=eq.' + id).then(function (r) {
      var c = r[0]; if (!c) return notHere(); // someone else's private one looks exactly like a missing one
      var mine = SH.me && SH.actor() === c.owner_id;
      return rest('collection_items?select=added_at,stickers(id,image_url,location,clubs(name))&collection_id=eq.' + id + '&order=added_at.desc&limit=200').then(function (items) {
        say(''); document.title = c.name + ' | StickerHunt';
        var cover = el('span', 'cover cover--icon'); cover.appendChild(SH.colIcon(c)); cover.setAttribute('aria-hidden', 'true');
        var kind = null;
        if (c.is_private) { kind = el('p', 'kind'); kind.appendChild(el('span', 'tag tag--do', 'Private')); kind.appendChild(document.createTextNode('Only you can see it')); }
        var st = items.filter(function (x) { return x.stickers; });
        var line = (mine ? 'By you, ' : 'By ' + ((c.profiles && c.profiles.display_name) || 'a member') + ', ') + plural(st.length, 'sticker');
        var acts = [];
        if (mine) {
          acts.push(btn('Edit name, description and icon', '', function () {
            SH.collectionForm({ title: 'Edit the collection', submit: 'Save', initial: { name: c.name, description: c.description, icon: c.icon_emoji, icon_url: c.icon_url, is_private: c.is_private }, done: function (v) {
              return SH.rpc('update_collection', { p_id: c.id, p_name: v.name, p_description: v.description, p_icon_emoji: v.icon, p_icon_url: v.icon_url || null, p_is_private: v.is_private }, true).then(function () { location.reload(); });
            } });
          }));
          var armed = false, del = btn('Delete', '', function () {
            if (!armed) { armed = true; del.textContent = 'Delete for good'; return; } // second press, no new dialog
            del.disabled = true;
            SH.rpc('delete_collection', { p_id: c.id }, true).then(function () { location.href = '/me.html#collections'; }, function () { del.disabled = false; del.textContent = 'Not deleted. Try again'; armed = false; });
          });
          acts.push(del);
        } else { var f = el('a', 'btn btn--primary', 'Follow'); f.href = '/me.html'; f.dataset.action = 'follow'; f.dataset.key = 'collection:' + c.id; acts.push(f); }
        if (!c.is_private) acts.push(shareBtn());
        put(head(cover, kind, c.name, line, c.description, acts));
        var sec = el('section'), hd = el('div', 'head'); hd.appendChild(el('h2', null, 'Stickers')); sec.appendChild(hd);
        var tiles = st.map(function (x) { var s = x.stickers; return tile('/stickers/' + s.id + '.html', thumb(s.image_url), s.clubs && s.clubs.name, String(s.location || '').split(',')[0]); });
        if (tiles.length) sec.appendChild(grid(tiles)); else sec.appendChild(el('p', 'muted', mine ? 'Save stickers here with the Save button on any sticker' : 'No stickers yet'));
        put(sec);
        SH.markFollows(root);
      });
    }).catch(function (err) { if (!SH.lost(err, root)) say('Could not load. Try again'); });
  }

  // ── which page, who is looking ──
  var hasToken = false; try { hasToken = !!localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token'); } catch (e) {}
  function start() {
    if (page === 'me') { if (!SH.me) { say(''); var p = el('p', null, 'Sign in to see your stickers and collections. '), a = el('a', null, 'Sign in'); a.href = '/me.html'; a.dataset.auth = 'signin'; p.appendChild(a); wait.after(p); return; } return profile(SH.actor(), true); }
    if (page === 'u') { var id = q.get('id') || ''; if (!/^[0-9a-f-]{36}$/i.test(id)) return notHere(); if (SH.me && SH.actor() === id) return location.replace('/me.html'); return profile(id, false); }
    if (page === 'c') { var n = cpath ? cpath[1] : q.get('id'); if (!/^\d{1,18}$/.test(n || '')) return notHere(); return collection(n); }
  }
  var started = false;
  var go = function () { if (started) return; started = true; start(); };
  if (!hasToken) go(); // a visitor: public data right away
  else { SH.onMe(go); setTimeout(go, 8000); } // signed in: wait for the session (own private rows)
})();
