// v3 /s.html?id=… on top of js/v3-app.js (SH): one own sticker that is not on the site — In review / Not accepted.
// Read through my_sticker (author or owner only); the photo of a waiting sticker is in the private bucket → signed URL.
// Anyone else gets "This page is not here" (DESIGN 7b: never reveal that the page exists). Approved → its real page.
(function () {
  if (!window.SH) return;
  var art = document.getElementById('s'), wait = document.getElementById('s-wait');
  var id = +new URLSearchParams(location.search).get('id');
  var PENDING = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
  var notHere = function () { wait.textContent = 'This page is not here'; };
  var hasToken = false; try { hasToken = !!localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token'); } catch (e) {}
  if (!id || !hasToken) return notHere();
  var gone = setTimeout(function () { if (!SH.me) notHere(); }, 8000);
  // never "Loading…" for ever (Victor 01.12, a stuck tab): after 15 s say so, with a way out
  var stuck = setTimeout(function () {
    if (!document.getElementById('s-wait')) return;
    wait.textContent = 'This takes too long. '; var a = SH.el('a', null, 'Reload the page'); a.href = location.href; wait.appendChild(a);
  }, 15000);

  var started = false, owner = false;
  function start() {
    if (started) return; started = true;
    clearTimeout(gone);
    Promise.all([SH.rpc('my_sticker', { p_id: id }, true), SH.rpc('is_owner').catch(function () { return false; })]).then(function (rr) {
      var rows = rr[0]; owner = !!rr[1];
      var s = rows && rows[0];
      if (!s) return notHere();
      if (s.status === 'approved') return built(s); // its page may still be building (≈1-2 min after Approve)
      var path = s.image_url.indexOf(PENDING) === 0 ? decodeURIComponent(s.image_url.slice(PENDING.length)) : null;
      (path ? SH.db().then(function (c) { return c.storage.from('stickers-pending').createSignedUrl(path, 3600); })
            .then(function (r) { return r.data && r.data.signedUrl; }) : Promise.resolve(s.image_url))
        .catch(function () { return ''; })
        .then(function (src) { draw(s, src, path); });
    }).catch(function (err) { clearTimeout(stuck); if (!SH.lost(err, art)) wait.textContent = 'Could not load. Try again'; });
  }
  // this file runs after js/v3-app.js: sign-in may already be done
  SH.onMe(start);

  // Approved: open its page once it exists; until then say so and check every 15 s (no 404 right after Approve, 01.12)
  function built(s) {
    var url = '/stickers/' + s.id + '.html', tries = 0;
    (function check() {
      fetch(url, { method: 'HEAD', cache: 'no-store' }).then(function (r) {
        if (r.ok) return location.replace(url);
        clearTimeout(stuck);
        wait.textContent = 'Approved. Its page is being built and opens here by itself in a minute or two. ';
        var a = SH.el('a', null, 'Try it now'); a.href = url; wait.appendChild(a);
        if (++tries < 20) setTimeout(check, 15000);
      }, function () { if (++tries < 20) setTimeout(check, 15000); });
    })();
  }

  function draw(s, src, path) {
    clearTimeout(stuck);
    wait.parentNode.remove();
    var club = SH.noFlag(s.club_name || 'Club unknown'); // no flag emoji in h1 (CLS, iron rule 4)
    var view = SH.el('div', 'view'), img = SH.el('img');
    img.alt = club + ' sticker'; img.width = img.height = 1200; if (src) img.src = src;
    view.appendChild(img);
    var side = SH.el('div', 'pin-side'), act = SH.el('div', 'pin-act');
    var review = s.status === 'pending';
    act.appendChild(SH.el('span', review ? 'tag' : 'tag tag--do', review ? 'In review' : 'Not accepted'));
    act.appendChild(SH.el('span', 'sm muted', 'Only you can see it'));
    var t = SH.el('div', 'pin-t'), h = SH.el('h1');
    h.appendChild(document.createTextNode(club)); t.appendChild(h);
    var when = s.found ? new Date(s.found + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
    var line = s.location && when ? 'Found in ' + s.location + ', in ' + when : s.location ? 'Found in ' + s.location : when ? 'Found in ' + when : '';
    if (line) t.appendChild(SH.el('p', null, line));
    side.appendChild(act); side.appendChild(t);

    var foot = SH.el('div', 'pin-foot' + (review ? '' : ' pin-foot--do'));
    if (review && owner) { // the owner reviews right here: Approve, or Reject with the reason the author reads (Victor 01.12)
      var ok = SH.el('button', 'btn btn--primary', 'Approve'), no = SH.el('button', 'btn', 'Reject'), said = SH.el('p', 'sm');
      ok.type = no.type = 'button'; act.textContent = '';
      var tg = SH.el('span', 'tag', 'In review'); tg.style.alignSelf = 'center'; tg.style.marginRight = 'auto';
      act.appendChild(tg); act.appendChild(ok); act.appendChild(no);
      ok.addEventListener('click', function () {
        ok.disabled = no.disabled = true; ok.textContent = 'Approving…';
        SH.approve([s.id]).then(function (res) {
          if (res.approved.indexOf(s.id) < 0) throw new Error(res.skipped[s.id] || 'unknown');
          act.textContent = ''; act.appendChild(SH.el('span', 'tag tag--do', 'Approved'));
          said.textContent = res.pages_not_generated.indexOf(s.id) >= 0 ? 'Approved. Its page was not generated: tell Claude the id ' + s.id + '.' : 'Approved. Its page is being built and opens here in a few minutes: ';
          if (res.pages_not_generated.indexOf(s.id) < 0) { var a = SH.el('a', null, 'sticker ' + s.id); a.href = '/stickers/' + s.id + '.html'; said.appendChild(a); }
        }).catch(function (e) { ok.disabled = no.disabled = false; ok.textContent = 'Approve'; said.textContent = 'Not approved: ' + e.message; said.className = 'err'; });
      });
      no.addEventListener('click', function () {
        if (foot.querySelector('textarea')) return;
        var f = SH.el('div', 'field'), l = SH.el('label', null, 'Reason the author will read'), ta = SH.el('textarea');
        ta.id = 'why'; l.htmlFor = 'why'; ta.maxLength = 300; ta.value = 'This photo is not clear enough to show the sticker.';
        var send = SH.el('button', 'btn btn--primary', 'Send rejection'); send.type = 'button';
        f.appendChild(l); f.appendChild(ta); foot.insertBefore(f, said); foot.insertBefore(send, said); ta.focus(); ta.select();
        send.addEventListener('click', function () {
          var why = ta.value.trim(); if (!why) { ta.focus(); return; }
          send.disabled = true;
          SH.rpc('reject_sticker', { p_sticker_id: s.id, p_reason: why }).then(function () {
            f.remove(); send.remove(); act.textContent = ''; act.appendChild(SH.el('span', 'tag tag--do', 'Not accepted'));
            said.textContent = 'Rejected. The author gets the reason.';
          }, function (err) { send.disabled = false; if (!SH.lost(err, send)) { said.textContent = err.code === 'P0002' ? 'It is no longer waiting: reload the page' : 'Not rejected. Try again'; said.className = 'err'; } });
        });
      });
      foot.appendChild(said);
    } else if (review) {
      var w = SH.el('button', 'linkish', 'Withdraw this sticker'); w.type = 'button';
      var armed = false;
      w.addEventListener('click', function () {
        if (!armed) { armed = true; w.textContent = 'Withdraw for good'; return; } // second press of the same button, no new dialog
        w.disabled = true;
        SH.rpc('withdraw_sticker', { p_id: s.id }, true).then(function (p) {
          return SH.db().then(function (c) { return c.storage.from('stickers-pending').remove([p || path]); }).catch(function () {});
        }).then(function () {
          art.textContent = '';
          var d = SH.el('div', 'task'); d.appendChild(SH.el('h1', null, 'Withdrawn'));
          var a = SH.el('a', 'btn btn--primary', 'Add a sticker'); a.href = '/add.html';
          var p = SH.el('p'); p.appendChild(a); d.appendChild(p); art.replaceWith(d);
        }, function (err) {
          w.disabled = false; armed = false; w.textContent = 'Withdraw this sticker';
          if (!SH.lost(err, w)) foot.appendChild(SH.el('p', 'err', err.code === 'P0002' ? 'It is no longer waiting: reload the page' : 'Not withdrawn. Try again'));
        });
      });
      foot.appendChild(w);
    } else {
      if (s.reject_reason) foot.appendChild(SH.el('p', null, s.reject_reason));
      var again = SH.el('a', 'btn btn--primary', 'Send a new photo'); again.href = '/add.html';
      foot.appendChild(again);
    }
    side.appendChild(foot);
    art.appendChild(view); art.appendChild(side); art.hidden = false;

    if (review && /[?&]sent=1/.test(location.search)) {
      history.replaceState(null, '', '/s.html?id=' + s.id);
      var d = SH.dialog('Sent for review');
      d.body.appendChild(SH.el('p', null, 'We usually check a sticker within a day or two. Until then only you can see this page. The result comes to your notifications.'));
      var more = SH.el('a', 'btn btn--primary btn--wide', 'Add another sticker'); more.href = '/add.html';
      d.body.appendChild(more);
    }
  }
})();
