// The page: views, refresh every 30 seconds, top bar, banners, kill switch and the add form.
(function () {
  'use strict';

  const AO = window.AO;
  const REFRESH_MS = 30000;
  const DAY_MS = 24 * 3600 * 1000;
  const WHATS = ['error', 'stall', 'agent crash', 'process crash', 'crash loop', 'breaker', 'limit'];
  const state = { status: null, issues: [], failures: [], openFailures: 0, offlineSince: null, seen: null };

  function byId(id) {
    return document.getElementById(id);
  }

  function isAdmin() {
    return !!state.status && state.status.role === 'admin';
  }

  function view() {
    if (window.location.hash === '#settings' && isAdmin()) return 'settings';
    return window.location.hash === '#problems' ? 'problems' : 'stories';
  }

  function showView() {
    const current = view();
    byId('view-stories').hidden = current !== 'stories';
    byId('view-problems').hidden = current !== 'problems';
    byId('view-settings').hidden = current !== 'settings';
    byId('tab-settings').hidden = !isAdmin();
    ['stories', 'problems', 'settings'].forEach(function (name) {
      const tab = byId('tab-' + name);
      if (name === current) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    if (current === 'settings') AO.settings.show();
  }

  /** In setup mode no story is handled, so the buttons that change stories are off (AC-1706.13). The rows are drawn again on each refresh. */
  function showSetupMode() {
    const setup = !!state.status && state.status.setupMode === true;
    byId('setup-mode').hidden = !setup;
    byId('kill').disabled = setup;
    byId('add-form').querySelector('button[type="submit"]').disabled = setup;
    if (!setup) return;
    document.querySelectorAll('#stories-body .actions button').forEach(function (button) {
      button.disabled = true;
    });
  }

  function problemCount() {
    const status = state.status;
    if (!status) return 0;
    let count = state.openFailures;
    count += status.breakers.filter(function (item) {
      return item.open;
    }).length;
    count += status.moduleChecks.filter(function (item) {
      return !item.ok;
    }).length;
    if (recentCrash()) count += 1;
    return count;
  }

  function recentCrash() {
    const crash = state.status && state.status.lastCrash;
    return crash && Date.now() - new Date(crash.time).getTime() < DAY_MS ? crash : null;
  }

  function showTopBar() {
    const count = problemCount();
    const health = byId('health');
    health.textContent = count === 0 ? 'OK' : count + (count === 1 ? ' problem' : ' problems');
    health.className = 'health ' + (count === 0 ? 'health-ok' : 'health-bad');
    const badge = byId('problem-badge');
    badge.hidden = count === 0;
    badge.textContent = String(count);
    const crash = recentCrash();
    const dismissed = crash && AO.storage.get('dismissedCrash') === crash.time;
    byId('crash').hidden = !crash || dismissed;
    if (crash) byId('crash-text').textContent = 'The orchestrator crashed at ' + AO.formatTime(crash.time) + '. See the Problems view.';
    byId('killed').hidden = !(state.status && state.status.killSwitch);
    byId('kill').textContent = state.status && state.status.killSwitch ? 'Turn kill switch off' : 'Turn kill switch on';
    byId('kill').className = state.status && state.status.killSwitch ? '' : 'danger';
  }

  AO.showMessage = function (text, isError) {
    const node = byId('add-message');
    node.textContent = text;
    node.className = isError ? 'message error' : 'message';
  };

  function filters() {
    const time = byId('filter-time').value;
    return { open: byId('filter-open').checked, story: byId('filter-story').value.trim(), since: time, what: byId('filter-what').value };
  }

  function failureQuery(source) {
    const params = new URLSearchParams();
    if (source.open) params.set('open', 'true');
    if (source.story) params.set('story', source.story);
    if (source.since) params.set('since', source.since);
    return params.toString();
  }

  function issueQuery() {
    const params = new URLSearchParams();
    if (byId('filter-mine').checked) params.set('mine', '1');
    if (byId('filter-attention').checked) {
      params.set('attention', '1');
      params.set('mine', '1');
    }
    return params.toString();
  }

  function draw() {
    byId('user').textContent = state.status ? state.status.user.name : '';
    byId('signout').hidden = !state.status || state.status.authKind === 'none';
    showView();
    showTopBar();
    AO.renderStories(state.issues, AO.refresh);
    showSetupMode();
    if (state.status) {
      AO.renderProcess(state.status);
      AO.renderNotes(state.status.notifications);
      AO.renderProblems(state.failures, filters(), state.status.local, draw);
    }
  }

  function notifyNew(attention) {
    const keys = attention.map(function (item) {
      return item.key;
    });
    document.title = (keys.length > 0 ? '(' + keys.length + ') ' : '') + 'Railhand';
    const allowed = window.Notification && window.Notification.permission === 'granted';
    byId('notify-allow').hidden = !window.Notification || window.Notification.permission !== 'default';
    if (state.seen && allowed) {
      attention.forEach(function (item) {
        if (state.seen.indexOf(item.key) < 0) new window.Notification(item.key + ' needs your attention', { body: item.title + ': ' + item.actsNext });
      });
    }
    state.seen = keys;
  }

  function load() {
    const failuresQuery = view() === 'problems' ? failureQuery(filters()) : 'open=true';
    return Promise.all([
      AO.call('GET', '/api/status'),
      AO.call('GET', '/api/issues?' + issueQuery()),
      AO.call('GET', '/api/failures?' + failuresQuery),
      AO.call('GET', '/api/failures?open=true'),
      AO.call('GET', '/api/issues?mine=1&attention=1'),
    ]).then(function (results) {
      AO.csrfToken = results[0].csrfToken;
      state.status = results[0];
      state.issues = results[1].issues;
      state.failures = results[2].failures;
      state.openFailures = results[3].failures.length;
      state.offlineSince = null;
      window.sessionStorage.removeItem('reloaded401');
      byId('offline').hidden = true;
      document.querySelector('main').classList.remove('old');
      notifyNew(results[4].issues);
    });
  }

  AO.refresh = function () {
    return load()
      .catch(function (error) {
        if (error.status === 401) {
          // Reload once. A second 401 means the browser does not keep the cookie.
          if (!window.sessionStorage.getItem('reloaded401')) {
            window.sessionStorage.setItem('reloaded401', '1');
            window.location.reload();
            return;
          }
          const banner = byId('offline');
          banner.textContent = 'Your login does not work. Check that cookies are allowed and reload the page.';
          banner.hidden = false;
          return;
        }
        state.offlineSince = state.offlineSince || new Date();
        const banner = byId('offline');
        banner.textContent = 'The orchestrator does not answer since ' + state.offlineSince.toLocaleTimeString();
        banner.hidden = false;
        document.querySelector('main').classList.add('old');
      })
      .then(draw);
  };

  function bind() {
    byId('kill').addEventListener('click', function () {
      const turnOn = !(state.status && state.status.killSwitch);
      const question = turnOn ? 'Stop all agent runs now?' : 'Turn the kill switch off?';
      if (!window.confirm(question)) return;
      AO.call('POST', '/api/kill-switch', { on: turnOn }).then(AO.refresh).catch(function (error) {
        AO.showMessage(error.message, true);
      });
    });
    byId('add-form').addEventListener('submit', function (event) {
      event.preventDefault();
      const input = byId('add-input');
      AO.call('POST', '/api/issues', { input: input.value })
        .then(function (result) {
          AO.showMessage(result.message, false);
          input.value = '';
          return AO.refresh();
        })
        .catch(function (error) {
          AO.showMessage(error.message, true);
        });
    });
    byId('crash-dismiss').addEventListener('click', function () {
      const crash = recentCrash();
      if (crash) AO.storage.set('dismissedCrash', crash.time);
      showTopBar();
    });
    byId('notify-allow').addEventListener('click', function () {
      window.Notification.requestPermission().then(AO.refresh);
    });
    byId('signout').addEventListener('click', function () {
      AO.call('POST', '/logout').then(function () {
        window.location.assign('/login');
      });
    });
    ['filter-mine', 'filter-attention', 'filter-open', 'filter-story', 'filter-what', 'filter-time'].forEach(function (id) {
      byId(id).addEventListener('change', AO.refresh);
    });
    window.addEventListener('hashchange', function () {
      showView();
      AO.refresh();
    });
  }

  AO.fillWhat(WHATS);
  bind();
  showView();
  AO.refresh();
  setInterval(AO.refresh, REFRESH_MS);
})();
