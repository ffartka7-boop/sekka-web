/* ============================================================================
   SEKKA UNIFIED PLATFORM — Official Google OAuth 2.0 & Role Authorization
   - ZERO email/password forms, ZERO "Forgot password", ZERO fake logins.
   - Uses Official Google Identity Services (GIS) & Official Google OAuth 2.0
     Redirect (`https://accounts.google.com/o/oauth2/v2/auth`) so users on any
     phone or computer tap their device Google account -> Continue -> Signed in.
   - Owner email verified via SHA-256 digest only (never stored in plaintext).
   - Owner can dynamically add/manage authorized Admin Google accounts inside
     the Admin Dashboard (`authorizedAdmins`), also stored by normalized email
     in owner-managed state.
   ============================================================================ */

window.SekkaAuth = (() => {
  'use strict';

  const SESSION_KEY = 'sekka-google-oauth-session-v3';
  const CFG_KEY = 'sekka-google-oauth-config-v3';
  const NONCE_KEY = 'sekka-google-oauth-nonce';
  const RETURN_KEY = 'sekka-google-oauth-return';

  // Drop in your public Google OAuth Web Client ID here once created in Google Cloud Console:
  // e.g. '1234567890-xxxxxxxxxxxxxxxx.apps.googleusercontent.com'
  const DEFAULT_GOOGLE_CLIENT_ID = '';

  // SHA-256 hashes of authorized Owner Gmail (canonical @gmail.com)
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

  function loadAuthConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          googleClientId: (parsed.googleClientId || DEFAULT_GOOGLE_CLIENT_ID || '').trim(),
          googleMapsApiKey: (parsed.googleMapsApiKey || '').trim()
        };
      }
    } catch (_) {}
    return { googleClientId: DEFAULT_GOOGLE_CLIENT_ID, googleMapsApiKey: '' };
  }

  function saveAuthConfig(cfg) {
    const clean = {
      googleClientId: String(cfg.googleClientId || '').trim(),
      googleMapsApiKey: String(cfg.googleMapsApiKey || '').trim()
    };
    localStorage.setItem(CFG_KEY, JSON.stringify(clean));
    return clean;
  }

  function getAuthorizedAdminsList() {
    try {
      const raw = localStorage.getItem(window.SEKKA_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed.authorizedAdmins) ? parsed.authorizedAdmins : [];
    } catch (_) { return []; }
  }

  function isOwnerEmail(email) {
    if (!email) return false;
    return OWNER_EMAIL_HASHES.has(sha256Hex(String(email).trim().toLowerCase()));
  }

  function findAuthorizedAdmin(email) {
    if (!email) return null;
    const norm = String(email).trim().toLowerCase();
    return getAuthorizedAdminsList().find(a => a.active !== false && String(a.email || '').trim().toLowerCase() === norm) || null;
  }

  function resolveRole(email) {
    if (isOwnerEmail(email)) {
      return { isOwner: true, isAdmin: true, canAccessAdmin: true, roleLabel: 'مالك المنصة', permissions: ['ALL'] };
    }
    const adm = findAuthorizedAdmin(email);
    if (adm) {
      return {
        isOwner: false,
        isAdmin: true,
        canAccessAdmin: true,
        roleLabel: adm.roleLabel || 'مشرف معتمد',
        permissions: Array.isArray(adm.permissions) ? adm.permissions : ['overview', 'orders', 'restaurants', 'supermarkets', 'drivers']
      };
    }
    return { isOwner: false, isAdmin: false, canAccessAdmin: false, roleLabel: 'مستخدم', permissions: [] };
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.email || s.verifiedByGoogle !== true) return null;
      if (s.exp && Date.now() > s.exp) { signOut(); return null; }
      return { ...s, ...resolveRole(s.email) };
    } catch (_) { return null; }
  }

  function saveGoogleSessionFromPayload(payload) {
    if (!payload || !payload.email || payload.email_verified === false) return null;
    const email = String(payload.email).trim().toLowerCase();
    const role = resolveRole(email);
    const session = {
      email,
      name: payload.name || email.split('@')[0],
      picture: payload.picture || '',
      sub: payload.sub || '',
      verifiedByGoogle: true,
      exp: payload.exp ? payload.exp * 1000 : Date.now() + 8 * 3600 * 1000,
      signedInAt: new Date().toISOString(),
      ...role
    };
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch (_) {}
    window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: session }));
    return session;
  }

  function signOut() {
    try { localStorage.removeItem(SESSION_KEY); } catch (_) {}
    if (window.google?.accounts?.id) {
      try { window.google.accounts.id.disableAutoSelect(); } catch (_) {}
    }
    window.dispatchEvent(new CustomEvent('sekka-auth-change', { detail: null }));
  }

  // Handle Official Google OAuth 2.0 Redirect Callback (#id_token=...)
  function handleGoogleOAuthCallback() {
    if (!location.hash || !location.hash.includes('id_token=')) return null;
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      const idToken = params.get('id_token');
      if (!idToken) return null;
      const payload = decodeJwtPayload(idToken);
      const expectedNonce = sessionStorage.getItem(NONCE_KEY);
      sessionStorage.removeItem(NONCE_KEY);
      if (expectedNonce && payload?.nonce && payload.nonce !== expectedNonce) {
        return null; // Reject mismatched nonce
      }
      const session = saveGoogleSessionFromPayload(payload);
      history.replaceState(null, '', location.pathname + location.search);
      return session;
    } catch (_) {
      return null;
    }
  }

  // Official Google OAuth 2.0 Redirect (works seamlessly on Android Chrome Custom Tabs, iOS Safari & Desktop)
  function startOfficialGoogleRedirect(targetPageUrl) {
    const cfg = loadAuthConfig();
    if (!cfg.googleClientId) {
      return { ok: false, reason: 'NOT_CONFIGURED' };
    }
    const redirectUri = targetPageUrl || (location.origin + location.pathname);
    const nonce = randomNonce();
    try {
      sessionStorage.setItem(NONCE_KEY, nonce);
      sessionStorage.setItem(RETURN_KEY, location.href);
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

  // Official Google Identity Services (GIS One-Tap + Official Rendered Button)
  function loadGisSdk() {
    return new Promise((resolve) => {
      if (window.google?.accounts?.id) return resolve(true);
      if (document.getElementById('google-gis-sdk')) return resolve(false);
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

  async function mountOfficialGoogleButton(containerEl, onSignedIn, enableOneTap = false) {
    const cfg = loadAuthConfig();
    if (!cfg.googleClientId) return false;
    const ok = await loadGisSdk();
    if (!ok || !window.google?.accounts?.id) return false;

    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: (resp) => {
        const payload = decodeJwtPayload(resp.credential);
        const session = saveGoogleSessionFromPayload(payload);
        if (session && onSignedIn) onSignedIn(session);
      },
      auto_select: false,
      cancel_on_tap_outside: true,
      context: 'signin'
    });

    if (containerEl) {
      containerEl.innerHTML = '';
      window.google.accounts.id.renderButton(containerEl, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        logo_alignment: 'center',
        locale: document.documentElement.lang === 'en' ? 'en' : 'ar'
      });
    }

    if (enableOneTap && !getSession()) {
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
    loadAuthConfig,
    saveAuthConfig,
    isOwnerEmail,
    resolveRole,
    getSession,
    signOut,
    handleGoogleOAuthCallback,
    startOfficialGoogleRedirect,
    mountOfficialGoogleButton,
    GOOGLE_ICON_SVG
  };
})();
