'use strict';
// Isolated storage test. Everything stays on this device; nothing is sent anywhere.
var PREFIX = 'storagetest.';
var $ = function (id) { return document.getElementById(id); };

// ---------- the two kinds of storage, tested separately ----------
var local = {
  name: 'localStorage',
  get: function (k) { return new Promise(function (ok) { var v = localStorage.getItem(PREFIX + k); ok(v ? JSON.parse(v) : null); }); },
  set: function (k, v) { return new Promise(function (ok) { localStorage.setItem(PREFIX + k, JSON.stringify(v)); ok(); }); },
  clear: function () { return new Promise(function (ok) {
    Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PREFIX) === 0) localStorage.removeItem(k); }); ok();
  }); }
};
function db() {
  return new Promise(function (ok, no) {
    var r = indexedDB.open('storagetest', 1);
    r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
    r.onsuccess = function () { ok(r.result); };
    r.onerror = function () { no(r.error); };
  });
}
// resolves only when the transaction has finished, not when the request was accepted
function tx(mode, work) {
  return db().then(function (d) {
    return new Promise(function (ok, no) {
      var t = d.transaction('kv', mode), r = work(t.objectStore('kv'));
      t.oncomplete = function () { d.close(); ok(r.result); };
      t.onabort = t.onerror = function () { d.close(); no(t.error || new Error('storage failed')); };
    });
  });
}
var indexed = {
  name: 'IndexedDB',
  get: function (k) { return tx('readonly', function (s) { return s.get(k); }).then(function (v) { return v === undefined ? null : v; }); },
  set: function (k, v) { return tx('readwrite', function (s) { return s.put(v, k); }); },
  clear: function () { return tx('readwrite', function (s) { return s.clear(); }); }
};
var STORES = [local, indexed];

// write, read back, compare: "saved" is only said after this succeeds
function saveChecked(store, k, v) {
  return store.set(k, v).then(function () { return store.get(k); }).then(function (back) {
    if (JSON.stringify(back) !== JSON.stringify(v)) throw new Error('read back is different');
  });
}
function readAll(k) {
  return Promise.all(STORES.map(function (s) {
    return Promise.resolve().then(function () { return s.get(k); })
      .then(function (v) { return { store: s, value: v }; })
      .catch(function (e) { return { store: s, value: null, error: String(e && e.message || e) }; });
  }));
}

function say(text, bad) {
  $('msg').innerHTML = '';
  var d = document.createElement('div');
  d.className = 'c ' + (bad ? 'bad' : 'ok');
  d.textContent = text;
  $('msg').appendChild(d);
  scrollTo(0, 0);
}
function esc(x) { return String(x).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function when(t) { return new Date(t).toLocaleString('en-GB'); }
function random() {
  var a = new Uint8Array(4); crypto.getRandomValues(a);
  return Array.from(a).map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join('').toUpperCase();
}

// ---------- screen ----------
var report = {};
function showActivation() {
  return readAll('device').then(function (all) {
    report.activation = {};
    var html = all.map(function (r) {
      report.activation[r.store.name] = r.error ? 'ERROR ' + r.error : r.value ? r.value.id + ' since ' + r.value.at : 'none';
      return '<div>' + r.store.name + ': ' + (r.error ? '<span class="bad">cannot read (' + esc(r.error) + ')</span>' :
        r.value ? '<span class="ok">remembered, test ID ' + esc(r.value.id) + '</span><br><small>activated ' + esc(when(r.value.at)) + '</small>' :
        '<span class="bad">not activated</span>') + '</div>';
    }).join('');
    var none = all.every(function (r) { return !r.value; });
    $('act').innerHTML = html + (none ? '<button id="go">Activate this device (dummy)</button>' : '');
    if (none) $('go').onclick = activate;
  });
}
function activate() {
  var device = { id: random(), at: new Date().toISOString() };
  Promise.all(STORES.map(function (s) {
    return saveChecked(s, 'device', device).then(function () { return ''; })
      .catch(function (e) { return s.name + ': ' + (e && e.message || e); });
  })).then(function (errors) {
    errors = errors.filter(Boolean);
    say(errors.length ? 'NOT saved. ' + errors.join('; ') : 'Activated and checked. Write down the test ID.', errors.length);
    showActivation();
  });
}
function showPayments() {
  return readAll('payments').then(function (all) {
    report.payments = {};
    var html = all.map(function (r) {
      var list = r.value || [];
      report.payments[r.store.name] = r.error ? 'ERROR ' + r.error : list.map(function (p) { return p.n + (p.offline ? ' offline' : ' online') + ' ' + p.at; });
      return '<div><b>' + r.store.name + ':</b> ' + (r.error ? '<span class="bad">cannot read (' + esc(r.error) + ')</span>' : list.length + ' saved') +
        '<ul>' + list.map(function (p) { return '<li>Dummy #' + p.n + ' · ' + (p.offline ? 'offline' : 'online') + '<br><small>' + esc(when(p.at)) + '</small></li>'; }).join('') + '</ul></div>';
    }).join('');
    var counts = all.map(function (r) { return (r.value || []).length; });
    $('pay').innerHTML = (counts[0] !== counts[1] ? '<p class="bad">The two storages do not match. Send me the report.</p>' : '') + html;
  });
}
var adding = false;
function addPayment() {
  if (adding) return;
  adding = true;
  readAll('payments').then(function (all) {
    var bad = all.filter(function (r) { return r.error; });
    if (bad.length) throw new Error(bad[0].store.name + ': ' + bad[0].error);
    var best = all.map(function (r) { return r.value || []; }).sort(function (a, b) { return b.length - a.length; })[0];
    var n = best.length ? best[best.length - 1].n + 1 : 1;
    var list = best.concat([{ n: n, at: new Date().toISOString(), offline: !navigator.onLine }]);
    return Promise.all(STORES.map(function (s) { return saveChecked(s, 'payments', list); })).then(function () {
      say('Dummy #' + n + ' saved and read back from both storages.');
    });
  }).catch(function (e) {
    say('NOT saved: ' + (e && e.message || e), true);
  }).then(function () { adding = false; return showPayments(); });
}

function offlineReady() {
  if (!window.caches) return Promise.resolve(false);
  return Promise.all(['./', 'app.js'].map(function (u) { return caches.match(u); }))
    .then(function (r) { return r.every(Boolean); }).catch(function () { return false; });
}
function showDiagnostics(opens) {
  var persisted = navigator.storage && navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve('unknown');
  return Promise.all([persisted, offlineReady()]).then(function (r) {
    var rows = [
      ['Address', location.origin + location.pathname],
      ['Inside another page (frame)', window.top === window.self ? 'no' : 'YES'],
      ['Opened from', navigator.standalone || matchMedia('(display-mode: standalone)').matches ? 'Home Screen' : 'browser tab'],
      ['Ready to open offline', r[1] ? 'yes' : 'NOT YET'],
      ['Network', navigator.onLine ? 'online' : 'offline'],
      ['Storage protected from cleanup', r[0] === true ? 'yes' : r[0] === false ? 'not granted' : 'unknown'],
      ['Times opened', opens],
      ['Device', navigator.userAgent]
    ];
    report.diagnostics = rows;
    $('diag').innerHTML = '<table>' + rows.map(function (x) { return '<tr><td>' + esc(x[0]) + '</td><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>';
  });
}
var opens = 'unknown';
function refresh() { showActivation(); showPayments(); showDiagnostics(opens); }

$('add').onclick = addPayment;
$('copy').onclick = function () {
  var text = JSON.stringify(report, null, 1);
  navigator.clipboard.writeText(text).then(function () { say('Report copied. Paste it in the chat.'); })
    .catch(function () { say('Could not copy. Take a screenshot instead.', true); });
};
$('wipe').onclick = function () {
  if (!confirm('Erase the dummy activation and payments?')) return;
  Promise.all(STORES.map(function (s) { return s.clear(); })).then(function () { say('Erased.'); refresh(); });
};
addEventListener('online', refresh);
addEventListener('offline', refresh);
addEventListener('pageshow', function (e) { if (e.persisted) refresh(); });

try { opens = (Number(localStorage.getItem(PREFIX + 'opens')) || 0) + 1; localStorage.setItem(PREFIX + 'opens', opens); }
catch (e) { say('This browser refuses to save: ' + e.message, true); }
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(refresh, function () {});
if (navigator.serviceWorker) {
  navigator.serviceWorker.register('sw.js').then(function () { return navigator.serviceWorker.ready; })
    .then(function () { showDiagnostics(opens); })
    .catch(function (e) { say('Offline opening is not available: ' + e.message, true); });
}
refresh();
