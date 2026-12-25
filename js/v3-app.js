// v3 client: everything that depends on who is looking. The static HTML is the same for everyone (and for Google);
// this file only adds to it. Every string from the DB goes in via textContent, never innerHTML.
(function () {
  var SB = 'https://rbmeslzlbsolkxnvesqb.supabase.co';
  var KEY = 'sb_publishable_sGDiQzwEi3G1F3n0z_d67A_SlWdO1f-'; // public key, same as shared.js CONFIG
  var SH = window.SH = { handlers: {}, SB: SB, KEY: KEY };

  // Public reads with the public key: no library, no session.
  SH.get = function (path) {
    return fetch(SB + '/rest/v1/' + path, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  };
  // Every row, 1000 at a time (the API never sends more in one answer). The path needs an order that ends with a unique column.
  SH.getAll = function (path, got) {
    got = got || [];
    return SH.get(path + '&limit=1000&offset=' + got.length).then(function (r) {
      got = got.concat(r); return r.length < 1000 ? got : SH.getAll(path, got);
    });
  };

  // A collection's icon: its uploaded image (029: only files from the collection-icons bucket), else its emoji.
  var COLICON = SB + '/storage/v1/object/public/collection-icons/';
  SH.colIcon = function (c) {
    var u = c && c.icon_url;
    if (u && u.indexOf(COLICON) === 0 && /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}\.(webp|png|jpe?g)$/.test(u.slice(COLICON.length))) {
      var i = document.createElement('img'); i.className = 'colimg'; i.src = u; i.alt = ''; i.loading = 'lazy'; return i;
    }
    return document.createTextNode((c && c.icon_emoji) || '⚽');
  };
  // The picked file → a 256 px square (centre crop), webp where the browser can write it, else png.
  SH.squareIcon = function (file) {
    return createImageBitmap(file).then(function (bm) {
      var S = 256, cv = document.createElement('canvas'), k = Math.min(bm.width, bm.height);
      cv.width = cv.height = S;
      cv.getContext('2d').drawImage(bm, (bm.width - k) / 2, (bm.height - k) / 2, k, k, 0, 0, S, S);
      return new Promise(function (ok, no) { cv.toBlob(function (b) { b ? ok(b) : no(new Error('encode')); }, 'image/webp', 0.85); });
    });
  };
  SH.uploadColIcon = function (blob) {
    var ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/jpeg' ? 'jpg' : 'png';
    var path = SH.actor() + '/' + Date.now() + '.' + ext;
    return SH.db().then(function (c) { return c.storage.from('collection-icons').upload(path, blob, { contentType: blob.type, upsert: false }); })
      .then(function (r) { if (r.error) throw r.error; return COLICON + path; });
  };
  // Run fn once signed in: now if the session is already there, else on the sh:me event (page scripts load after
  // this file, so the event can come first; a missed event left pages on "Loading…", Victor 01.12).
  // Approve waiting stickers (owner): Edge Function approve-sticker copies the photo to the public bucket, sets
  // approved and builds the pages. One helper for /admin.html and the sticker's own In review page (/s.html).
  SH.approve = function (ids, clubs) { // clubs: { id: {club_id} | {new_name, new_country} } for stickers with a new club (037)
    return SH.db().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      var t = r.data.session && r.data.session.access_token;
      return fetch(SB + '/functions/v1/approve-sticker', { method: 'POST',
        headers: { apikey: KEY, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' },
        body: JSON.stringify(clubs && Object.keys(clubs).length ? { sticker_ids: ids, clubs: clubs } : { sticker_ids: ids }) })
        .then(function (x) { return x.json().then(function (j) { if (!x.ok) throw new Error(j.error || x.status); return j; }); });
    });
  };
  SH.onMe = function (fn) { if (SH.me) fn(); else document.addEventListener('sh:me', fn); };
  SH.el = function (tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (cls === 'err') e.setAttribute('role', 'alert');
    if (text != null) e.textContent = text;
    return e;
  };

  // One dialog for the whole site (DESIGN §7): centred on a computer, a sheet from the bottom on a phone.
  // Close, Esc (native <dialog>) and a click outside close it; the page under it stays where it was.
  SH.dialog = function (title, cls) {
    var d = SH.el('dialog', 'dlg' + (cls ? ' ' + cls : ''));
    var box = SH.el('div', 'dlg-in'), top = SH.el('div', 'dlg-top'), h = SH.el('h2', null, title);
    var x = SH.el('button', 'dlg-x', 'Close'); x.type = 'button';
    h.id = 'dlg-h'; d.setAttribute('aria-labelledby', 'dlg-h');
    top.appendChild(h); top.appendChild(x); box.appendChild(top); d.appendChild(box);
    x.addEventListener('click', function () { d.close(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); }); // padding is on .dlg-in, so only the backdrop hits <dialog>
    d.addEventListener('close', function () { d.remove(); });
    document.body.appendChild(d);
    d.showModal();
    d.body = box;
    return d;
  };

  // ── Share: the phone's own menu where there is one, otherwise the link and "Copy link" ──
  SH.handlers.share = function (a) {
    var url = a.href;
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      navigator.share({ url: url }).catch(function () { /* closed the menu */ });
      return;
    }
    var d = SH.dialog('Share');
    var f = SH.el('div', 'field'), l = SH.el('label', null, 'Link to this page'), i = SH.el('input');
    l.htmlFor = i.id = 'shl'; i.readOnly = true; i.value = url;
    f.appendChild(l); f.appendChild(i);
    var b = SH.el('button', 'btn btn--primary btn--wide', 'Copy link'); b.type = 'button';
    b.addEventListener('click', function () {
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
        .then(function () { b.textContent = 'Copied'; b.classList.add('is-done'); })
        .catch(function () { i.select(); b.textContent = 'Press Ctrl+C to copy'; });
    });
    d.body.appendChild(f); d.body.appendChild(b);
  };

  // ── Session ──
  // supabase-js only for people who signed in before or are signing in now: visitors and Google load nothing extra.
  // Same storage key as the old site, so a session from it carries over.
  var LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.0/dist/umd/supabase.js';
  var SRI = 'sha384-uteMfOloLDGt042uDz+xHGF3ym63/WQ6rFq7murQRG8Ih7QrXGEGNtWd8688sb4O'; // a changed CDN file is refused, not run
  var TOKEN = 'sb-rbmeslzlbsolkxnvesqb-auth-token', PENDING = 'sh-pending';
  var store = function (s, k, v) { try { return v === undefined ? s.getItem(k) : (v === null ? s.removeItem(k) : s.setItem(k, v)); } catch (e) { return null; } };
  var client = null;
  SH.db = function () {
    if (!client) client = new Promise(function (ok, fail) {
      var s = document.createElement('script'); s.src = LIB; s.integrity = SRI; s.crossOrigin = 'anonymous'; s.onload = ok; s.onerror = fail; document.head.appendChild(s);
    }).then(function () { return window.supabase.createClient(SB, KEY, { auth: { flowType: 'pkce' } }); }); // pkce: only a one-time code ever sits in the URL
    return client;
  };
  SH.me = null; // { id, name, avatar } once signed in

  // Writes go through RPCs that take the author from current_actor(p_act_as). "Act as" (admin.html, Virtual authors)
  // stores {id, name} here; the server accepts it only from an owner and only for a virtual author (009), so a stale
  // value can make a write fail, never land on someone real. Checked against is_owner on every page (sh:me below).
  var ACT = 'sh-act-as';
  SH.actingAs = function () { try { var v = JSON.parse(store(localStorage, ACT) || 'null'); return v && /^[0-9a-f-]{36}$/i.test(v.id) ? v : null; } catch (e) { return null; } };
  SH.actAs = function () { var v = SH.actingAs(); return v ? v.id : null; };
  // another tab switched (or stopped): this one reloads, so no tab writes as someone its strip does not show
  window.addEventListener('storage', function (e) { if (e.key === ACT) location.reload(); });
  SH.setActAs = function (v) { store(localStorage, ACT, v ? JSON.stringify({ id: v.id, name: v.name }) : null); location.reload(); };
  SH.rpc = function (name, args, act) {
    if (act) args = Object.assign({ p_act_as: SH.actAs() }, args);
    return SH.db().then(function (c) { return c.rpc(name, args || {}); }).then(function (r) {
      if (r.error) { var e = new Error(r.error.message); e.code = r.error.code; e.details = r.error.details; e.status = r.status; throw e; }
      return r.data;
    });
  };
  SH.actor = function () { return SH.actAs() || (SH.me && SH.me.id); };

  // Signed-in only actions: without a session, the sign-in dialog; after Google brings the person back,
  // the action runs once (DESIGN 7b: "after sign-in the action repeats"). An expired session mid-action does the same.
  SH.needMe = function (a, run) {
    if (SH.me) return run();
    signIn({ action: a.dataset.action, id: a.dataset.id || '', key: a.dataset.key || '', path: location.pathname, ts: Date.now() });
  };
  // Only an expired/missing session (401, PGRST301/303) asks to sign in again; 403/42501 are real refusals
  // ("not your sticker"), and treating them as "sign in" would loop sign-in → replay → refusal.
  SH.lost = function (err, a) {
    if (err && (err.status === 401 || err.code === 'PGRST301' || err.code === 'PGRST303')) { SH.me = null; SH.needMe(a); return true; }
    return false;
  };

  var GOOGLE = '<svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>';
  function signIn(pending) {
    var d = SH.dialog('Sign in');
    d.body.appendChild(SH.el('p', null, pending ? 'Sign in to do this. You come back to this page and it is done.' : 'Sign in to follow clubs and people and keep your own collections.'));
    var b = SH.el('button', 'btn btn--google btn--wide'); b.type = 'button';
    b.innerHTML = GOOGLE; b.appendChild(document.createTextNode('Continue with Google')); // static markup only
    var msg = SH.el('p', 'err'); msg.hidden = true;
    b.addEventListener('click', function () {
      if (pending) store(sessionStorage, PENDING, JSON.stringify(pending));
      b.disabled = true;
      SH.db().then(function (c) {
        return c.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
      }).then(function (r) { if (r && r.error) throw r.error; })
        .catch(function () { b.disabled = false; msg.textContent = 'Sign-in did not finish. Try again'; msg.hidden = false; });
    });
    d.body.appendChild(b); d.body.appendChild(msg);
    var p = SH.el('p', 'hint', 'We take your name, email and profile photo from Google, nothing else. Browsing and search work without an account.');
    d.body.appendChild(p);
  }
  SH.handlers.signin = function () { signIn(null); };

  // Signed in: the top bar shows the bell and the person instead of "Sign in".
  var swapped = [];
  var BELL = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 2h-13z"/><path d="M8.5 17.5a1.6 1.6 0 0 0 3 0"/></svg>';
  function restoreBar() {
    swapped.forEach(function (p) { p[1].replaceWith(p[0]); }); swapped = [];
    var b = document.querySelector('.bell-wrap'); if (b) b.remove();
  }
  function topBar(early) {
    var nav = document.querySelector('.top-nav'); if (!nav) return;
    restoreBar();
    nav.querySelectorAll('[data-auth="signin"]').forEach(function (a) {
      var wide = a.classList.contains('nav-wide');
      var me = SH.el('a', wide ? 'nav-me nav-wide' : 'nav-icon nav-narrow');
      me.href = '/me.html';
      var av = SH.el(SH.me.avatar ? 'img' : 'span', 'ini');
      if (SH.me.avatar) { av.src = SH.me.avatar; av.alt = ''; av.referrerPolicy = 'no-referrer'; } else av.textContent = (SH.me.name || '?').charAt(0).toUpperCase();
      me.appendChild(av);
      if (wide) me.appendChild(document.createTextNode(SH.me.name || 'My StickerHunt')); else me.setAttribute('aria-label', 'My StickerHunt');
      var wrap = SH.el('span', 'me-wrap ' + (wide ? 'nav-wide' : 'nav-narrow')); wrap.appendChild(me); meMenu(wrap, me);
      a.replaceWith(wrap); swapped.push([a, wrap]);
    });
    var first = nav.querySelector('.me-wrap'); // the bell stands before the person (both wraps: wide first)
    if (first) {
      var bell = SH.el('a', 'nav-icon nav-bell'); bell.href = '#'; bell.dataset.action = 'bell';
      bell.innerHTML = BELL; bell.setAttribute('aria-label', 'Notifications'); // static markup only
      bell.setAttribute('aria-haspopup', 'true'); bell.setAttribute('aria-expanded', 'false');
      var bw = SH.el('span', 'me-wrap bell-wrap'); bw.appendChild(bell); first.before(bw); // the list opens under the bell
    }
    if (!early) document.dispatchEvent(new CustomEvent('sh:me'));
  }

  // The person in the top bar opens a small menu: My profile, Sign out (Victor 01.12: there was no visible way out).
  var isOwner = false; // set once per page (is_owner) for the owner's menu item
  document.addEventListener('sh:me', function () { SH.rpc('is_owner').then(function (y) { isOwner = !!y; }, function () {}); });
  function meMenu(wrap, me) {
    var box = null;
    var close = function () { if (box) { box.remove(); box = null; me.setAttribute('aria-expanded', 'false'); } };
    me.setAttribute('aria-haspopup', 'true'); me.setAttribute('aria-expanded', 'false');
    me.addEventListener('click', function (e) {
      e.preventDefault();
      if (box) return close();
      box = SH.el('div', 'me-menu');
      var prof = SH.el('a', null, 'My profile'); prof.href = '/me.html';
      var out = SH.el('button', null, 'Sign out'); out.type = 'button';
      out.addEventListener('click', function () {
        out.disabled = true;
        SH.db().then(function (c) { store(localStorage, ACT, null); return c.auth.signOut(); })
          .then(function () { location.href = '/'; }, function () { out.disabled = false; out.textContent = 'Not signed out. Try again'; });
      });
      box.appendChild(prof);
      if (isOwner) { // the owner's review queue, with how many wait (Victor 01.12)
        var rev = SH.el('a', null, 'In review'); rev.href = '/admin.html'; box.appendChild(rev);
        var st = SH.el('a', null, 'Statistics'); st.href = '/stickerstat.html'; box.appendChild(st); // owner-only page (01.12)
        SH.rpc('admin_queue').then(function (q) {
          var n = (q || []).length; if (n) { var c = SH.el('span', 'tag tag--do', String(n)); c.style.marginLeft = 'auto'; rev.appendChild(c); }
        }, function () {});
      }
      box.appendChild(out); wrap.appendChild(box);
      me.setAttribute('aria-expanded', 'true');
    });
    document.addEventListener('click', function (e) { if (box && !wrap.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && box) { close(); me.focus(); } });
  }

  function meFrom(u, p) {
    var m = u.user_metadata || {};
    SH.me = { id: u.id, name: (p && p.display_name) || m.full_name || m.name || '', avatar: (p && p.avatar_url) || m.avatar_url || m.picture || '' };
  }

  function boot() {
    try { var t = JSON.parse(store(localStorage, TOKEN) || 'null'); if (t && t.user) { meFrom(t.user); topBar(true); SH.me = null; } } catch (e) {}
    var back = /[?&#](code|access_token|error)=/.test(location.search + location.hash);
    var pending = store(sessionStorage, PENDING);
    if (!store(localStorage, TOKEN) && !back && !pending) return; // visitor: nothing to load
    SH.db().then(function (c) { return c.auth.getSession(); }).then(function (r) {
      var u = r.data.session && r.data.session.user;
      if (back) history.replaceState(null, '', location.pathname + location.search.replace(/[?&](code|error|error_description)=[^&]*/g, '').replace(/^&/, '?'));
      store(sessionStorage, PENDING, null); // cleared before it runs, so a failure cannot loop
      if (!u) { restoreBar(); if (pending && back) signIn(JSON.parse(pending)); return; } // cancelled at Google or session gone
      SH.get('profiles?select=display_name,avatar_url&id=eq.' + u.id).then(function (p) { meFrom(u, p[0]); }, function () { meFrom(u); }).then(function () {
        topBar();
        var pd = pending && JSON.parse(pending);
        if (!pd || pd.path !== location.pathname || Date.now() - pd.ts > 600000) return; // stale or another page: drop it
        var sel = '[data-action="' + pd.action + '"]' + (pd.id ? '[data-id="' + CSS.escape(pd.id) + '"]' : '') + (pd.key ? '[data-key="' + CSS.escape(pd.key) + '"]' : '');
        pd.replay = true;
        SH.replayLate = function () { // buttons drawn later (Help identify list) call this after they render
          var a = document.querySelector(sel);
          if (!a || !SH.handlers[pd.action]) return;
          SH.replayLate = null; SH.handlers[pd.action](a, pd);
        };
        SH.replayLate();
      });
    }).catch(function () { /* library or network down: the page stays as it is for a visitor */ });
  }

  // ── Endless feed (DESIGN §5): the sticker grid of home "Newest" and of club / country / city pages loads the next
  // stickers as it scrolls; the numbered pages stay in the HTML for crawlers and no-JS. Every feed is newest first
  // (id desc), so "id below the lowest shown" continues any page, 2+ included, with no offsets and no duplicates.
  (function () {
    var home = document.querySelector('section[aria-labelledby="h-new"] ul.grid');
    var pager = document.querySelector('[data-pager]');
    var ul = home || (pager && pager.previousElementSibling && pager.previousElementSibling.matches('ul.grid') ? pager.previousElementSibling : null);
    if (!ul) return;
    var key = home ? 'all:' : ((document.querySelector('.chead [data-key]') || {}).dataset || {}).key || '';
    var t = key.split(':')[0], k = key.slice(t.length + 1);
    var filter = t === 'all' ? '' : t === 'club' ? '&club_id=eq.' + (+k) : t === 'city' ? '&city_slug=eq.' + encodeURIComponent(k)
      : t === 'country' && /^[A-Z]{3}$/.test(k) ? '&clubs.country=eq.' + k : null;
    if (filter === null) return;
    var low = function () { var m = Infinity; ul.querySelectorAll('a.tile[href^="/stickers/"]').forEach(function (a) { var n = +a.getAttribute('href').replace(/\D+/g, ''); if (n < m) m = n; }); return m; };
    if (!isFinite(low())) return;
    var STEP = 24, busy = false, done = false, p = SH.el('p', 'loader', 'More stickers load as you scroll'), io, names = {};
    // Home stops at 200 stickers so the footer can be reached (Victor 14.12.2026); collection pages stay endless.
    var CAP = home ? 200 : Infinity, shown = function () { return ul.querySelectorAll('a.tile').length; };
    function tile(x) {
      var li = SH.el('li'), a = SH.el('a', 'tile'); a.href = '/stickers/' + x.id + '.html';
      var club = x.clubs ? SH.noFlag(x.clubs.name) : 'Club unknown', cc = x.clubs ? String(x.clubs.country || '').toUpperCase() : '';
      var city = String(x.location || '').split(',')[0].trim();
      var i = SH.el('img'); i.src = SH.thumb(x.image_url); i.alt = club + ' sticker #' + x.id + (city ? ', ' + city : ''); i.width = i.height = 300; i.loading = 'lazy'; i.decoding = 'async'; a.appendChild(i);
      var t1 = SH.el('span', 't1');
      if (SH.flag(cc)) { var f = SH.el('span', 'flag', SH.flag(cc)); f.setAttribute('aria-hidden', 'true'); t1.appendChild(f); }
      t1.appendChild(document.createTextNode(club)); a.appendChild(t1); a.appendChild(SH.el('span', 't2', city || names[cc] || ''));
      li.appendChild(a); return li;
    }
    function more() {
      if (busy || done) return;
      var n = Math.min(STEP, CAP - shown());
      if (n <= 0) { done = true; p.remove(); if (io) io.disconnect(); return; }
      busy = true;
      var sel = t === 'country' ? 'id,image_url,location,clubs!inner(name,country)' : 'id,image_url,location,clubs(name,country)';
      SH.index().then(function (items) { items.forEach(function (x) { if (x.k === 'country') names[x.key] = x.name; }); }, function () {}).then(function () { // SH.index is defined further down: call it only here
        return SH.get('stickers?select=' + sel + '&status=eq.approved' + filter + '&id=lt.' + low() + '&order=id.desc&limit=' + n);
      }).then(function (rows) {
        rows.forEach(function (x) { ul.appendChild(tile(x)); });
        busy = false;
        if (rows.length < n || shown() >= CAP) { done = true; p.remove(); if (io) io.disconnect(); } // the end: nothing after it (DESIGN)
      }, function () {
        busy = false; p.textContent = ''; var b = SH.el('button', 'linkbtn', 'Try again'); b.type = 'button';
        p.appendChild(document.createTextNode('Stickers did not load. ')); p.appendChild(b);
        b.addEventListener('click', function () { p.textContent = 'More stickers load as you scroll'; more(); });
      });
    }
    if (pager) pager.remove(); // the endless list replaces it (its pages stay for crawlers)
    ul.after(p);
    io = new IntersectionObserver(function (e) { if (e[0].isIntersecting) more(); }, { rootMargin: '600px' }); io.observe(p);
  })();

  // ── Follow: data-key="club:<id>|city:<slug>|country:<CODE>|collection:<id>" ──
  var split = function (k) { var i = k.indexOf(':'), t = k.slice(0, i), v = k.slice(i + 1); return [t, /^(club|collection)$/.test(t) ? String(+v) : v]; };
  var followed = {};
  function markFollow(a) {
    var on = !!followed[split(a.dataset.key).join(':')];
    a.textContent = on ? 'Following' : 'Follow';
    a.classList.toggle('is-done', on);
  }
  document.querySelectorAll('[data-action="follow"]').forEach(function (a) {
    var k = split(a.dataset.key || ':');
    if (k[0] === 'collection' && k[1] === 'NaN') a.remove(); // /identify/ is not a followable collection (follow_key → NULL)
  });
  var follows = null; // my_follows once per page; buttons drawn later (profiles) call SH.markFollows(root)
  SH.loadFollows = function () {
    if (!follows) follows = SH.rpc('my_follows', {}, true).then(function (rows) {
      rows.forEach(function (r) { followed[r.target_type + ':' + r.target_key] = 1; });
      return rows;
    }, function (e) { follows = null; throw e; });
    return follows;
  };
  SH.markFollows = function (root) {
    if (!SH.me) return;
    SH.loadFollows().then(function () {
      (root || document).querySelectorAll('[data-action="follow"]').forEach(markFollow);
      // Opening a followed page resets its "N new" on the home block (SPEC 014: mark_seen); once per page.
      var h = document.querySelector('.chead [data-action="follow"]');
      if (h && !h.dataset.seen && followed[split(h.dataset.key).join(':')]) {
        h.dataset.seen = '1'; var k = split(h.dataset.key);
        SH.rpc('mark_seen', { p_type: k[0], p_key: k[1] }, true).catch(function () {});
      }
    }).catch(function () {});
  };
  document.addEventListener('sh:me', function () {
    if (document.querySelector('[data-action="follow"]')) SH.markFollows();
  });
  SH.handlers.follow = function (a, pd) {
    SH.needMe(a, function () {
      var k = split(a.dataset.key), id = k.join(':');
      var on = pd && pd.replay ? true : !followed[id]; // after sign-in the intent is "follow", never a toggle
      if (on === !!followed[id]) return markFollow(a);
      if (on) followed[id] = 1; else delete followed[id];
      markFollow(a);
      SH.rpc(on ? 'follow' : 'unfollow', { p_type: k[0], p_key: k[1] }, true).catch(function (err) {
        if (on) delete followed[id]; else followed[id] = 1;
        markFollow(a);
        if (!SH.lost(err, a)) a.textContent = 'Try again';
      });
    });
  };

  // ── Save (sticker page): one click into the last collection, the chooser the first time or when already saved ──
  var mine = null, savedIn = {};
  function loadMine(sid) {
    return SH.db().then(function (c) {
      return c.from('collections').select('id,name,icon_emoji,icon_url,is_private,collection_items(count)')
        .eq('owner_id', SH.actor()).order('created_at', { ascending: false });
    }).then(function (r) {
      if (r.error) throw r.error;
      mine = r.data;
      if (!mine.length) return;
      return SH.db().then(function (c) {
        return c.from('collection_items').select('collection_id').eq('sticker_id', sid).in('collection_id', mine.map(function (m) { return m.id; }));
      }).then(function (r2) { savedIn = {}; (r2.data || []).forEach(function (x) { savedIn[x.collection_id] = 1; }); });
    });
  }
  function markSave(a) {
    var n = Object.keys(savedIn).length;
    a.textContent = n ? 'Saved' : 'Save';
    a.classList.toggle('is-done', !!n);
  }
  document.addEventListener('sh:me', function () {
    var a = document.querySelector('[data-action="save"]');
    if (a) loadMine(a.dataset.id).then(function () { markSave(a); }).catch(function () {});
  });
  function saveTo(a, cid, on) {
    var sid = +a.dataset.id;
    if (on) savedIn[cid] = 1; else delete savedIn[cid];
    // the collection's count in the Save window follows at once (also for the one-tap save); a failed save puts it back
    var m = (mine || []).filter(function (x) { return x.id === cid; })[0], bump = function (d) {
      if (!m) return; if (!m.collection_items[0]) m.collection_items[0] = { count: 0 };
      m.collection_items[0].count = Math.max(0, (m.collection_items[0].count || 0) + d);
    };
    bump(on ? 1 : -1);
    markSave(a);
    return SH.rpc(on ? 'save_sticker' : 'unsave_sticker', { p_collection_id: cid, p_sticker_id: sid }, true).catch(function (err) {
      if (on) delete savedIn[cid]; else savedIn[cid] = 1;
      bump(on ? -1 : 1);
      markSave(a);
      if (!SH.lost(err, a)) a.textContent = 'Not saved. Try again';
      throw err;
    });
  }
  SH.handlers.save = function (a) {
    SH.needMe(a, function () {
      (mine ? Promise.resolve() : loadMine(a.dataset.id)).then(function () {
        markSave(a);
        chooser(a); // always ask where (Victor 01.12: a silent save into the last collection left him guessing, and no way to make a new one)
      }).catch(function (err) { SH.lost(err, a); });
    });
  };

  var ICONS = ['⚽', '🧭', '🏟️', '🚋', '🧳', '📍', '🔥', '🦁', '🗺️', '⭐', '🎯', '🧩'];
  function chooser(a) {
    var d = SH.dialog('Save');
    var f = SH.el('div', 'field'), i = SH.el('input'), l = SH.el('label', 'visually-hidden', 'Find a collection');
    i.type = 'search'; i.placeholder = 'Find a collection'; l.htmlFor = i.id = 'pcs';
    f.appendChild(l); f.appendChild(i);
    var ul = SH.el('ul', 'part');
    mine.forEach(function (m) {
      var li = SH.el('li'), row = SH.el('span', 'prow'), txt = SH.el('span');
      var ic0 = SH.el('span', 'ico'); ic0.appendChild(SH.colIcon(m)); row.appendChild(ic0);
      if (!m.collection_items[0]) m.collection_items[0] = { count: 0 };
      var small = SH.el('small');
      var nm = SH.el('a', null, m.name); nm.href = '/c/' + m.id; // open the collection straight from the Save window
      var bb = SH.el('b'); bb.appendChild(nm); txt.appendChild(bb); txt.appendChild(small);
      row.appendChild(txt);
      var b = SH.el('button', 'btn btn--sm'); b.type = 'button';
      var paint = function () {
        var cnt = m.collection_items[0].count || 0;
        small.textContent = cnt + (cnt === 1 ? ' sticker' : ' stickers') + (m.is_private ? ', private' : '');
        b.textContent = savedIn[m.id] ? 'Saved' : 'Save'; b.classList.toggle('is-done', !!savedIn[m.id]);
      };
      paint();
      b.addEventListener('click', function () { saveTo(a, m.id, !savedIn[m.id]).then(paint, paint); paint(); });
      li.dataset.name = m.name.toLowerCase();
      li.appendChild(row); li.appendChild(b); ul.appendChild(li);
    });
    i.addEventListener('input', function () {
      var q = i.value.trim().toLowerCase();
      ul.querySelectorAll('li').forEach(function (li) { li.hidden = q && li.dataset.name.indexOf(q) < 0; });
    });
    var nb = SH.el('button', 'btn btn--wide', 'Create a collection'); nb.type = 'button';
    nb.addEventListener('click', function () { d.close(); create(a); });
    if (mine.length > 5) d.body.appendChild(f);
    if (mine.length) d.body.appendChild(ul);
    d.body.appendChild(nb);
  }

  // One form for a collection: create (sticker page, profile) and edit (collection page). done(values) → promise.
  SH.collectionForm = function (o) {
    var d = SH.dialog(o.title);
    var form = SH.el('form', 'stack'); form.noValidate = true;
    var v = o.initial || {};
    var icon = v.icon || ICONS[Math.floor(Math.random() * ICONS.length)];
    var iconUrl = v.icon_url || null, blob = null, preview = null; // an image wins over the emoji; blob = picked, not uploaded yet
    var row = SH.el('div', 'icon-row'), big = SH.el('span', 'icon-big');
    var drawIcon = function () {
      big.textContent = '';
      if (blob) { var im = SH.el('img', 'colimg'); im.src = preview; im.alt = ''; big.appendChild(im); }
      else big.appendChild(SH.colIcon({ icon_url: iconUrl, icon_emoji: icon }));
      var img = !!(blob || iconUrl); // emoji: Pick another + Upload image; image: Change image + Use emoji (one line)
      emo.hidden = !img; pick.hidden = img; up.textContent = img ? 'Change image' : 'Upload image';
    };
    var pick = SH.el('button', 'btn btn--sm', 'Pick another'); pick.type = 'button';
    pick.addEventListener('click', function () { icon = ICONS[(ICONS.indexOf(icon) + 1) % ICONS.length]; blob = null; iconUrl = null; drawIcon(); });
    var file = SH.el('input'); file.type = 'file'; file.accept = 'image/*'; file.hidden = true;
    var up = SH.el('button', 'btn btn--sm', 'Upload image'); up.type = 'button';
    up.addEventListener('click', function () { file.click(); });
    var emo = SH.el('button', 'btn btn--sm', 'Use emoji'); emo.type = 'button';
    emo.addEventListener('click', function () { blob = null; iconUrl = null; drawIcon(); });
    var ierr = SH.el('p', 'err'); ierr.hidden = true;
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = ''; if (!f) return;
      ierr.hidden = true;
      SH.squareIcon(f).then(function (b) {
        if (preview) URL.revokeObjectURL(preview);
        blob = b; preview = URL.createObjectURL(b); drawIcon();
      }, function () { ierr.textContent = 'This image cannot be read here. Try a JPG or PNG'; ierr.hidden = false; });
    });
    big.setAttribute('aria-hidden', 'true'); [big, pick, up, emo, file].forEach(function (x) { row.appendChild(x); });
    drawIcon();
    var field = function (id, label, el) { var f = SH.el('div', 'field'), l = SH.el('label', null, label); l.htmlFor = el.id = id; f.appendChild(l); f.appendChild(el); return f; };
    var name = SH.el('input'); name.maxLength = 60; name.placeholder = 'For example Away days'; name.value = v.name || '';
    var desc = SH.el('textarea'); desc.maxLength = 300; desc.placeholder = 'What is this collection about'; desc.value = v.description || '';
    var nameF = field('ncn', 'Name', name), err = SH.el('p', 'err'); err.hidden = true; nameF.appendChild(err);
    var chk = SH.el('label', 'check'), box = SH.el('input'); box.type = 'checkbox'; box.checked = !!v.is_private;
    chk.appendChild(box); chk.appendChild(document.createTextNode(' Keep this collection private. Only you can see it'));
    var go = SH.el('button', 'btn btn--primary btn--wide', o.submit); go.type = 'submit';
    var fail = SH.el('p', 'err'); fail.hidden = true;
    [row, ierr, nameF, field('ncd', 'Description (optional)', desc), chk, fail, go].forEach(function (x) { form.appendChild(x); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var n = name.value.trim();
      if (!n) { err.textContent = 'Give the collection a name'; err.hidden = false; name.focus(); return; }
      err.hidden = true; fail.hidden = true; go.disabled = true; go.textContent = 'Saving…';
      (blob ? SH.uploadColIcon(blob) : Promise.resolve(iconUrl))
        .then(function (u) { iconUrl = u; blob = null; return o.done({ name: n, description: desc.value.trim() || null, icon: icon, icon_url: u, is_private: box.checked }); })
        .then(function () { d.close(); })
        .catch(function (er) {
          if (SH.lost(er, o.anchor || go)) { d.close(); return; }
          go.disabled = false; go.textContent = o.submit;
          fail.textContent = 'Not saved. Try again'; fail.hidden = false;
        });
    });
    d.body.appendChild(form);
    name.focus();
    return d;
  };
  SH.createCollection = function (v) {
    return SH.rpc('create_collection', { p_name: v.name, p_description: v.description, p_icon_emoji: v.icon, p_icon_url: v.icon_url || null, p_is_private: v.is_private }, true);
  };

  function create(a) {
    SH.collectionForm({ title: 'Create a collection', submit: 'Create and save the sticker', anchor: a, done: function (v) {
      return SH.createCollection(v).then(function (cid) {
        mine.unshift({ id: cid, name: v.name, icon_emoji: v.icon, icon_url: v.icon_url || null, is_private: v.is_private, collection_items: [{ count: 0 }] });
        return saveTo(a, cid, true);
      });
    } });
  }


  // ── Clubs for "start typing a club" fields: loaded once, exact name → id (819 names, none clash without flags) ──
  SH.noFlag = function (s) { return String(s || '').replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]|️/gu, '').trim(); };
  // The flag itself: two letters, or the black flag with tags (England, Scotland, Wales)
  SH.flagOf = function (s) { var m = String(s || '').match(/\p{Regional_Indicator}{2}|\u{1F3F4}[\u{E0020}-\u{E007F}]+/u); return m ? m[0] : ''; };
  // One spelling for exact matches: "ö" is stored as one character or as two, spaces may be non-breaking
  SH.clubKey = function (s) { return SH.noFlag(s).normalize('NFC').replace(/\s+/g, ' ').toLowerCase(); };
  var clubs = null;
  SH.clubs = function () {
    if (!clubs) clubs = SH.getAll('clubs?select=id,name&order=name,id').then(function (rows) {
      var by = {};
      rows.forEach(function (c) { c.clean = SH.noFlag(c.name); by[SH.clubKey(c.name)] = c; });
      return { list: rows, find: function (t) { return by[SH.clubKey(t)] || null; } };
    }, function (e) { clubs = null; throw e; });
    return clubs;
  };
  var countries = null;
  SH.countries = function () {
    if (!countries) countries = SH.get('countries?select=code,name,flag&order=name').then(function (r) {
      var by = {}; r.forEach(function (c) { by[c.code] = c; }); return { list: r, by: by };
    }, function (e) { countries = null; throw e; });
    return countries;
  };
  // "Start typing a club" (037): the .sug list of the top bar, fed by rpc search_clubs (typos, accents; a local
  // substring match if it fails). Picking a row puts the clean name in the field, so callers keep SH.clubs().find().
  // opts.onNew(name) adds a last row "Add a new club" (the add page); opts.onType() runs on every edit.
  SH.clubField = function (input, id, opts) {
    opts = opts || {};
    var box = SH.el('div', 'sug sug--field'), timer = 0, seq = 0;
    box.id = id; box.hidden = true; input.parentNode.classList.add('ac-wrap'); input.after(box);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', id); input.setAttribute('aria-expanded', 'false');
    var close = function () { box.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    function pick(v, isNew) { input.value = v; close(); if (isNew) opts.onNew(v); else input.focus(); }
    function row(main, sub, icon, fn) {
      var li = SH.el('li'), b = SH.el('button', 'prow'), ic = SH.el('span', 'ico', icon), t = SH.el('span');
      b.type = 'button'; ic.setAttribute('aria-hidden', 'true');
      t.appendChild(SH.el('b', null, main)); t.appendChild(SH.el('small', null, sub));
      b.appendChild(ic); b.appendChild(t); b.addEventListener('click', fn); li.appendChild(b); return li;
    }
    function draw(q, rows, cs) {
      box.textContent = '';
      var ul = SH.el('ul');
      rows.forEach(function (c) {
        var clean = SH.noFlag(c.name), co = cs.by[c.country];
        ul.appendChild(row(clean, co ? co.name : (c.country || 'Club'), (co && co.flag) || '⚽', function () { pick(clean); }));
      });
      if (!rows.length) box.appendChild(SH.el('p', null, opts.onNew ? 'No club found. Check the spelling or add it' : 'No club found'));
      if (opts.onNew) {
        var n = q.replace(/\s+/g, ' ');
        ul.appendChild(row('Add a new club', n + '. We check it before it appears', '+', function () { pick(n, true); }));
      }
      if (ul.childElementCount) box.appendChild(ul);
      box.hidden = false; input.setAttribute('aria-expanded', 'true');
    }
    function run() {
      var q = input.value.trim(), my = ++seq;
      if (SH.fold(q).length < 2) return close();
      var hits = SH.rpc('search_clubs', { q: q }).catch(function () {
        return SH.clubs().then(function (c) { var f = SH.fold(q); return c.list.filter(function (x) { return SH.fold(x.name).indexOf(f) >= 0; }).slice(0, 10); });
      });
      Promise.all([hits, SH.countries().catch(function () { return { by: {} }; })]).then(function (r) {
        if (my === seq) draw(q, r[0] || [], r[1]); // a slower old answer never overwrites a newer one
      }, function () { if (my === seq) close(); });
    }
    input.addEventListener('input', function () { if (opts.onType) opts.onType(); clearTimeout(timer); timer = setTimeout(run, 150); });
    input.addEventListener('focus', function () { if (input.value.trim().length >= 2 && box.hidden) run(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') return close();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var bs = [].slice.call(box.querySelectorAll('button')); if (box.hidden || !bs.length) return;
      e.preventDefault(); bs[e.key === 'ArrowDown' ? 0 : bs.length - 1].focus();
    });
    box.addEventListener('keydown', function (e) {
      var bs = [].slice.call(box.querySelectorAll('button')), i = bs.indexOf(document.activeElement);
      if (e.key === 'Escape') { close(); input.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var k = i + (e.key === 'ArrowDown' ? 1 : -1); (k < 0 ? input : bs[Math.min(k, bs.length - 1)]).focus(); }
    });
    document.addEventListener('click', function (e) { if (!input.parentNode.contains(e.target)) close(); });
  };

  // ── Report a mistake (sticker page) ──
  var REASONS = [['wrong_club', 'It is a different club'], ['wrong_place_or_date', 'The place or the date is wrong'],
    ['not_football', 'It is not a football sticker'], ['duplicate', 'The same sticker is already here'], ['other', 'Something else']];
  var reported = function (a) { a.textContent = 'Reported'; a.removeAttribute('href'); a.removeAttribute('data-action'); };
  SH.handlers.report = function (a) {
    SH.needMe(a, function () {
      var d = SH.dialog('Report a mistake');
      var form = SH.el('form', 'stack'); form.noValidate = true;
      var field = function (id, label, el) { var f = SH.el('div', 'field'), l = SH.el('label', null, label); l.htmlFor = el.id = id; f.appendChild(l); f.appendChild(el); return f; };
      var sel = SH.el('select');
      REASONS.forEach(function (r) { var o = SH.el('option', null, r[1]); o.value = r[0]; sel.appendChild(o); });
      var club = SH.el('input'); club.placeholder = 'Start typing a club'; club.autocomplete = 'off';
      var clubF = field('rpc', 'Which club is it (optional)', club), cerr = SH.el('p', 'err'); cerr.hidden = true;
      var note = SH.el('textarea'); note.maxLength = 500; note.placeholder = 'How do you know';
      var go = SH.el('button', 'btn btn--primary btn--wide', 'Send the report'); go.type = 'submit';
      var fail = SH.el('p', 'err'); fail.hidden = true;
      [field('rpr', 'What is wrong', sel), clubF, field('rpn', 'Comment (optional)', note), fail, go,
        SH.el('p', 'hint', 'We check every report. The sticker stays where it is until then.')].forEach(function (x) { form.appendChild(x); });
      SH.clubField(club, 'rpc-list'); clubF.appendChild(cerr);
      sel.addEventListener('change', function () { clubF.hidden = sel.value !== 'wrong_club'; });
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        cerr.hidden = fail.hidden = true;
        var t = sel.value === 'wrong_club' ? club.value.trim() : '';
        (t ? SH.clubs().then(function (c) { return c.find(t); }) : Promise.resolve(null)).then(function (c) {
          if (t && !c) { cerr.textContent = 'Pick a club from the list, or name it in the comment'; cerr.hidden = false; return; }
          go.disabled = true; go.textContent = 'Sending…';
          return SH.rpc('report_sticker', { p_sticker_id: +a.dataset.id, p_reason: sel.value, p_suggested_club_id: c ? c.id : null, p_comment: note.value.trim() || null }, true)
            .then(function () {
              form.replaceWith(SH.el('p', null, 'Thanks, we will check it'));
              reported(a); setTimeout(function () { d.close(); }, 1500);
            }, function (er) {
              if (er.code === '23505') { reported(a); d.close(); return; } // already reported by this person
              if (SH.lost(er, a)) { d.close(); return; }
              go.disabled = false; go.textContent = 'Send the report';
              fail.textContent = er.code === '54000' ? 'That is enough reports for today. Thank you' : 'Not sent. Try again';
              fail.hidden = false;
            });
        });
      });
      d.body.appendChild(form);
    });
  };

  // ── Bell: the last 30 notifications, each one only a link (DESIGN §9). Opening marks the shown ones read. ──
  var TEXT = {
    new_follower: function (n) { return [(n.who || 'Someone') + ' follows you', 'A new follower']; },
    club_named: function () { return ['People named a club for your sticker', 'Help identify']; },
    sticker_approved: function () { return ['Your sticker is on the site', 'Accepted']; },
    sticker_rejected: function () { return ['One upload was not accepted', 'Open it to see why']; },
    new_stickers: function () { return ['New stickers in something you follow', 'Following']; },
    review_new: function () { return ['A new sticker is waiting for review', 'In review']; }
  };
  var HREF = { sticker: '/stickers/%.html', club: '/clubs/%.html', country: '/countries/%.html', city: '/cities/%.html' }; // collection/user pages come later: no link yet
  var notes = [];
  function bellCount() {
    var b = document.querySelector('.nav-bell'); if (!b) return;
    var n = notes.filter(function (x) { return !x.read_at; }).length, nb = b.querySelector('.nb');
    if (nb) nb.remove();
    if (n) b.appendChild(SH.el('span', 'nb', n > 9 ? '9+' : String(n)));
    b.setAttribute('aria-label', 'Notifications' + (n ? ', ' + n + ' new' : ''));
  }
  document.addEventListener('sh:me', function () {
    SH.db().then(function (c) {
      return c.from('notifications').select('id,kind,target_type,target_key,created_at,read_at').eq('user_id', SH.actor()).order('created_at', { ascending: false }).limit(30);
    }).then(function (r) {
      if (r.error) throw r.error;
      notes = r.data;
      var ids = notes.filter(function (n) { return n.target_type === 'user'; }).map(function (n) { return n.target_key; });
      if (!ids.length) return;
      return SH.get('profiles?select=id,display_name&id=in.(' + ids.map(encodeURIComponent).join(',') + ')').then(function (ps) {
        var by = {}; ps.forEach(function (p) { by[p.id] = p.display_name; });
        notes.forEach(function (n) { if (n.target_type === 'user') n.who = by[n.target_key]; });
      }, function () {});
    }).then(bellCount).catch(function () {});
  });
  // The bell opens a short list right under it (Victor 01.12: no window, smaller type; unread bold, read plain).
  var notePanel = null;
  function closeNotes() { if (notePanel) { notePanel.remove(); notePanel = null; var b = document.querySelector('.nav-bell'); if (b) b.setAttribute('aria-expanded', 'false'); } }
  document.addEventListener('click', function (e) { if (notePanel && !e.target.closest('.bell-wrap')) closeNotes(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && notePanel) { closeNotes(); var b = document.querySelector('.nav-bell'); if (b) b.focus(); } });
  SH.handlers.bell = function (a) {
    if (notePanel) return closeNotes();
    var wrap = a.closest('.bell-wrap'); if (!wrap) return;
    notePanel = SH.el('div', 'me-menu note-menu'); a.setAttribute('aria-expanded', 'true');
    if (!notes.length) notePanel.appendChild(SH.el('p', 'note-empty', 'Nothing new'));
    notes.forEach(function (n) {
      var t = (TEXT[n.kind] || TEXT.new_stickers)(n), href = HREF[n.target_type];
      if (n.kind === 'sticker_rejected') href = '/s.html?id=%'; // a rejected sticker has no public page
      if (n.kind === 'review_new') href = '/admin.html'; // waiting: no public page yet; the owner reviews it there (031)
      var row = SH.el(href ? 'a' : 'span', 'note' + (n.read_at ? '' : ' note--new'));
      if (href) row.href = href.replace('%', encodeURIComponent(n.target_key));
      row.appendChild(SH.el('b', null, t[0]));
      var when = n.created_at ? new Date(n.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
      row.appendChild(SH.el('small', null, t[1] + (when ? ' · ' + when : '')));
      notePanel.appendChild(row);
    });
    wrap.appendChild(notePanel);
    var unread = notes.filter(function (n) { return !n.read_at; }).map(function (n) { return n.id; });
    if (!unread.length) return;
    SH.rpc('mark_notifications_read', { p_ids: unread }, true).then(function () {
      var now = new Date().toISOString(); notes.forEach(function (n) { if (!n.read_at) n.read_at = now; }); bellCount(); // the open list keeps its bold
    }).catch(function () {});
  };

  // ── Search (SPEC §5): clubs, countries and cities from /search-index.json (written by build.js buildCollections),
  // public collections of people from REST. People are not searched: profiles has no "public" flag yet (premortem 2.4).
  var IKIND = { club: ['Club', 'Clubs'], country: ['Country', 'Countries'], city: ['City', 'Cities'], collection: ['Collection', 'Collections'] };
  SH.KIND = IKIND;
  var CREST = '<svg viewBox="0 0 48 56" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 4h40v24c0 12-8 20-20 24C12 48 4 40 4 28z"/><path d="M24 4v48M4 24h40"/></svg>';
  var PIN = '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M10 18s6-5.2 6-10A6 6 0 0 0 4 8c0 4.8 6 10 6 10z"/><circle cx="10" cy="8" r="2"/></svg>';
  SH.ICON = { club: CREST, city: PIN };
  SH.flags = {}; // CODE → flag emoji, from the index (codes are 3 letters: no arithmetic from letters)
  SH.flag = function (cc) { return SH.flags[cc] || ''; };
  SH.fold = function (s) { return SH.noFlag(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); }; // "Koln" finds "Köln"
  var index = null;
  SH.index = function () {
    if (!index) index = fetch('/search-index.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (d) {
      SH.flags = d.f || {};
      return d.items.map(function (x) {
        var url = x[0] === 'club' ? '/clubs/' + x[1] + '.html' : x[0] === 'country' ? '/countries/' + x[1] + '.html' : '/cities/' + x[1] + '.html';
        return { k: x[0], key: x[1], name: x[2], cc: x[3], n: x[4], newest: x[5], url: url, f: SH.fold(x[2]), iconUrl: x[7] ? d.i + x[7] : '',
          imgs: x[6].map(function (t) { return /^(\/|https?:)/.test(t) ? t : d.p + t + d.s; }) };
      });
    }, function (e) { index = null; throw e; });
    return index;
  };
  // Edits between two words; a swap of neighbours ("Chlesea") counts as one.
  function edits(a, b) {
    var m = [], i, j;
    for (i = 0; i <= a.length; i++) for (m[i] = [i], j = 1; j <= b.length; j++) {
      if (!i) { m[0][j] = j; continue; }
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) m[i][j] = Math.min(m[i][j], m[i - 2][j - 2] + 1);
    }
    return m[a.length][b.length];
  }
  // Typos: q against every run of as many words of the name. 1 edit from 4 letters, 2 from 8 ("Boston" is not Rostov);
  // only the closest names stay. The list carries .typo, so the pages can say these are guesses.
  var words = function (s) { return s.split(/[\s\-.'()/]+/).filter(Boolean); };
  function typos(items, f) {
    var n = words(f).length, out = []; f = words(f).join(' ');
    var best = f.length < 4 || f.length > 40 ? -1 : f.length < 8 ? 1 : 2;
    items.forEach(function (it) {
      var w = words(it.f), d = 9;
      for (var i = 0; i + n <= w.length; i++) d = Math.min(d, edits(f, w.slice(i, i + n).join(' ')));
      if (d < best) { best = d; out = []; }
      if (d === best) out.push(it);
    });
    out.sort(function (a, b) { return b.n - a.n; }); out.typo = out.length > 0;
    return out;
  }
  // Name starts with q, then a word starts with q, then contains q; biggest first inside each. Nothing: names with a typo in q.
  SH.match = function (items, q) {
    var f = SH.fold(q), out = [];
    if (f.length < 2) return out;
    items.forEach(function (it) {
      var i = it.f.indexOf(f); if (i < 0) return;
      out.push({ it: it, r: i === 0 ? 0 : /[\s\-.'(]/.test(it.f[i - 1]) ? 1 : 2 });
    });
    if (!out.length) return typos(items, f);
    return out.sort(function (a, b) { return a.r - b.r || b.it.n - a.it.n; }).map(function (x) { return x.it; });
  };
  // Public collections of people, by name. q goes in encoded and without PostgREST pattern/list characters.
  SH.findCollections = function (q, limit) {
    var c = String(q).replace(/[*%,()\\"]/g, ' ').trim().slice(0, 60);
    if (c.length < 2) return Promise.resolve([]);
    return SH.get('collections?select=id,name,icon_emoji,icon_url,profiles(display_name),collection_items(stickers(image_url))&is_private=eq.false'
      + '&name=ilike.' + encodeURIComponent('*' + c + '*') + '&order=created_at.desc&limit=' + limit);
  };
  SH.thumb = function (u) { // same thumbnails as the static tiles (pages.js squareImg)
    var P = SB + '/storage/v1/object/public/stickers/';
    if (!u || u.indexOf(P) !== 0) return u;
    return '/img/' + u.slice(P.length).replace(/%2F/gi, '/').replace(/\.[^./]+$/, '') + '_thumb.webp?v=2026-05-27';
  };

  // Suggestions under the top-bar field: from 2 letters, 150 ms after typing stops, 3 rows per kind + "See all results".
  // While loading the old list stays; nothing → "No matches. Press Enter to search"; an error closes the list (Enter still works).
  (function () {
    var input = document.getElementById('ns'); if (!input) return;
    var form = input.form, box = SH.el('div', 'sug'), timer = 0, seq = 0;
    box.id = 'ns-sug'; box.hidden = true; form.appendChild(box);
    input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', box.id); input.setAttribute('aria-expanded', 'false');
    var close = function () { box.hidden = true; input.setAttribute('aria-expanded', 'false'); };
    var ico = function (it) {
      var s = SH.el('span', 'ico'); s.setAttribute('aria-hidden', 'true');
      if (it.k === 'country') s.textContent = SH.flag(it.cc);
      else if (it.k === 'collection') s.textContent = it.icon || '⚽';
      else if (it.iconUrl) { var im = SH.el('img', 'crest'); im.src = it.iconUrl; im.alt = ''; s.appendChild(im); } // crest / coat of arms
      else s.innerHTML = SH.ICON[it.k]; // static markup only
      return s;
    };
    function row(it) {
      var li = SH.el('li'), a = SH.el('a', 'prow'); a.href = it.url;
      var t = SH.el('span'), b = SH.el('b');
      if (it.k === 'club' && SH.flag(it.cc)) { var fl = SH.el('span', 'flag', SH.flag(it.cc)); fl.setAttribute('aria-hidden', 'true'); b.appendChild(fl); }
      b.appendChild(document.createTextNode(it.name)); t.appendChild(b);
      t.appendChild(SH.el('small', null, it.line || IKIND[it.k][0] + ', ' + it.n + ' sticker' + (it.n === 1 ? '' : 's')));
      a.appendChild(ico(it)); a.appendChild(t); li.appendChild(a); return li;
    }
    function draw(q, items, cols) {
      box.textContent = '';
      if (items.typo && cols.length) items = []; // a person's collection has the exact name: no guesses
      if (items.typo) box.appendChild(SH.el('p', null, 'No exact match. Closest names:'));
      var groups = [['club'], ['city'], ['country']].map(function (k) { return [k[0], items.filter(function (x) { return x.k === k[0]; }).slice(0, 3)]; });
      groups.push(['collection', cols.map(function (c) {
        var n = (c.collection_items || []).length;
        return { k: 'collection', name: c.name, icon: c.icon_emoji, url: '/c/' + c.id,
          line: 'By ' + ((c.profiles && c.profiles.display_name) || 'a member') + ', ' + n + ' sticker' + (n === 1 ? '' : 's') };
      })]);
      var any = false;
      groups.forEach(function (g) {
        if (!g[1].length) return; any = true;
        box.appendChild(SH.el('h2', null, IKIND[g[0]][1]));
        var ul = SH.el('ul'); g[1].forEach(function (it) { ul.appendChild(row(it)); }); box.appendChild(ul);
      });
      if (!any) box.appendChild(SH.el('p', null, 'No matches. Press Enter to search'));
      else { var all = SH.el('a', 'more', 'See all results for ' + q); all.href = '/search.html?q=' + encodeURIComponent(q); box.appendChild(all); }
      box.hidden = false; input.setAttribute('aria-expanded', 'true');
    }
    function run() {
      var q = input.value.trim(), my = ++seq;
      if (SH.fold(q).length < 2) return close();
      Promise.all([SH.index(), SH.findCollections(q, 3).catch(function () { return []; })]).then(function (r) {
        if (my === seq) draw(q, SH.match(r[0], q), r[1]); // a slower old answer never overwrites a newer one
      }, function () { if (my === seq) close(); });
    }
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 150); });
    input.addEventListener('focus', function () { if (input.value.trim().length >= 2) run(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') return close();
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      var links = [].slice.call(box.querySelectorAll('a')); if (box.hidden || !links.length) return;
      e.preventDefault(); links[e.key === 'ArrowDown' ? 0 : links.length - 1].focus();
    });
    box.addEventListener('keydown', function (e) {
      var links = [].slice.call(box.querySelectorAll('a')), i = links.indexOf(document.activeElement);
      if (e.key === 'Escape') { close(); input.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); var n = i + (e.key === 'ArrowDown' ? 1 : -1); (n < 0 ? input : links[Math.min(n, links.length - 1)]).focus(); }
    });
    document.addEventListener('click', function (e) { if (!form.contains(e.target)) close(); });
    form.addEventListener('submit', function (e) { if (!input.value.trim()) e.preventDefault(); });
  })();

  // The owner's "Acting as" strip, on every page (Victor 01.12): a switcher Me / every virtual author instead of Stop.
  // Every action goes to the chosen author (VIRTUAL-AUTHORS.md §1). Shown at once while acting (no flicker), otherwise
  // once is_owner() says yes; anyone else never sees it, and a stale Act as is dropped.
  (function () {
    if (!store(localStorage, TOKEN)) { store(localStorage, ACT, null); return; } // signed out: no acting as anyone
    var v = SH.actingAs(), bar = null;
    function draw() {
      if (bar) return;
      bar = SH.el('div', 'actas'); var inner = SH.el('div', 'container actas-in'), t = SH.el('span', 'actas-t');
      t.appendChild(document.createTextNode(v ? 'Acting as ' : 'Adding and editing as ')); t.appendChild(SH.el('b', null, v ? (v.name || 'a virtual author') : 'me'));
      var lab = SH.el('label', 'visually-hidden', 'Act as'), sel = SH.el('select', 'actas-sel'); lab.htmlFor = sel.id = 'actas-sel';
      var opt = function (val, txt) { var o = SH.el('option', null, txt); o.value = val; sel.appendChild(o); return o; };
      opt('', 'Me' + (SH.me && SH.me.name ? ' (' + SH.me.name + ')' : ''));
      if (v) opt(v.id, v.name || 'a virtual author'); // until the list loads
      sel.value = v ? v.id : '';
      sel.addEventListener('change', function () {
        if (!sel.value) return SH.setActAs(null);
        var o = sel.options[sel.selectedIndex]; SH.setActAs({ id: sel.value, name: o.dataset.name || o.textContent });
      });
      SH.rpc('virtual_authors_list').then(function (rows) {
        var keep = sel.value; while (sel.options.length > 1) sel.remove(1);
        (rows || []).slice().sort(function (a, b) { return String(a.display_name).localeCompare(String(b.display_name)); }).forEach(function (r) {
          var o = opt(r.id, r.display_name + (r.country ? ' · ' + r.country : '')); o.dataset.name = r.display_name;
        });
        sel.value = keep;
      }).catch(function () {});
      inner.appendChild(t); inner.appendChild(lab); inner.appendChild(sel); bar.appendChild(inner);
      var top = document.querySelector('header.top'); if (top) top.after(bar);
    }
    if (v) draw();
    document.addEventListener('sh:me', function () {
      SH.rpc('is_owner').then(function (yes) {
        if (!yes) { if (v) SH.setActAs(null); return; } // another person on this browser: drop it
        draw();
        var me = bar.querySelector('.actas-sel option[value=""]'); if (me && SH.me && SH.me.name) me.textContent = 'Me (' + SH.me.name + ')';
      }).catch(function () {});
    });
  })();

  // Owner tools on club and city pages (js/v3-owner.js): fetched only when the database says this person is the owner.
  document.addEventListener('sh:me', function () {
    if (SH.ownerTools || !document.querySelector('.chead-act [data-key^="club:"], .chead-act [data-key^="city:"]')) return;
    SH.ownerTools = true;
    SH.rpc('is_owner').then(function (yes) {
      if (!yes) return;
      var s = document.createElement('script'); s.src = '/js/v3-owner.js'; s.defer = true; document.body.appendChild(s);
    }).catch(function () {});
  });

  // Help identify list: how many different clubs people named for each sticker, in the round mark collections use
  // (Victor 16.12). Live, like the guesses on a sticker page: never baked into HTML.
  (function () {
    if (location.pathname.indexOf('/identify/') !== 0) return;
    var tiles = {};
    document.querySelectorAll('a.tile[href^="/stickers/"]').forEach(function (a) { tiles[parseInt(a.getAttribute('href').slice(10), 10)] = a; });
    var ids = Object.keys(tiles);
    if (!ids.length) return;
    SH.get('guesses?select=sticker_id,name_key&sticker_id=in.(' + ids.join(',') + ')').then(function (rows) {
      var keys = {};
      rows.forEach(function (g) { (keys[g.sticker_id] = keys[g.sticker_id] || {})[g.name_key] = 1; });
      ids.forEach(function (id) {
        var a = tiles[id], img = a.querySelector('img'), n = Object.keys(keys[id] || {}).length;
        if (!img) return;
        var wrap = SH.el('span'); wrap.style.position = 'relative'; wrap.style.display = 'block'; // ponytail: inline, so v3.css (hashed into every page) stays as it is
        img.replaceWith(wrap); wrap.appendChild(img);
        var b = SH.el('span', 'col-flag num', String(n)); b.style.fontWeight = '700'; b.setAttribute('aria-hidden', 'true');
        b.style.paddingTop = '0.2em'; // Epilogue digits sit 2 px above the line-box centre (measured 16.12); text-box does nothing on a flex box
        if (!n) { b.style.background = 'var(--color-ink)'; b.style.color = 'var(--color-paper)'; } // nobody has tried yet: inverted (Victor 16.12)
        wrap.appendChild(b);
        a.appendChild(SH.el('span', 'visually-hidden', n === 1 ? ', 1 club named' : ', ' + n + ' clubs named'));
      });
    }).catch(function () { /* no marks: the list still works */ });
  })();

  // Every action button is a plain link in the HTML (it works without JS); here it becomes an action.
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-action],[data-auth]');
    var act = a && (a.dataset.action || a.dataset.auth);
    if (!a || a.tagName === 'FORM' || !SH.handlers[act]) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // new tab: let the link work
    e.preventDefault();
    SH.handlers[act](a);
  });
  boot();
})();
