// v3 /add.html on top of js/v3-app.js (SH). Step 1: the whole page is a drop field; step 2: club, place, month → submit_sticker.
// Everyone, the owner too (030, Victor 01.12): private bucket pending/<author id>/ → submit_sticker (pending) →
// /s.html?id=… "In review"; the owner approves in /admin.html (approve-sticker builds the page). Nothing is posted
// anywhere. The owner picks who adds it: themself or a virtual author ("Add as"); members are closed (027).
// Difficulty is 1 for every new sticker (Victor 30.11).
(function () {
  if (!window.SH) return;
  var sec = document.getElementById('add'), wait = document.getElementById('add-wait');
  var EXIFR = 'https://cdn.jsdelivr.net/npm/exifr@7.1.3/dist/lite.umd.js';
  var EXIFR_SRI = 'sha384-KRanV2NRwHPanp7iM6nlLQC5jPCTscSYMko30dLJHzNXJaUNtcucWv+SOi3jV3PE';
  var MAX = 10 * 1024 * 1024;
  var file = null, meta = {}, sent = false, owner = false, authors = [], who = null; // who: author id (null = me)
  var line = function (t) { wait.textContent = t; wait.hidden = !t; };

  // Who is here: no session → sign in; a member → not open yet; the owner → the drop field.
  var hasToken = false; try { hasToken = !!localStorage.getItem('sb-rbmeslzlbsolkxnvesqb-auth-token'); } catch (e) {}
  var ask = null;
  var askSignIn = function () {
    if (ask) return;
    line('');
    ask = SH.el('p', null, 'Sign in to add a sticker. '); var a = SH.el('a', null, 'Sign in');
    a.href = '/add.html'; a.dataset.auth = 'signin'; ask.appendChild(a); wait.after(ask);
  };
  if (!hasToken) askSignIn();
  var gone = setTimeout(function () { if (!SH.me && hasToken) askSignIn(); }, 8000);
  SH.onMe(function () {
    clearTimeout(gone);
    if (ask) { ask.remove(); ask = null; }
    SH.rpc('is_owner').then(function (own) {
      owner = own; line('');
      if (!own) { // 027: member submissions closed for the 3.0 launch; owners (and Act as) still add
        var p = SH.el('p', null, 'Adding stickers opens soon. Until then, follow your club to see new stickers first.');
        wait.after(p); return;
      }
      who = SH.actAs(); // the Act as in use, if any, is the default author
      SH.rpc('virtual_authors_list').then(function (r) { authors = r || []; }, function () {}).then(drop);
    }).catch(function () { line('Could not load. Try again'); });
  });

  addEventListener('beforeunload', function (e) { if (file && !sent) { e.preventDefault(); e.returnValue = ''; } }); // "Leave page?"

  // ── Step 1: the page becomes the field ──
  function drop() {
    var d = SH.el('div', 'dropall'), top = SH.el('div', 'dropall-top'), h = SH.el('h1', null, 'Add a sticker');
    var x = SH.el('a', 'more', 'Close'); x.href = document.referrer && new URL(document.referrer).origin === location.origin ? document.referrer : '/';
    top.appendChild(h); top.appendChild(x);
    var f = SH.el('label', 'dropall-field'), inp = SH.el('input');
    var types = /^image\/jpeg$/; // the review bucket takes JPEG only (owner too since 030)
    var rule = 'JPG up to 10 MB, one photo';
    inp.type = 'file'; inp.accept = 'image/jpeg'; inp.className = 'visually-hidden';
    f.appendChild(SH.el('b', null, 'Drag a photo of one sticker here'));
    f.appendChild(SH.el('span', 'muted', 'or'));
    f.appendChild(SH.el('span', 'btn btn--primary', 'Choose a photo'));
    var hint = SH.el('span', 'hint', 'JPG, up to 10 MB. One sticker per photo.');
    f.appendChild(hint); f.appendChild(inp);
    d.appendChild(top); d.appendChild(f); document.body.appendChild(d);
    var take = function (list) {
      var fl = list && list[0];
      if (!fl || list.length > 1 || !types.test(fl.type) || fl.size > MAX) {
        hint.textContent = rule; hint.className = 'err'; return;
      }
      file = fl; d.remove(); form();
    };
    inp.addEventListener('change', function () { take(inp.files); });
    ['dragenter', 'dragover'].forEach(function (t) { d.addEventListener(t, function (e) { e.preventDefault(); f.classList.add('is-over'); }); });
    d.addEventListener('dragleave', function (e) { if (e.target === f) f.classList.remove('is-over'); });
    d.addEventListener('drop', function (e) { e.preventDefault(); f.classList.remove('is-over'); take(e.dataTransfer.files); });
  }

  // ── Step 2: club, place, month ──
  function form() {
    sec.hidden = false;
    var wrap = SH.el('div', 'add1'), ph = SH.el('div', 'add1-ph'), img = SH.el('img');
    img.src = URL.createObjectURL(file); img.alt = 'The chosen photo';
    var again = SH.el('button', 'more linkish', 'Choose another photo'); again.type = 'button';
    again.addEventListener('click', function () { file = null; sec.hidden = true; wrap.remove(); drop(); });
    ph.appendChild(img); ph.appendChild(again);
    var fm = SH.el('form', 'stack'); fm.noValidate = true;
    var field = function (id, label, el, hintText) {
      var f = SH.el('div', 'field'), l = SH.el('label', null, label); l.htmlFor = el.id = id;
      f.appendChild(l); f.appendChild(el);
      var h = SH.el('span', 'hint', hintText || ''); h.hidden = !hintText; f.appendChild(h); f.hint = h;
      return f;
    };
    var club = SH.el('input'); club.placeholder = 'Start typing a club'; club.autocomplete = 'off';
    var clubF = field('ac', 'Club', club), cerr = SH.el('p', 'err'); cerr.hidden = true;
    var place = SH.el('input'); place.placeholder = 'City, country';
    var placeF = field('ap', 'Found in (optional)', place);
    var month = SH.el('input'); month.type = 'month'; month.max = new Date().toISOString().slice(0, 7);
    var monthF = field('am', 'Month and year (optional)', month);
    var fail = SH.el('p', 'err'); fail.hidden = true;
    var label = 'Send for review'; // the owner's stickers are reviewed too (030)
    var go = SH.el('button', 'btn btn--primary btn--wide', label); go.type = 'submit';
    var terms = SH.el('p', 'hint', 'By sending you confirm you took the photo yourself. ');
    var ta = SH.el('a', null, 'Terms'); ta.href = '/terms.html'; terms.appendChild(ta);
    // 037: a club that is not in the list → its country; both go to review with the sticker
    var newClub = null, ctry = SH.el('select');
    var ctryF = field('an', 'Country of the new club', ctry, 'We check every new club before it appears on the site'); ctryF.hidden = true;
    ctry.addEventListener('change', function () { ctryF.hint.className = 'hint'; ctryF.hint.textContent = 'We check every new club before it appears on the site'; });
    clubF.appendChild(cerr);
    SH.clubField(club, 'ac-list', {
      onNew: function (n) {
        newClub = n; ctryF.hidden = false; cerr.hidden = true;
        if (!ctry.options.length) SH.countries().then(function (cs) {
          var opt = function (v, t) { var o = SH.el('option', null, t); o.value = v; ctry.appendChild(o); };
          opt('', 'Choose the country');
          cs.list.forEach(function (c) { opt(c.code, c.name + (c.flag ? ' ' + c.flag : '')); }); // name first: typing "Ita" finds Italy
          opt('other', 'It is not in this list');
        }).catch(function () { ctryF.hint.textContent = 'Could not load the countries. Try again'; ctryF.hint.className = 'err'; });
        ctry.focus();
      },
      onType: function () { if (newClub !== null && club.value.trim() !== newClub) { newClub = null; ctryF.hidden = true; } }
    });
    // 040: "I don't know the club" — the sticker waits in the queue with no club; the owner picks it in /admin.html
    var unk = SH.el('label', 'check'), unkBox = SH.el('input'); unkBox.type = 'checkbox';
    unk.appendChild(unkBox); unk.appendChild(document.createTextNode(" I don't know the club"));
    unkBox.addEventListener('change', function () {
      club.disabled = ctry.disabled = unkBox.checked; cerr.hidden = true;
      ctryF.hint.className = 'hint'; ctryF.hint.textContent = 'We check every new club before it appears on the site';
      if (!unkBox.checked) club.focus();
    });
    var asF = null;
    if (owner && authors.length) { // "Add as": me or a virtual author; remembered for the next sticker
      var as = SH.el('select');
      var opt = function (v, t) { var o = SH.el('option', null, t); o.value = v; as.appendChild(o); };
      opt('', 'Me' + (SH.me.name ? ' (' + SH.me.name + ')' : ''));
      authors.slice().sort(function (a, b) { return String(a.display_name).localeCompare(String(b.display_name)); })
        .forEach(function (x) { opt(x.id, x.display_name + (x.country ? ' · ' + x.country : '')); });
      var last = null; try { last = localStorage.getItem('sh-add-as'); } catch (e) {}
      if (!who && last && authors.some(function (x) { return x.id === last; })) who = last;
      as.value = who || '';
      as.addEventListener('change', function () { who = as.value || null; try { localStorage.setItem('sh-add-as', as.value); } catch (e) {} });
      asF = field('aw', 'Add as', as);
    }
    [asF, clubF, unk, ctryF, placeF, monthF, fail, go, terms].filter(Boolean).forEach(function (x) { fm.appendChild(x); });
    wrap.appendChild(ph); wrap.appendChild(fm); sec.appendChild(wrap);
    club.focus();

    readPhoto().then(function () { // place and month from the photo; the person can correct them
      if (meta.place && !place.value) { place.value = meta.place; placeF.hint.textContent = 'Read from the photo'; placeF.hint.hidden = false; }
      if (meta.date && !month.value) { month.value = meta.date.slice(0, 7); monthF.hint.textContent = 'Read from the photo'; monthF.hint.hidden = false; }
    });

    fm.addEventListener('submit', function (e) {
      e.preventDefault();
      cerr.hidden = fail.hidden = true;
      if (unkBox.checked) return submit(null);
      if (newClub !== null && !ctry.value) { ctryF.hint.textContent = 'Choose the country'; ctryF.hint.className = 'err'; ctryF.hint.hidden = false; ctry.focus(); return; }
      SH.clubs().then(function (c) {
        var cl = newClub !== null ? { name: newClub, country: ctry.value === 'other' ? null : ctry.value } : c.find(club.value);
        if (!cl) { cerr.textContent = club.value.trim() ? 'Pick a club from the list or add a new one' : "Choose the club, or tick I don't know the club"; cerr.hidden = false; club.focus(); return; }
        return submit(cl);
      }).catch(function () { cerr.textContent = 'Could not load the clubs. Try again'; cerr.hidden = false; });
    });
    function submit(cl) {
        go.disabled = true; go.textContent = 'Sending…';
        var slow = setTimeout(function () { go.textContent = 'Sending… still uploading'; }, 10000);
        var found = month.value ? (meta.date && meta.date.slice(0, 7) === month.value ? meta.date : month.value + '-01') : null;
        var sameSpot = meta.place && place.value.trim() === meta.place; // coordinates only belong to the place read from the photo
        return send(cl, place.value.trim() || null, found, sameSpot).then(function (st) {
          clearTimeout(slow); sent = true;
          location.href = '/s.html?id=' + st.id + '&sent=1';
        }, function (er) {
          clearTimeout(slow);
          go.disabled = false; go.textContent = label;
          if (SH.lost(er, go)) return;
          var dup = er.code === '23505' && /sticker (\d+)/.exec(er.details || '');
          fail.textContent = '';
          if (er.code === '54000') fail.textContent = 'That is 20 stickers today. Send the rest tomorrow';
          else if (dup) {
            fail.appendChild(document.createTextNode('This photo is already on the site: '));
            var l = SH.el('a', null, 'sticker ' + dup[1]); l.href = (owner ? '/s.html?id=' : '/stickers/') + dup[1] + (owner ? '' : '.html'); // may still be in review (030) fail.appendChild(l);
          } else fail.textContent = 'Not sent. Try again';
          fail.hidden = false;
        });
    }
  }

  function readPhoto() {
    return new Promise(function (ok, no) {
      if (window.exifr) return ok();
      var s = document.createElement('script'); s.src = EXIFR; s.integrity = EXIFR_SRI; s.crossOrigin = 'anonymous';
      s.onload = ok; s.onerror = no; document.head.appendChild(s);
    }).then(function () {
      return window.exifr.parse(file, { gps: true, exif: true, tiff: true });
    }).then(function (x) {
      if (!x) return;
      var d = x.DateTimeOriginal || x.CreateDate;
      if (d instanceof Date && !isNaN(d)) meta.date = d.toISOString().slice(0, 10);
      if (typeof x.latitude === 'number' && typeof x.longitude === 'number') {
        meta.lat = x.latitude; meta.lng = x.longitude;
        return fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=en&lat=' + meta.lat + '&lon=' + meta.lng)
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) {
            var a = j && j.address; if (!a) return;
            var city = a.city || a.town || a.municipality || a.village || a.hamlet || a.county || ''; // not borough: "Ixelles" instead of Brussels
            if (city && a.country) meta.place = city + ', ' + a.country;
          });
      }
    }).catch(function () { /* no metadata: the fields stay empty */ });
  }

  function sha256(f) {
    return f.arrayBuffer().then(function (b) { return crypto.subtle.digest('SHA-256', b); })
      .then(function (h) { return Array.from(new Uint8Array(h)).map(function (x) { return x.toString(16).padStart(2, '0'); }).join(''); });
  }

  function send(cl, location, found, coords) {
    // submit_sticker accepts only [^?#] in the URL: keep names to safe characters
    var name = Date.now() + '_' + file.name.replace(/[^\w.\-]/g, '_');
    var actor = (owner && who) || SH.me.id; // the author's own folder (storage policy; approve-sticker checks it)
    var path = 'pending/' + actor + '/' + name;
    var url = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/' + path;
    return Promise.all([sha256(file), SH.db()]).then(function (r) {
      var hash = r[0], c = r[1];
      return c.storage.from('stickers-pending').upload(path, file, { contentType: file.type }).then(function (u) {
        if (u.error) throw u.error;
        return SH.rpc('submit_sticker', {
          p_club_id: cl && cl.id || null, p_new_club_name: cl && !cl.id ? cl.name : null, p_new_club_country: cl && !cl.id ? cl.country : null, // cl null: club unknown (040)
          p_image_url: url, p_difficulty: 1, p_location: location,
          p_latitude: coords ? meta.lat : null, p_longitude: coords ? meta.lng : null, p_found: found, p_photo_hash: hash,
          p_act_as: owner && who ? who : null // explicit: "Add as" wins over the page-wide Act as
        }, true);
      });
    });
  }
})();
