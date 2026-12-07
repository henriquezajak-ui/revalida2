/* HZ MED Runtime — lightweight cooperative scheduler and local error diagnostics.
   No network calls, no UI changes, and no changes to study data. */
(function (global) {
  'use strict';
  if (global.HZRuntime && global.HZRuntime.version === '20261207-r10') return;

  var recentErrors = [];
  var MAX_ERRORS = 12;

  function safeText(value, max) {
    try { return String(value == null ? '' : value).slice(0, max || 1200); }
    catch (_) { return '[erro não serializável]'; }
  }

  function recordError(kind, message, source, line, column, stack) {
    var item = {
      at: new Date().toISOString(),
      kind: safeText(kind, 40),
      message: safeText(message, 1200),
      source: safeText(source, 500),
      line: Number(line) || 0,
      column: Number(column) || 0,
      stack: safeText(stack, 2400)
    };
    recentErrors.push(item);
    if (recentErrors.length > MAX_ERRORS) recentErrors.shift();
    try { global.__HZ_RUNTIME_LAST_ERRORS__ = recentErrors.slice(); } catch (_) {}
    try {
      global.dispatchEvent(new CustomEvent('hz-runtime-error', { detail: item }));
    } catch (_) {}
  }

  function yieldToMainThread() {
    return new Promise(function (resolve) {
      global.setTimeout(resolve, 0);
    });
  }

  function getRecentErrors() {
    return recentErrors.slice();
  }

  global.addEventListener('error', function (event) {
    if (!event) return;
    recordError('error', event.message || event.error || 'Erro de execução', event.filename, event.lineno, event.colno, event.error && event.error.stack);
  });

  global.addEventListener('unhandledrejection', function (event) {
    var reason = event && event.reason;
    recordError('unhandledrejection', reason && (reason.message || reason) || 'Promise rejeitada sem tratamento', '', 0, 0, reason && reason.stack);
  });

  global.HZRuntime = Object.freeze({
    version: '20261207-r10',
    yieldToMainThread: yieldToMainThread,
    getRecentErrors: getRecentErrors
  });
})(window);
