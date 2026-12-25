/* ============================================================================
   SEKKA UNIFIED PLATFORM — Safe Client-Side Supabase Auth & REST Adapter
   SECURITY GUARANTEE:
   - Accepts ONLY Project URL + public Publishable/Anon Key.
   - NEVER embeds or asks for `service_role` or Management API tokens in browser.
   - Uses standard Supabase Auth session JWT for authorized admin requests.
   ============================================================================ */

window.SekkaSupabaseClient = {
  CONFIG_KEY: 'sekka-supabase-config-v1',

  loadConfig() {
    try {
      const raw = localStorage.getItem(this.CONFIG_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      restaurants: {
        url: '',
        anonKey: '',
        projectRef: ''
      },
      delivery: {
        url: '',
        anonKey: '',
        projectRef: ''
      }
    };
  },

  saveConfig(cfg) {
    // Reject obvious secret keys defensively in the browser
    for (const key of ['restaurants', 'delivery']) {
      const k = (cfg[key]?.anonKey || '').trim();
      if (k.startsWith('sb_secret_') || k.includes('service_role')) {
        throw new Error('ممنوع وضع مفتاح service_role أو sb_secret_ داخل المتصفح! استخدم Publishable / Anon Key فقط.');
      }
    }
    localStorage.setItem(this.CONFIG_KEY, JSON.stringify(cfg));
  },

  async testConnection(target) {
    const cfg = this.loadConfig()[target];
    if (!cfg || !cfg.url || !cfg.anonKey) {
      return { ok: false, message: 'يرجى إدخال رابط المشروع ومفتاح anon / publishable العام أولاً.' };
    }
    const endpoint = target === 'restaurants'
      ? `${cfg.url.replace(/\/$/, '')}/rest/v1/platform_settings?select=id&limit=1`
      : `${cfg.url.replace(/\/$/, '')}/rest/v1/commission_settings?select=id&limit=1`;

    try {
      const res = await fetch(endpoint, {
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`
        }
      });
      if (res.ok || res.status === 401 || res.status === 403) {
        return {
          ok: res.ok,
          status: res.status,
          message: res.ok
            ? 'تم الاتصال بنجاح بواجهة Data API العامة!'
            : `تم الوصول للخادم (HTTP ${res.status}) — يرجى تسجيل الدخول بحساب Admin وتفعيل سياسات RLS للإدارة.`
        };
      }
      return { ok: false, status: res.status, message: `تعذّر الاستجابة المتوقعة (HTTP ${res.status}).` };
    } catch (err) {
      return { ok: false, message: `خطأ في الشبكة: ${err.message}` };
    }
  },

  async signInAdmin(target, email, password) {
    const cfg = this.loadConfig()[target];
    if (!cfg || !cfg.url || !cfg.anonKey) {
      throw new Error('احفظ رابط المشروع ومفتاح Anon العام أولاً قبل تسجيل الدخول.');
    }
    const url = `${cfg.url.replace(/\/$/, '')}/auth/v1/token?grant_type=password`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        apikey: cfg.anonKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error_description || data.msg || `فشل تسجيل الدخول (${res.status})`);
    }
    return { user: data.user, accessToken: data.access_token };
  },

  ADMIN_RLS_SNIPPET: `-- ملاحظة أمنية: استخدم raw_app_meta_data (لا يمكن للمستخدم تعديله) أو جدول أدوار محمي
-- لا تستخدم user_metadata في سياسات الصلاحيات أبداً!

-- مثال سياسة قراءة/إدارة لمدير المنصة على مشروع سِكّة للمطاعم:
CREATE OR REPLACE FUNCTION private.is_sekka_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
     WHERE p.id = (SELECT auth.uid())
       AND p.account_type = 'ADMIN'
  );
$$;

REVOKE ALL ON FUNCTION private.is_sekka_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_sekka_admin() TO authenticated;

CREATE POLICY admin_manage_platform_settings
  ON public.platform_settings FOR ALL TO authenticated
  USING ((SELECT private.is_sekka_admin()))
  WITH CHECK ((SELECT private.is_sekka_admin()));`
};
