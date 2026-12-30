// The page: views, refresh every 30 seconds, top bar, banners, kill switch and the add form.
(function () {
  'use strict';

  const AO = window.AO;
  const REFRESH_MS = 30000;
  const DAY_MS = 24 * 3600 * 1000;
  const WHATS = ['error', 'stall', 'agent crash', 'process crash', 'crash loop', 'breaker', 'limit'];
  const state = { status: null, issues: [], note: '', failures: [], openFailures: 0, offlineSince: null, seen: null };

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

  function recentCrash() {
    const crash = state.status && state.status.lastCrash;
    return crash && Date.now() - new Date(crash.time).getTime() < DAY_MS ? crash : null;
  }

  function showTopBar() {
    const count = AO.problemCount(state.openFailures, state.status);
    const health = byId('health');
    health.textContent = count === 0 ? 'OK' : count + (count === 1 ? ' problem' : ' problems');
    health.className = 'health ' + (count === 0 ? 'health-ok' : 'health-bad');
    const badge = byId('problem-badge');
    badge.hidden = count === 0;
    badge.textContent = String(count);
    const crash = recentCrash();
    const dismissed = crash && AO.storage.get('dismissedCrash') === crash.time;
    byId('crash').hidden = !crash || dismissed;
    if (crash) byId('crash-text').textContent = AO.crashText(crash, AO.formatTime);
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

  /** The top bar, the tabs and the banners of the status. They do not wait for the lists. */
  function drawTop() {
    byId('user').textContent = state.status ? state.status.user.name : '';
    byId('signout').hidden = !state.status || state.status.authKind === 'none';
    showView();
    showTopBar();
  }

  function draw() {
    drawTop();
    AO.renderStories(state.issues, AO.refresh, state.note);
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

  /** An expired or missing session: reload once. A second 401 means the browser does not keep the cookie. */
  function signInAgain() {
    if (!window.sessionStorage.getItem('reloaded401')) {
      window.sessionStorage.setItem('reloaded401', '1');
      window.location.reload();
      return;
    }
    const banner = byId('offline');
    banner.textContent = 'Your login does not work. Check that cookies are allowed and reload the page.';
    banner.hidden = false;
  }

  /**
   * Says in the banner why a refresh failed, and hides it when nothing failed. A 4xx answer has a message of the server,
   * for example for a bad story filter. Every other failure means that the server does not answer.
   */
  function showLoadErrors(errors) {
    const silent = errors.some(function (error) {
      return !(error.status >= 400 && error.status < 500);
    });
    state.offlineSince = silent ? state.offlineSince || new Date() : null;
    document.querySelector('main').classList.toggle('old', errors.length > 0);
    const banner = byId('offline');
    banner.hidden = errors.length === 0;
    if (silent) banner.textContent = 'The orchestrator does not answer since ' + state.offlineSince.toLocaleTimeString();
    else if (errors.length > 0) banner.textContent = errors[0].message;
  }

  /**
   * Reads the data of the page. Each answer is used on its own, so a failed or slow call does not stop the others,
   * and the data of a failed call stays. The status has the CSRF token that the kill switch needs.
   */
  function load() {
    const failuresQuery = view() === 'problems' ? failureQuery(filters()) : 'open=true';
    function read(path, use) {
      return AO.call('GET', path).then(use);
    }
    return Promise.allSettled([
      read('/api/status', function (data) {
        AO.csrfToken = data.csrfToken;
        state.status = data;
        drawTop();
        showSetupMode();
      }),
      read('/api/issues?' + issueQuery(), function (data) {
        state.issues = data.issues;
        state.note = data.note;
      }),
      read('/api/failures?' + failuresQuery, function (data) {
        state.failures = data.failures;
      }),
      read('/api/failures?open=true', function (data) {
        state.openFailures = data.failures.length;
      }),
      read('/api/issues?mine=1&attention=1', function (data) {
        notifyNew(data.issues);
      }),
    ]).then(function (results) {
      const errors = results
        .filter(function (result) {
          return result.status === 'rejected';
        })
        .map(function (result) {
          return result.reason;
        });
      const expired = errors.some(function (error) {
        return error.status === 401;
      });
      if (expired) {
        signInAgain();
        return;
      }
      window.sessionStorage.removeItem('reloaded401');
      showLoadErrors(errors);
    });
  }

  AO.refresh = function () {
    return load().then(function () {
      draw();
      if (view() === 'problems') AO.reloadDetails(draw);
    });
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
