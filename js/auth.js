/* ============================================================================
   SEKKA UNIFIED PLATFORM — Official Google OAuth 2.0 & GIS One-Tap Engine
   - ZERO email/password forms, ZERO fake logins.
   - Captures real signed Google ID Token (`idToken`) for server-verified API calls.
   - Syncs Owner & Owner-approved Admin roles directly from Sekka Cloud API.
   ============================================================================ */

window.SekkaAuth = (() => {
  'use strict';

  const SESSION_KEY = 'sekka-google-oauth-session-v4';
  const CFG_KEY = 'sekka-google-oauth-config-v3';
  const NONCE_KEY = 'sekka-google-oauth-nonce';
  const RETURN_KEY = 'sekka-google-oauth-return';

  const DEFAULT_GOOGLE_CLIENT_ID = '221569334518-f45k8ee8bnebi2fmuqtrjerira08al6q.apps.googleusercontent.com';

  // SHA-256 hash of authorized Owner Gmail (verified server-side on every API call as well)
  const OWNER_EMAIL_HASHES = new Set([
    'b524d9c16d5b243343f38fc0cc23ba5d56293a0dccd8a4ea37899a6615d96d18'
  ]);

  function sha256Hex(ascii) {
    const rightRotate = (v, a) => (v >>> a) | (v << (32 - a));
    const maxWord = Math.pow(2, 32);
    const words = [];
    const utf8 = unescape(encodeURIComponent(ascii));
    const bitLen = utf8.length * 8;
    let hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const k = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    const msg = utf8 + '\x80';
    let msgLen = msg.length;
    while (msgLen % 64 !== 56) msgLen++;
    const padded = msg + '\x00'.repeat(msgLen - msg.length);
    for (let i = 0; i < padded.length; i++) {
      words[i >> 2] = (words[i >> 2] || 0) | (padded.charCodeAt(i) << ((3 - (i % 4)) * 8));
    }
    words[words.length] = Math.floor(bitLen / maxWord);
    words[words.length] = bitLen >>> 0;

    for (let j = 0; j < words.length; j += 16) {
      const w = words.slice(j, j + 16);
      const old = hash.slice(0);
      for (let i = 16; i < 64; i++) {
        const s0 = rightRotate(w[i - 15], 7) ^ rightRotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rightRotate(w[i - 2], 17) ^ rightRotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      for (let i = 0; i < 64; i++) {
        const S1 = rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25);
        const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
        const t1 = (hash[7] + S1 + ch + k[i] + w[i]) | 0;
        const S0 = rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22);
        const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
        const t2 = (S0 + maj) | 0;
        hash = [(t1 + t2) | 0, hash[0], hash[1], hash[2], (hash[3] + t1) | 0, hash[4], hash[5], hash[6]];
      }
      for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    return hash.map(h => ('00000000' + (h >>> 0).toString(16)).slice(-8)).join('');
  }

  function decodeJwtPayload(jwt) {
    try {
      const base64 = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = decodeURIComponent(atob(base64).split('').map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2)).join(''));
      return JSON.parse(json);
    } catch (_) { return null; }
  }

  function randomNonce() {
    const arr = new Uint8Array(16);
    if (window.crypto?.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
  }

  function getCanonicalRootUrl() {
    if (!location.origin || location.origin === 'null') return '';
    const baseDir = location.pathname.replace(/(index\.html|admin\.html|admin\/?)$/i, '');
    const normalized = baseDir.endsWith('/') ? baseDir : baseDir + '/';
    return location.origin + normalized;
  }

  function getAdminPageUrl() {
    const root = getCanonicalRootUrl();
    if (!root) return 'admin.html';
    if (/\.workers\.dev$|\.pages\.dev$/i.test(location.hostname)) {
      return root + 'admin';
    }
    return root + 'admin.html';
  }

  function loadAuthConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        const storedCid = String(parsed.googleClientId || '').trim();
        const validStoredCid = storedCid.includes('.apps.googleusercontent.com') ? storedCid : '';
        return {
          googleClientId: (validStoredCid || DEFAULT_GOOGLE_CLIENT_ID || '').trim()
        };
      }
    } catch (_) {}
    return { googleClientId: DEFAULT_GOOGLE_CLIENT_ID };
  }

  function saveAuthConfig(cfg) {
    const clean = { googleClientId: String(cfg.googleClientId || '').trim() };
    localStorage.setItem(CFG_KEY, JSON.stringify(clean));
    return clean;
  }

  function isOwnerEmail(email) {
    if (!email) return false;
    return OWNER_EMAIL_HASHES.has(sha256Hex(String(email).trim().toLowerCase()));
  }

  function resolveLocalRole(email, existing) {
    if (isOwnerEmail(email)) {
      return { isOwner: true, isAdmin: true, canAccessAdmin: true, roleLabel: 'مالك المنصة', permissions: ['ALL'] };
    }
    if (existing && existing.serverVerifiedRole) {
      return {
        isOwner: Boolean(existing.isOwner),
        isAdmin: Boolean(existing.canAccessAdmin),
        canAccessAdmin: Boolean(existing.canAccessAdmin),
        roleLabel: existing.roleLabel || 'مشرف معتمد',
        permissions: Array.isArray(existing.permissions) ? existing.permissions : []
      };
    }
    return { isOwner: false, isAdmin: false, canAccessAdmin: false, roleLabel: 'مستخدم', permissions: [] };
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.email || (!s.sessionToken && !s.idToken) || s.verifiedByGoogle !== true) return null;
      const now = Date.now();
      if (s.sessionToken) {
        const srvExp = Number(s.sessionExp || s.exp || 0);
        if (srvExp && now > srvExp) {
          signOut(false);
          return null;
        }
      } else if (s.exp && now > s.exp) {
        // لو الهاتف كان مغلقاً ولا يوجد اتصال بالشبكة بعد، نحتفظ بالجلسة مؤقتاً ولا نمسحها
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          return { ...s, ...resolveLocalRole(s.email, s) };
        }
        signOut(false);
        return null;
      }
      return { ...s, ...resolveLocalRole(s.email, s) };
    } catch (_) { return null; }
  }

  function saveServerSession(sessionToken, sessionExp, me = null) {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const cur = JSON.parse(raw);
      if (!cur || !cur.email) return null;
      const nextExp = Number(sessionExp || 0) || cur.sessionExp || cur.exp;
      const rolePatch = me ? {
        name: me.name || cur.name,
        picture: me.picture || cur.picture,
        isOwner: Boolean(me.isOwner),
        isAdmin: Boolean(me.canAccessAdmin),
        canAccessAdmin: Boolean(me.canAccessAdmin),
        roleLabel: me.roleLabel || (me.canAccessAdmin ? 'مشرف معتمد' : 'مستخدم'),
        permissions: Array.isArray(me.permissions) ? me.permissions : [],
        serverVerifiedRole: true
      } : {};
      const updated = {
        ...cur,
        ...(sessionToken ? { sessionToken, sessionExp: nextExp, exp: nextExp } : {}),
        ...rolePatch
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
      const roleChanged = Boolean(
        me && (
          cur.canAccessAdmin !== updated.canAccessAdmin ||
          cur.isOwner !== updated.isOwner ||
          cur.roleLabel !== updated.roleLabel ||
          cur.name !== updated.name ||
          cur.picture !== updated.picture ||
          !cur.serverVerifiedRole
        )
      );
      if (roleChanged) {
        window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: updated }));
      }
      return { ...updated, ...resolveLocalRole(updated.email, updated) };
    } catch (_) { return getSession(); }
  }

  function updateSessionRoleFromServer(me, sessionToken = '', sessionExp = 0) {
    const cur = getSession();
    if (!cur || !me) return cur;
    const nextExp = Number(sessionExp || 0) || cur.sessionExp || cur.exp;
    const updated = {
      ...cur,
      ...(sessionToken ? { sessionToken, sessionExp: nextExp, exp: nextExp } : {}),
      name: me.name || cur.name,
      picture: me.picture || cur.picture,
      isOwner: Boolean(me.isOwner),
      isAdmin: Boolean(me.canAccessAdmin),
      canAccessAdmin: Boolean(me.canAccessAdmin),
      roleLabel: me.roleLabel || (me.canAccessAdmin ? 'مشرف معتمد' : 'مستخدم'),
      permissions: Array.isArray(me.permissions) ? me.permissions : [],
      serverVerifiedRole: true
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(updated)); } catch (_) {}
    window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: updated }));
    return updated;
  }

  function saveGoogleSessionFromToken(idToken) {
    if (!idToken || typeof idToken !== 'string') return null;
    const payload = decodeJwtPayload(idToken);
    if (!payload || !payload.email || payload.email_verified === false) return null;
    const cfg = loadAuthConfig();
    if (cfg.googleClientId && payload.aud && payload.aud !== cfg.googleClientId) return null;
    const email = String(payload.email).trim().toLowerCase();
    let prev = null;
    try { prev = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (_) {}
    const sameEmailPrev = prev && prev.email === email ? prev : null;
    const keepServerSession = Boolean(
      sameEmailPrev?.sessionToken && Number(sameEmailPrev.sessionExp || 0) > Date.now()
    );
    const role = resolveLocalRole(email, sameEmailPrev);
    const idTokenExp = payload.exp ? payload.exp * 1000 : Date.now() + 3600 * 1000;
    const session = {
      email,
      name: payload.name || sameEmailPrev?.name || email.split('@')[0],
      picture: payload.picture || sameEmailPrev?.picture || '',
      sub: payload.sub || sameEmailPrev?.sub || '',
      idToken,
      idTokenExp,
      sessionToken: keepServerSession ? sameEmailPrev.sessionToken : '',
      sessionExp: keepServerSession ? sameEmailPrev.sessionExp : 0,
      verifiedByGoogle: true,
      serverVerifiedRole: Boolean(role.isOwner || sameEmailPrev?.serverVerifiedRole),
      exp: keepServerSession ? sameEmailPrev.sessionExp : idTokenExp,
      signedInAt: new Date().toISOString(),
      ...role
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (_) {}
    window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: session }));
    // استبدال رمز جوجل قصير المدة فوراً برمز جلسة خادم سِكّة الموقع لمدة ٣٠ يوماً
    setTimeout(() => {
      try { window.SekkaApi?.syncCurrentUserRole?.(); } catch (_) {}
    }, 0);
    return session;
  }

  function signOut(explicitUserAction = true) {
    try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    if (explicitUserAction !== false && window.google?.accounts?.id) {
      try { window.google.accounts.id.disableAutoSelect(); } catch (_) {}
    }
    window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: null }));
  }

  function handleGoogleOAuthCallback() {
    if (!location.hash) return null;
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.get('error')) {
      const err = params.get('error');
      history.replaceState(null, '', location.pathname + location.search);
      return { error: err };
    }
    const idToken = params.get('id_token');
    if (!idToken) return null;
    try {
      const payload = decodeJwtPayload(idToken);
      const expectedNonce = sessionStorage.getItem(NONCE_KEY);
      sessionStorage.removeItem(NONCE_KEY);
      if (expectedNonce && payload?.nonce && payload.nonce !== expectedNonce) {
        return { error: 'nonce_mismatch' };
      }
      const session = saveGoogleSessionFromToken(idToken);
      history.replaceState(null, '', location.pathname + location.search);

      const returnTarget = sessionStorage.getItem(RETURN_KEY);
      sessionStorage.removeItem(RETURN_KEY);
      if (session && returnTarget === 'admin' && !/\/admin(\.html)?\/?$/i.test(location.pathname)) {
        location.replace(getAdminPageUrl());
        return session;
      }
      return session;
    } catch (_) {
      return null;
    }
  }

  function startOfficialGoogleRedirect(returnTarget = 'home') {
    const cfg = loadAuthConfig();
    if (!cfg.googleClientId) return { ok: false, reason: 'NOT_CONFIGURED' };
    const redirectUri = getCanonicalRootUrl();
    if (!redirectUri) return { ok: false, reason: 'LOCAL_FILE_UNSUPPORTED' };
    const nonce = randomNonce();
    try {
      sessionStorage.setItem(NONCE_KEY, nonce);
      sessionStorage.setItem(RETURN_KEY, returnTarget);
    } catch (_) {}

    const params = new URLSearchParams({
      client_id: cfg.googleClientId,
      redirect_uri: redirectUri,
      response_type: 'id_token',
      scope: 'openid email profile',
      nonce,
      prompt: 'select_account'
    });
    location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    return { ok: true };
  }

  let gisInitializedFor = '';
  let gisListeners = [];

  function loadGisSdk() {
    return new Promise((resolve) => {
      if (window.google?.accounts?.id) return resolve(true);
      const existing = document.getElementById('google-gis-sdk');
      if (existing) {
        existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), { once: true });
        setTimeout(() => resolve(Boolean(window.google?.accounts?.id)), 2500);
        return;
      }
      const s = document.createElement('script');
      s.id = 'google-gis-sdk';
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => resolve(true);
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function mountOfficialGoogleButton(containerEl, onSignedIn, options = {}) {
    const cfg = loadAuthConfig();
    if (!cfg.googleClientId) return false;
    const ok = await loadGisSdk();
    if (!ok || !window.google?.accounts?.id) return false;

    if (onSignedIn && !gisListeners.includes(onSignedIn)) gisListeners.push(onSignedIn);

    if (gisInitializedFor !== cfg.googleClientId) {
      window.google.accounts.id.initialize({
        client_id: cfg.googleClientId,
        callback: (resp) => {
          const session = saveGoogleSessionFromToken(resp.credential);
          if (session) gisListeners.forEach(fn => { try { fn(session); } catch (_) {} });
        },
        auto_select: false,
        cancel_on_tap_outside: true,
        context: 'signin',
        itp_support: true
      });
      gisInitializedFor = cfg.googleClientId;
    }

    if (containerEl) {
      containerEl.innerHTML = '';
      const btnCfg = options.compact
        ? { type: 'icon', theme: 'outline', size: options.size || 'medium', shape: 'circle' }
        : {
            type: 'standard',
            theme: 'outline',
            size: options.size || 'large',
            shape: 'pill',
            text: 'continue_with',
            logo_alignment: 'center',
            locale: document.documentElement.lang === 'en' ? 'en' : 'ar',
            ...(options.width ? { width: options.width } : {})
          };
      window.google.accounts.id.renderButton(containerEl, btnCfg);
      const rendered = containerEl.childElementCount > 0 || containerEl.innerHTML.trim().length > 0;
      if (options.enableOneTap && !getSession()) {
        try { window.google.accounts.id.prompt(); } catch (_) {}
      }
      return rendered;
    }

    if (options.enableOneTap && !getSession()) {
      try { window.google.accounts.id.prompt(); } catch (_) {}
    }
    return true;
  }

  const GOOGLE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style="flex-shrink:0;">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
  </svg>`;

  return {
    sha256Hex,
    getCanonicalRootUrl,
    getAdminPageUrl,
    loadAuthConfig,
    saveAuthConfig,
    isOwnerEmail,
    getSession,
    saveServerSession,
    updateSessionRoleFromServer,
    signOut,
    handleGoogleOAuthCallback,
    startOfficialGoogleRedirect,
    mountOfficialGoogleButton,
    GOOGLE_ICON_SVG
  };
})();
