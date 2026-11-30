// v3 client: everything that depends on who is looking. The static HTML is the same for everyone (and for Google);
// this file only adds to it. Every string from the DB goes in via textContent, never innerHTML.
(function () {
  var SB = 'https://rbmeslzlbsolkxnvesqb.supabase.co';
  var KEY = 'sb_publishable_sGDiQzwEi3G1F3n0z_d67A_SlWdO1f-'; // public key, same as shared.js CONFIG
  var SH = window.SH = { handlers: {} };

  // Public reads with the public key: no library, no session.
  SH.get = function (path) {
    return fetch(SB + '/rest/v1/' + path, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
  };

  SH.el = function (tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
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
  var TOKEN = 'sb-rbmeslzlbsolkxnvesqb-auth-token', PENDING = 'sh-pending';
  var store = function (s, k, v) { try { return v === undefined ? s.getItem(k) : (v === null ? s.removeItem(k) : s.setItem(k, v)); } catch (e) { return null; } };
  var client = null;
  SH.db = function () {
    if (!client) client = new Promise(function (ok, fail) {
      var s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = fail; document.head.appendChild(s);
    }).then(function () { return window.supabase.createClient(SB, KEY, { auth: { flowType: 'pkce' } }); }); // pkce: only a one-time code ever sits in the URL
    return client;
  };
  SH.me = null; // { id, name, avatar } once signed in

  // Writes go through RPCs that take the author from current_actor(p_act_as). The "Act as" switch comes with the
  // admin package (virtual authors); until then p_act_as is always null = the signed-in person.
  SH.actAs = function () { return null; };
  SH.rpc = function (name, args, act) {
    if (act) args = Object.assign({ p_act_as: SH.actAs() }, args);
    return SH.db().then(function (c) { return c.rpc(name, args || {}); }).then(function (r) {
      if (r.error) { var e = new Error(r.error.message); e.code = r.error.code; e.status = r.status; throw e; }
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
    var p = SH.el('p', 'hint', 'We take your name, email and profile photo from Google, nothing else. Browsing, search and quizzes work without an account.');
    d.body.appendChild(p);
  }
  SH.handlers.signin = function () { signIn(null); };

  // Signed in: the top bar shows the bell and the person instead of "Sign in".
  var swapped = [];
  function restoreBar() { swapped.forEach(function (p) { p[1].replaceWith(p[0]); }); swapped = []; }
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
      a.replaceWith(me); swapped.push([a, me]);
    });
    if (!early) document.dispatchEvent(new CustomEvent('sh:me'));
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
        var a = document.querySelector(sel); pd.replay = true;
        if (a && SH.handlers[pd.action]) SH.handlers[pd.action](a, pd);
      });
    }).catch(function () { /* library or network down: the page stays as it is for a visitor */ });
  }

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
