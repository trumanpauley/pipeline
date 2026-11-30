(function () {
  'use strict';
  var dlg = document.querySelector('[data-gr-dialog]');
  var openBtn = document.querySelector('[data-gr-open]');
  if (!dlg || !openBtn) return;
  var config = window.PIPELINE_LANDING_CONFIG || {};
  var form = dlg.querySelector('[data-gr-form]');
  var body = dlg.querySelector('[data-gr-body]');
  var done = dlg.querySelector('[data-gr-done]');
  var status = dlg.querySelector('[data-gr-status]');
  var submit = form.querySelector('button[type=submit]');
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var busy = false;

  function reset() {
    form.reset(); status.textContent = ''; body.hidden = false; done.hidden = true; busy = false; submit.disabled = false;
  }
  function open() {
    reset();
    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    setTimeout(function () { var f = form.elements.group_name; if (f) f.focus(); }, 30);
  }
  function close() {
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
    openBtn.focus();
  }
  openBtn.addEventListener('click', open);
  dlg.addEventListener('click', function (e) {
    if (e.target === dlg || (e.target.closest && e.target.closest('[data-gr-close]'))) close();
  });

  function send(name, desc, email) {
    if (!config.supabaseUrl || !config.supabaseKey) return Promise.reject(new Error('Requests open soon. Please check back in a bit.'));
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 12000) : null;
    return fetch(config.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/submit_group_request', {
      method: 'POST',
      headers: { apikey: config.supabaseKey, Authorization: 'Bearer ' + config.supabaseKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_group_name: name, p_description: desc, p_email: email }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (res.ok) return;
      
      return res.json().catch(function () { return {}; }).then(function (j) {
        var m = (j && j.message) || '';
        if (m === 'rate_limited') throw new Error('We’ve received a lot of requests from this address. Please try again tomorrow.');
        if (m === 'invalid_request') throw new Error('Please check your details and try again.');
        throw new Error('Something went wrong. Please try again.');
      });
    }, function () {
      if (timer) clearTimeout(timer);
      throw new Error('We couldn’t reach the server. Check your connection and try again.');
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var name = form.elements.group_name.value.trim();
    var desc = form.elements.description.value.trim();
    var email = form.elements.email.value.trim();
    if (form.elements.company.value) { body.hidden = true; done.hidden = false; return; } // honeypot: pretend success
    if (name.length < 2) { status.textContent = 'Please enter your group’s name.'; form.elements.group_name.focus(); return; }
    if (desc.length < 10) { status.textContent = 'Please add a few words about your group.'; form.elements.description.focus(); return; }
    if (!EMAIL_RE.test(email)) { status.textContent = 'Please enter a valid email address.'; form.elements.email.focus(); return; }
    busy = true; submit.disabled = true; status.textContent = 'Sending…';
    send(name, desc, email).then(function () {
      body.hidden = true; done.hidden = false;
      var b = done.querySelector('button'); if (b) b.focus();
    }, function (err) {
      status.textContent = err.message;
    }).then(function () { busy = false; submit.disabled = false; });
  });
})();
