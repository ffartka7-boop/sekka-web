/* ============================================================================
   SEKKA UNIFIED PLATFORM — Google Sign-In & Owner Access Control Engine
   Supports:
   1) Real Google Identity Services (GIS — One Tap & device account chooser)
      when a public Google OAuth Web Client ID is configured.
   2) Real Supabase Auth Google OAuth when Supabase Google provider is enabled.
   3) Interactive Preview Google Sign-In modal (zero-friction testing before
      attaching a Google Cloud OAuth Client ID).

   PRIVACY & SECURITY:
   - Authorized owner email is verified via SHA-256 digest (not exposed raw in
     public DOM or static source).
   - True production write protection MUST ALSO be enforced in Supabase RLS
     using `auth.jwt() ->> 'email'` and `email_verified = true`.
   ============================================================================ */

window.SekkaAuth = (() => {
  'use strict';

  const SESSION_KEY = 'sekka-google-session-v2';
  const AUTH_CFG_KEY = 'sekka-google-auth-config-v2';

  // SHA-256 hashes of authorized owner Gmail (canonical @gmail.com + typed @gmil.com fallback)
  const OWNER_EMAIL_HASHES = new Set([
    'b524d9c16d5b243343f38fc0cc23ba5d56293a0dccd8a4ea37899a6615d96d18',
    '01e9c4bbbdb4b9b281dae3978deb431d71ba82391aa0f68882addb29a0929f02'
  ]);

  // Pure-JS SHA-256 fallback so verification works seamlessly on file:// AND https://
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
    } catch (_) {
      return null;
    }
  }

  function isOwnerEmail(email) {
    if (!email) return false;
    const norm = String(email).trim().toLowerCase();
    return OWNER_EMAIL_HASHES.has(sha256Hex(norm));
  }

  function loadAuthConfig() {
    try {
      const raw = localStorage.getItem(AUTH_CFG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      googleClientId: '', // e.g. 1234567890-xxxx.apps.googleusercontent.com
      useSupabaseGoogleOAuth: false
    };
  }

  function saveAuthConfig(cfg) {
    const clean = {
      googleClientId: String(cfg.googleClientId || '').trim(),
      useSupabaseGoogleOAuth: Boolean(cfg.useSupabaseGoogleOAuth)
    };
    localStorage.setItem(AUTH_CFG_KEY, JSON.stringify(clean));
    return clean;
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || !s.email) return null;
      s.isOwner = isOwnerEmail(s.email);
      return s;
    } catch (_) {
      return null;
    }
  }

  function setSession(user) {
    const email = String(user.email || '').trim().toLowerCase();
    const session = {
      email,
      name: user.name || email.split('@')[0],
      picture: user.picture || '',
      provider: user.provider || 'google',
      mode: user.mode || 'preview', // 'google_gis' | 'supabase_google' | 'preview'
      email_verified: user.email_verified !== false,
      isOwner: isOwnerEmail(email),
      signedInAt: new Date().toISOString()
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

  // Handle OAuth hash callback from Supabase Google OAuth if redirected back
  function checkSupabaseOAuthRedirect() {
    if (!location.hash || !location.hash.includes('access_token=')) return null;
    try {
      const params = new URLSearchParams(location.hash.slice(1));
      const token = params.get('access_token');
      if (!token) return null;
      const payload = decodeJwtPayload(token);
      if (payload?.email) {
        const s = setSession({
          email: payload.email,
          name: payload.user_metadata?.full_name || payload.user_metadata?.name || payload.email.split('@')[0],
          picture: payload.user_metadata?.avatar_url || payload.user_metadata?.picture || '',
          provider: 'google',
          mode: 'supabase_google',
          email_verified: true
        });
        history.replaceState(null, '', location.pathname + location.search);
        return s;
      }
    } catch (_) {}
    return null;
  }

  // Load Google Identity Services SDK dynamically when a Google Client ID is set
  let gisLoaded = false;
  function loadGisSdk() {
    return new Promise((resolve) => {
      if (window.google?.accounts?.id) { gisLoaded = true; return resolve(true); }
      if (document.getElementById('google-gis-sdk')) return resolve(false);
      const s = document.createElement('script');
      s.id = 'google-gis-sdk';
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => { gisLoaded = true; resolve(true); };
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
  }

  async function initRealGoogleButton(containerEl, onSuccess) {
    const cfg = loadAuthConfig();
    if (!cfg.googleClientId) return false;
    const loaded = await loadGisSdk();
    if (!loaded || !window.google?.accounts?.id) return false;

    window.google.accounts.id.initialize({
      client_id: cfg.googleClientId,
      callback: (resp) => {
        const p = decodeJwtPayload(resp.credential);
        if (!p || !p.email) return;
        const session = setSession({
          email: p.email,
          name: p.name || p.email.split('@')[0],
          picture: p.picture || '',
          provider: 'google',
          mode: 'google_gis',
          email_verified: Boolean(p.email_verified)
        });
        if (onSuccess) onSuccess(session);
      },
      auto_select: false,
      context: 'signin'
    });

    if (containerEl) {
      containerEl.innerHTML = '';
      window.google.accounts.id.renderButton(containerEl, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'continue_with',
        locale: document.documentElement.lang === 'en' ? 'en' : 'ar',
        width: 320
      });
    }
    return true;
  }

  function triggerSupabaseGoogleOAuth() {
    const sbCfg = window.SekkaSupabaseClient?.loadConfig?.();
    const url = sbCfg?.restaurants?.url?.replace(/\/$/, '');
    if (!url) return false;
    const redirectTo = encodeURIComponent(location.origin + location.pathname);
    location.href = `${url}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
    return true;
  }

  // Build Google Account Chooser native <dialog> for device preview & seamless testing
  function ensureGoogleModal() {
    let dlg = document.getElementById('sekka-google-signin-dialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'sekka-google-signin-dialog';
    dlg.setAttribute('aria-labelledby', 'gsignin-title');
    dlg.setAttribute('closedby', 'any');
    dlg.innerHTML = `
      <div class="dialog-head">
        <div style="display:flex;align-items:center;gap:0.65rem;">
          <svg width="24" height="24" viewBox="0 0 48 48" aria-hidden="true">
            <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
            <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
            <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
            <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
          </svg>
          <h1 id="gsignin-title">تسجيل الدخول باستخدام Google</h1>
        </div>
        <form method="dialog"><button class="icon-btn" value="close" aria-label="إغلاق">✕</button></form>
      </div>
      <div class="dialog-body" id="gsignin-body"></div>`;
    document.body.appendChild(dlg);
    return dlg;
  }

  async function openGoogleSignIn(options = {}) {
    const onSuccess = options.onSuccess || (() => {});
    const cfg = loadAuthConfig();

    // If Supabase Google OAuth is explicitly enabled, redirect straight to Google via Supabase
    if (cfg.useSupabaseGoogleOAuth && triggerSupabaseGoogleOAuth()) return;

    const dlg = ensureGoogleModal();
    const body = dlg.querySelector('#gsignin-body');

    if (cfg.googleClientId) {
      body.innerHTML = `
        <p style="font-size:0.9rem;color:var(--text-muted);">اختر حساب Google المسجّل على جهازك واضغط <strong>متابعة</strong> لتسجيل الدخول المباشر إلى سِكّة:</p>
        <div id="gis-real-btn-slot" style="display:flex;justify-content:center;padding-block:0.5rem;"></div>
        <p class="field-hint" style="text-align:center;">مربوط بـ Google Identity Services (OAuth 2.0)</p>`;
      dlg.showModal();
      const ok = await initRealGoogleButton(body.querySelector('#gis-real-btn-slot'), (session) => {
        dlg.close();
        onSuccess(session);
      });
      if (ok) return;
    }

    // Interactive Device Account Chooser (Preview Mode until Google OAuth Client ID is added)
    body.innerHTML = `
      <div style="display:grid;gap:0.95rem;">
        <div class="sandbox-notice" style="margin:0;font-size:0.8rem;">
          <span>اختر حساب Google للمتابعة — لتفعيل حسابات Google الحقيقية على الجهاز، أضف <code>Google Client ID</code> من إعدادات لوحة التحكم.</span>
        </div>

        <form id="g-manual-form" style="display:grid;gap:0.75rem;">
          <div class="field">
            <label for="g-email-input">البريد الإلكتروني لحساب Google</label>
            <input class="input" id="g-email-input" type="email" dir="ltr" required placeholder="yourname@gmail.com" autocomplete="email">
          </div>
          <div class="field">
            <label for="g-name-input">الاسم الظاهر (اختياري)</label>
            <input class="input" id="g-name-input" placeholder="مثال: محمد فرتكة">
          </div>
          <button type="submit" class="btn btn-primary" style="inline-size:100%;">
            <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#fff" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.5 17.7 9.5 24 9.5z"/></svg>
            متابعة بحساب Google
          </button>
        </form>

        <div style="border-block-start:1px solid var(--border-subtle);padding-block-start:0.85rem;display:grid;gap:0.55rem;">
          <span style="font-size:0.78rem;font-weight:800;color:var(--text-muted);">اختيار سريع للتجربة على هذا الجهاز:</span>
          <button type="button" class="google-account-row" id="g-quick-visitor">
            <span class="g-avatar visitor">ز</span>
            <span style="display:grid;text-align:start;line-height:1.3;">
              <strong>زائر سِكّة (حساب عادي)</strong>
              <small dir="ltr" style="color:var(--text-muted);">visitor.demo@gmail.com</small>
            </span>
            <span class="badge badge-neutral" style="margin-inline-start:auto;">زائر</span>
          </button>
        </div>
      </div>`;

    const finish = (email, name) => {
      const session = setSession({
        email,
        name: name || email.split('@')[0],
        provider: 'google',
        mode: 'preview',
        email_verified: true
      });
      dlg.close();
      onSuccess(session);
    };

    body.querySelector('#g-manual-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = body.querySelector('#g-email-input').value.trim();
      const name = body.querySelector('#g-name-input').value.trim();
      if (!email) return;
      finish(email, name);
    });

    body.querySelector('#g-quick-visitor').addEventListener('click', () => {
      finish('visitor.demo@gmail.com', 'أحمد زائر');
    });

    dlg.showModal();
  }

  // Expose Google icon SVG helper
  const GOOGLE_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true" style="flex-shrink:0;">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/>
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/>
  </svg>`;

  return {
    sha256Hex,
    isOwnerEmail,
    loadAuthConfig,
    saveAuthConfig,
    getSession,
    setSession,
    signOut,
    checkSupabaseOAuthRedirect,
    initRealGoogleButton,
    openGoogleSignIn,
    GOOGLE_ICON_SVG
  };
})();
