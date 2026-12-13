// v3 /admin.html on top of js/v3-app.js (SH): the owner's review queue (SPEC §5 "Адмінка", package 2.5а).
//   Uploads: Approve (Edge Function approve-sticker, batched) / Reject with a reason (reject_sticker)
//   Reports: Dismiss (resolve_report). "Change the club" and "Confirmed clubs" come in 2.5б (server-side wrapper, 022 header).
// Not the owner, or signed out → "This page is not here" (DESIGN 7b). The data itself is guarded by the RPCs (owners only).
// Every DB string (reasons, comments, names) goes in via textContent.
(function () {
  if (!window.SH) return;
  var el = SH.el, wait = document.getElementById('ad-wait'), root = wait.parentNode;
  var PENDING = SH.SB + '/storage/v1/object/stickers-pending/';
  var notHere = function () { wait.textContent = 'This page is not here'; };
  var hasToken = false; try { hasToken = !!localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token'); } catch (e) {}
  if (!hasToken) return notHere();
  var gone = setTimeout(function () { if (!SH.me) notHere(); }, 8000);
  var REASON = { wrong_club: 'It is a different club', wrong_place_or_date: 'The place or the date is wrong',
    not_football: 'It is not a football sticker', duplicate: 'The same sticker is already here', other: 'Something else' };
  var READY = [['Two stickers in the photo', 'There are two stickers in the photo. Please send one sticker per photo.'],
    ['Not a football sticker', 'This is not a football sticker.'],
    ['Wrong club', 'The club does not match the sticker. Please send it again with the right club.'],
    ['Photo unclear', 'The sticker is hard to see in this photo. Please send a sharper one.']];
  var flagOf = function (s) { var m = String(s || '').match(/\p{Regional_Indicator}{2}/u); return m ? m[0] : ''; };
  var dot = function (t) { return /[.!?»]$/.test(t) ? t : t + '.'; }; // "Lena M." does not get a second dot
  var month = function (d) { return d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''; };

  SH.onMe(function () {
    clearTimeout(gone);
    SH.rpc('is_owner').then(function (yes) {
      if (!yes) return notHere();
      return Promise.all([SH.rpc('admin_queue'), SH.rpc('admin_reports'), SH.clubs()]).then(function (r) { draw(r[0], r[1], r[2]); });
    }).catch(function (err) { if (!SH.lost(err, wait)) wait.textContent = 'Could not load. Try again'; });
  });

  var sections = [];
  function section(title, id) {
    var s = el('section', 'task'), h = el('div', 'head'), h2 = el('h2', null, title); h2.id = id; sections.push(s);
    s.setAttribute('aria-labelledby', id); h.appendChild(h2); s.appendChild(h);
    var rows = el('div', 'rows rows--flush'); s.appendChild(rows); root.appendChild(s); return rows;
  }
  function row(src, club, line) {
    var r = el('div', 'rowi rowi--q'), img = el('img'); img.alt = ''; if (src) img.src = src;
    if (src) { // click the photo: the whole sticker as large as the screen allows
      var zoom = btn('rowi-zoom'); zoom.setAttribute('aria-label', 'Open the photo large'); zoom.appendChild(img); r.appendChild(zoom);
      zoom.addEventListener('click', function () { var d = SH.dialog(club ? SH.noFlag(club) : 'Sticker', 'dlg--photo'), big = el('img'); big.src = src; big.alt = ''; d.body.appendChild(big); });
    } else r.appendChild(img);
    var h = el('div', 'rowi-h'), b = el('b'), f = flagOf(club);
    if (f) { var fs = el('span', 'flag', f); fs.setAttribute('aria-hidden', 'true'); b.appendChild(fs); }
    b.appendChild(document.createTextNode(club ? SH.noFlag(club) : 'Club unknown')); h.appendChild(b);
    h.appendChild(el('span', 'sm muted', line)); r.appendChild(h);
    var a = el('div', 'rowi-a'); r.appendChild(a);
    return { r: r, h: h, a: a };
  }
  var btn = function (cls, t) { var b = el('button', cls, t); b.type = 'button'; return b; };
  var names = function (ids) {
    ids = ids.filter(Boolean).filter(function (x, i, a) { return a.indexOf(x) === i; });
    if (!ids.length) return Promise.resolve({});
    return SH.get('profiles?select=id,display_name&id=in.(' + ids.join(',') + ')').then(function (rows) {
      var m = {}; rows.forEach(function (p) { m[p.id] = p.display_name || 'a member'; }); return m;
    }, function () { return {}; });
  };

  function draw(queue, reports, clubs) {
    wait.remove();
    var clubName = {}; clubs.list.forEach(function (c) { clubName[c.id] = c.name; });
    var hd = el('section', 'task'), h1 = el('h1', null, 'Review queue'); hd.appendChild(h1); root.appendChild(hd);
    // two tabs on one page: #auto = Automatic collections (SPEC §2: admin.html, tabs Queue / Automatic collections)
    var tabs = el('div', 'tabs'), qs = [], autoBox = el('section', 'task'), vaBox = el('section', 'task');
    tabs.setAttribute('role', 'tablist'); hd.appendChild(tabs); autoBox.hidden = vaBox.hidden = true;
    var TABS = [['', 'Review queue'], ['#auto', 'Automatic collections'], ['#authors', 'Virtual authors']];
    TABS.forEach(function (t) {
      var b = btn(null, t[1]); b.setAttribute('role', 'tab'); tabs.appendChild(b);
      b.addEventListener('click', function () { history.replaceState(null, '', '/admin.html' + t[0]); show(); });
    });
    function show() {
      var i = Math.max(0, TABS.map(function (t) { return t[0]; }).indexOf(location.hash));
      tabs.querySelectorAll('button').forEach(function (b, j) { b.setAttribute('aria-selected', String(i === j)); });
      h1.textContent = TABS[i][1];
      qs.forEach(function (x) { x.hidden = i !== 0; }); autoBox.hidden = i !== 1; vaBox.hidden = i !== 2;
      if (i === 1 && !autoBox.childElementCount) autos(autoBox);
      if (i === 2 && !vaBox.childElementCount) authors(vaBox);
    }

    // ── Uploads ──
    var up = section('Uploads', 'q-up');
    if (!queue.length) up.appendChild(el('p', 'muted', 'Nothing waiting'));
    var paths = queue.map(function (s) { return s.image_url.indexOf(PENDING) === 0 ? decodeURIComponent(s.image_url.slice(PENDING.length)) : null; });
    Promise.all([
      names(queue.map(function (s) { return s.author_id; })),
      paths.some(Boolean) ? SH.db().then(function (c) { return c.storage.from('stickers-pending').createSignedUrls(paths.filter(Boolean), 3600); })
        .then(function (r) { var m = {}; (r.data || []).forEach(function (x) { m[x.path] = x.signedUrl; }); return m; }, function () { return {}; }) : {}
    ]).then(function (r) {
      queue.forEach(function (s, i) { up.appendChild(upload(s, paths[i] ? r[1][paths[i]] : SH.thumb(s.image_url), r[0][s.author_id] || 'a member', clubName[s.club_id])); });
    });

    // ── Waiting for a club (041): approved "Help identify" stickers; people's guesses, then the owner gives the club ──
    var wfc = section('Waiting for a club', 'q-wfc');
    SH.get('stickers?select=id,image_url,location,found&club_id=is.null&status=eq.approved&order=id').then(function (list) {
      if (!list.length) { wfc.appendChild(el('p', 'muted', 'Nothing waiting')); return; }
      return SH.get('guesses?select=sticker_id,name_key,club_id,new_club_name,confirmed_at,hidden&sticker_id=in.(' + list.map(function (x) { return x.id; }).join(',') + ')')
        .catch(function () { return []; }).then(function (gs) {
          list.forEach(function (st) { wfc.appendChild(waiting(st, gs.filter(function (g) { return g.sticker_id === st.id && !g.hidden; }), clubName)); });
        });
    }, function () { wfc.appendChild(el('p', 'err', 'Could not load. Try again')); });

    // ── Reports ──
    var rep = section('Reports', 'q-rep');
    qs = sections; root.appendChild(autoBox); root.appendChild(vaBox); show();
    if (!reports.length) rep.appendChild(el('p', 'muted', 'Nothing waiting'));
    else Promise.all([
      SH.get('stickers?select=id,image_url,location,club_id&id=in.(' + reports.map(function (x) { return x.sticker_id; }).join(',') + ')').catch(function () { return []; }),
      names(reports.map(function (x) { return x.user_id; }))
    ]).then(function (r) {
      var st = {}; r[0].forEach(function (s) { st[s.id] = s; });
      reports.forEach(function (x) { rep.appendChild(report(x, st[x.sticker_id], r[1][x.user_id] || 'a member', clubName)); });
    });
  }

  // Automatic collections: every club, "No icon" first (SPEC §5); each row opens the club page, where the owner edits it.
  // Countries and cities: their v3 pages do not show an icon or description yet, so they are not listed.
  function autos(box) {
    box.appendChild(el('p', 'muted', 'Loading…'));
    SH.get('clubs?select=id,name,icon_url,description&order=name').then(function (list) { box.textContent = ''; autoList(box, list); },
      function () { box.textContent = ''; box.appendChild(el('p', 'err', 'Could not load. Try again')); });
  }
  function autoList(box, list) {
    var none = list.filter(function (c) { return !c.icon_url; });
    var chips = el('div', 'chips'), ul = el('ul', 'part');
    chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Filter');
    [['No icon', none], ['All clubs', list]].forEach(function (o, i) {
      var c = btn('chip', o[0]); c.setAttribute('aria-pressed', i ? 'false' : 'true'); c.appendChild(el('span', 'num', String(o[1].length)));
      c.addEventListener('click', function () { chips.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', String(x === c)); }); fill(o[1]); });
      chips.appendChild(c);
    });
    function fill(rows) {
      ul.textContent = '';
      rows.forEach(function (c) {
        var li = el('li'), a = el('a', 'prow'); a.href = '/clubs/' + c.id + '.html';
        var ico = el('span', 'ico'); ico.setAttribute('aria-hidden', 'true');
        if (c.icon_url) { var im = el('img'); im.src = c.icon_url; im.alt = ''; ico.appendChild(im); } else ico.innerHTML = SH.ICON.club; // static markup
        var t = el('span'), b = el('b'), f = flagOf(c.name);
        if (f) { var fs = el('span', 'flag', f); fs.setAttribute('aria-hidden', 'true'); b.appendChild(fs); }
        b.appendChild(document.createTextNode(SH.noFlag(c.name))); t.appendChild(b);
        t.appendChild(el('small', null, 'Club' + (c.icon_url ? '' : ', no icon') + (c.description ? '' : ', no description')));
        a.appendChild(ico); a.appendChild(t); li.appendChild(a); ul.appendChild(li);
      });
    }
    box.appendChild(chips); box.appendChild(ul); fill(none);
  }

  // Virtual authors (VIRTUAL-AUTHORS.md): list (virtual_authors_list), New author (Edge Function create-virtual-author),
  // Act as (SH.setActAs). Editing one = Act as, then Edit profile on /me.html (update_profile takes p_act_as).
  function authors(box) {
    var ul = el('ul', 'part'), acting = SH.actAs();
    box.appendChild(el('p', 'muted', 'People on the site who are not real accounts. Act as one to add stickers, collections or edit the profile in their name.'));
    var form = el('form', 'stack'); form.noValidate = true;
    var field = function (fid, label, x) { var w = el('div', 'field'), l = el('label', null, label); l.htmlFor = x.id = fid; w.appendChild(l); w.appendChild(x); return w; };
    var nm = el('input'); nm.maxLength = 40; nm.placeholder = 'For example Lisbon Walker';
    var hn = el('input'); hn.maxLength = 30; hn.placeholder = 'lisbon_walker'; hn.autocomplete = 'off';
    var cc = el('input'); cc.maxLength = 3; cc.placeholder = 'PRT (optional)';
    nm.addEventListener('input', function () { if (!hn.dataset.typed) hn.value = nm.value.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30); });
    hn.addEventListener('input', function () { hn.dataset.typed = '1'; });
    var go = el('button', 'btn btn--primary', 'Create the author'); go.type = 'submit';
    var said = el('p', 'sm');
    [el('h2', null, 'New author'), field('va-n', 'Name', nm), field('va-h', 'Handle (a-z, 0-9, _)', hn), field('va-c', 'Country code', cc), go, said].forEach(function (x) { form.appendChild(x); });
    form.addEventListener('submit', function (e) {
      e.preventDefault(); said.className = 'sm'; said.textContent = '';
      go.disabled = true; go.textContent = 'Creating…';
      SH.db().then(function (c) { return c.auth.getSession(); }).then(function (r) {
        return fetch(SH.SB + '/functions/v1/create-virtual-author', { method: 'POST',
          headers: { apikey: SH.KEY, Authorization: 'Bearer ' + (r.data.session && r.data.session.access_token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ display_name: nm.value, handle: hn.value, country: cc.value || null }) });
      }).then(function (res) { return res.json().then(function (j) { if (!res.ok) { var er = new Error(j.error || res.status); er.status = res.status; throw er; } return j; }); })
        .then(function (a) { nm.value = hn.value = cc.value = ''; delete hn.dataset.typed; said.textContent = 'Created ' + a.display_name; var none = ul.querySelector('li.muted'); if (none) none.remove(); ul.prepend(item({ id: a.id, display_name: a.display_name, handle: a.handle, country: a.country, stickers: 0 })); },
          function (er) { if (!SH.lost(er, go)) { said.className = 'err'; said.textContent = 'Not created: ' + er.message; } })
        .then(function () { go.disabled = false; go.textContent = 'Create the author'; });
    });
    function item(a) {
      var li = el('li'), link = el('a', 'prow'); link.href = '/u.html?id=' + a.id;
      var ico = el('span', 'ico', (a.display_name || '?').slice(0, 1).toUpperCase()); ico.setAttribute('aria-hidden', 'true');
      var t = el('span'); t.appendChild(el('b', null, a.display_name || a.handle));
      t.appendChild(el('small', null, '@' + a.handle + (a.country ? ', ' + a.country : '') + ', ' + a.stickers + ' sticker' + (a.stickers === 1 ? '' : 's')));
      link.appendChild(ico); link.appendChild(t); li.appendChild(link);
      var b = btn('btn btn--sm', acting === a.id ? 'Stop acting' : 'Act as');
      b.addEventListener('click', function () { SH.setActAs(acting === a.id ? null : { id: a.id, name: a.display_name || a.handle }); });
      li.appendChild(b); return li;
    }
    box.appendChild(ul); box.appendChild(form);
    SH.rpc('virtual_authors_list').then(function (rows) {
      if (!rows.length) ul.appendChild(el('li', 'muted', 'No virtual authors yet'));
      rows.forEach(function (a) { ul.appendChild(item(a)); });
    }, function (er) { if (!SH.lost(er, go)) ul.appendChild(el('li', 'err', 'Could not load. Try again')); });
  }

  // Approvals go out in one call a few seconds after the last press: GitHub keeps one queued page run, so
  // one dispatch per press would lose pages (approve-sticker header). Up to 10 ids per call (MAX_IDS there).
  var batch = [], timer = 0;
  function approveLater(id, done, pick) {
    batch.push({ id: id, done: done, pick: pick }); clearTimeout(timer); timer = setTimeout(sendBatch, batch.length >= 10 ? 0 : 4000);
  }
  function sendBatch() {
    var now = batch.splice(0, 10); if (!now.length) return;
    var picks = {}; now.forEach(function (x) { if (x.pick) picks[x.id] = x.pick; });
    SH.approve(now.map(function (x) { return x.id; }), picks).then(function (res) {
      now.forEach(function (x) {
        var ok = res.approved.indexOf(x.id) >= 0, made = res.created_clubs && res.created_clubs[x.id];
        if (ok && made) return enrichClub(made, x.pick.new_name, x.pick.new_country, x.done);
        x.done(ok ? (res.pages_not_generated.indexOf(x.id) >= 0 ? 'Approved. Its page was not generated: tell Claude the id ' + x.id : made ? 'Approved. The club is created' : 'Approved') : 'Not approved: ' + (res.skipped[x.id] || 'unknown'), ok);
      });
    }, function (e) { now.forEach(function (x) { x.done('Not approved: ' + e.message, false); }); });
    if (batch.length) timer = setTimeout(sendBatch, 0);
  }
  // A club created at approval gets its city, hashtags and link from /api/enrich-club (Claude + web search); the
  // update rebuilds the club page (trigger 004). A failure only leaves them empty, to fill on the club page.
  function enrichClub(id, name, country, done, lead) {
    lead = lead || 'Approved. The club is created';
    done(lead + '. Looking up its city and links…', true);
    SH.db().then(function (c) {
      return c.auth.getSession().then(function (r) {
        return fetch('/api/enrich-club', { method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (r.data.session && r.data.session.access_token) },
          body: JSON.stringify({ clubName: name, countryCode: country, field: 'all' }) });
      }).then(function (x) { return x.json().then(function (j) { if (!x.ok) throw new Error(j.error || x.status); return j.data || {}; }); })
        .then(function (d) {
          var keys = Object.keys(d); if (!keys.length) return '';
          return c.from('clubs').update(d).eq('id', id).select('id').then(function (u) { // RLS can match 0 rows silently
            if (u.error) throw u.error; if (!u.data || !u.data.length) throw new Error('the club was not updated');
            return keys.map(function (k) { return d[k]; }).join(' · '); // the values, so a wrong link is seen at once
          });
        });
    }).then(function (what) { done(what ? lead + '. Filled: ' + what + '. Wrong? Fix it on the club page' : lead + '; no city or links found, fill them on its page', true); },
      function (e) { done(lead + ', but its city and links were not filled (' + e.message + '): fill them on its page', true); });
  }
  window.addEventListener('beforeunload', function (e) { if (batch.length) { e.preventDefault(); e.returnValue = ''; } });

  function upload(s, src, author, club) {
    var where = [s.location, month(s.found)].filter(Boolean).join(', ');
    var fresh = !s.club_id; // a new club proposed with the sticker (037), or no club at all: "I don't know the club" (040)
    var o = row(src, fresh ? (s.proposed_club_name ? 'New club: ' + s.proposed_club_name : 'Club unknown') : club, where ? where + '.' : 'Place not given.');
    // When it came in (absolute, the owner's clock) and who sent it; the name opens the profile in a new tab (Victor 13.12)
    var sent = el('span', 'sm muted', 'Added ' + new Date(s.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' by ');
    var who = el(s.author_id ? 'a' : 'span', null, author); // a deleted account leaves author_id empty: no link then
    if (s.author_id) { who.href = '/u.html?id=' + s.author_id; who.target = '_blank'; who.rel = 'noopener'; }
    sent.appendChild(who); o.h.appendChild(sent);
    var pick = fresh ? newClub(o, s) : null;
    // Difficulty is set here, at review (Victor 13.12): 1 by default, the owner switches it before Approve
    var level = s.difficulty || 1, lv = el('div', 'chips chips--lv'); lv.setAttribute('role', 'group'); lv.setAttribute('aria-label', 'Difficulty');
    lv.appendChild(el('span', 'sm muted', 'Difficulty'));
    [1, 2, 3].forEach(function (n) {
      var c = btn('chip', String(n)); c.setAttribute('aria-pressed', String(n === level));
      c.addEventListener('click', function () { level = n; lv.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', String(x === c)); }); });
      lv.appendChild(c);
    });
    o.r.insertBefore(lv, o.a); // its own row above the buttons: three 44px targets do not fit beside a phone thumbnail
    var ok = btn('btn btn--strong', 'Approve'), no = btn('btn', 'Reject'), said = el('p', 'sm');
    var view = el('a', 'btn', 'View page'); view.href = '/s.html?id=' + s.id; // the sticker as a page, In review (Victor 01.12)
    o.a.appendChild(view); o.a.appendChild(ok); o.a.appendChild(no); o.h.appendChild(said);
    var finish = function (t, good) { said.textContent = t; said.className = good ? 'sm' : 'err'; o.a.hidden = good; lv.querySelectorAll('button').forEach(function (b) { b.disabled = good; }); if (good && o.nc) o.nc.remove(); if (!good) { ok.disabled = no.disabled = false; ok.textContent = 'Approve'; } };
    ok.addEventListener('click', function () {
      var p = pick && pick(); if (pick && !p) return;
      ok.disabled = no.disabled = true; ok.textContent = 'Approving…';
      if (level === (s.difficulty || 1)) return approveLater(s.id, finish, p);
      // rpc, not a client UPDATE: a pending row is invisible to the client under RLS (039)
      SH.rpc('set_pending_sticker_difficulty', { p_sticker_id: s.id, p_difficulty: level }).then(function () {
        s.difficulty = level; approveLater(s.id, finish, p);
      }, function (e) { finish('Not approved: the difficulty was not saved (' + (e.message || e.code) + ')', false); });
    });
    no.addEventListener('click', function () {
      if (o.r.querySelector('.rowi-f')) return;
      var f = el('div', 'rowi-f'), chips = el('div', 'chips'), field = el('div', 'field'), lab = el('label', null, 'Reason the member will read'), ta = el('textarea');
      chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Ready reasons');
      ta.id = 'why-' + s.id; lab.htmlFor = ta.id; ta.maxLength = 300;
      READY.forEach(function (rr) {
        var c = btn('chip', rr[0]); c.setAttribute('aria-pressed', 'false');
        c.addEventListener('click', function () { chips.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', x === c ? 'true' : 'false'); }); ta.value = rr[1]; });
        chips.appendChild(c);
      });
      field.appendChild(lab); field.appendChild(ta); f.appendChild(chips); f.appendChild(field); o.r.appendChild(f);
      var cancel = btn('btn', 'Cancel'), send = btn('btn btn--strong', 'Send rejection');
      o.a.textContent = ''; o.a.appendChild(cancel); o.a.appendChild(send); ta.focus();
      cancel.addEventListener('click', function () { f.remove(); o.a.textContent = ''; o.a.appendChild(view); o.a.appendChild(ok); o.a.appendChild(no); });
      send.addEventListener('click', function () {
        var why = ta.value.trim(); if (!why) { ta.focus(); return; }
        send.disabled = true;
        SH.rpc('reject_sticker', { p_sticker_id: s.id, p_reason: why }).then(function () { f.remove(); finish('Rejected. The member gets the reason', true); }, function (err) {
          send.disabled = false;
          if (!SH.lost(err, send)) said.textContent = err.code === 'P0002' ? 'It is no longer waiting: reload the page' : 'Not rejected. Try again';
        });
      });
    });
    return o.r;
  }

  // New club (037): Approve creates it from the name and country below (both editable), or puts the sticker in one of
  // the similar clubs already in the catalogue. The server reuses a club with the same name and country, never a copy.
  function newClub(o, s) {
    var f = el('div', 'rowi-f'), sim = el('p', 'sm', 'Similar in the catalogue'), chips = el('div', 'chips'), note = el('p', 'sm muted');
    var nm = el('input'), ct = el('select'), chosen = null;
    var field = function (fid, label, x) { var w = el('div', 'field'), l = el('label', null, label); l.htmlFor = x.id = fid; w.appendChild(l); w.appendChild(x); return w; };
    nm.value = s.proposed_club_name || ''; nm.maxLength = 80; nm.autocomplete = 'off';
    ct.appendChild(new Option('Choose the country', ''));
    chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Similar clubs'); sim.hidden = chips.hidden = true;
    var say = function () { note.className = 'sm muted';
      note.textContent = hiBox.checked ? 'Approve publishes it to Help identify. When people name the club, give it in Waiting for a club.'
        : chosen ? 'Approve puts the sticker in ' + chosen.name + '.'
        : !nm.value.trim() ? 'Type the club: pick a similar one from the catalogue or create it.'
        : 'Approve creates the club ' + nm.value.trim() + (ct.value ? ', ' + ct.options[ct.selectedIndex].text : '') + '.';
    };
    var press = function (c) {
      chosen = c; say();
      chips.querySelectorAll('.chip').forEach(function (x) { x.setAttribute('aria-pressed', String(!!c && x.dataset.id === String(c.id))); });
    };
    SH.countries().then(function (cs) {
      cs.list.forEach(function (c) { ct.appendChild(new Option(c.name + (c.flag ? ' ' + c.flag : ''), c.code)); });
      ct.value = s.proposed_club_country || ''; say();
    }, function () {});
    var find = function (q) { // the 3 nearest catalogue clubs for the typed name
      if (q.trim().length < 2) { chips.textContent = ''; sim.hidden = chips.hidden = true; return; }
      SH.rpc('search_clubs', { q: q.trim() }).then(function (rows) {
      if (q !== nm.value) return; // an older answer
      chips.textContent = '';
      (rows || []).slice(0, 3).forEach(function (c) {
        var b = btn('chip', SH.noFlag(c.name)); b.dataset.id = c.id; b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', function () { press(chosen && chosen.id === c.id ? null : { id: c.id, name: SH.noFlag(c.name) }); });
        chips.appendChild(b);
      });
      sim.hidden = chips.hidden = !chips.childElementCount;
      }, function () {});
    }, wait = null;
    find(nm.value);
    // 041: no club yet — publish to "Help identify" (/identify/); people name the club, the owner gives it later
    var hi = el('label', 'check'), hiBox = el('input'); hiBox.type = 'checkbox';
    hi.appendChild(hiBox); hi.appendChild(document.createTextNode(' Publish to Help identify, without a club'));
    hiBox.addEventListener('change', function () {
      press(null); nm.disabled = ct.disabled = hiBox.checked;
      chips.querySelectorAll('.chip').forEach(function (x) { x.disabled = hiBox.checked; });
      say();
    });
    nm.addEventListener('input', function () { press(null); clearTimeout(wait); wait = setTimeout(function () { find(nm.value); }, 300); }); ct.addEventListener('change', function () { press(null); });
    [sim, chips, field('nc-n-' + s.id, 'Club name', nm), field('nc-c-' + s.id, 'Country', ct), hi, note].forEach(function (x) { f.appendChild(x); });
    o.r.appendChild(f); o.nc = f; say();
    return function () { // the pick for approve-sticker, or null (and a hint) when the new club is not ready
      if (hiBox.checked) return { unknown: true };
      if (chosen) return { club_id: chosen.id };
      var n = nm.value.trim().replace(/\s+/g, ' ');
      note.className = 'err';
      if (n.length < 2 || /[<>"]/.test(n)) { note.textContent = 'Write the club name: 2 to 80 letters, no < > "'; nm.focus(); return null; }
      if (!ct.value) { note.textContent = 'Choose the country'; ct.focus(); return null; }
      note.className = 'sm muted'; return { new_name: n, new_country: ct.value };
    };
  }

  // A "Help identify" sticker: the names people gave (most first, the author's confirmed one marked), then Give the club.
  function waiting(st, gs, clubName) {
    var by = {};
    gs.forEach(function (g) {
      var k = g.name_key, b = by[k] || (by[k] = { n: 0, club_id: g.club_id, raw: g.new_club_name, name: g.club_id ? clubName[g.club_id] || 'club ' + g.club_id : g.new_club_name + ' (not in the catalogue)', ok: false });
      b.n++; if (g.confirmed_at) b.ok = true;
    });
    var top = Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return (b.ok - a.ok) || (b.n - a.n); });
    var line = top.length ? 'Named: ' + top.map(function (b) { return SH.noFlag(b.name) + ' ×' + b.n + (b.ok ? ', confirmed by the author' : ''); }).join('; ') + '.' : 'Nobody has named the club yet.';
    var where = [st.location, month(st.found)].filter(Boolean).join(', ');
    var o = row(SH.thumb(st.image_url), 'Club unknown', (where ? where + '. ' : '') + line);
    var a = el('a', 'more', 'Open the sticker'); a.href = '/stickers/' + st.id + '.html'; o.h.appendChild(a);
    var give = btn('btn btn--strong', 'Give the club'), said = el('p', 'sm'); o.a.appendChild(give); o.h.appendChild(said);
    var best = top.filter(function (b) { return b.club_id; })[0], fresh = top.filter(function (b) { return !b.club_id; })[0];
    give.addEventListener('click', function () {
      changeClub(o, { id: null, key: 's' + st.id, suggested_club_id: best && best.club_id, allowNew: true, newName: fresh && fresh.raw }, { id: st.id, club_id: null }, clubName, said);
    });
    return o.r;
  }

  // Change the club: the server does the RPC and the page dispatch (Edge Function change-club, 022 rule)
  function changeClub(o, x, s, clubName, said) {
    if (o.r.querySelector('.rowi-f')) return;
    var f = el('div', 'rowi-f'), field = el('div', 'field'), lab = el('label', null, 'The right club'), inp = el('input');
    inp.id = 'club-' + (x.key || x.id); lab.htmlFor = inp.id; inp.autocomplete = 'off'; inp.placeholder = 'Start typing a club';
    if (x.suggested_club_id && clubName[x.suggested_club_id]) inp.value = SH.noFlag(clubName[x.suggested_club_id]);
    field.appendChild(lab); field.appendChild(inp); f.appendChild(field); o.r.appendChild(f); SH.clubField(inp, 'clubs-' + (x.key || x.id));
    var mk = null; // 042: "Waiting for a club" may create the club people named (not in the catalogue yet)
    if (x.allowNew) {
      mk = el('label', 'check'); mk.box = el('input'); mk.box.type = 'checkbox';
      mk.appendChild(mk.box); mk.appendChild(document.createTextNode(' Not in the catalogue: create the club'));
      var nf = el('div', 'stack'), nfield = function (fid, label, xx) { var w = el('div', 'field'), l = el('label', null, label); l.htmlFor = xx.id = fid; w.appendChild(l); w.appendChild(xx); return w; };
      mk.nm = el('input'); mk.nm.maxLength = 80; mk.nm.autocomplete = 'off'; mk.nm.value = x.newName || '';
      mk.ct = el('select'); mk.ct.appendChild(new Option('Choose the country', ''));
      SH.countries().then(function (cs) { cs.list.forEach(function (c) { mk.ct.appendChild(new Option(c.name + (c.flag ? ' ' + c.flag : ''), c.code)); }); }, function () {});
      nf.appendChild(nfield('nn-' + x.key, 'Club name, without the flag', mk.nm)); nf.appendChild(nfield('nc-' + x.key, 'Country', mk.ct)); nf.hidden = true;
      mk.box.addEventListener('change', function () { nf.hidden = !mk.box.checked; inp.disabled = mk.box.checked; (mk.box.checked ? mk.nm : inp).focus(); });
      f.appendChild(mk); f.appendChild(nf);
      if (x.newName && !x.suggested_club_id) { mk.box.checked = true; nf.hidden = false; inp.disabled = true; }
    }
    var keep = [].slice.call(o.a.children), cancel = btn('btn', 'Cancel'), go = btn('btn btn--strong', 'Move the sticker');
    o.a.textContent = ''; o.a.appendChild(cancel); o.a.appendChild(go); inp.focus();
    cancel.addEventListener('click', function () { f.remove(); o.a.textContent = ''; keep.forEach(function (k) { o.a.appendChild(k); }); });
    go.addEventListener('click', function () {
      var bad = function (t, el2) { said.className = 'err'; said.textContent = t; if (el2) el2.focus(); };
      var making = mk && mk.box.checked, mkName = making ? mk.nm.value.trim().replace(/\s+/g, ' ') : '';
      if (making && (mkName.length < 2 || /[<>"]/.test(mkName))) return bad('Write the club name: 2 to 80 letters, no < > "', mk.nm);
      if (making && !mk.ct.value) return bad('Choose the country', mk.ct);
      SH.clubs().then(function (c) {
        var club = making ? null : c.find(inp.value);
        if (!making && !club) return bad('Pick a club from the list');
        if (club && club.id === s.club_id) return bad('The sticker is already in this club');
        go.disabled = cancel.disabled = true; go.textContent = 'Moving…';
        // the club first (reused if one with this name and country exists), then the move; a failed move leaves the club, a retry reuses it
        return (making ? SH.rpc('create_club', { p_name: mkName, p_country: mk.ct.value }).then(function (rows) {
          var row = Array.isArray(rows) ? rows[0] : rows; if (!row || !row.out_club_id) throw new Error('the club was not created');
          club = { id: row.out_club_id, clean: mkName, created: row.out_created, country: mk.ct.value };
        }) : Promise.resolve()).then(function () { return SH.db(); }).then(function (cl) { return cl.auth.getSession(); }).then(function (r) {
          return fetch(SH.SB + '/functions/v1/change-club', { method: 'POST',
            headers: { apikey: SH.KEY, Authorization: 'Bearer ' + (r.data.session && r.data.session.access_token), 'Content-Type': 'application/json' },
            body: JSON.stringify({ sticker_id: s.id, club_id: club.id, report_id: x.id }) });
        }).then(function (res) { return res.json().then(function (j) { if (!res.ok) { var e = new Error(j.error || res.status); e.status = res.status; throw e; } return j; }); })
          .then(function (j) {
            f.remove(); o.a.hidden = true; said.className = 'sm';
            said.textContent = 'Moved to ' + club.clean + (j.dispatch === 'sent' ? '. Pages update in a few minutes' : '. Its pages were not regenerated: tell Claude the id ' + s.id);
            if (club.created) enrichClub(club.id, club.clean, club.country, function (t) { said.textContent = t; }, 'Moved to ' + club.clean + '. The club is created');
          }, function (e) {
            go.disabled = cancel.disabled = false; go.textContent = 'Move the sticker';
            if (!SH.lost(e, go)) { said.className = 'err'; said.textContent = 'Not moved: ' + e.message + (club && club.created ? '. The club is created: press Move again, it is reused' : ''); }
          });
      });
    });
  }

  function report(x, s, who, clubName) {
    var what = REASON[x.reason] || x.reason;
    if (x.suggested_club_id) what += ': ' + SH.noFlag(clubName[x.suggested_club_id] || 'club ' + x.suggested_club_id);
    var o = row(s && SH.thumb(s.image_url), s && clubName[s.club_id], what + '.' + (x.comment ? ' «' + x.comment + '»' : '') + ' Sent by ' + dot(who));
    if (s) { var a = el('a', 'more', 'Open the sticker'); a.href = '/stickers/' + s.id + '.html'; o.h.appendChild(a); }
    var done = btn('btn btn--strong', 'Fixed'), dis = btn('btn', 'Dismiss'), said = el('p', 'sm');
    if (x.reason === 'wrong_club' && s) { var ch = btn('btn btn--strong', 'Change the club'); o.a.appendChild(ch); done.className = 'btn'; ch.addEventListener('click', function () { changeClub(o, x, s, clubName, said); }); }
    o.a.appendChild(done); o.a.appendChild(dis); o.h.appendChild(said);
    [[done, 'resolved', 'Marked fixed'], [dis, 'dismissed', 'Dismissed']].forEach(function (b) {
      b[0].addEventListener('click', function () {
        done.disabled = dis.disabled = true;
        SH.rpc('resolve_report', { p_report_id: x.id, p_status: b[1] }).then(function () { said.textContent = b[2]; o.a.hidden = true; }, function (err) {
          done.disabled = dis.disabled = false;
          if (!SH.lost(err, b[0])) said.textContent = err.code === 'P0002' ? 'Already closed: reload the page' : 'Not saved. Try again';
        });
      });
    });
    return o.r;
  }
})();
