// v3 city map: markers load here, never baked into HTML (SPEC §4). Read-only, public key (same as shared.js CONFIG).
(function () {
  var el = document.getElementById('map');
  if (!el || typeof L === 'undefined') return; // no Leaflet: the "Map unavailable" line stays (DESIGN 7b)
  var URL = 'https://rbmeslzlbsolkxnvesqb.supabase.co/rest/v1/stickers';
  var KEY = 'sb_publishable_sGDiQzwEi3G1F3n0z_d67A_SlWdO1f-';
  var q = '?select=id,latitude,longitude,clubs(name)&latitude=not.is.null&city_slug=eq.' + encodeURIComponent(el.dataset.city);
  fetch(URL + q, { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (rows) {
      if (!rows.length) return;
      el.textContent = '';
      var map = L.map(el, { scrollWheelZoom: false });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
      var pts = rows.map(function (s) {
        var name = ((s.clubs && s.clubs.name) || 'Sticker').replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u{E0020}-\u{E007F}]/gu, '').trim();
        var a = document.createElement('a'); a.href = '/stickers/' + s.id + '.html'; a.textContent = name; // textContent: no HTML from the DB
        L.marker([s.latitude, s.longitude]).addTo(map).bindPopup(a);
        return [s.latitude, s.longitude];
      });
      map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 });
    })
    .catch(function () { /* keep "Map unavailable" */ });
})();
