/* ============================================================================
   SEKKA UNIFIED PLATFORM — Owner & Authorized Admins Command Center (admin.html)
   - Official Google OAuth 2.0 Gate ONLY (zero email/password inputs)
   - Owner-Only Admins Management (`admins`)
   - Separate Organized Modules for: Restaurants, Supermarkets, Branches Linking,
     Independent Partner Document Review (with Lightbox), Delivery Couriers,
     Independent 7-Photo Courier Review (with Lightbox), Real Leaflet Interactive
     Polygon Zones Map + Independent App Controls, App Uploads/Releases, Website CMS,
     Notifications, Audit Trail, and Settings.
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  const fmtTime = (iso) => {
    try {
      const diff = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
      if (diff < 1) return 'الآن';
      if (diff < 60) return `منذ ${diff} د`;
      const h = Math.round(diff / 60);
      if (h < 24) return `منذ ${h} س`;
      return `منذ ${Math.round(h / 24)} ي`;
    } catch (_) { return ''; }
  };

  let state = loadState();
  let lang = localStorage.getItem('sekka-lang') || 'ar';
  let currentView = 'overview';
  let ordersSubMode = 'table';
  let ordersFilter = 'ALL';
  let globalSearch = '';
  let activeZonesMap = null;

  function loadState() {
    const seed = window.createSekkaSeedState();
    try {
      const raw = localStorage.getItem(window.SEKKA_STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          ...seed,
          ...p,
          appControls: { ...seed.appControls, ...(p.appControls || {}) },
          appReleases: {
            partnerApp: { ...seed.appReleases.partnerApp, ...(p.appReleases?.partnerApp || {}) },
            deliveryApp: { ...seed.appReleases.deliveryApp, ...(p.appReleases?.deliveryApp || {}) }
          },
          websiteConfig: {
            ...seed.websiteConfig,
            ...(p.websiteConfig || {}),
            sections: { ...seed.websiteConfig.sections, ...(p.websiteConfig?.sections || {}) }
          }
        };
      }
    } catch (_) {}
    return seed;
  }

  function saveState() {
    try { localStorage.setItem(window.SEKKA_STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
    updateBadges();
  }

  function logAudit(scope, action, target, note) {
    const s = window.SekkaAuth.getSession();
    state.auditLog.unshift({
      id: 'aud-' + Date.now(),
      actor: s ? `${s.name} (${s.roleLabel})` : 'النظام',
      scope, action, target, note,
      at: new Date().toISOString()
    });
  }

  function toast(msg, kind = 'default') {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind !== 'default' ? 'toast-' + kind : ''}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  function openLightbox(title, imgUrl) {
    document.getElementById('lightbox-title').textContent = title;
    document.getElementById('lightbox-body').innerHTML = `<img src="${esc(imgUrl)}" alt="${esc(title)}" class="lightbox-img">`;
    document.getElementById('lightbox-modal').showModal();
  }

  // --- Official Google OAuth Gate (ZERO email/password forms, ZERO bypass!) ---
  function evaluateAccessGate() {
    const gate = document.getElementById('owner-gate');
    const card = document.getElementById('owner-gate-card');
    const dash = document.getElementById('dashboard-view');
    const session = window.SekkaAuth.getSession();
    const authCfg = window.SekkaAuth.loadAuthConfig();

    if (session && session.canAccessAdmin) {
      gate.hidden = true;
      dash.hidden = false;
      // Show "إدارة المشرفين" ONLY to the Owner (never to delegated admins)
      const admBtn = document.getElementById('nav-admins-btn');
      if (admBtn) admBtn.hidden = !session.isOwner;
      renderOwnerSidebarCard(session);
      updateBadges();
      renderDashboard();
      return;
    }

    // Locked — clear dashboard DOM completely
    if (activeZonesMap) { activeZonesMap.destroy(); activeZonesMap = null; }
    dash.hidden = true;
    gate.hidden = false;
    document.getElementById('dash-content').innerHTML = '';

    const backHref = window.SekkaAuth.getCanonicalRootUrl() || 'index.html';

    if (!session) {
      if (authCfg.googleClientId) {
        // 100% Real Official Google Sign-In Gate (GIS One-Tap + Official accounts.google.com redirect!)
        card.innerHTML = `
          <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
          <span class="badge badge-purple">الدخول الرسمي بحساب Google</span>
          <h1>بوابة إدارة منظومة سِكّة</h1>
          <p>اضغط على زر Google الرسمي أدناه للمتابعة مباشرة بحساب Google الموجود على جهازك. الدخول مقتصر على المالك والمشرفين المعتمدين فقط.</p>
          <div id="gate-real-gis-slot" style="display:flex;justify-content:center;min-block-size:44px;"></div>
          <div class="gate-actions">
            <button type="button" class="btn-google btn-google-lg" id="gate-official-google-btn" style="inline-size:100%;">
              ${window.SekkaAuth.GOOGLE_ICON_SVG}
              <span>فتح صفحة تسجيل دخول Google الرسمية</span>
            </button>
            <div style="display:flex;gap:0.5rem;justify-content:center;flex-wrap:wrap;">
              <a href="${backHref}" class="btn btn-sm btn-outline">← العودة للموقع العام</a>
              <button type="button" class="btn btn-sm btn-ghost" id="gate-reset-cid-btn">تعديل Client ID</button>
            </div>
          </div>`;

        window.SekkaAuth.mountOfficialGoogleButton(
          card.querySelector('#gate-real-gis-slot'),
          () => evaluateAccessGate(),
          { size: 'large', enableOneTap: true }
        );
        card.querySelector('#gate-official-google-btn').addEventListener('click', () => {
          window.SekkaAuth.startOfficialGoogleRedirect('admin');
        });
        card.querySelector('#gate-reset-cid-btn').addEventListener('click', () => {
          window.SekkaAuth.saveAuthConfig({ googleClientId: '', googleMapsApiKey: authCfg.googleMapsApiKey });
          evaluateAccessGate();
        });
      } else {
        // First-time Owner Google OAuth Client ID setup — STILL requires real Google verification!
        const originUrl = location.origin && location.origin !== 'null' ? location.origin : 'https://your-site.workers.dev';
        const rootRedirect = window.SekkaAuth.getCanonicalRootUrl() || (originUrl + '/');
        card.innerHTML = `
          <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
          <span class="badge badge-orange">تفعيل تسجيل دخول Google الرسمي</span>
          <h1>ربط بوابة Google الرسمية</h1>
          <p>الصق <strong>Google OAuth Web Client ID</strong> الذي أنشأته في Google Cloud Console، ثم اضغط حفظ لتظهر لك نافذة الدخول الرسمية بحساب Google مباشرةً:</p>
          <form id="gate-setup-client-form" style="inline-size:100%;display:grid;gap:0.75rem;text-align:start;">
            <div class="field">
              <label for="gate-cid-input">Google OAuth Web Client ID</label>
              <input class="input" id="gate-cid-input" dir="ltr" required placeholder="1234567890-xxxxxxx.apps.googleusercontent.com">
              <span class="field-hint">تأكد من إضافة الرابطين التاليين في Google Cloud Console:<br>Authorized JavaScript origin: <code dir="ltr">${esc(originUrl)}</code><br>Authorized redirect URI: <code dir="ltr">${esc(rootRedirect)}</code></span>
            </div>
            <button type="submit" class="btn-google btn-google-lg" style="inline-size:100%;">
              ${window.SekkaAuth.GOOGLE_ICON_SVG}
              <span>حفظ وتفعيل زر Google الرسمي</span>
            </button>
          </form>
          <a href="${backHref}" class="btn btn-outline" style="inline-size:100%;">← العودة للموقع العام</a>`;

        card.querySelector('#gate-setup-client-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const cid = card.querySelector('#gate-cid-input').value.trim();
          if (!cid.includes('.apps.googleusercontent.com')) {
            toast('يرجى إدخال Google OAuth Web Client ID صحيح ينتهي بـ .apps.googleusercontent.com', 'error');
            return;
          }
          window.SekkaAuth.saveAuthConfig({ googleClientId: cid, googleMapsApiKey: authCfg.googleMapsApiKey });
          toast('تم تفعيل Google OAuth — اختر حسابك الآن من زر Google الرسمي', 'success');
          evaluateAccessGate();
        });
      }
    } else {
      // Signed in with a regular Google account NOT authorized by the Owner
      card.innerHTML = `
        <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
        <span class="badge badge-red">وصول غير مصرّح به</span>
        <h1>لا تملك صلاحية دخول هذه الصفحة</h1>
        <div class="gate-denied-box">
          <span>الحساب الحالي: <code dir="ltr">${esc(session.email)}</code></span>
          <small style="font-weight:600;">الدخول مقتصر فقط على مالك المنصة والمشرفين الذين يضيفهم المالك من الداخل.</small>
        </div>
        <div class="gate-actions">
          <button type="button" class="btn-google btn-google-lg" id="gate-switch-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>تبديل حساب Google</span>
          </button>
          <button type="button" class="btn btn-danger-soft" id="gate-signout-btn">تسجيل الخروج</button>
          <a href="${backHref}" class="btn btn-outline">← العودة للموقع العام</a>
        </div>`;

      card.querySelector('#gate-switch-btn').addEventListener('click', () => {
        window.SekkaAuth.signOut();
        window.SekkaAuth.startOfficialGoogleRedirect('admin');
      });
      card.querySelector('#gate-signout-btn').addEventListener('click', () => {
        window.SekkaAuth.signOut();
        toast('تم تسجيل الخروج');
      });
    }
  }

  function renderOwnerSidebarCard(session) {
    const el = document.getElementById('sidebar-owner-card');
    if (!el || !session) return;
    const init = esc((session.name || 'A').trim().charAt(0).toUpperCase());
    const avatar = session.picture
      ? `<span class="g-avatar"><img src="${esc(session.picture)}" alt=""></span>`
      : `<span class="g-avatar">${init}</span>`;
    el.innerHTML = `${avatar}<div style="min-inline-size:0;display:grid;">
      <strong style="font-size:0.8rem;color:var(--primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(session.name)}</strong>
      <small style="font-size:0.72rem;color:var(--text-muted);">${esc(session.roleLabel)}</small>
    </div>`;
  }

  // --- Helpers ---
  const getPartner = (id) => (state.partners || []).find(p => p.id === id);
  const getDriver = (id) => (state.drivers || []).find(d => d.id === id);
  const getZone = (id) => (state.zones || []).find(z => z.id === id);
  const statusBadge = (st) => { const m = window.SEKKA_ORDER_STATUS_META[st] || { labelAr: st, badge: 'badge-neutral' }; return `<span class="badge ${m.badge}">${esc(m.labelAr)}</span>`; };
  const verifBadge = (st) => { const m = window.SEKKA_VERIF_META[st] || { labelAr: st, badge: 'badge-neutral' }; return `<span class="badge ${m.badge}">${esc(m.labelAr)}</span>`; };

  function updateBadges() {
    const set = (id, n) => { const el = document.getElementById(id); if (el) el.textContent = n; };
    set('nav-badge-orders', (state.orders || []).filter(o => o.status === 'SEARCHING_FOR_DRIVER').length);
    set('nav-badge-partner-req', (state.partners || []).filter(p => p.verification_status !== 'APPROVED').length);
    set('nav-badge-driver-req', (state.drivers || []).filter(d => d.account_status === 'pending').length);
  }

  const exportCsv = (filename, headers, rows) => {
    const escC = (c) => `"${String(c ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers.map(escC).join(','), ...rows.map(r => r.map(escC).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
    toast(`تم تصدير ${filename}`, 'success');
  };

  // --- Theme & Language ---
  function getEffectiveTheme() {
    const meta = document.querySelector('meta[name="color-scheme"]').content;
    if (meta === 'light' || meta === 'dark') return meta;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  function setColorScheme(mode) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === 'system') { try { localStorage.removeItem('sekka-color-scheme'); } catch (_) {} meta.content = 'light dark'; }
    else { try { localStorage.setItem('sekka-color-scheme', mode); } catch (_) {} meta.content = mode; }
  }
  function toggleTheme() {
    const target = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    const sys = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    setColorScheme(target === sys ? 'system' : target);
    toast(target === 'dark' ? 'تم تفعيل الوضع الداكن' : 'تم تفعيل الوضع الفاتح');
    if (currentView === 'settings') renderDashboard();
  }
  function applyLang(next) {
    lang = next === 'en' ? 'en' : 'ar';
    localStorage.setItem('sekka-lang', lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const b = document.getElementById('dash-lang-btn');
    if (b) b.textContent = lang === 'ar' ? 'EN' : 'عربي';
  }

  // --- Navigation ---
  const VIEW_TITLES = {
    overview:           ['نظرة عامة وتشغيل التطبيقات', 'التحكم المباشر في تطبيق المطاعم والسوبر ماركت وتطبيق المناديب والموقع'],
    orders:             ['الطلبات والتتبع الحي', 'متابعة وتدقيق جميع طلبات المطاعم والسوبر ماركت لحظة بلحظة'],
    restaurants:        ['إدارة المطاعم', 'إدارة صور المطاعم، الفروع، المواقع، وحالة التشغيل'],
    supermarkets:       ['إدارة السوبر ماركت', 'إدارة متاجر السوبر ماركت، صورها، فروعها، ومناطق عملها'],
    branches:           ['الفروع والربط بينها', 'ربط عدة فروع لكل مطعم أو سوبر ماركت وتحديد مواقعها على الخريطة'],
    'partner-requests': ['مراجعة طلبات ومستندات الشركاء', 'معاينة وتكبير السجل التجاري والبطاقة الضريبية والرخصة والواجهة قبل القبول'],
    drivers:            ['إدارة مناديب التوصيل', 'متابعة المناديب المعتمدين، التوفر الحي، ومناطق التشغيل'],
    'driver-requests':  ['مراجعة طلبات وأوراق المناديب', 'معاينة الصورة الشخصية + البطاقة ورخصة القيادة والمركبة (وجه وظهر) بشكل مستقل'],
    zones:              ['الخريطة ومناطق التشغيل (Zones)', 'رسم الزونات مباشرة على الخريطة وتشغيل كل منطقة وتطبيق بشكل مستقل'],
    'app-releases':     ['رفع وتحميل التطبيقات', 'رفع إصدارات APK أو روابط المتجر وإظهار زر التنزيل في واجهة الموقع'],
    'website-cms':      ['إدارة الموقع العام (CMS)', 'تعديل نصوص الموقع، الإعلان، الصيانة، الأقسام، والأسئلة الشائعة'],
    notifications:      ['الإشعارات والتنبيهات', 'إرسال تنبيهات للشركاء (مطاعم وسوبر ماركت) والمناديب'],
    admins:             ['إدارة المشرفين (صلاحية المالك فقط)', 'إضافة حسابات Google الرسمية للمشرفين وتحديد من تظهر له لوحة التحكم'],
    audit:              ['سجل التدقيق والمتابعة', 'أرشيف كامل لكل عمليات القبول والرفض وتشغيل المناطق وتحديثات النظام'],
    settings:           ['إعدادات الربط والنظام', 'ضبط Google OAuth الرسمي والمظهر والنسخ الاحتياطي']
  };

  function navigateView(view) {
    const s = window.SekkaAuth.getSession();
    if (view === 'admins' && !s?.isOwner) {
      toast('إدارة المشرفين مخصّصة لمالك المنصة فقط', 'error');
      return;
    }
    if (activeZonesMap) { activeZonesMap.destroy(); activeZonesMap = null; }
    currentView = VIEW_TITLES[view] ? view : 'overview';
    document.querySelectorAll('#sidebar-nav .nav-item').forEach((btn) => {
      if (btn.dataset.view === currentView) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.getElementById('dashboard-view').classList.remove('sidebar-open');
    history.replaceState(null, '', `#${currentView}`);
    renderDashboard();
    window.scrollTo({ top: 0 });
  }

  function renderDashboard() {
    if (!window.SekkaAuth.getSession()?.canAccessAdmin) return;
    const [title, sub] = VIEW_TITLES[currentView] || VIEW_TITLES.overview;
    document.getElementById('dash-page-title').textContent = title;
    document.getElementById('dash-page-subtitle').textContent = sub;

    const root = document.getElementById('dash-content');
    let html = '';
    if (currentView === 'overview') html = viewOverview();
    else if (currentView === 'orders') html = viewOrders();
    else if (currentView === 'restaurants') html = viewPartners('restaurant');
    else if (currentView === 'supermarkets') html = viewPartners('supermarket');
    else if (currentView === 'branches') html = viewBranches();
    else if (currentView === 'partner-requests') html = viewPartnerRequests();
    else if (currentView === 'drivers') html = viewDrivers();
    else if (currentView === 'driver-requests') html = viewDriverRequests();
    else if (currentView === 'zones') html = viewZones();
    else if (currentView === 'app-releases') html = viewAppReleases();
    else if (currentView === 'website-cms') html = viewWebsiteCms();
    else if (currentView === 'notifications') html = viewNotifications();
    else if (currentView === 'admins') html = viewAdmins();
    else if (currentView === 'audit') html = viewAudit();
    else if (currentView === 'settings') html = viewSettings();

    root.innerHTML = html;
    bindViewEvents(root);
  }

  // ---- 1. Overview + Master App Control Switches ----
  function viewOverview() {
    const ac = state.appControls;
    const rests = state.partners.filter(p => p.type === 'restaurant' && p.is_active).length;
    const mkts = state.partners.filter(p => p.type === 'supermarket' && p.is_active).length;
    const onlineDrv = state.drivers.filter(d => d.availability_status !== 'offline' && d.account_status === 'approved').length;
    const activeZones = state.zones.filter(z => z.active).length;
    const pendingPartners = state.partners.filter(p => p.verification_status !== 'APPROVED');
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending');

    return `
      <!-- Master Operating Controls for BOTH Apps + Website -->
      <section class="master-switch-grid">
        <div class="master-switch-card">
          <div>
            <strong>تطبيق المطاعم والسوبر ماركت</strong>
            <div style="margin-top:0.25rem;">${ac.partnerAppEnabled ? '<span class="badge badge-green">يعمل الآن ●</span>' : '<span class="badge badge-red">متوقف مؤقتاً</span>'}</div>
          </div>
          <button type="button" class="btn btn-sm ${ac.partnerAppEnabled ? 'btn-danger-soft' : 'btn-success'}" data-master-toggle="partnerAppEnabled">
            ${ac.partnerAppEnabled ? 'إيقاف التطبيق' : 'تشغيل التطبيق'}
          </button>
        </div>
        <div class="master-switch-card">
          <div>
            <strong>تطبيق مناديب التوصيل</strong>
            <div style="margin-top:0.25rem;">${ac.deliveryAppEnabled ? '<span class="badge badge-green">يعمل الآن ●</span>' : '<span class="badge badge-red">متوقف مؤقتاً</span>'}</div>
          </div>
          <button type="button" class="btn btn-sm ${ac.deliveryAppEnabled ? 'btn-danger-soft' : 'btn-success'}" data-master-toggle="deliveryAppEnabled">
            ${ac.deliveryAppEnabled ? 'إيقاف التطبيق' : 'تشغيل التطبيق'}
          </button>
        </div>
        <div class="master-switch-card">
          <div>
            <strong>الموقع الويب العام</strong>
            <div style="margin-top:0.25rem;">${ac.websiteEnabled && !state.websiteConfig.maintenanceMode ? '<span class="badge badge-green">مفتوح للزائرين ●</span>' : '<span class="badge badge-amber">وضع الصيانة</span>'}</div>
          </div>
          <button type="button" class="btn btn-sm ${ac.websiteEnabled && !state.websiteConfig.maintenanceMode ? 'btn-outline' : 'btn-primary'}" data-master-toggle="websiteEnabled">
            ${ac.websiteEnabled && !state.websiteConfig.maintenanceMode ? 'تفعيل الصيانة' : 'فتح الموقع'}
          </button>
        </div>
      </section>

      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">المطاعم النشطة</span><span class="kpi-icon">🍽</span></div>
          <div class="kpi-value">${rests}</div>
          <div class="kpi-sub">مع فروع مرتبطة على الخريطة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">السوبر ماركت النشطة</span><span class="kpi-icon green">🛒</span></div>
          <div class="kpi-value">${mkts}</div>
          <div class="kpi-sub">متاجر وبقالة يومية</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">المناديب المتصلون</span><span class="kpi-icon orange">🛵</span></div>
          <div class="kpi-value">${onlineDrv} <small style="font-size:0.85rem;color:var(--text-muted);">/ ${state.drivers.filter(d => d.account_status === 'approved').length}</small></div>
          <div class="kpi-sub">${pendingDrivers.length} طلبات بانتظار المراجعة</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">مناطق التشغيل (Zones)</span><span class="kpi-icon blue">🗺</span></div>
          <div class="kpi-value">${activeZones} <small style="font-size:0.85rem;color:var(--text-muted);">/ ${state.zones.length}</small></div>
          <div class="kpi-sub">كل منطقة تعمل بشكل مستقل</div>
        </div>
      </section>

      <section class="grid-asymmetric">
        <div class="panel">
          <div class="panel-head"><h2>حركة الطلبات الأسبوعية</h2><span class="badge badge-orange">الذروة: الجمعة 124</span></div>
          <div class="panel-body"><div class="chart-box" id="chart-weekly"></div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>توزيع حالات الطلبات</h2></div>
          <div class="panel-body" id="chart-donut"></div>
        </div>
      </section>

      <section class="grid-2">
        <div class="panel">
          <div class="panel-head">
            <h2>طلبات مطاعم وسوبر ماركت للمراجعة (${pendingPartners.length})</h2>
            <button type="button" class="btn btn-xs btn-primary" data-jump="partner-requests">فتح المراجعة</button>
          </div>
          <div class="panel-body"><div class="queue-list">
            ${pendingPartners.map(p => `<div class="queue-item">
              <div style="display:flex;align-items:center;gap:0.65rem;">
                <img src="${esc(p.logo_url)}" alt="" class="partner-thumb">
                <div class="cell-stack"><strong>${esc(p.name_ar)}</strong><small>${p.type === 'supermarket' ? 'سوبر ماركت' : 'مطعم'} • ${esc(p.owner_name)}</small></div>
              </div>
              <button type="button" class="btn btn-xs btn-primary" data-jump="partner-requests">فحص الصور</button>
            </div>`).join('')}
            ${!pendingPartners.length ? '<div class="empty-state">لا توجد طلبات شركاء معلّقة.</div>' : ''}
          </div></div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>طلبات مناديب للمراجعة (${pendingDrivers.length})</h2>
            <button type="button" class="btn btn-xs btn-orange" data-jump="driver-requests">فحص الأوراق</button>
          </div>
          <div class="panel-body"><div class="queue-list">
            ${pendingDrivers.map(d => `<div class="queue-item">
              <div class="cell-stack"><strong>${esc(d.full_name)}</strong><small>${esc(d.vehicle_type)} — ${esc(d.vehicle_plate)} (7 صور مرفقة)</small></div>
              <button type="button" class="btn btn-xs btn-orange" data-jump="driver-requests">مراجعة</button>
            </div>`).join('')}
            ${!pendingDrivers.length ? '<div class="empty-state">لا توجد طلبات مناديب معلّقة.</div>' : ''}
          </div></div>
        </div>
      </section>`;
  }

  // ---- 2. Orders ----
  function viewOrders() {
    const q = globalSearch.trim().toLowerCase();
    const rows = state.orders.filter(o => {
      if (ordersFilter !== 'ALL' && o.status !== ordersFilter) return false;
      if (!q) return true;
      const pName = getPartner(o.partner_id)?.name_ar || '';
      const dName = getDriver(o.assigned_driver_id)?.full_name || '';
      return `#${o.order_number} ${o.customer_name} ${pName} ${dName}`.toLowerCase().includes(q);
    });

    const tableHtml = `<div class="table-scroll"><table class="data-table">
      <thead><tr><th>رقم الطلب</th><th>المطعم / السوبر ماركت</th><th>العميل</th><th>المنطقة</th><th>المندوب</th><th>الحالة</th><th>إجراء</th></tr></thead>
      <tbody>${rows.map(o => {
        const p = getPartner(o.partner_id);
        const d = getDriver(o.assigned_driver_id);
        const z = getZone(o.zone_id);
        return `<tr>
          <td class="num"><strong>#${o.order_number}</strong><br><small style="color:var(--text-muted);">${fmtTime(o.created_at)}</small></td>
          <td><div class="cell-stack"><strong>${esc(p?.name_ar)}</strong><small>${p?.type === 'supermarket' ? 'سوبر ماركت' : 'مطعم'}</small></div></td>
          <td><div class="cell-stack"><strong>${esc(o.customer_name)}</strong><small>${esc(o.customer_address)}</small></div></td>
          <td><span class="badge badge-neutral">${esc(z?.name || 'غير محددة')}</span></td>
          <td>${d ? `<strong>${esc(d.full_name)}</strong>` : '<span class="badge badge-orange">غير مسند</span>'}</td>
          <td>${statusBadge(o.status)}</td>
          <td><button type="button" class="btn btn-xs btn-primary" data-open-order="${o.id}">متابعة</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;

    const kanbanCols = [
      { key: 'available', title: 'بانتظار مندوب', badge: 'badge-orange' },
      { key: 'active', title: 'قيد الاستلام', badge: 'badge-blue' },
      { key: 'onway', title: 'في الطريق', badge: 'badge-purple' },
      { key: 'done', title: 'تم التسليم / ملغي', badge: 'badge-green' }
    ];
    const kanbanHtml = `<div class="panel-body"><div class="kanban-grid">${kanbanCols.map(c => {
      const items = rows.filter(o => (window.SEKKA_ORDER_STATUS_META[o.status]?.kanban || 'available') === c.key);
      return `<div class="kanban-col"><div class="kanban-col-head"><span>${c.title}</span><span class="badge ${c.badge}">${items.length}</span></div>
        ${items.map(o => `<div class="order-mini-card" data-open-order="${o.id}">
          <strong class="num">#${o.order_number}</strong>
          <div style="font-size:0.85rem;font-weight:700;">${esc(getPartner(o.partner_id)?.name_ar)}</div>
          <small style="color:var(--text-muted);">${esc(o.customer_name)} • ${o.distance_km} كم</small>
          ${statusBadge(o.status)}
        </div>`).join('')}</div>`;
    }).join('')}</div></div>`;

    return `<div class="panel">
      <div class="panel-head">
        <div class="toolbar">
          <div class="segmented">
            <button type="button" data-omode="table" aria-pressed="${ordersSubMode === 'table'}">جدول</button>
            <button type="button" data-omode="kanban" aria-pressed="${ordersSubMode === 'kanban'}">لوحة توزيع</button>
          </div>
          <select class="select" id="orders-status-filter" style="inline-size:auto;min-block-size:2.2rem;">
            <option value="ALL" ${ordersFilter === 'ALL' ? 'selected' : ''}>كل الحالات</option>
            ${Object.entries(window.SEKKA_ORDER_STATUS_META).map(([k, m]) => `<option value="${k}" ${ordersFilter === k ? 'selected' : ''}>${m.labelAr}</option>`).join('')}
          </select>
        </div>
        <button type="button" class="btn btn-sm btn-outline" id="export-orders-csv">تصدير CSV</button>
      </div>
      ${ordersSubMode === 'table' ? tableHtml : kanbanHtml}
    </div>`;
  }

  // ---- 3 & 4. Restaurants OR Supermarkets (Cleanly Separated Categories!) ----
  function viewPartners(partnerType) {
    const isMarket = partnerType === 'supermarket';
    const q = globalSearch.trim().toLowerCase();
    const list = state.partners.filter(p => p.type === partnerType && (!q || `${p.name_ar} ${p.category_ar} ${p.owner_name}`.toLowerCase().includes(q)));

    return `<div class="panel">
      <div class="panel-head">
        <h2>${isMarket ? 'قائمة السوبر ماركت المعتمدة والمسجّلة' : 'قائمة المطاعم المعتمدة والمسجّلة'} (${list.length})</h2>
        <button type="button" class="btn btn-sm btn-primary" data-jump="branches">إدارة الفروع والربط</button>
      </div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>${isMarket ? 'السوبر ماركت والصورة' : 'المطعم والصورة'}</th><th>المسؤول والهاتف</th><th>الفروع المرتبطة</th><th>الحالة</th><th>التشغيل</th><th>إجراءات</th></tr></thead>
        <tbody>${list.map(p => `<tr>
          <td>
            <div style="display:flex;align-items:center;gap:0.7rem;">
              <img src="${esc(p.logo_url)}" alt="${esc(p.name_ar)}" class="partner-thumb" data-zoom-img="${esc(p.logo_url)}" data-zoom-title="${esc(p.name_ar)}" style="cursor:zoom-in;">
              <div class="cell-stack"><strong>${esc(p.name_ar)}</strong><small>${esc(p.category_ar)}</small></div>
            </div>
          </td>
          <td><div class="cell-stack"><span>${esc(p.owner_name)}</span><small class="num" dir="ltr">${esc(p.phone)}</small></div></td>
          <td class="num"><strong>${p.branches.length}</strong> فروع (${p.branches.filter(b => b.is_active).length} نشط)</td>
          <td>${verifBadge(p.verification_status)}</td>
          <td>${p.is_active ? '<span class="badge badge-green">يعمل</span>' : '<span class="badge badge-neutral">متوقف</span>'}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-xs btn-primary" data-edit-partner="${p.id}">الصور والتفاصيل</button>
            <button type="button" class="btn btn-xs btn-outline" data-toggle-partner="${p.id}">${p.is_active ? 'إيقاف' : 'تفعيل'}</button>
          </div></td>
        </tr>`).join('')}</tbody>
      </table>
      ${!list.length ? '<div class="empty-state">لا توجد جهات مسجلة في هذا التصنيف حالياً.</div>' : ''}
      </div>
    </div>`;
  }

  // ---- 5. Branches & Linking Under Parent Brands ----
  function viewBranches() {
    const allRows = [];
    state.partners.forEach(p => {
      (p.branches || []).forEach(b => allRows.push({ partner: p, branch: b }));
    });
    return `
      <section class="panel">
        <div class="panel-head">
          <h2>ربط فرع جديد بمطعم أو سوبر ماركت</h2>
        </div>
        <form class="panel-body" id="add-branch-form" style="display:grid;gap:0.9rem;">
          <div class="form-grid-2">
            <div class="field">
              <label for="nb-partner">العلامة التجارية (المطعم / السوبر ماركت)</label>
              <select class="select" id="nb-partner" required>
                ${state.partners.map(p => `<option value="${p.id}">${esc(p.name_ar)} (${p.type === 'supermarket' ? 'سوبر ماركت' : 'مطعم'})</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label for="nb-zone">منطقة التشغيل (Zone)</label>
              <select class="select" id="nb-zone" required>
                ${state.zones.map(z => `<option value="${z.id}">${esc(z.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field"><label for="nb-name">اسم الفرع</label><input class="input" id="nb-name" required placeholder="مثال: فرع التجمع الخامس"></div>
            <div class="field"><label for="nb-phone">هاتف الفرع</label><input class="input" id="nb-phone" dir="ltr" required placeholder="02-2xxx-xxxx"></div>
            <div class="field"><label for="nb-addr">العنوان</label><input class="input" id="nb-addr" required placeholder="الشارع والمنطقة"></div>
            <div class="field"><label for="nb-hours">ساعات العمل</label><input class="input" id="nb-hours" value="10 ص – 2 ص"></div>
          </div>
          <div class="form-grid-2">
            <div class="field"><label for="nb-lat">خط العرض (Latitude)</label><input class="input num" dir="ltr" id="nb-lat" value="30.0720" required></div>
            <div class="field"><label for="nb-lng">خط الطول (Longitude)</label><input class="input num" dir="ltr" id="nb-lng" value="31.3410" required></div>
          </div>
          <div><button type="submit" class="btn btn-sm btn-primary">+ إضافة وربط الفرع الآن</button></div>
        </form>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>جميع الفروع المرتبطة (${allRows.length})</h2></div>
        <div class="table-scroll"><table class="data-table">
          <thead><tr><th>العلامة التجارية</th><th>الفرع والعنوان</th><th>المنطقة (Zone)</th><th>الإحداثيات</th><th>الحالة</th><th>إجراء</th></tr></thead>
          <tbody>${allRows.map(({ partner: p, branch: b }) => `<tr>
            <td><div class="cell-stack"><strong>${esc(p.name_ar)}</strong><small>${p.type === 'supermarket' ? 'سوبر ماركت' : 'مطعم'}</small></div></td>
            <td><div class="cell-stack"><strong>${esc(b.name_ar)}</strong><small>${esc(b.address_ar)} • ${esc(b.hours)}</small></div></td>
            <td><span class="badge badge-purple">${esc(getZone(b.zone_id)?.name || 'غير مربوط')}</span></td>
            <td class="num" dir="ltr" style="font-size:0.78rem;">${b.lat}, ${b.lng}</td>
            <td>${b.is_active ? '<span class="badge badge-green">مفعّل</span>' : '<span class="badge badge-neutral">مغلق</span>'}</td>
            <td><button type="button" class="btn btn-xs btn-outline" data-toggle-branch="${p.id}|${b.id}">${b.is_active ? 'إغلاق' : 'تفعيل'}</button></td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>`;
  }

  // ---- 6. Independent Partner Document Review (Restaurants & Supermarkets) ----
  function viewPartnerRequests() {
    const items = state.partners;
    return items.map(p => {
      const docs = p.documents || {};
      return `<section class="panel">
        <div class="panel-head">
          <div style="display:flex;align-items:center;gap:0.75rem;">
            <img src="${esc(p.logo_url)}" alt="" class="partner-thumb">
            <div class="cell-stack">
              <h2>${esc(p.name_ar)} <span class="badge ${p.type === 'supermarket' ? 'badge-green' : 'badge-purple'}">${p.type === 'supermarket' ? 'سوبر ماركت' : 'مطعم'}</span></h2>
              <small>المسؤول: ${esc(p.owner_name)} • <span dir="ltr">${esc(p.phone)}</span> • ${p.branches?.[0]?.address_ar || ''}</small>
            </div>
          </div>
          <div class="row-actions">
            ${verifBadge(p.verification_status)}
            <button type="button" class="btn btn-xs btn-success" data-partner-decision="${p.id}|APPROVED">قبول وتفعيل</button>
            <button type="button" class="btn btn-xs btn-outline" data-partner-decision="${p.id}|NEEDS_CORRECTION">طلب تعديل</button>
            <button type="button" class="btn btn-xs btn-danger-soft" data-partner-decision="${p.id}|REJECTED">رفض</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="doc-photo-grid">
            ${Object.entries(window.SEKKA_PARTNER_DOC_LABELS).map(([k, label]) => {
              const d = docs[k] || { status: 'UPLOADED_PENDING_REVIEW', url: window.makeSampleDocSvg(label, p.name_ar) };
              return `<div class="doc-photo-card">
                <img src="${esc(d.url)}" alt="${esc(label)}" data-zoom-img="${esc(d.url)}" data-zoom-title="${esc(p.name_ar)} — ${esc(label)}">
                <div class="doc-photo-meta">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;">
                    <strong style="font-size:0.8rem;">${esc(label)}</strong>
                    ${verifBadge(d.status)}
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-xs btn-success" data-pdoc="${p.id}|${k}|APPROVED">قبول</button>
                    <button type="button" class="btn btn-xs btn-danger-soft" data-pdoc="${p.id}|${k}|REJECTED">رفض</button>
                  </div>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      </section>`;
    }).join('');
  }

  // ---- 7. Delivery Couriers Management ----
  function viewDrivers() {
    const q = globalSearch.trim().toLowerCase();
    const list = state.drivers.filter(d => !q || `${d.full_name} ${d.phone} ${d.vehicle_plate}`.toLowerCase().includes(q));
    return `<div class="panel">
      <div class="panel-head">
        <h2>إدارة مناديب التوصيل (${list.length})</h2>
        <button type="button" class="btn btn-sm btn-orange" data-jump="driver-requests">مراجعة أوراق المناديب</button>
      </div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>المندوب</th><th>المركبة واللوحة</th><th>المنطقة (Zone)</th><th>التوفر</th><th>الاعتماد</th><th>إجراءات</th></tr></thead>
        <tbody>${list.map(d => `<tr>
          <td>
            <div style="display:flex;align-items:center;gap:0.65rem;">
              <img src="${esc(d.documents?.personal_photo?.url || '')}" alt="" class="partner-thumb" data-zoom-img="${esc(d.documents?.personal_photo?.url || '')}" data-zoom-title="${esc(d.full_name)}" style="cursor:zoom-in;">
              <div class="cell-stack"><strong>${esc(d.full_name)}</strong><small class="num" dir="ltr">${esc(d.phone)}</small></div>
            </div>
          </td>
          <td><div class="cell-stack"><span>${esc(d.vehicle_type)} — ${esc(d.vehicle_model)}</span><small>${esc(d.vehicle_plate)}</small></div></td>
          <td><span class="badge badge-purple">${esc(getZone(d.zone_id)?.name || 'غير محدد')}</span></td>
          <td>${d.availability_status === 'online' ? '<span class="badge badge-green">متصل</span>' : d.availability_status === 'busy' ? '<span class="badge badge-orange">في توصيل</span>' : '<span class="badge badge-neutral">غير متصل</span>'}</td>
          <td>${verifBadge(d.account_status)}</td>
          <td><div class="row-actions">
            ${d.account_status !== 'approved'
              ? `<button type="button" class="btn btn-xs btn-success" data-driver-decision="${d.id}|approved">اعتماد</button>`
              : `<button type="button" class="btn btn-xs btn-outline" data-drv-toggle="${d.id}">${d.availability_status === 'offline' ? 'تفعيل متصل' : 'فصل'}</button>
                 <button type="button" class="btn btn-xs btn-danger-soft" data-driver-decision="${d.id}|suspended">إيقاف</button>`}
          </div></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  }

  // ---- 8. Independent 7-Photo Courier Document Review ----
  function viewDriverRequests() {
    return state.drivers.map(d => {
      const docs = d.documents || {};
      return `<section class="panel">
        <div class="panel-head">
          <div class="cell-stack">
            <h2>${esc(d.full_name)} — <small style="font-weight:700;color:var(--text-muted);">${esc(d.vehicle_type)} (${esc(d.vehicle_plate)})</small></h2>
            <small>الهاتف: <span dir="ltr">${esc(d.phone)}</span> • المنطقة: ${esc(getZone(d.zone_id)?.name || 'غير محددة')}</small>
          </div>
          <div class="row-actions">
            ${verifBadge(d.account_status)}
            <button type="button" class="btn btn-xs btn-success" data-driver-decision="${d.id}|approved">اعتماد وتفعيل المندوب</button>
            <button type="button" class="btn btn-xs btn-danger-soft" data-driver-decision="${d.id}|rejected">رفض الطلب</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="doc-photo-grid">
            ${Object.entries(window.SEKKA_DRIVER_DOC_LABELS).map(([k, label]) => {
              const doc = docs[k] || { status: 'pending', url: window.makeSampleDocSvg(label, d.full_name, '#F47A26') };
              return `<div class="doc-photo-card">
                <img src="${esc(doc.url)}" alt="${esc(label)}" data-zoom-img="${esc(doc.url)}" data-zoom-title="${esc(d.full_name)} — ${esc(label)}">
                <div class="doc-photo-meta">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.35rem;">
                    <strong style="font-size:0.78rem;">${esc(label)}</strong>
                    ${verifBadge(doc.status)}
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-xs btn-success" data-ddoc="${d.id}|${k}|verified">توثيق</button>
                    <button type="button" class="btn btn-xs btn-danger-soft" data-ddoc="${d.id}|${k}|rejected">رفض</button>
                  </div>
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>
      </section>`;
    }).join('');
  }

  // ---- 9. Interactive Leaflet Polygon Zones Map & Independent Region Controls ----
  function viewZones() {
    return `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>خريطة التشغيل ورسم الزونات (Polygon Zones)</h2>
            <small style="color:var(--text-muted);">اضغط «رسم منطقة جديدة» ثم انقر نقاط الحدود على الخريطة الحقيقية لحفظ منطقة تشغيل مستقلة.</small>
          </div>
          <div class="toolbar">
            <button type="button" class="btn btn-sm btn-orange" id="start-draw-zone-btn">+ رسم منطقة جديدة على الخريطة</button>
            <button type="button" class="btn btn-sm btn-outline" id="undo-draw-point-btn" hidden>تراجع عن آخر نقطة</button>
            <button type="button" class="btn btn-sm btn-danger-soft" id="cancel-draw-zone-btn" hidden>إلغاء الرسم</button>
          </div>
        </div>
        <div class="panel-body" style="display:grid;gap:1rem;">
          <!-- New Zone Save Bar (shown while drawing polygon) -->
          <form id="save-zone-form" class="detail-kv" style="display:none;background:var(--primary-soft);gap:0.75rem;">
            <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.5rem;">
              <strong style="color:var(--primary);">وضع الرسم نشط: انقر 3 نقاط أو أكثر على الخريطة لتكوين حدود المنطقة</strong>
              <span class="badge badge-orange num" id="draw-points-badge">0 نقاط</span>
            </div>
            <div class="form-grid-2" style="margin-top:0.5rem;">
              <div class="field"><label for="nz-name">اسم المنطقة الجديدة</label><input class="input" id="nz-name" required placeholder="مثال: منطقة التجمع الخامس"></div>
              <div class="field"><label for="nz-city">المدينة / المحافظة</label><input class="input" id="nz-city" value="القاهرة" required></div>
              <div class="field"><label for="nz-color">لون الزون على الخريطة</label><input class="input" type="color" id="nz-color" value="#673B91" style="padding:0.2rem;"></div>
              <div class="field"><label for="nz-max">الحد الأقصى للمناديب</label><input class="input num" type="number" id="nz-max" value="30" min="1"></div>
            </div>
            <div style="margin-top:0.5rem;display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-sm btn-primary" id="save-zone-submit">حفظ المنطقة وتشغيلها</button>
            </div>
          </form>

          <div class="live-map-layout">
            <div>
              <div id="admin-zones-map" class="leaflet-zone-frame"></div>
              <div style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-top:0.65rem;">
                <span class="badge badge-purple">م = مطعم</span>
                <span class="badge badge-green">س = سوبر ماركت</span>
                <span class="badge badge-blue">د = مندوب متاح</span>
                <span class="badge badge-orange">د = مندوب في توصيل</span>
              </div>
            </div>

            <div style="display:grid;gap:0.85rem;align-content:start;">
              <h3 style="font-size:0.95rem;">مناطق التشغيل المستقلة (${state.zones.length})</h3>
              ${state.zones.map(z => {
                const area = window.SekkaMap.computePolygonAreaKm2(z.polygon).toFixed(2);
                const brCount = state.partners.reduce((s, p) => s + p.branches.filter(b => b.zone_id === z.id).length, 0);
                const drCount = state.drivers.filter(d => d.zone_id === z.id && d.account_status === 'approved').length;
                return `<div class="zone-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
                    <div style="display:flex;align-items:center;gap:0.5rem;">
                      <span class="zone-swatch" style="background:${esc(z.color)};"></span>
                      <strong>${esc(z.name)}</strong>
                    </div>
                    ${z.active ? '<span class="badge badge-green">تعمل</span>' : '<span class="badge badge-neutral">متوقفة</span>'}
                  </div>
                  <small style="color:var(--text-muted);">${esc(z.city)} • مساحة ~ <span class="num">${area}</span> كم² • ${brCount} فروع • ${drCount} مناديب</small>
                  <div style="display:grid;gap:0.35rem;font-size:0.8rem;">
                    <label style="display:flex;justify-content:space-between;align-items:center;">
                      <span>تشغيل المنطقة بالكامل</span>
                      <input type="checkbox" data-zone-toggle="${z.id}|active" ${z.active ? 'checked' : ''}>
                    </label>
                    <label style="display:flex;justify-content:space-between;align-items:center;">
                      <span>تطبيق المطاعم والسوبر ماركت بالمنطقة</span>
                      <input type="checkbox" data-zone-toggle="${z.id}|partnerAppActive" ${z.partnerAppActive ? 'checked' : ''}>
                    </label>
                    <label style="display:flex;justify-content:space-between;align-items:center;">
                      <span>تطبيق المناديب بالمنطقة</span>
                      <input type="checkbox" data-zone-toggle="${z.id}|deliveryAppActive" ${z.deliveryAppActive ? 'checked' : ''}>
                    </label>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-xs btn-outline" data-focus-zone="${z.id}">عرض على الخريطة</button>
                    <button type="button" class="btn btn-xs btn-danger-soft" data-delete-zone="${z.id}">حذف</button>
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>
        </div>
      </section>`;
  }

  // ---- 10. App Releases & APK Upload Center (Publishes Download Buttons to Public Site!) ----
  function viewAppReleases() {
    const pApp = state.appReleases.partnerApp;
    const dApp = state.appReleases.deliveryApp;
    const renderReleaseCard = (key, title, app, btnClass) => `
      <section class="panel">
        <div class="panel-head">
          <h2>${title}</h2>
          <span class="badge ${app.published ? 'badge-green' : 'badge-neutral'}">${app.published ? 'ظاهر للتحميل بالموقع' : 'مخفي عن الموقع'}</span>
        </div>
        <form class="panel-body" data-release-form="${key}" style="display:grid;gap:0.85rem;">
          <div class="form-grid-2">
            <div class="field"><label>اسم التطبيق الظاهر</label><input class="input" name="name" value="${esc(app.name)}" required></div>
            <div class="field"><label>رقم الإصدار</label><input class="input num" dir="ltr" name="version" value="${esc(app.version)}" required></div>
            <div class="field"><label>حجم الملف</label><input class="input num" dir="ltr" name="sizeLabel" value="${esc(app.sizeLabel)}"></div>
            <div class="field"><label>المنصة</label><input class="input" name="platform" value="${esc(app.platform)}"></div>
          </div>
          <div class="field">
            <label>رابط التنزيل المباشر لملف APK (أو ارفع ملفاً لتسجيل بياناته)</label>
            <input class="input" dir="ltr" name="downloadUrl" value="${esc(app.downloadUrl)}" placeholder="https://.../sekka-app.apk">
          </div>
          <div class="field">
            <label>اختيار ملف APK من جهازك (يملأ اسم وحجم الملف تلقائياً)</label>
            <input class="input" type="file" accept=".apk,.aab,.ipa,.zip" data-apk-picker="${key}">
          </div>
          <div class="field">
            <label>رابط المتجر (Google Play / App Store — اختياري)</label>
            <input class="input" dir="ltr" name="storeUrl" value="${esc(app.storeUrl)}" placeholder="https://play.google.com/store/apps/...">
          </div>
          <div class="field"><label>ملاحظات التحديث</label><textarea class="textarea" name="notes">${esc(app.notes)}</textarea></div>
          <label class="toggle-row">
            <span><strong>إظهار زر تحميل هذا التطبيق في واجهة الموقع العام</strong></span>
            <input type="checkbox" name="published" ${app.published ? 'checked' : ''}>
          </label>
          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-sm ${btnClass}">حفظ ونشر زر التحميل بالموقع</button>
          </div>
        </form>
      </section>`;

    return `<div class="grid-2">
      ${renderReleaseCard('partnerApp', 'إصدار تطبيق المطاعم والسوبر ماركت', pApp, 'btn-primary')}
      ${renderReleaseCard('deliveryApp', 'إصدار تطبيق مناديب التوصيل', dApp, 'btn-orange')}
    </div>`;
  }

  // ---- 11. Website CMS ----
  function viewWebsiteCms() {
    const cms = state.websiteConfig;
    return `
      <section class="panel">
        <div class="panel-head">
          <h2>إدارة محتوى واجهة الموقع العام</h2>
          <a href="index.html" target="_blank" class="btn btn-sm btn-orange">معاينة الموقع العام ↗</a>
        </div>
        <form class="panel-body" id="cms-main-form" style="display:grid;gap:1rem;">
          <div class="grid-2">
            <label class="toggle-row"><span><strong>شريط الإعلانات العلوي</strong></span><input type="checkbox" id="cms-ann-on" ${cms.announcementEnabled ? 'checked' : ''}></label>
            <label class="toggle-row"><span><strong>وضع الصيانة المؤقتة</strong></span><input type="checkbox" id="cms-maint-on" ${cms.maintenanceMode ? 'checked' : ''}></label>
            <label class="toggle-row"><span><strong>فتح تسجيل المطاعم والسوبر ماركت</strong></span><input type="checkbox" id="cms-signup-partner" ${cms.allowPartnerSignup !== false ? 'checked' : ''}></label>
            <label class="toggle-row"><span><strong>فتح تسجيل مناديب التوصيل</strong></span><input type="checkbox" id="cms-signup-drv" ${cms.allowDriverSignup !== false ? 'checked' : ''}></label>
          </div>
          <div class="field"><label for="cms-ann-text">نص الإعلان العلوي</label><input class="input" id="cms-ann-text" value="${esc(cms.announcementText)}"></div>
          <div class="form-grid-2">
            <div class="field"><label for="cms-in-hero-a">العنوان الرئيسي</label><input class="input" id="cms-in-hero-a" value="${esc(cms.heroTitleA)}" required></div>
            <div class="field"><label for="cms-in-hero-b">العنوان البرتقالي</label><input class="input" id="cms-in-hero-b" value="${esc(cms.heroTitleB)}" required></div>
          </div>
          <div class="field"><label for="cms-in-lead">النص التعريفي</label><textarea class="textarea" id="cms-in-lead" required>${esc(cms.heroLead)}</textarea></div>
          <div class="form-grid-2">
            <div class="field"><label for="cms-in-phone">هاتف الدعم</label><input class="input num" dir="ltr" id="cms-in-phone" value="${esc(cms.supportPhone)}"></div>
            <div class="field"><label for="cms-in-email">بريد الدعم</label><input class="input" dir="ltr" id="cms-in-email" value="${esc(cms.supportEmail)}"></div>
          </div>
          <div class="field"><label for="cms-in-areas">مناطق التغطية الظاهرة (سطر لكل منطقة)</label><textarea class="textarea" id="cms-in-areas">${esc((cms.coverageAreas || []).join('\n'))}</textarea></div>
          <div class="field">
            <span class="field-label">أقسام الصفحة الرئيسية</span>
            <div style="display:flex;flex-wrap:wrap;gap:0.6rem;">
              ${[['ecosystem', 'التطبيقات'], ['downloads', 'تحميل التطبيقات'], ['journey', 'رحلة الطلب'], ['security', 'الأمان'], ['faq', 'الأسئلة الشائعة']].map(([k, lbl]) => `
                <label class="badge badge-purple" style="padding:0.45rem 0.85rem;cursor:pointer;"><input type="checkbox" data-cms-sec="${k}" ${cms.sections?.[k] !== false ? 'checked' : ''} style="margin-inline-end:0.35rem;">${lbl}</label>`).join('')}
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">حفظ ونشر على الموقع</button></div>
        </form>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>الأسئلة الشائعة (${cms.faqs.length})</h2></div>
        <div class="panel-body" style="display:grid;gap:0.9rem;">
          <div class="queue-list">${cms.faqs.map(f => `<div class="queue-item"><div class="cell-stack"><strong>${esc(f.q)}</strong><small>${esc(f.a)}</small></div><button type="button" class="btn btn-xs btn-danger-soft" data-del-faq="${f.id}">حذف</button></div>`).join('')}</div>
          <form id="cms-add-faq-form" style="display:grid;gap:0.7rem;padding-top:0.75rem;border-top:1px solid var(--border-subtle);">
            <div class="field"><label for="new-faq-q">سؤال جديد</label><input class="input" id="new-faq-q" required></div>
            <div class="field"><label for="new-faq-a">الإجابة</label><textarea class="textarea" id="new-faq-a" required></textarea></div>
            <div><button type="submit" class="btn btn-sm btn-orange">+ إضافة سؤال</button></div>
          </form>
        </div>
      </section>`;
  }

  // ---- 12. Notifications ----
  function viewNotifications() {
    return `<section class="grid-asymmetric">
      <div class="panel"><div class="panel-head"><h2>إرسال إشعار جديد</h2></div>
        <form class="panel-body" id="send-notif-form" style="display:grid;gap:0.85rem;">
          <div class="field"><label for="nt-target">الفئة المستهدفة</label>
            <select class="select" id="nt-target">
              <option value="ALL_PARTNERS">جميع المطاعم والسوبر ماركت</option>
              <option value="ALL_DRIVERS">جميع مناديب التوصيل</option>
              ${state.partners.map(p => `<option value="${p.id}">${esc(p.name_ar)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label for="nt-title">العنوان</label><input class="input" id="nt-title" required></div>
          <div class="field"><label for="nt-body">الرسالة</label><textarea class="textarea" id="nt-body" required></textarea></div>
          <button type="submit" class="btn btn-primary">إرسال الإشعار</button>
        </form>
      </div>
      <div class="panel"><div class="panel-head"><h2>الإشعارات المرسلة (${state.notifications.length})</h2></div>
        <div class="panel-body"><div class="queue-list">${state.notifications.map(n => `<div class="queue-item" style="display:grid;gap:0.25rem;">
          <div style="display:flex;justify-content:space-between;"><strong>${esc(n.title)}</strong><small style="color:var(--text-muted);">${fmtTime(n.created_at)}</small></div>
          <p style="font-size:0.84rem;color:var(--text-muted);">${esc(n.body)}</p>
        </div>`).join('')}</div></div>
      </div>
    </section>`;
  }

  // ---- 13. OWNER-ONLY ADMINS MANAGER ----
  function viewAdmins() {
    const admins = state.authorizedAdmins || [];
    return `
      <section class="grid-asymmetric">
        <div class="panel">
          <div class="panel-head">
            <h2>إضافة مشرف جديد بحساب Google الرسمي</h2>
            <span class="badge badge-purple">صلاحية المالك فقط</span>
          </div>
          <form class="panel-body" id="add-admin-form" style="display:grid;gap:0.9rem;">
            <p class="field-hint">بمجرد إضافة حساب Google (Gmail) للمشرف هنا، ستظهر له خانة <strong>«لوحة التحكم»</strong> تلقائياً في القائمة الجانبية عند تسجيل دخوله بحساب Google الرسمي، ويظل مخفياً عن أي مستخدم آخر.</p>
            <div class="field"><label for="adm-name">اسم المشرف</label><input class="input" id="adm-name" required placeholder="مثال: حسام الدين علي"></div>
            <div class="field"><label for="adm-email">حساب Google الرسمي (Gmail)</label><input class="input" type="email" dir="ltr" id="adm-email" required placeholder="supervisor@gmail.com"></div>
            <div class="field"><label for="adm-role">الدور الإداري</label>
              <select class="select" id="adm-role">
                <option value="مدير تشغيل عام">مدير تشغيل عام</option>
                <option value="مشرف مطاعم وسوبر ماركت">مشرف مطاعم وسوبر ماركت</option>
                <option value="مشرف مناديب التوصيل">مشرف مناديب التوصيل</option>
                <option value="مراجع مستندات وطلبات">مراجع مستندات وطلبات</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary">+ منح صلاحية لوحة التحكم</button>
          </form>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>المشرفون المعتمدون حالياً (${admins.length})</h2></div>
          <div class="panel-body"><div class="queue-list">
            ${admins.map(a => `<div class="queue-item">
              <div class="cell-stack">
                <strong>${esc(a.name)} <span class="badge badge-purple">${esc(a.roleLabel)}</span></strong>
                <small dir="ltr">${esc(a.email)} • ${a.active ? '<span style="color:var(--green-text);">مفعّل</span>' : '<span style="color:var(--red-text);">موقوف</span>'}</small>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-outline" data-toggle-admin="${a.id}">${a.active ? 'إيقاف' : 'تفعيل'}</button>
                <button type="button" class="btn btn-xs btn-danger-soft" data-remove-admin="${a.id}">سحب الصلاحية</button>
              </div>
            </div>`).join('')}
            ${!admins.length ? '<div class="empty-state">لم تقم بإضافة أي مشرفين بعد — أنت وحدك (المالك) من يملك الوصول حالياً.</div>' : ''}
          </div></div>
        </div>
      </section>`;
  }

  // ---- 14. Audit Log ----
  function viewAudit() {
    return `<section class="panel">
      <div class="panel-head"><h2>سجل التدقيق والمتابعة (${state.auditLog.length})</h2><button type="button" class="btn btn-sm btn-outline" id="export-audit-csv">تصدير CSV</button></div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>التوقيت</th><th>المسؤول</th><th>النطاق</th><th>الإجراء</th><th>الهدف</th><th>التفاصيل</th></tr></thead>
        <tbody>${state.auditLog.map(a => `<tr><td>${fmtTime(a.at)}</td><td><strong>${esc(a.actor)}</strong></td><td><span class="badge badge-purple">${esc(a.scope)}</span></td><td>${esc(a.action)}</td><td>${esc(a.target)}</td><td style="color:var(--text-muted);">${esc(a.note)}</td></tr>`).join('')}</tbody>
      </table></div>
    </section>`;
  }

  // ---- 15. Settings (Clean — ZERO DB names or sensitive info!) ----
  function viewSettings() {
    const authCfg = window.SekkaAuth.loadAuthConfig();
    const curMeta = document.querySelector('meta[name="color-scheme"]').content;
    const savedTheme = curMeta === 'light' ? 'light' : curMeta === 'dark' ? 'dark' : 'system';
    const originUrl = location.origin && location.origin !== 'null' ? location.origin : 'https://ffartka7-boop.github.io';

    return `<section class="grid-2">
      <div class="panel">
        <div class="panel-head"><h2>إعدادات تسجيل الدخول الرسمي بـ Google</h2></div>
        <form class="panel-body" id="settings-google-form" style="display:grid;gap:0.9rem;">
          <div class="field">
            <label for="set-g-cid">Google OAuth Web Client ID</label>
            <input class="input" id="set-g-cid" dir="ltr" value="${esc(authCfg.googleClientId)}" placeholder="1234567890-xxxx.apps.googleusercontent.com">
            <span class="field-hint">Origin المصرح به: <code dir="ltr">${esc(originUrl)}</code></span>
          </div>
          <div class="field">
            <label for="set-g-maps">مفتاح خرائط Google (اختياري — الخريطة المدمجة تعمل مجاناً بدونه)</label>
            <input class="input" id="set-g-maps" dir="ltr" value="${esc(authCfg.googleMapsApiKey)}" placeholder="اختياري">
          </div>
          <button type="submit" class="btn btn-sm btn-primary">حفظ الإعدادات</button>
        </form>
      </div>

      <div class="panel">
        <div class="panel-head"><h2>المظهر والنسخ الاحتياطي</h2></div>
        <div class="panel-body" style="display:grid;gap:1rem;">
          <div class="segmented" style="inline-size:fit-content;">
            <button type="button" data-theme-set="system" aria-pressed="${savedTheme === 'system'}">تلقائي (النظام)</button>
            <button type="button" data-theme-set="light" aria-pressed="${savedTheme === 'light'}">فاتح</button>
            <button type="button" data-theme-set="dark" aria-pressed="${savedTheme === 'dark'}">داكن</button>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
            <button type="button" class="btn btn-sm btn-outline" id="export-json-btn">تنزيل نسخة احتياطية JSON</button>
            <button type="button" class="btn btn-sm btn-danger-soft" id="reset-sandbox-btn">إعادة ضبط البيانات الافتراضية</button>
          </div>
        </div>
      </div>
    </section>`;
  }

  // --- Bind Events Per View ---
  function bindViewEvents(root) {
    root.querySelectorAll('[data-jump]').forEach(el => el.addEventListener('click', () => navigateView(el.dataset.jump)));
    root.querySelectorAll('[data-open-order]').forEach(el => el.addEventListener('click', () => openOrderModal(el.dataset.openOrder)));
    root.querySelectorAll('[data-zoom-img]').forEach(el => el.addEventListener('click', () => openLightbox(el.dataset.zoomTitle || 'معاينة', el.dataset.zoomImg)));

    // Overview master toggles & charts
    if (currentView === 'overview') {
      root.querySelectorAll('[data-master-toggle]').forEach(btn => btn.addEventListener('click', () => {
        const key = btn.dataset.masterToggle;
        if (key === 'websiteEnabled') {
          const nextOpen = !(state.appControls.websiteEnabled && !state.websiteConfig.maintenanceMode);
          state.appControls.websiteEnabled = nextOpen;
          state.websiteConfig.maintenanceMode = !nextOpen;
        } else {
          state.appControls[key] = !state.appControls[key];
        }
        state.appControls.updatedAt = new Date().toISOString();
        logAudit('التشغيل', 'تغيير حالة تشغيل تطبيق', key, String(state.appControls[key]));
        saveState(); toast('تم تحديث حالة التشغيل بنجاح', 'success'); renderDashboard();
      }));
      const cw = document.getElementById('chart-weekly');
      const cd = document.getElementById('chart-donut');
      if (cw) window.SekkaCharts.renderWeeklyBarChart(cw, state.dailySeries.map(d => ({ ...d, revenue: 0 })));
      if (cd) window.SekkaCharts.renderStatusDonut(cd, {
        searching: state.orders.filter(o => o.status === 'SEARCHING_FOR_DRIVER').length,
        active: state.orders.filter(o => ['ACCEPTED', 'DRIVER_ARRIVED_AT_RESTAURANT', 'PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER'].includes(o.status)).length,
        delivered: state.orders.filter(o => o.status === 'DELIVERED').length,
        cancelled: state.orders.filter(o => o.status === 'CANCELLED').length
      });
    }

    if (currentView === 'orders') {
      root.querySelectorAll('[data-omode]').forEach(b => b.addEventListener('click', () => { ordersSubMode = b.dataset.omode; renderDashboard(); }));
      document.getElementById('orders-status-filter')?.addEventListener('change', (e) => { ordersFilter = e.target.value; renderDashboard(); });
      document.getElementById('export-orders-csv')?.addEventListener('click', () => exportCsv('sekka-orders.csv', ['الرقم', 'الشريك', 'العميل', 'الحالة'], state.orders.map(o => [o.order_number, getPartner(o.partner_id)?.name_ar, o.customer_name, o.status])));
    }

    if (currentView === 'restaurants' || currentView === 'supermarkets') {
      root.querySelectorAll('[data-toggle-partner]').forEach(b => b.addEventListener('click', () => {
        const p = getPartner(b.dataset.togglePartner);
        if (p) { p.is_active = !p.is_active; logAudit('الشركاء', p.is_active ? 'تفعيل شريك' : 'إيقاف شريك', p.name_ar, p.type); saveState(); toast('تم تحديث الحالة', 'success'); renderDashboard(); }
      }));
      root.querySelectorAll('[data-edit-partner]').forEach(b => b.addEventListener('click', () => openPartnerEditModal(b.dataset.editPartner)));
    }

    if (currentView === 'branches') {
      document.getElementById('add-branch-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const p = getPartner(document.getElementById('nb-partner').value);
        if (!p) return;
        const br = {
          id: 'br-' + Date.now(),
          name_ar: document.getElementById('nb-name').value.trim(),
          address_ar: document.getElementById('nb-addr').value.trim(),
          phone: document.getElementById('nb-phone').value.trim(),
          lat: Number(document.getElementById('nb-lat').value) || 30.072,
          lng: Number(document.getElementById('nb-lng').value) || 31.341,
          zone_id: document.getElementById('nb-zone').value,
          hours: document.getElementById('nb-hours').value.trim(),
          is_active: true
        };
        p.branches.push(br);
        logAudit('الفروع', 'ربط فرع جديد', p.name_ar, br.name_ar);
        saveState(); toast(`تم ربط «${br.name_ar}» بـ ${p.name_ar}`, 'success'); renderDashboard();
      });
      root.querySelectorAll('[data-toggle-branch]').forEach(b => b.addEventListener('click', () => {
        const [pid, bid] = b.dataset.toggleBranch.split('|');
        const br = getPartner(pid)?.branches?.find(x => x.id === bid);
        if (br) { br.is_active = !br.is_active; saveState(); toast('تم تحديث حالة الفرع'); renderDashboard(); }
      }));
    }

    if (currentView === 'partner-requests') {
      root.querySelectorAll('[data-partner-decision]').forEach(b => b.addEventListener('click', () => {
        const [pid, status] = b.dataset.partnerDecision.split('|');
        const p = getPartner(pid);
        if (!p) return;
        p.verification_status = status;
        p.is_active = status === 'APPROVED';
        p.branches.forEach(br => br.is_active = status === 'APPROVED');
        if (status === 'APPROVED') Object.values(p.documents || {}).forEach(d => d.status = 'APPROVED');
        logAudit('مراجعة الشركاء', 'قرار مراجعة', p.name_ar, status);
        saveState(); toast(`تم تحديث قرار «${p.name_ar}»`, status === 'APPROVED' ? 'success' : 'orange'); renderDashboard();
      }));
      root.querySelectorAll('[data-pdoc]').forEach(b => b.addEventListener('click', () => {
        const [pid, key, st] = b.dataset.pdoc.split('|');
        const p = getPartner(pid);
        if (p?.documents?.[key]) { p.documents[key].status = st; saveState(); toast('تم تحديث حالة المستند', 'success'); renderDashboard(); }
      }));
    }

    if (currentView === 'drivers' || currentView === 'driver-requests') {
      root.querySelectorAll('[data-driver-decision]').forEach(b => b.addEventListener('click', () => {
        const [did, st] = b.dataset.driverDecision.split('|');
        const d = getDriver(did);
        if (!d) return;
        d.account_status = st;
        d.verification_status = st === 'approved' ? 'verified' : st === 'rejected' ? 'rejected' : 'pending';
        d.availability_status = st === 'approved' ? 'online' : 'offline';
        if (st === 'approved') Object.values(d.documents || {}).forEach(doc => doc.status = 'verified');
        logAudit('المناديب', 'قرار مراجعة مندوب', d.full_name, st);
        saveState(); toast(`تم تحديث حالة المندوب «${d.full_name}»`, st === 'approved' ? 'success' : 'orange'); renderDashboard();
      }));
      root.querySelectorAll('[data-drv-toggle]').forEach(b => b.addEventListener('click', () => {
        const d = getDriver(b.dataset.drvToggle);
        if (d) { d.availability_status = d.availability_status === 'offline' ? 'online' : 'offline'; saveState(); renderDashboard(); }
      }));
      root.querySelectorAll('[data-ddoc]').forEach(b => b.addEventListener('click', () => {
        const [did, key, st] = b.dataset.ddoc.split('|');
        const d = getDriver(did);
        if (d?.documents?.[key]) { d.documents[key].status = st; saveState(); toast('تم تحديث حالة الوثيقة', 'success'); renderDashboard(); }
      }));
    }

    if (currentView === 'zones') {
      const mapEl = document.getElementById('admin-zones-map');
      const saveForm = document.getElementById('save-zone-form');
      const startBtn = document.getElementById('start-draw-zone-btn');
      const undoBtn = document.getElementById('undo-draw-point-btn');
      const cancelBtn = document.getElementById('cancel-draw-zone-btn');
      const countBadge = document.getElementById('draw-points-badge');

      window.SekkaMap.mountZonesMap(mapEl, state, {
        onDraftChange(count, area) {
          if (countBadge) countBadge.textContent = `${count} نقاط${count >= 3 ? ` • ~${area.toFixed(2)} كم²` : ''}`;
        }
      }).then(handle => {
        activeZonesMap = handle;
      });

      const exitDrawUi = () => {
        if (saveForm) saveForm.style.display = 'none';
        if (undoBtn) undoBtn.hidden = true;
        if (cancelBtn) cancelBtn.hidden = true;
        if (startBtn) startBtn.hidden = false;
      };

      startBtn?.addEventListener('click', () => {
        if (!activeZonesMap) return toast('انتظر تحميل الخريطة أولاً', 'orange');
        activeZonesMap.startDrawing();
        saveForm.style.display = 'grid';
        undoBtn.hidden = false;
        cancelBtn.hidden = false;
        startBtn.hidden = true;
        toast('انقر على الخريطة لرسم حدود المنطقة الجديدة (3 نقاط على الأقل)');
      });
      undoBtn?.addEventListener('click', () => activeZonesMap?.undoPoint());
      cancelBtn?.addEventListener('click', () => { activeZonesMap?.cancelDrawing(); exitDrawUi(); });

      saveForm?.addEventListener('submit', (e) => {
        e.preventDefault();
        const pts = activeZonesMap?.getDraftPoints() || [];
        if (pts.length < 3) return toast('يرجى النقر على 3 نقاط على الأقل على الخريطة لتكوين المنطقة!', 'error');
        const z = {
          id: 'zone-' + Date.now(),
          name: document.getElementById('nz-name').value.trim(),
          city: document.getElementById('nz-city').value.trim(),
          color: document.getElementById('nz-color').value,
          active: true,
          partnerAppActive: true,
          deliveryAppActive: true,
          maxDrivers: Number(document.getElementById('nz-max').value) || 30,
          polygon: pts,
          createdAt: new Date().toISOString()
        };
        state.zones.unshift(z);
        logAudit('المناطق', 'رسم منطقة تشغيل جديدة', z.name, `${pts.length} نقاط`);
        saveState();
        toast(`تم رسم وحفظ وتشغيل «${z.name}» على الخريطة!`, 'success');
        renderDashboard();
      });

      root.querySelectorAll('[data-zone-toggle]').forEach(chk => chk.addEventListener('change', () => {
        const [zid, field] = chk.dataset.zoneToggle.split('|');
        const z = getZone(zid);
        if (!z) return;
        z[field] = chk.checked;
        if (field === 'active' && !z.active) { z.partnerAppActive = false; z.deliveryAppActive = false; }
        if (field === 'active' && z.active) { z.partnerAppActive = true; z.deliveryAppActive = true; }
        logAudit('المناطق', 'تعديل تشغيل منطقة', z.name, `${field} = ${z[field]}`);
        saveState();
        toast(`تم تحديث إعدادات «${z.name}»`);
        renderDashboard();
      }));

      root.querySelectorAll('[data-focus-zone]').forEach(b => b.addEventListener('click', () => {
        activeZonesMap?.focusZone(getZone(b.dataset.focusZone));
      }));

      root.querySelectorAll('[data-delete-zone]').forEach(b => b.addEventListener('click', () => {
        const z = getZone(b.dataset.deleteZone);
        if (!z) return;
        state.zones = state.zones.filter(x => x.id !== z.id);
        logAudit('المناطق', 'حذف منطقة تشغيل', z.name, 'تمت الإزالة من الخريطة');
        saveState(); toast(`تم حذف «${z.name}»`, 'orange'); renderDashboard();
      }));
    }

    if (currentView === 'app-releases') {
      root.querySelectorAll('[data-apk-picker]').forEach(inp => inp.addEventListener('change', () => {
        const file = inp.files?.[0];
        if (!file) return;
        const form = inp.closest('form');
        const mb = (file.size / (1024 * 1024)).toFixed(1) + ' MB';
        form.querySelector('[name="sizeLabel"]').value = mb;
        const key = inp.dataset.apkPicker;
        state.appReleases[key].fileName = file.name;
        toast(`تم التقاط بيانات الملف ${file.name} (${mb}) — أضف رابط التحميل المباشر ثم اضغط حفظ.`, 'success');
      }));

      root.querySelectorAll('[data-release-form]').forEach(form => form.addEventListener('submit', (e) => {
        e.preventDefault();
        const key = form.dataset.releaseForm;
        const cur = state.appReleases[key];
        cur.name = form.querySelector('[name="name"]').value.trim();
        cur.version = form.querySelector('[name="version"]').value.trim();
        cur.sizeLabel = form.querySelector('[name="sizeLabel"]').value.trim();
        cur.platform = form.querySelector('[name="platform"]').value.trim();
        cur.downloadUrl = form.querySelector('[name="downloadUrl"]').value.trim();
        cur.storeUrl = form.querySelector('[name="storeUrl"]').value.trim();
        cur.notes = form.querySelector('[name="notes"]').value.trim();
        cur.published = form.querySelector('[name="published"]').checked;
        cur.updatedAt = new Date().toISOString();
        logAudit('التطبيقات', 'تحديث نسخة تطبيق', cur.name, `الإصدار ${cur.version}`);
        saveState(); toast(`تم نشر تحديث «${cur.name}» على واجهة الموقع العام!`, 'success'); renderDashboard();
      }));
    }

    if (currentView === 'website-cms') {
      document.getElementById('cms-main-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const cms = state.websiteConfig;
        cms.announcementEnabled = document.getElementById('cms-ann-on').checked;
        cms.maintenanceMode = document.getElementById('cms-maint-on').checked;
        state.appControls.websiteEnabled = !cms.maintenanceMode;
        cms.allowPartnerSignup = document.getElementById('cms-signup-partner').checked;
        cms.allowDriverSignup = document.getElementById('cms-signup-drv').checked;
        cms.announcementText = document.getElementById('cms-ann-text').value.trim();
        cms.heroTitleA = document.getElementById('cms-in-hero-a').value.trim();
        cms.heroTitleB = document.getElementById('cms-in-hero-b').value.trim();
        cms.heroLead = document.getElementById('cms-in-lead').value.trim();
        cms.supportPhone = document.getElementById('cms-in-phone').value.trim();
        cms.supportEmail = document.getElementById('cms-in-email').value.trim();
        cms.coverageAreas = document.getElementById('cms-in-areas').value.split('\n').map(s => s.trim()).filter(Boolean);
        root.querySelectorAll('[data-cms-sec]').forEach(chk => { cms.sections[chk.dataset.cmsSec] = chk.checked; });
        logAudit('الموقع العام', 'تحديث محتوى الموقع CMS', 'الواجهة الرئيسية', 'تم النشر');
        saveState(); toast('تم نشر تعديلات الموقع بنجاح!', 'success');
      });
      root.querySelectorAll('[data-del-faq]').forEach(b => b.addEventListener('click', () => {
        state.websiteConfig.faqs = state.websiteConfig.faqs.filter(f => f.id !== b.dataset.delFaq);
        saveState(); renderDashboard();
      }));
      document.getElementById('cms-add-faq-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        state.websiteConfig.faqs.push({ id: 'faq-' + Date.now(), q: document.getElementById('new-faq-q').value.trim(), a: document.getElementById('new-faq-a').value.trim() });
        saveState(); toast('تمت إضافة السؤال', 'success'); renderDashboard();
      });
    }

    if (currentView === 'notifications') {
      document.getElementById('send-notif-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        state.notifications.unshift({ id: 'nt-' + Date.now(), target: document.getElementById('nt-target').value, title: document.getElementById('nt-title').value.trim(), body: document.getElementById('nt-body').value.trim(), created_at: new Date().toISOString() });
        logAudit('الإشعارات', 'إرسال إشعار', document.getElementById('nt-target').value, document.getElementById('nt-title').value.trim());
        saveState(); toast('تم إرسال الإشعار بنجاح', 'success'); renderDashboard();
      });
    }

    if (currentView === 'admins') {
      document.getElementById('add-admin-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!window.SekkaAuth.getSession()?.isOwner) return toast('متاح للمالك فقط', 'error');
        const email = document.getElementById('adm-email').value.trim().toLowerCase();
        const name = document.getElementById('adm-name').value.trim();
        const roleLabel = document.getElementById('adm-role').value;
        if (state.authorizedAdmins.some(a => a.email === email)) return toast('هذا الحساب مضاف بالفعل', 'orange');
        state.authorizedAdmins.push({ id: 'adm-' + Date.now(), name, email, roleLabel, active: true, addedAt: new Date().toISOString() });
        logAudit('المشرفون', 'إضافة مشرف Google', email, roleLabel);
        saveState(); toast(`تمت إضافة «${name}» كمشرف معتمد`, 'success'); renderDashboard();
      });
      root.querySelectorAll('[data-toggle-admin]').forEach(b => b.addEventListener('click', () => {
        const a = state.authorizedAdmins.find(x => x.id === b.dataset.toggleAdmin);
        if (a) { a.active = !a.active; logAudit('المشرفون', a.active ? 'تفعيل مشرف' : 'إيقاف مشرف', a.email, ''); saveState(); renderDashboard(); }
      }));
      root.querySelectorAll('[data-remove-admin]').forEach(b => b.addEventListener('click', () => {
        const a = state.authorizedAdmins.find(x => x.id === b.dataset.removeAdmin);
        if (a) { state.authorizedAdmins = state.authorizedAdmins.filter(x => x.id !== a.id); logAudit('المشرفون', 'سحب صلاحية مشرف', a.email, ''); saveState(); toast('تم سحب صلاحية المشرف', 'orange'); renderDashboard(); }
      }));
    }

    if (currentView === 'audit') {
      document.getElementById('export-audit-csv')?.addEventListener('click', () => exportCsv('sekka-audit.csv', ['التوقيت', 'المسؤول', 'النطاق', 'الإجراء', 'الهدف', 'التفاصيل'], state.auditLog.map(a => [a.at, a.actor, a.scope, a.action, a.target, a.note])));
    }

    if (currentView === 'settings') {
      document.getElementById('settings-google-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        window.SekkaAuth.saveAuthConfig({
          googleClientId: document.getElementById('set-g-cid').value.trim(),
          googleMapsApiKey: document.getElementById('set-g-maps').value.trim()
        });
        toast('تم حفظ إعدادات الربط الرسمي بنجاح', 'success');
      });
      root.querySelectorAll('[data-theme-set]').forEach(b => b.addEventListener('click', () => { setColorScheme(b.dataset.themeSet); renderDashboard(); }));
      document.getElementById('export-json-btn')?.addEventListener('click', () => { const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sekka-backup.json'; a.click(); });
      document.getElementById('reset-sandbox-btn')?.addEventListener('click', () => { state = window.createSekkaSeedState(); saveState(); renderDashboard(); toast('تمت إعادة ضبط البيانات الافتراضية', 'orange'); });
    }
  }

  // --- Partner Photo & Details Modal ---
  function openPartnerEditModal(pid) {
    const p = getPartner(pid); if (!p) return;
    document.getElementById('entity-modal-title').textContent = `${p.name_ar} — الصور والمعلومات`;
    document.getElementById('entity-modal-body').innerHTML = `
      <div style="display:flex;align-items:center;gap:1rem;flex-wrap:wrap;">
        <img src="${esc(p.logo_url)}" alt="" style="inline-size:88px;block-size:88px;border-radius:16px;object-fit:cover;border:1px solid var(--border);">
        <div class="field" style="flex:1;min-inline-size:220px;">
          <label for="ep-logo-file">تحديث صورة الشعار / واجهة المكان</label>
          <input class="input" type="file" id="ep-logo-file" accept="image/*">
        </div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label for="ep-name">الاسم</label><input class="input" id="ep-name" value="${esc(p.name_ar)}"></div>
        <div class="field"><label for="ep-cat">التصنيف</label><input class="input" id="ep-cat" value="${esc(p.category_ar)}"></div>
      </div>
      <div class="field"><label for="ep-notes">ملاحظات للمتابعة الداخلية</label><textarea class="textarea" id="ep-notes">${esc(p.internal_notes || '')}</textarea></div>
      <div style="display:flex;justify-content:flex-end;"><button type="button" class="btn btn-primary" id="ep-save-btn">حفظ التغييرات</button></div>`;

    let pendingLogo = null;
    document.getElementById('ep-logo-file')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (f) pendingLogo = await window.compressImageFile(f, 700, 0.8);
    });
    document.getElementById('ep-save-btn')?.addEventListener('click', () => {
      p.name_ar = document.getElementById('ep-name').value.trim();
      p.category_ar = document.getElementById('ep-cat').value.trim();
      p.internal_notes = document.getElementById('ep-notes').value.trim();
      if (pendingLogo) p.logo_url = pendingLogo;
      logAudit('الشركاء', 'تحديث صور وبيانات شريك', p.name_ar, p.type);
      saveState(); renderDashboard(); document.getElementById('entity-modal').close(); toast('تم حفظ التعديلات', 'success');
    });
    document.getElementById('entity-modal').showModal();
  }

  // --- Order Inspector Modal ---
  function openOrderModal(oid) {
    const o = state.orders.find(x => x.id === oid); if (!o) return;
    const p = getPartner(o.partner_id);
    const approvedDrv = state.drivers.filter(d => d.account_status === 'approved');
    document.getElementById('order-modal-title').textContent = `متابعة الطلب #${o.order_number}`;
    document.getElementById('order-modal-body').innerHTML = `
      <div class="detail-kv-grid">
        <div class="detail-kv"><span>المطعم / السوبر ماركت</span><strong>${esc(p?.name_ar)}</strong></div>
        <div class="detail-kv"><span>العميل</span><strong>${esc(o.customer_name)}</strong></div>
        <div class="detail-kv"><span>المنطقة</span><strong>${esc(getZone(o.zone_id)?.name || '')}</strong></div>
        <div class="detail-kv"><span>الحالة</span>${statusBadge(o.status)}</div>
      </div>
      <div class="detail-kv"><span>عنوان العميل</span><strong>${esc(o.customer_address)}</strong></div>
      <div class="detail-kv"><span>المحتويات</span><ul style="margin:0.35rem 0 0;padding-inline-start:1.2rem;">${(o.items || []).map(i => `<li>${esc(i)}</li>`).join('')}</ul></div>
      <div class="form-grid-2">
        <div class="field"><label for="om-drv">إسناد / تغيير المندوب</label><div style="display:flex;gap:0.4rem;"><select class="select" id="om-drv"><option value="">— غير مسند —</option>${approvedDrv.map(d => `<option value="${d.id}" ${o.assigned_driver_id === d.id ? 'selected' : ''}>${esc(d.full_name)}</option>`).join('')}</select><button type="button" class="btn btn-sm btn-primary" id="om-assign-btn">حفظ</button></div></div>
        <div class="field"><label for="om-code">تأكيد التسليم بكود العميل (${o.verification_code})</label><div style="display:flex;gap:0.4rem;"><input class="input num" id="om-code" maxlength="4" placeholder="${o.verification_code}"><button type="button" class="btn btn-sm btn-success" id="om-complete-btn">إتمام</button></div></div>
      </div>
      <div><h3 style="font-size:0.9rem;margin-bottom:0.5rem;">سجل خطوات الطلب</h3><ul class="timeline-list">${(o.history || []).map(h => `<li><span class="timeline-dot green"></span><div><strong>${esc(window.SEKKA_ORDER_STATUS_META[h.status]?.labelAr || h.status)}</strong> — <small>${fmtTime(h.at)}</small><div style="font-size:0.82rem;color:var(--text-muted);">${esc(h.note)}</div></div></li>`).join('')}</ul></div>`;

    document.getElementById('om-assign-btn')?.addEventListener('click', () => {
      const did = document.getElementById('om-drv').value || null;
      o.assigned_driver_id = did;
      if (did && o.status === 'SEARCHING_FOR_DRIVER') o.status = 'ACCEPTED';
      o.history.push({ status: o.status, at: new Date().toISOString(), note: did ? `تم إسناده إلى ${getDriver(did)?.full_name}` : 'تم فك الإسناد' });
      saveState(); renderDashboard(); openOrderModal(o.id); toast('تم تحديث المندوب', 'success');
    });
    document.getElementById('om-complete-btn')?.addEventListener('click', () => {
      const c = document.getElementById('om-code').value.trim();
      if (c !== o.verification_code) return toast('كود العميل غير مطابق', 'error');
      o.status = 'DELIVERED';
      o.history.push({ status: 'DELIVERED', at: new Date().toISOString(), note: 'تم التحقق من الكود وإتمام التسليم' });
      saveState(); renderDashboard(); openOrderModal(o.id); toast('تم التسليم بنجاح!', 'success');
    });
    const dlg = document.getElementById('order-modal'); if (!dlg.open) dlg.showModal();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const cb = window.SekkaAuth.handleGoogleOAuthCallback();
    if (cb && cb.error) {
      toast('تعذّر إتمام تسجيل الدخول من Google (' + cb.error + ') — جرّب زر Google الرسمي أعلاه.', 'error');
    }
    applyLang(lang);
    const hv = location.hash.replace('#', '');
    if (VIEW_TITLES[hv]) currentView = hv;

    evaluateAccessGate();
    window.addEventListener('sekka-auth-change', evaluateAccessGate);

    document.querySelectorAll('#sidebar-nav .nav-item').forEach(btn => btn.addEventListener('click', () => navigateView(btn.dataset.view)));
    document.getElementById('sidebar-open-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.add('sidebar-open'));
    document.getElementById('sidebar-close-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('sidebar-scrim')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('global-search-input')?.addEventListener('input', (e) => { globalSearch = e.target.value; if (['orders', 'restaurants', 'supermarkets', 'drivers'].includes(currentView)) renderDashboard(); });
    document.getElementById('dash-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('dash-lang-btn')?.addEventListener('click', () => applyLang(lang === 'ar' ? 'en' : 'ar'));
    document.getElementById('admin-signout-btn')?.addEventListener('click', () => { window.SekkaAuth.signOut(); toast('تم تسجيل الخروج'); });
  });
})();
