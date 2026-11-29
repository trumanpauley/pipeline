(function (root) {
  'use strict';

  // ───────────── Pure logic (also used by the tests) ─────────────

  /** Karma from verified counts and the weights in challenge-config.js. */
  function karmaOf(counts, weights) {
    var total = 0;
    Object.keys(weights).forEach(function (k) {
      var w = weights[k];
      if (!w.enabled) return;
      var n = Number(counts[w.field]);
      if (isFinite(n) && n > 0) total += n * w.points;
    });
    return total;
  }

  /**
   * Turns the database response into ranked rows for one view.
   * view: 'total' | 'per'. Communities the database hid (too few contributors) are listed apart,
   * unranked, with no numbers.
   */
  function buildBoard(feed, config, view) {
    var list = feed && Array.isArray(feed.communities) ? feed.communities : [];
    var ranked = [];
    var warming = [];
    list.forEach(function (c) {
      if (!c || typeof c.name !== 'string') return;
      if (c.hidden) { warming.push(c.name); return; }
      var contributors = Math.max(0, Math.floor(Number(c.contributors) || 0));
      var karma = karmaOf(c, config.weights);
      var per = contributors > 0 ? karma / contributors : 0;
      ranked.push({ name: c.name, contributors: contributors, karma: karma, per: per, value: view === 'per' ? per : karma });
    });
    ranked.sort(function (a, b) {
      return b.value - a.value || b.contributors - a.contributors || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
    var max = ranked.length ? ranked[0].value : 0;
    ranked.forEach(function (r, i) {
      // Equal scores share a rank (1, 1, 3).
      r.rank = i > 0 && r.value === ranked[i - 1].value ? ranked[i - 1].rank : i + 1;
      r.share = max > 0 ? r.value / max : 0;
    });
    return { rows: ranked, warming: warming };
  }

  var api = { karmaOf: karmaOf, buildBoard: buildBoard };
  root.PipelineChallengeCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  // ───────────── The section ─────────────

  var config = root.PIPELINE_CHALLENGE_CONFIG;
  var site = root.PIPELINE_LANDING_CONFIG || {};
  var host = document.getElementById('challenge');
  if (!config || !host) return;

  var reduceMotion = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var els = {
    status: host.querySelector('[data-ch-status]'),
    list: host.querySelector('[data-ch-list]'),
    warming: host.querySelector('[data-ch-warming]'),
    toggle: host.querySelector('[data-ch-toggle]'),
    how: host.querySelector('[data-ch-how]'),
    retry: host.querySelector('[data-ch-retry]')
  };
  var view = 'total';
  var feed = null;
  var rowsByName = {};
  var firstPaint = true;

  var fmt = function (n, digits) {
    return Number(n).toLocaleString('en-US', { minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 });
  };

  function endpoint() {
    var url = (config.supabaseUrl || site.supabaseUrl || '').replace(/\/$/, '');
    var key = config.supabaseKey || site.supabaseKey || '';
    return url && key ? { url: url + '/rest/v1/rpc/' + config.rpc, key: key } : null;
  }

  function load() {
    var ep = endpoint();
    if (!ep) return Promise.reject(new Error('not configured'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, config.timeoutSeconds * 1000) : null;
    return fetch(ep.url, {
      method: 'POST',
      headers: { apikey: ep.key, Authorization: 'Bearer ' + ep.key, 'Content-Type': 'application/json' },
      body: '{}',
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (!res.ok) throw new Error('http ' + res.status);
      return res.json();
    }).then(function (j) {
      if (timer) clearTimeout(timer);
      if (!j || !Array.isArray(j.communities)) throw new Error('bad response');
      return j;
    }, function (e) { if (timer) clearTimeout(timer); throw e; });
  }

  function setStatus(kind, text) {
    els.status.hidden = !text;
    els.status.textContent = text || '';
    els.status.dataset.kind = kind || '';
    els.retry.hidden = kind !== 'error';
    host.classList.toggle('is-empty', kind === 'error' || kind === 'empty');
  }

  function countUp(el, to, digits) {
    var from = Number(el.dataset.v || 0);
    el.dataset.v = String(to);
    if (reduceMotion || from === to) { el.textContent = fmt(to, digits); return; }
    var t0 = null;
    var dur = 650;
    (function step(t) {
      if (t0 === null) t0 = t;
      var p = Math.min(1, (t - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(from + (to - from) * e, digits);
      if (p < 1) requestAnimationFrame(step);
    })(performance.now());
  }

  function makeRow(name) {
    var li = document.createElement('li');
    li.className = 'ch-row';
    li.innerHTML =
      '<span class="ch-rank"></span>' +
      '<span class="ch-main">' +
        '<span class="ch-name"></span>' +
        '<span class="ch-meta"></span>' +
        '<span class="ch-bar" aria-hidden="true"><span class="ch-fill"><i class="ch-node"></i></span></span>' +
      '</span>' +
      '<span class="ch-score"><strong class="ch-num">0</strong><span class="ch-unit"></span></span>';
    li.querySelector('.ch-name').textContent = name;
    return li;
  }

  function render() {
    var board = buildBoard(feed, config, view);

    if (!board.rows.length && !board.warming.length) {
      els.list.textContent = '';
      rowsByName = {};
      els.warming.hidden = true;
      els.toggle.hidden = true;
      setStatus('empty', config.copy.empty);
      return;
    }
    setStatus('', '');
    els.toggle.hidden = !board.rows.length;

    // Remember where rows are, so they glide to their new place.
    var before = {};
    Object.keys(rowsByName).forEach(function (n) { before[n] = rowsByName[n].getBoundingClientRect().top; });

    var seen = {};
    board.rows.forEach(function (r) {
      seen[r.name] = true;
      var li = rowsByName[r.name] || (rowsByName[r.name] = makeRow(r.name));
      li.classList.toggle('is-lead', r.rank === 1 && board.rows.length > 1);
      li.querySelector('.ch-rank').textContent = r.rank;
      li.querySelector('.ch-meta').textContent = view === 'per'
        ? fmt(r.karma) + ' karma · ' + r.contributors + (r.contributors === 1 ? ' contributor' : ' contributors')
        : r.contributors + (r.contributors === 1 ? ' contributor' : ' contributors') + ' · ' + fmt(r.per, 1) + ' per contributor';
      li.querySelector('.ch-unit').textContent = view === 'per' ? 'per contributor' : 'karma';
      countUp(li.querySelector('.ch-num'), view === 'per' ? Math.round(r.per * 10) / 10 : r.karma, view === 'per' ? 1 : 0);
      li.querySelector('.ch-bar').style.setProperty('--p', firstPaint && !reduceMotion ? 0 : Math.max(r.share, r.value > 0 ? 0.04 : 0));
      els.list.appendChild(li);   // appending in rank order re-sorts the list
    });
    Object.keys(rowsByName).forEach(function (n) {
      if (!seen[n]) { rowsByName[n].remove(); delete rowsByName[n]; }
    });

    // Glide (FLIP) and grow the bars.
    if (!reduceMotion) {
      board.rows.forEach(function (r) {
        var li = rowsByName[r.name];
        if (before[r.name] === undefined) return;
        var dy = before[r.name] - li.getBoundingClientRect().top;
        if (!dy) return;
        li.style.transition = 'none';
        li.style.transform = 'translateY(' + dy + 'px)';
        requestAnimationFrame(function () { requestAnimationFrame(function () {
          li.style.transition = '';
          li.style.transform = '';
        }); });
      });
    }
    var grow = function () {
      board.rows.forEach(function (r) {
        rowsByName[r.name].querySelector('.ch-bar').style.setProperty('--p', Math.max(r.share, r.value > 0 ? 0.04 : 0));
      });
    };
    if (firstPaint && !reduceMotion) requestAnimationFrame(function () { requestAnimationFrame(grow); }); else grow();
    firstPaint = false;

    els.warming.hidden = !board.warming.length;
    if (board.warming.length) els.warming.textContent = 'Just getting started: ' + board.warming.join(', ');
  }

  function refresh() {
    return load().then(function (j) { feed = j; render(); }, function () {
      // Keep what is on screen; only say so when there is nothing to show.
      if (!feed) { els.list.textContent = ''; rowsByName = {}; els.toggle.hidden = true; els.warming.hidden = true; setStatus('error', config.copy.error); }
    });
  }

  // Toggle
  els.toggle.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-view]');
    if (!b || b.dataset.view === view) return;
    view = b.dataset.view;
    els.toggle.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
    if (feed) render();
  });
  els.retry.addEventListener('click', function () { setStatus('', ''); refresh(); });

  // "How does karma work?" is built from the config so it can't drift from the weights.
  (function buildHow() {
    var ul = els.how.querySelector('[data-ch-points]');
    Object.keys(config.weights).forEach(function (k) {
      var w = config.weights[k];
      if (!w.enabled || !w.points) return;
      var li = document.createElement('li');
      var s = document.createElement('span'); s.textContent = w.label;
      var b = document.createElement('strong'); b.textContent = '+' + w.points;
      li.appendChild(s); li.appendChild(b); ul.appendChild(li);
    });
    els.how.querySelector('[data-ch-how-body]').textContent = config.copy.howBody;
    els.how.querySelector('[data-ch-how-note]').textContent = config.copy.howNote;
    els.how.querySelector('summary span').textContent = config.copy.howTitle;
  })();
  host.querySelector('[data-ch-title]').textContent = config.copy.title;
  host.querySelector('[data-ch-sub]').textContent = config.copy.sub;

  refresh();
  setInterval(function () { if (document.visibilityState === 'visible') refresh(); }, config.refreshSeconds * 1000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && feed) refresh(); });
})(typeof window !== 'undefined' ? window : globalThis);
