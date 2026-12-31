// The "Settings" view (FR-1706). It draws the form of format 1 from data with DOM methods and textContent only (AC-1703.3).
// The page has no code for a section. The logic without the DOM is in settings-model.js.
(function () {
  'use strict';

  const AO = window.AO;
  const M = AO.settingsModel;
  const el = AO.el;
  const F = AO.settingsFields;
  /** The state of the view. `states[id]` is the draft and the last answers of one section, kept while the page is open. */
  const view = { loaded: false, listProblem: '', sections: [], current: '', states: {} };

  function byId(id) {
    return document.getElementById(id);
  }

  function isObject(value) {
    return typeof value === 'object' && value !== null;
  }

  function sectionInfo(id) {
    return view.sections.filter(function (item) {
      return item.id === id;
    })[0];
  }

  // ---- Calls to the API. A failure never throws: it gives a text for the section only (AC-1706.11).

  function failureText(status, data) {
    const error = isObject(data) ? data.error : undefined;
    if (isObject(error) && error.code === 'conflict') return M.CONFLICT_TEXT;
    if (isObject(error) && typeof error.message === 'string') return error.message;
    if (typeof error === 'string') return error;
    // A result with ok false and messages shows the messages next to their fields or at the top, so it needs no extra text.
    if (status < 400 && isObject(data) && Array.isArray(data.messages) && data.messages.length > 0) return '';
    return 'The request failed (' + status + ')';
  }

  function send(method, path, body) {
    const headers = { Accept: 'application/json' };
    const init = { method: method, headers: headers, credentials: 'same-origin' };
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = AO.csrfToken;
      init.body = JSON.stringify(body || {});
    }
    return fetch(path, init).then(
      function (response) {
        return response.json().then(
          function (data) {
            const ok = response.ok && isObject(data) && data.ok !== false;
            return { ok: ok, data: data, text: ok ? '' : failureText(response.status, data) };
          },
          function () {
            return { ok: false, data: null, text: 'The answer is not valid JSON (' + response.status + ')' };
          },
        );
      },
      function () {
        return { ok: false, data: null, text: 'The orchestrator does not answer' };
      },
    );
  }

  // ---- Actions of a section.

  function pathOf(id, tail) {
    return '/api/settings/' + encodeURIComponent(id) + '/' + tail;
  }

  function applyView(state, data, keepHash) {
    state.view = data.view;
    state.target = data.target;
    if (!keepHash) state.fileHash = data.target ? data.target.fileHash : undefined;
    state.draft = M.draftFromView(data.view);
    state.messages = data.view.messages || [];
    state.result = null;
  }

  /**
   * Runs one call of a section. `done` gets the answer when it is good. Any other answer shows its text in the section and
   * runs `undo`, when there is one. The answer of a call is ignored when a newer call of the section started, so it cannot
   * replace a newer choice.
   */
  function work(id, call, done, undo) {
    const state = view.states[id];
    const turn = (state.turn || 0) + 1;
    state.turn = turn;
    state.busy = true;
    state.problem = '';
    draw();
    return call().then(function (answer) {
      if (state.turn !== turn) return;
      state.busy = false;
      if (answer.ok) done(state, answer.data);
      else {
        fail(state, answer);
        if (undo) undo();
      }
      draw();
    });
  }

  function fail(state, answer) {
    state.problem = answer.text;
    if (isObject(answer.data) && Array.isArray(answer.data.messages)) state.messages = answer.data.messages;
  }

  function openSection(id) {
    view.states[id] = view.states[id] || { draft: {}, messages: [] };
    return work(
      id,
      function () {
        return send('POST', pathOf(id, 'open'), {});
      },
      function (state, data) {
        applyView(state, data, false);
      },
    );
  }

  /**
   * Runs an action, after the discard question when the action drops the draft (AC-1706.8). `kept` is the draft that counts
   * for the question. `undo` takes back the change that started the action, when the person says no or the call fails.
   */
  function runAction(id, actionId, kept, undo) {
    const state = view.states[id];
    const info = sectionInfo(id);
    const decl = ((info && info.actions) || []).filter(function (item) {
      return item.id === actionId;
    })[0];
    if (M.needsDiscardQuestion(decl, state.view, kept || state.draft) && !window.confirm(M.DISCARD_QUESTION)) {
      if (undo) {
        undo();
        draw();
      }
      return;
    }
    state.note = '';
    runRefresh(id, actionId, undo);
  }

  /** Runs one action with the draft of the section and shows its view. It asks nothing and keeps the note. */
  function runRefresh(id, actionId, undo) {
    const state = view.states[id];
    return work(
      id,
      function () {
        return send('POST', pathOf(id, 'actions/' + encodeURIComponent(actionId)), { draft: state.draft });
      },
      function (current, data) {
        applyView(current, data, true);
      },
      undo,
    );
  }

  /**
   * Opens the section again and then sets back the values of the fields with `refresh` that the person had, for example the scope.
   * The values of the other fields come from the file (AC-1706.10).
   */
  function reopen(id) {
    const before = view.states[id];
    const oldView = before.view;
    const oldDraft = before.draft;
    return openSection(id).then(function () {
      const state = view.states[id];
      const restore = oldView && state.view ? M.restoreRefresh(oldView, oldDraft, state.view, state.draft) : null;
      if (!restore) return undefined;
      const fromFile = state.draft;
      state.draft = restore.draft;
      return runRefresh(id, restore.action, function () {
        state.draft = fromFile;
      });
    });
  }

  function generate(id) {
    const state = view.states[id];
    state.note = '';
    work(
      id,
      function () {
        return send('POST', pathOf(id, 'generate'), { draft: state.draft });
      },
      function (current, data) {
        current.result = data;
        current.messages = data.messages || [];
      },
    );
  }

  function save(id) {
    const state = view.states[id];
    const target = state.target;
    if (!window.confirm(M.saveQuestion(target.file))) return;
    state.note = '';
    work(
      id,
      function () {
        return send('POST', pathOf(id, 'save'), { draft: state.draft, fileHash: state.fileHash || '', confirm: true });
      },
      function (current, data) {
        current.note = data.note;
        current.result = null;
        reopen(id);
      },
    );
  }

  /** Sets the value of a field in the draft. The generated result no longer fits, so it is removed. A field with `refresh` runs its action. */
  function changed(state, element, value) {
    const before = state.draft[element.id];
    state.draft[element.id] = value;
    if (state.result) {
      state.result = null;
      AO.clear(byId('settings-result'));
    }
    if (!element.refresh) return;
    // The change of this field does not count for the discard question. Without the action the form would keep the rows
    // of the old value next to the new one, and Generate would mix both, so the field then gets its old value back.
    const others = Object.assign({}, state.draft);
    others[element.id] = before;
    runAction(view.current, element.refresh, others, function () {
      state.draft[element.id] = before;
    });
  }

  function reload(id) {
    const state = view.states[id];
    if (state.view && M.hasChanges(state.view, state.draft) && !window.confirm(M.DISCARD_QUESTION)) return;
    state.note = '';
    reopen(id);
  }

  // ---- The result of Generate.

  function block(item) {
    const yaml = el('pre', { text: item.yaml });
    const copyButton = el('button', { text: 'Copy', className: 'small', attrs: { type: 'button' } });
    copyButton.addEventListener('click', function () {
      window.navigator.clipboard.writeText(item.yaml).then(
        function () {
          AO.toast('Copied', false, copyButton.getBoundingClientRect());
        },
        function () {
          AO.toast('The browser did not allow copying', true, copyButton.getBoundingClientRect());
        },
      );
    });
    const warnings = (item.warnings || []).map(function (text) {
      return el('li', { text: text });
    });
    return el('div', { className: 'detail-box' }, [
      el('h3', { text: item.path + ' (' + item.action + ')' }),
      el('p', { text: item.instruction }),
      el('ul', { className: 'warnings' }, warnings),
      yaml,
      copyButton,
    ]);
  }

  function resultCard(ctx) {
    const result = ctx.state.result;
    const target = result.target;
    const parts = [el('p', { text: 'Target file: ' + target.file + (target.exists ? '' : ' (does not exist yet)') })];
    if (target.otherFiles && target.otherFiles.length > 0) parts.push(el('p', { text: 'Other files: ' + target.otherFiles.join(', '), className: 'muted' }));
    result.blocks.forEach(function (item) {
      parts.push(block(item));
    });
    parts.push(el('p', { text: result.note }));
    return parts;
  }

  // ---- The view.

  function sectionBody(ctx, info) {
    const state = ctx.state;
    const parts = [el('h2', { text: info.title }), info.description ? el('p', { text: info.description, className: 'muted' }) : null];
    if (state.busy) parts.push(el('p', { text: 'Working...', className: 'muted', attrs: { role: 'status' } }));
    if (state.problem) parts.push(el('p', { text: state.problem, className: 'note note-error', attrs: { role: 'alert' } }));
    if (state.note) parts.push(el('p', { text: state.note, className: 'note note-info', attrs: { role: 'status' } }));
    if (!state.view) return parts;
    const card = M.formatText(state.view);
    if (card !== '') return parts.concat([el('p', { text: card, className: 'note note-warning' })]);
    state.messages.filter(function (message) {
      return !message.fieldId;
    }).forEach(function (message) {
      parts.push(el('p', { text: message.text, className: 'note note-' + message.level }));
    });
    // The fields are off while a call runs, because its answer draws them new and a value typed now would be lost.
    const fields = el('fieldset', { className: 'settings-fields' }, state.view.elements.map(function (element) {
      return F.render(ctx, element);
    }));
    fields.disabled = state.busy === true;
    return parts.concat([fields], buttons(ctx, info));
  }

  /** The row of Save: a button of the normal size and the full path of the file to its right. Without Save it gives the reason. */
  function saveControls(ctx) {
    const target = ctx.state.target;
    if (M.buttonState(ctx.state.view, target).save) {
      const button = el('button', { text: 'Save', className: 'primary', attrs: { type: 'button' } });
      button.disabled = ctx.state.busy === true;
      button.addEventListener('click', function () {
        save(ctx.id);
      });
      return el('div', { className: 'save-row' }, [button, el('code', { text: target.file, className: 'save-file' })]);
    }
    if (target && target.save && target.save.reason) return el('p', { text: 'Save is not available: ' + target.save.reason, className: 'muted' });
    return null;
  }

  function buttons(ctx, info) {
    const allowed = M.buttonState(ctx.state.view, ctx.state.target);
    const generateButton = el('button', { text: 'Generate', className: 'primary', attrs: { type: 'button' } });
    generateButton.disabled = !allowed.generate || ctx.state.busy === true;
    generateButton.addEventListener('click', function () {
      generate(ctx.id);
    });
    const again = el('button', { text: 'Open again', attrs: { type: 'button' } });
    again.disabled = ctx.state.busy === true;
    again.addEventListener('click', function () {
      reload(ctx.id);
    });
    const unsupported = M.unsupportedTypes(ctx.state.view);
    const why = unsupported.length > 0 ? el('p', { text: 'Generate is off because this section has a field type that the page does not support.', className: 'muted' }) : null;
    const result = el('div', { className: 'result', attrs: { id: 'settings-result' } }, ctx.state.result ? resultCard(ctx) : []);
    return [el('div', { className: 'actions' }, [generateButton, F.effectTag(M.effectLabel(info.changesEffect)), again]), saveControls(ctx), why, result];
  }

  function drawList() {
    const list = byId('settings-list');
    AO.clear(list);
    const modules = [];
    view.sections.forEach(function (item) {
      if (modules.indexOf(item.moduleId) < 0) modules.push(item.moduleId);
    });
    modules.forEach(function (moduleId) {
      list.appendChild(el('h3', { text: moduleId }));
      view.sections.filter(function (item) {
        return item.moduleId === moduleId;
      }).forEach(function (item) {
        const button = el('button', { text: item.title, className: 'link-button', attrs: { type: 'button' } });
        if (item.id === view.current) button.setAttribute('aria-current', 'true');
        button.addEventListener('click', function () {
          choose(item.id);
        });
        list.appendChild(button);
      });
    });
  }

  function draw() {
    drawList();
    const body = byId('settings-section');
    AO.clear(body);
    const info = sectionInfo(view.current);
    if (view.listProblem) body.appendChild(el('p', { text: view.listProblem, className: 'note note-error', attrs: { role: 'alert' } }));
    if (!info) {
      if (view.loaded && !view.listProblem) {
        body.appendChild(el('p', {
          text: 'No settings sections are available. Settings sections come from selected modules that provide settings.',
          className: 'muted',
        }));
        body.appendChild(el('p', {
          text: 'For Jira workflow settings, install and configure @railhand/atlassian, add this to your config, and restart railhand serve:',
        }));
        // The fragment must pass the start checks: the tracker `atlassian` also needs its own block (AC-1706.15).
        body.appendChild(el('pre', { text: 'modules:\n  tracker: atlassian   # change this line in your modules block\natlassian:             # add this block\n  siteUrl: <https address of your Jira site>\n  auth:\n    method: api-token\n    emailEnv: RAILHAND_ATLASSIAN_EMAIL\n    tokenEnv: RAILHAND_ATLASSIAN_TOKEN' }));
        body.appendChild(el('p', {
          text: 'Do not add a second modules block. Set the two environment variables of the block. After this change the stories come from Jira and not from your Markdown files. All keys are in examples/config/local-atlassian.yaml of @railhand/cli.',
        }));
      }
      return;
    }
    const state = view.states[info.id];
    const ctx = {
      id: info.id,
      state: state,
      actions: info.actions || [],
      changed: function (element, value) {
        changed(state, element, value);
      },
      run: function (actionId) {
        runAction(info.id, actionId);
      },
      redraw: draw,
    };
    sectionBody(ctx, info).forEach(function (node) {
      if (node) body.appendChild(node);
    });
  }

  function choose(id) {
    view.current = id;
    // A section that has no view yet (the first open failed) is opened again.
    const known = view.states[id];
    if (known && (known.view || known.busy)) draw();
    else openSection(id);
  }

  function loadList() {
    return send('GET', '/api/settings').then(function (answer) {
      view.listProblem = answer.ok ? '' : answer.text;
      view.loaded = answer.ok;
      if (answer.ok) view.sections = answer.data.sections;
      if (answer.ok && !sectionInfo(view.current) && view.sections.length > 0) choose(view.sections[0].id);
      else draw();
    });
  }

  /** Called when the view is shown. It loads the list once and never redraws a section, so a draft is not lost (AC-1706.6). */
  AO.settings = {
    show: function () {
      if (!view.loaded) loadList();
    },
  };
})();
