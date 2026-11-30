// The "Problems" view.
(function () {
  'use strict';

  const AO = window.AO;
  const openIds = {};
  const details = {};

  function section(title, children) {
    return AO.el('div', {}, [AO.el('h2', { text: title })].concat(children));
  }

  function listOf(items, empty) {
    if (items.length === 0) return [AO.el('span', { text: empty, className: 'muted' })];
    return [AO.el('ul', {}, items.map(function (text) {
      return AO.el('li', { text: text });
    }))];
  }

  /** The process card: start, uptime, last crash, kill switch, breakers, module checks, last polls. */
  AO.renderProcess = function (status) {
    const card = document.getElementById('process-card');
    AO.clear(card);
    const hours = Math.floor(status.uptimeSeconds / 3600);
    const minutes = Math.floor((status.uptimeSeconds % 3600) / 60);
    const crash = status.lastCrash
      ? 'Crash at ' + AO.formatTime(status.lastCrash.time) + (status.lastCrash.units.length ? ', units: ' + status.lastCrash.units.join(', ') : '')
      : 'No crash recorded';
    card.appendChild(section('Process', listOf([
      'Started ' + AO.formatTime(status.startedAt),
      'Uptime ' + hours + ' h ' + minutes + ' min',
      crash,
      'Kill switch: ' + (status.killSwitch ? 'on' : 'off'),
    ], '')));
    card.appendChild(section('Breakers', listOf(status.breakers.map(function (item) {
      return item.system + ': ' + (item.open ? 'open since ' + AO.formatTime(item.since) : 'closed') + ' (' + item.failures + ' failures)';
    }), 'No breakers')));
    card.appendChild(section('Module checks', listOf(status.moduleChecks.map(function (item) {
      return item.module + ': ' + (item.ok ? 'OK' : 'FAILED') + ' ' + item.message;
    }), 'No checks')));
    card.appendChild(section('Last polls', listOf(status.lastPolls.map(function (item) {
      return item.system + ': ' + (item.ok ? 'OK' : 'FAILED') + (item.time ? ' at ' + AO.formatTime(item.time) : '');
    }), 'No polls yet')));
  };

  AO.renderNotes = function (notes) {
    const list = document.getElementById('notes-list');
    AO.clear(list);
    notes.forEach(function (note) {
      const text = AO.formatTime(note.time) + ' ' + note.title + (note.action ? ' (' + note.action + ')' : '');
      list.appendChild(AO.el('li', { text: text }));
    });
    document.getElementById('notes-card').hidden = notes.length === 0;
  };

  function copyButton(path) {
    return AO.el('button', {
      text: 'Copy path',
      className: 'small',
      attrs: { type: 'button' },
      onClick: function () {
        const clipboard = window.navigator.clipboard;
        if (clipboard) clipboard.writeText(path);
      },
    });
  }

  function detailBox(info, local) {
    const box = AO.el('div', { className: 'detail-box' }, [
      AO.el('strong', { text: 'Message' }),
      AO.el('pre', { text: info.message }),
      AO.el('strong', { text: 'Decision' }),
      AO.el('span', { text: info.decision || 'No decision yet' }),
    ]);
    if (info.report) box.appendChild(AO.el('pre', { text: info.report }));
    box.appendChild(AO.el('strong', { text: 'Log excerpt (masked)' }));
    box.appendChild(AO.el('pre', { text: info.logExcerpt || 'No log lines' }));
    box.appendChild(AO.el('strong', { text: 'History' }));
    box.appendChild(AO.el('ul', {}, (info.history || []).map(function (event) {
      return AO.el('li', { text: AO.formatTime(event.time) + ' ' + event.status + (event.reason ? ': ' + event.reason : '') });
    })));
    if (local && info.logPath) {
      box.appendChild(AO.el('div', { className: 'actions' }, [AO.el('code', { text: info.logPath }), copyButton(info.logPath)]));
    }
    return box;
  }

  function loadDetail(id, onChange) {
    if (details[id]) return;
    details[id] = { message: 'Loading...', history: [] };
    AO.call('GET', '/api/failures/' + encodeURIComponent(id))
      .then(function (info) {
        details[id] = info;
        onChange();
      })
      .catch(function (error) {
        details[id] = { message: error.message, history: [] };
        onChange();
      });
  }

  function row(item, onChange, local) {
    const toggle = AO.el('button', {
      text: AO.formatTime(item.time),
      className: 'link-button',
      attrs: { type: 'button', 'aria-expanded': openIds[item.id] ? 'true' : 'false' },
      onClick: function () {
        openIds[item.id] = !openIds[item.id];
        if (openIds[item.id]) loadDetail(item.id, onChange);
        onChange();
      },
    });
    const where = item.part ? item.storyKey + ' part ' + item.part : item.storyKey || '';
    const rows = [
      AO.el('tr', {}, [
        AO.el('td', {}, [toggle]),
        AO.el('td', { text: where }),
        AO.el('td', { text: item.step }),
        AO.el('td', { text: item.what }),
        AO.el('td', { text: item.message }),
        AO.el('td', { text: item.attempt + (item.limit ? ' of ' + item.limit : '') }),
        AO.el('td', {}, [AO.chip(item.status)]),
      ]),
    ];
    if (openIds[item.id]) {
      const cell = AO.el('td', { attrs: { colspan: 7 } }, [detailBox(details[item.id] || item, local)]);
      rows.push(AO.el('tr', { className: 'detail' }, [cell]));
    }
    return rows;
  }

  /** Shows the failure records, newest first. `filters.what` is applied here, the others by the server. */
  AO.renderProblems = function (failures, filters, local, onChange) {
    const body = document.getElementById('problems-body');
    AO.clear(body);
    const shown = failures
      .filter(function (item) {
        return !filters.what || item.what === filters.what;
      })
      .sort(function (a, b) {
        return a.time < b.time ? 1 : -1;
      });
    shown.forEach(function (item) {
      row(item, onChange, local).forEach(function (node) {
        body.appendChild(node);
      });
    });
    document.getElementById('problems-empty').hidden = shown.length > 0;
  };

  AO.fillWhat = function (values) {
    const select = document.getElementById('filter-what');
    values.forEach(function (value) {
      const option = AO.el('option', { text: value, attrs: { value: value } });
      select.appendChild(option);
    });
  };
})();
