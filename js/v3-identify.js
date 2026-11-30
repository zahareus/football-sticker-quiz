// v3 "Which club is this?": live part of a sticker page without a club. Read-only, public key (same as shared.js CONFIG).
// Guesses change between regenerations, so they are never baked into HTML. Every name from the DB goes in via textContent.
// ponytail: Send / Agree / Confirm still lead to sign-in (/me.html) like Save and Follow; the guess/confirm_guess RPC calls
// land with the v3 sign-in package, which brings the session these writes need.
(function () {
  var box = document.getElementById('idf');
  if (!box) return;
  var API = 'https://rbmeslzlbsolkxnvesqb.supabase.co/rest/v1/';
  var KEY = 'sb_publishable_sGDiQzwEi3G1F3n0z_d67A_SlWdO1f-';
  var H = { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } };
  var get = function (path) { return fetch(API + path, H).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); };
  var noFlag = function (s) { return String(s || '').replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}/gu, '').trim(); };
  var flagOf = function (s) { var m = String(s || '').match(/\p{Regional_Indicator}{2}/u); return m ? m[0] : ''; };

  // The author sees "Confirm" instead of "Agree". Session of the current site's sign-in, if any; no session = visitor.
  var me = null;
  try { var t = JSON.parse(localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token') || 'null'); me = t && t.user && t.user.id; } catch (e) { /* private mode */ }
  var mine = !!me && me === box.dataset.author;
  if (mine) document.getElementById('idf-mine').hidden = false;

  get('guesses?select=name_key,club_id,new_club_name,created_at,clubs(name),profiles(display_name)&sticker_id=eq.' + encodeURIComponent(box.dataset.id) + '&order=created_at')
    .then(function (rows) {
      var by = {}, order = [];
      rows.forEach(function (g) {
        if (!by[g.name_key]) { by[g.name_key] = { g: g, n: 0 }; order.push(g.name_key); } // first row = named first (ordered by time)
        by[g.name_key].n++;
      });
      if (!order.length) return; // nobody named a club yet: the list stays hidden
      order.sort(function (a, b) { return by[b].n - by[a].n; });
      var ul = document.querySelector('#idf-named ul');
      order.forEach(function (k) {
        var g = by[k].g, li = document.createElement('li'), row = document.createElement('span'), txt = document.createElement('span');
        row.className = 'prow';
        var b = document.createElement('b');
        var name = g.clubs ? g.clubs.name : g.new_club_name;
        var fl = flagOf(name);
        if (fl) { var f = document.createElement('span'); f.className = 'flag'; f.setAttribute('aria-hidden', 'true'); f.textContent = fl; b.appendChild(f); }
        b.appendChild(document.createTextNode(noFlag(name)));
        var who = document.createElement('small');
        who.textContent = g.profiles && g.profiles.display_name ? 'Named first by ' + g.profiles.display_name : (g.clubs ? 'Named first' : 'New club, named first');
        txt.appendChild(b); txt.appendChild(who); row.appendChild(txt);
        var v = document.createElement('span'); v.className = 'votes'; v.textContent = '+' + by[k].n; v.setAttribute('aria-label', by[k].n + (by[k].n === 1 ? ' vote' : ' votes'));
        var a = document.createElement('a'); a.className = 'btn btn--sm'; a.href = '/me.html';
        a.dataset.action = mine ? 'confirm' : 'agree'; a.dataset.key = k; a.textContent = mine ? 'Confirm' : 'Agree';
        a.setAttribute('aria-label', a.textContent + ': ' + noFlag(name));
        li.appendChild(row); li.appendChild(v); li.appendChild(a); ul.appendChild(li);
      });
      document.getElementById('idf-named').hidden = false;
    })
    .catch(function () { /* list stays hidden; the field still works */ });

  // Club suggestions: loaded once, on first focus (≈800 names, not worth baking into every page).
  var input = document.getElementById('g1'), loaded = false;
  input.addEventListener('focus', function () {
    if (loaded) return; loaded = true;
    get('clubs?select=name&order=name').then(function (clubs) {
      var dl = document.getElementById('g1-clubs');
      clubs.forEach(function (c) { var o = document.createElement('option'); o.value = noFlag(c.name); dl.appendChild(o); });
    }).catch(function () { loaded = false; });
  });
})();
