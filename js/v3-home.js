// v3 home: a random five in the hero (new five each visit) + the city map with a finder. Read-only, no requests to the DB.
(function () {
  // ── rotation ──
  var rot = document.querySelector('[data-rot]');
  var items = []; try { items = JSON.parse(rot.dataset.rot); } catch (e) {}
  if (rot && items.length > 1) {
    var five = items.slice().sort(function () { return Math.random() - 0.5; }).slice(0, 5); // ponytail: sort-shuffle is biased, fine for 5 of 40
    var esc = function (t) { var d = document.createElement('div'); d.textContent = t; return d.innerHTML; };
    rot.innerHTML = five.map(function (s, i) { return '<img src="' + s.img + '" alt=""' + (i ? ' loading="lazy"' : ' class="on"') + '>'; }).join('') +
      '<a class="rot-cap" href="/stickers/' + five[0].id + '.html"></a><span class="rot-n" aria-hidden="true">' + five.map(function (_, i) { return '<i' + (i ? '' : ' class="on"') + '></i>'; }).join('') + '</span>';
    var imgs = rot.querySelectorAll('img'), dots = rot.querySelectorAll('.rot-n i'), cap = rot.querySelector('.rot-cap'), n = 0;
    var show = function (i) {
      imgs[n].classList.remove('on'); dots[n].classList.remove('on'); n = i; imgs[n].classList.add('on'); dots[n].classList.add('on');
      var s = five[n]; cap.href = '/stickers/' + s.id + '.html';
      cap.innerHTML = '<b><span class="flag" aria-hidden="true">' + s.flag + '</span>' + esc(s.club) + '</b>' + (s.city ? '<span class="sm">Found in ' + esc(s.city) + '</span>' : '');
    };
    show(0);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(function () { if (!document.hidden) show((n + 1) % five.length); }, 4000);
  }

  // ── city map ──
  var el = document.getElementById('map');
  if (!el || typeof L === 'undefined') return; // no Leaflet: the city links stay (DESIGN 7b)
  var pts = []; try { pts = JSON.parse(el.dataset.cities); } catch (e) {}
  if (!pts.length) return;
  var list = el.querySelector('.map-list');
  var map = L.map(el, { scrollWheelZoom: false });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  el.classList.add('is-on'); if (list) list.remove();
  var block = el.parentNode, peek = null, msg = null;
  var open = function (p) {
    if (!peek) { peek = document.createElement('a'); peek.className = 'peek'; block.appendChild(peek); }
    peek.href = '/cities/' + p.s + '.html';
    peek.innerHTML = '<img alt=""><span><b></b><br><span class="sm muted"></span></span>';
    peek.querySelector('img').src = p.img; peek.querySelector('b').textContent = p.n;
    peek.querySelector('.muted').textContent = 'City, ' + p.c.toLocaleString('en-GB') + ' sticker' + (p.c === 1 ? '' : 's') + '. Open the collection';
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
