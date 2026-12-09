// The logic of the "Settings" view without the DOM (AC-1706.12). It sets window.AO.settingsModel.
// The tests of this file run it with node:vm in a context that has only `window: {}`.
(function () {
  'use strict';

  const AO = (window.AO = window.AO || {});
  const FORMAT = 1;
  const FIELD_TYPES = ['text', 'number', 'toggle', 'select', 'multiselect', 'mapping', 'rows'];
  const TYPES = ['group', 'info', 'action'].concat(FIELD_TYPES);
  const DISCARD_QUESTION = 'Discard your changes in this section?';
  const CONFLICT_TEXT = 'The file changed after you opened this section. Open the section again.';

  function isObject(value) {
    return typeof value === 'object' && value !== null;
  }

  /** Calls `visit` for each element, also inside groups. */
  function walk(elements, visit) {
    (elements || []).forEach(function (element) {
      visit(element);
      if (isObject(element) && element.type === 'group') walk(element.children, visit);
    });
  }

  /** A copy of a plain value (strings, numbers, booleans, lists and objects). */
  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function same(a, b) {
    if (!isObject(a) || !isObject(b)) return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every(function (key) {
      return Object.prototype.hasOwnProperty.call(b, key) && same(a[key], b[key]);
    });
  }

  /** The text of the format card, or '' when the page can show the view. */
  function formatText(view) {
    if (view && view.format === FORMAT) return '';
    return 'This section uses format ' + String(view && view.format) + '. This web page shows only format ' + FORMAT;
  }

  /** The element types of a view that the page does not know, each once, in the order of the view. */
  function unsupportedTypes(view) {
    const found = [];
    walk(view && view.elements, function (element) {
      const type = isObject(element) ? String(element.type) : String(element);
      if (TYPES.indexOf(type) < 0 && found.indexOf(type) < 0) found.push(type);
    });
    return found;
  }

  /** The draft of a view: the value of each field by the ID of the element (D-77). The draft is a copy. */
  function draftFromView(view) {
    const draft = {};
    walk(view && view.elements, function (element) {
      if (isObject(element) && FIELD_TYPES.indexOf(element.type) >= 0) draft[element.id] = copy(element.value);
    });
    return draft;
  }

  function hasChanges(view, draft) {
    return !same(draftFromView(view), draft);
  }

  /** Generate needs a view of format 1 with known types. Save needs that and a target that allows it. */
  function buttonState(view, target) {
    const generate = formatText(view) === '' && unsupportedTypes(view).length === 0;
    const save = generate && !!target && !!target.save && target.save.available === true;
    return { generate: generate, save: save };
  }

  /** The label of an effect, for example "Reads Jira". Empty when the effect reads nothing outside. */
  function effectLabel(effect) {
    return effect && effect.kind === 'reads-external' ? String(effect.label) : '';
  }

  /** The label of the action that a field runs when it changes. */
  function refreshLabel(field, actions) {
    if (!field || !field.refresh) return '';
    const action = (actions || []).filter(function (item) {
      return item.id === field.refresh;
    })[0];
    return action ? effectLabel(action.effect) : '';
  }

  function needsDiscardQuestion(action, view, draft) {
    return !!action && action.discardsDraft === true && hasChanges(view, draft);
  }

  /**
   * After a reopen: the fields with `refresh` that the person had set (for example the scope) and that the file view shows with another
   * value. It gives the new draft with these values set back and the refresh action of the first such field, or null when none differs.
   */
  function restoreRefresh(oldView, oldDraft, newView, newDraft) {
    const known = {};
    walk(newView && newView.elements, function (element) {
      if (isObject(element) && FIELD_TYPES.indexOf(element.type) >= 0) known[element.id] = true;
    });
    const draft = copy(newDraft);
    let action = '';
    walk(oldView && oldView.elements, function (element) {
      if (!isObject(element) || !element.refresh || known[element.id] !== true) return;
      if (!Object.prototype.hasOwnProperty.call(oldDraft, element.id) || same(oldDraft[element.id], newDraft[element.id])) return;
      draft[element.id] = copy(oldDraft[element.id]);
      if (action === '') action = element.refresh;
    });
    return action === '' ? null : { draft: draft, action: action };
  }

  function saveQuestion(file) {
    return 'Write these blocks to ' + file + '? Comments inside a replaced block may be lost.';
  }

  AO.settingsModel = {
    FORMAT: FORMAT,
    TYPES: TYPES,
    DISCARD_QUESTION: DISCARD_QUESTION,
    CONFLICT_TEXT: CONFLICT_TEXT,
    formatText: formatText,
    unsupportedTypes: unsupportedTypes,
    draftFromView: draftFromView,
    hasChanges: hasChanges,
    buttonState: buttonState,
    effectLabel: effectLabel,
    refreshLabel: refreshLabel,
    needsDiscardQuestion: needsDiscardQuestion,
    saveQuestion: saveQuestion,
    restoreRefresh: restoreRefresh,
  };
})();
