// ============================================================================
// HZ MED — BACKEND ÚNICO (QUESTÕES + CARDS + PROGRESSO + BIBLIOTECA)
// Coloque este arquivo em um Apps Script vinculado a UMA planilha Google.
// Abas: Provas, Questoes, Cards, Tentativas, Revisoes, Configuracoes,
//       OrganizacaoProvas e Resumos.
// O roteador abaixo mantém as rotas antigas dos dois módulos.
// ============================================================================

// =========================================================================
// QUESTÕES PRÁTICA — BACKEND CENTRAL
// UM ÚNICO APPS SCRIPT /exec
// PROVAS + QUESTÕES + CARDS + HISTÓRICO
// =========================================================================

const CHUNK_SIZE = 45000;

/**
 * Divide JSON em partes respeitando o teto de celula e deslocando cortes
 * para que nenhuma parte comece com '=', '+', '-', '@' ou "'" (evita #ERROR! no Sheets).
 */
function hzSafeChunkText_(text, size) {
  const s = String(text == null ? '' : text);
  if (!s.length) return [''];
  const maxChunk = Math.max(8, Number(size) || 30000);
  const hardCap = Math.min(48000, Math.max(maxChunk + 256, Math.floor(maxChunk * 1.1)));
  const isUnsafeStart = function(ch) {
    return ch === '=' || ch === '+' || ch === '-' || ch === '@' || ch === "'";
  };
  const out = [];
  let i = 0;
  while (i < s.length) {
    let end = Math.min(i + maxChunk, s.length);
    if (end < s.length && isUnsafeStart(s.charAt(end))) {
      let safeEnd = end;
      const minEnd = i + Math.max(1, Math.floor(maxChunk / 2));
      while (safeEnd > minEnd && isUnsafeStart(s.charAt(safeEnd))) {
        safeEnd--;
      }
      if (!isUnsafeStart(s.charAt(safeEnd))) {
        end = safeEnd;
      } else {
        let fwd = end;
        const maxFwd = Math.min(s.length, i + hardCap);
        while (fwd < maxFwd && isUnsafeStart(s.charAt(fwd))) {
          fwd++;
        }
        if (fwd < s.length && !isUnsafeStart(s.charAt(fwd))) {
          end = fwd;
        } else if (fwd >= s.length) {
          end = s.length;
        }
      }
    }
    if (end <= i) end = Math.min(i + maxChunk, s.length);
    out.push(s.slice(i, end));
    i = end;
  }
  return out;
}

// ============================================================================
// AUTENTICAÇÃO NO SERVIDOR (SENHA COM HASH ITERADO + SESSÕES + BLOQUEIO ISOLADO)
// A senha nunca é enviada nem armazenada no frontend (index.html / editor.html).
// ============================================================================
const AUTH_PASSWORD_HASH_PROP_KEY = 'HZ_MED_AUTH_PASSWORD_HASH_V1';
const AUTH_SALT_PROP_KEY = 'HZ_MED_AUTH_SALT_V1';
const AUTH_HASH_VERSION_PROP_KEY = 'HZ_MED_AUTH_HASH_VER_V1';
const AUTH_SESSIONS_PROP_KEY = 'HZ_MED_AUTH_SESSIONS_V1';
const CANONICAL_DEFAULT_PROGRESS_USER_ID_ = 'hfoqo_login_4441';
const AUTH_SESSION_TTL_MAIN_MS_ = 3 * 24 * 60 * 60 * 1000; // 72h para sessão de estudo
const AUTH_SESSION_TTL_PRIV_MS_ = 12 * 60 * 60 * 1000; // 12h para banco/editor
const AUTH_MAX_FAILS_ = 5;
const AUTH_GLOBAL_SURGE_MAX_ = 40;
const AUTH_LOCK_SECONDS_ = 600; // 10 minutos
const AUTH_FAIL_CACHE_KEY_ = 'hz_auth_fail_global_v1';
const AUTH_FAIL_BUCKET_PREFIX_ = 'hz_auth_fail_v2_';
const AUTH_HASH_ROUNDS_V2_ = 1500;
const AUTH_WEAK_PASSWORDS_SET_ = new Set(['4441', '1234', '12345', '123456', '12345678', '0000', '00000000', 'admin', 'senha', 'password', 'hzmed']);
const INTERNAL_SERVER_SECRET_ = 'hz_internal_' + Utilities.getUuid();

function hzAuthSha256Hex_(text) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(text == null ? '' : text),
    Utilities.Charset.UTF_8
  );
  return digest.map(function(b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function hzAuthIteratedHash_(salt, password, rounds) {
  const iter = Math.max(100, Number(rounds) || AUTH_HASH_ROUNDS_V2_);
  let acc = hzAuthSha256Hex_(salt + ':' + String(password == null ? '' : password));
  for (let i = 1; i < iter; i++) {
    acc = hzAuthSha256Hex_(salt + ':' + acc + ':' + i);
  }
  return acc;
}

function hzAuthConstantTimeEqual_(a, b) {
  const sa = String(a == null ? '' : a);
  const sb = String(b == null ? '' : b);
  let diff = sa.length ^ sb.length;
  const maxLen = Math.max(sa.length, sb.length);
  for (let i = 0; i < maxLen; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= (ca ^ cb);
  }
  return diff === 0;
}

function hzAuthEnsurePasswordHash_() {
  const props = PropertiesService.getScriptProperties();
  const salt = String(props.getProperty(AUTH_SALT_PROP_KEY) || '').trim();
  const hash = String(props.getProperty(AUTH_PASSWORD_HASH_PROP_KEY) || '').trim();
  const version = Number(props.getProperty(AUTH_HASH_VERSION_PROP_KEY) || 1) || 1;
  if (!salt || !hash) {
    const preseeded = String(props.getProperty('HZ_MED_INITIAL_PASSWORD') || '').trim();
    if (preseeded && preseeded.length >= 8 && !AUTH_WEAK_PASSWORDS_SET_.has(preseeded.toLowerCase())) {
      const newSalt = Utilities.getUuid() + ':' + Utilities.getUuid();
      const newHash = hzAuthIteratedHash_(newSalt, preseeded, AUTH_HASH_ROUNDS_V2_);
      props.setProperties({
        [AUTH_SALT_PROP_KEY]: newSalt,
        [AUTH_PASSWORD_HASH_PROP_KEY]: newHash,
        [AUTH_HASH_VERSION_PROP_KEY]: '2'
      }, false);
      props.deleteProperty('HZ_MED_INITIAL_PASSWORD');
      return { configured: true, salt: newSalt, hash: newHash, version: 2 };
    }
    return { configured: false, salt: '', hash: '', version: 0 };
  }
  return { configured: true, salt: salt, hash: hash, version: version };
}

/**
 * Configure a senha forte inicial na primeira instalação pelo Editor do Apps Script.
 */
function configurarSenhaInicial(novaSenha) {
  return alterarSenhaAcesso(novaSenha);
}

/**
 * Execute manualmente no Editor do Google Apps Script se quiser trocar a senha de acesso.
 * Todas as sessões antigas serão encerradas automaticamente.
 */
function alterarSenhaAcesso(novaSenha) {
  const clean = String(novaSenha == null ? '' : novaSenha).trim();
  if (!clean || clean.length < 8) {
    throw new Error('Informe uma senha forte com pelo menos 8 caracteres.');
  }
  if (AUTH_WEAK_PASSWORDS_SET_.has(clean.toLowerCase())) {
    throw new Error('Escolha uma senha menos previsível (evite sequências padrão como 4441 ou 123456).');
  }
  const props = PropertiesService.getScriptProperties();
  const salt = Utilities.getUuid() + ':' + Utilities.getUuid();
  const hash = hzAuthIteratedHash_(salt, clean, AUTH_HASH_ROUNDS_V2_);
  props.setProperties({
    [AUTH_SALT_PROP_KEY]: salt,
    [AUTH_PASSWORD_HASH_PROP_KEY]: hash,
    [AUTH_HASH_VERSION_PROP_KEY]: '2'
  }, false);
  props.deleteProperty(AUTH_SESSIONS_PROP_KEY);
  try { CacheService.getScriptCache().remove(AUTH_FAIL_CACHE_KEY_); } catch (e) {}
  return { ok: true, hashVersion: 2, message: 'Senha atualizada com segurança (hash iterado v2). Todas as sessões antigas foram encerradas.' };
}

function hzAuthReadSessions_() {
  const props = PropertiesService.getScriptProperties();
  const raw = String(props.getProperty(AUTH_SESSIONS_PROP_KEY) || '').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function hzAuthPruneSessions_(map, nowMs) {
  const now = Number(nowMs || Date.now());
  const entries = [];
  Object.keys(map || {}).forEach(function(key) {
    const entry = map[key];
    if (!entry || typeof entry !== 'object') return;
    if (Number(entry.expiresAt || 0) > now) {
      entries.push([key, entry]);
    }
  });
  entries.sort(function(a, b) {
    return Number(b[1].expiresAt || 0) - Number(a[1].expiresAt || 0);
  });
  const pruned = {};
  const maxEntries = Math.min(entries.length, 50);
  for (let i = 0; i < maxEntries; i++) {
    const pair = entries[i];
    pruned[pair[0]] = pair[1];
    // Garante margem segura abaixo do limite de 9 KB por propriedade do Apps Script.
    if (JSON.stringify(pruned).length > 8200) {
      delete pruned[pair[0]];
      break;
    }
  }
  return pruned;
}

function hzAuthSaveSessions_(map) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty(AUTH_SESSIONS_PROP_KEY, JSON.stringify(map || {}));
}

function hzAuthFindValidSession_(token) {
  const raw = String(token == null ? '' : token).trim();
  if (!raw) return null;
  if (hzAuthConstantTimeEqual_(raw, INTERNAL_SERVER_SECRET_)) {
    return { scope: '__internal__', internal: true, expiresAt: Date.now() + 3600000 };
  }
  const tokenHash = hzAuthSha256Hex_(raw);
  const sessions = hzAuthReadSessions_();
  const entry = sessions[tokenHash];
  if (!entry || Number(entry.expiresAt || 0) <= Date.now()) return null;
  return entry;
}

function hzAuthIsValidToken_(token) {
  return Boolean(hzAuthFindValidSession_(token));
}

function hzAuthGetAllowedScopesForAction_(action, resource) {
  const act = String(action || '').trim().toLowerCase();
  const res = String(resource || '').trim().toLowerCase();
  const isRes = isResumoResource_(res);

  if (!act) {
    return ['main', 'database', 'editor'];
  }

  if (isRes) {
    if (act === 'list' || act === 'get' || act === 'listresumos' || act === 'getresumo') {
      return ['main', 'database', 'editor'];
    }
    return ['editor'];
  }

  // Operações exclusivas do Editor HZ MED
  if ([
    'editorsaveexam', 'editordeleteexam', 'editordeletequestion', 'editordeletequestions',
    'editorlistsummaries', 'editorsavesummary', 'editordeletesummary',
    'editorlistdrivepdffolders', 'editoruploaddrivepdf',
    'saveaulaupdate', 'deleteaulaupdate', 'saveaulasquestionoverride',
    'savecard', 'deletecard', 'savecardsbatch', 'deletecardsbatch',
    'renamecardgroup', 'seedsamplecards', 'setupdatabase',
    'clearreviews', 'clearhistory'
  ].includes(act)) {
    return ['editor'];
  }

  // Escritas estruturais de provas e organização do banco
  if (['put', 'save', 'delete', 'saveexamorganizationchunk'].includes(act)) {
    return ['database', 'editor'];
  }

  // Leituras compartilhadas entre área principal, banco e editor
  if ([
    'list', 'get', 'getmany', 'listwithdata', 'listcards', 'getcards', 'cards', 'getcard',
    'listresumos', 'getresumo', 'getexamorganization', 'getaulascatalog', 'getaulaspdfdata',
    'listaulasupdates', 'getaulaupdate', 'getaulasquestionoverrides'
  ].includes(act)) {
    return ['main', 'database', 'editor'];
  }

  // Sincronização/configuração de Imersão Drive dentro do Configurar Plano (main/editor)
  if (['syncaulasdrive', 'setaulasdrivefolder', 'setaulasdriveapikey', 'enableaulaspubliclink'].includes(act)) {
    return ['main', 'editor'];
  }

  // Progresso e sincronização individual do estudante
  if ([
    'getuserdata', 'getstate', 'savequestion', 'markchallengequestion', 'saveanswer',
    'savechallenge', 'completetheme', 'getdiagnosis', 'excludediagnosisquestion',
    'migrateuserprogress', 'saveattempt', 'savereview', 'savesettings',
    'getusersyncstate', 'saveusersyncstate', 'resetprogress',
    'savestructureddata', 'getstructureddata', 'deleteattempt', 'deletereview'
  ].includes(act)) {
    return ['main', 'database', 'editor'];
  }

  return ['editor'];
}

function hzAuthRequireScope_(token, action, resource) {
  const session = hzAuthFindValidSession_(token);
  if (!session) {
    throw new Error('AUTH_REQUIRED: Sessão inválida ou expirada. Faça login novamente.');
  }
  if (session.internal || session.scope === '__internal__') return session;
  const scope = String(session.scope || 'main').toLowerCase();
  const allowed = hzAuthGetAllowedScopesForAction_(action, resource);
  if (allowed.indexOf(scope) < 0) {
    throw new Error('AUTH_FORBIDDEN: O escopo atual (' + scope + ') não possui permissão para executar "' + String(action || resource || 'operação') + '".');
  }
  return session;
}

function hzAuthLogin_(payload) {
  const p = payload || {};
  const password = String(p.password == null ? '' : p.password).trim();
  const scope = ['main', 'database', 'editor'].includes(String(p.scope || '').trim().toLowerCase())
    ? String(p.scope).trim().toLowerCase()
    : 'main';
  const rawDeviceId = String(p.deviceId || p.clientId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const bucketSuffix = rawDeviceId ? hzAuthSha256Hex_(scope + '|' + rawDeviceId).slice(0, 16) : ('legacy_' + scope);
  const bucketCacheKey = AUTH_FAIL_BUCKET_PREFIX_ + bucketSuffix;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return { ok: false, authRequired: true, error: 'Servidor ocupado na autenticação; tente novamente.' };
  }
  try {
    const cache = CacheService.getScriptCache();
    let failCount = 0;
    let globalSurgeCount = 0;
    try {
      failCount = Number(cache.get(bucketCacheKey) || 0) || 0;
      globalSurgeCount = Number(cache.get(AUTH_FAIL_CACHE_KEY_) || 0) || 0;
    } catch (e) {}

    if (failCount >= AUTH_MAX_FAILS_ || globalSurgeCount >= AUTH_GLOBAL_SURGE_MAX_) {
      return {
        ok: false,
        authRequired: true,
        locked: true,
        error: 'Muitas tentativas incorretas nesta sessão. Aguarde 10 minutos antes de tentar novamente.'
      };
    }

    const creds = hzAuthEnsurePasswordHash_();
    if (!creds.configured) {
      return {
        ok: false,
        authRequired: true,
        setupRequired: true,
        error: 'Senha ainda não configurada nesta instalação. Execute configurarSenhaInicial("sua_senha_forte") no Google Apps Script.'
      };
    }

    const candidateHash = creds.version >= 2
      ? hzAuthIteratedHash_(creds.salt, password, AUTH_HASH_ROUNDS_V2_)
      : hzAuthSha256Hex_(creds.salt + ':' + password);

    if (!password || !hzAuthConstantTimeEqual_(candidateHash, creds.hash)) {
      const nextFails = failCount + 1;
      const nextGlobal = globalSurgeCount + 1;
      try {
        cache.put(bucketCacheKey, String(nextFails), AUTH_LOCK_SECONDS_);
        cache.put(AUTH_FAIL_CACHE_KEY_, String(nextGlobal), AUTH_LOCK_SECONDS_);
      } catch (e) {}
      const remaining = Math.max(0, AUTH_MAX_FAILS_ - nextFails);
      return {
        ok: false,
        authRequired: true,
        locked: nextFails >= AUTH_MAX_FAILS_,
        remainingAttempts: remaining,
        error: nextFails >= AUTH_MAX_FAILS_
          ? 'Muitas tentativas incorretas. Acesso temporariamente bloqueado por 10 minutos neste dispositivo.'
          : ('Senha incorreta. ' + remaining + ' tentativa(s) restante(s).')
      };
    }

    try { cache.remove(bucketCacheKey); } catch (e) {}

    // Promove automaticamente hashes legados v1 para v2 iterado sem quebrar o acesso atual.
    if (creds.version < 2) {
      try {
        const props = PropertiesService.getScriptProperties();
        const upgradedSalt = Utilities.getUuid() + ':' + Utilities.getUuid();
        const upgradedHash = hzAuthIteratedHash_(upgradedSalt, password, AUTH_HASH_ROUNDS_V2_);
        props.setProperties({
          [AUTH_SALT_PROP_KEY]: upgradedSalt,
          [AUTH_PASSWORD_HASH_PROP_KEY]: upgradedHash,
          [AUTH_HASH_VERSION_PROP_KEY]: '2'
        }, false);
      } catch (upgradeErr) {}
    }

    const now = Date.now();
    const ttlMs = scope === 'main' ? AUTH_SESSION_TTL_MAIN_MS_ : AUTH_SESSION_TTL_PRIV_MS_;
    const expiresAt = now + ttlMs;
    const rawToken = 'hzs_' + hzAuthSha256Hex_(Utilities.getUuid() + '|' + Utilities.getUuid() + '|' + now);
    const tokenHash = hzAuthSha256Hex_(rawToken);

    const sessions = hzAuthPruneSessions_(hzAuthReadSessions_(), now);
    sessions[tokenHash] = {
      tokenHash: tokenHash,
      scope: scope,
      createdAt: now,
      expiresAt: expiresAt
    };
    hzAuthSaveSessions_(sessions);

    return {
      ok: true,
      sessionToken: rawToken,
      scope: scope,
      expiresAt: expiresAt,
      weakPasswordWarning: AUTH_WEAK_PASSWORDS_SET_.has(password.toLowerCase())
    };
  } finally {
    lock.releaseLock();
  }
}

function hzAuthVerify_(payload) {
  const token = String((payload && payload.token) || '').trim();
  const entry = hzAuthFindValidSession_(token);
  if (!entry) {
    return { ok: true, valid: false, authRequired: true };
  }
  return {
    ok: true,
    valid: true,
    scope: String(entry.scope || 'main'),
    expiresAt: Number(entry.expiresAt || 0)
  };
}

function hzAuthLogout_(payload) {
  const token = String((payload && payload.token) || '').trim();
  if (!token) return { ok: true };
  const lock = LockService.getScriptLock();
  if (lock.tryLock(8000)) {
    try {
      const tokenHash = hzAuthSha256Hex_(token);
      const sessions = hzAuthReadSessions_();
      if (sessions[tokenHash]) {
        delete sessions[tokenHash];
        hzAuthSaveSessions_(hzAuthPruneSessions_(sessions, Date.now()));
      }
    } finally {
      lock.releaseLock();
    }
  }
  return { ok: true };
}

function resolveCanonicalProgressUserId_(rawId) {
  const clean = String(rawId == null ? '' : rawId).trim();
  if (!clean || clean === 'hz_user_principal') {
    return CANONICAL_DEFAULT_PROGRESS_USER_ID_;
  }
  return clean;
}


// ============================================================================
// TAXONOMIA CLÍNICA — NORMALIZAÇÃO DOS METADADOS DE CADA QUESTÃO
// A prova é mantida como origem; especialidade e tema pertencem à questão.
// ============================================================================
function taxonomyTextKeyServer_(value) {
  return String(value == null ? '' : value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[’'`´]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim().replace(/\s+/g, ' ');
}

function taxonomyPlaceholderServer_(value) {
  const key = taxonomyTextKeyServer_(value);
  return !key || /^(teste\d*|test\d*|frita\d*|banana|nao informado|nao classificado|classificacao pendente|sem tema|tema nao informado|undefined|null|nenhum|geral|outros?)$/.test(key);
}

function normalizeTaxonomyPathServer_(value) {
  const raw = Array.isArray(value) ? value : String(value == null ? '' : value).split(/\s*(?:\||›|»|→|\n)\s*/g);
  const parsed = [];
  raw.forEach(function(item) {
    const label = String(item == null ? '' : item).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(?:tema|assunto|tags?)\s*:\s*/i, '').trim()
      .replace(/\s*\((?:CIR|CM|PED|GO|PREV)\}?\s*$/i, '').replace(/\s*\}$/,'').trim()
      .replace(/\b(pré|pre|pós|pos)['’](?=[a-záéíóúãõ])/gi, '$1-');
    const key = taxonomyTextKeyServer_(label);
    if (!label || !key || taxonomyPlaceholderServer_(label)) return;
    parsed.push({ label: label, key: key });
  });
  // Preserva a última ocorrência de um segmento repetido para não perder a folha mais específica.
  const seen = new Set();
  const reversed = [];
  for (let i = parsed.length - 1; i >= 0; i--) {
    if (seen.has(parsed[i].key)) continue;
    seen.add(parsed[i].key); reversed.push(parsed[i].label);
  }
  return reversed.reverse();
}

function normalizeTagFieldServer_(value) {
  if (Array.isArray(value)) {
    const seen = new Set();
    return value.map(function(item) { return String(item == null ? '' : item).replace(/\s+/g, ' ').trim(); })
      .filter(function(label) {
        const key = taxonomyTextKeyServer_(label);
        if (!label || !key || taxonomyPlaceholderServer_(label) || seen.has(key)) return false;
        seen.add(key); return true;
      });
  }
  if (typeof value === 'string' && /[|;]/.test(value)) {
    const parts = value.split(/\s*[|;]\s*/g);
    const seen = new Set();
    return parts.map(function(label) { return String(label || '').replace(/\s+/g, ' ').trim(); })
      .filter(function(label) {
        const key = taxonomyTextKeyServer_(label);
        if (!label || !key || taxonomyPlaceholderServer_(label) || seen.has(key)) return false;
        seen.add(key); return true;
      }).join(' | ');
  }
  return value;
}

function canonicalSpecialtyServer_(value, fallbackTitle, themeRoot) {
  const raw = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  const probe = raw || String(fallbackTitle == null ? '' : fallbackTitle).replace(/\s+/g, ' ').trim();
  const key = taxonomyTextKeyServer_(probe);
  const root = taxonomyTextKeyServer_(themeRoot);
  const areaProbe = root || key;
  // Taxonomia fixa em cinco grandes áreas; subespecialidades conhecidas são agrupadas na área-mãe.
  if (/ginecologia|obstetricia|obstetrica|obstetrico|mastolog|pre natal|puerperio|parto|reproducao humana/.test(areaProbe)) return 'Ginecologia e Obstetrícia';
  if (/^cirurgia(?: |$)|cirurgic|anestesi|ortop|traumat|(?:^| )urolog|neurocirurg|oftalm|otorrino|vascular|toracica|toracico|plastica|coloproct|bucomaxilo/.test(areaProbe)) return 'Cirurgia';
  if (/^pediatria(?: |$)|pediatr|neonat|heb(i|e)atria/.test(areaProbe)) return 'Pediatria';
  if (/^clinica(?: medica)?(?: |$)|medicina interna|cardiolog|neurolog|dermatolog|endocrinolog|gastroenterolog|nefrolog|pneumolog|reumatolog|hematolog|oncolog|infectolog|(?:^| )ist(?: |$)|sifilis|disturbios hidroeletroliticos|geriatr|alerg|imunolog|psiquiatr|medicina intensiva|terapia intensiva/.test(areaProbe)) return 'Clínica Médica';
  if (/preventiva|saude coletiva|saude publica|medicina preventiva|saude mental|epidemiolog|violencia|stealthing|notificacao compulsoria|vigilancia ambiental|saude ambiental|exposicao ambiental|saude sexual|seguranca do paciente|etica medica|saude do trabalhador|promocao da saude|aps|sus|bioestatistica|vigilancia em saude/.test(areaProbe)) return 'Preventiva e Saúde Coletiva';
  if (/medicina de familia|medico de familia|atencao primaria|\bmfc\b/.test(areaProbe)) return 'Medicina de Família e Comunidade';
  if (!key || /^(teste\d*|test\d*|frita\d*|banana|nao informado|nao classificado|classificacao pendente|undefined|null)$/.test(key) || /\b(?:teste\d*|test\d*|frita\d*|banana)\b/.test(key)) return '';
  const sourceLabel = /acesso direto|autoral|revalida|enamed|enare|surce|inep|usp|sus|residencia|\br\s*\+|\br\d\b|hospital|banca/.test(key);
  if (sourceLabel) {
    const cleaned = raw.replace(/^\s*r\s*\+?\s*\d*\s*/i, '').replace(/\s*['’].*$/, '')
      .replace(/\b(?:ENARE|ENAMED|INEP|USP|SUS|SURCE|FMJ|UFCSPA)\b.*$/i, '').replace(/\s+/g, ' ').trim();
    const cleanedKey = taxonomyTextKeyServer_(cleaned);
    if (cleanedKey && !/acesso direto|autoral|revalida|enamed|enare|surce|inep|usp|sus|residencia|hospital|banca|teste\d*|test\d*|frita\d*|banana/.test(cleanedKey)) return canonicalSpecialtyServer_(cleaned, '', '');
  }
  return '';
}

function themeFromTopicLabelServer_(value) {
  const label = String(value == null ? '' : value).trim();
  if (!label) return '';
  if (/^especialidade\b/i.test(label) && /[·•]/.test(label)) return label.split(/[·•]/).slice(1).join(' · ').trim();
  return label;
}

function normalizeQuestionTaxonomyServer_(question, examTitle, examSpecialty) {
  const q = question && typeof question === 'object' && !Array.isArray(question) ? Object.assign({}, question) : {};
  const rawSpecialty = [q.specialty, q.speciality, q.especialidade].map(function(x) { return String(x == null ? '' : x).trim(); }).find(Boolean) || '';
  const rawThemeValue = [q.theme, q.tema, q.topic, q.subtheme, q.subtema, q.subarea, q.subArea]
    .find(function(x) { return Array.isArray(x) ? x.length > 0 : String(x == null ? '' : x).trim() !== ''; });
  const rawTheme = Array.isArray(rawThemeValue) ? rawThemeValue.join(' | ') : String(rawThemeValue == null ? '' : rawThemeValue).trim();
  let sourceTheme = rawTheme;
  let segments = normalizeTaxonomyPathServer_(sourceTheme);
  // Tema vazio/genérico não deve bloquear um topicLabel ou tags válidas.
  if (!segments.length) {
    const topicCandidate = themeFromTopicLabelServer_(q.topicLabel || q.topic_label || q.label || '');
    const topicSegments = normalizeTaxonomyPathServer_(topicCandidate);
    if (topicSegments.length) { sourceTheme = topicCandidate; segments = topicSegments; }
  }
  if (!segments.length) {
    ['tag','topicTag','topic_tag','tags','topicTags','topic_tags','keywords','labels','assuntos','taxonomyTags','temaTags'].some(function(field) {
      const value = q[field];
      const candidate = Array.isArray(value) ? value.join(' | ') : String(value == null ? '' : value).trim();
      const candidateSegments = normalizeTaxonomyPathServer_(candidate);
      if (candidateSegments.length) { sourceTheme = candidate; segments = candidateSegments; return true; }
      return false;
    });
  }

  const themeIsPlaceholder = !!sourceTheme && !segments.length && taxonomyPlaceholderServer_(sourceTheme);
  const rawSpecialtyLooksLikeTest = /teste\d*|test\d*|frita\d*|banana/.test(taxonomyTextKeyServer_(rawSpecialty));
  const originalSpecialty = rawSpecialty || String(examSpecialty || '').trim();
  const specialtySource = (themeIsPlaceholder || rawSpecialtyLooksLikeTest) ? (examSpecialty || '') : (rawSpecialty || examSpecialty || '');
  const themeSpecialtyHint = segments.map(function(segment) { return canonicalSpecialtyServer_('', '', segment); }).find(Boolean) || segments[0] || '';
  const normalizedSpecialty = canonicalSpecialtyServer_(specialtySource, examTitle, themeSpecialtyHint);

  if (rawSpecialty && normalizedSpecialty && rawSpecialty !== normalizedSpecialty && !q.specialtyOriginal) q.specialtyOriginal = rawSpecialty;
  if (normalizedSpecialty) q.specialty = normalizedSpecialty;
  else if (rawSpecialty) {
    // Nunca deixar especialidades avulsas criarem uma sexta área no filtro.
    // O valor original fica preservado para auditoria e revisão manual.
    if (!q.specialtyOriginal) q.specialtyOriginal = rawSpecialty;
    q.specialty = '';
  } else if (!examSpecialty && !canonicalSpecialtyServer_(examTitle, '')) q.specialty = '';

  // A especialidade é o primeiro nível; remover sua repetição do caminho deixa
  // apenas subespecialidade/tema/subtema dentro da área principal.
  let displaySegments = (!themeIsPlaceholder && segments.length) ? segments.slice() : [];
  if (displaySegments.length > 1) {
    const firstKey = taxonomyTextKeyServer_(displaySegments[0]);
    const broadRoots = {
      'Clínica Médica': ['clinica medica', 'medicina interna'],
      'Cirurgia': ['cirurgia'],
      'Ginecologia e Obstetrícia': ['ginecologia', 'obstetricia', 'ginecologia e obstetricia'],
      'Pediatria': ['pediatria'],
      'Preventiva e Saúde Coletiva': ['preventiva e saude coletiva', 'medicina preventiva', 'saude coletiva', 'medicina de familia e comunidade']
    };
    if ((broadRoots[normalizedSpecialty] || []).indexOf(firstKey) >= 0) displaySegments = displaySegments.slice(1);
  }
  // Não herdar o tema da prova: cada questão conserva o seu próprio assunto.
  q.theme = displaySegments.length ? displaySegments.join(' | ') : '';
  if (q.tema !== undefined) q.tema = q.theme;
  if (q.subgroup !== undefined) q.subgroup = q.theme;
  if (q.subgrupo !== undefined) q.subgrupo = q.theme;
  if (q.subarea !== undefined) q.subarea = q.theme;
  if (q.subArea !== undefined) q.subArea = q.theme;

  const tagFields = ['tag','topicTag','topic_tag','tags','topicTags','topic_tags','keywords','labels','assuntos'];
  const seenTags = new Set(displaySegments.map(taxonomyTextKeyServer_));
  const allTags = displaySegments.slice();
  tagFields.forEach(function(field) {
    if (!Object.prototype.hasOwnProperty.call(q, field)) return;
    const value = q[field];
    const entries = Array.isArray(value) ? value
      : (typeof value === 'string' && /[|;]/.test(value) ? value.split(/\s*[|;]\s*/g)
      : (typeof value === 'string' && value.trim() ? [value] : []));
    const cleaned = [];
    entries.forEach(function(item) {
      const label = String(item == null ? '' : item).replace(/\s+/g, ' ').trim();
      const key = taxonomyTextKeyServer_(label);
      if (!label || !key || taxonomyPlaceholderServer_(label) || seenTags.has(key)) return;
      seenTags.add(key); cleaned.push(label); allTags.push(label);
    });
    if (Array.isArray(value)) q[field] = cleaned;
    else if (typeof value === 'string' && /[|;]/.test(value)) q[field] = cleaned.join(' | ');
    else if (typeof value === 'string' && value.trim() && !cleaned.length) q[field] = '';
  });
  q.taxonomyTags = allTags;
  // O topicLabel é metadado, não o enunciado; reconstrói um rótulo único sem tags duplicadas.
  const hadTopicLabel = String(q.topicLabel || q.topic_label || '').trim();
  if (hadTopicLabel) {
    const displaySpecialty = q.specialty || normalizedSpecialty || 'Não classificada';
    const displayTheme = q.theme || 'Classificação pendente';
    q.topicLabel = 'Especialidade ' + displaySpecialty + ' · ' + displayTheme;
    if (q.topic_label !== undefined) q.topic_label = q.topicLabel;
  }
  return q;
}

// =========================================================================
// CACHE SERVICE (Aceleração de leitura nativa do Google)
// =========================================================================

function decodeCacheEntry_(cache, key, rawStr, preloadedMap) {
  if (!rawStr) return null;
  const parsed = JSON.parse(rawStr);
  if (parsed && parsed.__hzChunked === true && parsed.v && parsed.parts > 0) {
    const partKeys = [];
    for (let i = 0; i < parsed.parts; i++) {
      partKeys.push(key + '__p' + parsed.v + '_' + i);
    }
    const missing = preloadedMap
      ? partKeys.filter(function(pk) { return !preloadedMap[pk]; })
      : partKeys;
    const fetched = missing.length ? cache.getAll(missing) : {};
    let joined = '';
    for (let i = 0; i < partKeys.length; i++) {
      const pk = partKeys[i];
      const chunk = (preloadedMap && preloadedMap[pk]) || fetched[pk];
      if (!chunk) return null;
      joined += chunk;
    }
    return JSON.parse(joined);
  }
  return parsed;
}

function putInCache(key, data) {
  try {
    const cache = CacheService.getScriptCache();
    const raw = JSON.stringify(data);
    if (raw.length <= 85000) {
      cache.put(key, raw, 21600); // Guarda por 6 horas
      return;
    }
    // Objetos entre 85 KB e ~3 MB são divididos com nonce para evitar colisão em invalidações.
    const CHUNK = 85000;
    const parts = Math.ceil(raw.length / CHUNK);
    if (parts > 35) return;
    const nonce = Utilities.getUuid().slice(0, 8);
    let batch = {};
    let batchCount = 0;
    for (let i = 0; i < parts; i++) {
      batch[key + '__p' + nonce + '_' + i] = raw.slice(i * CHUNK, (i + 1) * CHUNK);
      batchCount++;
      if (batchCount >= 4) {
        cache.putAll(batch, 21600);
        batch = {};
        batchCount = 0;
      }
    }
    if (batchCount > 0) cache.putAll(batch, 21600);
    cache.put(key, JSON.stringify({ __hzChunked: true, v: nonce, parts: parts }), 21600);
  } catch (e) {
    // Se o CacheService recusar ou faltar cota, segue normalmente via planilha.
  }
}

function getFromCache(key) {
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get(key);
    return decodeCacheEntry_(cache, key, cached, null);
  } catch (e) {
    return null;
  }
}

function getManyFromCache_(keys) {
  const out = {};
  const list = Array.isArray(keys) ? keys.filter(Boolean) : [];
  if (!list.length) return out;
  try {
    const cache = CacheService.getScriptCache();
    const rawMap = cache.getAll(list) || {};
    const neededPartKeys = [];
    const parsedManifests = {};
    list.forEach(function(key) {
      const rawStr = rawMap[key];
      if (!rawStr) return;
      try {
        const parsed = JSON.parse(rawStr);
        if (parsed && parsed.__hzChunked === true && parsed.v && parsed.parts > 0) {
          parsedManifests[key] = parsed;
          for (let i = 0; i < parsed.parts; i++) {
            neededPartKeys.push(key + '__p' + parsed.v + '_' + i);
          }
        } else {
          out[key] = parsed;
        }
      } catch (e) {}
    });
    if (neededPartKeys.length) {
      const preloadedParts = cache.getAll(neededPartKeys) || {};
      Object.keys(parsedManifests).forEach(function(key) {
        try {
          const manifest = parsedManifests[key];
          let joined = '';
          for (let i = 0; i < manifest.parts; i++) {
            const chunk = preloadedParts[key + '__p' + manifest.v + '_' + i];
            if (!chunk) return;
            joined += chunk;
          }
          out[key] = JSON.parse(joined);
        } catch (e) {}
      });
    }
  } catch (e) {}
  return out;
}

function invalidateCache(keys) {
  try {
    CacheService.getScriptCache().removeAll(keys);
  } catch (e) {}
}


// =========================================================================
// ACELERADORES DO BANCO DE PROVAS/QUESTÕES
// Não altera o contrato da API; apenas reduz leituras e exclusões custosas.
// =========================================================================

function examCacheKey(id) {
  return 'getExam_' + String(id || '').trim().replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 180);
}

function invalidateExamCache(id) {
  try {
    const key = examCacheKey(id);
    if (key) CacheService.getScriptCache().remove(key);
  } catch (e) {}
}

// Localiza linhas exatas na coluna indicada sem carregar o JSON inteiro da planilha.
function findExactRows(sheet, column, value, startRow) {
  const firstRow = Number(startRow || 2);
  const lastRow = sheet.getLastRow();
  if (lastRow < firstRow) return [];

  const range = sheet.getRange(firstRow, column, lastRow - firstRow + 1, 1);
  const hits = range
    .createTextFinder(String(value))
    .matchEntireCell(true)
    .findAll();

  return hits
    .map(function (cell) { return cell.getRow(); })
    .sort(function (a, b) { return a - b; });
}

// Apaga grupos contíguos de linhas em poucas operações.
// Na prática, as questões da mesma prova ficam juntas porque são gravadas em bloco.
function deleteRowGroups(sheet, rows) {
  if (!rows || !rows.length) return 0;

  const groups = [];
  let start = rows[0];
  let end = rows[0];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (row === end + 1) {
      end = row;
    } else {
      groups.push([start, end]);
      start = end = row;
    }
  }
  groups.push([start, end]);

  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    sheet.deleteRows(group[0], group[1] - group[0] + 1);
  }

  return rows.length;
}

// Lê grupos contíguos em lote para permitir rollback sem ler a planilha inteira.
function readRowsInGroups_(sheet, rows, width) {
  if (!rows || !rows.length) return [];
  const sorted = rows.slice().sort(function(a, b) { return a - b; });
  const groups = [];
  let start = sorted[0], end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) end = sorted[i];
    else { groups.push([start, end]); start = end = sorted[i]; }
  }
  groups.push([start, end]);
  const out = [];
  groups.forEach(function(group) {
    const block = sheet.getRange(group[0], 1, group[1] - group[0] + 1, width).getValues();
    block.forEach(function(row) { out.push(row); });
  });
  return out;
}

function hzFormatSheetColumnsText_(sheet, startRow, numRows, textCols) {
  if (!sheet || !numRows || numRows < 1 || !textCols || !textCols.length) return;
  const cols = textCols.slice().map(Number).filter(function(c) { return c >= 1; }).sort(function(a, b) { return a - b; });
  if (!cols.length) return;
  let groupStart = cols[0];
  let groupPrev = cols[0];
  for (let i = 1; i <= cols.length; i++) {
    const col = i < cols.length ? cols[i] : -1;
    if (col === groupPrev || col === groupPrev + 1) {
      groupPrev = col;
      continue;
    }
    const span = groupPrev - groupStart + 1;
    const rng = sheet.getRange(startRow, groupStart, numRows, span);
    if (rng && typeof rng.setNumberFormat === 'function') rng.setNumberFormat('@');
    groupStart = col;
    groupPrev = col;
  }
}

function hzNormalizeIsoTimestamp_(value) {
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? '' : value.toISOString();
  }
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(raw)) return raw;
  const ms = Date.parse(raw);
  return isNaN(ms) ? raw : new Date(ms).toISOString();
}

// Grava em bloco. O tamanho normal do banco é pequeno; o fallback em lotes
// mantém segurança caso uma prova excepcionalmente grande seja enviada.
function appendRowsInBatches(sheet, rows, startRow, batchSize, textCols) {
  if (!rows || !rows.length) return 0;

  const BATCH = Number(batchSize || 2000);
  let written = 0;

  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const rowStart = startRow + i;
    if (textCols && textCols.length) {
      hzFormatSheetColumnsText_(sheet, rowStart, batch.length, textCols);
    }
    sheet
      .getRange(rowStart, 1, batch.length, batch[0].length)
      .setValues(batch);
    written += batch.length;
  }

  return written;
}

// =========================================================================
// BANCO
// =========================================================================

function getDatabase() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet(name, headers) {
  const db = getDatabase();
  let sheet = db.getSheetByName(name);

  if (!sheet) {
    sheet = db.insertSheet(name);

    if (headers && headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length)
        .setFontWeight('bold')
        .setBackground('#d9d9d9');
    }
  }

  return sheet;
}

function setupDatabase() {
  getSheet('Provas', [
    'ID (Código)',
    'Título',
    'Qtd Questões',
    'Data de Atualização',
    'Dados JSON'
  ]);

  getSheet('Questoes', [
    'Prova ID',
    'Número',
    'Parte',
    'Total Partes',
    'Dados JSON'
  ]);

  getSheet('Cards', [
    'ID',
    'Especialidade',
    'Badge',
    'Pergunta',
    'Alternativa 1',
    'Alternativa 2',
    'Resposta correta',
    'Conceito-chave',
    'Ativo',
    'Data de Atualização'
  ]);

  getSheet('Tentativas', [
    'ID',
    'Dados JSON'
  ]);

  getSheet('Revisoes', [
    'ID',
    'Dados JSON'
  ]);

  getSheet('Configuracoes', [
    'ID',
    'Dados JSON'
  ]);

  getSheet('EstadoSincronizado', [
    'User ID',
    'Parte',
    'Total Partes',
    'Atualizado em',
    'Dados JSON'
  ]);

  // As estruturas ficam na mesma planilha, em abas separadas.
  organizationSheet();
  setupResumos();
  getAulasSheet_();
  hzMedAulasUpdatesGetSheet_();

  return {
    ok: true,
    message: 'Banco inicializado com sucesso.'
  };
}

// =========================================================================
// TOKEN
// =========================================================================

function validateToken(token, action, resource) {
  return hzAuthRequireScope_(token, action, resource);
}

// =========================================================================
// POST
// =========================================================================

function dispatchBankPostPayload_(payload) {
  let result = {
    ok: false,
    error: 'Ação não reconhecida.'
  };
  const action = String((payload && payload.action) || '').trim();

  switch (action) {
      case 'put':  // Adicionado para suportar o Studio
      case 'save':
        result = saveExam(payload.data || payload);
        break;

      case 'delete': // Adicionado para deletar simulados no Studio
        result = deleteExam(payload.id);
        break;

      case 'list':
        result = listExams();
        break;

      case 'get':
        result = getExam(payload.id);
        break;

      case 'getMany':
      case 'listWithData':
        result = getExamsBatch(payload.ids);
        break;

      // DADOS PESSOAIS: o site usa POST para evitar o limite de URL do JSONP.
      // Estes casos precisam existir também aqui, não apenas no doGet.
      case 'getUserData':
        result = getUserData();
        break;

      case 'getState':
        result = (payload.userId || payload.user_id) ? getProgressStateForUser_(payload) : getUserData();
        break;

      case 'saveQuestion':
        result = saveQuestionProgress_(payload, 'trilha');
        break;

      case 'markChallengeQuestion':
        result = saveQuestionProgress_(payload, 'desafio');
        break;

      case 'saveAnswer':
        result = saveProgressAnswer_(payload);
        break;

      case 'saveChallenge':
        result = saveChallengeRecord_(payload);
        break;

      case 'completeTheme':
        result = completeProgressTheme_(payload);
        break;

      case 'getDiagnosis':
        result = getDiagnosisForUser_(payload);
        break;

      case 'excludeDiagnosisQuestion':
        result = excludeDiagnosisQuestion_(payload);
        break;

      case 'migrateUserProgress':
        result = migrateUserProgress_(payload);
        break;

      case 'saveAttempt':
        result = saveAttempt(payload);
        break;

      case 'saveReview':
        result = saveReview(payload);
        break;

      case 'saveSettings':
        result = (payload.userId || payload.user_id) ? saveUserProgressSettings_(payload) : saveSettings(payload);
        break;

      case 'getUserSyncState':
        result = getUserSyncState(payload);
        break;

      case 'saveUserSyncState':
        result = saveUserSyncState(payload);
        break;

      case 'getAulasCatalog':
        result = getAulasCatalog(payload);
        break;

      case 'syncAulasDrive':
        result = syncAulasDrive(payload);
        break;

      case 'setAulasDriveFolder':
        result = setAulasDriveFolder(payload);
        break;

      case 'getAulasPdfData':
        result = getAulasPdfData(payload);
        break;

      case 'editorListDrivePdfFolders':
        result = editorListDrivePdfFolders(payload);
        break;

      case 'editorUploadDrivePdf':
        result = editorUploadDrivePdf(payload);
        break;

      case 'enableAulasPublicLink':
        result = enableAulasPublicLink(payload);
        break;

      case 'setAulasDriveApiKey':
        result = setAulasDriveApiKey(payload);
        break;

      case 'listAulasUpdates':
        result = listAulasUpdates(payload);
        break;

      case 'getAulaUpdate':
        result = getAulaUpdate(payload);
        break;

      case 'saveAulaUpdate':
        result = saveAulaUpdate(payload);
        break;

      case 'deleteAulaUpdate':
        result = deleteAulaUpdate(payload);
        break;

      case 'getAulasQuestionOverrides':
        result = getAulasQuestionOverrides(payload);
        break;

      case 'saveAulasQuestionOverride':
        result = saveAulasQuestionOverride(payload);
        break;

      case 'resetProgress':
        result = resetProgressStore_(payload);
        break;

      case 'saveExamOrganizationChunk':
        result = saveExamOrganizationChunk(payload);
        break;

      case 'getExamOrganization':
        result = getExamOrganization();
        break;

      case 'deleteAttempt':
        result = deleteAttempt(payload);
        break;

      case 'deleteReview':
        result = deleteReview(payload);
        break;

      case 'clearReviews':
        result = clearReviews();
        break;

      case 'clearHistory':
        result = clearHistory();
        break;

      case 'saveStructuredData':
        result = saveStructuredData(payload);
        break;

      case 'getStructuredData':
        result = getStructuredData();
        break;

      case 'listCards':
      case 'getCards':
        result = listCards();
        break;

      case 'getCard':
        result = getCard(payload.id);
        break;

      case 'saveCard':
        result = saveCard(payload.data);
        break;

      case 'deleteCard':
        result = deleteCard(payload.id);
        break;

      case 'saveCardsBatch':
        result = saveCardsBatch(payload);
        break;

      case 'deleteCardsBatch':
        result = deleteCardsBatch(payload);
        break;

      case 'renameCardGroup':
        result = renameCardGroup(payload);
        break;

      case 'seedSampleCards':
        result = seedSampleCards(payload);
        break;

      case 'setupDatabase':
        result = setupDatabase();
        break;

      default:
        result = {
          ok: false,
          error: 'Ação POST não reconhecida: ' + action
        };
  }

  return result;
}

function doPostBank_(e) {
  let result = {
    ok: false,
    error: 'Ação não reconhecida.'
  };

  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('Nenhum conteúdo POST recebido.');
    }

    const payload = JSON.parse(e.postData.contents || '{}');
    const action = String(payload.action || '').trim();
    const resource = payload.resource || payload.source || payload.target || '';
    validateToken(payload.token, action, resource);
    result = dispatchBankPostPayload_(payload);
  } catch (err) {
    const errMsg = err && err.message ? String(err.message) : String(err);
    result = {
      ok: false,
      authRequired: errMsg.indexOf('AUTH_REQUIRED') !== -1,
      authForbidden: errMsg.indexOf('AUTH_FORBIDDEN') !== -1,
      error: errMsg
    };
  }

  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// GET
// =========================================================================

function dispatchBankGetParams_(p) {
  let result = {
    ok: false,
    error: 'Ação não reconhecida.'
  };
  const action = String((p && p.action) || '').trim();

  switch (action) {

      // -------------------------------------------------------
      // PROVAS
      // -------------------------------------------------------

      case 'list':
        result = listExams();
        break;

      case 'get':
        result = getExam(p.id);
        break;

      case 'getMany':
      case 'listWithData':
        result = getExamsBatch(p.ids || p.idsJson || '');
        break;

      // -------------------------------------------------------
      // USUÁRIO
      // -------------------------------------------------------

      case 'getUserData':
        result = getUserData();
        break;

      case 'getState':
        result = (p.userId || p.user_id) ? getProgressStateForUser_(p) : getUserData();
        break;

      case 'getDiagnosis':
        result = getDiagnosisForUser_(p);
        break;

      case 'getStructuredData':
        result = getStructuredData();
        break;

      case 'saveAttempt':
        result = saveAttempt(p);
        break;

      case 'saveReview':
        result = saveReview(p);
        break;

      case 'saveSettings':
        result = (p.userId || p.user_id) ? saveUserProgressSettings_(p) : saveSettings(p);
        break;

      case 'getUserSyncState':
        result = getUserSyncState(p);
        break;

      case 'saveUserSyncState':
        result = saveUserSyncState(p);
        break;

      case 'getAulasCatalog':
        result = getAulasCatalog(p);
        break;

      case 'syncAulasDrive':
        result = syncAulasDrive(p);
        break;

      case 'setAulasDriveFolder':
        result = setAulasDriveFolder(p);
        break;

      case 'getAulasPdfData':
        result = getAulasPdfData(p);
        break;

      case 'enableAulasPublicLink':
        result = enableAulasPublicLink(p);
        break;

      case 'setAulasDriveApiKey':
        result = setAulasDriveApiKey(p);
        break;

      case 'listAulasUpdates':
        result = listAulasUpdates(p);
        break;

      case 'getAulaUpdate':
        result = getAulaUpdate(p);
        break;

      case 'getAulasQuestionOverrides':
        result = getAulasQuestionOverrides(p);
        break;

      case 'saveExamOrganizationChunk':
        result = saveExamOrganizationChunk(p);
        break;

      case 'getExamOrganization':
        result = getExamOrganization();
        break;

      case 'deleteAttempt':
        result = deleteAttempt(p);
        break;

      case 'deleteReview':
        result = deleteReview(p);
        break;

      case 'clearReviews':
        result = clearReviews();
        break;

      case 'clearHistory':
        result = clearHistory();
        break;

      case 'saveStructuredData':
        result = saveStructuredData(p);
        break;

      // -------------------------------------------------------
      // CARDS
      // -------------------------------------------------------

      case 'listCards':
      case 'getCards':
      case 'cards':
        result = listCards();
        break;

      case 'getCard':
        result = getCard(p.id);
        break;

      case 'saveCard':
        result = saveCardFromParams(p);
        break;

      case 'deleteCard':
        result = deleteCard(p);
        break;

      // -------------------------------------------------------
      // BANCO
      // -------------------------------------------------------

      case 'setupDatabase':
        result = setupDatabase();
        break;

      default:
        result = {
          ok: false,
          error: 'Ação GET não reconhecida: ' + action
        };
  }

  return result;
}

function doGetBank_(e) {
  let result = {
    ok: false,
    error: 'Ação não reconhecida.'
  };

  try {
    const p = e && e.parameter ? e.parameter : {};
    const action = String(p.action || '').trim();
    const resource = p.resource || p.source || p.target || '';
    validateToken(p.token, action, resource);
    result = dispatchBankGetParams_(p);
  } catch (err) {
    const errMsg = err && err.message ? String(err.message) : String(err);
    result = {
      ok: false,
      authRequired: errMsg.indexOf('AUTH_REQUIRED') !== -1,
      authForbidden: errMsg.indexOf('AUTH_FORBIDDEN') !== -1,
      error: errMsg
    };
  }

  // =========================================================================
  // JSONP
  // =========================================================================

  if (
    e &&
    e.parameter &&
    e.parameter.callback
  ) {
    const callback = String(
      e.parameter.callback
    ).replace(/[^\w.$]/g, '');

    if (callback) {
      return ContentService
        .createTextOutput(
          callback + '(' + JSON.stringify(result) + ')'
        )
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
  }

  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

// =========================================================================
// PROVAS — SALVAR
// =========================================================================

function saveExam(data) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Outra gravação do banco está em andamento. Aguarde alguns segundos e tente novamente.');
  try {
    return saveExamUnlocked_(data);
  } finally {
    lock.releaseLock();
  }
}

function saveExamUnlocked_(data) {
  if (!data || typeof data !== 'object') {
    throw new Error('Dados da prova inválidos.');
  }

  const code = String(
    data.code ||
    data.id ||
    data.examId ||
    ''
  ).trim();

  if (!code) {
    throw new Error('A prova não possui código/ID.');
  }

  const questions = (Array.isArray(data.questions) ? data.questions : [])
    .map(function(question) {
      return normalizeQuestionTaxonomyServer_(question, data.title || data.name || '', data.specialty || data.speciality || data.especialidade || '');
    });

  const title = String(
    data.title ||
    data.name ||
    code
  ).trim();

  const now = new Date().toISOString();

  const metadata = Object.assign({}, data);

  delete metadata.questions;
  delete metadata.pdfBytes;

  // -------------------------------------------------------
  // PROVAS
  // -------------------------------------------------------

  const provas = getSheet('Provas', [
    'ID (Código)',
    'Título',
    'Qtd Questões',
    'Data de Atualização',
    'Dados JSON'
  ]);

  const provaRows = findExactRows(provas, 1, code, 2);
  const previousExamRecord = provaRows.length ? provas.getRange(provaRows[0], 1, 1, 5).getValues()[0] : null;

  const questoes = getSheet('Questoes', [
    'Prova ID',
    'Número',
    'Parte',
    'Total Partes',
    'Dados JSON'
  ]);
  const oldQuestionRows = findExactRows(questoes, 1, code, 2);
  const previousQuestionData = readRowsInGroups_(questoes, oldQuestionRows, 5);

  const record = [
    code,
    title,
    questions.length,
    now,
    JSON.stringify(metadata)
  ];

  try {
    if (provaRows.length) {
      // Em caso de duplicidade antiga, atualiza a primeira ocorrência e preserva as demais.
      hzFormatSheetColumnsText_(provas, provaRows[0], 1, [1, 2, 4, 5]);
      provas.getRange(provaRows[0], 1, 1, 5).setValues([record]);
    } else {
      const nextProvaRow = Math.max(2, provas.getLastRow() + 1);
      hzFormatSheetColumnsText_(provas, nextProvaRow, 1, [1, 2, 4, 5]);
      provas.getRange(nextProvaRow, 1, 1, 5).setValues([record]);
    }

    if (oldQuestionRows.length) deleteRowGroups(questoes, oldQuestionRows);

  const output = [];

  questions.forEach(function(question, index) {
    let number;

    if (question && question.number != null) {
      number = Number(question.number);
    } else if (
      question &&
      question.questionNumber != null
    ) {
      number = Number(question.questionNumber);
    } else if (
      question &&
      question.index != null
    ) {
      number = Number(question.index);
    } else {
      number = index + 1;
    }

    if (!number || number < 1) {
      number = index + 1;
    }

    const json = JSON.stringify(question);
    // Divisão em partes segura contra fórmulas (=, +, -, @, ') e abaixo do limite de célula do Sheets.
    const parts = hzSafeChunkText_(json, CHUNK_SIZE);

    parts.forEach(function(part, partIndex) {
      output.push([
        code,
        number,
        partIndex + 1,
        parts.length,
        part
      ]);
    });
  });

    if (output.length) {
      appendRowsInBatches(questoes, output, questoes.getLastRow() + 1, 2000, [1, 5]);
    }
    SpreadsheetApp.flush();
  } catch (writeError) {
    const rollbackErrors = [];
    try {
      const currentQuestionRows = findExactRows(questoes, 1, code, 2);
      if (currentQuestionRows.length) deleteRowGroups(questoes, currentQuestionRows);
      if (previousQuestionData.length) appendRowsInBatches(questoes, previousQuestionData, questoes.getLastRow() + 1, 2000, [1, 5]);
      SpreadsheetApp.flush();
    } catch (rollbackQuestionError) {
      rollbackErrors.push('questões: ' + (rollbackQuestionError && rollbackQuestionError.message ? rollbackQuestionError.message : String(rollbackQuestionError)));
    }
    try {
      const currentProofRows = findExactRows(provas, 1, code, 2);
      if (previousExamRecord) {
        if (currentProofRows.length) {
          hzFormatSheetColumnsText_(provas, currentProofRows[0], 1, [1, 2, 4, 5]);
          provas.getRange(currentProofRows[0], 1, 1, 5).setValues([previousExamRecord]);
        } else {
          const rbRow = Math.max(2, provas.getLastRow() + 1);
          hzFormatSheetColumnsText_(provas, rbRow, 1, [1, 2, 4, 5]);
          provas.getRange(rbRow, 1, 1, 5).setValues([previousExamRecord]);
        }
      } else if (currentProofRows.length) {
        deleteRowGroups(provas, currentProofRows);
      }
      SpreadsheetApp.flush();
    } catch (rollbackExamError) {
      rollbackErrors.push('metadados da prova: ' + (rollbackExamError && rollbackExamError.message ? rollbackExamError.message : String(rollbackExamError)));
    }
    invalidateCache(['listExams_cache']);
    invalidateExamCache(code);
    const detail = writeError && writeError.message ? writeError.message : String(writeError);
    if (rollbackErrors.length) {
      throw new Error('Falha ao salvar a prova (' + detail + '). O rollback também encontrou erro: ' + rollbackErrors.join('; ') + '. Confira as abas Backup_Provas_* e Backup_Questoes_* antes de tentar novamente.');
    }
    throw new Error('Falha ao salvar a prova. Os dados anteriores desta prova foram restaurados. Detalhe: ' + detail);
  }

  // Remove eventual sobreposição/tombstone antigo do Editor para a mesma prova.
  hzMedEditorClearOverrideUnlocked_(code);

  // A lista geral e o cache da prova alterada precisam ser invalidados.
  invalidateCache(['listExams_cache']);
  invalidateExamCache(code);

  return {
    ok: true,
    msg: 'Prova salva no banco central com sucesso.',
    id: code,
    questionCount: questions.length,
    storage: 'Google Sheets'
  };
}
// ============================================================================
// MIGRAÇÃO MANUAL DO BANCO EXISTENTE — EXECUTAR UMA ÚNICA VEZ NO EDITOR
// Cria cópias de segurança das abas Provas e Questoes antes de normalizar.
// Não mexe em enunciados, alternativas, gabaritos, comentários, imagens ou IDs.
// ============================================================================
function normalizarTaxonomiaBanco() {
  const db = getDatabase();
  const provas = db.getSheetByName('Provas');
  const questoes = db.getSheetByName('Questoes');
  if (!provas || !questoes) throw new Error('As abas Provas e Questoes precisam existir antes da migração.');
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd_HHmmss_SSS');
  const uniqueSheetName = function(base) {
    let name = base.slice(0, 99), suffix = 1;
    while (db.getSheetByName(name)) {
      const tail = '_' + suffix++;
      name = base.slice(0, 99 - tail.length) + tail;
    }
    return name;
  };
  provas.copyTo(db).setName(uniqueSheetName('Backup_Provas_' + stamp));
  questoes.copyTo(db).setName(uniqueSheetName('Backup_Questoes_' + stamp));

  invalidateCache(['listExams_cache']);
  const last = provas.getLastRow();
  const rows = last > 1 ? provas.getRange(2, 1, last - 1, 4).getValues() : [];
  const proofRecords = rows.map(function(row) {
    return { id: String(row[0] || '').trim(), expectedQuestions: Number(row[2] || 0) };
  }).filter(function(record) { return !!record.id; });
  let examsUpdated = 0;
  let questionsUpdated = 0;
  const errors = [];

  proofRecords.forEach(function(proof) {
    const id = proof.id;
    try {
      invalidateExamCache(id);
      const loaded = getExam(id);
      if (!loaded || !loaded.ok || !loaded.found || !loaded.data) throw new Error('A prova não pôde ser reconstruída.');
      const exam = loaded.data;
      const before = Array.isArray(exam.questions) ? exam.questions.length : 0;
      // Não sobrescrever uma prova se a leitura/reconstrução perdeu alguma questão.
      if (proof.expectedQuestions > 0 && before !== proof.expectedQuestions) {
        throw new Error('Proteção acionada: foram reconstruídas ' + before + ' questões, mas a aba Provas registra ' + proof.expectedQuestions + '. Esta prova não foi modificada.');
      }
      exam.questions = (Array.isArray(exam.questions) ? exam.questions : []).map(function(question) {
        return normalizeQuestionTaxonomyServer_(question, exam.title || '', exam.specialty || '');
      });
      const result = saveExam(exam);
      if (!result || !result.ok) throw new Error((result && result.error) || 'O banco não confirmou a gravação.');
      examsUpdated++;
      questionsUpdated += before;
    } catch (err) {
      errors.push(id + ': ' + (err && err.message ? err.message : String(err)));
    }
  });
  invalidateCache(['listExams_cache']);
  return {
    ok: errors.length === 0,
    message: errors.length ? 'Migração concluída com avisos; consulte errors.' : 'Taxonomia normalizada. As cópias de segurança estão nas abas Backup_Provas_* e Backup_Questoes_*.',
    examsUpdated: examsUpdated,
    questionsUpdated: questionsUpdated,
    backupTimestamp: stamp,
    errors: errors
  };
}

// =========================================================================
// PROVAS — EXCLUIR
// =========================================================================

function deleteExam(id) {
  const examId = String(id || '').trim();

  if (!examId) {
    return { ok: false, error: 'ID da prova não informado.' };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Outra operação de prova está em andamento. Aguarde alguns segundos.');
  }
  try {
    const provas = getSheet('Provas');
    const provaRows = findExactRows(provas, 1, examId, 2);

    if (provaRows.length) {
      deleteRowGroups(provas, provaRows);
    }

    const questoes = getSheet('Questoes');
    const questionRows = findExactRows(questoes, 1, examId, 2);

    if (questionRows.length) {
      deleteRowGroups(questoes, questionRows);
    }

    hzMedEditorClearOverrideUnlocked_(examId);
    SpreadsheetApp.flush();
    invalidateCache(['listExams_cache']);
    invalidateExamCache(examId);

    return { ok: true, deleted: examId };
  } finally {
    lock.releaseLock();
  }
}
// =========================================================================
// PROVAS — LISTAR (Otimizado com Cache)
// =========================================================================

function listExams() {
  const cachedData = getFromCache('listExams_cache');
  if (cachedData) return cachedData;

  const sheet = getSheet('Provas', [
    'ID (Código)',
    'Título',
    'Qtd Questões',
    'Data de Atualização',
    'Dados JSON'
  ]);

  const lastRow = sheet.getLastRow();
  const data = lastRow > 1
    ? sheet.getRange(2, 1, lastRow - 1, 4).getValues()
    : [];

  const exams = [];

  for (let i = 0; i < data.length; i++) {
    const id = String(data[i][0] || '').trim();
    if (!id) continue;

    exams.push({
      id: id,
      title: String(data[i][1] || id),
      questionCount: Number(data[i][2] || 0),
      updatedAt: data[i][3] || '',
      deleted: false
    });
  }

  const result = {
    ok: true,
    stores: {
      exams: exams
    },
    exams: exams
  };

  putInCache('listExams_cache', result);

  return result;
}
// =========================================================================
// PROVAS — ABRIR
// =========================================================================

function getExam(id) {
  const examId = String(id || '').trim();

  if (!examId) {
    return {
      ok: false,
      error: 'ID da prova não informado.'
    };
  }

  // Aberturas repetidas da mesma prova ficam muito mais rápidas.
  const cached = getFromCache(examCacheKey(examId));
  if (cached) return cached;

  const provas = getSheet('Provas');
  const provaRows = findExactRows(provas, 1, examId, 2);

  if (!provaRows.length) {
    return {
      ok: true,
      found: false
    };
  }

  // Lê somente a linha encontrada, e não a coluna JSON inteira da planilha.
  const data = provas.getRange(provaRows[0], 1, 1, 5).getValues();
  const row = data[0];

  let metadata = {};

  try {
    metadata = row[4]
      ? JSON.parse(row[4])
      : {};
  } catch (err) {
    metadata = {};
  }

  metadata = Object.assign({}, metadata, {
    id: metadata.id || examId,
    code: metadata.code || examId,
    title:
      metadata.title ||
      row[1] ||
      examId,
    updatedAt:
      metadata.updatedAt ||
      row[3] ||
      ''
  });

  // -------------------------------------------------------
  // QUESTÕES DA PROVA
  // -------------------------------------------------------

  const questoes = getSheet('Questoes');
  const hitRows = findExactRows(questoes, 1, examId, 2);
  const grouped = {};

  if (hitRows.length) {
    // As questões normalmente foram gravadas juntas. Assim, em vez de ler
    // toda a planilha, lemos apenas o intervalo necessário.
    const minRow = hitRows[0];
    const maxRow = hitRows[hitRows.length - 1];
    const qData = questoes
      .getRange(minRow, 1, maxRow - minRow + 1, 5)
      .getValues();

    for (let i = 0; i < qData.length; i++) {
      if (String(qData[i][0]) !== examId) continue;

      const number = String(qData[i][1]);

      if (!grouped[number]) {
        grouped[number] = [];
      }

      grouped[number].push({
        part: Number(qData[i][2]) || 1,
        total: Number(qData[i][3]) || 1,
        json: String(qData[i][4] || '')
      });
    }
  }

  const questions = [];

  Object.keys(grouped)
    .sort(function(a, b) {
      return Number(a) - Number(b);
    })
    .forEach(function(number) {
      const parts = grouped[number].sort(function(a, b) {
        return a.part - b.part;
      });

      const json = parts
        .map(function(p) {
          return p.json;
        })
        .join('');

      try {
        questions.push(JSON.parse(json));
      } catch (err) {
        console.warn(
          'Questão inválida: ' +
          examId +
          ' / ' +
          number
        );
      }
    });

  metadata.questions = questions;

  const result = {
    ok: true,
    found: true,
    data: metadata
  };

  putInCache(examCacheKey(examId), result);

  return result;
}
// =========================================================================
// PROVAS — ABRIR EM LOTE (acelera a sincronização do index)
// =========================================================================
function getExamsBatch(ids) {
  let list = ids;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch (e) { list = String(list || '').split(','); }
  }
  if (!Array.isArray(list)) list = [];

  const wantedIds = [];
  const wanted = new Set();
  list.forEach(function (rawId) {
    const id = String(rawId || '').trim();
    if (!id || wanted.has(id)) return;
    wanted.add(id);
    wantedIds.push(id);
  });

  if (!wantedIds.length) {
    return { ok: true, exams: [] };
  }

  const cachedById = {};
  const cacheKeys = wantedIds.map(examCacheKey);
  const cachedMap = getManyFromCache_(cacheKeys);
  wantedIds.forEach(function (examId, idx) {
    const hit = cachedMap[cacheKeys[idx]];
    if (hit && hit.ok !== false && hit.found !== false && hit.data && Array.isArray(hit.data.questions)) {
      cachedById[examId] = hit.data;
    }
  });

  const missingIds = wantedIds.filter(function (id) { return !cachedById[id]; });

  if (missingIds.length === 1) {
    const single = getExam(missingIds[0]);
    if (single && single.ok && single.found && single.data) {
      cachedById[missingIds[0]] = single.data;
    }
  } else if (missingIds.length > 1) {
    const missingSet = new Set(missingIds);
    const provas = getSheet('Provas');
    const pLast = provas.getLastRow();
    const pRows = pLast > 1
      ? provas.getRange(2, 1, pLast - 1, 5).getValues()
      : [];

    const metaById = {};
    for (let i = 0; i < pRows.length; i++) {
      const id = String(pRows[i][0] || '').trim();
      if (!id || !missingSet.has(id)) continue;

      let metadata = {};
      try {
        metadata = pRows[i][4] ? JSON.parse(pRows[i][4]) : {};
      } catch (e) {
        metadata = {};
      }

      metadata = Object.assign({}, metadata, {
        id: metadata.id || id,
        code: metadata.code || id,
        title: metadata.title || pRows[i][1] || id,
        updatedAt: metadata.updatedAt || pRows[i][3] || ''
      });

      metaById[id] = metadata;
    }

    if (Object.keys(metaById).length) {
      const questoes = getSheet('Questoes');
      const qLast = questoes.getLastRow();
      const qRows = qLast > 1
        ? questoes.getRange(2, 1, qLast - 1, 5).getValues()
        : [];

      const grouped = {};
      for (let i = 0; i < qRows.length; i++) {
        const examId = String(qRows[i][0] || '').trim();
        if (!missingSet.has(examId) || !metaById[examId]) continue;

        const number = String(qRows[i][1] || '');
        if (!grouped[examId]) grouped[examId] = {};
        if (!grouped[examId][number]) grouped[examId][number] = [];

        grouped[examId][number].push({
          part: Number(qRows[i][2]) || 1,
          total: Number(qRows[i][3]) || 1,
          json: String(qRows[i][4] || '')
        });
      }

      Object.keys(metaById).forEach(function (examId) {
        const metadata = metaById[examId];
        const numbers = Object.keys(grouped[examId] || {}).sort(function (a, b) {
          return Number(a) - Number(b);
        });

        const questions = [];
        numbers.forEach(function (number) {
          const parts = grouped[examId][number].sort(function (a, b) {
            return a.part - b.part;
          });
          const json = parts.map(function (p) { return p.json; }).join('');
          try {
            questions.push(JSON.parse(json));
          } catch (e) {
            console.warn('Questão inválida no lote: ' + examId + ' / ' + number);
          }
        });

        metadata.questions = questions;
        cachedById[examId] = metadata;
        putInCache(examCacheKey(examId), { ok: true, found: true, data: metadata });
      });
    }
  }

  const exams = [];
  wantedIds.forEach(function (examId) {
    if (!cachedById[examId]) return;
    exams.push({
      ok: true,
      found: true,
      id: examId,
      data: cachedById[examId]
    });
  });

  return { ok: true, exams: exams };
}

// =========================================================================
// CARDS
// =========================================================================

function cardsSheet() {
  return getSheet('Cards', [
    'ID',
    'Especialidade',
    'Badge',
    'Pergunta',
    'Alternativa 1',
    'Alternativa 2',
    'Resposta correta',
    'Conceito-chave',
    'Ativo',
    'Data de Atualização'
  ]);
}

// =========================================================================
// CARD — RESPOSTA
// =========================================================================

function parseCardCorrect(answer, options) {

  const a = String(
    answer == null ? '' : answer
  ).trim();

  const low = a.toLowerCase();

  if (
    a === 'A' ||
    a === 'a' ||
    a === '1' ||
    low === 'alternativa 1' ||
    low === 'opção 1' ||
    low === 'opcao 1'
  ) {
    return 0;
  }

  if (
    a === 'B' ||
    a === 'b' ||
    a === '2' ||
    low === 'alternativa 2' ||
    low === 'opção 2' ||
    low === 'opcao 2'
  ) {
    return 1;
  }

  const idx = options.findIndex(function(option) {
    return String(option)
      .trim()
      .toLowerCase() === low;
  });

  if (idx === 0 || idx === 1) {
    return idx;
  }

  return 0;
}

// =========================================================================
// CARD — ATIVO
// =========================================================================

function isCardActive(value) {

  const s = String(
    value == null ? '' : value
  ).trim().toLowerCase();

  if (!s) {
    return true;
  }

  return !(
    s === 'false' ||
    s === '0' ||
    s === 'não' ||
    s === 'nao' ||
    s === 'inativo' ||
    s === 'off'
  );
}

// =========================================================================
// CARD — LINHA → OBJETO
// =========================================================================

function cardRowToObject(row, fallbackId) {

  const id = String(
    row[0] ||
    fallbackId ||
    Utilities.getUuid()
  ).trim();

  const category = String(
    row[1] ||
    'Geral'
  ).trim() || 'Geral';

  const badge = String(
    row[2] ||
    'Revisão'
  ).trim() || 'Revisão';

  const title = String(
    row[3] ||
    ''
  ).trim();

  const option1 = String(
    row[4] ||
    ''
  ).trim();

  const option2 = String(
    row[5] ||
    ''
  ).trim();

  const options = [
    option1,
    option2
  ];

  const hasOptions = !!(option1 && option2);
  const rawAnswer = String(row[6] || '').trim();
  const isLetterOrIndexAnswer = /^(a|b|0|1|2)$/i.test(rawAnswer);
  const correct = hasOptions
    ? parseCardCorrect(rawAnswer, options)
    : -1;
  const answerLetter = hasOptions
    ? (correct === 0 ? 'A' : 'B')
    : '';
  const answerText = hasOptions
    ? ((!rawAnswer || isLetterOrIndexAnswer) ? (String(options[correct] || '').trim() || answerLetter) : rawAnswer)
    : rawAnswer;

  const concept = String(
    row[7] ||
    ''
  ).trim();

  const active = isCardActive(
    row[8]
  );

  const updatedAt = row[9] || '';

  return {

    id: id,

    category: category,
    specialty: category,
    speciality: category,
    especialidade: category,

    badge: badge,
    theme: badge,
    tema: badge,

    title: title,
    question: title,
    pergunta: title,

    options: options,
    alternatives: options,
    hasOptions: hasOptions,

    option1: option1,
    option2: option2,

    alternativa1: option1,
    alternativa2: option2,

    correct: correct,

    answer: hasOptions ? answerLetter : answerText,

    answerKey: answerLetter,

    answerText: answerText,

    correctAnswer: hasOptions ? answerLetter : answerText,

    respostaCorreta: answerText,

    concept: concept,
    conceito: concept,
    conceitoChave: concept,

    active: active,

    updatedAt: updatedAt
  };
}

const HZ_DEFAULT_FLASHCARDS = [
  {
    id: 'fc_seed_cm_sta',
    specialty: 'Clínica Médica',
    theme: 'Hematologia: Síndrome torácica aguda',
    question: 'Como se define a síndrome torácica aguda (STA) na anemia falciforme?',
    option1: 'Infiltrado pulmonar novo no RX + febre e/ou sintomas respiratórios',
    option2: 'Hemoglobina < 5 g/dL isolada com reticulocitopenia aguda',
    answer: 'Infiltrado pulmonar novo no RX + febre e/ou sintomas respiratórios',
    concept: 'A STA é emergência na doença falciforme definida por novo infiltrado pulmonar associado a febre ou sintomas respiratórios (dor torácica, dispneia, tosse, hipóxia). Exige internação, hidratação cautelosa, analgesia, oxigenoterapia se SpO2 < 95%, antibioticoterapia (betalactâmico + macrolídeo) e considerar transfusão / exsanguíneo.'
  },
  {
    id: 'fc_seed_ped_reanimacao',
    specialty: 'Pediatria',
    theme: 'Neonatologia: Reanimação neonatal',
    question: 'RN a termo nasce hipotônico e em apneia; após 30s de passos iniciais continua em apneia ou FC < 100 bpm. Conduta imediata:',
    option1: 'Iniciar ventilação com pressão positiva (VPP) em ar ambiente (FiO2 21%)',
    option2: 'Iniciar compressões torácicas 3:1 associadas a adrenalina',
    answer: 'Iniciar ventilação com pressão positiva (VPP) em ar ambiente (FiO2 21%)',
    concept: 'Na reanimação neonatal (>= 34 semanas), a VPP é a intervenção mais importante e deve ser iniciada no 1º minuto (Golden Minute) em ar ambiente (21%) se apneia, respiração irregular ou FC < 100 bpm após aquecer, secar e desobstruir vias aéreas.'
  },
  {
    id: 'fc_seed_cg_trauma_cervical',
    specialty: 'Cirurgia',
    theme: 'Trauma: Trauma cervical',
    question: 'Paciente vítima de ferimento penetrante em zona II do pescoço com sangramento ativo pulsátil e hematoma em expansão. Conduta imediata:',
    option1: 'Exploração cirúrgica imediata em centro cirúrgico',
    option2: 'Angiotomografia cervical e observação seriada em UTI',
    answer: 'Exploração cirúrgica imediata em centro cirúrgico',
    concept: 'Sinais duros de lesão vascular/aerodigestiva (sangramento pulsátil, hematoma em expansão, choque refratário, sopro/frêmito, enfisema subcutâneo maciço, hemoptise) indicam cervicotomia exploradora imediata, independentemente da zona.'
  },
  {
    id: 'fc_seed_prev_notificacao',
    specialty: 'Preventiva',
    theme: 'Vigilância: Doenças de notificação compulsória',
    question: 'Gestante atendida na UBS com quadro agudo de sarampo confirmado/suspeito. Qual a periodicidade de notificação ao SINAN?',
    option1: 'Notificação compulsória imediata (em até 24 horas)',
    option2: 'Notificação compulsória semanal pela vigilância municipal',
    answer: 'Notificação compulsória imediata (em até 24 horas)',
    concept: 'Casos suspeitos ou confirmados de doenças exantemáticas (sarampo e rubéola), meningites, raiva, cólera, febre amarela, botulismo e eventos adversos graves exigem notificação imediata em até 24 horas pelo meio mais rápido disponível.'
  },
  {
    id: 'fc_seed_go_eclampsia',
    specialty: 'Ginecologia e Obstetrícia',
    theme: 'Obstetrícia: Síndromes hipertensivas',
    question: 'Gestante no terceiro trimestre com cefaleia intensa, visão turva e PA de 160x110 mmHg deve receber imediatamente:',
    option1: 'Sulfato de magnésio para prevenção de convulsões',
    option2: 'Nifedipina oral isolada para prevenção de convulsões',
    answer: 'Sulfato de magnésio para prevenção de convulsões',
    concept: 'Sinais de iminência de eclâmpsia (cefaleia, escotomas/visão turva, epigastralgia) associados à hipertensão grave exigem sulfato de magnésio imediato (esquema Pritchard ou Zuspan) para prevenção/tratamento de convulsões, além de anti-hipertensivo (hidralazina IV ou nifedipino VO) e estabilização materna.'
  }
];

function normalizeCardInputToRow_(rawData, nowIso) {
  const data = rawData && typeof rawData === 'object' ? rawData : {};
  const id = String(
    data.id ||
    data.cardId ||
    Utilities.getUuid()
  ).trim() || Utilities.getUuid();

  const category = String(
    data.category ||
    data.specialty ||
    data.speciality ||
    data.especialidade ||
    data.area ||
    'Geral'
  ).trim() || 'Geral';

  const badge = String(
    data.theme ||
    data.tema ||
    data.badge ||
    data.subarea ||
    data.subárea ||
    data.subArea ||
    data.tag ||
    'Revisão'
  ).trim() || 'Revisão';

  const title = String(
    data.title ||
    data.question ||
    data.pergunta ||
    data.enunciado ||
    ''
  ).trim();

  if (!title) {
    throw new Error('O Card precisa ter uma Pergunta.');
  }

  let options = [];
  if (Array.isArray(data.options)) {
    options = data.options.map(function(v) { return String(v == null ? '' : v).trim(); }).slice(0, 2);
  } else if (Array.isArray(data.alternatives)) {
    options = data.alternatives.map(function(v) { return String(v == null ? '' : v).trim(); }).slice(0, 2);
  } else {
    options = [
      String(data.option1 || data.alternativa1 || data.alternative1 || data.a || '').trim(),
      String(data.option2 || data.alternativa2 || data.alternative2 || data.b || '').trim()
    ];
  }
  const opt1 = String(options[0] || '').trim();
  const opt2 = String(options[1] || '').trim();
  const hasOptions = !!(opt1 && opt2);

  let answer = '';
  const answerCandidates = [
    data.answerText,
    data.respostaCorreta,
    data['Resposta Correta'],
    data['Resposta correta'],
    data.correctAnswer,
    data.answer,
    data.answerKey,
    data.correct
  ];
  for (let c = 0; c < answerCandidates.length; c++) {
    if (answerCandidates[c] !== undefined && answerCandidates[c] !== null && String(answerCandidates[c]).trim() !== '') {
      answer = answerCandidates[c];
      break;
    }
  }

  let storedAnswer = '';
  if (hasOptions) {
    const rawAnsTrim = String(answer == null ? '' : answer).trim();
    const rawAnsNorm = rawAnsTrim.toLowerCase();
    if (
      !rawAnsTrim ||
      /^(a|b|0|1|2|alt(?:ernativa)?\s*[12ab])$/i.test(rawAnsTrim) ||
      rawAnsNorm === opt1.toLowerCase() ||
      rawAnsNorm === opt2.toLowerCase()
    ) {
      const correct = parseCardCorrect(answer, [opt1, opt2]);
      storedAnswer = correct === 0 ? 'A' : 'B';
    } else {
      storedAnswer = rawAnsTrim;
    }
  } else {
    storedAnswer = String(answer == null ? '' : answer).trim();
    if (!storedAnswer) {
      throw new Error('O Flashcard precisa ter uma Resposta correta.');
    }
  }

  const concept = String(
    data.concept ||
    data.conceito ||
    data.conceitoChave ||
    data['Conceito-chave'] ||
    data.explanation ||
    data.explicacao ||
    ''
  ).trim();

  const active = (data.active === false || data.ativo === false) ? false : true;
  const updatedAt = nowIso || new Date().toISOString();

  return [
    id,
    category,
    badge,
    title,
    opt1,
    opt2,
    storedAnswer,
    concept,
    active,
    updatedAt
  ];
}

function seedDefaultFlashcardsIfNeeded_(sheet) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('HZ_CARDS_SEEDED_V1') === '1') return false;
  if (sheet.getLastRow() > 1) {
    props.setProperty('HZ_CARDS_SEEDED_V1', '1');
    return false;
  }
  const nowIso = new Date().toISOString();
  const rows = HZ_DEFAULT_FLASHCARDS.map(function(card) {
    return normalizeCardInputToRow_(card, nowIso);
  });
  if (rows.length) {
    hzFormatSheetColumnsText_(sheet, 2, rows.length, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
    sheet.getRange(2, 1, rows.length, 10).setValues(rows);
  }
  props.setProperty('HZ_CARDS_SEEDED_V1', '1');
  return true;
}

// =========================================================================
// CARDS — LISTAR (Otimizado com Cache)
// =========================================================================

function listCards() {

  const cachedData = getFromCache('listCards_cache');
  if (cachedData) return cachedData;

  const sheet = cardsSheet();
  let data = sheet.getDataRange().getValues();
  if (data.length <= 1 && seedDefaultFlashcardsIfNeeded_(sheet)) {
    data = sheet.getDataRange().getValues();
  }

  const cards = [];

  let latest = 0;
  let ignored = 0;

  for (let i = 1; i < data.length; i++) {

    const row = data[i];

    const id = String(
      row[0] || ''
    ).trim();

    const title = String(
      row[3] || ''
    ).trim();

    const opt1 = String(
      row[4] || ''
    ).trim();

    const opt2 = String(
      row[5] || ''
    ).trim();

    // Linha vazia
    if (
      !id &&
      !title &&
      !opt1 &&
      !opt2
    ) {
      continue;
    }

    // Inativo
    if (!isCardActive(row[8])) {
      ignored++;
      continue;
    }

    // Sem pergunta
    if (!title) {
      ignored++;
      continue;
    }

    const card = cardRowToObject(
      row,
      i
    );

    cards.push(card);

    const timestamp = Date.parse(
      String(card.updatedAt || '')
    ) || 0;

    if (timestamp > latest) {
      latest = timestamp;
    }
  }

  const updatedAt = latest
    ? new Date(latest).toISOString()
    : '';

  const result = {
    ok: true,
    cards: cards,
    count: cards.length,
    total: cards.length,
    updatedAt: updatedAt,
    ignored: ignored
  };

  putInCache('listCards_cache', result);

  return result;
}

// =========================================================================
// CARD — BUSCAR UM
// =========================================================================

function getCard(id) {

  const cardId = String(
    id || ''
  ).trim();

  if (!cardId) {
    return {
      ok: false,
      error: 'ID do Card não informado.'
    };
  }

  const sheet = cardsSheet();
  const rows = sheet.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {

    if (
      String(rows[i][0] || '').trim() === cardId
    ) {

      if (!isCardActive(rows[i][8])) {
        return {
          ok: true,
          found: false,
          inactive: true
        };
      }

      return {
        ok: true,
        found: true,
        card: cardRowToObject(
          rows[i],
          i
        )
      };
    }
  }

  return {
    ok: true,
    found: false
  };
}

// =========================================================================
// CARD — SALVAR
// =========================================================================

function saveCard(data) {

  if (
    !data ||
    typeof data !== 'object'
  ) {
    throw new Error(
      'Dados do Card inválidos.'
    );
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  }
  try {
    const sheet = cardsSheet();

    const record = normalizeCardInputToRow_(data, new Date().toISOString());
    const id = String(record[0]);
    const updatedAt = record[9];

    // -------------------------------------------------------
    // ATUALIZAR SE EXISTIR
    // -------------------------------------------------------

    const rows = sheet.getDataRange().getValues();

    for (let i = 1; i < rows.length; i++) {

      if (
        String(rows[i][0]) === id
      ) {

        hzFormatSheetColumnsText_(sheet, i + 1, 1, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
        sheet
          .getRange(
            i + 1,
            1,
            1,
            record.length
          )
          .setValues([record]);

        PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
        SpreadsheetApp.flush();
        invalidateCache(['listCards_cache']);

        return {
          ok: true,
          card: cardRowToObject(
            record,
            id
          ),
          updatedAt: updatedAt,
          action: 'updated'
        };
      }
    }

    // -------------------------------------------------------
    // NOVO
    // -------------------------------------------------------

    const nextRow = Math.max(2, sheet.getLastRow() + 1);
    hzFormatSheetColumnsText_(sheet, nextRow, 1, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
    sheet.getRange(nextRow, 1, 1, record.length).setValues([record]);
    PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
    SpreadsheetApp.flush();
    invalidateCache(['listCards_cache']);

    return {
      ok: true,
      card: cardRowToObject(
        record,
        id
      ),
      updatedAt: updatedAt,
      action: 'created'
    };
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// CARD — SALVAR VIA GET
// =========================================================================

function saveCardFromParams(params) {

  let data =
    params.data ||
    params.card ||
    '{}';

  if (typeof data === 'string') {

    try {
      data = JSON.parse(data);
    } catch (err) {
      throw new Error(
        'Dados do Card não estão em JSON válido.'
      );
    }
  }

  return saveCard(data);
}

// =========================================================================
// CARD — EXCLUIR
// =========================================================================

function deleteCard(idOrParams) {

  let id = '';

  if (
    idOrParams &&
    typeof idOrParams === 'object'
  ) {

    id = String(
      idOrParams.id ||
      idOrParams.cardId ||
      ''
    ).trim();

  } else {

    id = String(
      idOrParams || ''
    ).trim();
  }

  if (!id) {
    throw new Error(
      'ID do Card não informado.'
    );
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  }
  try {
    const sheet = cardsSheet();
    const rows = sheet.getDataRange().getValues();

    for (let i = 1; i < rows.length; i++) {

      if (
        String(rows[i][0]) === id
      ) {

        sheet.deleteRow(i + 1);
        SpreadsheetApp.flush();
        invalidateCache(['listCards_cache']);

        return {
          ok: true,
          deleted: id
        };
      }
    }

    return {
      ok: true,
      deleted: false,
      id: id
    };
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// CARDS — OPERAÇÕES EM LOTE, RENOMEAÇÃO E SEED DE TESTE
// =========================================================================

function saveCardsBatch(payload) {
  const rawList = Array.isArray(payload)
    ? payload
    : (Array.isArray(payload && payload.cards)
      ? payload.cards
      : (Array.isArray(payload && payload.data) ? payload.data : []));
  if (!rawList.length) {
    return { ok: true, created: 0, updated: 0, count: 0, total: 0 };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  try {
    const sheet = cardsSheet();
    const existingData = sheet.getDataRange().getValues();
    const idToRow = {};
    for (let i = 1; i < existingData.length; i++) {
      const existingId = String(existingData[i][0] || '').trim();
      if (existingId) idToRow[existingId] = i + 1;
    }

    const nowIso = new Date().toISOString();
    const appendRows = [];
    const errors = [];
    let updated = 0;

    for (let k = 0; k < rawList.length; k++) {
      try {
        const record = normalizeCardInputToRow_(rawList[k], nowIso);
        const recId = String(record[0] || '').trim();
        const targetRow = idToRow[recId];
        if (targetRow) {
          hzFormatSheetColumnsText_(sheet, targetRow, 1, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
          sheet.getRange(targetRow, 1, 1, 10).setValues([record]);
          updated++;
        } else {
          appendRows.push(record);
          idToRow[recId] = existingData.length + appendRows.length;
        }
      } catch (err) {
        errors.push({ index: k, error: err && err.message ? err.message : String(err) });
      }
    }

    if (appendRows.length) {
      const startRow = Math.max(2, sheet.getLastRow() + 1);
      hzFormatSheetColumnsText_(sheet, startRow, appendRows.length, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
      sheet.getRange(startRow, 1, appendRows.length, 10).setValues(appendRows);
    }

    PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
    SpreadsheetApp.flush();
    invalidateCache(['listCards_cache']);

    return {
      ok: true,
      created: appendRows.length,
      updated: updated,
      count: appendRows.length + updated,
      errors: errors,
      updatedAt: nowIso
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteCardsBatch(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const deleteAll = p.deleteAll === true;
  const rawIds = Array.isArray(p.ids)
    ? p.ids
    : (p.data && Array.isArray(p.data.ids) ? p.data.ids : []);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  try {
    const sheet = cardsSheet();
    const lastRow = sheet.getLastRow();
    if (lastRow <= 1) {
      PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
      invalidateCache(['listCards_cache']);
      return { ok: true, deleted: 0 };
    }

    if (deleteAll) {
      sheet.deleteRows(2, lastRow - 1);
      PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
      SpreadsheetApp.flush();
      invalidateCache(['listCards_cache']);
      return { ok: true, deleted: lastRow - 1, deleteAll: true };
    }

    const deleteSet = new Set(rawIds.map(function(x) { return String(x || '').trim(); }).filter(Boolean));
    if (!deleteSet.size) return { ok: true, deleted: 0 };

    const data = sheet.getDataRange().getValues();
    const keptRows = [];
    let removedCount = 0;
    for (let i = 1; i < data.length; i++) {
      const rowId = String(data[i][0] || '').trim();
      if (rowId && deleteSet.has(rowId)) {
        removedCount++;
      } else {
        const padded = data[i].slice(0, 10);
        while (padded.length < 10) padded.push('');
        keptRows.push(padded);
      }
    }

    if (removedCount > 0) {
      if (keptRows.length > 0) {
        hzFormatSheetColumnsText_(sheet, 2, keptRows.length, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
        sheet.getRange(2, 1, keptRows.length, 10).setValues(keptRows);
        const oldDataCount = data.length - 1;
        if (oldDataCount > keptRows.length) {
          sheet.deleteRows(2 + keptRows.length, oldDataCount - keptRows.length);
        }
      } else {
        sheet.deleteRows(2, lastRow - 1);
      }
      PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
      SpreadsheetApp.flush();
      invalidateCache(['listCards_cache']);
    }

    return { ok: true, deleted: removedCount };
  } finally {
    lock.releaseLock();
  }
}

function renameCardGroup(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const ids = Array.isArray(p.ids) ? new Set(p.ids.map(function(x) { return String(x || '').trim(); }).filter(Boolean)) : null;
  const fromSpecialty = String(p.fromSpecialty || p.specialty || '').trim();
  const fromTheme = String(p.fromTheme || p.theme || '').trim();
  const toSpecialty = String(p.toSpecialty || p.newSpecialty || '').trim();
  const toTheme = String(p.toTheme || p.newTheme || '').trim();

  if (!toSpecialty && !toTheme) {
    throw new Error('Informe a nova especialidade ou o novo tema.');
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  try {
    const sheet = cardsSheet();
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { ok: true, updated: 0 };

    const nowIso = new Date().toISOString();
    let updatedCount = 0;
    const updatedMatrix = [];

    for (let i = 1; i < data.length; i++) {
      const row = data[i].slice(0, 10);
      while (row.length < 10) row.push('');
      const rowId = String(row[0] || '').trim();
      const rowSpec = String(row[1] || 'Geral').trim() || 'Geral';
      const rowTheme = String(row[2] || 'Revisão').trim() || 'Revisão';

      let matches = false;
      if (ids && ids.size > 0) {
        matches = ids.has(rowId);
      } else {
        const specOk = !fromSpecialty || rowSpec === fromSpecialty;
        const themeOk = !fromTheme || rowTheme === fromTheme;
        matches = specOk && themeOk && (!!fromSpecialty || !!fromTheme);
      }

      if (matches) {
        if (toSpecialty) row[1] = toSpecialty;
        if (toTheme) row[2] = toTheme;
        row[9] = nowIso;
        updatedCount++;
      }
      updatedMatrix.push(row);
    }

    if (updatedCount > 0 && updatedMatrix.length > 0) {
      hzFormatSheetColumnsText_(sheet, 2, updatedMatrix.length, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
      sheet.getRange(2, 1, updatedMatrix.length, 10).setValues(updatedMatrix);
      SpreadsheetApp.flush();
      invalidateCache(['listCards_cache']);
    }

    return { ok: true, updated: updatedCount, updatedAt: nowIso };
  } finally {
    lock.releaseLock();
  }
}

function seedSampleCards(payload) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Banco de flashcards ocupado; tente novamente em segundos.');
  try {
    const sheet = cardsSheet();
    const data = sheet.getDataRange().getValues();
    const existingIds = new Set();
    const existingTitles = new Set();
    for (let i = 1; i < data.length; i++) {
      const id = String(data[i][0] || '').trim();
      const title = String(data[i][3] || '').trim().toLowerCase();
      if (id) existingIds.add(id);
      if (title) existingTitles.add(title);
    }

    const nowIso = new Date().toISOString();
    const toInsert = [];
    for (let k = 0; k < HZ_DEFAULT_FLASHCARDS.length; k++) {
      const sample = HZ_DEFAULT_FLASHCARDS[k];
      const titleKey = String(sample.question || '').trim().toLowerCase();
      if (existingIds.has(sample.id) || existingTitles.has(titleKey)) continue;
      toInsert.push(normalizeCardInputToRow_(sample, nowIso));
    }

    if (toInsert.length) {
      const startRow = Math.max(2, sheet.getLastRow() + 1);
      hzFormatSheetColumnsText_(sheet, startRow, toInsert.length, [1, 2, 3, 4, 5, 6, 7, 8, 10]);
      sheet.getRange(startRow, 1, toInsert.length, 10).setValues(toInsert);
    }

    PropertiesService.getScriptProperties().setProperty('HZ_CARDS_SEEDED_V1', '1');
    SpreadsheetApp.flush();
    invalidateCache(['listCards_cache']);
    const listed = listCards();
    return {
      ok: true,
      created: toInsert.length,
      cards: listed.cards || [],
      count: (listed.cards || []).length
    };
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// SINCRONIZAÇÃO ENTRE DISPOSITIVOS
// Armazena o snapshot pessoal em linhas segmentadas para respeitar o limite
// de tamanho de célula do Google Sheets. A aba é isolada do banco de questões.
// =========================================================================

const USER_SYNC_SHEET_NAME = 'EstadoSincronizado';
const USER_SYNC_CHUNK_CHARS = 25000; // abaixo do limite de 50.000 caracteres/célula
const USER_SYNC_MAX_CHARS = 5000000; // proteção contra payload acidentalmente gigantesco

function getUserSyncSheet_() {
  return getSheet(USER_SYNC_SHEET_NAME, [
    'User ID', 'Parte', 'Total Partes', 'Atualizado em', 'Dados JSON'
  ]);
}

function requireUserSyncToken_(payload) {
  const token = String(payload && payload.token || '');
  if (!hzAuthIsValidToken_(token)) {
    throw new Error('AUTH_REQUIRED: Sessão ausente ou expirada. Faça login novamente.');
  }
}

function splitUserSyncPayload_(value) {
  const text = String(value || '{}');
  const maxChunk = Math.max(8, Number(USER_SYNC_CHUNK_CHARS) || 30000);
  const hardCap = Math.min(48000, Math.max(maxChunk + 256, Math.floor(maxChunk * 1.1)));
  const isUnsafeStart = function(ch) {
    return ch === '=' || ch === '+' || ch === '-' || ch === '@' || ch === "'";
  };
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + maxChunk, text.length);
    // Não corta um par UTF-16 entre duas células e evita prefixos de fórmula no Google Sheets.
    if (end < text.length) {
      const last = text.charCodeAt(end - 1);
      if (last >= 0xD800 && last <= 0xDBFF) end--;
      if (end > start && isUnsafeStart(text.charAt(end))) {
        let safeEnd = end;
        const minEnd = start + Math.max(1, Math.floor(maxChunk / 2));
        while (safeEnd > minEnd && (isUnsafeStart(text.charAt(safeEnd)) || (safeEnd > start && text.charCodeAt(safeEnd - 1) >= 0xD800 && text.charCodeAt(safeEnd - 1) <= 0xDBFF))) {
          safeEnd--;
        }
        if (safeEnd > start && !isUnsafeStart(text.charAt(safeEnd))) {
          end = safeEnd;
        } else {
          let fwd = end;
          const maxFwd = Math.min(text.length, start + hardCap);
          while (fwd < maxFwd && isUnsafeStart(text.charAt(fwd))) fwd++;
          if (fwd < text.length && !isUnsafeStart(text.charAt(fwd))) {
            end = fwd;
          }
        }
      }
    }
    if (end <= start) end = Math.min(start + maxChunk + 1, text.length);
    chunks.push(text.slice(start, end));
    start = end;
  }
  return chunks.length ? chunks : ['{}'];
}

const USER_SYNC_PTR_PROP_PREFIX_ = 'HZ_SYNC_ACTIVE_PTR_';
const HZ_SYNC_MANIFEST_SUFFIX_ = '__meta';

function hzBuildSyncManifestKey_(versionKey) {
  return String(versionKey || '') + HZ_SYNC_MANIFEST_SUFFIX_;
}

function hzIsSyncManifestKey_(key) {
  const s = String(key || '').trim();
  return s.length > HZ_SYNC_MANIFEST_SUFFIX_.length &&
    s.slice(-HZ_SYNC_MANIFEST_SUFFIX_.length) === HZ_SYNC_MANIFEST_SUFFIX_;
}

function hzReadSyncVersionRows_(sheet, key) {
  const rowsFound = findExactRows(sheet, 1, key, 2);
  if (!rowsFound.length) return [];
  const minRow = rowsFound[0];
  const maxRow = rowsFound[rowsFound.length - 1];
  return sheet.getRange(minRow, 1, maxRow - minRow + 1, 5).getValues()
    .filter(function(row) { return String(row[0]) === key && Number(row[1]) >= 1; })
    .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
}

function hzReadCommittedManifest_(sheet, versionKey) {
  const mKey = hzBuildSyncManifestKey_(versionKey);
  const rowsFound = findExactRows(sheet, 1, mKey, 2);
  if (!rowsFound.length) return null;
  const toIso = function(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
    const s = String(v == null ? '' : v).trim();
    if (!s || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s;
    const ms = Date.parse(s);
    return isNaN(ms) ? s : new Date(ms).toISOString();
  };
  for (let i = rowsFound.length - 1; i >= 0; i--) {
    try {
      const vals = sheet.getRange(rowsFound[i], 1, 1, 5).getValues()[0];
      if (String(vals[0]) !== mKey) continue;
      const meta = JSON.parse(String(vals[4] || '{}'));
      if (
        meta &&
        meta.committed === true &&
        String(meta.key || '') === String(versionKey) &&
        Number(meta.chunks || 0) > 0 &&
        typeof meta.length === 'number' &&
        meta.length >= 0 &&
        String(meta.sha256 || '').trim().length > 0
      ) {
        return {
          key: String(meta.key),
          version: String(meta.version || ''),
          chunks: Number(meta.chunks),
          length: Number(meta.length),
          sha256: String(meta.sha256),
          updatedAt: toIso(meta.updatedAt) || toIso(vals[3]) || '',
          committed: true
        };
      }
    } catch (e) {}
  }
  return null;
}

function hzWriteCommittedManifestRow_(sheet, manifestObj) {
  const mKey = hzBuildSyncManifestKey_(manifestObj.key);
  const payload = {
    key: String(manifestObj.key),
    version: String(manifestObj.version || ''),
    chunks: Number(manifestObj.chunks || 0),
    length: Number(manifestObj.length || 0),
    sha256: String(manifestObj.sha256 || ''),
    updatedAt: String(manifestObj.updatedAt || ''),
    committed: true
  };
  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  if (typeof hzFormatSheetColumnsText_ === 'function') {
    hzFormatSheetColumnsText_(sheet, nextRow, 1, [1, 4, 5]);
  }
  sheet.getRange(nextRow, 1, 1, 5).setValues([[mKey, 0, payload.chunks, payload.updatedAt, JSON.stringify(payload)]]);
  SpreadsheetApp.flush();
  const check = hzReadCommittedManifest_(sheet, payload.key);
  if (!check || check.sha256 !== payload.sha256 || check.length !== payload.length || check.chunks !== payload.chunks) {
    throw new Error('Falha ao gravar o manifesto de commit na planilha.');
  }
  return check;
}

function hzParseSyncRowsToPayload_(rows, expectedChunks, expectedSha256, expectedLength) {
  if (!rows || !rows.length) return null;
  const dataRows = rows.filter(function(row) { return !hzIsSyncManifestKey_(row && row[0]); });
  if (!dataRows.length) return null;
  const expChunks = Number(expectedChunks || 0);
  const expLen = typeof expectedLength === 'number' && !isNaN(expectedLength) ? expectedLength : -1;
  const expHash = String(expectedSha256 || '').trim();
  const declaredTotal = Number(dataRows[0][2] || 0);
  if (expChunks > 0 && dataRows.length !== expChunks) return null;
  if (declaredTotal > 0 && dataRows.length !== declaredTotal) return null;
  for (let i = 0; i < dataRows.length; i++) {
    if (Number(dataRows[i][1]) !== i + 1) return null;
    if (declaredTotal > 0 && Number(dataRows[i][2]) !== declaredTotal) return null;
  }
  const json = dataRows.map(function(row) { return String(row[4] || ''); }).join('');
  if (expLen >= 0 && json.length !== expLen) return null;
  if (expHash && hzAuthSha256Hex_(json) !== expHash) return null;
  const data = JSON.parse(json || '{}');
  if (!data || typeof data !== 'object') return null;
  const rawTs = dataRows[0][3];
  const updatedAt = rawTs instanceof Date
    ? (isNaN(rawTs.getTime()) ? '' : rawTs.toISOString())
    : (function(s) {
      if (!s || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s;
      const ms = Date.parse(s);
      return isNaN(ms) ? s : new Date(ms).toISOString();
    })(String(rawTs == null ? '' : rawTs).trim());
  return {
    data: data,
    updatedAt: updatedAt,
    jsonLength: json.length,
    chunks: dataRows.length,
    sha256: expHash || hzAuthSha256Hex_(json)
  };
}

function hzFindFallbackSyncKeys_(sheet, userId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const prefix = userId + '__v_';
  const keysMap = {};
  for (let i = 0; i < colA.length; i++) {
    const k = String(colA[i][0] || '').trim();
    if ((k === userId || k.indexOf(prefix) === 0) && !hzIsSyncManifestKey_(k)) {
      keysMap[k] = true;
    }
  }
  return Object.keys(keysMap);
}

function hzRecoverVersionFromSheet_(sheet, stagePrefix, legacyExactKey) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { best: null, hasAnyRows: false, hasLegacyExact: false };
  const values = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  const grouped = {};
  const manifestsByDataKey = {};
  let hasLegacyExact = false;
  let hasAnyRows = false;
  const toIso = function(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString();
    const s = String(v == null ? '' : v).trim();
    if (!s || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s;
    const ms = Date.parse(s);
    return isNaN(ms) ? s : new Date(ms).toISOString();
  };

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const k = String(row[0] || '').trim();
    if (!k) continue;
    if (legacyExactKey && k === legacyExactKey) {
      hasLegacyExact = true;
      hasAnyRows = true;
      if (!grouped[k]) grouped[k] = [];
      grouped[k].push(row);
    } else if (stagePrefix && k.indexOf(stagePrefix) === 0) {
      hasAnyRows = true;
      if (hzIsSyncManifestKey_(k)) {
        try {
          const meta = JSON.parse(String(row[4] || '{}'));
          if (
            meta &&
            meta.committed === true &&
            String(meta.key || '').trim().length > 0 &&
            Number(meta.chunks || 0) > 0 &&
            typeof meta.length === 'number' &&
            meta.length >= 0 &&
            String(meta.sha256 || '').trim().length > 0
          ) {
            manifestsByDataKey[String(meta.key)] = {
              key: String(meta.key),
              version: String(meta.version || ''),
              chunks: Number(meta.chunks),
              length: Number(meta.length),
              sha256: String(meta.sha256),
              updatedAt: toIso(meta.updatedAt) || toIso(row[3]) || ''
            };
          }
        } catch (metaErr) {}
      } else {
        if (!grouped[k]) grouped[k] = [];
        grouped[k].push(row);
      }
    }
  }

  const hasManifests = Object.keys(manifestsByDataKey).length > 0;
  const candidates = [];

  Object.keys(manifestsByDataKey).forEach(function(baseKey) {
    try {
      const manifest = manifestsByDataKey[baseKey];
      const rows = (grouped[baseKey] || []).slice()
        .filter(function(r) { return Number(r[1]) >= 1; })
        .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
      const parsed = hzParseSyncRowsToPayload_(rows, manifest.chunks, manifest.sha256, manifest.length);
      if (parsed) {
        const upAt = manifest.updatedAt || parsed.updatedAt || '';
        candidates.push({
          key: baseKey,
          version: manifest.version || '',
          data: parsed.data,
          updatedAt: upAt,
          stamp: Date.parse(upAt) || 0,
          chunks: manifest.chunks,
          length: manifest.length,
          sha256: manifest.sha256,
          isLegacyExact: 0
        });
      }
    } catch (e) {}
  });

  // Compatibilidade com linhas __v_/__stage_ gravadas antes do suporte a __meta: somente se ainda não houver nenhum manifesto comprometido.
  if (!hasManifests) {
    Object.keys(grouped).forEach(function(k) {
      if (k === legacyExactKey) return;
      try {
        const rows = grouped[k].slice()
          .filter(function(r) { return Number(r[1]) >= 1; })
          .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
        const parsed = hzParseSyncRowsToPayload_(rows, 0, '', -1);
        if (parsed) {
          const upAt = parsed.updatedAt || '';
          candidates.push({
            key: k,
            version: stagePrefix && k.indexOf(stagePrefix) === 0 ? k.slice(stagePrefix.length) : '',
            data: parsed.data,
            updatedAt: upAt,
            stamp: Date.parse(upAt) || 0,
            chunks: parsed.chunks,
            length: parsed.jsonLength,
            sha256: parsed.sha256,
            isLegacyExact: 0
          });
        }
      } catch (e) {}
    });
  }

  if (hasLegacyExact) {
    try {
      const legacyRows = (grouped[legacyExactKey] || []).slice()
        .filter(function(r) { return Number(r[1]) >= 1; })
        .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
      const parsedLegacy = hzParseSyncRowsToPayload_(legacyRows, 0, '', -1);
      if (parsedLegacy) {
        candidates.push({
          key: legacyExactKey,
          version: '',
          data: parsedLegacy.data,
          updatedAt: parsedLegacy.updatedAt || '',
          stamp: Date.parse(parsedLegacy.updatedAt || '') || 0,
          chunks: parsedLegacy.chunks,
          length: parsedLegacy.jsonLength,
          sha256: parsedLegacy.sha256,
          isLegacyExact: 1
        });
      }
    } catch (e) {}
  }

  if (!candidates.length) return { best: null, hasAnyRows: hasAnyRows, hasLegacyExact: hasLegacyExact };
  candidates.sort(function(a, b) {
    if (b.stamp !== a.stamp) return b.stamp - a.stamp;
    return a.isLegacyExact - b.isLegacyExact;
  });
  return { best: candidates[0], hasAnyRows: hasAnyRows, hasLegacyExact: hasLegacyExact };
}

function readUserSyncStateUnlocked_(userId) {
  const sheet = getUserSyncSheet_();
  const props = PropertiesService.getScriptProperties();
  const ptrKey = USER_SYNC_PTR_PROP_PREFIX_ + userId;
  let ptr = null;
  try {
    const rawPtr = String(props.getProperty(ptrKey) || '').trim();
    if (rawPtr) ptr = JSON.parse(rawPtr);
  } catch (e) { ptr = null; }

  // 1) Tenta ler diretamente a versão ativa confirmada no ponteiro + manifesto em planilha.
  if (ptr && ptr.key && !hzIsSyncManifestKey_(ptr.key)) {
    try {
      const manifest = hzReadCommittedManifest_(sheet, String(ptr.key));
      const expectedChunks = Number(ptr.chunks || (manifest && manifest.chunks) || 0);
      const expectedHash = String(ptr.sha256 || (manifest && manifest.sha256) || '');
      const expectedLength = typeof ptr.length === 'number'
        ? ptr.length
        : (manifest && typeof manifest.length === 'number' ? manifest.length : -1);
      const ptrRows = hzReadSyncVersionRows_(sheet, String(ptr.key));
      const parsedPtr = hzParseSyncRowsToPayload_(ptrRows, expectedChunks, expectedHash, expectedLength);
      if (parsedPtr) {
        const ptrTs = String(ptr.updatedAt || '').trim();
        const manTs = manifest && manifest.updatedAt ? String(manifest.updatedAt).trim() : '';
        return {
          ok: true,
          found: true,
          userId: userId,
          version: String(ptr.version || (manifest && manifest.version) || ''),
          data: parsedPtr.data,
          updatedAt: ptrTs || manTs || parsedPtr.updatedAt || ''
        };
      }
    } catch (e) {}
  }

  // 2) Recuperação segura por manifesto comprometido (__meta) ou legado íntegro; nunca bloqueia em órfãos sem __meta.
  const recovered = hzRecoverVersionFromSheet_(sheet, userId + '__v_', userId);
  if (recovered.best) {
    const best = recovered.best;
    if (!best.isLegacyExact && (!ptr || String(ptr.key || '') !== best.key)) {
      try {
        props.setProperty(ptrKey, JSON.stringify({
          key: best.key,
          version: best.version || '',
          chunks: best.chunks,
          length: best.length,
          sha256: best.sha256,
          updatedAt: best.updatedAt || '',
          manifestKey: hzBuildSyncManifestKey_(best.key)
        }));
      } catch (healErr) {}
    }
    return {
      ok: true,
      found: true,
      userId: userId,
      version: String(best.version || ''),
      data: best.data,
      updatedAt: best.updatedAt || ''
    };
  }
  if (recovered.hasLegacyExact || findExactRows(sheet, 1, userId, 2).length > 0) {
    throw new Error('O estado sincronizado está incompleto ou inválido; os dados não foram alterados.');
  }
  return { ok: true, found: false, userId: userId, data: null, updatedAt: '' };
}

function writeUserSyncStateUnlocked_(userId, data) {
  const json = JSON.stringify(data);
  if (json.length > USER_SYNC_MAX_CHARS) throw new Error('O estado de sincronização excedeu o limite de segurança de 5 milhões de caracteres.');
  const chunks = splitUserSyncPayload_(json);
  const updatedAt = new Date().toISOString();
  const expectedHash = hzAuthSha256Hex_(json);
  const versionId = Date.now() + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  const newKey = userId + '__v_' + versionId;
  const newManifestKey = hzBuildSyncManifestKey_(newKey);
  const sheet = getUserSyncSheet_();
  const props = PropertiesService.getScriptProperties();
  const ptrKey = USER_SYNC_PTR_PROP_PREFIX_ + userId;

  let prevPtrKey = '';
  try {
    const prevRaw = String(props.getProperty(ptrKey) || '').trim();
    if (prevRaw) {
      const prevObj = JSON.parse(prevRaw);
      if (prevObj && prevObj.key) prevPtrKey = String(prevObj.key);
    }
  } catch (e) {}

  // Passo 1 & 2: Grava os blocos da nova versão e seu manifesto __meta com formato texto '@' em um único lote.
  const manifestPayload = JSON.stringify({
    key: newKey,
    version: versionId,
    chunks: chunks.length,
    length: json.length,
    sha256: expectedHash,
    updatedAt: updatedAt,
    committed: true
  });
  const allRows = chunks.map(function(chunk, index) {
    return [newKey, index + 1, chunks.length, updatedAt, chunk];
  });
  allRows.push([newManifestKey, 0, chunks.length, updatedAt, manifestPayload]);

  const cleanupNewStage = function() {
    try {
      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        const staleRows = [];
        for (let i = 0; i < colA.length; i++) {
          const val = String(colA[i][0] || '').trim();
          if (val === newKey || val === newManifestKey) staleRows.push(i + 2);
        }
        if (staleRows.length) {
          deleteRowGroups(sheet, staleRows);
          SpreadsheetApp.flush();
        }
      }
    } catch (cleanupErr) {}
  };

  try {
    const startRow = Math.max(2, sheet.getLastRow() + 1);
    appendRowsInBatches(sheet, allRows, startRow, 500, [1, 4, 5]);
    SpreadsheetApp.flush();

    // Passo 3: Re-lê e valida blocos, comprimento, JSON, manifesto committed:true e hash SHA-256 antes de promover.
    const readBack = sheet.getRange(startRow, 1, allRows.length, 5).getValues();
    let writtenRows = readBack.filter(function(r) { return String(r[0] || '') === newKey && Number(r[1]) >= 1; })
      .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
    let manifestCheck = null;
    for (let i = readBack.length - 1; i >= 0; i--) {
      if (String(readBack[i][0] || '') === newManifestKey) {
        try { manifestCheck = JSON.parse(String(readBack[i][4] || '{}')); } catch (me) {}
        break;
      }
    }
    if (writtenRows.length !== chunks.length || !manifestCheck) {
      writtenRows = hzReadSyncVersionRows_(sheet, newKey);
      manifestCheck = hzReadCommittedManifest_(sheet, newKey);
    }
    const verified = hzParseSyncRowsToPayload_(writtenRows, chunks.length, expectedHash, json.length);
    if (
      !verified ||
      verified.jsonLength !== json.length ||
      !manifestCheck ||
      manifestCheck.committed !== true ||
      manifestCheck.sha256 !== expectedHash ||
      manifestCheck.length !== json.length ||
      manifestCheck.chunks !== chunks.length
    ) {
      throw new Error('Falha na verificação de integridade dos blocos gravados; versão anterior preservada.');
    }
  } catch (stageErr) {
    cleanupNewStage();
    throw stageErr;
  }

  // Passo 4: Marca a nova versão verificada como ativa no ponteiro; se falhar, desfaz o staging novo preservando o anterior.
  try {
    props.setProperty(ptrKey, JSON.stringify({
      key: newKey,
      version: versionId,
      chunks: chunks.length,
      length: json.length,
      sha256: expectedHash,
      updatedAt: updatedAt,
      manifestKey: newManifestKey
    }));
  } catch (ptrErr) {
    cleanupNewStage();
    throw ptrErr;
  }

  // Passo 5 & 6: Somente após confirmar a nova versão ativa, remove versões antigas em uma única leitura da Coluna A.
  try {
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      const prefix = userId + '__v_';
      const prevMetaKey = prevPtrKey ? hzBuildSyncManifestKey_(prevPtrKey) : '';
      const rowsToDelete = [];
      for (let i = 0; i < colA.length; i++) {
        const k = String(colA[i][0] || '').trim();
        if (!k || k === newKey || k === newManifestKey) continue;
        if (k === userId || k.indexOf(prefix) === 0 || (prevPtrKey && k === prevPtrKey) || (prevMetaKey && k === prevMetaKey)) {
          rowsToDelete.push(i + 2);
        }
      }
      if (rowsToDelete.length) {
        deleteRowGroups(sheet, rowsToDelete);
        SpreadsheetApp.flush();
      }
    }
  } catch (cleanupOldErr) {
    // A nova versão já está ativa e íntegra; resíduos antigos não causam perda de dados.
  }

  return {
    ok: true,
    userId: userId,
    version: versionId,
    updatedAt: updatedAt,
    chunks: chunks.length,
    characters: json.length
  };
}

function getUserSyncState(payload) {
  requireUserSyncToken_(payload || {});
  const userId = resolveCanonicalProgressUserId_(payload && (payload.userId || payload.user_id));
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(userId)) throw new Error('Identificador de usuário inválido.');

  // Evita que uma leitura ocorra no breve intervalo entre excluir chunks antigos e gravar os novos.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('A sincronização está ocupada; tente novamente em alguns segundos.');
  try {
    return readUserSyncStateUnlocked_(userId);
  } finally {
    lock.releaseLock();
  }
}

function saveUserSyncState(payload) {
  requireUserSyncToken_(payload || {});
  const userId = resolveCanonicalProgressUserId_(payload && (payload.userId || payload.user_id));
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(userId)) throw new Error('Identificador de usuário inválido.');
  let data = payload.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); }
    catch (e) { throw new Error('O snapshot enviado não é um JSON válido.'); }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Snapshot de sincronização inválido.');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('A sincronização está ocupada; tente novamente em alguns segundos.');
  try {
    return writeUserSyncStateUnlocked_(userId, data);
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// IMERSÃO (VIDEOAULAS + PDFs DE APOIO VIA GOOGLE DRIVE)
// Lê a estrutura de pastas no Google Drive (Especialidade -> Tema/Pasta ->
// Vídeos + subpasta "pdf" de apoio) e salva o catálogo em chunks na planilha.
// =========================================================================

const AULAS_SHEET_NAME = 'AulasDriveCatalogo';
const AULAS_META_ROW_ID = 'CATALOGO_AULAS_V1';
const AULAS_FOLDER_PROP_KEY = 'HZ_MED_AULAS_FOLDER_ID';
const AULAS_API_KEY_PROP_KEY = 'HZ_MED_AULAS_DRIVE_API_KEY';
const AULAS_DEFAULT_FOLDER_NAME = 'HZ MED - Aulas';

function getAulasSheet_() {
  return getSheet(AULAS_SHEET_NAME, [
    'Registro ID', 'Parte', 'Total Partes', 'Atualizado em', 'Dados JSON'
  ]);
}

function aulasSlug_(value) {
  return String(value == null ? '' : value)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function aulasNaturalCompare_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const pa = sa.match(/(\d+|\D+)/g) || [sa];
  const pb = sb.match(/(\d+|\D+)/g) || [sb];
  const len = Math.min(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const xa = pa[i];
    const xb = pb[i];
    const na = /^\d+$/.test(xa);
    const nb = /^\d+$/.test(xb);
    if (na && nb) {
      const diff = Number(xa) - Number(xb);
      if (diff !== 0) return diff;
    } else {
      const cmp = xa.localeCompare(xb, 'pt-BR', { sensitivity: 'base' });
      if (cmp !== 0) return cmp;
    }
  }
  return pa.length - pb.length;
}

function extractDriveFolderId_(input) {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) return '';
  const urlMatch = raw.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) || raw.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (urlMatch && urlMatch[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9_-]{10,}$/.test(raw)) return raw;
  return '';
}

function aulasSpecialtyMeta_(rawName) {
  const slug = aulasSlug_(rawName);
  const map = {
    'cirurgia': { name: 'Cirurgia', shortTag: 'CIR', order: 1 },
    'cirurgia geral': { name: 'Cirurgia', shortTag: 'CIR', order: 1 },
    'clinica medica': { name: 'Clínica Médica', shortTag: 'CM', order: 2 },
    'clinica': { name: 'Clínica Médica', shortTag: 'CM', order: 2 },
    'ginecologia': { name: 'Ginecologia e Obstetrícia', shortTag: 'GO', order: 3 },
    'ginecologia e obstetricia': { name: 'Ginecologia e Obstetrícia', shortTag: 'GO', order: 3 },
    'go': { name: 'Ginecologia e Obstetrícia', shortTag: 'GO', order: 3 },
    'medicina de familia': { name: 'Medicina de Família e Comunidade', shortTag: 'MFC', order: 4 },
    'medicina de familia e comunidade': { name: 'Medicina de Família e Comunidade', shortTag: 'MFC', order: 4 },
    'mfc': { name: 'Medicina de Família e Comunidade', shortTag: 'MFC', order: 4 },
    'pediatria': { name: 'Pediatria', shortTag: 'PED', order: 5 },
    'saude coletiva': { name: 'Saúde Coletiva', shortTag: 'SC', order: 6 },
    'preventiva': { name: 'Saúde Coletiva', shortTag: 'SC', order: 6 },
    'saude mental': { name: 'Saúde Mental', shortTag: 'SM', order: 7 },
    'psiquiatria': { name: 'Saúde Mental', shortTag: 'SM', order: 7 },
    'hack': { name: 'Hack INEP', shortTag: 'HACK', order: 99, isGlobalMaterial: true },
    'hack inep': { name: 'Hack INEP', shortTag: 'HACK', order: 99, isGlobalMaterial: true }
  };
  if (map[slug]) return map[slug];
  const label = aulasPrettyLabel_(rawName);
  const initials = label.split(/\s+/).filter(Boolean).slice(0, 3).map(function(w) { return w[0]; }).join('').toUpperCase() || 'AULAS';
  return { name: label, shortTag: initials, order: 50 };
}

function aulasPrettyLabel_(rawName) {
  const clean = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Geral';
  const accentMap = {
    'plastica': 'Plástica',
    'toracica': 'Torácica',
    'urgencias': 'Urgências',
    'urologicas': 'Urológicas',
    'obstetricia': 'Obstetrícia',
    'saude': 'Saúde',
    'clinica': 'Clínica',
    'medica': 'Médica',
    'medicas': 'Médicas',
    'estatistica': 'Estatística',
    'etica': 'Ética',
    'pediatria': 'Pediatria',
    'cardiologica': 'Cardiológica',
    'imunologia': 'Imunologia',
    'digestivo': 'Digestivo'
  };
  const lowers = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'para', 'por', 'a', 'o']);
  return clean.split(' ').map(function(word, idx) {
    const low = word.toLowerCase();
    if (low === 'pediatrica') return 'Pediátrica';
    if (accentMap[low] && word === low) return accentMap[low];
    if (idx > 0 && lowers.has(low)) return low;
    if (word === word.toLowerCase()) return word.charAt(0).toUpperCase() + word.slice(1);
    return word;
  }).join(' ');
}

function aulasStripExt_(fileName) {
  return String(fileName || '').replace(/\.(mp4|m4v|mov|webm|mkv|avi|pdf)$/i, '').trim() || String(fileName || '');
}

function aulasIsVideoFile_(name, mime) {
  const m = String(mime || '').toLowerCase();
  return m.indexOf('video/') === 0 || /\.(mp4|m4v|mov|webm|mkv|avi)$/i.test(String(name || ''));
}

function aulasIsPdfFile_(name, mime) {
  const m = String(mime || '').toLowerCase();
  return m === 'application/pdf' || /\.pdf$/i.test(String(name || ''));
}

function aulasIsPdfFolderName_(name) {
  const s = aulasSlug_(name);
  return s === 'pdf' || s === 'pdfs' || s === 'pdf derma' || s === 'material' || s === 'materiais' || s === 'apostilas' || s === 'slides';
}

function ensureAulasDriveFolder_(optionalFolderIdOrUrl) {
  const props = PropertiesService.getScriptProperties();
  const explicitId = extractDriveFolderId_(optionalFolderIdOrUrl);

  if (explicitId) {
    let chosen;
    try { chosen = DriveApp.getFolderById(explicitId); }
    catch (err) { throw new Error('Pasta do Google Drive não encontrada ou sem permissão de acesso.'); }
    if (!chosen || chosen.isTrashed()) throw new Error('A pasta informada está na lixeira do Google Drive.');
    props.setProperty(AULAS_FOLDER_PROP_KEY, chosen.getId());
    return chosen;
  }

  const savedId = String(props.getProperty(AULAS_FOLDER_PROP_KEY) || '').trim();
  if (savedId) {
    try {
      const existing = DriveApp.getFolderById(savedId);
      if (existing && !existing.isTrashed()) return existing;
    } catch (e) {}
  }

  // Busca na raiz do Drive ou no Drive inteiro uma pasta chamada "HZ MED - Aulas" antes de criar uma nova.
  const rootMatches = DriveApp.getRootFolder().getFoldersByName(AULAS_DEFAULT_FOLDER_NAME);
  while (rootMatches.hasNext()) {
    const f = rootMatches.next();
    if (!f.isTrashed()) {
      props.setProperty(AULAS_FOLDER_PROP_KEY, f.getId());
      return f;
    }
  }
  const anyMatches = DriveApp.getFoldersByName(AULAS_DEFAULT_FOLDER_NAME);
  while (anyMatches.hasNext()) {
    const f = anyMatches.next();
    if (!f.isTrashed()) {
      props.setProperty(AULAS_FOLDER_PROP_KEY, f.getId());
      return f;
    }
  }

  const created = DriveApp.getRootFolder().createFolder(AULAS_DEFAULT_FOLDER_NAME);
  props.setProperty(AULAS_FOLDER_PROP_KEY, created.getId());
  return created;
}

function aulasListChildrenFolders_(parent) {
  const out = [];
  if (!parent) return out;
  const it = parent.getFolders();
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) out.push(f);
  }
  out.sort(function(a, b) { return aulasNaturalCompare_(a.getName(), b.getName()); });
  return out;
}

function aulasResolveScanRoot_(rootFolder) {
  let scanRoot = rootFolder;
  const topSubsInitial = aulasListChildrenFolders_(rootFolder);
  if (topSubsInitial.length === 1) {
    const onlySlug = aulasSlug_(topSubsInitial[0].getName());
    const rootCheckVideos = [];
    const checkFiles = rootFolder.getFiles();
    while (checkFiles.hasNext()) {
      const f = checkFiles.next();
      if (!f.isTrashed() && aulasIsVideoFile_(f.getName(), f.getMimeType())) rootCheckVideos.push(f);
    }
    if (!rootCheckVideos.length && (onlySlug === 'sanar' || onlySlug === 'sanarflix' || onlySlug === 'aulas' || onlySlug === 'videos')) {
      scanRoot = topSubsInitial[0];
    }
  }
  return scanRoot;
}

function collectAulasFolderTree_(rootFolder) {
  const listChildrenFolders = aulasListChildrenFolders_;

  const collectMediaInFolder = function(folder, subTheme, videosOut, pdfsOut, seenVideoIds, seenPdfIds) {
    const fit = folder.getFiles();
    while (fit.hasNext()) {
      const file = fit.next();
      if (file.isTrashed()) continue;
      const fId = file.getId();
      const fName = file.getName();
      const mime = file.getMimeType();
      const size = Number(file.getSize() || 0);
      const upd = file.getLastUpdated();
      const updatedAt = upd ? upd.toISOString() : '';

      if (aulasIsVideoFile_(fName, mime)) {
        if (!seenVideoIds[fId]) {
          seenVideoIds[fId] = true;
          videosOut.push({
            id: fId,
            title: aulasStripExt_(fName),
            theme: subTheme || '',
            size: size,
            updatedAt: updatedAt
          });
        }
      } else if (aulasIsPdfFile_(fName, mime)) {
        if (!seenPdfIds[fId]) {
          seenPdfIds[fId] = true;
          pdfsOut.push({
            id: fId,
            title: aulasStripExt_(fName),
            theme: subTheme || '',
            size: size,
            updatedAt: updatedAt
          });
        }
      }
    }

    const subFolders = listChildrenFolders(folder);
    subFolders.forEach(function(sub) {
      const subName = sub.getName();
      if (aulasIsPdfFolderName_(subName)) {
        collectPdfsOnlyRecursive_(sub, subTheme || '', pdfsOut, seenPdfIds);
      } else {
        const nextTheme = subTheme ? (subTheme + ' / ' + aulasPrettyLabel_(subName)) : aulasPrettyLabel_(subName);
        collectMediaInFolder(sub, nextTheme, videosOut, pdfsOut, seenVideoIds, seenPdfIds);
      }
    });
  };

  const collectPdfsOnlyRecursive_ = function(folder, themeLabel, pdfsOut, seenPdfIds) {
    const fit = folder.getFiles();
    while (fit.hasNext()) {
      const file = fit.next();
      if (file.isTrashed()) continue;
      const fId = file.getId();
      const fName = file.getName();
      if (aulasIsPdfFile_(fName, file.getMimeType()) && !seenPdfIds[fId]) {
        seenPdfIds[fId] = true;
        const upd = file.getLastUpdated();
        pdfsOut.push({
          id: fId,
          title: aulasStripExt_(fName),
          theme: themeLabel || '',
          size: Number(file.getSize() || 0),
          updatedAt: upd ? upd.toISOString() : ''
        });
      }
    }
    listChildrenFolders(folder).forEach(function(sub) {
      collectPdfsOnlyRecursive_(sub, themeLabel, pdfsOut, seenPdfIds);
    });
  };

  const mergePdfListsDedup_ = function(targetPdfs, incomingPdfs) {
    const seen = {};
    targetPdfs.forEach(function(p) { if (p && p.id) seen[String(p.id)] = true; });
    (incomingPdfs || []).forEach(function(p) {
      if (p && p.id && !seen[String(p.id)]) {
        seen[String(p.id)] = true;
        targetPdfs.push(p);
      }
    });
    targetPdfs.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
  };

  const mergePdfTreeChildren_ = function(targetChildren, incomingChildren) {
    const bySlug = {};
    targetChildren.forEach(function(child) {
      if (child && child.name) bySlug[aulasSlug_(child.name) || child.id] = child;
    });
    (incomingChildren || []).forEach(function(inc) {
      if (!inc) return;
      const slug = aulasSlug_(inc.name) || inc.id;
      const existing = bySlug[slug];
      if (!existing) {
        targetChildren.push(inc);
        bySlug[slug] = inc;
      } else {
        mergePdfListsDedup_(existing.pdfs, inc.pdfs);
        mergePdfTreeChildren_(existing.children, inc.children);
      }
    });
    targetChildren.sort(function(a, b) { return aulasNaturalCompare_(a.name, b.name); });
  };

  const finalizePdfTreeNode_ = function(node) {
    if (!node) return null;
    node.pdfs = Array.isArray(node.pdfs) ? node.pdfs : [];
    node.children = Array.isArray(node.children) ? node.children : [];
    const seen = {};
    const dedupPdfs = [];
    node.pdfs.forEach(function(p) {
      if (p && p.id && !seen[String(p.id)]) {
        seen[String(p.id)] = true;
        dedupPdfs.push(p);
      }
    });
    dedupPdfs.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
    node.pdfs = dedupPdfs;

    const cleanChildren = [];
    node.children.forEach(function(ch) {
      const done = finalizePdfTreeNode_(ch);
      if (done && done.pdfCount > 0) cleanChildren.push(done);
    });
    cleanChildren.sort(function(a, b) { return aulasNaturalCompare_(a.name, b.name); });
    node.children = cleanChildren;

    let count = node.pdfs.length;
    for (let i = 0; i < node.children.length; i++) {
      count += Number(node.children[i].pdfCount || 0);
    }
    node.pdfCount = count;
    return node;
  };

  const collectPdfTreeRecursive_ = function(folder, relPathParts, flatPdfsOut, seenPdfIds, categoryFallback, unwrapReservedNames, prettyNameOverride) {
    const rawName = folder.getName();
    const displayName = prettyNameOverride || aulasPrettyLabel_(rawName);
    const node = {
      id: 'tree_' + folder.getId(),
      driveId: folder.getId(),
      name: displayName,
      rawName: rawName,
      pdfs: [],
      children: [],
      pdfCount: 0
    };

    const fit = folder.getFiles();
    while (fit.hasNext()) {
      const file = fit.next();
      if (file.isTrashed()) continue;
      const fId = file.getId();
      const fName = file.getName();
      if (aulasIsPdfFile_(fName, file.getMimeType()) && !seenPdfIds[fId]) {
        seenPdfIds[fId] = true;
        const upd = file.getLastUpdated();
        const updatedAt = upd ? upd.toISOString() : '';
        const size = Number(file.getSize() || 0);
        const title = aulasStripExt_(fName);
        node.pdfs.push({
          id: fId,
          title: title,
          size: size,
          updatedAt: updatedAt
        });
        if (flatPdfsOut) {
          flatPdfsOut.push({
            id: fId,
            title: title,
            theme: relPathParts.length ? relPathParts.join(' / ') : (categoryFallback || ''),
            size: size,
            updatedAt: updatedAt
          });
        }
      }
    }

    listChildrenFolders(folder).forEach(function(sub) {
      const subRawName = sub.getName();
      if (unwrapReservedNames && aulasIsPdfFolderName_(subRawName)) {
        const unwrapped = collectPdfTreeRecursive_(sub, relPathParts.slice(), flatPdfsOut, seenPdfIds, categoryFallback, false);
        if (unwrapped) {
          mergePdfListsDedup_(node.pdfs, unwrapped.pdfs);
          mergePdfTreeChildren_(node.children, unwrapped.children);
        }
      } else {
        const subPretty = aulasPrettyLabel_(subRawName);
        const childNode = collectPdfTreeRecursive_(sub, relPathParts.concat([subPretty]), flatPdfsOut, seenPdfIds, categoryFallback, unwrapReservedNames);
        if (childNode && childNode.pdfCount > 0) {
          mergePdfTreeChildren_(node.children, [childNode]);
        }
      }
    });

    return finalizePdfTreeNode_(node);
  };

  // Se o usuário arrastou a pasta "sanar" inteira para dentro de "HZ MED - Aulas",
  // desempacota automaticamente um único wrapper ("sanar", "sanarflix", "aulas") sem vídeos diretos.
  const scanRoot = aulasResolveScanRoot_(rootFolder);

  const specialties = [];
  const globalPdfs = [];
  const globalSeenPdfIds = {};
  const supportPdfTree = {
    id: 'support_root',
    driveId: '',
    name: 'Material de Apoio',
    rawName: 'pdfs',
    pdfs: [],
    children: [],
    pdfCount: 0
  };
  let totalVideos = 0;
  let totalPdfs = 0;
  let totalFolders = 0;

  const scanFiles = scanRoot.getFiles();
  const rootLooseVideos = [];
  while (scanFiles.hasNext()) {
    const f = scanFiles.next();
    if (f.isTrashed()) continue;
    const fId = f.getId();
    const fName = f.getName();
    if (aulasIsPdfFile_(fName, f.getMimeType()) && !globalSeenPdfIds[fId]) {
      globalSeenPdfIds[fId] = true;
      const upd = f.getLastUpdated();
      const pdfObj = { id: fId, title: aulasStripExt_(fName), category: 'Geral', size: Number(f.getSize() || 0), updatedAt: upd ? upd.toISOString() : '' };
      globalPdfs.push(pdfObj);
      supportPdfTree.pdfs.push({ id: pdfObj.id, title: pdfObj.title, size: pdfObj.size, updatedAt: pdfObj.updatedAt });
      totalPdfs++;
    } else if (aulasIsVideoFile_(fName, f.getMimeType())) {
      const upd = f.getLastUpdated();
      rootLooseVideos.push({ id: fId, title: aulasStripExt_(fName), theme: '', size: Number(f.getSize() || 0), updatedAt: upd ? upd.toISOString() : '' });
    }
  }

  const specialtyFolders = listChildrenFolders(scanRoot);
  specialtyFolders.forEach(function(spFolder) {
    const rawSpName = spFolder.getName();
    if (aulasIsPdfFolderName_(rawSpName)) {
      const spSlug = aulasSlug_(rawSpName);
      const isGenericPdfRoot = (spSlug === 'pdf' || spSlug === 'pdfs');
      if (isGenericPdfRoot && !supportPdfTree.driveId) {
        supportPdfTree.driveId = spFolder.getId();
      }
      const pdfList = [];
      const initialParts = isGenericPdfRoot ? [] : [aulasPrettyLabel_(rawSpName)];
      const treeNode = collectPdfTreeRecursive_(spFolder, initialParts, pdfList, globalSeenPdfIds, 'Materiais Gerais', false);
      pdfList.forEach(function(p) {
        globalPdfs.push({ id: p.id, title: p.title, category: p.theme || 'Materiais Gerais', size: p.size, updatedAt: p.updatedAt });
        totalPdfs++;
      });
      if (treeNode && treeNode.pdfCount > 0) {
        if (isGenericPdfRoot) {
          mergePdfListsDedup_(supportPdfTree.pdfs, treeNode.pdfs);
          mergePdfTreeChildren_(supportPdfTree.children, treeNode.children);
        } else {
          mergePdfTreeChildren_(supportPdfTree.children, [treeNode]);
        }
      }
      return;
    }

    const meta = aulasSpecialtyMeta_(rawSpName);
    const spDirectPdfs = [];
    const spSeenDirectPdfIds = {};
    const spDirectPdfTree = {
      id: 'tree_direct_' + spFolder.getId(),
      driveId: spFolder.getId(),
      name: 'Materiais Gerais · ' + meta.name,
      rawName: rawSpName,
      pdfs: [],
      children: [],
      pdfCount: 0
    };
    const spDirectVideos = [];
    const spSeenDirectVideoIds = {};

    const spFit = spFolder.getFiles();
    while (spFit.hasNext()) {
      const f = spFit.next();
      if (f.isTrashed()) continue;
      const fId = f.getId();
      const fName = f.getName();
      const mime = f.getMimeType();
      const size = Number(f.getSize() || 0);
      const upd = f.getLastUpdated();
      const updatedAt = upd ? upd.toISOString() : '';
      if (aulasIsVideoFile_(fName, mime) && !spSeenDirectVideoIds[fId]) {
        spSeenDirectVideoIds[fId] = true;
        spDirectVideos.push({ id: fId, title: aulasStripExt_(fName), theme: '', size: size, updatedAt: updatedAt });
      } else if (aulasIsPdfFile_(fName, mime) && !spSeenDirectPdfIds[fId]) {
        spSeenDirectPdfIds[fId] = true;
        const pObj = { id: fId, title: aulasStripExt_(fName), theme: meta.name, size: size, updatedAt: updatedAt };
        spDirectPdfs.push(pObj);
        spDirectPdfTree.pdfs.push({ id: pObj.id, title: pObj.title, size: pObj.size, updatedAt: pObj.updatedAt });
      }
    }

    const spChildFolders = listChildrenFolders(spFolder);
    const foldersOut = [];

    spChildFolders.forEach(function(child) {
      const childRawName = child.getName();
      if (aulasIsPdfFolderName_(childRawName)) {
        const childSlug = aulasSlug_(childRawName);
        const isGenericSub = (childSlug === 'pdf' || childSlug === 'pdfs');
        const subTree = collectPdfTreeRecursive_(child, isGenericSub ? [] : [aulasPrettyLabel_(childRawName)], spDirectPdfs, spSeenDirectPdfIds, meta.name, false);
        if (subTree && subTree.pdfCount > 0) {
          if (isGenericSub) {
            mergePdfListsDedup_(spDirectPdfTree.pdfs, subTree.pdfs);
            mergePdfTreeChildren_(spDirectPdfTree.children, subTree.children);
          } else {
            mergePdfTreeChildren_(spDirectPdfTree.children, [subTree]);
          }
        }
        return;
      }
      const videosOut = [];
      const pdfsOut = [];
      collectMediaInFolder(child, '', videosOut, pdfsOut, {}, {});
      videosOut.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
      pdfsOut.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });

      if (videosOut.length > 0 || pdfsOut.length > 0) {
        totalVideos += videosOut.length;
        totalPdfs += pdfsOut.length;
        totalFolders++;
        const folderPdfTree = pdfsOut.length > 0
          ? collectPdfTreeRecursive_(child, [], [], {}, meta.name, true)
          : null;
        foldersOut.push({
          id: child.getId(),
          name: aulasPrettyLabel_(childRawName),
          rawName: childRawName,
          shortTag: meta.shortTag,
          specialtyName: meta.name,
          videos: videosOut,
          pdfs: pdfsOut,
          pdfTree: (folderPdfTree && folderPdfTree.pdfCount > 0) ? folderPdfTree : null
        });
      }
    });

    finalizePdfTreeNode_(spDirectPdfTree);

    if (meta.isGlobalMaterial && spDirectVideos.length === 0 && foldersOut.length === 0) {
      spDirectPdfs.forEach(function(p) {
        if (!globalSeenPdfIds[p.id]) {
          globalSeenPdfIds[p.id] = true;
          globalPdfs.push({ id: p.id, title: p.title, category: meta.name, size: p.size, updatedAt: p.updatedAt });
          totalPdfs++;
        }
      });
      if (spDirectPdfTree.pdfCount > 0) {
        mergePdfTreeChildren_(supportPdfTree.children, [{
          id: 'tree_' + spFolder.getId(),
          driveId: spFolder.getId(),
          name: meta.name,
          rawName: rawSpName,
          pdfs: spDirectPdfTree.pdfs,
          children: spDirectPdfTree.children,
          pdfCount: spDirectPdfTree.pdfCount
        }]);
      }
      return;
    }

    let finalDirectPdfTree = spDirectPdfTree.pdfCount > 0 ? spDirectPdfTree : null;
    if (spDirectVideos.length > 0) {
      spDirectVideos.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
      totalVideos += spDirectVideos.length;
      totalFolders++;
      const onlyRootFolder = foldersOut.length === 0;
      const folderPdfs = onlyRootFolder ? spDirectPdfs.slice() : [];
      let rootFolderPdfTree = null;
      if (onlyRootFolder) {
        totalPdfs += folderPdfs.length;
        spDirectPdfs.length = 0;
        rootFolderPdfTree = finalDirectPdfTree;
        finalDirectPdfTree = null;
      }
      foldersOut.unshift({
        id: spFolder.getId() + '_geral',
        name: onlyRootFolder ? meta.name : 'Aulas Gerais',
        rawName: rawSpName,
        shortTag: meta.shortTag,
        specialtyName: meta.name,
        videos: spDirectVideos,
        pdfs: folderPdfs,
        pdfTree: rootFolderPdfTree
      });
    }

    spDirectPdfs.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
    totalPdfs += spDirectPdfs.length;

    if (foldersOut.length > 0 || spDirectPdfs.length > 0) {
      foldersOut.sort(function(a, b) { return aulasNaturalCompare_(a.name, b.name); });
      specialties.push({
        id: 'sp_' + spFolder.getId(),
        driveId: spFolder.getId(),
        name: meta.name,
        rawName: rawSpName,
        shortTag: meta.shortTag,
        order: meta.order,
        directPdfs: spDirectPdfs,
        directPdfTree: finalDirectPdfTree,
        folders: foldersOut
      });
    }
  });

  if (rootLooseVideos.length > 0) {
    rootLooseVideos.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
    totalVideos += rootLooseVideos.length;
    totalFolders++;
    specialties.push({
      id: 'sp_raiz',
      driveId: scanRoot.getId(),
      name: 'Extras',
      rawName: scanRoot.getName(),
      shortTag: 'EXT',
      order: 90,
      directPdfs: [],
      folders: [{
        id: scanRoot.getId() + '_geral',
        name: 'Aulas na Raiz',
        rawName: scanRoot.getName(),
        shortTag: 'EXT',
        specialtyName: 'Extras',
        videos: rootLooseVideos,
        pdfs: []
      }]
    });
  }

  specialties.sort(function(a, b) {
    if (a.order !== b.order) return a.order - b.order;
    return aulasNaturalCompare_(a.name, b.name);
  });
  globalPdfs.sort(function(a, b) { return aulasNaturalCompare_(a.title, b.title); });
  finalizePdfTreeNode_(supportPdfTree);

  return {
    version: 1,
    pdfTreeVersion: 2,
    syncedAt: new Date().toISOString(),
    folderId: rootFolder.getId(),
    folderName: rootFolder.getName(),
    folderUrl: 'https://drive.google.com/drive/folders/' + rootFolder.getId(),
    resolvedRootName: scanRoot.getName(),
    totalVideos: totalVideos,
    totalPdfs: totalPdfs,
    totalFolders: totalFolders,
    specialties: specialties,
    globalPdfs: globalPdfs,
    supportPdfTree: supportPdfTree
  };
}

function saveAulasCatalogSheet_(catalog) {
  const json = JSON.stringify(catalog);
  if (json.length > USER_SYNC_MAX_CHARS) {
    throw new Error('O catálogo de aulas excedeu o limite máximo suportado.');
  }
  const chunks = splitUserSyncPayload_(json);
  const rawSyncedAt = catalog && catalog.syncedAt;
  const updatedAt = (rawSyncedAt instanceof Date ? (isNaN(rawSyncedAt.getTime()) ? '' : rawSyncedAt.toISOString()) : String(rawSyncedAt || '').trim()) || new Date().toISOString();
  const expectedHash = hzAuthSha256Hex_(json);
  const stageKey = AULAS_META_ROW_ID + '__stage_' + Date.now() + '_' + Utilities.getUuid().replace(/-/g, '').slice(0, 6);
  const stageManifestKey = hzBuildSyncManifestKey_(stageKey);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('A sincronização de aulas está ocupada; tente novamente.');
  try {
    const sheet = getAulasSheet_();
    const props = PropertiesService.getScriptProperties();
    const ptrKey = 'HZ_AULAS_CATALOG_ACTIVE_PTR';
    const manifestPayload = JSON.stringify({
      key: stageKey,
      version: stageKey,
      chunks: chunks.length,
      length: json.length,
      sha256: expectedHash,
      updatedAt: updatedAt,
      committed: true
    });
    const allStageRows = chunks.map(function(chunk, index) {
      return [stageKey, index + 1, chunks.length, updatedAt, chunk];
    });
    allStageRows.push([stageManifestKey, 0, chunks.length, updatedAt, manifestPayload]);
    const cleanupNewStage = function() {
      try {
        const lastRow = sheet.getLastRow();
        if (lastRow > 1) {
          const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
          const badRows = [];
          for (let i = 0; i < colA.length; i++) {
            const val = String(colA[i][0] || '').trim();
            if (val === stageKey || val === stageManifestKey) badRows.push(i + 2);
          }
          if (badRows.length) {
            deleteRowGroups(sheet, badRows);
            SpreadsheetApp.flush();
          }
        }
      } catch (ce) {}
    };
    try {
      const startRow = Math.max(2, sheet.getLastRow() + 1);
      appendRowsInBatches(sheet, allStageRows, startRow, 500, [1, 4, 5]);
      SpreadsheetApp.flush();
      const readBack = sheet.getRange(startRow, 1, allStageRows.length, 5).getValues();
      let written = readBack.filter(function(r) { return String(r[0] || '') === stageKey && Number(r[1]) >= 1; })
        .sort(function(a, b) { return Number(a[1]) - Number(b[1]); });
      let manifestCheck = null;
      for (let i = readBack.length - 1; i >= 0; i--) {
        if (String(readBack[i][0] || '') === stageManifestKey) {
          try { manifestCheck = JSON.parse(String(readBack[i][4] || '{}')); } catch (me) {}
          break;
        }
      }
      if (written.length !== chunks.length || !manifestCheck) {
        written = hzReadSyncVersionRows_(sheet, stageKey);
        manifestCheck = hzReadCommittedManifest_(sheet, stageKey);
      }
      const verified = hzParseSyncRowsToPayload_(written, chunks.length, expectedHash, json.length);
      if (
        !verified ||
        verified.jsonLength !== json.length ||
        !manifestCheck ||
        manifestCheck.committed !== true ||
        manifestCheck.sha256 !== expectedHash ||
        manifestCheck.length !== json.length ||
        manifestCheck.chunks !== chunks.length
      ) {
        throw new Error('Falha na verificação dos blocos do catálogo de aulas; catálogo anterior mantido.');
      }
    } catch (e) {
      cleanupNewStage();
      throw e;
    }

    try {
      props.setProperty(ptrKey, JSON.stringify({
        key: stageKey,
        chunks: chunks.length,
        length: json.length,
        sha256: expectedHash,
        updatedAt: updatedAt,
        manifestKey: stageManifestKey
      }));
    } catch (ptrErr) {
      cleanupNewStage();
      throw ptrErr;
    }

    try {
      const lastRow = sheet.getLastRow();
      if (lastRow > 1) {
        const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        const delRows = [];
        for (let i = 0; i < colA.length; i++) {
          const val = String(colA[i][0] || '').trim();
          if (val !== stageKey && val !== stageManifestKey && (val === AULAS_META_ROW_ID || val.indexOf(AULAS_META_ROW_ID + '__stage_') === 0)) {
            delRows.push(i + 2);
          }
        }
        if (delRows.length) {
          deleteRowGroups(sheet, delRows);
          SpreadsheetApp.flush();
        }
      }
    } catch (cleanupErr) {}
  } finally {
    lock.releaseLock();
  }
  return { chunks: chunks.length, characters: json.length };
}

function readAulasCatalogSheet_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('Leitura de aulas ocupada; tente novamente.');
  try {
    const sheet = getAulasSheet_();
    const props = PropertiesService.getScriptProperties();
    const ptrKey = 'HZ_AULAS_CATALOG_ACTIVE_PTR';
    let ptr = null;
    try {
      const rawPtr = String(props.getProperty(ptrKey) || '').trim();
      if (rawPtr) ptr = JSON.parse(rawPtr);
    } catch (e) { ptr = null; }
    if (ptr && ptr.key && !hzIsSyncManifestKey_(ptr.key)) {
      try {
        const manifest = hzReadCommittedManifest_(sheet, String(ptr.key));
        const expectedChunks = Number(ptr.chunks || (manifest && manifest.chunks) || 0);
        const expectedHash = String(ptr.sha256 || (manifest && manifest.sha256) || '');
        const expectedLength = typeof ptr.length === 'number'
          ? ptr.length
          : (manifest && typeof manifest.length === 'number' ? manifest.length : -1);
        const rows = hzReadSyncVersionRows_(sheet, String(ptr.key));
        const parsed = hzParseSyncRowsToPayload_(rows, expectedChunks, expectedHash, expectedLength);
        if (parsed && parsed.data) return parsed.data;
      } catch (e) {}
    }
    const recovered = hzRecoverVersionFromSheet_(sheet, AULAS_META_ROW_ID + '__stage_', AULAS_META_ROW_ID);
    if (recovered.best && recovered.best.data) {
      const best = recovered.best;
      if (!best.isLegacyExact && (!ptr || String(ptr.key || '') !== best.key)) {
        try {
          props.setProperty(ptrKey, JSON.stringify({
            key: best.key,
            chunks: best.chunks,
            length: best.length,
            sha256: best.sha256,
            updatedAt: best.updatedAt || '',
            manifestKey: hzBuildSyncManifestKey_(best.key)
          }));
        } catch (healErr) {}
      }
      return best.data;
    }
    return null;
  } finally {
    lock.releaseLock();
  }
}

function attachAulasRuntimeMeta_(catalog, optionalFolder) {
  if (!catalog || typeof catalog !== 'object') return catalog;
  const props = PropertiesService.getScriptProperties();
  catalog.driveApiKey = String(props.getProperty(AULAS_API_KEY_PROP_KEY) || '').trim();
  let isPublicLink = false;
  try {
    let f = optionalFolder;
    if (!f && catalog.folderId) {
      f = DriveApp.getFolderById(String(catalog.folderId));
    }
    if (f) {
      const acc = f.getSharingAccess();
      isPublicLink = (acc === DriveApp.Access.ANYONE_WITH_LINK || acc === DriveApp.Access.ANYONE);
    }
  } catch (e) {
    isPublicLink = false;
  }
  catalog.isPublicLink = isPublicLink;
  return catalog;
}

function getAulasCatalog(payload) {
  requireUserSyncToken_(payload || {});
  const saved = readAulasCatalogSheet_();
  if (saved && Array.isArray(saved.specialties) && !String(payload && payload.forceRefresh || '').trim()) {
    return { ok: true, found: true, catalog: attachAulasRuntimeMeta_(saved, null) };
  }
  const folder = ensureAulasDriveFolder_(payload && (payload.folderId || payload.folderUrl || payload.folderUrlOrId));
  if (String(payload && payload.forceRefresh || '').trim() === '1') {
    const catalog = collectAulasFolderTree_(folder);
    saveAulasCatalogSheet_(catalog);
    return { ok: true, found: true, synced: true, catalog: attachAulasRuntimeMeta_(catalog, folder) };
  }
  const fallbackCatalog = saved || {
    version: 1,
    syncedAt: '',
    folderId: folder.getId(),
    folderName: folder.getName(),
    folderUrl: 'https://drive.google.com/drive/folders/' + folder.getId(),
    resolvedRootName: folder.getName(),
    totalVideos: 0,
    totalPdfs: 0,
    totalFolders: 0,
    specialties: [],
    globalPdfs: []
  };
  return {
    ok: true,
    found: Boolean(saved),
    catalog: attachAulasRuntimeMeta_(fallbackCatalog, folder)
  };
}

function syncAulasDrive(payload) {
  requireUserSyncToken_(payload || {});
  const folder = ensureAulasDriveFolder_(payload && (payload.folderId || payload.folderUrl || payload.folderUrlOrId));
  const catalog = collectAulasFolderTree_(folder);
  const saveStats = saveAulasCatalogSheet_(catalog);
  return { ok: true, synced: true, catalog: attachAulasRuntimeMeta_(catalog, folder), saveStats: saveStats };
}

function setAulasDriveFolder(payload) {
  requireUserSyncToken_(payload || {});
  const raw = payload && (payload.folderUrlOrId || payload.folderUrl || payload.folderId);
  if (!extractDriveFolderId_(raw)) {
    throw new Error('Cole o link completo ou o ID de uma pasta válida do Google Drive.');
  }
  const folder = ensureAulasDriveFolder_(raw);
  const catalog = collectAulasFolderTree_(folder);
  const saveStats = saveAulasCatalogSheet_(catalog);
  return { ok: true, synced: true, catalog: attachAulasRuntimeMeta_(catalog, folder), saveStats: saveStats };
}

function enableAulasPublicLink(payload) {
  const p = payload || {};
  const session = hzAuthRequireScope_(p.token, 'enableaulaspubliclink', '');
  const isInternal = Boolean(session && (session.internal || session.scope === '__internal__'));
  const explicitConfirm = p.explicitConfirm === true || String(p.explicitConfirm || '').trim().toLowerCase() === 'true';
  if (!isInternal && !explicitConfirm) {
    throw new Error('Alteração de permissão pública do Google Drive requer confirmação explícita (explicitConfirm: true).');
  }
  const folder = ensureAulasDriveFolder_(p.folderId || p.folderUrl || p.folderUrlOrId);
  try {
    folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    throw new Error('Não foi possível liberar o acesso via link desta pasta no Google Drive: ' + (err && err.message ? err.message : err));
  }
  return {
    ok: true,
    isPublicLink: true,
    folderId: folder.getId(),
    folderName: folder.getName(),
    folderUrl: 'https://drive.google.com/drive/folders/' + folder.getId(),
    message: 'Pasta "' + folder.getName() + '" liberada para leitura via link (Player Próprio sem login/cookies).'
  };
}

// Execute manualmente no Apps Script se preferir liberar a pasta direto por lá.
function liberarPastaAulasParaPlayer() {
  return enableAulasPublicLink({ token: INTERNAL_SERVER_SECRET_ });
}

function setAulasDriveApiKey(payload) {
  requireUserSyncToken_(payload || {});
  const apiKey = String((payload && payload.apiKey) || '').trim();
  const props = PropertiesService.getScriptProperties();
  if (apiKey) {
    props.setProperty(AULAS_API_KEY_PROP_KEY, apiKey);
  } else {
    props.deleteProperty(AULAS_API_KEY_PROP_KEY);
  }
  return {
    ok: true,
    hasApiKey: Boolean(apiKey),
    driveApiKey: apiKey
  };
}

function getAulasPdfData(payload) {
  requireUserSyncToken_(payload || {});
  const fileId = extractDriveFolderId_(payload && (payload.fileId || payload.id));
  if (!fileId) {
    throw new Error('ID do arquivo PDF inválido ou ausente.');
  }
  let file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (err) {
    throw new Error('Não foi possível acessar o PDF no Google Drive. Verifique as permissões.');
  }
  if (!file || file.isTrashed()) {
    throw new Error('Este PDF está na lixeira ou não foi encontrado.');
  }
  const size = Number(file.getSize() || 0);
  if (size > 24 * 1024 * 1024) {
    throw new Error('Este PDF ultrapassa 24 MB para leitura interna direta; use o botão "Abrir em nova aba".');
  }
  const blob = file.getBlob();
  return {
    ok: true,
    id: file.getId(),
    name: file.getName(),
    mimeType: blob.getContentType() || 'application/pdf',
    size: size,
    base64: Utilities.base64Encode(blob.getBytes())
  };
}

function aulasSanitizeDriveSegment_(rawName) {
  let clean = String(rawName == null ? '' : rawName)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean === '.' || clean === '..') return '';
  if (clean.length > 120) clean = clean.slice(0, 120).trim();
  return clean;
}

function aulasFindOrCreateSupportRoot_(scanRoot, createIfMissing) {
  const subs = aulasListChildrenFolders_(scanRoot);
  let fallbackPdf = null;
  let fallbackOther = null;
  for (let i = 0; i < subs.length; i++) {
    const f = subs[i];
    const s = aulasSlug_(f.getName());
    if (s === 'pdfs') return f;
    if (s === 'pdf' && !fallbackPdf) fallbackPdf = f;
    if (aulasIsPdfFolderName_(f.getName()) && !fallbackOther) fallbackOther = f;
  }
  if (fallbackPdf) return fallbackPdf;
  if (fallbackOther) return fallbackOther;
  if (createIfMissing) {
    return scanRoot.createFolder('pdfs');
  }
  return null;
}

function aulasFolderIsInsideRoot_(folder, ancestorFolder) {
  if (!folder || !ancestorFolder) return false;
  const targetId = String(ancestorFolder.getId());
  if (String(folder.getId()) === targetId) return true;
  let queue = [folder];
  const visited = {};
  let depth = 0;
  while (queue.length > 0 && depth < 12) {
    const nextQueue = [];
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      const curId = String(cur.getId());
      if (visited[curId]) continue;
      visited[curId] = true;
      const parents = cur.getParents();
      while (parents.hasNext()) {
        const p = parents.next();
        if (String(p.getId()) === targetId) return true;
        if (!visited[String(p.getId())]) nextQueue.push(p);
      }
    }
    queue = nextQueue;
    depth++;
  }
  return false;
}

function editorListDrivePdfFolders(payload) {
  requireUserSyncToken_(payload || {});
  const rootFolder = ensureAulasDriveFolder_(payload && (payload.folderId || payload.folderUrl || payload.folderUrlOrId));
  const scanRoot = aulasResolveScanRoot_(rootFolder);
  const supportRoot = aulasFindOrCreateSupportRoot_(scanRoot, false);
  const supportRootId = supportRoot ? String(supportRoot.getId()) : '';

  const folders = [];
  const collectSubtree = function(folder, group, prefixParts, depth) {
    if (depth > 6) return;
    const subs = aulasListChildrenFolders_(folder);
    subs.forEach(function(sub) {
      const pretty = aulasPrettyLabel_(sub.getName());
      const pathParts = prefixParts.concat([pretty]);
      folders.push({
        id: sub.getId(),
        name: pretty,
        rawName: sub.getName(),
        group: group,
        depth: depth,
        label: pathParts.join(' › '),
        path: pathParts
      });
      collectSubtree(sub, group, pathParts, depth + 1);
    });
  };

  folders.push({
    id: supportRootId || '__SUPPORT_ROOT__',
    name: 'Material de Apoio',
    rawName: supportRoot ? supportRoot.getName() : 'pdfs',
    group: 'support',
    depth: 0,
    isDefaultSupportRoot: true,
    label: '📚 Material de Apoio (pasta principal de PDFs)',
    path: ['Material de Apoio']
  });

  if (supportRoot) {
    collectSubtree(supportRoot, 'support', ['Material de Apoio'], 1);
  }

  const topSubs = aulasListChildrenFolders_(scanRoot);
  topSubs.forEach(function(spFolder) {
    const rawName = spFolder.getName();
    if (supportRoot && String(spFolder.getId()) === supportRootId) return;
    if (aulasIsPdfFolderName_(rawName)) {
      const labelName = aulasPrettyLabel_(rawName);
      folders.push({
        id: spFolder.getId(),
        name: labelName,
        rawName: rawName,
        group: 'support',
        depth: 1,
        label: '📚 Material de Apoio › ' + labelName,
        path: ['Material de Apoio', labelName]
      });
      collectSubtree(spFolder, 'support', ['Material de Apoio', labelName], 2);
      return;
    }
    const meta = aulasSpecialtyMeta_(rawName);
    const group = meta.isGlobalMaterial ? 'support' : 'specialty';
    const rootLabel = meta.isGlobalMaterial ? ('Material de Apoio › ' + meta.name) : meta.name;
    const prefix = meta.isGlobalMaterial ? ['Material de Apoio', meta.name] : [meta.name];
    folders.push({
      id: spFolder.getId(),
      name: meta.name,
      rawName: rawName,
      group: group,
      shortTag: meta.shortTag,
      depth: meta.isGlobalMaterial ? 1 : 0,
      label: (meta.isGlobalMaterial ? '📚 ' : '📂 ') + rootLabel,
      path: prefix
    });
    collectSubtree(spFolder, group, prefix, meta.isGlobalMaterial ? 2 : 1);
  });

  return {
    ok: true,
    rootFolderId: rootFolder.getId(),
    rootFolderName: rootFolder.getName(),
    supportRootId: supportRootId,
    folders: folders
  };
}

function editorUploadDrivePdf(payload) {
  requireUserSyncToken_(payload || {});
  const p = payload || {};
  let rawFileName = aulasSanitizeDriveSegment_(p.fileName || p.name || '');
  if (!rawFileName) {
    throw new Error('Nome do arquivo PDF inválido.');
  }
  if (!/\.pdf$/i.test(rawFileName)) {
    rawFileName += '.pdf';
  }

  let cleanBase64 = String(p.base64 || '').trim();
  const commaIdx = cleanBase64.indexOf(',');
  if (cleanBase64.indexOf('data:') === 0 && commaIdx !== -1) {
    cleanBase64 = cleanBase64.slice(commaIdx + 1).trim();
  }
  if (!cleanBase64) {
    throw new Error('Conteúdo do PDF vazio.');
  }

  const bytes = Utilities.base64Decode(cleanBase64);
  if (!bytes || !bytes.length) {
    throw new Error('Não foi possível decodificar os bytes do PDF.');
  }
  const maxBytes = 25 * 1024 * 1024;
  if (bytes.length > maxBytes) {
    throw new Error('O PDF "' + rawFileName + '" ultrapassa 25 MB; envie arquivos acima de 25 MB diretamente no Google Drive.');
  }

  const rawSegments = [];
  if (p.newFolderPath) {
    String(p.newFolderPath).split(/[\\/]+/).forEach(function(seg) {
      const clean = aulasSanitizeDriveSegment_(seg);
      if (clean) rawSegments.push(clean);
    });
  }
  if (Array.isArray(p.relativeFolders)) {
    p.relativeFolders.forEach(function(seg) {
      const clean = aulasSanitizeDriveSegment_(seg);
      if (clean) rawSegments.push(clean);
    });
  }
  if (rawSegments.length > 10) {
    throw new Error('Profundidade máxima de subpastas (10 níveis) excedida.');
  }

  const replaceExisting = p.replaceExisting !== false;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) {
    throw new Error('Outro envio para o Google Drive está em andamento; tente novamente.');
  }

  try {
    const rootFolder = ensureAulasDriveFolder_(p.rootFolderId || '');
    const scanRoot = aulasResolveScanRoot_(rootFolder);
    const targetFolderId = extractDriveFolderId_(p.targetFolderId);
    let baseFolder = null;

    if (!p.targetFolderId || p.targetFolderId === '__SUPPORT_ROOT__') {
      baseFolder = aulasFindOrCreateSupportRoot_(scanRoot, true);
    } else if (targetFolderId) {
      try {
        baseFolder = DriveApp.getFolderById(targetFolderId);
      } catch (err) {
        throw new Error('Pasta de destino não encontrada ou sem permissão no Google Drive.');
      }
      if (!baseFolder || baseFolder.isTrashed()) {
        throw new Error('A pasta de destino está na lixeira do Google Drive.');
      }
      if (!aulasFolderIsInsideRoot_(baseFolder, rootFolder)) {
        throw new Error('A pasta selecionada não pertence à pasta principal de aulas do sistema.');
      }
    } else {
      baseFolder = aulasFindOrCreateSupportRoot_(scanRoot, true);
    }

    let currentFolder = baseFolder;
    for (let i = 0; i < rawSegments.length; i++) {
      const seg = rawSegments[i];
      const segSlug = aulasSlug_(seg);
      const children = aulasListChildrenFolders_(currentFolder);
      let matched = null;
      for (let j = 0; j < children.length; j++) {
        if (aulasSlug_(children[j].getName()) === segSlug || children[j].getName().toLowerCase() === seg.toLowerCase()) {
          matched = children[j];
          break;
        }
      }
      currentFolder = matched || currentFolder.createFolder(seg);
    }

    let existingMatch = null;
    const filesIt = currentFolder.getFiles();
    const targetLower = rawFileName.toLowerCase();
    while (filesIt.hasNext()) {
      const existing = filesIt.next();
      if (!existing.isTrashed() && String(existing.getName() || '').toLowerCase() === targetLower) {
        existingMatch = existing;
        break;
      }
    }

    if (existingMatch && !replaceExisting) {
      return {
        ok: true,
        skipped: true,
        replaced: false,
        fileId: existingMatch.getId(),
        fileName: existingMatch.getName(),
        size: Number(existingMatch.getSize() || bytes.length),
        folderId: currentFolder.getId(),
        folderName: currentFolder.getName()
      };
    }

    let replaced = false;
    if (existingMatch && replaceExisting) {
      existingMatch.setTrashed(true);
      replaced = true;
    }

    const blob = Utilities.newBlob(bytes, 'application/pdf', rawFileName);
    const created = currentFolder.createFile(blob);
    return {
      ok: true,
      skipped: false,
      replaced: replaced,
      fileId: created.getId(),
      fileName: created.getName(),
      size: bytes.length,
      folderId: currentFolder.getId(),
      folderName: currentFolder.getName()
    };
  } finally {
    lock.releaseLock();
  }
}

// Execute manualmente no editor do Apps Script para criar a pasta "HZ MED - Aulas"
// no Google Drive e indexar os vídeos e PDFs já enviados para lá.
function setupAulasDrive(optionalFolderUrlOrId) {
  getAulasSheet_();
  const folder = ensureAulasDriveFolder_(optionalFolderUrlOrId);
  const catalog = collectAulasFolderTree_(folder);
  saveAulasCatalogSheet_(catalog);
  return {
    ok: true,
    folderId: folder.getId(),
    folderName: folder.getName(),
    folderUrl: 'https://drive.google.com/drive/folders/' + folder.getId(),
    totalVideos: catalog.totalVideos,
    totalPdfs: catalog.totalPdfs,
    totalFolders: catalog.totalFolders,
    message: 'Pasta "' + folder.getName() + '" preparada no Google Drive e aba AulasDriveCatalogo pronta.'
  };
}

// ============================================================================
// ROTAS DE PROGRESSO DO INDEX
// Mantém o estado no snapshot individual do usuário e espelha listas em storage
// para que o index continue conseguindo sincronizar tudo entre dispositivos.
// ============================================================================

function progressUserId_(payload) {
  // Todas as rotas de progresso individuais exigem sessão autenticada.
  requireUserSyncToken_(payload || {});
  const id = resolveCanonicalProgressUserId_(payload && (payload.userId || payload.user_id));
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) throw new Error('Identificador de usuário inválido.');
  return id;
}

function parseSnapshotValue_(snapshot, key, fallback) {
  try {
    const raw = snapshot && snapshot.storage ? snapshot.storage[key] : null;
    if (raw == null || raw === '') return fallback;
    const value = JSON.parse(String(raw));
    return value == null ? fallback : value;
  } catch (e) { return fallback; }
}

function withSyncLock_(fn, timeoutMs) {
  const lock = LockService.getScriptLock();
  const waitMs = Number(timeoutMs || 20000);
  if (!lock.tryLock(waitMs)) {
    throw new Error('A sincronização está ocupada; tente novamente em alguns segundos.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function readProgressSnapshotUnlocked_(userId) {
  const got = readUserSyncStateUnlocked_(userId);
  const snapshot = got && got.found && got.data && typeof got.data === 'object' ? got.data : {};
  snapshot.schema = 1;
  snapshot.userId = userId;
  snapshot.storage = snapshot.storage && typeof snapshot.storage === 'object' ? snapshot.storage : {};
  snapshot.appState = snapshot.appState && typeof snapshot.appState === 'object' ? snapshot.appState : {};
  snapshot.questionStates = Array.isArray(snapshot.questionStates)
    ? snapshot.questionStates
    : parseSnapshotValue_(snapshot, 'hfoqo_question_states_v1', []);
  snapshot.answers = Array.isArray(snapshot.answers)
    ? snapshot.answers
    : parseSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', []);
  snapshot.completedThemeKeys = Array.isArray(snapshot.completedThemeKeys)
    ? snapshot.completedThemeKeys
    : parseSnapshotValue_(snapshot, 'hfoqo_completed_theme_keys_v1', []);
  snapshot.challengeHistory = Array.isArray(snapshot.challengeHistory)
    ? snapshot.challengeHistory
    : parseSnapshotValue_(snapshot, 'hfoqo_challenge_history_v1', []);
  snapshot.diagnosisExcludedQuestionKeys = Array.isArray(snapshot.diagnosisExcludedQuestionKeys)
    ? snapshot.diagnosisExcludedQuestionKeys
    : parseSnapshotValue_(snapshot, 'hfoqo_diagnosis_excluded_v1', []);
  return snapshot;
}

function readProgressSnapshot_(userId) {
  return withSyncLock_(function() {
    return readProgressSnapshotUnlocked_(userId);
  }, 15000);
}

function writeSnapshotValue_(snapshot, key, value) {
  snapshot.storage[key] = JSON.stringify(value);
}

function commitProgressSnapshotUnlocked_(snapshot) {
  snapshot.updatedAt = new Date().toISOString();
  snapshot.storage = snapshot.storage || {};
  snapshot.appState = snapshot.appState || {};
  // Espelha os registros estruturados em localStorage sincronizado: o index faz
  // merge de snapshots completos e, assim, não apaga dados gravados por estas rotas.
  writeSnapshotValue_(snapshot, 'hfoqo_question_states_v1', snapshot.questionStates || []);
  writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', snapshot.answers || []);
  writeSnapshotValue_(snapshot, 'hfoqo_completed_theme_keys_v1', snapshot.completedThemeKeys || []);
  writeSnapshotValue_(snapshot, 'hfoqo_challenge_history_v1', snapshot.challengeHistory || []);
  writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_excluded_v1', snapshot.diagnosisExcludedQuestionKeys || []);
  return writeUserSyncStateUnlocked_(snapshot.userId, snapshot);
}

function commitProgressSnapshot_(snapshot) {
  return withSyncLock_(function() {
    return commitProgressSnapshotUnlocked_(snapshot);
  }, 20000);
}

function uniqueStrings_(value) {
  return Array.from(new Set((Array.isArray(value) ? value : []).map(function(x) { return String(x); }).filter(Boolean)));
}

function readSnapshotArray_(snapshot, stateKey, storageKey) {
  if (Array.isArray(snapshot[stateKey])) return snapshot[stateKey].slice();
  const fromStorage = parseSnapshotValue_(snapshot, storageKey, []);
  return Array.isArray(fromStorage) ? fromStorage : [];
}

function writeProgressArray_(snapshot, stateKey, storageKey, value) {
  snapshot[stateKey] = value;
  writeSnapshotValue_(snapshot, storageKey, value);
  // Mantém appState alinhado com localStorage sincronizado. Sem isso, um snapshot
  // antigo poderia ter prioridade sobre a lista recém-gravada pela rota individual.
  const appStateKeys = new Set([
    'completedQuestionIds', 'completedImmersaoQuestionIds', 'completedThemeHistory',
    'desafioThemeHistory', 'desafioKnownQuestionIds', 'desafioLimboQuestionIds',
    'trilhaLimboQuestionIds', 'limboList', 'limboSelections', 'activityLog',
    'activeRound', 'dailyPlan'
  ]);
  if (appStateKeys.has(stateKey)) {
    snapshot.appState = snapshot.appState && typeof snapshot.appState === 'object' ? snapshot.appState : {};
    snapshot.appState[stateKey] = value;
  }
}

function upsertQuestionState_(snapshot, questionData, modeOverride) {
  const d = questionData && typeof questionData === 'object' ? questionData : {};
  const qid = String(d.questionKey || d.qid || d.id || '').trim();
  if (!qid) throw new Error('A questão não possui questionKey.');
  const mode = String(modeOverride || d.mode || 'trilha').trim().toLowerCase();
  const result = String(d.result || (d.inLimbo ? 'limbo' : 'concluida')).trim().toLowerCase();
  const state = {
    ...d,
    questionKey: qid,
    mode: mode,
    result: result,
    completed: (mode === 'desafio' || mode === 'trilha' || mode === 'banco' || mode === 'simulados-geral') ? true : (result !== 'limbo' && d.completed !== false),
    inLimbo: result === 'limbo' || d.inLimbo === true,
    challengeJaSei: mode === 'desafio' && ['ja_sei', 'limbo', 'concluida', 'completed'].indexOf(result) >= 0,
    origins: [mode],
    updatedAt: new Date().toISOString()
  };
  const states = readSnapshotArray_(snapshot, 'questionStates', 'hfoqo_question_states_v1');
  const index = states.findIndex(function(item) {
    return String(item && item.questionKey || '') === qid && String(item && item.mode || (item && item.origins && item.origins[0]) || '') === mode;
  });
  if (index >= 0) states[index] = Object.assign({}, states[index], state);
  else states.push(state);
  // Cap for safety while retaining enough history for regular use.
  const capped = states.slice(-20000);
  writeProgressArray_(snapshot, 'questionStates', 'hfoqo_question_states_v1', capped);

  const storage = snapshot.storage;
  const stateObj = snapshot.appState;
  const challengeKnown = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_desafio_known_questions', stateObj.desafioKnownQuestionIds || []));
  const challengeLimbo = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_desafio_limbo_questions', stateObj.desafioLimboQuestionIds || []));
  const trilhaLimbo = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_trilha_limbo_questions', stateObj.trilhaLimboQuestionIds || []));
  const completed = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_completed_questions', stateObj.completedQuestionIds || []));
  const immersionDone = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_completed_immersao_questions', stateObj.completedImmersaoQuestionIds || []));
  const globalLimbo = uniqueStrings_(parseSnapshotValue_(snapshot, 'hfoqo_limbo', stateObj.limboList || []));

  if (mode === 'desafio') {
    if (result === 'limbo') {
      writeProgressArray_(snapshot, 'desafioLimboQuestionIds', 'hfoqo_desafio_limbo_questions', uniqueStrings_(challengeLimbo.concat([qid])));
      writeProgressArray_(snapshot, 'desafioKnownQuestionIds', 'hfoqo_desafio_known_questions', uniqueStrings_(challengeKnown.concat([qid])));
      writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', uniqueStrings_(globalLimbo.concat([qid])));
    } else {
      writeProgressArray_(snapshot, 'desafioKnownQuestionIds', 'hfoqo_desafio_known_questions', uniqueStrings_(challengeKnown.concat([qid])));
      writeProgressArray_(snapshot, 'desafioLimboQuestionIds', 'hfoqo_desafio_limbo_questions', challengeLimbo.filter(function(id) { return id !== qid; }));
      if (!trilhaLimbo.includes(qid)) writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', globalLimbo.filter(function(id) { return id !== qid; }));
    }
  } else if (mode === 'trilha') {
    if (result === 'limbo') {
      writeProgressArray_(snapshot, 'trilhaLimboQuestionIds', 'hfoqo_trilha_limbo_questions', uniqueStrings_(trilhaLimbo.concat([qid])));
      writeProgressArray_(snapshot, 'completedQuestionIds', 'hfoqo_completed_questions', uniqueStrings_(completed.concat([qid])));
      writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', uniqueStrings_(globalLimbo.concat([qid])));
    } else {
      writeProgressArray_(snapshot, 'completedQuestionIds', 'hfoqo_completed_questions', uniqueStrings_(completed.concat([qid])));
      writeProgressArray_(snapshot, 'trilhaLimboQuestionIds', 'hfoqo_trilha_limbo_questions', trilhaLimbo.filter(function(id) { return id !== qid; }));
      if (!challengeLimbo.includes(qid)) writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', globalLimbo.filter(function(id) { return id !== qid; }));
    }
  } else if (mode === 'imersao') {
    if (result === 'limbo') {
      writeProgressArray_(snapshot, 'completedImmersaoQuestionIds', 'hfoqo_completed_immersao_questions', immersionDone.filter(function(id) { return id !== qid; }));
      writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', uniqueStrings_(globalLimbo.concat([qid])));
    } else {
      writeProgressArray_(snapshot, 'completedImmersaoQuestionIds', 'hfoqo_completed_immersao_questions', uniqueStrings_(immersionDone.concat([qid])));
      if (!challengeLimbo.includes(qid) && !trilhaLimbo.includes(qid)) writeProgressArray_(snapshot, 'limboList', 'hfoqo_limbo', globalLimbo.filter(function(id) { return id !== qid; }));
    }
  }

  const history = Array.isArray(stateObj.activityLog) ? stateObj.activityLog.slice() : parseSnapshotValue_(snapshot, 'hfoqo_activity_log', []);
  stateObj.activityLog = Array.isArray(history) ? history : [];
  stateObj.desafioKnownQuestionIds = parseSnapshotValue_(snapshot, 'hfoqo_desafio_known_questions', stateObj.desafioKnownQuestionIds || []);
  stateObj.desafioLimboQuestionIds = parseSnapshotValue_(snapshot, 'hfoqo_desafio_limbo_questions', stateObj.desafioLimboQuestionIds || []);
  stateObj.trilhaLimboQuestionIds = parseSnapshotValue_(snapshot, 'hfoqo_trilha_limbo_questions', stateObj.trilhaLimboQuestionIds || []);
  return state;
}

function saveQuestionProgress_(payload, modeOverride) {
  const userId = progressUserId_(payload);
  const data = payload && payload.data && typeof payload.data === 'object' ? payload.data : payload;
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    upsertQuestionState_(snapshot, data, modeOverride);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, userId: userId, questionKey: String(data.questionKey || data.qid || data.id || ''), updatedAt: saved.updatedAt };
  }, 20000);
}

function saveProgressAnswer_(payload) {
  const userId = progressUserId_(payload);
  let data = payload && payload.data;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch (e) { throw new Error('Dados da resposta em JSON inválido.'); }
  }
  if (!data || typeof data !== 'object') throw new Error('Dados da resposta não informados.');
  const answerId = String(data.answerId || data.sessionKey || (data.questionKey + ':' + (data.answeredAt || new Date().toISOString()))).trim();
  if (!answerId || !String(data.questionKey || data.id || '').trim()) throw new Error('Resposta sem identificador da questão.');
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    const answers = readSnapshotArray_(snapshot, 'answers', 'hfoqo_diagnosis_answers_v1');
    const record = Object.assign({}, data, {
      userId: userId,
      answerId: answerId,
      questionKey: String(data.questionKey || data.id),
      answeredAt: String(data.answeredAt || new Date().toISOString())
    });
    const found = answers.findIndex(function(item) { return String(item && item.answerId || '') === answerId; });
    if (found >= 0) answers[found] = Object.assign({}, answers[found], record);
    else answers.push(record);
    snapshot.answers = answers.slice(-20000);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', snapshot.answers);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, answerId: answerId, updatedAt: saved.updatedAt };
  }, 20000);
}

function saveChallengeRecord_(payload) {
  const userId = progressUserId_(payload);
  let data = payload && payload.data;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { throw new Error('Dados do Desafio em JSON inválido.'); } }
  if (!data || typeof data !== 'object') throw new Error('Dados do Desafio não informados.');
  const id = String(data.challengeId || data.id || '').trim();
  if (!id) throw new Error('Identificador da rodada do Desafio não informado.');
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    const rows = readSnapshotArray_(snapshot, 'challengeHistory', 'hfoqo_challenge_history_v1');
    const record = Object.assign({}, data, { challengeId: id, userId: userId, updatedAt: new Date().toISOString() });
    const index = rows.findIndex(function(item) { return String(item && item.challengeId || '') === id; });
    if (index >= 0) rows[index] = Object.assign({}, rows[index], record);
    else rows.push(record);
    snapshot.challengeHistory = rows.slice(-5000);
    writeSnapshotValue_(snapshot, 'hfoqo_challenge_history_v1', snapshot.challengeHistory);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, challengeId: id, updatedAt: saved.updatedAt };
  }, 20000);
}

function completeProgressTheme_(payload) {
  const userId = progressUserId_(payload);
  let data = payload && payload.data;
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { throw new Error('Dados do tema em JSON inválido.'); } }
  data = data && typeof data === 'object' ? data : {};
  const themeKey = String(data.themeKey || data.id || '').trim();
  if (!themeKey) throw new Error('Identificador do tema não informado.');
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    const keys = uniqueStrings_(readSnapshotArray_(snapshot, 'completedThemeKeys', 'hfoqo_completed_theme_keys_v1').concat([themeKey]));
    writeProgressArray_(snapshot, 'completedThemeKeys', 'hfoqo_completed_theme_keys_v1', keys);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, completedThemeKeys: keys, updatedAt: saved.updatedAt };
  }, 20000);
}

function getProgressStateForUser_(payload) {
  const userId = progressUserId_(payload);
  const snapshot = readProgressSnapshot_(userId);
  const excluded = new Set(uniqueStrings_(snapshot.diagnosisExcludedQuestionKeys));
  const answers = readSnapshotArray_(snapshot, 'answers', 'hfoqo_diagnosis_answers_v1')
    .filter(function(a) {
      const qid = String(a && (a.questionKey || a.id) || '');
      const aMode = String(a && a.mode || '');
      return qid && !excluded.has(qid) && !(aMode && excluded.has(aMode + '|' + qid));
    });
  const settings = Object.assign({}, snapshot.appState || {});
  return {
    ok: true,
    found: true,
    userId: userId,
    updatedAt: String(snapshot.updatedAt || ''),
    questionStates: readSnapshotArray_(snapshot, 'questionStates', 'hfoqo_question_states_v1'),
    completedThemeKeys: readSnapshotArray_(snapshot, 'completedThemeKeys', 'hfoqo_completed_theme_keys_v1'),
    limboSelections: settings.limboSelections && typeof settings.limboSelections === 'object'
      ? settings.limboSelections : parseSnapshotValue_(snapshot, 'hfoqo_limbo_selections', {}),
    answers: answers,
    challengeHistory: readSnapshotArray_(snapshot, 'challengeHistory', 'hfoqo_challenge_history_v1'),
    diagnosisExcludedQuestionKeys: Array.from(excluded),
    settings: settings
  };
}

function getDiagnosisForUser_(payload) {
  const state = getProgressStateForUser_(payload);
  const excluded = new Set(uniqueStrings_(state.diagnosisExcludedQuestionKeys));
  const latest = new Map();
  state.answers.slice().sort(function(a, b) {
    return (Date.parse(String(a && a.answeredAt || '')) || 0) - (Date.parse(String(b && b.answeredAt || '')) || 0);
  }).forEach(function(a) {
    const qid = String(a && (a.questionKey || a.id) || '');
    const aMode = String(a && a.mode || '');
    if (qid && !excluded.has(qid) && !(aMode && excluded.has(aMode + '|' + qid))) latest.set(qid + '|' + aMode, a);
  });
  return { ok: true, userId: state.userId, answers: Array.from(latest.values()), excludedQuestionKeys: Array.from(excluded), updatedAt: state.updatedAt };
}

function excludeDiagnosisQuestion_(payload) {
  const userId = progressUserId_(payload);
  const qid = String(payload && (payload.questionKey || payload.id) || '').trim();
  const mode = String(payload && payload.mode || '').trim();
  if (!qid) throw new Error('Identificador da questão não informado.');
  const entryKey = mode ? (mode + '|' + qid) : qid;
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    const excluded = uniqueStrings_(readSnapshotArray_(snapshot, 'diagnosisExcludedQuestionKeys', 'hfoqo_diagnosis_excluded_v1').concat([entryKey]));
    snapshot.diagnosisExcludedQuestionKeys = excluded;
    snapshot.answers = readSnapshotArray_(snapshot, 'answers', 'hfoqo_diagnosis_answers_v1').filter(function(a) {
      const aQid = String(a && (a.questionKey || a.id) || '');
      const aMode = String(a && a.mode || '');
      return mode ? !(aQid === qid && aMode === mode) : (aQid !== qid);
    });
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_excluded_v1', excluded);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', snapshot.answers);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, excluded: entryKey, updatedAt: saved.updatedAt };
  }, 20000);
}

function saveUserProgressSettings_(payload) {
  const userId = progressUserId_(payload);
  let data = payload && payload.data;
  if (typeof data === 'string') { try { data = JSON.parse(data || '{}'); } catch (e) { throw new Error('Configurações do usuário em JSON inválido.'); } }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Configurações do usuário inválidas.');
  return withSyncLock_(function() {
    const snapshot = readProgressSnapshotUnlocked_(userId);
    Object.keys(data).forEach(function(key) { snapshot.appState[key] = data[key]; });
    if (data.desafioSettings && typeof data.desafioSettings === 'object') {
      const x = data.desafioSettings;
      const val = {
        automatic: x.automatic !== false,
        unlockThemes: Math.max(1, Math.min(500, Math.floor(Number(x.unlockThemes) || 5))),
        dailyQuestions: Math.max(1, Math.min(200, Math.floor(Number(x.dailyQuestions) || 10))),
        questionsPerTheme: Math.max(1, Math.min(50, Math.floor(Number(x.questionsPerTheme) || 1)))
      };
      snapshot.appState.desafioSettings = val;
      writeSnapshotValue_(snapshot, 'hfoqo_desafio_settings_v1', val);
    }
    if (Object.prototype.hasOwnProperty.call(data, 'dailyQuestionGoal')) {
      if (data.dailyQuestionGoal == null || data.dailyQuestionGoal === '') delete snapshot.storage.hfoqo_daily_question_goal;
      else snapshot.storage.hfoqo_daily_question_goal = String(data.dailyQuestionGoal);
    }
    if (data.dailyPlan && typeof data.dailyPlan === 'object') {
      const dateKey = String(data.dailyPlan.date || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'));
      writeSnapshotValue_(snapshot, 'hfoqo_daily_plan_' + dateKey, data.dailyPlan);
    }
    if (Object.prototype.hasOwnProperty.call(data, 'activeRound')) writeSnapshotValue_(snapshot, 'hfoqo_active_round_v1', data.activeRound);
    if (Object.prototype.hasOwnProperty.call(data, 'activityLog')) writeSnapshotValue_(snapshot, 'hfoqo_activity_log', data.activityLog);
    if (Object.prototype.hasOwnProperty.call(data, 'desafioThemeHistory')) writeSnapshotValue_(snapshot, 'hfoqo_desafio_theme_history', data.desafioThemeHistory);
    const saved = commitProgressSnapshotUnlocked_(snapshot);
    return { ok: true, userId: userId, settings: snapshot.appState, updatedAt: saved.updatedAt };
  }, 20000);
}

function migrateUserProgress_(payload) {
  requireUserSyncToken_(payload || {});
  const sourceId = resolveCanonicalProgressUserId_(payload && (payload.sourceUserId || payload.source_user_id));
  const targetId = resolveCanonicalProgressUserId_(payload && (payload.targetUserId || payload.target_user_id));
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(sourceId) || !/^[A-Za-z0-9_-]{1,120}$/.test(targetId)) throw new Error('Identificador de origem/destino inválido.');
  if (sourceId === targetId) return { ok: true, migrated: false, reason: 'same_user' };
  return withSyncLock_(function() {
    const target = readUserSyncStateUnlocked_(targetId);
    if (target && target.found && target.data) return { ok: true, migrated: false, reason: 'target_already_has_data' };
    const source = readUserSyncStateUnlocked_(sourceId);
    if (!source || !source.found || !source.data) return { ok: true, migrated: false, reason: 'source_not_found' };
    const data = Object.assign({}, source.data, { userId: targetId, updatedAt: new Date().toISOString() });
    const saved = writeUserSyncStateUnlocked_(targetId, data);
    return { ok: true, migrated: true, sourceUserId: sourceId, targetUserId: targetId, updatedAt: saved.updatedAt };
  }, 20000);
}

// =========================================================================
// RESET DO PROGRESSO DO USUÁRIO
// Preserva banco de questões e anotações pessoais, mas limpa o histórico.
// resetAt funciona como tombstone para que aparelhos offline não ressuscitem dados antigos.
// =========================================================================
function resetProgressStore_(payload) {
  const p = payload || {};
  // Exige sessão autenticada; a rotina não deve ser chamada anonimamente.
  requireUserSyncToken_(p);
  const userId = resolveCanonicalProgressUserId_(p.userId || p.user_id);
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(userId)) throw new Error('Identificador de usuário inválido para o reset.');
  const scope = String(p.scope || 'all').trim().toLowerCase();
  const dateKey = String(p.dateKey || Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'));
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('A sincronização está ocupada; tente novamente em alguns segundos.');
  try {
    let prior = null;
    try {
      prior = readUserSyncStateUnlocked_(userId);
    } catch (readErr) {
      if (scope !== 'all') throw readErr;
      prior = null;
    }
    const snapshot = prior && prior.data && typeof prior.data === 'object' ? prior.data : {};
  snapshot.schema = 1;
  snapshot.userId = userId;
  snapshot.updatedAt = new Date().toISOString();
  snapshot.storage = snapshot.storage && typeof snapshot.storage === 'object' ? snapshot.storage : {};
  snapshot.appState = snapshot.appState && typeof snapshot.appState === 'object' ? snapshot.appState : {};
  const storage = snapshot.storage;
  const state = snapshot.appState;
  const attemptSheet = getSheet('Tentativas', ['ID', 'Dados JSON']);
  const reviewSheet = getSheet('Revisoes', ['ID', 'Dados JSON']);
  const answerRowsBefore = Math.max(0, attemptSheet.getLastRow() - 1);
  const reviewRowsBefore = Math.max(0, reviewSheet.getLastRow() - 1);
  const completedBefore = Array.isArray(state.completedQuestionIds) ? state.completedQuestionIds.length : 0;
  const activityBefore = Array.isArray(state.activityLog) ? state.activityLog.length : 0;
  let videosBefore = 0;

  const isBancoModeRecord_ = function(item) {
    const mode = String(item && (item.mode || (Array.isArray(item.origins) ? item.origins[0] : '')) || '').trim().toLowerCase();
    return mode === 'banco' || mode === 'simulados-geral';
  };
  const isBancoExcludedKey_ = function(value) {
    const str = String(value || '');
    return str.indexOf('banco|') === 0 || str.indexOf('simulados-geral|') === 0;
  };
  const existingStates = readSnapshotArray_(snapshot, 'questionStates', 'hfoqo_question_states_v1');
  const existingAnswers = readSnapshotArray_(snapshot, 'answers', 'hfoqo_diagnosis_answers_v1');
  const existingExcluded = readSnapshotArray_(snapshot, 'diagnosisExcludedQuestionKeys', 'hfoqo_diagnosis_excluded_v1');

  if (scope === 'all') {
    clearHistoryUnlocked_();
    // Mantém configurações gerais que não representam progresso.
    const settings = loadGlobalSettings() || {};
    delete settings.dailyPlan;
    delete settings.activeRound;
    upsertRow('Configuracoes', 'global', JSON.stringify(settings));

    Object.keys(storage).forEach(function(key) {
      if (key.indexOf('hfoqo_daily_plan_') === 0) delete storage[key];
    });
    const emptyStorage = {
      hfoqo_completed_questions: '[]',
      hfoqo_completed_immersao_questions: '[]',
      hfoqo_completed_theme_history: '[]',
      hfoqo_desafio_theme_history: '[]',
      hfoqo_desafio_known_questions: '[]',
      hfoqo_desafio_limbo_questions: '[]',
      hfoqo_trilha_limbo_questions: '[]',
      hfoqo_activity_log: '[]',
      hfoqo_limbo: '[]',
      hfoqo_limbo_selections: '{}',
      hfoqo_active_round_v1: 'null',
      hfoqo_round_results_v2: '{}',
      hfoqo_modo_hard_v1: JSON.stringify({ freeRecallHistory: [], spacedSchedule: {}, thematicSessions: [] })
    };
    Object.keys(emptyStorage).forEach(function(key) { storage[key] = emptyStorage[key]; });
    snapshot.resetAt = new Date().toISOString();
    storage.hfoqo_progress_reset_at = snapshot.resetAt;
    const emptyFcReset = { masteredIds: [], wrongIds: [], themeSessions: {}, dailyStats: {}, resetAt: snapshot.resetAt };
    snapshot.flashcardsResetAt = snapshot.resetAt;
    storage.hfoqo_flashcards_progress_v1 = JSON.stringify(emptyFcReset);
    storage.hfoqo_flashcards_reset_at = snapshot.resetAt;
    state.flashcardsProgress = emptyFcReset;
    state.flashcardsResetAt = snapshot.resetAt;
    const keptBancoStates = existingStates.filter(isBancoModeRecord_);
    const keptBancoAnswers = existingAnswers.filter(isBancoModeRecord_);
    const keptBancoExcluded = existingExcluded.filter(isBancoExcludedKey_);
    snapshot.questionStates = keptBancoStates;
    snapshot.answers = keptBancoAnswers;
    snapshot.completedThemeKeys = [];
    snapshot.challengeHistory = [];
    snapshot.diagnosisExcludedQuestionKeys = keptBancoExcluded;
    writeSnapshotValue_(snapshot, 'hfoqo_question_states_v1', keptBancoStates);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', keptBancoAnswers);
    writeSnapshotValue_(snapshot, 'hfoqo_completed_theme_keys_v1', []);
    writeSnapshotValue_(snapshot, 'hfoqo_challenge_history_v1', []);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_excluded_v1', keptBancoExcluded);
    // Mantém planConfig, startDate, examDate, dailyQuestionGoal, themeConfig, isDark, hfoqo_desafio_settings_v1, focusSettings, biblioteca e todo o progresso do Banco de Dados.

    state.completedQuestionIds = [];
    state.completedImmersaoQuestionIds = [];
    state.completedThemeHistory = [];
    state.desafioThemeHistory = [];
    state.desafioKnownQuestionIds = [];
    state.desafioLimboQuestionIds = [];
    state.trilhaLimboQuestionIds = [];
    state.questionStates = keptBancoStates;
    state.answers = keptBancoAnswers;
    state.completedThemeKeys = [];
    state.challengeHistory = [];
    state.diagnosisExcludedQuestionKeys = keptBancoExcluded;
    state.activityLog = [];
    state.limboList = [];
    state.limboSelections = {};
    state.activeRound = null;
    state.dailyPlan = { date: dateKey, themes: {}, updatedAt: snapshot.resetAt };
    state.modoHardState = { freeRecallHistory: [], spacedSchedule: {}, thematicSessions: [] };
    state.resetAt = snapshot.resetAt;
  } else if (scope === 'metrics') {
    clearHistoryUnlocked_();
    storage.hfoqo_activity_log = '[]';
    storage.hfoqo_round_results_v2 = '{}';
    state.activityLog = [];
  } else if (scope === 'today') {
    let activities = [];
    try { activities = JSON.parse(String(storage.hfoqo_activity_log || '[]')); } catch (e) { activities = []; }
    activities = Array.isArray(activities) ? activities.filter(function(item) {
      return String(item && (item.date || item.ts) || '').slice(0, 10) !== dateKey;
    }) : [];
    storage.hfoqo_activity_log = JSON.stringify(activities);
    storage.hfoqo_round_results_v2 = '{}';
    state.activityLog = activities;
  } else if (scope === 'banco_all') {
    const bancoResetAt = new Date().toISOString();
    snapshot.bancoResetAt = bancoResetAt;
    snapshot.bancoMetricsResetAt = bancoResetAt;
    const emptyBancoStorage = {
      hfoqo_banco_completed_questions_v1: '[]',
      hfoqo_simulados_geral_completed_questions_v1: '[]',
      hfoqo_banco_limbo_records_v1: '{}',
      hfoqo_banco_active_round_v1: 'null',
      hfoqo_banco_started_entries_v1: '[]',
      hfoqo_banco_saved_rounds_v1: '{}',
      hfoqo_banco_activity_log_v1: '[]',
      hfoqo_banco_round_results_v1: '{}',
      hfoqo_banco_reset_at: bancoResetAt,
      hfoqo_banco_metrics_reset_at: bancoResetAt
    };
    Object.keys(emptyBancoStorage).forEach(function(key) { storage[key] = emptyBancoStorage[key]; });
    const keptBqhzStates = existingStates.filter(function(item) { return !isBancoModeRecord_(item); });
    const keptBqhzAnswers = existingAnswers.filter(function(item) { return !isBancoModeRecord_(item); });
    const keptBqhzExcluded = existingExcluded.filter(function(val) { return !isBancoExcludedKey_(val); });
    snapshot.questionStates = keptBqhzStates;
    snapshot.answers = keptBqhzAnswers;
    snapshot.diagnosisExcludedQuestionKeys = keptBqhzExcluded;
    writeSnapshotValue_(snapshot, 'hfoqo_question_states_v1', keptBqhzStates);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', keptBqhzAnswers);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_excluded_v1', keptBqhzExcluded);
    state.questionStates = keptBqhzStates;
    state.answers = keptBqhzAnswers;
    state.diagnosisExcludedQuestionKeys = keptBqhzExcluded;
    state.bancoActiveRound = null;
    state.bancoResetAt = bancoResetAt;
    state.bancoMetricsResetAt = bancoResetAt;
  } else if (scope === 'banco_metrics') {
    const bancoMetricsResetAt = new Date().toISOString();
    snapshot.bancoMetricsResetAt = bancoMetricsResetAt;
    storage.hfoqo_banco_round_results_v1 = '{}';
    storage.hfoqo_banco_metrics_reset_at = bancoMetricsResetAt;
    const keptAnswers = existingAnswers.filter(function(item) { return !isBancoModeRecord_(item); });
    snapshot.answers = keptAnswers;
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', keptAnswers);
    state.answers = keptAnswers;
    state.bancoMetricsResetAt = bancoMetricsResetAt;
  } else if (scope === 'banco_today') {
    const byMode = p.questionKeysByMode && typeof p.questionKeysByMode === 'object' ? p.questionKeysByMode : {};
    const bancoTodaySet = new Set((Array.isArray(byMode.banco) ? byMode.banco : []).map(String));
    const geralTodaySet = new Set((Array.isArray(byMode['simulados-geral']) ? byMode['simulados-geral'] : []).map(String));
    const matchesTodayBanco_ = function(mode, qid) {
      const m = String(mode || '').trim().toLowerCase();
      const k = String(qid || '').trim();
      if (m === 'banco') return bancoTodaySet.has(k);
      if (m === 'simulados-geral') return geralTodaySet.has(k);
      return false;
    };
    const bancoDone = parseSnapshotValue_(snapshot, 'hfoqo_banco_completed_questions_v1', []);
    if (Array.isArray(bancoDone)) {
      writeSnapshotValue_(snapshot, 'hfoqo_banco_completed_questions_v1', bancoDone.map(String).filter(function(id) { return !bancoTodaySet.has(id); }));
    }
    const geralDone = parseSnapshotValue_(snapshot, 'hfoqo_simulados_geral_completed_questions_v1', []);
    if (Array.isArray(geralDone)) {
      writeSnapshotValue_(snapshot, 'hfoqo_simulados_geral_completed_questions_v1', geralDone.map(String).filter(function(id) { return !geralTodaySet.has(id); }));
    }
    const limboRecs = parseSnapshotValue_(snapshot, 'hfoqo_banco_limbo_records_v1', {});
    if (limboRecs && typeof limboRecs === 'object' && !Array.isArray(limboRecs)) {
      const nextLimboRecs = {};
      Object.keys(limboRecs).forEach(function(k) {
        const rec = limboRecs[k];
        if (!matchesTodayBanco_(rec && rec.mode || 'banco', rec && rec.questionKey)) nextLimboRecs[k] = rec;
      });
      writeSnapshotValue_(snapshot, 'hfoqo_banco_limbo_records_v1', nextLimboRecs);
    }
    const bancoAct = parseSnapshotValue_(snapshot, 'hfoqo_banco_activity_log_v1', []);
    if (Array.isArray(bancoAct)) {
      writeSnapshotValue_(snapshot, 'hfoqo_banco_activity_log_v1', bancoAct.filter(function(item) {
        return String(item && (item.date || item.ts) || '').slice(0, 10) !== dateKey;
      }));
    }
    const filteredStates = existingStates.filter(function(row) {
      const mode = String(row && (row.mode || (Array.isArray(row.origins) ? row.origins[0] : '')) || '').trim().toLowerCase();
      const qid = String(row && (row.questionKey || row.id) || '').trim();
      if (!isBancoModeRecord_(row)) return true;
      if (matchesTodayBanco_(mode, qid)) return false;
      return String(row && (row.updatedAt || row.lastAnsweredAt) || '').slice(0, 10) !== dateKey;
    });
    const filteredAnswers = existingAnswers.filter(function(row) {
      const mode = String(row && row.mode || '').trim().toLowerCase();
      const qid = String(row && (row.questionKey || row.id) || '').trim();
      if (!isBancoModeRecord_(row)) return true;
      if (matchesTodayBanco_(mode, qid)) return false;
      return String(row && (row.dateKey || row.answeredAt) || '').slice(0, 10) !== dateKey;
    });
    snapshot.questionStates = filteredStates;
    snapshot.answers = filteredAnswers;
    writeSnapshotValue_(snapshot, 'hfoqo_question_states_v1', filteredStates);
    writeSnapshotValue_(snapshot, 'hfoqo_diagnosis_answers_v1', filteredAnswers);
    state.questionStates = filteredStates;
    state.answers = filteredAnswers;
  } else if (scope === 'aulas_videos') {
    const aulasVideosResetAt = new Date().toISOString();
    snapshot.aulasVideosResetAt = aulasVideosResetAt;
    storage.hfoqo_aulas_videos_reset_at = aulasVideosResetAt;
    let existingAulas = (state.aulasProgress && typeof state.aulasProgress === 'object' && !Array.isArray(state.aulasProgress))
      ? state.aulasProgress
      : parseSnapshotValue_(snapshot, 'hfoqo_aulas_progress_v1', {});
    if (!existingAulas || typeof existingAulas !== 'object' || Array.isArray(existingAulas)) existingAulas = {};
    const existingVideos = existingAulas.videos && typeof existingAulas.videos === 'object' ? existingAulas.videos : {};
    videosBefore = Object.keys(existingVideos).length;
    const clearedAulas = {
      videos: {},
      pdfs: (existingAulas.pdfs && typeof existingAulas.pdfs === 'object' && !Array.isArray(existingAulas.pdfs)) ? existingAulas.pdfs : {},
      quizzes: (existingAulas.quizzes && typeof existingAulas.quizzes === 'object' && !Array.isArray(existingAulas.quizzes)) ? existingAulas.quizzes : {},
      simulados: (existingAulas.simulados && typeof existingAulas.simulados === 'object' && !Array.isArray(existingAulas.simulados)) ? existingAulas.simulados : {},
      lessonFlashcards: (existingAulas.lessonFlashcards && typeof existingAulas.lessonFlashcards === 'object' && !Array.isArray(existingAulas.lessonFlashcards)) ? existingAulas.lessonFlashcards : {},
      videoResets: (existingAulas.videoResets && typeof existingAulas.videoResets === 'object' && !Array.isArray(existingAulas.videoResets)) ? existingAulas.videoResets : {},
      quizResets: (existingAulas.quizResets && typeof existingAulas.quizResets === 'object' && !Array.isArray(existingAulas.quizResets)) ? existingAulas.quizResets : {},
      simResets: (existingAulas.simResets && typeof existingAulas.simResets === 'object' && !Array.isArray(existingAulas.simResets)) ? existingAulas.simResets : {},
      fcResets: (existingAulas.fcResets && typeof existingAulas.fcResets === 'object' && !Array.isArray(existingAulas.fcResets)) ? existingAulas.fcResets : {},
      lastOpened: null
    };
    storage.hfoqo_aulas_progress_v1 = JSON.stringify(clearedAulas);
    state.aulasProgress = clearedAulas;
    state.aulasVideosResetAt = aulasVideosResetAt;
  } else if (scope === 'flashcards') {
    const flashcardsResetAt = new Date().toISOString();
    const emptyFc = { masteredIds: [], wrongIds: [], themeSessions: {}, dailyStats: {}, resetAt: flashcardsResetAt };
    snapshot.flashcardsResetAt = flashcardsResetAt;
    storage.hfoqo_flashcards_progress_v1 = JSON.stringify(emptyFc);
    storage.hfoqo_flashcards_reset_at = flashcardsResetAt;
    state.flashcardsProgress = emptyFc;
    state.flashcardsResetAt = flashcardsResetAt;
  } else {
    throw new Error('Tipo de reset não reconhecido: ' + scope);
  }

  snapshot.storage = storage;
  snapshot.appState = state;
  const saved = writeUserSyncStateUnlocked_(userId, snapshot);
  return {
    ok: true,
    scope: scope,
    userId: userId,
    resetAt: snapshot.resetAt || '',
    bancoResetAt: snapshot.bancoResetAt || '',
    bancoMetricsResetAt: snapshot.bancoMetricsResetAt || '',
    aulasVideosResetAt: snapshot.aulasVideosResetAt || '',
    flashcardsResetAt: snapshot.flashcardsResetAt || '',
    removed: {
      questions: scope === 'all' ? completedBefore : 0,
      answers: scope === 'all' || scope === 'metrics' ? answerRowsBefore + reviewRowsBefore : 0,
      events: scope === 'all' || scope === 'metrics' ? activityBefore : 0,
      videos: scope === 'aulas_videos' ? videosBefore : 0
    },
    sync: saved
  };
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// DADOS DO USUÁRIO (Otimizado com Cache)
// =========================================================================

function getUserData() {
  // Os dados pessoais precisam ser lidos diretamente da planilha.
  // O cache anterior podia devolver uma fotografia antiga imediatamente
  // depois de o Organizador salvar 332+ registros.

  const attemptsSheet = getSheet(
    'Tentativas',
    ['ID', 'Dados JSON']
  );

  const reviewsSheet = getSheet(
    'Revisoes',
    ['ID', 'Dados JSON']
  );

  const attempts =
    attemptsSheet
      .getDataRange()
      .getValues()
      .slice(1)
      .map(function(row) {
        if (!row[1]) return null;
        try {
          return JSON.parse(row[1]);
        } catch (err) {
          return null;
        }
      })
      .filter(Boolean);

  const reviews =
    reviewsSheet
      .getDataRange()
      .getValues()
      .slice(1)
      .map(function(row) {
        if (!row[1]) return null;
        try {
          return JSON.parse(row[1]);
        } catch (err) {
          return null;
        }
      })
      .filter(Boolean);

  const settings = loadGlobalSettings();

  // Compatibilidade: contas antigas ainda podem ter a organização inteira
  // dentro de global. Se existirem registros fracionados, eles têm prioridade.
  const fragmentedOrg = loadExamOrganizationRows();
  const hasFragmentedOrg =
    Object.keys(fragmentedOrg.items || {}).length > 0 ||
    String(fragmentedOrg.updatedAt || '') ||
    Object.keys(fragmentedOrg.specialtyEmojis || {}).length > 0;

  if (hasFragmentedOrg) {
    settings.examOrganization = fragmentedOrg;
  } else if (settings.examOrganization) {
    settings.examOrganization =
      normalizeExamOrganizationServer(settings.examOrganization);
  }

  const result = {
    ok: true,
    attempts: attempts,
    reviews: reviews,
    settings: settings
  };

  return result;
}

// =========================================================================
// TENTATIVAS
// =========================================================================

function saveAttempt(params) {

  let data;

  if (
    typeof params.data === 'string'
  ) {
    data = JSON.parse(
      params.data
    );
  } else {
    data = params.data;
  }

  if (!data) {
    throw new Error(
      'Dados da tentativa não informados.'
    );
  }

  const id =
    data.id ||
    data.finishedAt ||
    new Date().toISOString();

  const json =
    typeof params.data === 'string'
      ? params.data
      : JSON.stringify(data);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de tentativa em andamento; tente novamente em segundos.');
  }
  try {
    upsertRow(
      'Tentativas',
      id,
      json
    );
    SpreadsheetApp.flush();
    invalidateCache(['getUserData_cache']);
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true
  };
}

// =========================================================================
// REVISÃO
// =========================================================================

function saveReview(params) {

  let data;

  if (
    typeof params.data === 'string'
  ) {
    data = JSON.parse(
      params.data
    );
  } else {
    data = params.data;
  }

  if (!data) {
    throw new Error(
      'Dados da revisão não informados.'
    );
  }

  const key =
    (data.examId || 'single') +
    '::' +
    (
      data.questionNumber ||
      data.number ||
      'single'
    );

  const json =
    typeof params.data === 'string'
      ? params.data
      : JSON.stringify(data);

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de revisão em andamento; tente novamente em segundos.');
  }
  try {
    upsertRow(
      'Revisoes',
      key,
      json
    );
    SpreadsheetApp.flush();
    invalidateCache(['getUserData_cache']);
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true
  };
}

// =========================================================================
// CONFIGURAÇÕES
// =========================================================================

function saveSettings(params) {

  const incoming =
    typeof params.data === 'string'
      ? JSON.parse(params.data || '{}')
      : (params.data || {});

  if (!incoming || typeof incoming !== 'object') {
    throw new Error('Configurações inválidas.');
  }

  // A organização das provas NÃO fica mais inteira em uma única célula.
  // Cada prova recebe sua própria linha em Configuracoes. Isso evita o limite
  // de 50.000 caracteres por célula do Google Sheets quando o catálogo cresce.
  const examOrganization = incoming.examOrganization;

  const globalSettings = Object.assign({}, incoming);
  delete globalSettings.examOrganization;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de configurações em andamento; tente novamente em segundos.');
  }
  try {
    upsertRow(
      'Configuracoes',
      'global',
      JSON.stringify(globalSettings)
    );

    if (examOrganization && typeof examOrganization === 'object') {
      saveExamOrganizationRows(examOrganization);
    }

    SpreadsheetApp.flush();
    invalidateCache(['getUserData_cache']);

    const settings = loadGlobalSettings();
    settings.examOrganization = loadExamOrganizationRows();

    return {
      ok: true,
      organizerApiVersion: 3,
      settings: settings
    };
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// ORGANIZAÇÃO DE PROVAS — ARMAZENAMENTO FRACIONADO
// Um registro por prova + um registro de metadados/emoji.
// =========================================================================

function organizationSheet() {
  return getSheet('OrganizacaoProvas', [
    'ID',
    'Dados JSON'
  ]);
}

function countExamOrganizationItems() {
  const sheet = organizationSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return 0;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  let n = 0;
  ids.forEach(function(row) {
    const id = String(row[0] || '');
    if (id.indexOf('examorg:item:') === 0) n++;
  });
  return n;
}

function clearExamOrganizationItems() {
  const sheet = organizationSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) sheet.deleteRows(2, lastRow - 1);
}

function saveExamOrganizationRows(org) {
  const normalized = normalizeExamOrganizationServer(org);
  const sheet = organizationSheet();

  clearExamOrganizationItems();

  const metaJson = JSON.stringify({
    version: normalized.version,
    updatedAt: normalized.updatedAt,
    specialtyEmojis: normalized.specialtyEmojis
  });
  const metaRow = Math.max(2, sheet.getLastRow() + 1);
  hzFormatSheetColumnsText_(sheet, metaRow, 1, [1, 2]);
  sheet.getRange(metaRow, 1, 1, 2).setValues([['examorg:meta', metaJson]]);

  const rows = Object.keys(normalized.items).map(function(id) {
    return [
      'examorg:item:' + id,
      JSON.stringify(normalized.items[id])
    ];
  });

  appendRowsInBatches(sheet, rows, Math.max(2, sheet.getLastRow() + 1), 2000, [1, 2]);
  SpreadsheetApp.flush();
}

// Rota própria do Organizador. Ela recebe pequenos blocos para evitar qualquer
// dependência do tamanho do registro global de Configuracoes.
function saveExamOrganizationChunk(params) {
  const data = typeof params.data === 'string'
    ? JSON.parse(params.data || '{}')
    : (params.data || params || {});

  const chunkIndex = Math.max(0, Number(data.chunkIndex || 0) || 0);
  const chunkCount = Math.max(1, Number(data.chunkCount || 1) || 1);
  const reset = data.reset === true || chunkIndex === 0;
  const items = (data.items && typeof data.items === 'object') ? data.items : {};

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Organização de provas em atualização; tente novamente em segundos.');
  }
  try {
    const sheet = organizationSheet();
    if (reset) {
      clearExamOrganizationItems();
      const metaRow = Math.max(2, sheet.getLastRow() + 1);
      hzFormatSheetColumnsText_(sheet, metaRow, 1, [1, 2]);
      sheet.getRange(metaRow, 1, 1, 2).setValues([[
        'examorg:meta',
        JSON.stringify({
          version: Number(data.version || 3) || 3,
          updatedAt: String(data.updatedAt || ''),
          specialtyEmojis: (data.specialtyEmojis && typeof data.specialtyEmojis === 'object') ? data.specialtyEmojis : {}
        })
      ]]);
    }

    const existing = {};
    const lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
      for (let i = 0; i < rows.length; i++) {
        const id = String(rows[i][0] || '');
        if (id) existing[id] = i + 2;
      }
    }

    const appendRows = [];
    const ids = Object.keys(items);
    ids.forEach(function(id) {
      const normalized = normalizeExamOrganizationServer({
        updatedAt: data.updatedAt,
        items: { [String(id)]: items[id] }
      }).items[String(id)];
      const key = 'examorg:item:' + String(id);
      const json = JSON.stringify(normalized);
      if (existing[key]) {
        hzFormatSheetColumnsText_(sheet, existing[key], 1, [2]);
        sheet.getRange(existing[key], 2).setValue(json);
      } else {
        appendRows.push([key, json]);
      }
    });

    if (appendRows.length) {
      appendRowsInBatches(sheet, appendRows, Math.max(2, sheet.getLastRow() + 1), 2000, [1, 2]);
    }

    SpreadsheetApp.flush();

    return {
      ok: true,
      organizerApiVersion: 3,
      chunkIndex: chunkIndex,
      chunkCount: chunkCount,
      savedInChunk: ids.length,
      totalSaved: countExamOrganizationItems()
    };
  } finally {
    lock.releaseLock();
  }
}

function loadExamOrganizationRows() {
  const sheet = organizationSheet();
  const rows = sheet.getDataRange().getValues();

  let meta = {
    version: 3,
    updatedAt: '',
    specialtyEmojis: {}
  };
  const items = {};

  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i][0] || '');
    const json = String(rows[i][1] || '');
    if (!json) continue;

    if (id === 'examorg:meta') {
      try {
        const parsed = JSON.parse(json);
        meta = Object.assign(meta, parsed || {});
      } catch (err) {}
      continue;
    }

    if (id.indexOf('examorg:item:') === 0) {
      try {
        const item = JSON.parse(json);
        const itemId = id.substring('examorg:item:'.length);
        if (itemId) items[itemId] = item;
      } catch (err) {}
    }
  }

  return normalizeExamOrganizationServer({
    version: meta.version,
    updatedAt: meta.updatedAt,
    specialtyEmojis: meta.specialtyEmojis,
    items: items
  });
}

function getExamOrganization() {
  const organization = loadExamOrganizationRows();
  return {
    ok: true,
    organizerApiVersion: 3,
    totalItems: Object.keys(organization.items || {}).length,
    organization: organization
  };
}

function normalizeExamOrganizationServer(x) {
  const src = (x && typeof x === 'object') ? x : {};
  const rawItems = (src.items && typeof src.items === 'object') ? src.items : {};

  const items = {};
  Object.keys(rawItems).forEach(function(id) {
    const v = rawItems[id] || {};
    items[String(id)] = {
      title: String(v.title ?? v.titulo ?? ''),
      specialty: String(v.specialty ?? v.speciality ?? v.especialidade ?? ''),
      year: String(v.year ?? v.ano ?? ''),
      institution: String(v.institution ?? v.instituicao ?? v.banca ?? ''),
      theme: String(v.theme ?? v.subgroup ?? v.subgrupo ?? v.subarea ?? v.area ?? ''),
      updatedAt: String(v.updatedAt || src.updatedAt || '')
    };
  });

  return {
    version: Number(src.version || 2) || 2,
    updatedAt: String(src.updatedAt || ''),
    specialtyEmojis:
      (src.specialtyEmojis && typeof src.specialtyEmojis === 'object')
        ? src.specialtyEmojis
        : {},
    items: items
  };
}

function loadGlobalSettings() {
  const sheet = getSheet('Configuracoes', ['ID', 'Dados JSON']);
  const rows = sheet.getDataRange().getValues();

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '') !== 'global') continue;
    try {
      return rows[i][1] ? JSON.parse(String(rows[i][1])) : {};
    } catch (err) {
      return {};
    }
  }

  return {};
}


// =========================================================================
// ESPELHO ESTRUTURADO DE DESEMPENHO
// Não responde mais apenas "ok": grava e permite leitura de confirmação.
// =========================================================================

function saveStructuredData(params) {
  const json =
    typeof params.data === 'string'
      ? params.data
      : JSON.stringify(params.data || {});

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação estruturada em andamento; tente novamente em segundos.');
  }
  try {
    upsertRow('Configuracoes', 'structured:global', json);
    SpreadsheetApp.flush();
    invalidateCache(['getStructuredData_cache']);
  } finally {
    lock.releaseLock();
  }

  let data = {};
  try {
    data = JSON.parse(json);
  } catch (err) {}

  return { ok: true, data: data };
}

function getStructuredData() {
  const cached = getFromCache('getStructuredData_cache');
  if (cached) return cached;

  const sheet = getSheet('Configuracoes', ['ID', 'Dados JSON']);
  const rows = sheet.getDataRange().getValues();
  let data = {};

  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '') !== 'structured:global') continue;
    try {
      data = rows[i][1] ? JSON.parse(String(rows[i][1])) : {};
    } catch (err) {
      data = {};
    }
    break;
  }

  const result = { ok: true, data: data };
  putInCache('getStructuredData_cache', result);
  return result;
}

// =========================================================================
// DELETE TENTATIVA
// =========================================================================

function deleteAttempt(params) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de histórico em andamento; tente novamente em segundos.');
  }
  try {
    deleteRow(
      'Tentativas',
      params.id
    );

    invalidateCache(['getUserData_cache']);
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true
  };
}

// =========================================================================
// DELETE REVISÃO
// =========================================================================

function deleteReview(params) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de revisão em andamento; tente novamente em segundos.');
  }
  try {
    deleteRow(
      'Revisoes',
      params.key
    );

    invalidateCache(['getUserData_cache']);
  } finally {
    lock.releaseLock();
  }

  return {
    ok: true
  };
}

// =========================================================================
// LIMPAR REVISÕES
// =========================================================================

function clearReviewsUnlocked_() {

  const sheet =
    getSheet('Revisoes');

  const lastRow =
    sheet.getLastRow();

  if (lastRow > 1) {
    sheet.deleteRows(
      2,
      lastRow - 1
    );
  }

  SpreadsheetApp.flush();
  invalidateCache(['getUserData_cache']);

  return {
    ok: true
  };
}

function clearReviews() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de revisão em andamento; tente novamente em segundos.');
  }
  try {
    return clearReviewsUnlocked_();
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// LIMPAR HISTÓRICO
// =========================================================================

function clearHistoryUnlocked_() {
  clearReviewsUnlocked_();

  const sheet =
    getSheet('Tentativas');

  const lastRow =
    sheet.getLastRow();

  if (lastRow > 1) {
    sheet.deleteRows(
      2,
      lastRow - 1
    );
  }

  SpreadsheetApp.flush();
  invalidateCache(['getUserData_cache']);

  return {
    ok: true
  };
}

function clearHistory() {

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('Operação de histórico em andamento; tente novamente em segundos.');
  }
  try {
    return clearHistoryUnlocked_();
  } finally {
    lock.releaseLock();
  }
}

// =========================================================================
// UPSERT
// =========================================================================

function upsertRow(
  sheetName,
  id,
  jsonStr
) {

  const sheet =
    getSheet(
      sheetName,
      [
        'ID',
        'Dados JSON'
      ]
    );

  const data =
    sheet
      .getDataRange()
      .getValues();

  for (
    let i = 1;
    i < data.length;
    i++
  ) {

    if (
      String(data[i][0]) ===
      String(id)
    ) {
      hzFormatSheetColumnsText_(sheet, i + 1, 1, [2]);
      sheet
        .getRange(i + 1, 2)
        .setValue(jsonStr);

      return;
    }
  }

  const nextRow = Math.max(2, sheet.getLastRow() + 1);
  hzFormatSheetColumnsText_(sheet, nextRow, 1, [1, 2]);
  sheet
    .getRange(nextRow, 1, 1, 2)
    .setValues([[
      id,
      jsonStr
    ]]);
}

// =========================================================================
// DELETE ROW
// =========================================================================

function deleteRow(
  sheetName,
  id
) {

  const sheet =
    getSheet(sheetName);

  const data =
    sheet
      .getDataRange()
      .getValues();

  for (
    let i = 1;
    i < data.length;
    i++
  ) {

    if (
      String(data[i][0]) ===
      String(id)
    ) {

      sheet.deleteRow(i + 1);
      SpreadsheetApp.flush();
      return;
    }
  }
}

// =========================================================================
// TESTE — CARD
// =========================================================================

function testSaveTestCard() {

  return saveCard({

    id: 'CARD-TESTE-001',

    category: 'Cirurgia',

    badge: 'Cirurgia Geral',

    title:
      'Qual é a conduta diante deste caso?',

    options: [
      'Alternativa correta',
      'Alternativa incorreta'
    ],

    answer: 'A',

    concept:
      'Conceito-chave de teste.',

    active: true
  });
}

// =========================================================================
// TESTE — LISTAR CARDS
// =========================================================================

function testListCards() {
  return listCards();
}

// =========================================================================
// TESTE COMPLETO DOS CARDS
// =========================================================================

function testCardsSystem() {

  const saved =
    testSaveTestCard();

  const listed =
    listCards();

  return {
    ok:
      saved.ok &&
      listed.ok,

    saved: saved,

    totalCards:
      listed.count,

    cards:
      listed.cards
  };
}


// ============================================================================
// MÓDULO DA BIBLIOTECA DE RESUMOS (mesma planilha; aba Resumos)
// ============================================================================

/**
 * Backend dos Resumos
 * Mantém o envio antigo e acrescenta listagem, edição e exclusão.
 */
const RESUMOS_SHEET_NAME = 'Resumos';

function setupResumos() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(RESUMOS_SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(RESUMOS_SHEET_NAME);
    sheet.appendRow(['ID', 'Data', 'Tema', 'Conteudo_JSON']);
    sheet.getRange('A1:D1').setFontWeight('bold');
    sheet.setColumnWidth(4, 500);
  }
  return sheet;
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(RESUMOS_SHEET_NAME);
  if (!sheet) sheet = setupResumos();
  return sheet;
}

function json_(obj, callback) {
  const payload = JSON.stringify(obj);
  const cb = String(callback || '').trim();

  // Permite que a biblioteca seja lida por JSONP, evitando CORS/redirecionamento.
  if (cb && /^[A-Za-z_$][0-9A-Za-z_$]*$/.test(cb)) {
    return ContentService
      .createTextOutput(cb + '(' + payload + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService
    .createTextOutput(payload)
    .setMimeType(ContentService.MimeType.JSON);
}

function extractTitle_(rawText) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  for (let i = 0; i < Math.min(lines.length, 3); i++) {
    const line = lines[i].replace(/<[^>]*>/g, '').trim();
    const match = line.match(/^Tema\s*:\s*(.+)$/i);
    if (match) return match[1].trim();
  }
  return 'Resumo Sem Título';
}

function makeId_(title) {
  const normalized = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (normalized || 'resumo') + '_' + Date.now();
}

function findRowById_(sheet, id) {
  if (!id) return -1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return -1;
}

function buildResumo_(row, rowNumber) {
  const id = String(row[0] || '');
  const date = row[1] instanceof Date ? row[1].toISOString() : String(row[1] || '');
  const sheetTitle = String(row[2] || '');
  let content = {};

  try {
    content = JSON.parse(String(row[3] || '{}'));
  } catch (err) {
    content = { title: sheetTitle, raw: String(row[3] || '') };
  }

  content.id = id;
  content.title = content.title || sheetTitle || 'Resumo Sem Título';
  content.raw = content.raw || '';
  content.data = date;
  content.row = rowNumber;
  return content;
}

// Envio antigo: sem action, cria um novo resumo.
// Novas ações: list/get/update/delete.
function handleResumosPost_(e) {
  let lock = null;
  try {
    const data = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(data.action || 'create').toLowerCase();
    const sheet = getSheet_();

    if (action === 'list' || action === 'get') {
      return handleGetAction_(sheet, action, data.id);
    }

    lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) {
      return json_({ ok: false, error: 'Planilha de resumos ocupada; tente novamente em segundos.' });
    }

    if (action === 'update') {
      return updateResumo_(sheet, data);
    }

    if (action === 'delete') {
      return deleteResumo_(sheet, data.id);
    }

    // CREATE: mantém o comportamento original.
    const rawText = String(data.text || '');
    if (!rawText.trim()) return json_({ ok: false, error: 'Conteúdo vazio.' });

    const title = extractTitle_(rawText);
    const id = makeId_(title);
    const conteudoProcessado = JSON.stringify({
      title: title,
      raw: rawText
    });

    const nextRow = Math.max(2, sheet.getLastRow() + 1);
    hzFormatSheetColumnsText_(sheet, nextRow, 1, [1, 3, 4]);
    sheet.getRange(nextRow, 1, 1, 4).setValues([[id, new Date(), title, conteudoProcessado]]);
    SpreadsheetApp.flush();

    return json_({
      ok: true,
      message: 'Resumo salvo com sucesso!',
      id: id,
      title: title
    });
  } catch (error) {
    return json_({ ok: false, error: error.message });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (err) {}
    }
  }
}

function handleGetAction_(sheet, action, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return json_({ ok: true, resumos: [] });

  if (action === 'get') {
    const rowNumber = findRowById_(sheet, id);
    if (rowNumber < 0) return json_({ ok: false, error: 'Resumo não encontrado.' });
    const row = sheet.getRange(rowNumber, 1, 1, 4).getValues()[0];
    return json_({ ok: true, resumo: buildResumo_(row, rowNumber) });
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
  const resumos = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i][0]) resumos.push(buildResumo_(rows[i], i + 2));
  }
  return json_({ ok: true, resumos: resumos });
}

function updateResumo_(sheet, data) {
  const id = String(data.id || '').trim();
  if (!id) return json_({ ok: false, error: 'ID do resumo não informado.' });

  const rowNumber = findRowById_(sheet, id);
  if (rowNumber < 0) return json_({ ok: false, error: 'Resumo não encontrado.' });

  const rawText = String(data.text || '');
  if (!rawText.trim()) return json_({ ok: false, error: 'Conteúdo vazio.' });

  const title = extractTitle_(rawText);
  const conteudoProcessado = JSON.stringify({
    title: title,
    raw: rawText
  });

  // Mantém o mesmo ID e atualiza somente a linha existente.
  hzFormatSheetColumnsText_(sheet, rowNumber, 1, [3, 4]);
  sheet.getRange(rowNumber, 2, 1, 3).setValues([[new Date(), title, conteudoProcessado]]);
  SpreadsheetApp.flush();

  return json_({
    ok: true,
    message: 'Resumo atualizado com sucesso!',
    id: id,
    title: title
  });
}

function deleteResumo_(sheet, id) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return json_({ ok: false, error: 'ID do resumo não informado.' });

  const rowNumber = findRowById_(sheet, cleanId);
  if (rowNumber < 0) return json_({ ok: false, error: 'Resumo não encontrado.' });

  sheet.deleteRow(rowNumber);
  SpreadsheetApp.flush();
  return json_({ ok: true, message: 'Resumo apagado com sucesso!', id: cleanId });
}

// GET continua compatível com o site principal: devolve diretamente o array de resumos.
function handleResumosGet_(e) {
  try {
    const sheet = getSheet_();
    const action = String((e && e.parameter && e.parameter.action) || 'list').toLowerCase();
    const callback = String((e && e.parameter && e.parameter.callback) || '').trim();

    if (action === 'get') {
      const id = e.parameter.id || '';
      const rowNumber = findRowById_(sheet, id);
      if (rowNumber < 0) return json_({ ok: false, error: 'Resumo não encontrado.' }, callback);
      const row = sheet.getRange(rowNumber, 1, 1, 4).getValues()[0];
      return json_({ ok: true, resumo: buildResumo_(row, rowNumber) }, callback);
    }

    const lastRow = sheet.getLastRow();
    if (lastRow < 2) return json_([], callback);

    const data = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
    const resumos = [];
    for (let i = 0; i < data.length; i++) {
      if (data[i][0]) resumos.push(buildResumo_(data[i], i + 2));
    }
    return json_(resumos, callback);
  } catch (error) {
    return json_({ ok: false, error: error.message }, callback);
  }
}



// ============================================================================
// ROTEADOR ÚNICO HZ MED — BANCO + EDITOR + BIBLIOTECA DE RESUMOS
// Integra tudo no mesmo arquivo e chama as rotas internas do backend.
// ============================================================================

function isResumoResource_(value) {
  const v = String(value || '').trim().toLowerCase();
  return ['resumo', 'resumos', 'biblioteca', 'library'].includes(v);
}

function bankOnlyAction_(action) {
  return [
    'put', 'save', 'getmany', 'listwithdata', 'getuserdata', 'getstate',
    'savequestion', 'markchallengequestion', 'saveanswer', 'savechallenge', 'completetheme',
    'getdiagnosis', 'excludediagnosisquestion', 'migrateuserprogress',
    'saveattempt', 'savereview', 'savesettings', 'getusersyncstate', 'saveusersyncstate',
    'getaulascatalog', 'syncaulasdrive', 'setaulasdrivefolder', 'getaulaspdfdata',
    'editorlistdrivepdffolders', 'editoruploaddrivepdf',
    'enableaulaspubliclink', 'setaulasdriveapikey',
    'listaulasupdates', 'getaulaupdate', 'saveaulaupdate', 'deleteaulaupdate',
    'getaulasquestionoverrides', 'saveaulasquestionoverride',
    'resetprogress', 'saveexamorganizationchunk',
    'getexamorganization', 'deleteattempt', 'deletereview', 'clearreviews',
    'clearhistory', 'savestructureddata', 'getstructureddata', 'listcards',
    'getcards', 'cards', 'getcard', 'savecard', 'deletecard',
    'savecardsbatch', 'deletecardsbatch', 'renamecardgroup', 'seedsamplecards', 'setupdatabase'
  ].includes(String(action || '').trim().toLowerCase());
}

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const action = String(payload.action || '').trim().toLowerCase();
    const resource = payload.resource || payload.source || payload.target || '';
    const hasToken = payload.token !== undefined && payload.token !== null && String(payload.token).trim() !== '';
    const hasBankShape = payload.store !== undefined || payload.ids !== undefined || payload.idsJson !== undefined;

    // Autenticação no servidor (sem exigir token prévio).
    if (action === 'authlogin') return hzMedEditorJson_(hzAuthLogin_(payload));
    if (action === 'authverify') return hzMedEditorJson_(hzAuthVerify_(payload));
    if (action === 'authlogout') return hzMedEditorJson_(hzAuthLogout_(payload));

    // Todas as demais operações exigem sessão válida e escopo autorizado pelo servidor.
    hzAuthRequireScope_(payload.token, action, resource);

    // Operações exclusivas do Editor HZ MED.
    if ([
      'editorsaveexam', 'editordeleteexam', 'editordeletequestion', 'editordeletequestions',
      'editorlistsummaries', 'editorsavesummary', 'editordeletesummary'
    ].includes(action)) {
      if (action === 'editorsaveexam') return hzMedEditorSaveExam_(payload.exam);
      if (action === 'editordeleteexam') return hzMedEditorDeleteExam_(payload.id);
      if (action === 'editordeletequestion') return hzMedEditorDeleteQuestion_(payload.examId, payload.questionId);
      if (action === 'editordeletequestions') return hzMedEditorDeleteQuestions_(payload.examId, payload.questionIds);
      if (action === 'editorlistsummaries') return hzMedEditorListSummaries_();
      if (action === 'editorsavesummary') return hzMedEditorSaveSummary_(payload.summary);
      if (action === 'editordeletesummary') return hzMedEditorDeleteSummary_(payload.id);
    }

    if (action === 'listresumos') {
      const existing = hzMedEditorReadExistingSummaries_({ parameter: { action: 'list' } });
      if (existing && existing.ok === false) return hzMedEditorJson_(existing);
      const merged = hzMedEditorMergeSummaryList_(existing);
      return hzMedEditorJson_({ ok: true, resumos: Array.isArray(merged && merged.resumos) ? merged.resumos : [] });
    }

    if (isResumoResource_(resource)) return handleResumosPost_(e);

    const isBankRequest = hasToken || hasBankShape || bankOnlyAction_(action);
    if (isBankRequest) {
      if (action === 'list') {
        const result = dispatchBankPostPayload_(payload);
        if (!result || result.ok === false) return hzMedEditorJson_(result || { ok: false, error: 'Falha ao consultar o banco.' });
        return hzMedEditorJson_(hzMedEditorMergeList_(result, hzMedEditorReadListOverrides_()));
      }
      if (action === 'get') {
        const reqId = String(payload.id || '').trim();
        const overrides = reqId ? hzMedEditorReadOverrides_([reqId]) : {};
        if (reqId && overrides[reqId]) {
          return hzMedEditorJson_(hzMedEditorMergeGet_({ ok: true }, overrides, reqId));
        }
        const result = dispatchBankPostPayload_(payload);
        if (!result || result.ok === false) return hzMedEditorJson_(result || { ok: false, error: 'Falha ao consultar o banco.' });
        return hzMedEditorJson_(hzMedEditorMergeGet_(result, overrides, reqId));
      }
      if (action === 'getmany' || action === 'listwithdata') {
        const reqIds = hzMedEditorParseRequestedIds_(payload.ids);
        const overrides = hzMedEditorReadOverrides_(reqIds);
        const legacyIds = reqIds.filter(function(id) { return !overrides[String(id || '').trim()]; });
        const bankAction = action === 'listwithdata' ? 'listWithData' : 'getMany';
        const result = legacyIds.length
          ? dispatchBankPostPayload_({ action: bankAction, ids: legacyIds })
          : { ok: true, exams: [] };
        if (!result || result.ok === false) return hzMedEditorJson_(result || { ok: false, error: 'Falha ao consultar o banco.' });
        return hzMedEditorJson_(hzMedEditorMergeGetMany_(result, overrides, reqIds));
      }
      const result = dispatchBankPostPayload_(payload);
      if (!result || result.ok === false) return hzMedEditorJson_(result || { ok: false, error: 'Falha ao consultar o banco.' });
      return hzMedEditorJson_(result);
    }

    return hzMedEditorJson_(dispatchBankPostPayload_(payload));
  } catch (error) {
    const errMsg = String(error && error.message ? error.message : error);
    return hzMedEditorJson_({
      ok: false,
      authRequired: errMsg.indexOf('AUTH_REQUIRED') !== -1,
      authForbidden: errMsg.indexOf('AUTH_FORBIDDEN') !== -1,
      error: errMsg
    });
  }
}

function doGet(e) {
  try {
    const params = e && e.parameter ? e.parameter : {};
    const action = String(params.action || '').trim().toLowerCase();
    const resource = params.resource || params.source || params.target || '';
    const hasToken = params.token !== undefined && params.token !== null && String(params.token).trim() !== '';
    const hasBankShape = params.store !== undefined || params.ids !== undefined || params.idsJson !== undefined;

    if (action === 'authverify') {
      return hzMedEditorJsonOrJsonp_(hzAuthVerify_(params), params.callback);
    }

    hzAuthRequireScope_(params.token, action, resource);

    if (isResumoResource_(resource) || !action || ['listresumos', 'getresumo', 'updateresumo', 'deleteresumo'].includes(action)) {
      return hzMedEditorGetSummaryResponse_(e);
    }

    if (hasToken || hasBankShape || bankOnlyAction_(action)) {
      if (action === 'list') {
        const result = dispatchBankGetParams_(params);
        if (!result || result.ok === false) return hzMedEditorJsonOrJsonp_(result || { ok: false, error: 'Falha ao consultar o banco.' }, params.callback);
        return hzMedEditorJsonOrJsonp_(hzMedEditorMergeList_(result, hzMedEditorReadListOverrides_()), params.callback);
      }
      if (action === 'get') {
        const reqId = String(params.id || '').trim();
        const overrides = reqId ? hzMedEditorReadOverrides_([reqId]) : {};
        if (reqId && overrides[reqId]) {
          return hzMedEditorJsonOrJsonp_(hzMedEditorMergeGet_({ ok: true }, overrides, reqId), params.callback);
        }
        const result = dispatchBankGetParams_(params);
        if (!result || result.ok === false) return hzMedEditorJsonOrJsonp_(result || { ok: false, error: 'Falha ao consultar o banco.' }, params.callback);
        return hzMedEditorJsonOrJsonp_(hzMedEditorMergeGet_(result, overrides, reqId), params.callback);
      }
      if (action === 'getmany' || action === 'listwithdata') {
        const reqIds = hzMedEditorParseRequestedIds_(params.ids || params.idsJson);
        const overrides = hzMedEditorReadOverrides_(reqIds);
        const legacyIds = reqIds.filter(function(id) { return !overrides[String(id || '').trim()]; });
        const bankAction = action === 'listwithdata' ? 'listWithData' : 'getMany';
        const result = legacyIds.length
          ? dispatchBankPostPayload_({ action: bankAction, ids: legacyIds })
          : { ok: true, exams: [] };
        if (!result || result.ok === false) return hzMedEditorJsonOrJsonp_(result || { ok: false, error: 'Falha ao consultar o banco.' }, params.callback);
        return hzMedEditorJsonOrJsonp_(hzMedEditorMergeGetMany_(result, overrides, reqIds), params.callback);
      }
      const result = dispatchBankGetParams_(params);
      if (!result || result.ok === false) return hzMedEditorJsonOrJsonp_(result || { ok: false, error: 'Falha ao consultar o banco.' }, params.callback);
      return hzMedEditorJsonOrJsonp_(result, params.callback);
    }

    return hzMedEditorJsonOrJsonp_(dispatchBankGetParams_(params), params.callback);
  } catch (error) {
    const errMsg = String(error && error.message ? error.message : error);
    return hzMedEditorJsonOrJsonp_({
      ok: false,
      authRequired: errMsg.indexOf('AUTH_REQUIRED') !== -1,
      authForbidden: errMsg.indexOf('AUTH_FORBIDDEN') !== -1,
      error: errMsg
    }, e && e.parameter && e.parameter.callback);
  }
}

// Atalho para executar manualmente no editor e preparar todas as abas da planilha.
function setupTudo() {
  const bank = setupDatabase();
  setupResumos();
  hzMedEditorGetSheet_();
  hzMedSummaryGetSheet_();
  hzMedAulasUpdatesGetSheet_();
  const aulas = setupAulasDrive();
  return { ok: true, message: 'Todas as abas do HZ MED, Editor, Biblioteca de Resumos, Atualizações das Aulas e Imersão (Drive) foram preparadas.', bank: bank, aulas: aulas };
}

// ============================================================================
// EDITOR HZ MED — QUESTÕES E BIBLIOTECA DE RESUMOS (INTEGRADO NO BACKEND ÚNICO)
// ============================================================================

/** Converte TextOutput JSON/JSONP do Apps Script em objeto JavaScript. */
function hzMedEditorParseJsonOutput_(output, label) {
  const rawValue = output && typeof output.getContent === 'function'
    ? output.getContent()
    : (typeof output === 'string' ? output : JSON.stringify(output || {}));
  let raw = String(rawValue || '').trim();
  const jsonp = raw.match(/^[A-Za-z_$][0-9A-Za-z_$.]*\s*\(([\s\S]*)\)\s*;?$/);
  if (jsonp) raw = jsonp[1].trim();
  try { return JSON.parse(raw); }
  catch (error) {
    throw new Error((label || 'O servidor') + ' não devolveu JSON válido: ' + raw.slice(0, 180));
  }
}

function hzMedEditorJsonOrJsonp_(value, callback) {
  const cb = String(callback || '').trim();
  if (cb && /^[A-Za-z_$][0-9A-Za-z_$.]*$/.test(cb)) {
    return ContentService.createTextOutput(cb + '(' + JSON.stringify(value) + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return hzMedEditorJson_(value);
}

function hzMedEditorGetSummaryResponse_(event) {
  const params = event && event.parameter ? event.parameter : {};
  const action = String(params.action || 'list').trim().toLowerCase();
  const callback = params.callback || '';
  const existing = hzMedEditorReadExistingSummaries_(event);

  if (existing && existing.ok === false) return hzMedEditorJsonOrJsonp_(existing, callback);

  const overrides = hzMedEditorReadSummaryOverrides_();
  if (action === 'get') {
    const id = String(params.id || '').trim();
    const override = overrides[id];
    if (override && override.deleted) {
      return hzMedEditorJsonOrJsonp_({ ok: false, error: 'Resumo não encontrado.' }, callback);
    }
    if (override && override.summary) {
      return hzMedEditorJsonOrJsonp_({ ok: true, resumo: override.summary }, callback);
    }
    return hzMedEditorJsonOrJsonp_(existing, callback);
  }

  const merged = hzMedEditorMergeSummaryList_(existing);
  const list = Array.isArray(merged && merged.resumos) ? merged.resumos : [];
  // Mantém o contrato antigo: o HZ MED principal espera um array no GET ?sync=...
  return hzMedEditorJsonOrJsonp_(list, callback);
}

function hzMedEditorCallBankGet_(event) {
  const output = doGetBank_(event);
  return hzMedEditorParseJsonOutput_(output, 'O backend principal do banco');
}

function hzMedEditorParseRequestedIds_(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value == null || value === '') return [];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch (error) {}
    return value.split(',').map(x => x.trim()).filter(Boolean);
  }
  return [];
}

const HZ_MED_EDITOR_SHEET = 'HZ_MED_EDITOR_OVERRIDES';
const HZ_MED_EDITOR_CHUNK_SIZE = 30000;
const HZ_MED_SUMMARY_SHEET = 'HZ_MED_RESUMOS_OVERRIDES';
const HZ_MED_AULAS_UPDATES_SHEET = 'HZ_MED_AULAS_ATUALIZACOES';

/** O roteador completo chama doPostBank_ internamente; não requer função Legacy. */

/**
 * Lê os resumos legados diretamente pela função interna já existente no backend.
 * Não exige funções Legacy nem outro endpoint separado.
 */

function hzMedEditorReadExistingSummaries_(event) {
  const params = Object.assign({}, event && event.parameter || {});
  const evt = Object.assign({}, event || {}, {
    parameter: params,
    parameters: Object.assign({}, event && event.parameters || {})
  });
  const output = handleResumosGet_(evt);
  return hzMedEditorParseJsonOutput_(output, 'A Biblioteca de Resumos existente');
}


function hzMedEditorParseBody_(e) {
  const raw = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
  try { return JSON.parse(raw); }
  catch (error) { throw new Error('Corpo da requisição não contém JSON válido.'); }
}

function hzMedEditorJson_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}

function hzMedEditorCallBank_(event) {
  const output = doPostBank_(event);
  return hzMedEditorParseJsonOutput_(output, 'O backend principal do banco');
}


function hzMedEditorCallBankAction_(action, params) {
  try {
    return dispatchBankPostPayload_(Object.assign({}, params || {}, { action: action, token: INTERNAL_SERVER_SECRET_ }));
  } catch (err) {
    const errMsg = err && err.message ? String(err.message) : String(err);
    return {
      ok: false,
      authRequired: errMsg.indexOf('AUTH_REQUIRED') !== -1,
      authForbidden: errMsg.indexOf('AUTH_FORBIDDEN') !== -1,
      error: errMsg
    };
  }
}

function hzMedEditorGetSheet_() {
  const props = PropertiesService.getScriptProperties();
  const spreadsheetId = String(props.getProperty('HZ_MED_EDITOR_SPREADSHEET_ID') || '').trim();
  let spreadsheet = null;
  if (spreadsheetId) spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  else spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) {
    throw new Error('Não encontrei a planilha. Vincule este Apps Script à planilha do banco ou configure HZ_MED_EDITOR_SPREADSHEET_ID nas Propriedades do script.');
  }
  let sheet = spreadsheet.getSheetByName(HZ_MED_EDITOR_SHEET);
  if (!sheet) sheet = spreadsheet.insertSheet(HZ_MED_EDITOR_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 6).setValues([['examId', 'partIndex', 'partCount', 'payloadChunk', 'updatedAt', 'deleted']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

const HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY = 'hz_editor_list_overrides_v1';

/** Lê e reagrupa as partes JSON armazenadas para todas as provas ou apenas os IDs pedidos. */
function hzMedEditorReadOverrides_(filterIds) {
  let wanted = null;
  if (filterIds !== undefined && filterIds !== null) {
    const rawList = Array.isArray(filterIds) ? filterIds : Array.from(filterIds || []);
    wanted = new Set(rawList.map(function(x) { return String(x || '').trim(); }).filter(Boolean));
    if (!wanted.size) return {};
    const listCached = getFromCache(HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY);
    if (listCached && typeof listCached === 'object' && !Array.isArray(listCached)) {
      let hasAnyInOverrides = false;
      wanted.forEach(function(id) {
        if (Object.prototype.hasOwnProperty.call(listCached, id)) hasAnyInOverrides = true;
      });
      if (!hasAnyInOverrides) return {};
    }
  }

  const sheet = hzMedEditorGetSheet_();
  const lastRow = sheet.getLastRow();
  const result = {};
  if (lastRow < 2) return result;
  const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  const groups = {};
  rows.forEach(row => {
    const id = String(row[0] || '').trim();
    if (!id) return;
    if (wanted && !wanted.has(id)) return;
    if (!groups[id]) groups[id] = { chunks: [], parts: Number(row[2]) || 0, updatedAt: String(row[4] || ''), deleted: row[5] === true || String(row[5]).toLowerCase() === 'true' };
    const part = Number(row[1]);
    if (part >= 0 && row[3] !== undefined && row[3] !== null) groups[id].chunks[part] = String(row[3]);
    if (row[5] === true || String(row[5]).toLowerCase() === 'true') groups[id].deleted = true;
    if (row[4]) groups[id].updatedAt = String(row[4]);
    if (Number(row[2])) groups[id].parts = Number(row[2]);
  });
  Object.keys(groups).forEach(id => {
    const entry = groups[id];
    if (entry.deleted) {
      result[id] = { deleted: true, exam: null, updatedAt: entry.updatedAt };
      return;
    }
    const json = entry.chunks.slice(0, entry.parts || entry.chunks.length).join('');
    if (!json) return;
    try {
      result[id] = { deleted: false, exam: JSON.parse(json), updatedAt: entry.updatedAt };
    } catch (error) {
      throw new Error('A sobreposição da prova ' + id + ' está corrompida.');
    }
  });
  return result;
}

/** Metadados em cache das sobreposições do Editor para acelerar action=list. */
function hzMedEditorReadListOverrides_() {
  const cached = getFromCache(HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY);
  if (cached && typeof cached === 'object' && !Array.isArray(cached)) return cached;
  const full = hzMedEditorReadOverrides_(null);
  const compact = {};
  Object.keys(full).forEach(function(id) {
    const entry = full[id];
    if (!entry) return;
    compact[id] = {
      deleted: Boolean(entry.deleted),
      updatedAt: String(entry.updatedAt || ''),
      meta: entry.deleted || !entry.exam ? null : hzMedEditorMeta_(entry.exam, null)
    };
  });
  putInCache(HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY, compact);
  return compact;
}

/** Executa gravações do Editor com bloqueio de concorrência e flush garantido. */
function withBankLock_(fn, timeoutMs) {
  const lock = LockService.getScriptLock();
  const waitMs = Number(timeoutMs || 25000);
  if (!lock.tryLock(waitMs)) {
    throw new Error('Outra gravação do banco está em andamento. Aguarde alguns segundos e tente novamente.');
  }
  try {
    const result = fn();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** Remove em lote todas as linhas da aba cuja coluna A (com trim) coincide com targetId. */
function hzMedEditorDeleteRowsById_(sheet, targetId) {
  const cleanId = String(targetId || '').trim();
  if (!cleanId) return 0;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  const rowsToDelete = [];
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === cleanId) rowsToDelete.push(i + 2);
  }
  return rowsToDelete.length ? deleteRowGroups(sheet, rowsToDelete) : 0;
}

/** Remove eventual sobreposição/tombstone do Editor já sob bloqueio de gravação. */
function hzMedEditorClearOverrideUnlocked_(examId) {
  const cleanId = String(examId || '').trim();
  if (!cleanId) return;
  try {
    const ovSheet = hzMedEditorGetSheet_();
    const removed = hzMedEditorDeleteRowsById_(ovSheet, cleanId);
    if (removed > 0) {
      invalidateCache([HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY]);
    }
  } catch (err) {}
}

/** Salva ou substitui a prova completa sem sobrescrever o banco legado. */
function hzMedEditorWriteExam_(exam, deleted) {
  return withBankLock_(function() {
    const sheet = hzMedEditorGetSheet_();
    const id = String(exam && exam.id || '').trim();
    if (!id) throw new Error('A prova precisa ter um ID.');

    hzMedEditorDeleteRowsById_(sheet, id);

    const now = new Date().toISOString();
    const payload = deleted ? '' : JSON.stringify(exam);
    const chunks = deleted ? [] : hzSafeChunkText_(payload, HZ_MED_EDITOR_CHUNK_SIZE);
    const rows = deleted
      ? [[id, -1, 0, '', now, true]]
      : chunks.map((chunk, index) => [id, index, chunks.length, chunk, now, false]);
    if (rows.length) {
      const startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 4, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 1, rows.length, 6).setValues(rows);
    }
    invalidateCache(['listExams_cache', HZ_MED_EDITOR_LIST_OVERRIDES_CACHE_KEY]);
    invalidateExamCache(id);
    return now;
  });
}

function hzMedEditorNormalizeExam_(exam) {
  if (!exam || typeof exam !== 'object') throw new Error('Dados da prova ausentes.');
  const copy = JSON.parse(JSON.stringify(exam));
  if (!copy.id) copy.id = 'hzmed_' + Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  copy.id = String(copy.id);
  copy.title = String(copy.title || copy.titulo || 'Simulado sem título').trim();
  copy.institution = String(copy.institution || copy.instituicao || copy.banca || 'Outras').trim();
  copy.specialty = String(copy.specialty || copy.speciality || '').trim();
  copy.year = String(copy.year || copy.ano || '').trim();
  copy.moduleScope = ['database', 'main', 'shared', 'aulas'].includes(String(copy.moduleScope || '').toLowerCase())
    ? String(copy.moduleScope).toLowerCase() : 'database';
  copy.questions = Array.isArray(copy.questions) ? copy.questions : [];
  copy.questions = copy.questions.filter(q => q && typeof q === 'object').map((q, index) => {
    q.id = String(q.id || (copy.id + ':' + (Number(q.number) || index + 1)));
    q.number = Number(q.number) || index + 1;
    q.stem = String(q.stem || q.enunciado || q.questionText || '').trim();
    q.alternatives = Array.isArray(q.alternatives) ? q.alternatives : (Array.isArray(q.options) ? q.options : []);
    q.answerKey = String(q.answerKey || q.officialAnswer || q.gabarito || '').trim().toUpperCase();
    q.theme = String(q.theme || q.tema || q.topic || '').trim();
    const rawSpecialty = String(q.specialty || q.especialidade || '').trim();
    const themeSegments = typeof normalizeTaxonomyPathServer_ === 'function'
      ? normalizeTaxonomyPathServer_(q.theme)
      : q.theme.split('|').map(function(s) { return s.trim(); }).filter(Boolean);
    const themeRoot = themeSegments[0] || '';
    const derivedSpecialty = typeof canonicalSpecialtyServer_ === 'function'
      ? (canonicalSpecialtyServer_(rawSpecialty || copy.specialty, copy.title, themeRoot) || rawSpecialty || themeRoot)
      : (rawSpecialty || themeRoot || copy.specialty);
    q.specialty = String(derivedSpecialty || '').trim();
    q.institution = String(q.institution || q.instituicao || copy.institution).trim();
    q.year = String(q.year || q.ano || copy.year).trim();
    q.commentary = String(q.commentary || q.comentario || q.explanation || q.justification || '').trim();
    q.videoUrl = String(q.videoUrl || q.vimeoUrl || q.videoLink || '').trim();
    q.moduleScope = copy.moduleScope;
    if (q.targetVideoId) q.targetVideoId = String(q.targetVideoId).trim();
    return q;
  });
  if (!copy.specialty && copy.questions.length) {
    const firstSpec = copy.questions.map(function(q) { return q.specialty; }).find(Boolean) || '';
    if (firstSpec) copy.specialty = firstSpec;
  }
  copy.updatedAt = new Date().toISOString();
  return copy;
}

function hzMedEditorSaveExam_(rawExam) {
  const exam = hzMedEditorNormalizeExam_(rawExam);
  const updatedAt = hzMedEditorWriteExam_(exam, false);
  return hzMedEditorJson_({ ok: true, id: exam.id, title: exam.title, questionCount: exam.questions.length, updatedAt: updatedAt });
}

function hzMedEditorDeleteExam_(rawId) {
  const id = String(rawId || '').trim();
  if (!id) throw new Error('ID da prova não informado.');
  hzMedEditorWriteExam_({ id: id }, true);
  return hzMedEditorJson_({ ok: true, id: id, deleted: true });
}

function hzMedEditorLoadExamForMutation_(examId) {
  const id = String(examId || '').trim();
  if (!id) throw new Error('ID da prova não informado.');
  const overrides = hzMedEditorReadOverrides_([id]);
  if (overrides[id]) {
    if (overrides[id].deleted) throw new Error('Esta prova já foi excluída.');
    return overrides[id].exam;
  }
  const legacy = hzMedEditorCallBankAction_('getMany', { ids: [id] });
  const item = (legacy && legacy.exams || []).find(row => String(row.id) === id && row.found !== false && row.data);
  if (!item) throw new Error('Não foi possível localizar a prova original no banco.');
  return hzMedEditorNormalizeExam_(item.data);
}

function hzMedCleanQuestionFromAulasOverrides_(examId, questionId) {
  const idStr = String(examId || '').trim();
  const qidStr = String(questionId || '').trim();
  if (!qidStr) return;
  const targets = new Set([qidStr]);
  if (idStr) targets.add(idStr + ':' + qidStr);
  try {
    withBankLock_(function() {
      const sheet = hzMedAulasQuestionsGetSheet_();
      const lastRow = sheet.getLastRow();
      if (lastRow < 2) return;
      const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
      const now = new Date().toISOString();
      for (let i = 0; i < rows.length; i++) {
        let inc = [], exc = [];
        try { inc = JSON.parse(String(rows[i][1] || '[]')); } catch (e) {}
        try { exc = JSON.parse(String(rows[i][2] || '[]')); } catch (e) {}
        const incArr = Array.isArray(inc) ? inc.map(String) : [];
        const excArr = Array.isArray(exc) ? exc.map(String) : [];
        const nextInc = incArr.filter(x => !targets.has(x));
        const nextExc = excArr.filter(x => !targets.has(x));
        if (nextInc.length !== incArr.length || nextExc.length !== excArr.length) {
          sheet.getRange(i + 2, 2, 1, 2).setNumberFormat('@');
          sheet.getRange(i + 2, 2, 1, 3).setValues([[JSON.stringify(nextInc), JSON.stringify(nextExc), now]]);
        }
      }
    });
  } catch (e) {
    // Limpeza auxiliar não deve impedir exclusão já confirmada.
  }
}

function hzMedEditorDeleteQuestion_(examId, questionId) {
  const id = String(examId || '').trim();
  const qid = String(questionId || '').trim();
  if (!id || !qid) throw new Error('ID da prova ou da questão não informado.');
  const exam = hzMedEditorLoadExamForMutation_(id);
  const before = exam.questions.length;
  exam.questions = exam.questions.filter(q => String(q.id) !== qid && String(q.number) !== qid);
  if (exam.questions.length === before) throw new Error('Questão não encontrada nesta prova.');
  if (!exam.questions.length) hzMedEditorWriteExam_({ id: id }, true);
  else hzMedEditorWriteExam_(hzMedEditorNormalizeExam_(exam), false);
  hzMedCleanQuestionFromAulasOverrides_(id, qid);
  return hzMedEditorJson_({ ok: true, examId: id, questionId: qid, remaining: exam.questions.length });
}

function hzMedEditorDeleteQuestions_(examId, rawQuestionIds) {
  const id = String(examId || '').trim();
  const qids = Array.isArray(rawQuestionIds)
    ? Array.from(new Set(rawQuestionIds.map(x => String(x || '').trim()).filter(Boolean)))
    : [];
  if (!id || !qids.length) throw new Error('ID da prova ou lista de questões não informada.');
  const targetSet = new Set(qids);
  const exam = hzMedEditorLoadExamForMutation_(id);
  const before = exam.questions.length;
  exam.questions = exam.questions.filter(q => !targetSet.has(String(q.id)) && !targetSet.has(String(q.number)));
  const removedCount = before - exam.questions.length;
  if (removedCount <= 0) throw new Error('Nenhuma questão correspondente encontrada nesta prova.');
  if (!exam.questions.length) hzMedEditorWriteExam_({ id: id }, true);
  else hzMedEditorWriteExam_(hzMedEditorNormalizeExam_(exam), false);
  qids.forEach(qid => hzMedCleanQuestionFromAulasOverrides_(id, qid));
  return hzMedEditorJson_({ ok: true, examId: id, deletedCount: removedCount, remaining: exam.questions.length });
}

function hzMedEditorMeta_(exam, oldMeta) {
  return Object.assign({}, oldMeta || {}, {
    id: String(exam.id),
    title: String(exam.title || 'Simulado sem título'),
    specialty: String(exam.specialty || ''),
    year: String(exam.year || ''),
    institution: String(exam.institution || 'Outras'),
    theme: String(exam.theme || ''),
    moduleScope: String(exam.moduleScope || 'database'),
    questionCount: Number(exam.questionCount != null ? exam.questionCount : (Array.isArray(exam.questions) ? exam.questions.length : 0)),
    updatedAt: String(exam.updatedAt || new Date().toISOString()),
    deleted: false
  });
}

function hzMedEditorMergeList_(legacy, overrides) {
  const out = Object.assign({}, legacy || {});
  out.stores = Object.assign({}, legacy && legacy.stores || {});
  const old = Array.isArray(out.stores.exams) ? out.stores.exams : [];
  const seen = {};
  const merged = [];
  old.forEach(meta => {
    const id = String(meta && meta.id || '');
    if (!id) return;
    seen[id] = true;
    const override = overrides[id];
    if (override && override.deleted) return;
    const ovSource = override && (override.meta || override.exam);
    merged.push(ovSource ? hzMedEditorMeta_(ovSource, meta) : meta);
  });
  Object.keys(overrides).forEach(id => {
    if (seen[id] || overrides[id].deleted) return;
    const ovSource = overrides[id].meta || overrides[id].exam;
    if (!ovSource) return;
    merged.push(hzMedEditorMeta_(ovSource, null));
  });
  out.stores.exams = merged;
  // Mantém os dois formatos usados por consumidores antigos e pelo Editor.
  out.exams = merged;
  out.ok = true;
  return out;
}

function hzMedEditorMergeGet_(legacy, overrides, requestedId) {
  const id = String(requestedId || '').trim();
  const out = Object.assign({}, legacy || {});
  if (!id || !overrides || !overrides[id]) return out;
  const override = overrides[id];
  if (override.deleted) {
    return { ok: true, found: false, data: null, exam: null };
  }
  return { ok: true, found: true, data: override.exam, exam: override.exam };
}

function hzMedEditorMergeGetMany_(legacy, overrides, requestedIds) {
  const out = Object.assign({}, legacy || {});
  const old = Array.isArray(out.exams) ? out.exams : [];
  const seen = {};
  const merged = old.map(item => {
    const id = String(item && item.id || item && item.data && item.data.id || '');
    if (!id) return item;
    seen[id] = true;
    if (!overrides[id]) return item;
    const override = overrides[id];
    return override.deleted ? { id: id, found: false } : { id: id, found: true, data: override.exam };
  });
  // Provas criadas somente no editor não existem no storage legado. Inclua-as
  // explicitamente quando o consumidor pedir seus IDs no getMany.
  (Array.isArray(requestedIds) ? requestedIds : []).forEach(rawId => {
    const id = String(rawId || '');
    if (!id || seen[id]) return;
    seen[id] = true;
    const override = overrides[id];
    if (!override) return;
    merged.push(override.deleted ? { id: id, found: false } : { id: id, found: true, data: override.exam });
  });
  out.exams = merged;
  out.ok = true;
  return out;
}


/** Banco de resumos: sobrescritas e exclusões sem apagar a planilha legada. */
function hzMedSummaryGetSheet_() {
  const props = PropertiesService.getScriptProperties();
  const summarySpreadsheetId = String(props.getProperty('HZ_MED_SUMMARY_SPREADSHEET_ID') || '').trim();
  const editorSpreadsheetId = String(props.getProperty('HZ_MED_EDITOR_SPREADSHEET_ID') || '').trim();
  const spreadsheetId = summarySpreadsheetId || editorSpreadsheetId;
  const spreadsheet = spreadsheetId ? SpreadsheetApp.openById(spreadsheetId) : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error('Não encontrei a planilha dos resumos. Vincule o script à planilha existente ou configure HZ_MED_SUMMARY_SPREADSHEET_ID.');
  let sheet = spreadsheet.getSheetByName(HZ_MED_SUMMARY_SHEET);
  if (!sheet) sheet = spreadsheet.insertSheet(HZ_MED_SUMMARY_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 6).setValues([['summaryId', 'partIndex', 'partCount', 'payloadChunk', 'updatedAt', 'deleted']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function hzMedEditorSummaryRaw_(item) {
  if (typeof item === 'string') return item;
  let raw = item && (item.raw ?? item.text ?? item.content ?? item.conteudo) || '';
  if (raw && typeof raw === 'object') raw = raw.raw ?? raw.text ?? raw.content ?? '';
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try { const decoded = JSON.parse(raw); raw = decoded.raw ?? decoded.text ?? raw; } catch (error) {}
  }
  return String(raw || '');
}

function hzMedEditorSummaryStableId_(item) {
  const explicit = item && (item.id ?? item.ID ?? item.key);
  if (explicit) return String(explicit);
  const raw = hzMedEditorSummaryRaw_(item);
  const titleLine = raw.split(/\r?\n/).find(line => /^\s*Tema\s*:/i.test(line));
  const title = String(item && (item.title ?? item.titulo) || (titleLine ? titleLine.replace(/^\s*Tema\s*:\s*/i, '') : '') || 'Resumo Sem Título').trim();
  const slug = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  return 'resumo_' + slug;
}

function hzMedEditorReadSummaryOverrides_() {
  const sheet = hzMedSummaryGetSheet_();
  const lastRow = sheet.getLastRow();
  const result = {};
  if (lastRow < 2) return result;
  const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  const groups = {};
  rows.forEach(row => {
    const id = String(row[0] || '').trim();
    if (!id) return;
    if (!groups[id]) groups[id] = { chunks: [], parts: 0, updatedAt: '', deleted: false };
    const part = Number(row[1]);
    if (part >= 0 && row[3] !== undefined && row[3] !== null) groups[id].chunks[part] = String(row[3]);
    if (Number(row[2])) groups[id].parts = Number(row[2]);
    if (row[4]) groups[id].updatedAt = String(row[4]);
    if (row[5] === true || String(row[5]).toLowerCase() === 'true') groups[id].deleted = true;
  });
  Object.keys(groups).forEach(id => {
    const entry = groups[id];
    if (entry.deleted) { result[id] = { deleted: true, summary: null, updatedAt: entry.updatedAt }; return; }
    const json = entry.chunks.slice(0, entry.parts || entry.chunks.length).join('');
    if (!json) return;
    try { result[id] = { deleted: false, summary: JSON.parse(json), updatedAt: entry.updatedAt }; }
    catch (error) { throw new Error('A versão salva do resumo ' + id + ' está corrompida.'); }
  });
  return result;
}

function hzMedEditorWriteSummary_(summary, deleted) {
  return withBankLock_(function() {
    const sheet = hzMedSummaryGetSheet_();
    const id = String(summary && summary.id || '').trim();
    if (!id) throw new Error('O resumo precisa ter um ID.');
    hzMedEditorDeleteRowsById_(sheet, id);
    const now = new Date().toISOString();
    const payload = deleted ? '' : JSON.stringify(summary);
    const chunks = deleted ? [] : hzSafeChunkText_(payload, HZ_MED_EDITOR_CHUNK_SIZE);
    const rows = deleted
      ? [[id, -1, 0, '', now, true]]
      : chunks.map((chunk, index) => [id, index, chunks.length, chunk, now, false]);
    if (rows.length) {
      const startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 4, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 1, rows.length, 6).setValues(rows);
    }
    return now;
  });
}

function hzMedEditorNormalizeSummary_(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Dados do resumo ausentes.');
  const summary = JSON.parse(JSON.stringify(raw));
  summary.id = String(summary.id || ('hzresumo_' + Utilities.getUuid().replace(/-/g, '').slice(0, 20)));
  summary.title = String(summary.title || summary.titulo || '').trim();
  summary.emoji = String(summary.emoji || '📘').slice(0, 8);
  summary.themeColor = /^#[0-9a-f]{6}$/i.test(String(summary.themeColor || '')) ? String(summary.themeColor) : '#a855f7';
  summary.themeBackground = /^#[0-9a-f]{6}$/i.test(String(summary.themeBackground || '')) ? String(summary.themeBackground) : '#211631';
  summary.html = String(summary.html || summary.richHtml || summary.contentHtml || '').trim();
  if (!summary.title) throw new Error('Informe o título do resumo.');
  if (!summary.html) throw new Error('O conteúdo HTML do resumo está vazio.');
  summary.formatVersion = 2;
  summary.updatedAt = new Date().toISOString();
  return summary;
}

function hzMedEditorMergeSummaryList_(legacy) {
  const out = legacy && typeof legacy === 'object' && !Array.isArray(legacy) ? Object.assign({}, legacy) : {};
  const nested = out.data && typeof out.data === 'object' ? out.data : {};
  const source = Array.isArray(legacy) ? legacy
    : Array.isArray(out.resumos) ? out.resumos
    : Array.isArray(out.items) ? out.items
    : Array.isArray(out.data) ? out.data
    : Array.isArray(nested.resumos) ? nested.resumos
    : Array.isArray(nested.items) ? nested.items
    : [];
  const overrides = hzMedEditorReadSummaryOverrides_();
  const seen = {};
  const merged = [];
  source.forEach(item => {
    const id = hzMedEditorSummaryStableId_(item);
    seen[id] = true;
    const override = overrides[id];
    if (override && override.deleted) return;
    if (override && override.summary) merged.push(Object.assign({}, override.summary, { id: id }));
    else merged.push(Object.assign({}, item, { id: id }));
  });
  Object.keys(overrides).forEach(id => {
    if (seen[id] || overrides[id].deleted || !overrides[id].summary) return;
    merged.push(Object.assign({}, overrides[id].summary, { id: id }));
  });
  out.ok = true;
  out.resumos = merged;
  out.items = merged;
  return out;
}

function hzMedEditorListSummaries_() {
  const event = { parameter: { sync: '1' }, parameters: { sync: ['1'] } };
  const legacy = hzMedEditorReadExistingSummaries_(event);
  return hzMedEditorJson_(hzMedEditorMergeSummaryList_(legacy));
}

function hzMedEditorSaveSummary_(rawSummary) {
  const summary = hzMedEditorNormalizeSummary_(rawSummary);
  const updatedAt = hzMedEditorWriteSummary_(summary, false);
  return hzMedEditorJson_({ ok: true, id: summary.id, title: summary.title, updatedAt: updatedAt });
}

function hzMedEditorDeleteSummary_(rawId) {
  const id = String(rawId || '').trim();
  if (!id) throw new Error('ID do resumo não informado.');
  hzMedEditorWriteSummary_({ id: id }, true);
  return hzMedEditorJson_({ ok: true, id: id, deleted: true });
}

// ============================================================================
// ATUALIZAÇÕES COMPLEMENTARES DAS VIDEOAULAS (IMERSÃO)
// Armazena notas/diretrizes ricas (texto, imagens, tabelas, links) por videoId
// em chunks de 30.000 caracteres na aba HZ_MED_AULAS_ATUALIZACOES.
// ============================================================================

function hzMedAulasUpdatesGetSheet_() {
  const props = PropertiesService.getScriptProperties();
  const editorSpreadsheetId = String(props.getProperty('HZ_MED_EDITOR_SPREADSHEET_ID') || '').trim();
  let spreadsheet = editorSpreadsheetId ? SpreadsheetApp.openById(editorSpreadsheetId) : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet && typeof getDatabase === 'function') spreadsheet = getDatabase();
  if (!spreadsheet) {
    throw new Error('Não encontrei a planilha para salvar as atualizações das videoaulas.');
  }
  let sheet = spreadsheet.getSheetByName(HZ_MED_AULAS_UPDATES_SHEET);
  if (!sheet) sheet = spreadsheet.insertSheet(HZ_MED_AULAS_UPDATES_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 6).setValues([['videoId', 'partIndex', 'partCount', 'payloadChunk', 'updatedAt', 'deleted']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function hzMedAulaUpdateFallbackKey_(specialtyName, folderName, videoTitle) {
  const norm = function(v) {
    return String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  };
  const title = norm(videoTitle);
  if (!title) return '';
  return [norm(specialtyName), norm(folderName), title].join('||');
}

function hzMedReadAulasUpdatesMap_() {
  const sheet = hzMedAulasUpdatesGetSheet_();
  const lastRow = sheet.getLastRow();
  const result = {};
  if (lastRow < 2) return result;
  const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
  const groups = {};
  rows.forEach(function(row) {
    const id = String(row[0] || '').trim();
    if (!id) return;
    if (!groups[id]) groups[id] = { chunks: [], parts: 0, updatedAt: '', deleted: false };
    const part = Number(row[1]);
    if (part >= 0 && row[3] !== undefined && row[3] !== null) groups[id].chunks[part] = String(row[3]);
    if (Number(row[2])) groups[id].parts = Number(row[2]);
    if (row[4]) groups[id].updatedAt = String(row[4]);
    if (row[5] === true || String(row[5]).toLowerCase() === 'true') groups[id].deleted = true;
  });
  Object.keys(groups).forEach(function(id) {
    const entry = groups[id];
    if (entry.deleted) return;
    const json = entry.chunks.slice(0, entry.parts || entry.chunks.length).join('');
    if (!json) return;
    try {
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object') return;
      parsed.videoId = String(parsed.videoId || id).trim();
      parsed.videoTitle = String(parsed.videoTitle || '').trim();
      parsed.specialtyName = String(parsed.specialtyName || '').trim();
      parsed.folderName = String(parsed.folderName || '').trim();
      parsed.fallbackKey = String(
        parsed.fallbackKey || hzMedAulaUpdateFallbackKey_(parsed.specialtyName, parsed.folderName, parsed.videoTitle)
      );
      parsed.title = String(parsed.title || '').trim() || 'Este tema tem uma atualização complementar';
      parsed.subtitle = String(parsed.subtitle || '').trim() || 'Nova diretriz publicada recentemente para este tema';
      parsed.html = String(parsed.html || '');
      parsed.updatedAt = String(parsed.updatedAt || entry.updatedAt || '');
      result[id] = parsed;
    } catch (e) {
      // Ignora linha corrompida sem quebrar o restante da lista
    }
  });
  return result;
}

function listAulasUpdates(payload) {
  requireUserSyncToken_(payload || {});
  const fullMap = hzMedReadAulasUpdatesMap_();
  const metaOnly = payload && (
    payload.metaOnly === true ||
    String(payload.metaOnly || '') === '1' ||
    String(payload.metaOnly || '').toLowerCase() === 'true'
  );
  const outMap = {};
  Object.keys(fullMap).forEach(function(id) {
    const item = fullMap[id];
    if (metaOnly) {
      outMap[id] = {
        videoId: item.videoId,
        videoTitle: item.videoTitle,
        specialtyName: item.specialtyName,
        folderName: item.folderName,
        fallbackKey: item.fallbackKey,
        title: item.title,
        subtitle: item.subtitle,
        updatedAt: item.updatedAt,
        hasImage: /<img\b/i.test(item.html || ''),
        hasTable: /<table\b/i.test(item.html || '')
      };
    } else {
      outMap[id] = item;
    }
  });
  return {
    ok: true,
    updates: outMap,
    items: Object.keys(outMap).map(function(k) { return outMap[k]; }),
    count: Object.keys(outMap).length
  };
}

function getAulaUpdate(payload) {
  requireUserSyncToken_(payload || {});
  const p = payload || {};
  const videoId = String(p.videoId || p.id || '').trim();
  const fallbackKey = String(p.fallbackKey || '').trim();
  const fullMap = hzMedReadAulasUpdatesMap_();
  let found = videoId && fullMap[videoId] ? fullMap[videoId] : null;
  if (!found && fallbackKey) {
    const keys = Object.keys(fullMap);
    for (let i = 0; i < keys.length; i++) {
      if (fullMap[keys[i]].fallbackKey === fallbackKey) {
        found = fullMap[keys[i]];
        break;
      }
    }
  }
  return {
    ok: true,
    found: Boolean(found),
    update: found || null
  };
}

function saveAulaUpdate(payload) {
  requireUserSyncToken_(payload || {});
  const p = payload || {};
  const raw = (p.update && typeof p.update === 'object') ? p.update : p;
  const videoId = String(raw.videoId || raw.id || '').trim();
  if (!videoId) throw new Error('Selecione uma videoaula válida para salvar a atualização.');
  const html = String(raw.html || raw.contentHtml || '').trim();
  if (!html) throw new Error('Escreva o conteúdo da atualização antes de salvar.');

  const specialtyName = String(raw.specialtyName || '').trim();
  const folderName = String(raw.folderName || '').trim();
  const videoTitle = String(raw.videoTitle || '').trim();
  const now = new Date().toISOString();

  const record = {
    videoId: videoId,
    videoTitle: videoTitle,
    specialtyName: specialtyName,
    folderName: folderName,
    fallbackKey: String(raw.fallbackKey || hzMedAulaUpdateFallbackKey_(specialtyName, folderName, videoTitle)),
    title: String(raw.title || '').trim() || 'Este tema tem uma atualização complementar',
    subtitle: String(raw.subtitle || '').trim() || 'Nova diretriz publicada recentemente para este tema',
    html: html,
    updatedAt: now
  };

  withBankLock_(function() {
    const sheet = hzMedAulasUpdatesGetSheet_();
    hzMedEditorDeleteRowsById_(sheet, videoId);
    const json = JSON.stringify(record);
    const chunks = hzSafeChunkText_(json, HZ_MED_EDITOR_CHUNK_SIZE);
    const rows = chunks.map(function(chunk, index) {
      return [videoId, index, chunks.length, chunk, now, false];
    });
    if (rows.length) {
      const startRow = sheet.getLastRow() + 1;
      sheet.getRange(startRow, 4, rows.length, 1).setNumberFormat('@');
      sheet.getRange(startRow, 1, rows.length, 6).setValues(rows);
    }
  });

  return {
    ok: true,
    videoId: videoId,
    update: record,
    updatedAt: now
  };
}

function deleteAulaUpdate(payload) {
  requireUserSyncToken_(payload || {});
  const p = payload || {};
  const videoId = String(p.videoId || p.id || '').trim();
  if (!videoId) throw new Error('ID da videoaula não informado para exclusão.');

  withBankLock_(function() {
    const sheet = hzMedAulasUpdatesGetSheet_();
    hzMedEditorDeleteRowsById_(sheet, videoId);
  });

  return {
    ok: true,
    videoId: videoId,
    deleted: true
  };
}

// ============================================================================
// VÍNCULOS E EXCLUSÕES PERSONALIZADAS DE QUESTÕES POR VIDEOAULA (AULAS)
// Armazena { includeIds: [], excludeIds: [] } por videoId na aba HZ_MED_AULAS_QUESTOES.
// ============================================================================

const HZ_MED_AULAS_QUESTOES_SHEET = 'HZ_MED_AULAS_QUESTOES';

function hzMedAulasQuestionsGetSheet_() {
  const props = PropertiesService.getScriptProperties();
  const editorSpreadsheetId = String(props.getProperty('HZ_MED_EDITOR_SPREADSHEET_ID') || '').trim();
  let spreadsheet = editorSpreadsheetId ? SpreadsheetApp.openById(editorSpreadsheetId) : SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet && typeof getDatabase === 'function') spreadsheet = getDatabase();
  if (!spreadsheet) {
    throw new Error('Não encontrei a planilha para salvar os vínculos de questões das aulas.');
  }
  let sheet = spreadsheet.getSheetByName(HZ_MED_AULAS_QUESTOES_SHEET);
  if (!sheet) sheet = spreadsheet.insertSheet(HZ_MED_AULAS_QUESTOES_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 4).setValues([['videoId', 'includeIdsJson', 'excludeIdsJson', 'updatedAt']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getAulasQuestionOverrides(payload) {
  requireUserSyncToken_(payload || {});
  const sheet = hzMedAulasQuestionsGetSheet_();
  const lastRow = sheet.getLastRow();
  const overrides = {};
  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 4).getValues();
    rows.forEach(function(row) {
      const vid = String(row[0] || '').trim();
      if (!vid) return;
      let inc = [], exc = [];
      try { inc = JSON.parse(String(row[1] || '[]')); } catch (e) {}
      try { exc = JSON.parse(String(row[2] || '[]')); } catch (e) {}
      overrides[vid] = {
        includeIds: Array.isArray(inc) ? inc.map(String) : [],
        excludeIds: Array.isArray(exc) ? exc.map(String) : [],
        updatedAt: String(row[3] || '')
      };
    });
  }
  return { ok: true, overrides: overrides };
}

function saveAulasQuestionOverride(payload) {
  requireUserSyncToken_(payload || {});
  const p = payload || {};
  const videoId = String(p.videoId || p.id || '').trim();
  if (!videoId) throw new Error('ID da videoaula não informado.');
  const includeIds = Array.isArray(p.includeIds) ? Array.from(new Set(p.includeIds.map(String).filter(Boolean))) : [];
  const excludeIds = Array.isArray(p.excludeIds) ? Array.from(new Set(p.excludeIds.map(String).filter(Boolean))) : [];
  const now = new Date().toISOString();

  withBankLock_(function() {
    const sheet = hzMedAulasQuestionsGetSheet_();
    const lastRow = sheet.getLastRow();
    let targetRow = -1;
    if (lastRow >= 2) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '').trim() === videoId) {
          targetRow = i + 2;
          break;
        }
      }
    }
    const rowData = [videoId, JSON.stringify(includeIds), JSON.stringify(excludeIds), now];
    if (targetRow > 0) {
      sheet.getRange(targetRow, 2, 1, 2).setNumberFormat('@');
      sheet.getRange(targetRow, 1, 1, 4).setValues([rowData]);
    } else {
      const nextRow = sheet.getLastRow() + 1;
      sheet.getRange(nextRow, 2, 1, 2).setNumberFormat('@');
      sheet.getRange(nextRow, 1, 1, 4).setValues([rowData]);
    }
  });

  return {
    ok: true,
    videoId: videoId,
    override: { includeIds: includeIds, excludeIds: excludeIds, updatedAt: now }
  };
}
