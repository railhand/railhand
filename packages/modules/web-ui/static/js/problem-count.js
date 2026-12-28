// The logic of the top bar without the DOM (AC-1703.7). It sets window.AO.problemCount and window.AO.crashText.
// The tests of this file run it with node:vm in a context that has only `window: {}`.
(function () {
  'use strict';

  const AO = (window.AO = window.AO || {});

  /**
   * The number in the top bar: the open failure records, which are the rows of "Open only", and the failed module checks.
   * An open breaker has its own record and a process that crashed has already restarted, so both add nothing.
   */
  AO.problemCount = function (openFailures, status) {
    if (!status) return 0;
    return openFailures + status.moduleChecks.filter(function (item) {
      return !item.ok;
    }).length;
  };

  /** The text of the crash banner. `crash.time` is the time when the start found the crash, not the time of the crash. */
  AO.crashText = function (crash, formatTime) {
    const heartbeat = crash.heartbeat ? ' Last heartbeat: ' + formatTime(crash.heartbeat) + '.' : '';
    return 'The orchestrator stopped without a clean exit.' + heartbeat + ' Found: ' + formatTime(crash.time) + '.';
  };
})();
