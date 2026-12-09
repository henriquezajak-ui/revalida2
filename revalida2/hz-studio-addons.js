/* ============================================================================
   HZ MED — Studio Add-ons (v20261209-r1)
   1. Tela de Sincronização Pós-Login com Mascote 3D (HZ MED)
   2. Visual Moderno Glassmórfico no Modal "Configurar Plano" + Mascote no Progresso
   3. Botão "Estudo Ativo" entre "Desta Aula" e "Todas as Aulas" no Player de Vídeo,
      abrindo janela flutuante estilo Word (temas, cores, sublinhado, listas,
      tabelas, colar/inserir imagens) que salva direto na Biblioteca de Resumos
      (sem salvar na aula) e sincroniza com o cache local e servidor.
   ============================================================================ */
(function () {
  'use strict';
  if (window.__HZ_STUDIO_ADDONS_LOADED__) return;
  window.__HZ_STUDIO_ADDONS_LOADED__ = true;

  const MASCOT_SRC = './hz-mascote.png?v=1';
  const MASCOT_FALLBACK_SVG =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 240" fill="none">' +
        '<defs>' +
          '<radialGradient id="g" cx="50%" cy="40%" r="55%"><stop offset="0%" stop-color="#c084fc" stop-opacity=".45"/><stop offset="100%" stop-color="#080817" stop-opacity="0"/></radialGradient>' +
          '<linearGradient id="bodyG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="100%" stop-color="#cbd5e1"/></linearGradient>' +
          '<linearGradient id="purpG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#a855f7"/><stop offset="100%" stop-color="#6d28d9"/></linearGradient>' +
        '</defs>' +
        '<circle cx="110" cy="115" r="95" fill="url(#g)"/>' +
        '<rect x="64" y="132" width="92" height="72" rx="22" fill="url(#bodyG)" stroke="#94a3b8" stroke-width="2"/>' +
        '<path d="M84 134h52v66H84z" fill="url(#purpG)"/>' +
        '<circle cx="110" cy="164" r="16" fill="#0f172a" stroke="#c084fc" stroke-width="2.5"/>' +
        '<text x="110" y="169" text-anchor="middle" fill="#e9d5ff" font-family="Inter,sans-serif" font-weight="900" font-size="13">HZ</text>' +
        '<rect x="52" y="28" width="116" height="94" rx="34" fill="url(#bodyG)" stroke="#94a3b8" stroke-width="2"/>' +
        '<rect x="86" y="24" width="48" height="14" rx="7" fill="url(#purpG)"/>' +
        '<rect x="66" y="46" width="88" height="54" rx="20" fill="#0b0e18"/>' +
        '<circle cx="90" cy="70" r="10" fill="#c084fc"/><circle cx="92" cy="68" r="4" fill="#fff"/>' +
        '<circle cx="130" cy="70" r="10" fill="#c084fc"/><circle cx="132" cy="68" r="4" fill="#fff"/>' +
        '<path d="M102 82q8 7 16 0" stroke="#e879f9" stroke-width="3" stroke-linecap="round"/>' +
        '<rect x="42" y="54" width="10" height="36" rx="5" fill="#9333ea"/>' +
        '<rect x="168" y="54" width="10" height="36" rx="5" fill="#9333ea"/>' +
      '</svg>'
    );

  function bindMascotFallback(imgEl) {
    if (!imgEl) return;
    imgEl.onerror = function () {
      if (imgEl.dataset.fallbackApplied) return;
      imgEl.dataset.fallbackApplied = '1';
      imgEl.src = MASCOT_FALLBACK_SVG;
    };
  }

  /* ==========================================================================
     0. INJEÇÃO DE ESTILOS ESCOPADOS (NÃO AFETA O RESTANTE DO SITE)
     ========================================================================== */
  const styleTag = document.createElement('style');
  styleTag.id = 'hz-studio-addons-css';
  styleTag.textContent = `
    @keyframes hzAddFloat {
      0%, 100% { transform: translate3d(0, 0px, 0); }
      50% { transform: translate3d(0, -9px, 0); }
    }
    @keyframes hzAddPulseGlow {
      0%, 100% { box-shadow: 0 0 18px rgba(168, 85, 247, 0.28); }
      50% { box-shadow: 0 0 30px rgba(192, 132, 252, 0.52); }
    }
    @keyframes hzAddShimmer {
      0% { background-position: 0% 50%; }
      100% { background-position: 200% 50%; }
    }
    @keyframes hzAddEcgDash {
      to { stroke-dashoffset: -120; }
    }

    /* ---------- 1. TELA PÓS-LOGIN COM MASCOTE 3D ---------- */
    #hz-sync-splash {
      position: fixed;
      inset: 0;
      z-index: 295000;
      display: none;
      align-items: center;
      justify-content: center;
      padding: max(18px, env(safe-area-inset-top, 0px)) 16px max(18px, env(safe-area-inset-bottom, 0px));
      background:
        radial-gradient(circle at 22% 24%, rgba(147, 51, 234, 0.22), transparent 52%),
        radial-gradient(circle at 82% 76%, rgba(79, 70, 229, 0.16), transparent 50%),
        #080817;
      color: #f8fafc;
      font-family: 'Inter', sans-serif;
      opacity: 0;
      transition: opacity 0.38s ease;
      overflow-y: auto;
    }
    #hz-sync-splash.is-open {
      display: flex;
      opacity: 1;
    }
    .hz-splash-bg-grid {
      position: absolute;
      inset: 0;
      pointer-events: none;
      background-image:
        linear-gradient(rgba(168, 85, 247, 0.045) 1px, transparent 1px),
        linear-gradient(90deg, rgba(168, 85, 247, 0.045) 1px, transparent 1px);
      background-size: 38px 38px;
      mask-image: radial-gradient(circle at center, black 45%, transparent 90%);
      -webkit-mask-image: radial-gradient(circle at center, black 45%, transparent 90%);
    }
    .hz-splash-container {
      position: relative;
      z-index: 2;
      width: 100%;
      max-width: 880px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 20px;
    }
    .hz-splash-brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .hz-splash-brand-logo {
      display: inline-flex;
      align-items: center;
      font-weight: 900;
      font-size: 26px;
      letter-spacing: -0.03em;
      line-height: 1;
    }
    .hz-splash-main-grid {
      width: 100%;
      display: grid;
      grid-template-columns: 1fr;
      gap: 18px;
      align-items: center;
    }
    @media (min-width: 768px) {
      .hz-splash-main-grid {
        grid-template-columns: 270px minmax(0, 1fr);
        gap: 28px;
      }
    }
    .hz-splash-mascot-col {
      position: relative;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .hz-splash-mascot-img {
      width: 170px;
      height: auto;
      object-fit: contain;
      animation: hzAddFloat 3.2s ease-in-out infinite;
      filter: drop-shadow(0 18px 34px rgba(147, 51, 234, 0.45));
      will-change: transform;
      position: relative;
      z-index: 2;
    }
    @media (min-width: 768px) {
      .hz-splash-mascot-img { width: 245px; }
    }
    .hz-splash-holo-ring {
      width: 170px;
      height: 28px;
      margin-top: -12px;
      border-radius: 999px;
      border: 1.5px solid rgba(192, 132, 252, 0.45);
      background: radial-gradient(ellipse at center, rgba(168, 85, 247, 0.28), transparent 72%);
      box-shadow: 0 0 24px rgba(168, 85, 247, 0.35);
    }
    .hz-splash-card {
      background: linear-gradient(155deg, rgba(22, 25, 44, 0.94) 0%, rgba(13, 15, 28, 0.97) 100%);
      border: 1px solid rgba(168, 85, 247, 0.35);
      border-radius: 24px;
      padding: 22px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    }
    @media (min-width: 640px) {
      .hz-splash-card { padding: 26px 28px; }
    }
    .hz-splash-track {
      width: 100%;
      height: 14px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(168, 85, 247, 0.25);
      overflow: hidden;
      margin: 14px 0 18px;
      position: relative;
    }
    .hz-splash-fill {
      height: 100%;
      width: 15%;
      border-radius: 999px;
      background: linear-gradient(90deg, #6d28d9, #a855f7, #e879f9, #9333ea);
      background-size: 200% 100%;
      animation: hzAddShimmer 2.2s linear infinite;
      box-shadow: 0 0 16px rgba(192, 132, 252, 0.65);
      transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1);
    }
    .hz-splash-steps {
      list-style: none;
      margin: 0 0 16px;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 9px;
      font-size: 13.5px;
      color: #94a3b8;
    }
    .hz-splash-steps li {
      display: flex;
      align-items: center;
      gap: 9px;
      transition: color 0.2s ease;
    }
    .hz-splash-steps li.is-done { color: #6ee7b7; }
    .hz-splash-steps li.is-active { color: #f8fafc; font-weight: 600; }

    /* ---------- 2. PAINEL "CONFIGURAR PLANO" MODERNO E BONITO ---------- */
    .hz-plan-modal-modern {
      background: linear-gradient(165deg, #121422 0%, #0c0e18 100%) !important;
      border: 1px solid rgba(168, 85, 247, 0.3) !important;
      box-shadow: 0 28px 90px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.04) !important;
      border-radius: 26px !important;
      position: relative;
      overflow: hidden;
    }
    .hz-plan-modal-modern::before {
      content: '';
      position: absolute;
      top: 0;
      left: 12%;
      right: 12%;
      height: 1.5px;
      background: linear-gradient(90deg, transparent, rgba(192, 132, 252, 0.75), transparent);
      pointer-events: none;
    }
    .hz-plan-modal-modern .hz-plan-card-modern {
      background: linear-gradient(150deg, rgba(25, 28, 46, 0.92) 0%, rgba(16, 18, 31, 0.96) 100%) !important;
      border: 1px solid rgba(255, 255, 255, 0.085) !important;
      border-radius: 20px !important;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.05) !important;
      transition: border-color 0.18s ease, transform 0.18s ease;
    }
    .hz-plan-modal-modern .hz-plan-card-modern:hover {
      border-color: rgba(168, 85, 247, 0.36) !important;
    }
    .hz-plan-modal-modern .hz-plan-card-hero {
      background:
        radial-gradient(circle at 14% 50%, rgba(147, 51, 234, 0.26), transparent 55%),
        linear-gradient(145deg, rgba(36, 24, 58, 0.95) 0%, rgba(19, 17, 34, 0.98) 100%) !important;
      border: 1px solid rgba(168, 85, 247, 0.45) !important;
      box-shadow: 0 12px 32px rgba(88, 28, 135, 0.28), inset 0 1px 0 rgba(216, 180, 254, 0.16) !important;
    }
    .hz-plan-modal-modern .hz-plan-card-total {
      background:
        radial-gradient(circle at 92% 20%, rgba(99, 102, 241, 0.18), transparent 55%),
        linear-gradient(150deg, rgba(24, 27, 45, 0.96) 0%, rgba(15, 17, 29, 0.98) 100%) !important;
      border: 1px solid rgba(129, 140, 248, 0.26) !important;
    }
    .hz-plan-mascot-slot {
      width: 66px;
      height: 76px;
      object-fit: contain;
      flex-shrink: 0;
      animation: hzAddFloat 3s ease-in-out infinite;
      filter: drop-shadow(0 8px 18px rgba(168, 85, 247, 0.45));
      will-change: transform;
    }
    @media (min-width: 640px) {
      .hz-plan-mascot-slot { width: 76px; height: 86px; }
    }
    .hz-plan-sync-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.01em;
      background: rgba(147, 51, 234, 0.24);
      border: 1px solid rgba(192, 132, 252, 0.45);
      color: #e9d5ff;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .hz-plan-sync-pill.is-done {
      background: rgba(16, 185, 129, 0.2);
      border-color: rgba(52, 211, 153, 0.48);
      color: #a7f3d0;
    }
    .hz-plan-modal-modern input[type="date"],
    .hz-plan-modal-modern input[type="number"],
    .hz-plan-modal-modern input[type="text"],
    .hz-plan-modal-modern select {
      background-color: rgba(11, 13, 23, 0.85) !important;
      border-color: rgba(168, 85, 247, 0.28) !important;
      border-radius: 12px !important;
    }
    .hz-plan-modal-modern input:focus,
    .hz-plan-modal-modern select:focus {
      border-color: #a855f7 !important;
      box-shadow: 0 0 0 2px rgba(168, 85, 247, 0.22) !important;
    }

    /* ---------- 3. BOTÃO "ESTUDO ATIVO" NA BARRA DO PLAYER ---------- */
    .hz-vp-tab-estudo-ativo {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: #d8b4fe !important;
      font-weight: 700 !important;
      position: relative;
      transition: color 0.16s ease, background-color 0.16s ease;
    }
    .hz-vp-tab-estudo-ativo:hover {
      color: #ffffff !important;
      background: rgba(168, 85, 247, 0.14);
    }
    .hz-vp-tab-estudo-ativo.is-open {
      color: #ffffff !important;
      border-bottom: 2px solid #c084fc !important;
      background: rgba(168, 85, 247, 0.18);
    }

    /* ---------- 4. JANELA FLUTUANTE ESTILO WORD (ESTUDO ATIVO) ---------- */
    #hz-estudo-ativo-modal {
      position: fixed;
      z-index: 290000;
      top: max(18px, calc(env(safe-area-inset-top, 0px) + 12px));
      right: max(16px, calc(env(safe-area-inset-right, 0px) + 12px));
      width: min(760px, calc(100vw - 24px));
      height: min(84dvh, 760px);
      display: none;
      flex-direction: column;
      border-radius: 22px;
      background: #111322;
      border: 1px solid rgba(168, 85, 247, 0.42);
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.06);
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
    }
    #hz-estudo-ativo-modal.is-open {
      display: flex;
    }
    #hz-estudo-ativo-modal.is-minimized {
      width: auto !important;
      height: auto !important;
      top: auto !important;
      left: auto !important;
      right: max(16px, env(safe-area-inset-right, 0px)) !important;
      bottom: max(18px, env(safe-area-inset-bottom, 0px)) !important;
      border-radius: 999px;
      animation: hzAddPulseGlow 2.4s ease-in-out infinite;
    }
    #hz-estudo-ativo-modal.is-minimized .hz-ea-body,
    #hz-estudo-ativo-modal.is-minimized .hz-ea-meta,
    #hz-estudo-ativo-modal.is-minimized .hz-ea-toolbar,
    #hz-estudo-ativo-modal.is-minimized .hz-ea-footer,
    #hz-estudo-ativo-modal.is-minimized .hz-ea-header-full {
      display: none !important;
    }
    #hz-estudo-ativo-modal .hz-ea-mini-pill {
      display: none;
      align-items: center;
      gap: 10px;
      padding: 10px 16px;
      background: linear-gradient(135deg, #6d28d9, #9333ea);
      color: #fff;
      font-weight: 700;
      font-size: 13px;
      cursor: pointer;
    }
    #hz-estudo-ativo-modal.is-minimized .hz-ea-mini-pill {
      display: flex;
    }
    @media (max-width: 639px) {
      #hz-estudo-ativo-modal:not(.is-minimized) {
        top: max(6px, env(safe-area-inset-top, 0px)) !important;
        left: 6px !important;
        right: 6px !important;
        width: calc(100vw - 12px) !important;
        height: calc(100dvh - 12px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)) !important;
        border-radius: 18px;
      }
    }
    .hz-ea-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 11px 16px;
      background: linear-gradient(135deg, #1b1530 0%, #141729 100%);
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      cursor: move;
      user-select: none;
      flex-shrink: 0;
    }
    .hz-ea-meta {
      padding: 10px 14px;
      background: #141728;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: grid;
      grid-template-columns: 1fr;
      gap: 8px;
      flex-shrink: 0;
    }
    @media (min-width: 640px) {
      .hz-ea-meta {
        grid-template-columns: minmax(0, 1.45fr) minmax(0, 0.85fr) auto;
        align-items: center;
      }
    }
    .hz-ea-input {
      width: 100%;
      padding: 7px 11px;
      border-radius: 10px;
      background: #0d101c;
      border: 1px solid rgba(168, 85, 247, 0.34);
      color: #f8fafc;
      font-size: 13.5px;
      font-weight: 600;
      outline: none;
    }
    .hz-ea-input:focus {
      border-color: #c084fc;
      box-shadow: 0 0 0 2px rgba(192, 132, 252, 0.22);
    }
    .hz-ea-toolbar {
      padding: 7px 10px;
      background: #181c30;
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
      position: relative;
    }
    .hz-ea-tool-group {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding-right: 6px;
      margin-right: 4px;
      border-right: 1px solid rgba(255, 255, 255, 0.1);
    }
    .hz-ea-tool-group:last-child {
      border-right: 0;
      padding-right: 0;
      margin-right: 0;
    }
    .hz-ea-btn {
      min-width: 30px;
      height: 30px;
      padding: 0 7px;
      border-radius: 7px;
      border: 1px solid transparent;
      background: transparent;
      color: #e2e8f0;
      font-size: 12.5px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
    }
    .hz-ea-btn:hover {
      background: rgba(168, 85, 247, 0.2);
      border-color: rgba(168, 85, 247, 0.38);
      color: #ffffff;
    }
    .hz-ea-select {
      height: 30px;
      padding: 0 7px;
      border-radius: 7px;
      background: #0f1220;
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #f1f5f9;
      font-size: 12px;
      font-weight: 600;
      outline: none;
      cursor: pointer;
    }
    .hz-ea-popover {
      position: absolute;
      top: calc(100% + 4px);
      left: 10px;
      z-index: 30;
      background: #171a2e;
      border: 1px solid rgba(168, 85, 247, 0.45);
      border-radius: 14px;
      padding: 10px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.75);
      display: none;
    }
    .hz-ea-popover.is-open {
      display: block;
    }
    .hz-ea-body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      padding: 14px;
      background: #0c0e18;
      -webkit-overflow-scrolling: touch;
    }
    .hz-ea-paper {
      min-height: 100%;
      max-width: 100%;
      margin: 0 auto;
      padding: 20px 22px;
      border-radius: 14px;
      background: #ffffff;
      color: #1f2937;
      font-family: 'Inter', sans-serif;
      font-size: 15px;
      line-height: 1.65;
      box-shadow: 0 8px 30px rgba(0, 0, 0, 0.4);
      outline: none;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .hz-ea-paper.is-dark-paper {
      background: #16192b;
      color: #f1f5f9;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .hz-ea-paper:empty::before {
      content: attr(data-placeholder);
      color: #9ca3af;
      pointer-events: none;
      display: block;
    }
    .hz-ea-paper h1 { font-size: 22px; font-weight: 800; margin: 12px 0 6px; line-height: 1.3; }
    .hz-ea-paper h2 { font-size: 18px; font-weight: 800; margin: 12px 0 6px; line-height: 1.35; }
    .hz-ea-paper h3 { font-size: 16px; font-weight: 700; margin: 10px 0 4px; line-height: 1.35; }
    .hz-ea-paper p { margin: 0 0 8px; }
    .hz-ea-paper ul { list-style-type: disc; padding-left: 1.4rem; margin: 6px 0 10px; }
    .hz-ea-paper ol { list-style-type: decimal; padding-left: 1.4rem; margin: 6px 0 10px; }
    .hz-ea-paper li { margin: 3px 0; }
    .hz-ea-paper table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0;
      font-size: 13.5px;
    }
    .hz-ea-paper th,
    .hz-ea-paper td {
      border: 1px solid #cbd5e1;
      padding: 8px 10px;
      text-align: left;
      vertical-align: top;
      min-width: 60px;
    }
    .hz-ea-paper th {
      background: #ede9fe;
      color: #4c1d95;
      font-weight: 700;
    }
    .hz-ea-paper.is-dark-paper th {
      background: rgba(139, 92, 246, 0.24);
      color: #e9d5ff;
      border-color: rgba(168, 85, 247, 0.35);
    }
    .hz-ea-paper.is-dark-paper td {
      border-color: rgba(255, 255, 255, 0.16);
    }
    .hz-ea-paper img {
      max-width: 100%;
      height: auto;
      border-radius: 10px;
      margin: 10px auto;
      display: block;
      cursor: pointer;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.16);
    }
    .hz-ea-paper img.hz-ea-img-selected {
      outline: 3px solid #9333ea;
      outline-offset: 2px;
    }
    .hz-ea-footer {
      padding: 10px 16px;
      background: #141728;
      border-top: 1px solid rgba(255, 255, 255, 0.09);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      flex-shrink: 0;
    }
    .hz-ea-save-btn {
      padding: 9px 18px;
      border-radius: 12px;
      border: 0;
      background: linear-gradient(135deg, #7c3aed 0%, #9333ea 55%, #c026d3 100%);
      color: #ffffff;
      font-size: 13.5px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      cursor: pointer;
      box-shadow: 0 8px 22px rgba(147, 51, 234, 0.42);
      transition: transform 0.14s ease, filter 0.14s ease;
    }
    .hz-ea-save-btn:hover {
      filter: brightness(1.08);
      transform: translateY(-1px);
    }
    .hz-ea-save-btn:disabled {
      opacity: 0.6;
      cursor: wait;
    }
    #hz-ea-toast {
      position: fixed;
      bottom: max(22px, env(safe-area-inset-bottom, 0px));
      left: 50%;
      transform: translateX(-50%) translateY(20px);
      z-index: 310000;
      padding: 11px 18px;
      border-radius: 14px;
      background: linear-gradient(135deg, #065f46, #059669);
      border: 1px solid rgba(110, 231, 183, 0.55);
      color: #ffffff;
      font-family: 'Inter', sans-serif;
      font-size: 13.5px;
      font-weight: 700;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.25s ease, transform 0.25s ease;
    }
    #hz-ea-toast.is-visible {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  `;
  document.head.appendChild(styleTag);

  function showToast(msg, isError) {
    let t = document.getElementById('hz-ea-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'hz-ea-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.background = isError
      ? 'linear-gradient(135deg, #991b1b, #dc2626)'
      : 'linear-gradient(135deg, #065f46, #059669)';
    t.style.borderColor = isError ? 'rgba(252,165,165,0.55)' : 'rgba(110,231,183,0.55)';
    t.classList.add('is-visible');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('is-visible'), 3600);
  }

  /* ==========================================================================
     1. TELA PÓS-LOGIN COM MASCOTE 3D (#hz-sync-splash)
     ========================================================================== */
  const splashEl = document.createElement('div');
  splashEl.id = 'hz-sync-splash';
  splashEl.setAttribute('role', 'dialog');
  splashEl.setAttribute('aria-live', 'polite');
  splashEl.setAttribute('aria-label', 'Sincronizando dados HZ MED');
  splashEl.innerHTML = `
    <div class="hz-splash-bg-grid"></div>
    <div class="hz-splash-container">
      <div class="hz-splash-brand">
        <div class="hz-splash-brand-logo">
          <span style="color:#ffffff">H</span><span style="color:#a855f7;margin-left:1px">Z</span>
          <span style="color:#c084fc;margin-left:8px;font-weight:800">MED</span>
        </div>
        <span style="font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#94a3b8;padding:4px 10px;border-radius:999px;border:1px solid rgba(168,85,247,.32);background:rgba(168,85,247,.12)">
          Banco de Questões
        </span>
      </div>

      <div class="hz-splash-main-grid">
        <div class="hz-splash-mascot-col">
          <img id="hz-splash-mascot-img" src="${MASCOT_SRC}" alt="Mascote 3D HZ MED" class="hz-splash-mascot-img" />
          <div class="hz-splash-holo-ring"></div>
        </div>

        <div class="hz-splash-card">
          <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
            <div>
              <h2 style="margin:0;font-size:21px;font-weight:800;color:#ffffff;letter-spacing:-0.01em;">
                Sincronizando seus dados...
              </h2>
              <p id="hz-splash-sub" style="margin:5px 0 0;font-size:13.5px;color:#94a3b8;line-height:1.45;">
                Preparando seu ambiente de estudos para um acesso rápido e fluido
              </p>
            </div>
            <span id="hz-splash-pct" style="padding:5px 12px;border-radius:12px;background:linear-gradient(135deg,rgba(147,51,234,.34),rgba(192,132,252,.22));border:1px solid rgba(192,132,252,.5);font-size:14px;font-weight:800;color:#f3e8ff;flex-shrink:0;">
              18%
            </span>
          </div>

          <div class="hz-splash-track">
            <div id="hz-splash-fill" class="hz-splash-fill" style="width:18%;"></div>
          </div>

          <ul class="hz-splash-steps">
            <li id="hz-sp-step-1" class="is-done"><span>✓</span><span>Conectando ao banco de questões</span></li>
            <li id="hz-sp-step-2" class="is-active"><span>↻</span><span id="hz-sp-step-2-txt">Carregando provas, cronograma e flashcards...</span></li>
            <li id="hz-sp-step-3"><span>•</span><span>Sincronizando seu progresso (Revalida/ENAMED)</span></li>
            <li id="hz-sp-step-4"><span>•</span><span>Otimizando interface e simulados</span></li>
          </ul>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:10px;border-top:1px solid rgba(255,255,255,.07);">
            <span style="font-size:12.5px;color:#cbd5e1;">Pronto em instantes para você decolar nos estudos!</span>
            <button type="button" id="hz-splash-skip-btn" style="padding:7px 14px;border-radius:10px;border:1px solid rgba(168,85,247,.38);background:rgba(168,85,247,.16);color:#e9d5ff;font-size:12px;font-weight:700;cursor:pointer;">
              Navegar enquanto carrega →
            </button>
          </div>
        </div>
      </div>

      <div style="font-size:12px;color:#64748b;display:flex;align-items:center;gap:6px;">
        <span style="color:#a855f7;">∿</span> HZ MED — Sua jornada até a aprovação
      </div>
    </div>
  `;
  document.body.appendChild(splashEl);
  bindMascotFallback(document.getElementById('hz-splash-mascot-img'));

  let splashDismissed = false;
  let splashActive = false;
  let splashSimTimer = null;
  let splashSafetyTimer = null;
  let currentSplashPct = 0;

  function setSplashProgress(pct, detailText) {
    const safe = Math.max(5, Math.min(100, Math.round(Number(pct) || 0)));
    if (safe < currentSplashPct && safe < 100) return;
    currentSplashPct = safe;

    const fill = document.getElementById('hz-splash-fill');
    const pctEl = document.getElementById('hz-splash-pct');
    const subEl = document.getElementById('hz-splash-sub');
    const s2 = document.getElementById('hz-sp-step-2');
    const s2Txt = document.getElementById('hz-sp-step-2-txt');
    const s3 = document.getElementById('hz-sp-step-3');
    const s4 = document.getElementById('hz-sp-step-4');

    if (fill) fill.style.width = safe + '%';
    if (pctEl) pctEl.textContent = safe + '%';
    if (detailText && subEl) subEl.textContent = detailText;
    if (detailText && s2Txt) s2Txt.textContent = detailText;

    if (safe >= 65 && s2 && s3) {
      s2.className = 'is-done';
      s2.firstElementChild.textContent = '✓';
      s3.className = 'is-active';
      s3.firstElementChild.textContent = '↻';
    }
    if (safe >= 88 && s3 && s4) {
      s3.className = 'is-done';
      s3.firstElementChild.textContent = '✓';
      s4.className = 'is-active';
      s4.firstElementChild.textContent = '↻';
    }
    if (safe >= 100) {
      if (s4) {
        s4.className = 'is-done';
        s4.firstElementChild.textContent = '✓';
      }
      clearInterval(splashSimTimer);
      setTimeout(hideSplash, 480);
    }
  }

  function showSplash(initialDetail) {
    if (splashDismissed || splashActive) return;
    splashActive = true;
    currentSplashPct = 0;
    splashEl.classList.add('is-open');
    setSplashProgress(18, initialDetail || 'Preparando seu ambiente de estudos para um acesso rápido e fluido');

    clearInterval(splashSimTimer);
    splashSimTimer = setInterval(() => {
      if (!splashActive) return clearInterval(splashSimTimer);
      // Avança suavemente até 92% caso o banco já esteja em cache e não emita texto de progresso
      if (currentSplashPct < 92) {
        setSplashProgress(currentSplashPct + 14);
      } else {
        setSplashProgress(100, 'Ambiente sincronizado e pronto!');
      }
    }, 340);

    clearTimeout(splashSafetyTimer);
    splashSafetyTimer = setTimeout(hideSplash, 14000);
  }

  function hideSplash() {
    splashActive = false;
    splashDismissed = true;
    clearInterval(splashSimTimer);
    clearTimeout(splashSafetyTimer);
    splashEl.style.opacity = '0';
    setTimeout(() => {
      splashEl.classList.remove('is-open');
    }, 380);
  }

  document.getElementById('hz-splash-skip-btn').addEventListener('click', hideSplash);

  // Detecta clique em "Entrar" na tela de login para exibir a tela de sincronização imediatamente após o login
  let hadTokenAtBoot = Boolean(
    sessionStorage.getItem('hz_auth_session_token_v1') || localStorage.getItem('hz_auth_session_token_v1')
  );
  const bootTimestamp = Date.now();

  document.addEventListener(
    'submit',
    (e) => {
      const form = e.target;
      if (form && form.querySelector && form.querySelector('input[type="password"]')) {
        splashDismissed = false;
        setTimeout(() => {
          const hasTok = Boolean(
            sessionStorage.getItem('hz_auth_session_token_v1') || localStorage.getItem('hz_auth_session_token_v1')
          );
          if (hasTok) showSplash('Validando credenciais e sincronizando banco...');
        }, 450);
      }
    },
    true
  );

  // Monitora transição de login (quando o token surge após estar na tela de login)
  const tokenPoll = setInterval(() => {
    const hasTok = Boolean(
      sessionStorage.getItem('hz_auth_session_token_v1') || localStorage.getItem('hz_auth_session_token_v1')
    );
    if (!hadTokenAtBoot && hasTok) {
      hadTokenAtBoot = true;
      splashDismissed = false;
      showSplash('Sincronizando banco de questões e progresso...');
    }
    if (Date.now() - bootTimestamp > 120000) clearInterval(tokenPoll);
  }, 300);

  window.hzSyncOverlay = { show: showSplash, hide: hideSplash, setProgress: setSplashProgress };

  /* ==========================================================================
     2. MODERNIZAÇÃO DO MODAL "CONFIGURAR PLANO" + MASCOTE NO CARD DE PROGRESSO
     ========================================================================== */
  function enhanceConfigurarPlanoModal() {
    const candidates = document.querySelectorAll('h1, h2, h3, div');
    let headingEl = null;
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.children.length === 0 && (el.textContent || '').trim() === 'Configurar Plano') {
        headingEl = el;
        break;
      }
    }
    if (!headingEl) return;

    // Localiza o container principal do modal Configurar Plano
    let modalBox = headingEl.parentElement;
    while (modalBox && modalBox !== document.body) {
      const cls = String(modalBox.className || '');
      if (
        (cls.includes('rounded') && (cls.includes('max-w') || cls.includes('overflow') || cls.includes('hz-modal'))) ||
        modalBox.getAttribute('role') === 'dialog'
      ) {
        break;
      }
      modalBox = modalBox.parentElement;
    }
    if (!modalBox || modalBox === document.body) return;

    if (!modalBox.classList.contains('hz-plan-modal-modern')) {
      modalBox.classList.add('hz-plan-modal-modern');
    }

    // Estiliza os cards internos do Configurar Plano sem alterar sua estrutura funcional
    const innerCards = modalBox.querySelectorAll('div[class*="rounded-"]');
    innerCards.forEach((card) => {
      if (card === modalBox) return;
      const txt = card.textContent || '';
      if (
        txt.includes('Total de Questões no Banco') ||
        txt.includes('Carregando banco de questões') ||
        txt.includes('Sincronização') ||
        txt.includes('Imersão · Videoaulas') ||
        txt.includes('Data da Prova') ||
        txt.includes('Meta diária')
      ) {
        if (card.offsetHeight >= 64 && card.offsetHeight <= 420) {
          card.classList.add('hz-plan-card-modern');
        }
      }
      if (txt.includes('Total de Questões no Banco') && card.offsetHeight >= 64 && card.offsetHeight <= 200) {
        card.classList.add('hz-plan-card-total');
      }
    });

    // Localiza o card "Carregando banco de questões" para inserir o Mascote 3D e o selo de status
    const subNodes = modalBox.querySelectorAll('div, p, h3, h4, span');
    for (let i = 0; i < subNodes.length; i++) {
      const node = subNodes[i];
      if (node.children.length === 0 && /Carregando banco de quest/i.test(node.textContent || '')) {
        const loadingCard = node.closest('div[class*="rounded-"]');
        if (!loadingCard || loadingCard === modalBox) break;

        loadingCard.classList.add('hz-plan-card-modern', 'hz-plan-card-hero');

        // Atualiza selo de status dinâmico
        const cardTxt = loadingCard.textContent || '';
        const pctMatch = cardTxt.match(/(\d+)\s*%/);
        const pctVal = pctMatch ? parseInt(pctMatch[1], 10) : 100;
        const isDone = pctVal >= 100;

        let pill = loadingCard.querySelector('.hz-plan-sync-pill');
        if (!pill) {
          pill = document.createElement('span');
          pill.className = 'hz-plan-sync-pill';
          node.parentElement.style.display = 'flex';
          node.parentElement.style.alignItems = 'center';
          node.parentElement.style.justifyContent = 'space-between';
          node.parentElement.style.gap = '8px';
          node.parentElement.appendChild(pill);
        }
        if (isDone) {
          pill.classList.add('is-done');
          pill.textContent = 'Banco Pronto ✓';
        } else {
          pill.classList.remove('is-done');
          pill.textContent = 'Sincronizando... 🚀';
        }

        // Injeta o Mascote 3D à esquerda do card caso ainda não esteja lá
        if (!loadingCard.querySelector('.hz-plan-mascot-slot')) {
          const contentCol = document.createElement('div');
          contentCol.style.flex = '1';
          contentCol.style.minWidth = '0';
          while (loadingCard.firstChild) {
            contentCol.appendChild(loadingCard.firstChild);
          }

          const botImg = document.createElement('img');
          botImg.src = MASCOT_SRC;
          botImg.alt = 'Mascote HZ MED';
          botImg.className = 'hz-plan-mascot-slot';
          bindMascotFallback(botImg);

          loadingCard.style.display = 'flex';
          loadingCard.style.alignItems = 'center';
          loadingCard.style.gap = '14px';
          loadingCard.appendChild(botImg);
          loadingCard.appendChild(contentCol);
        }
        break;
      }
    }
  }

  /* ==========================================================================
     3. BOTÃO "ESTUDO ATIVO" NO PLAYER + EDITOR FLUTUANTE ESTILO WORD
        -> SALVA DIRETO NA BIBLIOTECA DE RESUMOS (SEM SALVAR NA AULA)
     ========================================================================== */
  const EDITOR_COLORS = [
    '#1f2937',
    '#ffffff',
    '#7c3aed',
    '#dc2626',
    '#059669',
    '#2563eb',
    '#d97706',
    '#db2777',
    '#0891b2',
    '#4f46e5'
  ];
  const HIGHLIGHT_COLORS = [
    { hex: '#fef08a', label: 'Amarelo' },
    { hex: '#bbf7d0', label: 'Verde' },
    { hex: '#bae6fd', label: 'Azul' },
    { hex: '#fbcfe8', label: 'Rosa' },
    { hex: '#e9d5ff', label: 'Roxo' },
    { hex: '#fed7aa', label: 'Laranja' },
    { hex: 'transparent', label: 'Limpar' }
  ];
  const CARD_THEMES = [
    { label: 'Clínica Médica', color: '#3b82f6', bg: '#132038', emoji: '🩺' },
    { label: 'Cirurgia Geral', color: '#ef4444', bg: '#2d1519', emoji: '🔪' },
    { label: 'Ginecologia e Obstetrícia', color: '#ec4899', bg: '#2e1627', emoji: '🤰' },
    { label: 'Pediatria', color: '#10b981', bg: '#122922', emoji: '👶' },
    { label: 'Preventiva / SUS', color: '#f59e0b', bg: '#2b2112', emoji: '🏥' },
    { label: 'Roxo HZ MED', color: '#a855f7', bg: '#211631', emoji: '📘' },
    { label: 'Neuro / Psiquiatria', color: '#06b6d4', bg: '#11252d', emoji: '🧠' }
  ];

  // Cria a janela flutuante estilo Word
  const editorModal = document.createElement('div');
  editorModal.id = 'hz-estudo-ativo-modal';
  editorModal.setAttribute('role', 'dialog');
  editorModal.setAttribute('aria-label', 'Estudo Ativo — Editor de Resumos');
  editorModal.innerHTML = `
    <div class="hz-ea-mini-pill" id="hz-ea-restore-pill" title="Clique para expandir suas anotações">
      <span>✍️ Estudo Ativo (Expandir)</span>
    </div>

    <div class="hz-ea-header hz-ea-header-full" id="hz-ea-drag-handle">
      <div style="display:flex;align-items:center;gap:9px;min-width:0;">
        <span style="width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,#7c3aed,#c026d3);display:inline-flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;">✍️</span>
        <div style="min-width:0;">
          <div style="font-size:14px;font-weight:800;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            Estudo Ativo · Caderno Inteligente
          </div>
          <div style="font-size:11px;color:#c4b5fd;">
            Salva direto na Biblioteca de Resumos
          </div>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
        <button type="button" id="hz-ea-paper-theme-btn" class="hz-ea-btn" title="Alternar folha branca / escura" style="border-color:rgba(255,255,255,.15);padding:0 9px;font-size:11.5px;">
          📄 Folha Clara
        </button>
        <button type="button" id="hz-ea-minimize-btn" class="hz-ea-btn" title="Minimizar para assistir o vídeo" style="border-color:rgba(255,255,255,.15);padding:0 9px;font-size:11.5px;">
          — Minimizar
        </button>
        <button type="button" id="hz-ea-close-btn" class="hz-ea-btn" title="Fechar janela" style="border-color:rgba(248,113,113,.35);color:#fca5a5;font-size:16px;">
          ×
        </button>
      </div>
    </div>

    <div class="hz-ea-meta">
      <div>
        <label style="display:block;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#a78bfa;margin-bottom:3px;">
          Tema / Título do Resumo
        </label>
        <input type="text" id="hz-ea-title-input" class="hz-ea-input" placeholder="Ex: Pneumonia Adquirida na Comunidade (PAC)" />
      </div>

      <div>
        <label style="display:block;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#a78bfa;margin-bottom:3px;">
          Área / Cor na Biblioteca
        </label>
        <select id="hz-ea-theme-select" class="hz-ea-input" style="padding:7px 9px;cursor:pointer;">
          ${CARD_THEMES.map(
            (t, idx) => `<option value="${idx}">${t.emoji} ${t.label}</option>`
          ).join('')}
        </select>
      </div>

      <div>
        <label style="display:block;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#a78bfa;margin-bottom:3px;">
          Ícone
        </label>
        <select id="hz-ea-emoji-select" class="hz-ea-input" style="padding:7px 8px;width:64px;text-align:center;cursor:pointer;">
          <option value="🩺">🩺</option>
          <option value="📘">📘</option>
          <option value="🧠">🧠</option>
          <option value="💊">💊</option>
          <option value="🫁">🫁</option>
          <option value="❤️">❤️</option>
          <option value="🧬">🧬</option>
          <option value="⚠️">⚠️</option>
          <option value="🔪">🔪</option>
          <option value="👶">👶</option>
          <option value="🤰">🤰</option>
        </select>
      </div>
    </div>

    <div class="hz-ea-toolbar" id="hz-ea-toolbar">
      <div class="hz-ea-tool-group">
        <select id="hz-ea-block-select" class="hz-ea-select" title="Estilo do parágrafo">
          <option value="P">Texto Normal</option>
          <option value="H1">Título 1</option>
          <option value="H2">Título 2 (Seção)</option>
          <option value="H3">Título 3 (Subtópico)</option>
          <option value="BLOCKQUOTE">Citação</option>
        </select>
        <select id="hz-ea-size-select" class="hz-ea-select" title="Tamanho da fonte">
          <option value="2">Pequeno</option>
          <option value="3" selected>Normal</option>
          <option value="4">Médio</option>
          <option value="5">Grande</option>
          <option value="6">Destaque</option>
        </select>
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" data-cmd="bold" title="Negrito (Ctrl+B)"><b>N</b></button>
        <button type="button" class="hz-ea-btn" data-cmd="italic" title="Itálico (Ctrl+I)"><i>I</i></button>
        <button type="button" class="hz-ea-btn" data-cmd="underline" title="Sublinhado (Ctrl+U)"><u>S</u></button>
        <button type="button" class="hz-ea-btn" data-cmd="strikeThrough" title="Tachado"><s>abc</s></button>
        <button type="button" class="hz-ea-btn" data-cmd="removeFormat" title="Limpar formatação">Tx</button>
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" id="hz-ea-text-color-btn" title="Cor do texto">
          <span style="font-weight:900;border-bottom:3px solid #dc2626;line-height:1.1;">A</span>
        </button>
        <button type="button" class="hz-ea-btn" id="hz-ea-bg-color-btn" title="Cor de realce / marca-texto">
          <span>🖍️</span>
        </button>
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" data-cmd="justifyLeft" title="Alinhar à esquerda">≡</button>
        <button type="button" class="hz-ea-btn" data-cmd="justifyCenter" title="Centralizar">≣</button>
        <button type="button" class="hz-ea-btn" data-cmd="insertUnorderedList" title="Lista com marcadores">• Lista</button>
        <button type="button" class="hz-ea-btn" data-cmd="insertOrderedList" title="Lista numerada">1. Lista</button>
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" id="hz-ea-table-btn" title="Inserir tabela">📊 Tabela</button>
        <button type="button" class="hz-ea-btn" id="hz-ea-img-btn" title="Inserir ou colar imagem (Ctrl+V)">🖼️ Imagem</button>
        <input type="file" id="hz-ea-img-file" accept="image/*" style="display:none;" />
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" data-callout="dica" title="Inserir caixa Dica de Prova">💡 Dica</button>
        <button type="button" class="hz-ea-btn" data-callout="alerta" title="Inserir caixa Pegadinha / Alerta">⚠️ Alerta</button>
        <button type="button" class="hz-ea-btn" data-callout="conduta" title="Inserir caixa Conduta / Tratamento">💊 Conduta</button>
      </div>

      <div class="hz-ea-tool-group">
        <button type="button" class="hz-ea-btn" data-cmd="undo" title="Desfazer">↶</button>
        <button type="button" class="hz-ea-btn" data-cmd="redo" title="Refazer">↷</button>
      </div>

      <!-- Popover de Cor do Texto -->
      <div class="hz-ea-popover" id="hz-ea-color-pop">
        <div style="font-size:11px;font-weight:700;color:#cbd5e1;margin-bottom:7px;">Cor do Texto</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;max-width:210px;">
          ${EDITOR_COLORS.map(
            (c) =>
              `<button type="button" data-forecolor="${c}" style="width:24px;height:24px;border-radius:6px;background:${c};border:1.5px solid rgba(255,255,255,.35);cursor:pointer;"></button>`
          ).join('')}
          <label style="width:24px;height:24px;border-radius:6px;border:1.5px dashed #a855f7;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;" title="Outra cor">
            +
            <input type="color" id="hz-ea-custom-forecolor" style="opacity:0;width:0;height:0;position:absolute;" />
          </label>
        </div>
      </div>

      <!-- Popover de Realce / Marca-Texto -->
      <div class="hz-ea-popover" id="hz-ea-hilite-pop" style="left:90px;">
        <div style="font-size:11px;font-weight:700;color:#cbd5e1;margin-bottom:7px;">Marca-Texto</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;max-width:220px;">
          ${HIGHLIGHT_COLORS.map(
            (h) =>
              `<button type="button" data-hilitecolor="${h.hex}" title="${h.label}" style="width:26px;height:24px;border-radius:6px;background:${
                h.hex === 'transparent' ? '#1e293b' : h.hex
              };border:1.5px solid rgba(255,255,255,.35);cursor:pointer;font-size:10px;color:#fff;">${
                h.hex === 'transparent' ? '×' : ''
              }</button>`
          ).join('')}
        </div>
      </div>

      <!-- Popover de Tabela -->
      <div class="hz-ea-popover" id="hz-ea-table-pop" style="left:160px;">
        <div style="font-size:11px;font-weight:700;color:#cbd5e1;margin-bottom:7px;">Inserir Tabela</div>
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;font-size:12px;">
          <span>Linhas:</span>
          <input type="number" id="hz-ea-tbl-rows" value="3" min="1" max="20" style="width:50px;padding:4px 6px;border-radius:6px;background:#0d101c;border:1px solid rgba(255,255,255,.2);color:#fff;" />
          <span>Colunas:</span>
          <input type="number" id="hz-ea-tbl-cols" value="3" min="1" max="10" style="width:50px;padding:4px 6px;border-radius:6px;background:#0d101c;border:1px solid rgba(255,255,255,.2);color:#fff;" />
          <button type="button" id="hz-ea-tbl-insert-confirm" style="padding:5px 10px;border-radius:7px;border:0;background:#9333ea;color:#fff;font-weight:700;cursor:pointer;">Inserir</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;border-top:1px solid rgba(255,255,255,.1);padding-top:7px;">
          <button type="button" class="hz-ea-btn" id="hz-ea-tbl-add-row" style="font-size:11px;border-color:rgba(255,255,255,.14);">+ Linha</button>
          <button type="button" class="hz-ea-btn" id="hz-ea-tbl-del-row" style="font-size:11px;border-color:rgba(255,255,255,.14);">- Linha</button>
          <button type="button" class="hz-ea-btn" id="hz-ea-tbl-add-col" style="font-size:11px;border-color:rgba(255,255,255,.14);">+ Coluna</button>
        </div>
      </div>
    </div>

    <!-- Barra rápida de redimensionamento quando uma imagem é selecionada -->
    <div id="hz-ea-img-bar" style="display:none;padding:6px 14px;background:#1e1633;border-bottom:1px solid rgba(168,85,247,.35);align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
      <span style="color:#e9d5ff;font-weight:700;">🖼️ Imagem selecionada:</span>
      <div style="display:flex;align-items:center;gap:5px;">
        <button type="button" class="hz-ea-btn" data-imgw="35%">35%</button>
        <button type="button" class="hz-ea-btn" data-imgw="50%">50%</button>
        <button type="button" class="hz-ea-btn" data-imgw="75%">75%</button>
        <button type="button" class="hz-ea-btn" data-imgw="100%">100%</button>
        <button type="button" class="hz-ea-btn" id="hz-ea-img-remove" style="color:#fca5a5;">🗑️ Remover</button>
      </div>
    </div>

    <div class="hz-ea-body">
      <div
        id="hz-ea-paper"
        class="hz-ea-paper"
        contenteditable="true"
        spellcheck="true"
        data-placeholder="Comece a montar seu resumo da aula aqui... Use negrito, sublinhado, cores, tabelas, caixas de dica ou cole prints direto com Ctrl+V!"
      ></div>
    </div>

    <div class="hz-ea-footer">
      <div style="font-size:11.5px;color:#94a3b8;display:flex;align-items:center;gap:10px;">
        <span id="hz-ea-word-count">0 palavras</span>
        <span>•</span>
        <span>Dica: cole prints com <b>Ctrl+V</b></span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <button type="button" id="hz-ea-clear-btn" style="padding:8px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.15);background:rgba(255,255,255,.05);color:#cbd5e1;font-size:12.5px;font-weight:600;cursor:pointer;">
          Limpar
        </button>
        <button type="button" id="hz-ea-save-btn" class="hz-ea-save-btn">
          <span>💾 Salvar na Biblioteca de Resumos</span>
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(editorModal);

  const paperEl = document.getElementById('hz-ea-paper');
  const titleInput = document.getElementById('hz-ea-title-input');
  const themeSelect = document.getElementById('hz-ea-theme-select');
  const emojiSelect = document.getElementById('hz-ea-emoji-select');
  let selectedImgEl = null;

  function detectCurrentLessonContext() {
    let lessonTitle = '';
    let specText = '';
    const vpTop = document.querySelector('.hz-vp-topbar');
    if (vpTop) {
      const hNodes = vpTop.querySelectorAll('h1, h2, h3, div, span');
      for (let i = 0; i < hNodes.length; i++) {
        const t = (hNodes[i].textContent || '').trim();
        if (t.length >= 4 && t.length <= 140 && !/^(HZ MED|Imersão|Concluir|Quiz|Flashcards|Anotações|Avançar)$/i.test(t)) {
          if (!lessonTitle) lessonTitle = t;
        }
      }
      specText = vpTop.textContent || '';
    }
    const low = (lessonTitle + ' ' + specText).toLowerCase();
    let themeIdx = 5; // Roxo HZ MED default
    if (/cl[ií]nica|cardio|pneumo|nefro|gastro|end[oó]crino|infecto|hemato|reumato|neuro/.test(low)) themeIdx = 0;
    else if (/cirurg|trauma|atls|abdome|h[eé]rnia|urolog|ortoped/.test(low)) themeIdx = 1;
    else if (/gineco|obstetr|gesta|parto|pr[eé]-natal|mama/.test(low)) themeIdx = 2;
    else if (/pediatr|neonat|puericult|crian[cç]a|lactente/.test(low)) themeIdx = 3;
    else if (/preventiv|sus|epidemiolog|coletiva|fam[ií]lia/.test(low)) themeIdx = 4;
    else if (/psiquiatr|mental/.test(low)) themeIdx = 6;
    return { lessonTitle, themeIdx };
  }

  function openEstudoAtivoModal() {
    const ctx = detectCurrentLessonContext();
    if (!titleInput.value.trim() && ctx.lessonTitle) {
      titleInput.value = ctx.lessonTitle;
    }
    if (!paperEl.innerHTML.trim()) {
      themeSelect.value = String(ctx.themeIdx);
      emojiSelect.value = CARD_THEMES[ctx.themeIdx].emoji;
    }
    editorModal.classList.remove('is-minimized');
    editorModal.classList.add('is-open');
    document.querySelectorAll('.hz-vp-tab-estudo-ativo').forEach((b) => b.classList.add('is-open'));
    setTimeout(() => paperEl.focus(), 60);
  }

  function closeEstudoAtivoModal() {
    editorModal.classList.remove('is-open', 'is-minimized');
    document.querySelectorAll('.hz-vp-tab-estudo-ativo').forEach((b) => b.classList.remove('is-open'));
  }

  document.getElementById('hz-ea-close-btn').addEventListener('click', closeEstudoAtivoModal);
  document.getElementById('hz-ea-minimize-btn').addEventListener('click', () => {
    editorModal.classList.add('is-minimized');
  });
  document.getElementById('hz-ea-restore-pill').addEventListener('click', () => {
    editorModal.classList.remove('is-minimized');
  });

  // Alternar folha clara / escura
  document.getElementById('hz-ea-paper-theme-btn').addEventListener('click', function () {
    const dark = paperEl.classList.toggle('is-dark-paper');
    this.textContent = dark ? '🌙 Folha Escura' : '📄 Folha Clara';
  });

  // Sincroniza emoji ao mudar especialidade
  themeSelect.addEventListener('change', function () {
    const item = CARD_THEMES[Number(this.value)] || CARD_THEMES[5];
    emojiSelect.value = item.emoji;
  });

  // Arrastar janela no desktop
  (function enableDrag() {
    const handle = document.getElementById('hz-ea-drag-handle');
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button, input, select')) return;
      if (window.innerWidth < 640 || editorModal.classList.contains('is-minimized')) return;
      dragging = true;
      const rect = editorModal.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;
      editorModal.style.right = 'auto';
      editorModal.style.left = origLeft + 'px';
      editorModal.style.top = origTop + 'px';
      handle.setPointerCapture?.(e.pointerId);
    });

    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const nextLeft = Math.max(8, Math.min(window.innerWidth - 220, origLeft + (e.clientX - startX)));
      const nextTop = Math.max(8, Math.min(window.innerHeight - 80, origTop + (e.clientY - startY)));
      editorModal.style.left = nextLeft + 'px';
      editorModal.style.top = nextTop + 'px';
    });

    window.addEventListener('pointerup', () => {
      dragging = false;
    });
  })();

  // Comandos estilo Word
  function execWordCmd(cmd, val) {
    paperEl.focus();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch {}
    document.execCommand(cmd, false, val || null);
    updateWordCount();
  }

  document.getElementById('hz-ea-toolbar').addEventListener('click', (e) => {
    const cmdBtn = e.target.closest('[data-cmd]');
    if (cmdBtn) {
      execWordCmd(cmdBtn.getAttribute('data-cmd'));
      return;
    }
    const calloutBtn = e.target.closest('[data-callout]');
    if (calloutBtn) {
      const kind = calloutBtn.getAttribute('data-callout');
      const map = {
        dica: {
          title: '💡 Dica de Prova',
          bg: '#f3e8ff',
          border: '#9333ea',
          titleColor: '#581c87'
        },
        alerta: {
          title: '⚠️ Pegadinha / Atenção',
          bg: '#fef3c7',
          border: '#d97706',
          titleColor: '#92400e'
        },
        conduta: {
          title: '💊 Conduta / Tratamento',
          bg: '#dcfce7',
          border: '#16a34a',
          titleColor: '#166534'
        }
      };
      const cfg = map[kind] || map.dica;
      const html =
        `<div style="margin:12px 0;padding:12px 14px;border-left:4px solid ${cfg.border};background-color:${cfg.bg};border-radius:8px;color:#1f2937;">` +
        `<div style="font-weight:800;color:${cfg.titleColor};margin-bottom:4px;">${cfg.title}</div>` +
        `<div>Escreva aqui o ponto-chave...</div>` +
        `</div><p><br></p>`;
      execWordCmd('insertHTML', html);
    }
  });

  document.getElementById('hz-ea-block-select').addEventListener('change', function () {
    execWordCmd('formatBlock', '<' + this.value + '>');
  });

  document.getElementById('hz-ea-size-select').addEventListener('change', function () {
    execWordCmd('fontSize', this.value);
  });

  // Popovers de cor, realce e tabela
  const colorPop = document.getElementById('hz-ea-color-pop');
  const hilitePop = document.getElementById('hz-ea-hilite-pop');
  const tablePop = document.getElementById('hz-ea-table-pop');

  function closeAllPopovers(except) {
    [colorPop, hilitePop, tablePop].forEach((p) => {
      if (p && p !== except) p.classList.remove('is-open');
    });
  }

  document.getElementById('hz-ea-text-color-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllPopovers(colorPop);
    colorPop.classList.toggle('is-open');
  });

  document.getElementById('hz-ea-bg-color-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllPopovers(hilitePop);
    hilitePop.classList.toggle('is-open');
  });

  document.getElementById('hz-ea-table-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllPopovers(tablePop);
    tablePop.classList.toggle('is-open');
  });

  colorPop.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-forecolor]');
    if (!btn) return;
    execWordCmd('foreColor', btn.getAttribute('data-forecolor'));
    closeAllPopovers();
  });

  document.getElementById('hz-ea-custom-forecolor').addEventListener('input', function () {
    execWordCmd('foreColor', this.value);
  });

  hilitePop.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-hilitecolor]');
    if (!btn) return;
    const c = btn.getAttribute('data-hilitecolor');
    try {
      execWordCmd('hiliteColor', c);
    } catch {
      execWordCmd('backColor', c);
    }
    closeAllPopovers();
  });

  // Inserir e manipular Tabelas
  document.getElementById('hz-ea-tbl-insert-confirm').addEventListener('click', () => {
    const rows = Math.max(1, Math.min(20, parseInt(document.getElementById('hz-ea-tbl-rows').value, 10) || 3));
    const cols = Math.max(1, Math.min(10, parseInt(document.getElementById('hz-ea-tbl-cols').value, 10) || 3));
    let html = '<table style="width:100%;border-collapse:collapse;margin:12px 0;"><thead><tr>';
    for (let c = 0; c < cols; c++) {
      html += `<th style="border:1px solid #cbd5e1;padding:8px 10px;background-color:#ede9fe;color:#4c1d95;font-weight:700;">Coluna ${c + 1}</th>`;
    }
    html += '</tr></thead><tbody>';
    for (let r = 1; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) {
        html += '<td style="border:1px solid #cbd5e1;padding:8px 10px;">&nbsp;</td>';
      }
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    execWordCmd('insertHTML', html);
    closeAllPopovers();
  });

  function getActiveTableCell() {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode) return null;
    const el = sel.anchorNode.nodeType === 3 ? sel.anchorNode.parentElement : sel.anchorNode;
    return el ? el.closest('td, th') : null;
  }

  document.getElementById('hz-ea-tbl-add-row').addEventListener('click', () => {
    const cell = getActiveTableCell();
    if (!cell) return showToast('Clique dentro de uma célula da tabela primeiro.', true);
    const tr = cell.closest('tr');
    const clone = tr.cloneNode(true);
    clone.querySelectorAll('td, th').forEach((c) => (c.innerHTML = '&nbsp;'));
    tr.parentNode.insertBefore(clone, tr.nextSibling);
    closeAllPopovers();
  });

  document.getElementById('hz-ea-tbl-del-row').addEventListener('click', () => {
    const cell = getActiveTableCell();
    if (!cell) return showToast('Clique dentro de uma célula da tabela primeiro.', true);
    const tr = cell.closest('tr');
    const tbl = tr.closest('table');
    if (tbl.querySelectorAll('tr').length <= 1) tbl.remove();
    else tr.remove();
    closeAllPopovers();
  });

  document.getElementById('hz-ea-tbl-add-col').addEventListener('click', () => {
    const cell = getActiveTableCell();
    if (!cell) return showToast('Clique dentro de uma célula da tabela primeiro.', true);
    const tbl = cell.closest('table');
    tbl.querySelectorAll('tr').forEach((row, idx) => {
      const el = document.createElement(idx === 0 && row.parentElement.tagName === 'THEAD' ? 'th' : 'td');
      el.style.border = '1px solid #cbd5e1';
      el.style.padding = '8px 10px';
      if (el.tagName === 'TH') {
        el.style.backgroundColor = '#ede9fe';
        el.style.color = '#4c1d95';
        el.textContent = 'Nova Coluna';
      } else {
        el.innerHTML = '&nbsp;';
      }
      row.appendChild(el);
    });
    closeAllPopovers();
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#hz-ea-toolbar')) closeAllPopovers();
  });

  // Compressão e inserção de Imagens (via botão ou Ctrl+V)
  function compressAndInsertImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = function (ev) {
      const img = new Image();
      img.onload = function () {
        const maxDim = 1150;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          if (w >= h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.84);
        execWordCmd(
          'insertHTML',
          `<img src="${dataUrl}" alt="Imagem da aula" style="max-width:100%;width:85%;height:auto;border-radius:10px;margin:10px auto;display:block;" /><p><br></p>`
        );
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  const imgFileInput = document.getElementById('hz-ea-img-file');
  document.getElementById('hz-ea-img-btn').addEventListener('click', () => imgFileInput.click());
  imgFileInput.addEventListener('change', function () {
    if (this.files && this.files[0]) {
      compressAndInsertImageFile(this.files[0]);
      this.value = '';
    }
  });

  // Intercepta Ctrl+V de imagem na área de edição
  paperEl.addEventListener('paste', (e) => {
    const items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type && items[i].type.startsWith('image/')) {
        e.preventDefault();
        const blob = items[i].getAsFile();
        if (blob) compressAndInsertImageFile(blob);
        return;
      }
    }
  });

  // Seleção e redimensionamento de imagem clicada
  const imgBar = document.getElementById('hz-ea-img-bar');
  paperEl.addEventListener('click', (e) => {
    paperEl.querySelectorAll('img.hz-ea-img-selected').forEach((im) => im.classList.remove('hz-ea-img-selected'));
    if (e.target && e.target.tagName === 'IMG') {
      selectedImgEl = e.target;
      selectedImgEl.classList.add('hz-ea-img-selected');
      imgBar.style.display = 'flex';
    } else {
      selectedImgEl = null;
      imgBar.style.display = 'none';
    }
  });

  imgBar.addEventListener('click', (e) => {
    const wBtn = e.target.closest('[data-imgw]');
    if (wBtn && selectedImgEl) {
      selectedImgEl.style.width = wBtn.getAttribute('data-imgw');
      return;
    }
    if (e.target.id === 'hz-ea-img-remove' && selectedImgEl) {
      selectedImgEl.remove();
      selectedImgEl = null;
      imgBar.style.display = 'none';
      updateWordCount();
    }
  });

  function updateWordCount() {
    const txt = (paperEl.innerText || '').trim();
    const words = txt ? txt.split(/\s+/).length : 0;
    const imgs = paperEl.querySelectorAll('img').length;
    document.getElementById('hz-ea-word-count').textContent =
      words + (words === 1 ? ' palavra' : ' palavras') + (imgs ? ` · ${imgs} img` : '');
  }
  paperEl.addEventListener('input', updateWordCount);

  document.getElementById('hz-ea-clear-btn').addEventListener('click', () => {
    if (!paperEl.innerHTML.trim()) return;
    paperEl.innerHTML = '';
    selectedImgEl = null;
    imgBar.style.display = 'none';
    updateWordCount();
  });

  /* ==========================================================================
     PERSISTÊNCIA DIRETA NA BIBLIOTECA DE RESUMOS (SEM SALVAR NA AULA)
     ========================================================================== */
  function readBibliotecaFromIdb() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('hfoqo_banco_real_v1', 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) return resolve(null);
          const getReq = db.transaction('meta', 'readonly').objectStore('meta').get('bibliotecaResumosCatalog');
          getReq.onsuccess = () => resolve(getReq.result ? getReq.result.value : null);
          getReq.onerror = () => resolve(null);
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  function writeBibliotecaToIdb(payload) {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('hfoqo_banco_real_v1', 1);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('meta')) return resolve(false);
          const tx = db.transaction('meta', 'readwrite');
          tx.objectStore('meta').put({ key: 'bibliotecaResumosCatalog', value: payload });
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
        };
        req.onerror = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
  }

  async function saveResumoToBibliotecaOnly(resumoRecord) {
    // 1. Atualiza o cache local do IndexedDB ('bibliotecaResumosCatalog')
    const existingIdb = await readBibliotecaFromIdb();
    let existingLs = null;
    try {
      existingLs = JSON.parse(localStorage.getItem('hfoqo_biblioteca_resumos_cache_v1') || 'null');
    } catch {}

    const source = existingIdb || existingLs || [];
    const currentList = Array.isArray(source)
      ? source
      : Array.isArray(source.resumos)
      ? source.resumos
      : Array.isArray(source.items)
      ? source.items
      : Array.isArray(source.data)
      ? source.data
      : [];

    const nextList = [resumoRecord, ...currentList.filter((it) => String(it && it.id) !== resumoRecord.id)];
    const wrappedPayload = Array.isArray(source)
      ? nextList
      : {
          ...(typeof source === 'object' && source ? source : {}),
          resumos: nextList,
          items: nextList,
          updatedAt: resumoRecord.updatedAt
        };

    await writeBibliotecaToIdb(wrappedPayload);

    try {
      const serialized = JSON.stringify(wrappedPayload);
      if (serialized.length <= 360000) {
        localStorage.setItem('hfoqo_biblioteca_resumos_cache_v1', serialized);
      }
    } catch {}

    // 2. Sincroniza em segundo plano com o Google Apps Script (API_URL) se houver sessão ativa
    try {
      const token = String(
        sessionStorage.getItem('hz_auth_session_token_v1') ||
          localStorage.getItem('hz_auth_session_token_v1') ||
          ''
      ).trim();
      const apiUrl =
        typeof API_URL === 'string' && API_URL
          ? API_URL
          : 'https://script.google.com/macros/s/AKfycbywMShtxXw8y7Ld3pHEFntwo7-kg4MQ6sYPBzMt9BMsbpIp0dD_y9C5MTUKdBP6pP7YtQ/exec';

      if (token && apiUrl) {
        const actionsToTry = ['saveBibliotecaResumo', 'upsertBibliotecaResumo', 'saveResumo'];
        for (const actionName of actionsToTry) {
          try {
            const resp = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'text/plain;charset=utf-8' },
              body: JSON.stringify({
                action: actionName,
                token,
                id: resumoRecord.id,
                title: resumoRecord.title,
                titulo: resumoRecord.title,
                specialty: resumoRecord.specialty,
                themeColor: resumoRecord.themeColor,
                themeBackground: resumoRecord.themeBackground,
                emoji: resumoRecord.emoji,
                richHtml: resumoRecord.richHtml,
                html: resumoRecord.richHtml,
                raw: resumoRecord.raw,
                resumo: resumoRecord,
                updatedAt: resumoRecord.updatedAt
              }),
              redirect: 'follow'
            });
            const data = await resp.json().catch(() => null);
            if (data && data.ok) break;
          } catch {}
        }
      }
    } catch {}

    try {
      window.dispatchEvent(new CustomEvent('hz-biblioteca-resumo-saved', { detail: resumoRecord }));
      window.dispatchEvent(new Event('storage'));
    } catch {}
  }

  document.getElementById('hz-ea-save-btn').addEventListener('click', async function () {
    const rawTitle = titleInput.value.trim();
    const rawHtml = paperEl.innerHTML.trim();
    const plainText = (paperEl.innerText || '').trim();

    if (!rawTitle) {
      titleInput.focus();
      return showToast('Digite o Tema / Título do resumo antes de salvar.', true);
    }
    if (!plainText && !paperEl.querySelector('img, table')) {
      paperEl.focus();
      return showToast('Escreva ou cole algum conteúdo no resumo antes de salvar.', true);
    }

    this.disabled = true;
    const origLabel = this.innerHTML;
    this.innerHTML = '<span>⏳ Salvando na Biblioteca...</span>';

    try {
      // Remove marcações temporárias de seleção de imagem
      paperEl.querySelectorAll('img.hz-ea-img-selected').forEach((im) => im.classList.remove('hz-ea-img-selected'));
      const sanitizedHtml =
        typeof window.cleanLiveHtml === 'function' ? window.cleanLiveHtml(paperEl.innerHTML, false) : paperEl.innerHTML;

      const themeMeta = CARD_THEMES[Number(themeSelect.value)] || CARD_THEMES[5];
      const chosenEmoji = emojiSelect.value || themeMeta.emoji;
      const nowIso = new Date().toISOString();
      const slug = rawTitle
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 42);

      const resumoRecord = {
        id: 'resumo_' + slug + '_' + Date.now(),
        title: rawTitle,
        titulo: rawTitle,
        specialty: themeMeta.label,
        especialidade: themeMeta.label,
        themeColor: themeMeta.color,
        corTema: themeMeta.color,
        themeBackground: themeMeta.bg,
        fundoTema: themeMeta.bg,
        emoji: chosenEmoji,
        richHtml: sanitizedHtml,
        html: sanitizedHtml,
        contentHtml: sanitizedHtml,
        raw: JSON.stringify({
          title: rawTitle,
          themeColor: themeMeta.color,
          themeBackground: themeMeta.bg,
          emoji: chosenEmoji,
          html: sanitizedHtml,
          richHtml: sanitizedHtml
        }),
        updatedAt: nowIso
      };

      // Salva EXCLUSIVAMENTE na Biblioteca de Resumos (não grava em hfoqo_aulas_notes_v1)
      await saveResumoToBibliotecaOnly(resumoRecord);

      // Limpa o editor após enviar para a Biblioteca de Resumos
      paperEl.innerHTML = '';
      titleInput.value = '';
      selectedImgEl = null;
      imgBar.style.display = 'none';
      updateWordCount();
      closeEstudoAtivoModal();

      showToast('✨ Resumo "' + rawTitle + '" salvo na Biblioteca de Resumos!');
    } catch (err) {
      showToast('Não foi possível salvar o resumo: ' + (err && err.message ? err.message : 'erro inesperado'), true);
    } finally {
      this.disabled = false;
      this.innerHTML = origLabel;
    }
  });

  /* ==========================================================================
     INJEÇÃO DO BOTÃO "ESTUDO ATIVO" ENTRE "DESTA AULA" E "TODAS AS AULAS"
     ========================================================================== */
  function injectEstudoAtivoTabButton() {
    const sidebars = document.querySelectorAll('.hz-vp-sidebar');
    sidebars.forEach((sidebar) => {
      const tabs = Array.from(sidebar.querySelectorAll('button.hz-vp-tab'));
      if (!tabs.length) return;
      if (sidebar.querySelector('[data-hz-estudo-ativo-btn="1"]')) return;

      const destaAulaBtn = tabs.find((b) => /Desta\s+Aula/i.test(b.textContent || ''));
      const todasAulasBtn = tabs.find((b) => /Todas\s+as\s+Aulas/i.test(b.textContent || ''));
      const targetContainer = (destaAulaBtn || todasAulasBtn || tabs[0]).parentElement;
      if (!targetContainer) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-hz-estudo-ativo-btn', '1');
      // Copia as classes de layout da aba vizinha mantendo o visual nativo da barra
      const baseClasses = (destaAulaBtn || todasAulasBtn || tabs[0]).className
        .replace(/\bhz-vp-tab--active\b/g, '')
        .trim();
      btn.className = (baseClasses ? baseClasses + ' ' : 'hz-vp-tab ') + 'hz-vp-tab-estudo-ativo';
      btn.innerHTML = '<span>✍️ Estudo Ativo</span>';
      btn.title = 'Abrir caderno estilo Word para anotar a aula e salvar direto na Biblioteca de Resumos';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (editorModal.classList.contains('is-open') && !editorModal.classList.contains('is-minimized')) {
          closeEstudoAtivoModal();
        } else {
          openEstudoAtivoModal();
        }
      });

      if (todasAulasBtn && todasAulasBtn.parentElement === targetContainer) {
        targetContainer.insertBefore(btn, todasAulasBtn);
      } else if (destaAulaBtn && destaAulaBtn.parentElement === targetContainer) {
        targetContainer.insertBefore(btn, destaAulaBtn.nextSibling);
      } else {
        targetContainer.appendChild(btn);
      }
    });
  }

  /* ==========================================================================
     OBSERVADOR DOM UNIFICADO (LEVE VIA REQUESTANIMATIONFRAME)
     ========================================================================== */
  let rafScheduled = false;
  function runDomEnhancements() {
    rafScheduled = false;
    enhanceConfigurarPlanoModal();
    injectEstudoAtivoTabButton();

    // Sincroniza progresso real "Carregando provas 23/23... 60% concluído" com a tela pós-login
    const rootText = (document.getElementById('root') || document.body).innerText || '';
    const m = rootText.match(/Carregando provas\s+(\d+\/\d+)[^\d]*(\d+)%/i);
    if (m) {
      const pct = parseInt(m[2], 10);
      if (pct < 100 && !splashDismissed && Date.now() - bootTimestamp < 25000) {
        showSplash('Carregando provas ' + m[1] + ' (' + pct + '%)...');
        setSplashProgress(pct, 'Carregando provas ' + m[1] + ' (' + pct + '%)...');
      } else if (pct >= 100 && splashActive) {
        setSplashProgress(100, 'Provas ' + m[1] + ' carregadas e sincronizadas!');
      }
    }
  }

  const domObserver = new MutationObserver(() => {
    if (rafScheduled) return;
    rafScheduled = true;
    requestAnimationFrame(runDomEnhancements);
  });

  if (document.body) {
    domObserver.observe(document.body, { childList: true, subtree: true });
    runDomEnhancements();
  } else {
    window.addEventListener('DOMContentLoaded', () => {
      domObserver.observe(document.body, { childList: true, subtree: true });
      runDomEnhancements();
    });
  }
})();
