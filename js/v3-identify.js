// v3 "Which club is this?": live part of a sticker page without a club, on top of js/v3-app.js (SH).
// Guesses change between regenerations, so they are never baked into HTML. Every name from the DB goes in via textContent.
// Send = guess (club by exact name → id; a new name only after asking), Agree = the same guess, Confirm (author) = confirm_guess.
(function () {
  var box = document.getElementById('idf');
  if (!box || !window.SH) return;
  var sid = +box.dataset.id, ul = document.querySelector('#idf-named ul');
  var flagOf = function (s) { var m = String(s || '').match(/\p{Regional_Indicator}{2}/u); return m ? m[0] : ''; };
  var mine = function () { return !!SH.me && SH.actor() === box.dataset.author; };
  var by = {};

  function draw() {
    var order = Object.keys(by).sort(function (a, b) { return by[b].n - by[a].n; });
    ul.textContent = '';
    document.getElementById('idf-mine').hidden = !mine();
    order.forEach(function (k) {
      var g = by[k].g, li = SH.el('li'), row = SH.el('span', 'prow'), txt = SH.el('span'), b = SH.el('b');
      var name = g.clubs ? g.clubs.name : g.new_club_name, fl = flagOf(name);
      if (fl) { var f = SH.el('span', 'flag', fl); f.setAttribute('aria-hidden', 'true'); b.appendChild(f); }
      b.appendChild(document.createTextNode(SH.noFlag(name)));
      var who = g.profiles && g.profiles.display_name;
      txt.appendChild(b); txt.appendChild(SH.el('small', null, who ? 'Named first by ' + who : (g.clubs ? 'Named first' : 'New club, named first')));
      row.appendChild(txt);
      var n = by[k].n, v = SH.el('span', 'votes', '+' + n); v.setAttribute('aria-label', n + (n === 1 ? ' vote' : ' votes'));
      var a = SH.el('a', 'btn btn--sm', mine() ? 'Confirm' : 'Agree'); a.href = '/me.html';
      a.dataset.action = mine() ? 'confirm' : 'agree'; a.dataset.key = k; a.dataset.id = String(sid);
      if (by[k].me) { a.textContent = 'Agreed'; a.classList.add('is-done'); a.removeAttribute('data-action'); }
      a.setAttribute('aria-label', a.textContent + ': ' + SH.noFlag(name));
      li.appendChild(row); li.appendChild(v); li.appendChild(a); ul.appendChild(li);
    });
    document.getElementById('idf-named').hidden = !order.length;
  }

  function load() {
    return SH.get('guesses?select=name_key,user_id,club_id,new_club_name,created_at,clubs(name),profiles(display_name)&sticker_id=eq.' + sid + '&order=created_at')
      .then(function (rows) {
        by = {};
        rows.forEach(function (g) {
          if (!by[g.name_key]) by[g.name_key] = { g: g, n: 0 }; // first row = named first (ordered by time)
          by[g.name_key].n++;
          if (SH.me && g.user_id === SH.actor()) by[g.name_key].me = true;
        });
        draw();
        SH.replayLate && SH.replayLate();
      })
      .catch(function () { /* list stays hidden; the field still works */ });
  }
  load();
  SH.onMe(load);

  // Messages under the field: one line, at most one action (DESIGN 7b).
  var form = box.querySelector('.idf-form'), input = form.querySelector('input'), btn = form.querySelector('button');
  var msg = SH.el('p', 'sm'); msg.hidden = true; msg.setAttribute('aria-live', 'polite'); form.after(msg);
  var say = function (t, err) { msg.textContent = t; msg.className = err ? 'err' : 'sm'; msg.hidden = !t; };
  var REFUSED = { P0002: 'This sticker already has its club', '55000': 'The author has already confirmed a club', '42501': 'You cannot name a club for this sticker' };
  function fail(err, a) { if (!SH.lost(err, a)) say(REFUSED[err.code] || 'Not sent. Try again', true); }

  SH.clubField(input, 'g1-clubs-all');
  // A visitor is asked to sign in at the first try to type, not after typing a whole name (Victor 14.12.2026: the home
  // "I know this one" brings visitors here). Tab still moves on. Back from Google, the field gets the focus.
  function gate(e) {
    if (SH.me || e.key === 'Tab') return;
    try { if (localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token')) return; } catch (x) { /* storage blocked: treat as a visitor */ } // session still loading: Send asks if it is gone
    e.preventDefault();
    if (document.activeElement !== input) input.focus(); // the dialog gives focus back to what had it: the field
    SH.needMe(form, function () {});
  }
  input.addEventListener('pointerdown', gate);
  input.addEventListener('keydown', gate);
  input.addEventListener('beforeinput', gate); // Android keyboards send keydown "Unidentified", which does not stop the text
  SH.handlers.guess = function (f) { f.querySelector('input').focus(); };
  var asked = ''; // a name that matches no club: ask once, send it as a new club on the second press
  input.addEventListener('input', function () { if (asked) { asked = ''; btn.textContent = 'Send'; say(''); } });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var t = input.value.trim();
    if (!t) return; // empty: nothing happens (DESIGN 7b)
    SH.needMe(form, function () {
      SH.clubs().then(function (c) {
        var club = c.find(t);
        if (!club && asked !== t) { asked = t; btn.textContent = 'Send as a new club'; say('No club with this name on StickerHunt yet. Send it as a new club?'); return; }
        btn.disabled = true;
        return SH.rpc('guess', club ? { p_sticker_id: sid, p_club_id: club.id } : { p_sticker_id: sid, p_new_club_name: t }, true)
          .then(function () { input.value = ''; asked = ''; btn.textContent = 'Send'; say('Thanks. The author confirms the right club'); return load(); }, function (er) { fail(er, form); })
          .then(function () { btn.disabled = false; });
      }).catch(function () { say('Not sent. Try again', true); });
    });
  });

  SH.handlers.agree = function (a) {
    SH.needMe(a, function () {
      var g = by[a.dataset.key] && by[a.dataset.key].g; if (!g) return;
      a.classList.add('is-done'); a.textContent = 'Agreed';
      SH.rpc('guess', g.club_id ? { p_sticker_id: sid, p_club_id: g.club_id } : { p_sticker_id: sid, p_new_club_name: g.new_club_name }, true)
        .then(load, function (er) { a.classList.remove('is-done'); a.textContent = 'Agree'; fail(er, a); });
    });
  };
  SH.handlers.confirm = function (a) {
    SH.needMe(a, function () {
      a.classList.add('is-done'); a.textContent = 'Confirmed';
      SH.rpc('confirm_guess', { p_sticker_id: sid, p_name_key: a.dataset.key }, true)
        .then(function () { say('Sent for review. You get a notification when the club is set'); ul.querySelectorAll('[data-action="confirm"]').forEach(function (b) { b.remove(); }); },
          function (er) { a.classList.remove('is-done'); a.textContent = 'Confirm'; fail(er, a); });
    });
  };
})();
