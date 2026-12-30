// Helpers of the page. Data goes into the page with textContent and DOM methods only (AC-1703.3).
(function () {
  'use strict';

  const AO = (window.AO = window.AO || {});
  AO.csrfToken = '';

  /** Makes an element. `props.text` is set with textContent, `props.className` and `props.attrs` are plain. */
  AO.el = function (tag, props, children) {
    const node = document.createElement(tag);
    const options = props || {};
    if (options.text !== undefined) node.textContent = String(options.text);
    if (options.className) node.className = options.className;
    if (options.attrs) {
      Object.keys(options.attrs).forEach(function (name) {
        node.setAttribute(name, String(options.attrs[name]));
      });
    }
    if (options.onClick) node.addEventListener('click', options.onClick);
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  };

  AO.clear = function (node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  };

  /** A link only for http and https addresses. Other text is shown as plain text. */
  AO.link = function (href, label) {
    if (typeof href === 'string' && /^https?:\/\//i.test(href)) {
      return AO.el('a', { text: label, attrs: { href: href, target: '_blank', rel: 'noopener noreferrer' } });
    }
    return AO.el('span', { text: label });
  };

  // A redraw replaces the buttons and links of a table, and the browser then moves the focus to the top of the page.
  // Each of them has a `data-focus` key, so that the focus can go to the new element with the same key.

  /** Gives an element its `data-focus` key and returns the element. */
  AO.keyed = function (node, key) {
    node.setAttribute('data-focus', key);
    return node;
  };

  /** Focuses the element with this key. It does nothing when the person has moved the focus to another element. */
  AO.restoreFocus = function (key) {
    if (!key || document.activeElement !== document.body) return;
    document.querySelectorAll('[data-focus]').forEach(function (node) {
      if (node.getAttribute('data-focus') === key) node.focus({ preventScroll: true });
    });
  };

  /** Runs `redraw` and keeps the focus on the same button or link. */
  AO.redrawKeepingFocus = function (redraw) {
    const key = document.activeElement && document.activeElement.getAttribute('data-focus');
    redraw();
    AO.restoreFocus(key);
  };

  const GOOD = ['DONE', 'MERGED', 'RESOLVED', 'resolved'];
  const BAD = ['BLOCKED', 'FAILED', 'blocked', 'cancelled'];
  const WAIT = ['retrying', 'waiting'];

  /** A state chip with color and text. The text always says the state. */
  AO.chip = function (text) {
    let kind = 'info';
    if (GOOD.indexOf(text) >= 0) kind = 'ok';
    else if (BAD.indexOf(text) >= 0) kind = 'bad';
    else if (WAIT.indexOf(text) >= 0 || /NEEDS|WAITING|QUESTIONS|REVIEW/.test(text)) kind = 'warn';
    else if (text === 'CANCELLED') kind = 'neutral';
    return AO.el('span', { text: text, className: 'chip chip-' + kind });
  };

  AO.formatTime = function (iso) {
    if (!iso) return '';
    const date = new Date(iso);
    return isNaN(date.getTime()) ? String(iso) : date.toLocaleString();
  };

  /** A call to the API. A POST sends the CSRF token. Rejects with an Error that has a plain message. */
  AO.call = function (method, path, body) {
    const headers = { Accept: 'application/json' };
    const init = { method: method, headers: headers, credentials: 'same-origin' };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = AO.csrfToken;
      init.body = JSON.stringify(body || {});
    }
    return fetch(path, init).then(function (response) {
      return response
        .json()
        .catch(function () {
          return {};
        })
        .then(function (data) {
          if (response.ok) return data;
          const error = new Error(data.error || 'The request failed (' + response.status + ')');
          error.status = response.status;
          throw error;
        });
    });
  };

  const OK_MS = 3000;
  const ERROR_MS = 8000;
  let toastTimer = null;

  /** A short message that disappears alone. `place` is the rectangle of the button, the message shows above it. */
  AO.toast = function (text, isError, place) {
    const node = document.getElementById('toast');
    node.textContent = text;
    node.className = isError ? 'toast error' : 'toast';
    node.hidden = false;
    if (place) {
      const left = Math.max(8, Math.min(place.left, window.innerWidth - node.offsetWidth - 8));
      const above = place.top - node.offsetHeight - 6;
      node.style.left = left + 'px';
      node.style.top = (above >= 8 ? above : place.bottom + 6) + 'px';
    } else {
      node.style.left = '8px';
      node.style.top = '8px';
    }
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.hidden = true;
    }, isError ? ERROR_MS : OK_MS);
  };

  AO.storage = {
    get: function (name) {
      try {
        return localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    set: function (name, value) {
      try {
        localStorage.setItem(name, value);
      } catch {
        // The browser does not allow storage. The page still works.
      }
    },
  };
})();
