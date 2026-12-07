/* HZ MED — Navegação multipágina R11
   Mantém os IDs internos de currentView e encaminha cada módulo para sua própria página. */
(function () {
  'use strict';
  var routes = Object.freeze({
    painel: '/index.html',
    banco: '/banco.html',
    'simulados-geral': '/simulados-geral.html',
    trilha: '/trilha.html',
    limbo: '/limbo.html',
    imersoes: '/banco-bqhz.html',
    aulas: '/imersao.html',
    evolucao: '/evolucao.html',
    cerebrohard: '/cerebro-hard.html',
    modohard: '/modo-hard.html',
    metricas: '/metricas.html',
    diagnostico: '/diagnostico.html',
    desafio: '/desafio-diario.html',
    flashcards: '/flashcards.html',
    biblioteca: '/biblioteca.html'
  });
  var path = String(window.location.pathname || '/');
  if (path.length > 1 && path.charAt(path.length - 1) === '/') path = path.slice(0, -1);
  if (path === '') path = '/';
  var current = 'painel';
  Object.keys(routes).some(function (key) {
    if (routes[key] === path || (path === '/' && key === 'painel')) {
      current = key;
      return true;
    }
    return false;
  });
  window.HZ_MED_ROUTES = routes;
  window.HZ_MED_PAGE = current;
})();
