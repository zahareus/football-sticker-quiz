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

  // Every action button is a plain link in the HTML (it works without JS); here it becomes an action.
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-action]');
    if (!a || a.tagName === 'FORM' || !SH.handlers[a.dataset.action]) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; // new tab: let the link work
    e.preventDefault();
    SH.handlers[a.dataset.action](a);
  });
})();
