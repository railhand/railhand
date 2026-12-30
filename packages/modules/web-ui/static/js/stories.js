// The "Stories" view.
(function () {
  'use strict';

  const AO = window.AO;
  const openKeys = {};

  /** The `data-focus` key of a button or link of a story. */
  function focusKey(story, name) {
    return 'story ' + story.key + ' ' + name;
  }

  function linksCell(story) {
    const cell = AO.el('td');
    const parts = [];
    if (story.specUrl) parts.push(AO.keyed(AO.link(story.specUrl, 'Spec'), focusKey(story, 'spec')));
    (story.pullRequestUrls || []).forEach(function (url, index) {
      parts.push(AO.keyed(AO.link(url, 'PR ' + (index + 1)), focusKey(story, 'pr ' + index)));
    });
    parts.forEach(function (node, index) {
      if (index > 0) cell.appendChild(document.createTextNode(' '));
      cell.appendChild(node);
    });
    return cell;
  }

  function actionButton(story, action, label, onDone) {
    const button = AO.el('button', {
      text: label,
      className: 'small',
      attrs: { type: 'button', 'data-focus': focusKey(story, action) },
      onClick: function (event) {
        event.stopPropagation();
        const place = button.getBoundingClientRect();
        // A disabled button loses the focus, so remember it and give it back after the action.
        const focused = document.activeElement === button ? focusKey(story, action) : null;
        button.disabled = true;
        AO.call('POST', '/api/issues/' + encodeURIComponent(story.key) + '/' + action)
          .then(function () {
            AO.toast(label + ' ' + story.key + ': done', false, place);
            return onDone().then(function () {
              AO.restoreFocus(focused);
            });
          })
          .catch(function (error) {
            button.disabled = false;
            AO.restoreFocus(focused);
            AO.toast(label + ' ' + story.key + ': ' + error.message, true, place);
          });
      },
    });
    return button;
  }

  function partsBox(story) {
    const box = AO.el('div', { className: 'detail-box' });
    if (story.report) box.appendChild(AO.el('pre', { text: story.report }));
    if (!story.parts || story.parts.length === 0) {
      box.appendChild(AO.el('span', { text: 'This story has no parts yet.', className: 'muted' }));
      return box;
    }
    story.parts.forEach(function (part) {
      const line = AO.el('div', { className: 'actions' }, [
        AO.el('strong', { text: 'Part ' + part.number }),
        AO.el('span', { text: part.title }),
        AO.chip(part.state),
        part.subTaskKey ? AO.el('span', { text: part.subTaskKey, className: 'muted' }) : null,
        part.pullRequestUrl ? AO.keyed(AO.link(part.pullRequestUrl, 'PR'), focusKey(story, 'part ' + part.number)) : null,
        part.blockReason ? AO.el('span', { text: part.blockReason, className: 'muted' }) : null,
      ]);
      box.appendChild(line);
    });
    return box;
  }

  function cells(story, onDone) {
    const key = story.url ? AO.keyed(AO.link(story.url, story.key), focusKey(story, 'link')) : AO.el('span', { text: story.key });
    const toggle = AO.el('button', {
      text: openKeys[story.key] ? 'Hide' : 'Details',
      className: 'small',
      attrs: { type: 'button', 'aria-expanded': openKeys[story.key] ? 'true' : 'false', 'data-focus': focusKey(story, 'details') },
      onClick: function () {
        openKeys[story.key] = !openKeys[story.key];
        AO.refresh();
      },
    });
    const queue = story.queue ? story.queue.position + ': ' + story.queue.reason : '';
    const failures = story.openFailures > 0 ? AO.el('span', { text: String(story.openFailures), className: 'badge' }) : null;
    return [
      AO.el('td', {}, [key, document.createTextNode(' '), toggle]),
      AO.el('td', { text: story.title }),
      AO.el('td', { text: story.owner }),
      AO.el('td', {}, [AO.chip(story.state)]),
      AO.el('td', { text: story.actsNext }),
      AO.el('td', { text: AO.formatTime(story.updated) }),
      linksCell(story),
      AO.el('td', { text: queue }),
      AO.el('td', { text: story.blockReason || '' }),
      AO.el('td', {}, [failures]),
      AO.el('td', {}, [
        AO.el('div', { className: 'actions' }, [
          actionButton(story, 'check', 'Check now', onDone),
          actionButton(story, 'cancel', 'Cancel', onDone),
          actionButton(story, 'resume', 'Resume', onDone),
        ]),
      ]),
    ];
  }

  /**
   * Shows the stories. `onDone` runs after a row action and returns a promise.
   * `note` is the reason of the server for an empty list, for example when no tracker user was found.
   */
  AO.renderStories = function (issues, onDone, note) {
    const body = document.getElementById('stories-body');
    AO.redrawKeepingFocus(function () {
      AO.clear(body);
      issues.forEach(function (story) {
        const row = AO.el('tr', { className: 'open-row' }, cells(story, onDone));
        body.appendChild(row);
        if (openKeys[story.key]) {
          const detail = AO.el('td', { attrs: { colspan: 11 } }, [partsBox(story)]);
          body.appendChild(AO.el('tr', { className: 'detail' }, [detail]));
        }
      });
    });
    const empty = document.getElementById('stories-empty');
    empty.textContent = note || 'No stories to show.';
    empty.hidden = issues.length > 0;
  };
})();
