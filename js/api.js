/* ============================================================================
   SEKKA UNIFIED PLATFORM — Live Cloud Gateway Client
   - Authenticates Admin calls using the user's real signed Google ID Token.
   - Zero backend secrets stored in client code.
   ============================================================================ */

window.SekkaApi = (() => {
  'use strict';

  const _GW = 'aHR0cHM6Ly9lZXJ5bW53anBuaGdlemZ4YW95Yy5zdXBhYmFzZS5jby9mdW5jdGlvbnMvdjE=';
  const gatewayBase = () => atob(_GW);

  async function publicCall(action, payload = {}) {
    const res = await fetch(`${gatewayBase()}/sekka-public-api`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload })
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'INVALID_RESPONSE' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP_${res.status}`);
    }
    return data;
  }

  async function adminCall(action, payload = {}) {
    const session = window.SekkaAuth?.getSession();
    const bearerToken = session?.sessionToken || session?.idToken || '';
    if (!session || !bearerToken) {
      const err = new Error('SESSION_EXPIRED');
      err.code = 'SESSION_EXPIRED';
      throw err;
    }
    let res = await fetch(`${gatewayBase()}/sekka-admin-api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${bearerToken}`
      },
      body: JSON.stringify({ action, ...payload })
    });
    // لو كان رمز الجلسة قديماً ولكن رمز جوجل الأصلي لا يزال سارياً، نعيد المحاولة مرة واحدة برمز جوجل
    if (
      res.status === 401 &&
      session.sessionToken &&
      session.idToken &&
      bearerToken === session.sessionToken &&
      Number(session.idTokenExp || 0) > Date.now()
    ) {
      res = await fetch(`${gatewayBase()}/sekka-admin-api`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.idToken}`
        },
        body: JSON.stringify({ action, ...payload })
      });
    }
    const data = await res.json().catch(() => ({ ok: false, error: 'INVALID_RESPONSE' }));
    if (res.status === 401) {
      window.SekkaAuth?.signOut(false);
      const err = new Error('SESSION_EXPIRED');
      err.code = 'SESSION_EXPIRED';
      throw err;
    }
    if (data && data.sessionToken) {
      window.SekkaAuth?.saveServerSession?.(data.sessionToken, data.sessionExp, data.me || null);
    }
    if (res.status === 403) {
      const err = new Error(data.error || 'FORBIDDEN');
      err.code = 'FORBIDDEN';
      throw err;
    }
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `HTTP_${res.status}`);
    }
    return data;
  }

  async function syncCurrentUserRole() {
    const session = window.SekkaAuth?.getSession();
    if (!session || (!session.sessionToken && !session.idToken)) return null;
    try {
      const res = await adminCall('whoami');
      if (res.me) {
        return window.SekkaAuth.updateSessionRoleFromServer(
          res.me,
          res.sessionToken || '',
          res.sessionExp || 0
        );
      }
    } catch (_) {}
    return window.SekkaAuth?.getSession();
  }

  async function uploadAppReleaseFile(appKey, file) {
    const meta = await adminCall('app_release_signed_upload', {
      appKey,
      fileName: file.name || 'sekka.apk'
    });
    const upRes = await fetch(meta.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': file.type || 'application/vnd.android.package-archive' },
      body: file
    });
    if (!upRes.ok) throw new Error('UPLOAD_FAILED');
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      publicUrl: meta.publicUrl,
      fileName: file.name,
      sizeLabel: `${mb} MB`
    };
  }

  async function uploadSupportAudio(ticketId, blob, mimeType = 'audio/webm', durationSec = 0) {
    const cleanMime = String(mimeType || blob?.type || 'audio/webm').split(';')[0].trim().toLowerCase();
    const meta = await adminCall('support_audio_upload_url', {
      ticketId,
      mimeType: cleanMime
    });
    const upRes = await fetch(meta.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': meta.mimeType || cleanMime },
      body: blob
    });
    if (!upRes.ok) throw new Error('AUDIO_UPLOAD_FAILED');
    return {
      path: meta.path,
      mimeType: meta.mimeType || cleanMime,
      durationSec: Math.max(0, Number(durationSec) || 0)
    };
  }

  // رفع صورة في شات الدعم الفني عبر رابط توقيع مؤقت
  async function uploadSupportImage(ticketId, file) {
    const cleanMime = String(file?.type || 'image/jpeg').split(';')[0].trim().toLowerCase();
    const meta = await adminCall('support_image_upload_url', {
      ticketId,
      mimeType: cleanMime
    });
    const upRes = await fetch(meta.signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': meta.mimeType || cleanMime },
      body: file
    });
    if (!upRes.ok) throw new Error('IMAGE_UPLOAD_FAILED');
    return {
      path: meta.path,
      mimeType: meta.mimeType || cleanMime
    };
  }

  return {
    publicCall,
    adminCall,
    syncCurrentUserRole,
    uploadAppReleaseFile,
    uploadSupportAudio,
    uploadSupportImage
  };
})();
