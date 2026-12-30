// The fields of the "Settings" view: one function for each element type of format 1 (AC-1706.7).
// Data goes into the page with textContent and DOM methods only (AC-1703.3).
// `ctx` has `state` (the draft and the answers of the section), `actions` (the declared actions),
// `changed(element, value)`, `run(actionId)` and `redraw()`.
(function () {
  'use strict';

  const AO = window.AO;
  const M = AO.settingsModel;
  const el = AO.el;

  function isObject(value) {
    return typeof value === 'object' && value !== null;
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

    function effectTag(text) {
    return text ? el('span', { text: text, className: 'effect' }) : null;
  }

  function fieldMessages(ctx, fieldId) {
    return ctx.state.messages.filter(function (message) {
      return message.fieldId === fieldId;
    });
  }

  /** The most serious level of the messages: error, then warning, then info. */
  function worstLevel(messages) {
    const levels = messages.map(function (message) {
      return message.level;
    });
    if (levels.indexOf('error') >= 0) return 'error';
    return levels.indexOf('warning') >= 0 ? 'warning' : 'info';
  }

  function domId(element) {
    return 'settings-field-' + element.id;
  }

  /** The label, the control, the help text and the messages of one field. */
  function field(ctx, element, control, labelled) {
    const label = el('label', { text: element.label, attrs: labelled ? { for: domId(element) } : {} });
    const head = el('div', { className: 'field-head' }, [label, effectTag(M.refreshLabel(element, ctx.actions))]);
    const help = element.help ? el('p', { text: element.help, className: 'muted' }) : null;
    // A field with messages gets a bar on its left side from the label to the last message,
    // so the person sees which field a message belongs to, also below a table with row lines.
    const messages = fieldMessages(ctx, element.id);
    const notes = messages.map(function (message) {
      return el('p', { text: message.text, className: 'note note-' + message.level });
    });
    const flag = messages.length > 0 ? ' field-flagged field-flagged-' + worstLevel(messages) : '';
    return el('div', { className: 'field' + flag }, [head, control, help].concat(notes));
  }

  function input(element, type, value) {
    const node = el('input', { attrs: { id: domId(element), type: type } });
    if (element.readOnly) node.disabled = true;
    if (type === 'checkbox') node.checked = value === true;
    else node.value = String(value);
    return node;
  }

  function optionNodes(options, current, blank) {
    const list = options.slice();
    const known = list.some(function (option) {
      return option.value === current;
    });
    if (blank && current === '') list.unshift({ value: '', label: 'Not set' });
    else if (!known && current !== '') list.unshift({ value: current, label: current });
    return list.map(function (option) {
      const node = el('option', { text: option.label || option.value, attrs: { value: option.value } });
      node.selected = option.value === current;
      return node;
    });
  }

  function select(id, options, current, blank, onChange, readOnly) {
    const node = el('select', { attrs: id ? { id: id } : {} }, optionNodes(options, current, blank));
    node.disabled = !!readOnly;
    node.addEventListener('change', function () {
      onChange(node.value);
    });
    return node;
  }

  function textField(ctx, element) {
    const node = input(element, 'text', ctx.state.draft[element.id]);
    if (element.maxLength) node.maxLength = element.maxLength;
    node.addEventListener('change', function () {
      ctx.changed(element, node.value);
    });
    return field(ctx, element, node, true);
  }

  function numberField(ctx, element) {
    const node = input(element, 'number', ctx.state.draft[element.id]);
    node.step = element.integer ? '1' : 'any';
    if (element.min !== undefined) node.min = String(element.min);
    if (element.max !== undefined) node.max = String(element.max);
    node.addEventListener('change', function () {
      const number = Number(node.value);
      if (node.value !== '' && isFinite(number)) ctx.changed(element, number);
      else node.value = String(ctx.state.draft[element.id]);
    });
    return field(ctx, element, node, true);
  }

  function toggleField(ctx, element) {
    const node = input(element, 'checkbox', ctx.state.draft[element.id]);
    node.addEventListener('change', function () {
      ctx.changed(element, node.checked);
    });
    return field(ctx, element, node, true);
  }

  function selectField(ctx, element) {
    const node = select(domId(element), element.options, ctx.state.draft[element.id], false, function (value) {
      ctx.changed(element, value);
    }, element.readOnly);
    return field(ctx, element, node, true);
  }

  function multiselectField(ctx, element) {
    const box = el('div', { className: 'checks', attrs: { role: 'group', 'aria-label': element.label } });
    element.options.forEach(function (option) {
      const node = el('input', { attrs: { type: 'checkbox' } });
      node.checked = ctx.state.draft[element.id].indexOf(option.value) >= 0;
      node.disabled = !!element.readOnly;
      node.addEventListener('change', function () {
        const chosen = ctx.state.draft[element.id].filter(function (value) {
          return value !== option.value;
        });
        ctx.changed(element, node.checked ? chosen.concat([option.value]) : chosen);
      });
      box.appendChild(el('label', { className: 'check' }, [node, el('span', { text: option.label || option.value })]));
    });
    return field(ctx, element, box, false);
  }

  function mappingRow(ctx, element, row) {
    const chosen = ctx.state.draft[element.id][row.key];
    const control = select(null, element.options.concat(row.extraOptions || []), chosen === undefined ? '' : chosen, chosen === undefined, function (value) {
      const current = ctx.state.draft[element.id];
      const next = {};
      Object.keys(current).forEach(function (key) {
        if (key !== row.key) next[key] = current[key];
      });
      if (value !== '') next[row.key] = value;
      ctx.changed(element, next);
    }, element.readOnly);
    control.setAttribute('aria-label', row.label);
    const now = row.effective === undefined ? '' : row.effective + (row.source ? ' (' + row.source + ')' : '');
    return el('tr', {}, [
      el('td', { text: row.label }),
      el('td', { text: now }),
      el('td', {}, [control, row.note ? el('p', { text: row.note, className: 'muted' }) : null]),
    ]);
  }

  function mappingField(ctx, element) {
    const head = el('tr', {}, [element.keyLabel, 'Now', element.valueLabel].map(function (text) {
      return el('th', { text: text, attrs: { scope: 'col' } });
    }));
    const body = element.rows.map(function (row) {
      return mappingRow(ctx, element, row);
    });
    const table = el('table', { className: 'inner-table' }, [el('thead', {}, [head]), el('tbody', {}, body)]);
    return field(ctx, element, el('div', { className: 'table-wrap' }, [table]), false);
  }

  function cell(ctx, element, column, rowIndex) {
    const row = ctx.state.draft[element.id][rowIndex];
    const set = function (value) {
      const rows = copy(ctx.state.draft[element.id]);
      rows[rowIndex][column.id] = value;
      ctx.changed(element, rows);
    };
    const label = column.label + ' ' + (rowIndex + 1);
    let node;
    if (column.kind === 'select') {
      node = select(null, column.options || [], String(row[column.id]), false, set, element.readOnly);
    } else {
      node = el('input', { attrs: { type: { text: 'text', number: 'number', toggle: 'checkbox' }[column.kind] } });
      node.disabled = !!element.readOnly;
      if (column.kind === 'toggle') node.checked = row[column.id] === true;
      else node.value = String(row[column.id]);
      node.addEventListener('change', function () {
        if (column.kind === 'toggle') set(node.checked);
        else if (column.kind === 'number') set(isFinite(Number(node.value)) && node.value !== '' ? Number(node.value) : 0);
        else set(node.value);
      });
    }
    node.setAttribute('aria-label', label);
    return el('td', {}, [node]);
  }

  function blankRow(element) {
    const row = {};
    element.columns.forEach(function (column) {
      const first = (column.options || [])[0];
      row[column.id] = { number: 0, toggle: false, select: first ? first.value : '' }[column.kind] ?? '';
    });
    return row;
  }

  /**
   * A table of rows. A cell edit puts a new list into the draft and does not draw the table again,
   * so "Add row" and "Remove" read the draft at the click and never the list of the last drawing.
   */
  function rowsField(ctx, element) {
    const rows = ctx.state.draft[element.id];
    const head = element.columns.map(function (column) {
      return el('th', { text: column.label, attrs: { scope: 'col' } });
    });
    const body = rows.map(function (row, index) {
      const remove = el('button', { text: 'Remove', className: 'small', attrs: { type: 'button', 'aria-label': 'Remove row ' + (index + 1) } });
      remove.disabled = !!element.readOnly;
      remove.addEventListener('click', function () {
        ctx.changed(element, ctx.state.draft[element.id].filter(function (_, at) {
          return at !== index;
        }));
        ctx.redraw();
      });
      const cells = element.columns.map(function (column) {
        return cell(ctx, element, column, index);
      });
      return el('tr', {}, cells.concat([el('td', {}, [remove])]));
    });
    const add = el('button', { text: 'Add row', className: 'small', attrs: { type: 'button' } });
    add.disabled = !!element.readOnly || rows.length >= element.maxRows;
    add.addEventListener('click', function () {
      ctx.changed(element, ctx.state.draft[element.id].concat([blankRow(element)]));
      ctx.redraw();
    });
    const table = el('table', { className: 'inner-table' }, [
      el('thead', {}, [el('tr', {}, head.concat([el('th', { text: 'Row', attrs: { scope: 'col' } })]))]),
      el('tbody', {}, body),
    ]);
    return field(ctx, element, el('div', { className: 'table-wrap' }, [table, add]), false);
  }

  function actionButton(ctx, element) {
    const decl = ctx.actions.filter(function (item) {
      return item.id === element.action;
    })[0];
    const button = el('button', { text: decl ? decl.label : element.action, attrs: { type: 'button' } });
    button.disabled = ctx.state.busy === true;
    button.addEventListener('click', function () {
      ctx.run(element.action);
    });
    return el('div', { className: 'field' }, [el('div', { className: 'actions' }, [button, effectTag(decl ? M.effectLabel(decl.effect) : '')])]);
  }

  function group(ctx, element) {
    const legend = el('legend', { text: element.title });
    const description = element.description ? el('p', { text: element.description, className: 'muted' }) : null;
    return el('fieldset', { className: 'group' }, [legend, description].concat(element.children.map(function (child) {
      return renderElement(ctx, child);
    })));
  }

  const RENDER = {
    group: group,
    text: textField,
    number: numberField,
    toggle: toggleField,
    select: selectField,
    multiselect: multiselectField,
    mapping: mappingField,
    rows: rowsField,
    info: function (ctx, element) {
      return el('p', { text: element.text, className: 'note note-' + element.level });
    },
    action: actionButton,
  };

  function renderElement(ctx, element) {
    const type = isObject(element) ? element.type : undefined;
    const renderer = Object.prototype.hasOwnProperty.call(RENDER, type) ? RENDER[type] : null;
    if (renderer === null) return el('p', { text: 'This field type is not supported: ' + String(type), className: 'note note-error' });
    return renderer(ctx, element);
  }

  AO.settingsFields = { render: renderElement, effectTag: effectTag };
})();
