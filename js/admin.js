/* ============================================================================
   SEKKA UNIFIED PLATFORM — Owner-Only Admin Command Center (admin.html)
   Strictly gated to the Platform Owner's Google account.
   Controls: Sekka Restaurants + Sekka Delivery + Public Website (CMS)
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  const fmtMoney = (n) => `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
  const fmtMoney2 = (n) => `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;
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
  let restFilter = 'ALL';
  let driverFilter = 'ALL';
  let settlementScope = 'restaurant';
  let globalSearch = '';
  let regType = 'restaurant';

  function loadState() {
    const seed = window.createSekkaSeedState();
    try {
      const raw = localStorage.getItem(window.SEKKA_STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (!p.websiteConfig) p.websiteConfig = seed.websiteConfig;
        if (!p.websiteConfig.sections) p.websiteConfig.sections = seed.websiteConfig.sections;
        if (!p.websiteConfig.faqs) p.websiteConfig.faqs = seed.websiteConfig.faqs;
        return p;
      }
    } catch (_) {}
    return seed;
  }

  function saveState() {
    try { localStorage.setItem(window.SEKKA_STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
    updateBadges();
  }

  function logAudit(scope, action, target, note) {
    state.auditLog.unshift({
      id: 'aud-' + Date.now(),
      actor: window.SekkaAuth.getSession()?.name || 'مالك المنصة',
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
    setTimeout(() => el.remove(), 3400);
  }

  // --- Owner Access Gate Enforcement ---
  function evaluateAccessGate() {
    const gate = document.getElementById('owner-gate');
    const card = document.getElementById('owner-gate-card');
    const dash = document.getElementById('dashboard-view');
    const session = window.SekkaAuth.getSession();

    if (session && session.isOwner) {
      gate.hidden = true;
      dash.hidden = false;
      renderOwnerSidebarCard(session);
      updateBadges();
      renderDashboard();
      return;
    }

    // Locked — ensure dashboard DOM stays hidden & unrendered
    dash.hidden = true;
    gate.hidden = false;
    document.getElementById('dash-content').innerHTML = '';

    const backHref = window.__SEKKA_SINGLE_FILE__ ? '#public' : 'index.html';

    if (!session) {
      card.innerHTML = `
        <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
        <span class="badge badge-purple">بوابة المالك فقط • حماية Google</span>
        <h1>لوحة تحكم منظومة سِكّة</h1>
        <p>هذه الصفحة منفصلة ومخصّصة حصرياً لمالك المنصة للتحكم في <strong>تطبيق سِكّة للمطاعم</strong>، <strong>تطبيق سِكّة للتوصيل</strong>، و<strong>الموقع العام</strong>. يرجى تسجيل الدخول بحساب Google المصرّح به للمتابعة.</p>
        <div id="gate-real-gis-slot" style="display:flex;justify-content:center;"></div>
        <div class="gate-actions">
          <button type="button" class="btn-google btn-google-lg" id="gate-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>المتابعة بحساب Google</span>
          </button>
          <a href="${backHref}" class="btn btn-outline" id="gate-back-link">← العودة للموقع العام</a>
        </div>`;

      // Try rendering real GIS button directly if Google Client ID is configured
      const cfg = window.SekkaAuth.loadAuthConfig();
      if (cfg.googleClientId) {
        window.SekkaAuth.initRealGoogleButton(card.querySelector('#gate-real-gis-slot'), () => {
          onAuthResult();
        });
      }

      card.querySelector('#gate-google-btn').addEventListener('click', () => {
        window.SekkaAuth.openGoogleSignIn({ onSuccess: onAuthResult });
      });
    } else {
      // Signed in with a NON-owner Google account — STRICT DENY!
      logAudit('الأمان', 'محاولة دخول غير مصرّح بها', session.email, 'تم حظر الدخول للوحة المالك');
      saveState();
      card.innerHTML = `
        <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
        <span class="badge badge-red">وصول مرفوض • غير مصرّح</span>
        <h1>هذه اللوحة مخصّصة لمالك المنصة فقط</h1>
        <div class="gate-denied-box">
          <span>الحساب الحالي: <code dir="ltr">${esc(session.email)}</code></span>
          <small style="font-weight:600;opacity:0.9;">هذا الحساب مسجّل كزائر فقط ولا يمتلك صلاحية الدخول إلى لوحة التحكم.</small>
        </div>
        <div class="gate-actions">
          <button type="button" class="btn-google btn-google-lg" id="gate-switch-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>تبديل إلى حساب Google المالك</span>
          </button>
          <button type="button" class="btn btn-danger-soft" id="gate-signout-btn">تسجيل الخروج من الحساب الحالي</button>
          <a href="${backHref}" class="btn btn-outline" id="gate-back-link">← العودة للموقع العام</a>
        </div>`;

      card.querySelector('#gate-switch-google-btn').addEventListener('click', () => {
        window.SekkaAuth.openGoogleSignIn({ onSuccess: onAuthResult });
      });
      card.querySelector('#gate-signout-btn').addEventListener('click', () => {
        window.SekkaAuth.signOut();
        toast('تم تسجيل الخروج');
      });
    }

    if (window.__SEKKA_SINGLE_FILE__) {
      card.querySelector('#gate-back-link')?.addEventListener('click', (e) => {
        e.preventDefault();
        window.__SEKKA_SWITCH_TO_PUBLIC__?.();
      });
    }
  }

  function onAuthResult() {
    const s = window.SekkaAuth.getSession();
    if (s?.isOwner) {
      logAudit('الأمان', 'دخول المالك بنجاح', s.email, `عبر Google (${s.mode})`);
      saveState();
      toast('مرحباً بك في لوحة التحكم الكاملة لمنظومة سِكّة', 'success');
    } else if (s) {
      toast('هذا الحساب غير مصرّح له بدخول لوحة المالك', 'error');
    }
    evaluateAccessGate();
  }

  function renderOwnerSidebarCard(session) {
    const el = document.getElementById('sidebar-owner-card');
    if (!el || !session) return;
    const init = esc((session.name || 'M').trim().charAt(0).toUpperCase());
    const avatar = session.picture
      ? `<span class="g-avatar"><img src="${esc(session.picture)}" alt=""></span>`
      : `<span class="g-avatar">${init}</span>`;
    el.innerHTML = `
      ${avatar}
      <div style="min-inline-size:0;display:grid;">
        <strong style="font-size:0.8rem;color:var(--primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(session.name)} (المالك)</strong>
        <small dir="ltr" style="font-size:0.7rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;">${esc(session.email)}</small>
      </div>`;
  }

  // --- Theme & Language ---
  function getEffectiveTheme() {
    const meta = document.querySelector('meta[name="color-scheme"]').content;
    if (meta === 'light' || meta === 'dark') return meta;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function setColorScheme(mode) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (mode === 'system') {
      try { localStorage.removeItem('sekka-color-scheme'); } catch (_) {}
      meta.content = 'light dark';
    } else {
      try { localStorage.setItem('sekka-color-scheme', mode); } catch (_) {}
      meta.content = mode;
    }
  }

  function toggleThemeTwoState() {
    const target = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    if (target === system) {
      setColorScheme('system');
      toast('تمت العودة لمظهر النظام التلقائي');
    } else {
      setColorScheme(target);
      toast(target === 'dark' ? 'تم تفعيل الوضع الداكن' : 'تم تفعيل الوضع الفاتح');
    }
    if (currentView === 'settings') renderDashboard();
  }

  function applyLang(next) {
    lang = next === 'en' ? 'en' : 'ar';
    localStorage.setItem('sekka-lang', lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const btn = document.getElementById('dash-lang-btn');
    if (btn) btn.textContent = lang === 'ar' ? 'EN' : 'عربي';
  }

  // --- Helpers ---
  const getRest = (id) => state.restaurants.find(r => r.id === id);
  const getDriver = (id) => state.drivers.find(d => d.id === id);
  const statusBadge = (st) => {
    const m = window.SEKKA_ORDER_STATUS_META[st] || { labelAr: st, badge: 'badge-neutral' };
    return `<span class="badge ${m.badge}">${esc(m.labelAr)}</span>`;
  };
  const verifBadge = (st) => {
    const m = window.SEKKA_VERIF_META[st] || { labelAr: st, badge: 'badge-neutral' };
    return `<span class="badge ${m.badge}">${esc(m.labelAr)}</span>`;
  };
  const paymentLabel = (p) => ({ cash_on_delivery: 'كاش عند الاستلام', online_paid: 'مدفوع إلكترونياً', card_on_delivery: 'بطاقة عند الاستلام' }[p] || p);

  const exportCsv = (filename, headers, rows) => {
    const escC = (c) => `"${String(c ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [headers.map(escC).join(','), ...rows.map(r => r.map(escC).join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    URL.revokeObjectURL(a.href);
    toast(`تم تصدير الملف: ${filename}`, 'success');
  };

  function wireSortableTable(tableEl) {
    if (!tableEl) return;
    const tbody = tableEl.tBodies[0];
    const collator = new Intl.Collator(lang === 'ar' ? 'ar' : 'en', { numeric: true, sensitivity: 'base' });
    const statusLive = tableEl.parentElement.querySelector('[data-sort-status]');
    const sortBy = (btn) => {
      const th = btn.closest('th');
      const dir = th.getAttribute('aria-sort') === 'ascending' ? 'descending' : 'ascending';
      for (const h of tableEl.tHead.rows[0].cells) h.removeAttribute('aria-sort');
      th.setAttribute('aria-sort', dir);
      const idx = th.cellIndex;
      const type = th.dataset.type || 'text';
      const factor = dir === 'ascending' ? 1 : -1;
      const rows = [...tbody.rows].sort((a, b) => {
        const av = a.cells[idx].dataset.value ?? a.cells[idx].textContent.trim();
        const bv = b.cells[idx].dataset.value ?? b.cells[idx].textContent.trim();
        return factor * (type === 'number' ? Number(av) - Number(bv) : collator.compare(av, bv));
      });
      for (const row of rows) tbody.appendChild(row);
      if (statusLive) statusLive.textContent = `تم الترتيب حسب ${btn.textContent.trim()}`;
    };
    tableEl.querySelectorAll('thead button[data-sort-col]').forEach(btn => btn.addEventListener('click', () => sortBy(btn)));
  }

  function updateBadges() {
    const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    setText('nav-badge-orders', state.orders.filter(o => o.status === 'SEARCHING_FOR_DRIVER').length);
    setText('nav-badge-rest', state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW' || r.verification_status === 'NEEDS_CORRECTION').length);
    setText('nav-badge-ocr', state.orders.filter(o => o.receipt?.verification_status === 'MISMATCH_FLAGGED' || o.receipt?.verification_status === 'PENDING_REVIEW').length);
    setText('nav-badge-drivers', state.drivers.filter(d => d.account_status === 'pending').length);
  }

  const VIEW_TITLES = {
    overview:      ['نظرة عامة على منظومة سِكّة', 'تحكم لحظي في المطاعم والتوصيل والموقع العام'],
    orders:        ['الطلبات والتتبع الحي', 'إدارة دورة الطلب كاملة من النشر إلى التسليم بالكود'],
    restaurants:   ['إدارة المطاعم وطلبات التسجيل', 'مراجعة، اعتماد، تعليق، وإدارة الفروع والملاحظات الداخلية'],
    'rest-docs':   ['مستندات المطاعم وإيصالات OCR', 'فحص الأوراق القانونية ومطابقة مبالغ الفواتير'],
    notifications: ['إشعارات المطاعم', 'إرسال تنبيهات فردية أو جماعية لتطبيق سِكّة للمطاعم'],
    drivers:       ['المناديب والرادار المباشر', 'إدارة حسابات المناديب وحالة التوفر وسجل أحداث الرادار'],
    'driver-docs': ['توثيق أوراق المناديب', 'مراجعة البطاقة، رخص القيادة والمركبة، والفيش الجنائي'],
    'website-cms': ['إدارة الموقع الويب (CMS)', 'تحكم كامل في واجهة الزائرين، الإعلان، الصيانة، الأقسام، والأسئلة الشائعة'],
    finance:       ['المالية والعمولات والتسويات', 'إعدادات النسب، دفتر الأستاذ المالي، والتسويات الأسبوعية'],
    audit:         ['سجل العمليات والتدقيق', 'متابعة جميع قرارات الإدارة ومحاولات الدخول'],
    settings:      ['إعدادات Google و Supabase', 'تفعيل حسابات Google الحقيقية وربط مشروعي المطاعم والتوصيل']
  };

  function navigateView(view) {
    currentView = VIEW_TITLES[view] ? view : 'overview';
    document.querySelectorAll('#sidebar-nav .nav-item').forEach((btn) => {
      if (btn.dataset.view === currentView) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.getElementById('dashboard-view').classList.remove('sidebar-open');
    if (!window.__SEKKA_SINGLE_FILE__) history.replaceState(null, '', `#${currentView}`);
    renderDashboard();
    window.scrollTo({ top: 0 });
  }

  function renderDashboard() {
    if (!window.SekkaAuth.getSession()?.isOwner) return;
    const [title, sub] = VIEW_TITLES[currentView] || VIEW_TITLES.overview;
    document.getElementById('dash-page-title').textContent = title;
    document.getElementById('dash-page-subtitle').textContent = sub;

    const root = document.getElementById('dash-content');
    let html = '';
    if (currentView === 'overview') html = viewOverview();
    else if (currentView === 'orders') html = viewOrders();
    else if (currentView === 'restaurants') html = viewRestaurants();
    else if (currentView === 'rest-docs') html = viewRestDocs();
    else if (currentView === 'notifications') html = viewNotifications();
    else if (currentView === 'drivers') html = viewDrivers();
    else if (currentView === 'driver-docs') html = viewDriverDocs();
    else if (currentView === 'website-cms') html = viewWebsiteCms();
    else if (currentView === 'finance') html = viewFinance();
    else if (currentView === 'audit') html = viewAudit();
    else if (currentView === 'settings') html = viewSettings();

    root.innerHTML = html;
    bindCurrentViewEvents(root);
  }

  // ---- 1. Overview ----
  function viewOverview() {
    const rp = state.platformSettings.restaurant_commission_percent;
    const dp = state.platformSettings.driver_commission_percent;
    const totalFood = state.orders.filter(o => o.status !== 'CANCELLED').reduce((s, o) => s + o.invoice_total, 0);
    const totalComm = state.orders.filter(o => o.status !== 'CANCELLED').reduce((s, o) => s + window.calcOrderFinancials(o.invoice_total, o.delivery_fee, rp, dp).platformTotal, 0);
    const onlineDrivers = state.drivers.filter(d => d.availability_status !== 'offline' && d.account_status === 'approved').length;
    const pendingRest = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW' || r.verification_status === 'NEEDS_CORRECTION');
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending');
    const flaggedReceipts = state.orders.filter(o => o.receipt?.verification_status === 'MISMATCH_FLAGGED' || o.receipt?.verification_status === 'PENDING_REVIEW');

    return `
      <section class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">إجمالي الطلبات</span><span class="kpi-icon orange">⚡</span></div>
          <div class="kpi-value">${state.orders.length}</div>
          <div class="kpi-sub">${state.orders.filter(o => o.status === 'SEARCHING_FOR_DRIVER').length} في الرادار بانتظار مندوب</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">حجم الفواتير النشطة</span><span class="kpi-icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg></span></div>
          <div class="kpi-value">${fmtMoney(totalFood)}</div>
          <div class="kpi-sub">عمولة مطعم <span dir="ltr" class="num" style="white-space:nowrap;">${rp}%</span> • مندوب <span dir="ltr" class="num" style="white-space:nowrap;">${dp}%</span></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">صافي إيراد عمولات سِكّة</span><span class="kpi-icon green">✓</span></div>
          <div class="kpi-value">${fmtMoney2(totalComm)}</div>
          <div class="kpi-sub">محسوب على قيمة الطعام فقط</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-top"><span class="kpi-label">حالة الموقع والمناديب</span><span class="kpi-icon blue">●</span></div>
          <div class="kpi-value">${onlineDrivers} <small style="font-size:0.85rem;color:var(--text-muted);">مندوب متصل</small></div>
          <div class="kpi-sub">الموقع: ${state.websiteConfig.maintenanceMode ? '<span class="badge badge-red">صيانة</span>' : '<span class="badge badge-green">مفتوح للزائرين</span>'}</div>
        </div>
      </section>

      <section class="grid-asymmetric">
        <div class="panel">
          <div class="panel-head">
            <h2>حركة الطلبات الأسبوعية</h2>
            <span class="badge badge-orange">الذروة: الجمعة 119 طلب</span>
          </div>
          <div class="panel-body">
            <div class="chart-box" id="chart-weekly"></div>
            <div class="chart-legend">
              <span><span class="legend-dot" style="background:#673B91;"></span>أيام اعتيادية</span>
              <span><span class="legend-dot" style="background:#F47A26;"></span>أعلى يوم طلبات</span>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>توزيع حالات الطلبات الآن</h2></div>
          <div class="panel-body" id="chart-donut"></div>
        </div>
      </section>

      <section class="grid-2">
        <div class="panel">
          <div class="panel-head">
            <h2>طلبات انضمام تنتظر قرارك (${pendingRest.length + pendingDrivers.length})</h2>
            <button type="button" class="btn btn-xs btn-outline" data-jump="restaurants">عرض الكل</button>
          </div>
          <div class="panel-body"><div class="queue-list">
            ${pendingRest.map(r => `<div class="queue-item">
              <div class="cell-stack"><strong>مطعم: ${esc(r.name_ar)}</strong><small>${esc(r.category_ar)} • ${verifBadge(r.verification_status)}</small></div>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-success" data-quick-approve-rest="${r.id}">اعتماد</button>
                <button type="button" class="btn btn-xs btn-outline" data-open-rest="${r.id}">مراجعة</button>
              </div>
            </div>`).join('')}
            ${pendingDrivers.map(d => `<div class="queue-item">
              <div class="cell-stack"><strong>مندوب: ${esc(d.full_name)}</strong><small>${esc(d.vehicle_type)} — ${esc(d.vehicle_plate)}</small></div>
              <div class="row-actions">
                <button type="button" class="btn btn-xs btn-success" data-quick-approve-drv="${d.id}">اعتماد</button>
                <button type="button" class="btn btn-xs btn-outline" data-jump="drivers">فتح</button>
              </div>
            </div>`).join('')}
            ${(!pendingRest.length && !pendingDrivers.length) ? '<div class="empty-state">لا توجد طلبات انضمام معلّقة حالياً.</div>' : ''}
          </div></div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <h2>تنبيهات مطابقة الإيصالات OCR (${flaggedReceipts.length})</h2>
            <button type="button" class="btn btn-xs btn-outline" data-jump="rest-docs">مركز الإيصالات</button>
          </div>
          <div class="panel-body"><div class="queue-list">
            ${flaggedReceipts.map(o => {
              const diff = o.receipt.ocr_extracted_amount - o.receipt.entered_invoice_amount;
              return `<div class="queue-item">
                <div class="cell-stack"><strong>الطلب #${o.order_number} — ${esc(getRest(o.restaurant_id)?.name_ar)}</strong>
                <small>مدخل: ${fmtMoney(o.receipt.entered_invoice_amount)} | OCR: ${fmtMoney(o.receipt.ocr_extracted_amount)} ${diff !== 0 ? `<span class="badge badge-red">فرق ${diff} ج.م</span>` : ''}</small></div>
                <button type="button" class="btn btn-xs btn-primary" data-open-order="${o.id}">فحص</button>
              </div>`;
            }).join('')}
            ${!flaggedReceipts.length ? '<div class="empty-state">كل الإيصالات متطابقة ومعتمدة!</div>' : ''}
          </div></div>
        </div>
      </section>`;
  }

  // ---- 2. Orders ----
  function getFilteredOrders() {
    const q = globalSearch.trim().toLowerCase();
    return state.orders.filter(o => {
      if (ordersFilter !== 'ALL' && o.status !== ordersFilter) return false;
      if (!q) return true;
      const rName = getRest(o.restaurant_id)?.name_ar || '';
      const dName = getDriver(o.assigned_driver_id)?.full_name || '';
      return `#${o.order_number} ${o.customer_name} ${rName} ${dName} ${o.customer_address}`.toLowerCase().includes(q);
    });
  }

  function viewOrders() {
    const rows = getFilteredOrders();
    const rp = state.platformSettings.restaurant_commission_percent;
    const dp = state.platformSettings.driver_commission_percent;
    let bodyHtml = '';

    if (ordersSubMode === 'table') {
      bodyHtml = `<div class="table-scroll" role="region" aria-label="جدول الطلبات" tabindex="0">
        <div class="sr-only" role="status" data-sort-status></div>
        <table class="data-table" id="orders-table">
          <thead><tr>
            <th scope="col" data-type="number"><button type="button" data-sort-col>رقم الطلب <span class="sort-icon" aria-hidden="true"></span></button></th>
            <th scope="col"><button type="button" data-sort-col>المطعم والعميل <span class="sort-icon" aria-hidden="true"></span></button></th>
            <th scope="col">المندوب</th>
            <th scope="col" data-type="number"><button type="button" data-sort-col>الفاتورة <span class="sort-icon" aria-hidden="true"></span></button></th>
            <th scope="col" data-type="number"><button type="button" data-sort-col>صافي المندوب <span class="sort-icon" aria-hidden="true"></span></button></th>
            <th scope="col">OCR</th>
            <th scope="col">الحالة</th>
            <th scope="col">إجراءات</th>
          </tr></thead>
          <tbody>${rows.map(o => {
            const fin = window.calcOrderFinancials(o.invoice_total, o.delivery_fee, rp, dp);
            const r = getRest(o.restaurant_id);
            const d = getDriver(o.assigned_driver_id);
            const ocrB = o.receipt?.verification_status === 'MISMATCH_FLAGGED' ? '<span class="badge badge-red">فرق</span>' : o.receipt?.verification_status === 'PENDING_REVIEW' ? '<span class="badge badge-amber">مراجعة</span>' : '<span class="badge badge-green">متطابق</span>';
            return `<tr>
              <td data-value="${o.order_number}" class="num"><strong>#${o.order_number}</strong><br><small style="color:var(--text-muted);">${fmtTime(o.created_at)}</small></td>
              <td><div class="cell-stack"><strong>${esc(r?.name_ar)}</strong><small>${esc(o.customer_name)} • ${paymentLabel(o.payment_method)}</small></div></td>
              <td>${d ? `<strong>${esc(d.full_name)}</strong>` : '<span class="badge badge-orange">غير مسند</span>'}</td>
              <td data-value="${o.invoice_total}" class="num"><strong>${fmtMoney(o.invoice_total)}</strong><br><small style="color:var(--text-muted);">توصيل: ${fmtMoney(o.delivery_fee)}</small></td>
              <td data-value="${fin.driverNet}" class="num"><strong style="color:var(--primary);">${fmtMoney2(fin.driverNet)}</strong></td>
              <td>${ocrB}</td>
              <td>${statusBadge(o.status)}</td>
              <td><button type="button" class="btn btn-xs btn-primary" data-open-order="${o.id}">إدارة الطلب</button></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>`;
    } else if (ordersSubMode === 'kanban') {
      const cols = [
        { key: 'available', title: 'في الرادار', badge: 'badge-orange' },
        { key: 'active', title: 'قيد الاستلام', badge: 'badge-blue' },
        { key: 'onway', title: 'في الطريق', badge: 'badge-purple' },
        { key: 'done', title: 'مكتمل / ملغي', badge: 'badge-green' }
      ];
      bodyHtml = `<div class="panel-body"><div class="kanban-grid">${cols.map(c => {
        const items = rows.filter(o => (window.SEKKA_ORDER_STATUS_META[o.status]?.kanban || 'available') === c.key);
        return `<div class="kanban-col"><div class="kanban-col-head"><span>${c.title}</span><span class="badge ${c.badge}">${items.length}</span></div>
          ${items.map(o => `<div class="order-mini-card" data-open-order="${o.id}">
            <div style="display:flex;justify-content:space-between;"><strong class="num">#${o.order_number}</strong><span class="num" style="color:var(--primary);font-weight:800;">${fmtMoney(o.invoice_total)}</span></div>
            <div style="font-size:0.85rem;font-weight:700;">${esc(getRest(o.restaurant_id)?.name_ar)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);">${esc(o.customer_name)} • ${o.distance_km} كم</div>
            ${statusBadge(o.status)}
          </div>`).join('')}</div>`;
      }).join('')}</div></div>`;
    } else {
      bodyHtml = `<div class="panel-body"><div class="live-map-layout">
        <div>
          <div class="cairo-map-frame"><div id="cairo-live-map" style="inline-size:100%;block-size:100%;"></div>
            <div class="map-overlay-chip"><span class="badge badge-purple">● مطاعم</span><span class="badge badge-green">● جاهز</span><span class="badge badge-orange">● نشط</span></div>
          </div>
          <p class="field-hint" style="margin-block-start:0.5rem;">خريطة حية لمدينة نصر ومصر الجديدة — اضغط على أي رقم طلب لفتح بطاقته.</p>
        </div>
        <div class="queue-list">${rows.filter(o => o.status !== 'CANCELLED').map(o => `<div class="queue-item" style="cursor:pointer;" data-open-order="${o.id}">
          <div class="cell-stack"><strong>#${o.order_number} — ${esc(getRest(o.restaurant_id)?.name_ar)}</strong><small>${esc(o.customer_name)} • ${o.distance_km} كم</small></div>${statusBadge(o.status)}</div>`).join('')}</div>
      </div></div>`;
    }

    return `<div class="panel">
      <div class="panel-head">
        <div class="toolbar">
          <div class="segmented">
            <button type="button" data-omode="table" aria-pressed="${ordersSubMode === 'table'}">جدول البيانات</button>
            <button type="button" data-omode="kanban" aria-pressed="${ordersSubMode === 'kanban'}">لوحة التوزيع</button>
            <button type="button" data-omode="map" aria-pressed="${ordersSubMode === 'map'}">خريطة القاهرة</button>
          </div>
          <select class="select" id="orders-status-filter" style="inline-size:auto;min-block-size:2.2rem;">
            <option value="ALL" ${ordersFilter === 'ALL' ? 'selected' : ''}>كل الحالات</option>
            ${Object.entries(window.SEKKA_ORDER_STATUS_META).map(([k, m]) => `<option value="${k}" ${ordersFilter === k ? 'selected' : ''}>${m.labelAr}</option>`).join('')}
          </select>
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-sm btn-outline" id="export-orders-csv">تصدير CSV</button>
          <button type="button" class="btn btn-sm btn-orange" id="view-new-order-btn">+ نشر طلب</button>
        </div>
      </div>
      ${bodyHtml}
    </div>`;
  }

  // ---- 3. Restaurants ----
  function viewRestaurants() {
    const q = globalSearch.trim().toLowerCase();
    const list = state.restaurants.filter(r => {
      if (restFilter !== 'ALL' && r.verification_status !== restFilter) return false;
      if (!q) return true;
      return `${r.name_ar} ${r.category_ar} ${r.owner_full_name_ar}`.toLowerCase().includes(q);
    });
    return `<div class="panel">
      <div class="panel-head">
        <div class="segmented">${[['ALL', 'الكل'], ['APPROVED', 'معتمد'], ['PENDING_REVIEW', 'قيد المراجعة'], ['NEEDS_CORRECTION', 'تصحيح'], ['SUSPENDED', 'موقوف']].map(([k, l]) => `<button type="button" data-rfilter="${k}" aria-pressed="${restFilter === k}">${l}</button>`).join('')}</div>
        <button type="button" class="btn btn-sm btn-primary" id="admin-add-rest-btn">+ تسجيل مطعم</button>
      </div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>المطعم</th><th>المالك</th><th>الفروع</th><th>الحالة</th><th>النشاط</th><th>إجراءات</th></tr></thead>
        <tbody>${list.map(r => `<tr>
          <td><div class="cell-stack"><strong>${esc(r.name_ar)}</strong><small>${esc(r.category_ar)} • <code dir="ltr">${esc(r.external_restaurant_id)}</code></small></div></td>
          <td><div class="cell-stack"><span>${esc(r.owner_full_name_ar)}</span><small class="num">${esc(r.contact_phone)}</small></div></td>
          <td class="num">${r.branches.filter(b => b.is_active).length} / ${r.branches.length}</td>
          <td>${verifBadge(r.verification_status)}</td>
          <td>${r.is_active ? '<span class="badge badge-green">مفعّل</span>' : '<span class="badge badge-neutral">متوقف</span>'}</td>
          <td><div class="row-actions">
            <button type="button" class="btn btn-xs btn-primary" data-open-rest="${r.id}">إدارة</button>
            ${r.verification_status !== 'APPROVED' ? `<button type="button" class="btn btn-xs btn-success" data-quick-approve-rest="${r.id}">اعتماد</button>` : ''}
          </div></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>`;
  }

  // ---- 4. Rest Docs & OCR ----
  function viewRestDocs() {
    return `<section class="panel"><div class="panel-head"><h2>مطابقة إيصالات OCR</h2></div><div class="panel-body"><div class="doc-grid">
      ${state.orders.filter(o => o.receipt).map(o => {
        const diff = o.receipt.ocr_extracted_amount - o.receipt.entered_invoice_amount;
        return `<div class="doc-card">
          <div style="display:flex;justify-content:space-between;"><strong class="num">طلب #${o.order_number}</strong><span class="badge ${o.receipt.verification_status === 'MISMATCH_FLAGGED' ? 'badge-red' : o.receipt.verification_status === 'PENDING_REVIEW' ? 'badge-amber' : 'badge-green'}">${esc(o.receipt.verification_status)}</span></div>
          <div class="doc-preview-stub"><span>${esc(getRest(o.restaurant_id)?.name_ar)}</span><small class="num">المدخل: ${fmtMoney(o.receipt.entered_invoice_amount)} | OCR: ${fmtMoney(o.receipt.ocr_extracted_amount)}</small>${diff !== 0 ? `<span style="color:var(--red-text);">فرق ${diff} ج.م</span>` : '<span style="color:var(--green-text);">متطابق ✓</span>'}</div>
          <div class="row-actions"><button type="button" class="btn btn-xs btn-success" data-ocr-verify="${o.id}">اعتماد</button><button type="button" class="btn btn-xs btn-danger-soft" data-ocr-flag="${o.id}">تعليم فرق</button></div>
        </div>`;
      }).join('')}
    </div></div></section>
    <section class="panel"><div class="panel-head"><h2>مستندات تسجيل المطاعم</h2></div><div class="panel-body"><div class="doc-grid">
      ${state.restaurantDocuments.map(doc => `<div class="doc-card">
        <div style="display:flex;justify-content:space-between;"><strong>${esc(window.SEKKA_DOC_TYPES[doc.document_type] || doc.document_type)}</strong>${verifBadge(doc.verification_status)}</div>
        <div class="doc-preview-stub"><span>${esc(getRest(doc.restaurant_id)?.name_ar)}</span><small class="num">${esc(doc.file_name)} • ${doc.size_kb} KB</small></div>
        <div class="row-actions">
          <button type="button" class="btn btn-xs btn-success" data-rdoc-act="${doc.id}" data-rdoc-status="APPROVED">اعتماد</button>
          <button type="button" class="btn btn-xs btn-outline" data-rdoc-act="${doc.id}" data-rdoc-status="NEEDS_CORRECTION">تصحيح</button>
          <button type="button" class="btn btn-xs btn-danger-soft" data-rdoc-act="${doc.id}" data-rdoc-status="REJECTED">رفض</button>
        </div>
      </div>`).join('')}
    </div></div></section>`;
  }

  // ---- 5. Notifications ----
  function viewNotifications() {
    return `<section class="grid-asymmetric">
      <div class="panel"><div class="panel-head"><h2>إرسال إشعار لتطبيق المطاعم</h2></div>
        <form class="panel-body" id="send-notif-form" style="display:grid;gap:0.9rem;">
          <div class="field"><label for="nt-target">المستلم</label><select class="select" id="nt-target"><option value="ALL">جميع المطاعم (بث عام)</option>${state.restaurants.map(r => `<option value="${r.id}">${esc(r.name_ar)}</option>`).join('')}</select></div>
          <div class="field"><label for="nt-type">النوع</label><select class="select" id="nt-type"><option value="POLICY">سياسة تشغيلية</option><option value="DOCUMENT_ACTION">مستندات</option><option value="OCR_ALERT">تنبيه إيصال</option><option value="SETTLEMENT">تسوية</option></select></div>
          <div class="field"><label for="nt-title">العنوان</label><input class="input" id="nt-title" required></div>
          <div class="field"><label for="nt-body">الرسالة</label><textarea class="textarea" id="nt-body" required></textarea></div>
          <button type="submit" class="btn btn-primary">إرسال الآن</button>
        </form>
      </div>
      <div class="panel"><div class="panel-head"><h2>سجل الإشعارات (${state.notifications.length})</h2></div>
        <div class="panel-body"><div class="queue-list">${state.notifications.map(n => `<div class="queue-item" style="display:grid;gap:0.3rem;">
          <div style="display:flex;justify-content:space-between;"><strong>${esc(n.title_ar)}</strong><small style="color:var(--text-muted);">${fmtTime(n.created_at)}</small></div>
          <p style="font-size:0.84rem;color:var(--text-muted);">${esc(n.body_ar)}</p>
        </div>`).join('')}</div></div>
      </div>
    </section>`;
  }

  // ---- 6. Drivers ----
  function viewDrivers() {
    const q = globalSearch.trim().toLowerCase();
    const list = state.drivers.filter(d => {
      if (driverFilter === 'ONLINE' && d.availability_status === 'offline') return false;
      if (driverFilter === 'PENDING' && d.account_status !== 'pending') return false;
      if (driverFilter === 'SUSPENDED' && d.account_status !== 'suspended') return false;
      if (!q) return true;
      return `${d.full_name} ${d.phone} ${d.vehicle_plate}`.toLowerCase().includes(q);
    });
    return `<div class="panel">
      <div class="panel-head">
        <div class="segmented">${[['ALL', 'الكل'], ['ONLINE', 'متصلون'], ['PENDING', 'معلّق'], ['SUSPENDED', 'موقوف']].map(([k, l]) => `<button type="button" data-dfilter="${k}" aria-pressed="${driverFilter === k}">${l}</button>`).join('')}</div>
        <button type="button" class="btn btn-sm btn-orange" id="admin-add-driver-btn">+ تسجيل مندوب</button>
      </div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>المندوب</th><th>المركبة</th><th>التوفر</th><th>الحساب</th><th>التقييم</th><th>الكاش</th><th>إجراءات</th></tr></thead>
        <tbody>${list.map(d => `<tr>
          <td><div class="cell-stack"><strong>${esc(d.full_name)}</strong><small class="num">${esc(d.phone)}</small></div></td>
          <td><div class="cell-stack"><span>${esc(d.vehicle_type)} — ${esc(d.vehicle_model)}</span><small>${esc(d.vehicle_plate)}</small></div></td>
          <td>${d.availability_status === 'online' ? '<span class="badge badge-green">متصل</span>' : d.availability_status === 'busy' ? '<span class="badge badge-orange">مشغول</span>' : '<span class="badge badge-neutral">غير متصل</span>'}</td>
          <td>${verifBadge(d.account_status)}</td>
          <td class="num">${d.rating ? `★ ${d.rating}` : 'جديد'} • ${d.completed_today}</td>
          <td class="num">${fmtMoney(d.cash_on_hand)}</td>
          <td><div class="row-actions">${d.account_status !== 'approved'
            ? `<button type="button" class="btn btn-xs btn-success" data-quick-approve-drv="${d.id}">اعتماد</button>`
            : `<button type="button" class="btn btn-xs btn-outline" data-drv-toggle-avail="${d.id}">${d.availability_status === 'offline' ? 'تفعيل' : 'فصل'}</button>
               <button type="button" class="btn btn-xs btn-danger-soft" data-drv-suspend="${d.id}">إيقاف</button>`}</div></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </div>
    <div class="panel"><div class="panel-head"><h2>أحداث الرادار (driver_order_events)</h2></div>
      <div class="panel-body"><div class="queue-list">${state.driverEvents.map(ev => `<div class="queue-item">
        <div class="cell-stack"><strong>طلب #${ev.order_number} — ${esc(ev.driver_name)}</strong><small>${esc(ev.detail)}</small></div>
        <span class="badge badge-purple">${esc(ev.event_type)}</span>
      </div>`).join('')}</div></div>
    </div>`;
  }

  // ---- 7. Driver Docs ----
  function viewDriverDocs() {
    return `<section class="panel"><div class="panel-head"><h2>توثيق أوراق المناديب</h2></div><div class="panel-body"><div class="doc-grid">
      ${state.driverDocuments.map(doc => {
        const d = getDriver(doc.driver_id);
        return `<div class="doc-card">
          <div style="display:flex;justify-content:space-between;"><strong>${esc(window.SEKKA_DOC_TYPES[doc.document_type] || doc.document_type)}</strong>${verifBadge(doc.verification_status)}</div>
          <div class="doc-preview-stub"><span>${esc(d?.full_name)}</span><small>${esc(d?.vehicle_plate || '')}</small></div>
          <div class="row-actions">
            <button type="button" class="btn btn-xs btn-success" data-ddoc-act="${doc.id}" data-ddoc-status="verified">توثيق</button>
            <button type="button" class="btn btn-xs btn-danger-soft" data-ddoc-act="${doc.id}" data-ddoc-status="rejected">رفض</button>
          </div>
        </div>`;
      }).join('')}
    </div></div></section>`;
  }

  // ---- 8. Website CMS Control Center (NEW!) ----
  function viewWebsiteCms() {
    const cms = state.websiteConfig;
    return `
      <section class="panel">
        <div class="panel-head">
          <h2>التحكم المباشر في واجهة الموقع العام (index.html)</h2>
          <a href="${window.__SEKKA_SINGLE_FILE__ ? '#public' : 'index.html'}" target="${window.__SEKKA_SINGLE_FILE__ ? '_self' : '_blank'}" class="btn btn-sm btn-orange" id="cms-preview-site-btn">معاينة الموقع العام ↗</a>
        </div>
        <form class="panel-body" id="cms-main-form" style="display:grid;gap:1.1rem;">
          <div class="grid-2">
            <label class="toggle-row">
              <span><strong>شريط الإعلانات العلوي</strong><br><small style="color:var(--text-muted);">عرض رسالة ترحيب أو عرض خاص أعلى الموقع</small></span>
              <input type="checkbox" id="cms-ann-on" ${cms.announcementEnabled ? 'checked' : ''}>
            </label>
            <label class="toggle-row">
              <span><strong>وضع الصيانة المؤقتة</strong><br><small style="color:var(--text-muted);">إغلاق واجهة الزائرين مؤقتاً برسالة صيانة</small></span>
              <input type="checkbox" id="cms-maint-on" ${cms.maintenanceMode ? 'checked' : ''}>
            </label>
            <label class="toggle-row">
              <span><strong>استقبال تسجيل المطاعم الجديدة</strong><br><small style="color:var(--text-muted);">السماح للمطاعم بتقديم طلبات انضمام</small></span>
              <input type="checkbox" id="cms-signup-rest" ${cms.allowRestaurantSignup ? 'checked' : ''}>
            </label>
            <label class="toggle-row">
              <span><strong>استقبال انضمام المناديب الجدد</strong><br><small style="color:var(--text-muted);">السماح للمناديب بتقديم طلبات انضمام</small></span>
              <input type="checkbox" id="cms-signup-drv" ${cms.allowDriverSignup ? 'checked' : ''}>
            </label>
          </div>

          <div class="field">
            <label for="cms-ann-text">نص شريط الإعلانات</label>
            <input class="input" id="cms-ann-text" value="${esc(cms.announcementText)}">
          </div>

          <div class="form-grid-2">
            <div class="field"><label for="cms-in-hero-a">عنوان الواجهة الرئيسية (الجزء الأول)</label><input class="input" id="cms-in-hero-a" value="${esc(cms.heroTitleA)}" required></div>
            <div class="field"><label for="cms-in-hero-b">العنوان البرتقالي البارز</label><input class="input" id="cms-in-hero-b" value="${esc(cms.heroTitleB)}" required></div>
          </div>

          <div class="field">
            <label for="cms-in-lead">النص التعريفي في الواجهة الرئيسية</label>
            <textarea class="textarea" id="cms-in-lead" required>${esc(cms.heroLead)}</textarea>
          </div>

          <div class="form-grid-2">
            <div class="field"><label for="cms-in-phone">هاتف الدعم الظاهر في الفوتر</label><input class="input num" dir="ltr" id="cms-in-phone" value="${esc(cms.supportPhone)}"></div>
            <div class="field"><label for="cms-in-email">بريد الدعم الظاهر في الفوتر</label><input class="input" dir="ltr" id="cms-in-email" value="${esc(cms.supportEmail)}"></div>
          </div>

          <div class="field">
            <label for="cms-in-areas">مناطق التغطية (سطر لكل منطقة)</label>
            <textarea class="textarea" id="cms-in-areas">${esc((cms.coverageAreas || []).join('\n'))}</textarea>
          </div>

          <div class="field">
            <span class="field-label">إظهار / إخفاء أقسام الصفحة الرئيسية</span>
            <div style="display:flex;flex-wrap:wrap;gap:0.65rem;">
              ${[['ecosystem', 'تطبيقات سِكّة'], ['journey', 'رحلة الطلب (6 خطوات)'], ['calculator', 'حاسبة العمولات'], ['security', 'الأمان والخصوصية'], ['faq', 'الأسئلة الشائعة']].map(([k, lbl]) => `
                <label class="badge badge-purple" style="padding:0.45rem 0.85rem;cursor:pointer;">
                  <input type="checkbox" data-cms-sec="${k}" ${cms.sections?.[k] !== false ? 'checked' : ''} style="margin-inline-end:0.35rem;">${lbl}
                </label>`).join('')}
            </div>
          </div>

          <div style="display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-primary">حفظ ونشر التغييرات على الموقع فوراً</button>
          </div>
        </form>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>إدارة الأسئلة الشائعة للموقع (${cms.faqs.length})</h2></div>
        <div class="panel-body" style="display:grid;gap:1rem;">
          <div class="queue-list">
            ${cms.faqs.map(f => `<div class="queue-item">
              <div class="cell-stack"><strong>${esc(f.q)}</strong><small>${esc(f.a)}</small></div>
              <button type="button" class="btn btn-xs btn-danger-soft" data-del-faq="${f.id}">حذف</button>
            </div>`).join('')}
          </div>
          <form id="cms-add-faq-form" style="display:grid;gap:0.7rem;padding-top:0.75rem;border-top:1px solid var(--border-subtle);">
            <div class="field"><label for="new-faq-q">سؤال جديد</label><input class="input" id="new-faq-q" required placeholder="مثال: ما هي مواعيد التسوية الأسبوعية؟"></div>
            <div class="field"><label for="new-faq-a">الإجابة</label><textarea class="textarea" id="new-faq-a" required placeholder="اكتب الإجابة الواضحة للزائرين…"></textarea></div>
            <div><button type="submit" class="btn btn-sm btn-orange">+ إضافة سؤال للموقع</button></div>
          </form>
        </div>
      </section>`;
  }

  // ---- 9. Finance ----
  function viewFinance() {
    const ps = state.platformSettings;
    const settled = state.settlements.filter(s => s.scope === settlementScope);
    return `<section class="panel">
      <div class="panel-head"><h2>إعدادات العمولات (platform_settings)</h2><span class="badge badge-purple">على قيمة الطعام فقط</span></div>
      <form class="panel-body" id="commission-settings-form" style="display:grid;gap:1rem;">
        <div class="form-grid-2">
          <div class="field"><label for="cs-rest">عمولة المطعم (%)</label><input class="input num" type="number" id="cs-rest" min="0" max="100" step="0.5" value="${ps.restaurant_commission_percent}" required></div>
          <div class="field"><label for="cs-drv">عمولة المندوب (%)</label><input class="input num" type="number" id="cs-drv" min="0" max="100" step="0.5" value="${ps.driver_commission_percent}" required></div>
        </div>
        <div class="field"><label for="cs-policy">سياسة التحصيل</label>
          <select class="select" id="cs-policy">
            <option value="DRIVER_COLLECTS_FOR_RESTAURANT" ${ps.invoice_collection_policy === 'DRIVER_COLLECTS_FOR_RESTAURANT' ? 'selected' : ''}>DRIVER_COLLECTS_FOR_RESTAURANT</option>
            <option value="RESTAURANT_SETTLED_DIRECTLY" ${ps.invoice_collection_policy === 'RESTAURANT_SETTLED_DIRECTLY' ? 'selected' : ''}>RESTAURANT_SETTLED_DIRECTLY</option>
            <option value="PENDING_DECISION" ${ps.invoice_collection_policy === 'PENDING_DECISION' ? 'selected' : ''}>PENDING_DECISION</option>
          </select>
        </div>
        <div style="display:flex;justify-content:flex-end;"><button type="submit" class="btn btn-primary">حفظ وتطبيق على الموقع والطلبات</button></div>
      </form>
    </section>
    <section class="panel">
      <div class="panel-head">
        <div class="segmented">
          <button type="button" data-sscope="restaurant" aria-pressed="${settlementScope === 'restaurant'}">تسويات المطاعم</button>
          <button type="button" data-sscope="driver" aria-pressed="${settlementScope === 'driver'}">تسويات المناديب</button>
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-sm btn-outline" id="export-settlements-csv">تصدير CSV</button>
          <button type="button" class="btn btn-sm btn-orange" id="generate-settlement-btn">+ دفعة جديدة</button>
        </div>
      </div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>الجهة</th><th>الفترة</th><th>الطلبات</th><th>الفواتير</th><th>العمولة</th><th>الحالة</th><th>إجراء</th></tr></thead>
        <tbody>${settled.map(s => `<tr>
          <td><strong>${esc(s.entity_name)}</strong></td>
          <td class="num" style="font-size:0.8rem;">${esc(s.period)}</td>
          <td class="num">${s.orders_count}</td>
          <td class="num">${fmtMoney(s.invoice_volume)}</td>
          <td class="num"><strong style="color:var(--primary);">${fmtMoney2(s.commission_due)}</strong></td>
          <td>${esc(s.status)}</td>
          <td>${s.status !== 'SETTLED' ? `<button type="button" class="btn btn-xs btn-success" data-settle-pay="${s.id}">اعتماد السداد</button>` : '<span style="color:var(--green-text);font-weight:700;">مقفلة ✓</span>'}</td>
        </tr>`).join('')}</tbody>
      </table></div>
    </section>`;
  }

  // ---- 10. Audit ----
  function viewAudit() {
    return `<section class="panel">
      <div class="panel-head"><h2>سجل العمليات والأمان (${state.auditLog.length})</h2><button type="button" class="btn btn-sm btn-outline" id="export-audit-csv">تصدير CSV</button></div>
      <div class="table-scroll"><table class="data-table">
        <thead><tr><th>التوقيت</th><th>المسؤول</th><th>النطاق</th><th>الإجراء</th><th>الهدف</th><th>التفاصيل</th></tr></thead>
        <tbody>${state.auditLog.map(a => `<tr><td>${fmtTime(a.at)}</td><td><strong>${esc(a.actor)}</strong></td><td><span class="badge badge-purple">${esc(a.scope)}</span></td><td>${esc(a.action)}</td><td>${esc(a.target)}</td><td style="color:var(--text-muted);">${esc(a.note)}</td></tr>`).join('')}</tbody>
      </table></div>
    </section>`;
  }

  // ---- 11. Settings (Google OAuth + Dual Supabase + Theme) ----
  function viewSettings() {
    const cfg = window.SekkaSupabaseClient.loadConfig();
    const gcfg = window.SekkaAuth.loadAuthConfig();
    const curMeta = document.querySelector('meta[name="color-scheme"]').content;
    const savedTheme = curMeta === 'light' ? 'light' : curMeta === 'dark' ? 'dark' : 'system';
    const originHint = location.origin && location.origin !== 'null' ? location.origin : 'https://ffartka7-boop.github.io';

    return `
      <section class="panel">
        <div class="panel-head">
          <h2>ربط تسجيل دخول Google الحقيقي على الجهاز (Google Identity Services)</h2>
          <span class="badge ${gcfg.googleClientId ? 'badge-green' : 'badge-amber'}">${gcfg.googleClientId ? 'مربوط بـ Google' : 'وضع المعاينة'}</span>
        </div>
        <form class="panel-body" id="google-auth-cfg-form" style="display:grid;gap:0.9rem;">
          <div class="field">
            <label for="g-client-id">Google OAuth Web Client ID (عام وآمن للواجهة)</label>
            <input class="input" id="g-client-id" dir="ltr" value="${esc(gcfg.googleClientId)}" placeholder="1234567890-xxxxxxxx.apps.googleusercontent.com">
            <span class="field-hint">من Google Cloud Console → Credentials → OAuth Client ID (Web) أضف <code dir="ltr">${esc(originHint)}</code> في Authorized JavaScript origins. بمجرد الحفظ سيعمل زر «المتابعة بحساب Google» مباشرة مع حسابات Google المسجّلة على جهازك.</span>
          </div>
          <label class="toggle-row">
            <span><strong>أو استخدام Google OAuth عبر Supabase Auth</strong><br><small style="color:var(--text-muted);">يتطلب تفعيل مزوّد Google في لوحة Supabase لمشروع المطاعم</small></span>
            <input type="checkbox" id="g-use-sb" ${gcfg.useSupabaseGoogleOAuth ? 'checked' : ''}>
          </label>
          <div><button type="submit" class="btn btn-sm btn-primary">حفظ إعدادات Google Sign-In</button></div>
        </form>
      </section>

      <section class="grid-2">
        <div class="panel">
          <div class="panel-head"><h2>ربط مشروع سِكّة للمطاعم (Supabase)</h2></div>
          <form class="panel-body" id="sb-rest-form" style="display:grid;gap:0.85rem;">
            <div class="field"><label for="sbr-url">Project URL</label><input class="input" id="sbr-url" dir="ltr" value="${esc(cfg.restaurants.url)}" placeholder="https://xxxx.supabase.co"></div>
            <div class="field"><label for="sbr-key">Publishable / Anon Key (عام فقط)</label><input class="input" id="sbr-key" dir="ltr" value="${esc(cfg.restaurants.anonKey)}" placeholder="sb_publishable_..."></div>
            <div style="display:flex;gap:0.5rem;"><button type="submit" class="btn btn-sm btn-primary">حفظ</button><button type="button" class="btn btn-sm btn-outline" id="test-sb-rest">اختبار</button></div>
            <div id="test-sb-rest-out" class="field-hint"></div>
          </form>
        </div>

        <div class="panel">
          <div class="panel-head"><h2>ربط مشروع سِكّة للتوصيل (مستقل)</h2></div>
          <form class="panel-body" id="sb-deliv-form" style="display:grid;gap:0.85rem;">
            <div class="field"><label for="sbd-url">Project URL</label><input class="input" id="sbd-url" dir="ltr" value="${esc(cfg.delivery.url)}" placeholder="https://xxxx.supabase.co"></div>
            <div class="field"><label for="sbd-key">Publishable / Anon Key (عام فقط)</label><input class="input" id="sbd-key" dir="ltr" value="${esc(cfg.delivery.anonKey)}" placeholder="sb_publishable_..."></div>
            <div style="display:flex;gap:0.5rem;"><button type="submit" class="btn btn-sm btn-orange">حفظ</button><button type="button" class="btn btn-sm btn-outline" id="test-sb-deliv">اختبار</button></div>
            <div id="test-sb-deliv-out" class="field-hint"></div>
          </form>
        </div>
      </section>

      <section class="grid-2">
        <div class="panel">
          <div class="panel-head"><h2>المظهر والنسخ الاحتياطي</h2></div>
          <div class="panel-body" style="display:grid;gap:1rem;">
            <div class="segmented" style="inline-size:fit-content;">
              <button type="button" data-theme-set="system" aria-pressed="${savedTheme === 'system'}">تلقائي (النظام)</button>
              <button type="button" data-theme-set="light" aria-pressed="${savedTheme === 'light'}">فاتح</button>
              <button type="button" data-theme-set="dark" aria-pressed="${savedTheme === 'dark'}">داكن</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
              <button type="button" class="btn btn-sm btn-outline" id="export-json-btn">تنزيل نسخة JSON</button>
              <button type="button" class="btn btn-sm btn-danger-soft" id="reset-sandbox-btn">إعادة ضبط البيانات الافتراضية</button>
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>كود SQL لحماية صلاحية المالك في الخادم</h2><button type="button" class="btn btn-xs btn-outline" id="copy-rls-btn">نسخ</button></div>
          <div class="panel-body"><pre class="code-box" dir="ltr">${esc(window.SekkaSupabaseClient.ADMIN_RLS_SNIPPET)}</pre></div>
        </div>
      </section>`;
  }

  // --- Bind Events ---
  function bindCurrentViewEvents(root) {
    root.querySelectorAll('[data-jump]').forEach(el => el.addEventListener('click', () => navigateView(el.dataset.jump)));
    root.querySelectorAll('[data-open-order]').forEach(el => el.addEventListener('click', () => openOrderModal(el.dataset.openOrder)));
    root.querySelectorAll('[data-open-rest]').forEach(el => el.addEventListener('click', () => openRestaurantModal(el.dataset.openRest)));

    root.querySelectorAll('[data-quick-approve-rest]').forEach(el => el.addEventListener('click', () => {
      const r = getRest(el.dataset.quickApproveRest);
      if (!r) return;
      r.verification_status = 'APPROVED'; r.is_active = true; r.branches.forEach(b => b.is_active = true);
      logAudit('المطاعم', 'اعتماد مطعم', r.name_ar, 'تفعيل الحساب والفروع');
      saveState(); toast(`تم اعتماد «${r.name_ar}»`, 'success'); renderDashboard();
    }));

    root.querySelectorAll('[data-quick-approve-drv]').forEach(el => el.addEventListener('click', () => {
      const d = getDriver(el.dataset.quickApproveDrv);
      if (!d) return;
      d.account_status = 'approved'; d.verification_status = 'verified'; d.availability_status = 'online';
      logAudit('التوصيل', 'اعتماد مندوب', d.full_name, 'تفعيل متصلاً');
      saveState(); toast(`تم اعتماد المندوب «${d.full_name}»`, 'success'); renderDashboard();
    }));

    if (currentView === 'overview') {
      const cw = document.getElementById('chart-weekly');
      const cd = document.getElementById('chart-donut');
      if (cw) window.SekkaCharts.renderWeeklyBarChart(cw, state.dailySeries);
      if (cd) window.SekkaCharts.renderStatusDonut(cd, {
        searching: state.orders.filter(o => o.status === 'SEARCHING_FOR_DRIVER').length,
        active: state.orders.filter(o => ['ACCEPTED', 'DRIVER_HEADING_TO_RESTAURANT', 'DRIVER_ARRIVED_AT_RESTAURANT', 'PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER'].includes(o.status)).length,
        delivered: state.orders.filter(o => ['DELIVERED', 'COMPLETED'].includes(o.status)).length,
        cancelled: state.orders.filter(o => o.status === 'CANCELLED').length
      });
    }

    if (currentView === 'orders') {
      root.querySelectorAll('[data-omode]').forEach(b => b.addEventListener('click', () => { ordersSubMode = b.dataset.omode; renderDashboard(); }));
      document.getElementById('orders-status-filter')?.addEventListener('change', (e) => { ordersFilter = e.target.value; renderDashboard(); });
      document.getElementById('view-new-order-btn')?.addEventListener('click', openNewOrderModal);
      document.getElementById('export-orders-csv')?.addEventListener('click', () => exportCsv('sekka-orders.csv', ['رقم الطلب', 'المطعم', 'العميل', 'الفاتورة', 'الحالة'], getFilteredOrders().map(o => [o.order_number, getRest(o.restaurant_id)?.name_ar, o.customer_name, o.invoice_total, o.status])));
      wireSortableTable(document.getElementById('orders-table'));
      const mapEl = document.getElementById('cairo-live-map');
      if (mapEl) window.SekkaCharts.renderCairoLiveMap(mapEl, state, openOrderModal);
    }

    if (currentView === 'restaurants') {
      root.querySelectorAll('[data-rfilter]').forEach(b => b.addEventListener('click', () => { restFilter = b.dataset.rfilter; renderDashboard(); }));
      document.getElementById('admin-add-rest-btn')?.addEventListener('click', () => openRegisterModal('restaurant'));
    }

    if (currentView === 'rest-docs') {
      root.querySelectorAll('[data-ocr-verify]').forEach(b => b.addEventListener('click', () => {
        const o = state.orders.find(x => x.id === b.dataset.ocrVerify);
        if (o) { o.receipt.verification_status = 'VERIFIED_BY_ADMIN'; logAudit('المطاعم', 'اعتماد OCR', `#${o.order_number}`, 'VERIFIED_BY_ADMIN'); saveState(); toast('تم اعتماد الإيصال', 'success'); renderDashboard(); }
      }));
      root.querySelectorAll('[data-ocr-flag]').forEach(b => b.addEventListener('click', () => {
        const o = state.orders.find(x => x.id === b.dataset.ocrFlag);
        if (o) { o.receipt.verification_status = 'MISMATCH_FLAGGED'; saveState(); toast('تم تعليم فرق في الإيصال', 'orange'); renderDashboard(); }
      }));
      root.querySelectorAll('[data-rdoc-act]').forEach(b => b.addEventListener('click', () => {
        const doc = state.restaurantDocuments.find(x => x.id === b.dataset.rdocAct);
        if (doc) { doc.verification_status = b.dataset.rdocStatus; saveState(); toast('تم تحديث حالة المستند', 'success'); renderDashboard(); }
      }));
    }

    if (currentView === 'notifications') {
      document.getElementById('send-notif-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        state.notifications.unshift({ id: 'nt-' + Date.now(), restaurant_id: document.getElementById('nt-target').value, type: document.getElementById('nt-type').value, title_ar: document.getElementById('nt-title').value.trim(), body_ar: document.getElementById('nt-body').value.trim(), is_read: false, created_at: new Date().toISOString() });
        saveState(); toast('تم إرسال الإشعار بنجاح', 'success'); renderDashboard();
      });
    }

    if (currentView === 'drivers') {
      root.querySelectorAll('[data-dfilter]').forEach(b => b.addEventListener('click', () => { driverFilter = b.dataset.dfilter; renderDashboard(); }));
      document.getElementById('admin-add-driver-btn')?.addEventListener('click', () => openRegisterModal('driver'));
      root.querySelectorAll('[data-drv-toggle-avail]').forEach(b => b.addEventListener('click', () => {
        const d = getDriver(b.dataset.drvToggleAvail);
        if (d) { d.availability_status = d.availability_status === 'offline' ? 'online' : 'offline'; saveState(); renderDashboard(); }
      }));
      root.querySelectorAll('[data-drv-suspend]').forEach(b => b.addEventListener('click', () => {
        const d = getDriver(b.dataset.drvSuspend);
        if (d) { d.account_status = 'suspended'; d.availability_status = 'offline'; logAudit('التوصيل', 'إيقاف مندوب', d.full_name, 'suspended'); saveState(); toast(`تم إيقاف ${d.full_name}`, 'orange'); renderDashboard(); }
      }));
    }

    if (currentView === 'driver-docs') {
      root.querySelectorAll('[data-ddoc-act]').forEach(b => b.addEventListener('click', () => {
        const doc = state.driverDocuments.find(x => x.id === b.dataset.ddocAct);
        if (doc) { doc.verification_status = b.dataset.ddocStatus; saveState(); toast('تم تحديث حالة مستند المندوب', 'success'); renderDashboard(); }
      }));
    }

    if (currentView === 'website-cms') {
      if (window.__SEKKA_SINGLE_FILE__) {
        document.getElementById('cms-preview-site-btn')?.addEventListener('click', (e) => {
          e.preventDefault();
          window.__SEKKA_SWITCH_TO_PUBLIC__?.();
        });
      }
      document.getElementById('cms-main-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const cms = state.websiteConfig;
        cms.announcementEnabled = document.getElementById('cms-ann-on').checked;
        cms.maintenanceMode = document.getElementById('cms-maint-on').checked;
        cms.allowRestaurantSignup = document.getElementById('cms-signup-rest').checked;
        cms.allowDriverSignup = document.getElementById('cms-signup-drv').checked;
        cms.announcementText = document.getElementById('cms-ann-text').value.trim();
        cms.heroTitleA = document.getElementById('cms-in-hero-a').value.trim();
        cms.heroTitleB = document.getElementById('cms-in-hero-b').value.trim();
        cms.heroLead = document.getElementById('cms-in-lead').value.trim();
        cms.supportPhone = document.getElementById('cms-in-phone').value.trim();
        cms.supportEmail = document.getElementById('cms-in-email').value.trim();
        cms.coverageAreas = document.getElementById('cms-in-areas').value.split('\n').map(s => s.trim()).filter(Boolean);
        root.querySelectorAll('[data-cms-sec]').forEach(chk => { cms.sections[chk.dataset.cmsSec] = chk.checked; });
        logAudit('الموقع العام', 'تحديث إعدادات الموقع CMS', 'index.html', cms.maintenanceMode ? 'تفعيل الصيانة' : 'نشر التعديلات');
        saveState();
        toast('تم حفظ ونشر تعديلات الموقع العام فوراً!', 'success');
      });
      root.querySelectorAll('[data-del-faq]').forEach(b => b.addEventListener('click', () => {
        state.websiteConfig.faqs = state.websiteConfig.faqs.filter(f => f.id !== b.dataset.delFaq);
        saveState(); toast('تم حذف السؤال'); renderDashboard();
      }));
      document.getElementById('cms-add-faq-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        state.websiteConfig.faqs.push({ id: 'faq-' + Date.now(), q: document.getElementById('new-faq-q').value.trim(), a: document.getElementById('new-faq-a').value.trim() });
        logAudit('الموقع العام', 'إضافة سؤال شائع', 'FAQ', 'تم النشر على الموقع');
        saveState(); toast('تمت إضافة السؤال للموقع بنجاح', 'success'); renderDashboard();
      });
    }

    if (currentView === 'finance') {
      document.getElementById('commission-settings-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        state.platformSettings.restaurant_commission_percent = Number(document.getElementById('cs-rest').value);
        state.platformSettings.driver_commission_percent = Number(document.getElementById('cs-drv').value);
        state.platformSettings.invoice_collection_policy = document.getElementById('cs-policy').value;
        logAudit('المالية', 'تحديث نسب العمولات', 'platform_settings', `${state.platformSettings.restaurant_commission_percent}% / ${state.platformSettings.driver_commission_percent}%`);
        saveState(); toast('تم تحديث نسب العمولات بنجاح!', 'success'); renderDashboard();
      });
      root.querySelectorAll('[data-sscope]').forEach(b => b.addEventListener('click', () => { settlementScope = b.dataset.sscope; renderDashboard(); }));
      root.querySelectorAll('[data-settle-pay]').forEach(b => b.addEventListener('click', () => {
        const s = state.settlements.find(x => x.id === b.dataset.settlePay);
        if (s) { s.status = 'SETTLED'; logAudit('المالية', 'اعتماد تسوية', s.entity_name, fmtMoney2(s.commission_due)); saveState(); toast('تم اعتماد السداد', 'success'); renderDashboard(); }
      }));
      document.getElementById('generate-settlement-btn')?.addEventListener('click', () => {
        const ent = settlementScope === 'restaurant' ? state.restaurants[0] : state.drivers[0];
        state.settlements.unshift({ id: 'st-' + Date.now(), scope: settlementScope, entity_id: ent.id, entity_name: settlementScope === 'restaurant' ? ent.name_ar : ent.full_name, period: '2026-12-25 → 2027-01-01', orders_count: 14, invoice_volume: 5400, delivery_fees: 790, commission_due: +(5400 * (settlementScope === 'restaurant' ? state.platformSettings.restaurant_commission_percent : state.platformSettings.driver_commission_percent) / 100).toFixed(2), status: 'OPEN' });
        saveState(); toast('تم إصدار دفعة تسوية جديدة', 'success'); renderDashboard();
      });
      document.getElementById('export-settlements-csv')?.addEventListener('click', () => exportCsv(`sekka-settlements-${settlementScope}.csv`, ['الجهة', 'الفترة', 'الطلبات', 'الفواتير', 'العمولة', 'الحالة'], state.settlements.filter(s => s.scope === settlementScope).map(s => [s.entity_name, s.period, s.orders_count, s.invoice_volume, s.commission_due, s.status])));
    }

    if (currentView === 'audit') {
      document.getElementById('export-audit-csv')?.addEventListener('click', () => exportCsv('sekka-audit.csv', ['التوقيت', 'المسؤول', 'النطاق', 'الإجراء', 'الهدف', 'التفاصيل'], state.auditLog.map(a => [a.at, a.actor, a.scope, a.action, a.target, a.note])));
    }

    if (currentView === 'settings') {
      document.getElementById('google-auth-cfg-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        window.SekkaAuth.saveAuthConfig({
          googleClientId: document.getElementById('g-client-id').value.trim(),
          useSupabaseGoogleOAuth: document.getElementById('g-use-sb').checked
        });
        logAudit('الأمان', 'تحديث إعدادات Google Sign-In', 'Google OAuth', 'تم الحفظ');
        saveState(); toast('تم حفظ إعدادات ربط Google بنجاح', 'success'); renderDashboard();
      });
      root.querySelectorAll('[data-theme-set]').forEach(b => b.addEventListener('click', () => { setColorScheme(b.dataset.themeSet); renderDashboard(); }));
      document.getElementById('sb-rest-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        try { const c = window.SekkaSupabaseClient.loadConfig(); c.restaurants.url = document.getElementById('sbr-url').value.trim(); c.restaurants.anonKey = document.getElementById('sbr-key').value.trim(); window.SekkaSupabaseClient.saveConfig(c); toast('تم الحفظ', 'success'); } catch (err) { toast(err.message, 'error'); }
      });
      document.getElementById('sb-deliv-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        try { const c = window.SekkaSupabaseClient.loadConfig(); c.delivery.url = document.getElementById('sbd-url').value.trim(); c.delivery.anonKey = document.getElementById('sbd-key').value.trim(); window.SekkaSupabaseClient.saveConfig(c); toast('تم الحفظ', 'success'); } catch (err) { toast(err.message, 'error'); }
      });
      document.getElementById('test-sb-rest')?.addEventListener('click', async () => { const r = await window.SekkaSupabaseClient.testConnection('restaurants'); document.getElementById('test-sb-rest-out').textContent = r.message; });
      document.getElementById('test-sb-deliv')?.addEventListener('click', async () => { const r = await window.SekkaSupabaseClient.testConnection('delivery'); document.getElementById('test-sb-deliv-out').textContent = r.message; });
      document.getElementById('copy-rls-btn')?.addEventListener('click', () => { navigator.clipboard?.writeText(window.SekkaSupabaseClient.ADMIN_RLS_SNIPPET); toast('تم نسخ الكود', 'success'); });
      document.getElementById('export-json-btn')?.addEventListener('click', () => { const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'sekka-backup.json'; a.click(); });
      document.getElementById('reset-sandbox-btn')?.addEventListener('click', () => { state = window.createSekkaSeedState(); saveState(); renderDashboard(); toast('تمت إعادة الضبط', 'orange'); });
    }
  }

  // --- Modals ---
  function openOrderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const r = getRest(o.restaurant_id);
    const fin = window.calcOrderFinancials(o.invoice_total, o.delivery_fee, state.platformSettings.restaurant_commission_percent, state.platformSettings.driver_commission_percent);
    const approvedDrivers = state.drivers.filter(d => d.account_status === 'approved');
    document.getElementById('order-modal-title').textContent = `إدارة الطلب #${o.order_number}`;
    document.getElementById('order-modal-body').innerHTML = `
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:0.5rem;">
        <div style="display:flex;gap:0.4rem;">${statusBadge(o.status)}<span class="badge badge-neutral">${paymentLabel(o.payment_method)}</span></div>
        <strong class="num" style="color:var(--primary);">كود التسليم: ${o.verification_code}</strong>
      </div>
      <div class="detail-kv-grid">
        <div class="detail-kv"><span>المطعم</span><strong>${esc(r?.name_ar)}</strong></div>
        <div class="detail-kv"><span>العميل</span><strong>${esc(o.customer_name)}</strong></div>
        <div class="detail-kv"><span>هاتف العميل</span><strong class="num">${o.phone_revealed ? esc(o.customer_phone_hidden) : 'مخفي 🔒'}</strong>${!o.phone_revealed ? `<button type="button" class="btn btn-xs btn-outline" id="om-reveal-phone" style="margin-top:0.35rem;">كشف مسجّل</button>` : ''}</div>
        <div class="detail-kv"><span>صافي المندوب</span><strong class="num" style="color:var(--primary);">${fmtMoney2(fin.driverNet)}</strong></div>
      </div>
      <div class="form-grid-2">
        <div class="field"><label for="om-driver-sel">تعيين مندوب</label><div style="display:flex;gap:0.4rem;"><select class="select" id="om-driver-sel"><option value="">— غير مسند —</option>${approvedDrivers.map(d => `<option value="${d.id}" ${o.assigned_driver_id === d.id ? 'selected' : ''}>${esc(d.full_name)}</option>`).join('')}</select><button type="button" class="btn btn-sm btn-primary" id="om-assign-btn">حفظ</button></div></div>
        <div class="field"><label for="om-code-input">إتمام بكود 4 أرقام</label><div style="display:flex;gap:0.4rem;"><input class="input num" id="om-code-input" maxlength="4" placeholder="${o.verification_code}"><button type="button" class="btn btn-sm btn-success" id="om-complete-btn">تأكيد</button></div></div>
      </div>
      <div><h3 style="font-size:0.9rem;margin-bottom:0.5rem;">السجل الزمني</h3><ul class="timeline-list">${o.history.map(h => `<li><span class="timeline-dot green"></span><div><strong>${esc(window.SEKKA_ORDER_STATUS_META[h.status]?.labelAr || h.status)}</strong> — <small>${fmtTime(h.at)}</small><div style="color:var(--text-muted);font-size:0.82rem;">${esc(h.note)}</div></div></li>`).join('')}</ul></div>`;

    document.getElementById('om-reveal-phone')?.addEventListener('click', () => { o.phone_revealed = true; logAudit('الأمان', 'كشف هاتف عميل', `#${o.order_number}`, 'Admin'); saveState(); openOrderModal(o.id); });
    document.getElementById('om-assign-btn')?.addEventListener('click', () => { const did = document.getElementById('om-driver-sel').value || null; o.assigned_driver_id = did; if (did && o.status === 'SEARCHING_FOR_DRIVER') o.status = 'ACCEPTED'; o.history.push({ status: o.status, at: new Date().toISOString(), note: did ? `إسناد إلى ${getDriver(did)?.full_name}` : 'فك الإسناد' }); saveState(); renderDashboard(); openOrderModal(o.id); toast('تم الحفظ', 'success'); });
    document.getElementById('om-complete-btn')?.addEventListener('click', () => { const c = document.getElementById('om-code-input').value.trim(); if (c !== o.verification_code) return toast('الكود غير مطابق!', 'error'); o.status = 'DELIVERED'; o.history.push({ status: 'DELIVERED', at: new Date().toISOString(), note: `تطابق كود العميل (${c})` }); saveState(); renderDashboard(); openOrderModal(o.id); toast('تم التسليم بنجاح!', 'success'); });
    const dlg = document.getElementById('order-modal'); if (!dlg.open) dlg.showModal();
  }

  function openRestaurantModal(restId) {
    const r = getRest(restId); if (!r) return;
    document.getElementById('entity-modal-title').textContent = `إدارة مطعم: ${r.name_ar}`;
    document.getElementById('entity-modal-body').innerHTML = `
      <div class="field"><label for="rm-status">قرار المراجعة</label><select class="select" id="rm-status">${['APPROVED', 'PENDING_REVIEW', 'NEEDS_CORRECTION', 'REJECTED', 'SUSPENDED'].map(s => `<option value="${s}" ${r.verification_status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="field"><label for="rm-pub-note">ملاحظات للمطعم</label><textarea class="textarea" id="rm-pub-note">${esc(r.administrator_notes_ar)}</textarea></div>
      <div class="field"><label for="rm-priv-note">ملاحظات داخلية سرية للإدارة</label><textarea class="textarea" id="rm-priv-note">${esc(r.internal_notes)}</textarea></div>
      <div style="display:flex;justify-content:flex-end;"><button type="button" class="btn btn-primary" id="rm-save-btn">حفظ</button></div>`;
    document.getElementById('rm-save-btn').addEventListener('click', () => {
      const next = document.getElementById('rm-status').value;
      r.verification_status = next; r.is_active = next === 'APPROVED'; r.branches.forEach(b => b.is_active = next === 'APPROVED');
      r.administrator_notes_ar = document.getElementById('rm-pub-note').value.trim(); r.internal_notes = document.getElementById('rm-priv-note').value.trim();
      logAudit('المطاعم', 'تحديث مراجعة', r.name_ar, next); saveState(); renderDashboard(); document.getElementById('entity-modal').close(); toast('تم الحفظ', 'success');
    });
    document.getElementById('entity-modal').showModal();
  }

  function openNewOrderModal() {
    const sel = document.getElementById('no-rest');
    sel.innerHTML = state.restaurants.filter(r => r.branches.length).map(r => `<option value="${r.id}">${esc(r.name_ar)}</option>`).join('');
    const upd = () => { const f = window.calcOrderFinancials(document.getElementById('no-food').value, document.getElementById('no-fee').value, state.platformSettings.restaurant_commission_percent, state.platformSettings.driver_commission_percent); document.getElementById('no-calc-preview').innerHTML = `<span>صافي المندوب: <strong>${fmtMoney2(f.driverNet)}</strong> • عمولة المطعم: <strong>${fmtMoney2(f.restaurantCommission)}</strong></span>`; };
    document.getElementById('no-food').oninput = upd; document.getElementById('no-fee').oninput = upd; upd();
    document.getElementById('new-order-modal').showModal();
  }

  function openRegisterModal(type = 'restaurant') {
    regType = type;
    document.querySelectorAll('[data-reg-type]').forEach(b => b.setAttribute('aria-pressed', b.dataset.regType === type));
    document.getElementById('reg-name-label').textContent = type === 'restaurant' ? 'اسم المطعم' : 'اسم المندوب';
    document.getElementById('reg-owner-label').textContent = type === 'restaurant' ? 'المالك' : 'موديل المركبة';
    document.getElementById('reg-extra-label').textContent = type === 'restaurant' ? 'التصنيف' : 'رقم اللوحة';
    document.getElementById('register-modal').showModal();
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.SekkaAuth.checkSupabaseOAuthRedirect();
    applyLang(lang);
    const hashView = location.hash.replace('#', '');
    if (VIEW_TITLES[hashView]) currentView = hashView;

    evaluateAccessGate();
    window.addEventListener('sekka-auth-change', evaluateAccessGate);
    window.addEventListener('storage', (e) => {
      if (e.key === window.SEKKA_STORAGE_KEY) { state = loadState(); if (window.SekkaAuth.getSession()?.isOwner) renderDashboard(); }
      if (e.key === 'sekka-google-session-v2') evaluateAccessGate();
    });

    document.querySelectorAll('#sidebar-nav .nav-item').forEach(btn => btn.addEventListener('click', () => navigateView(btn.dataset.view)));
    document.getElementById('sidebar-open-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.add('sidebar-open'));
    document.getElementById('sidebar-close-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('sidebar-scrim')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('global-search-input')?.addEventListener('input', (e) => { globalSearch = e.target.value; if (['orders', 'restaurants', 'drivers'].includes(currentView)) renderDashboard(); });
    document.getElementById('dash-theme-btn')?.addEventListener('click', toggleThemeTwoState);
    document.getElementById('dash-lang-btn')?.addEventListener('click', () => applyLang(lang === 'ar' ? 'en' : 'ar'));
    document.getElementById('admin-signout-btn')?.addEventListener('click', () => { window.SekkaAuth.signOut(); toast('تم تسجيل الخروج من لوحة التحكم'); });
    document.getElementById('new-order-btn')?.addEventListener('click', openNewOrderModal);
    document.getElementById('no-cancel-btn')?.addEventListener('click', () => document.getElementById('new-order-modal').close());
    document.getElementById('new-order-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const restId = document.getElementById('no-rest').value;
      const r = getRest(restId);
      const num = Math.max(...state.orders.map(o => o.order_number), 2463) + 1;
      const inv = Number(document.getElementById('no-food').value);
      state.orders.unshift({ id: 'ord-' + num, order_number: num, restaurant_id: restId, branch_id: r.branches[0]?.id, assigned_driver_id: null, customer_name: document.getElementById('no-customer').value.trim(), customer_phone_hidden: document.getElementById('no-phone').value.trim(), phone_revealed: false, customer_address: document.getElementById('no-address').value.trim(), landmark_ar: '', customer_lat: 30.071, customer_lng: 31.341, invoice_total: inv, delivery_fee: Number(document.getElementById('no-fee').value), distance_km: 2.6, estimated_minutes: 13, payment_method: document.getElementById('no-payment').value, status: 'SEARCHING_FOR_DRIVER', verification_code: String(Math.floor(1000 + Math.random() * 9000)), pickup_code: '4420', items: [{ name: document.getElementById('no-items').value.trim(), qty: 1, price: inv }], receipt: { entered_invoice_amount: inv, ocr_extracted_amount: inv, verification_status: 'PENDING_REVIEW' }, created_at: new Date().toISOString(), history: [{ status: 'SEARCHING_FOR_DRIVER', at: new Date().toISOString(), note: 'نُشر من لوحة المالك' }] });
      saveState(); document.getElementById('new-order-modal').close(); navigateView('orders'); toast(`تم نشر الطلب #${num}`, 'success');
    });

    document.querySelectorAll('[data-reg-type]').forEach(b => b.addEventListener('click', () => openRegisterModal(b.dataset.regType)));
    document.getElementById('reg-cancel-btn')?.addEventListener('click', () => document.getElementById('register-modal').close());
    document.getElementById('register-form')?.addEventListener('submit', (e) => {
      if (window.__SEKKA_SINGLE_FILE__ && document.getElementById('bundle-admin-page')?.hidden) return;
      e.preventDefault();
      const name = document.getElementById('reg-name').value.trim();
      if (regType === 'restaurant') {
        state.restaurants.unshift({ id: 'rest-' + Date.now(), external_restaurant_id: 'EXT-REST-' + Math.floor(200 + Math.random() * 799), name_ar: name, category_ar: document.getElementById('reg-extra').value.trim(), owner_full_name_ar: document.getElementById('reg-owner').value.trim(), contact_phone: document.getElementById('reg-phone').value.trim(), email: '', verification_status: 'APPROVED', is_active: true, allow_resubmission: false, administrator_notes_ar: 'مضاف من المالك', internal_notes: '', branches: [{ id: 'br-' + Date.now(), name_ar: 'الفرع الرئيسي', address_ar: document.getElementById('reg-address').value.trim(), phone_number: document.getElementById('reg-phone').value.trim(), lat: 30.072, lng: 31.341, hours: '11 ص – 2 ص', is_primary: true, is_active: true }], created_at: new Date().toISOString() });
        saveState(); document.getElementById('register-modal').close(); navigateView('restaurants'); toast(`تمت إضافة «${name}»`, 'success');
      } else {
        state.drivers.unshift({ id: 'drv-' + Date.now(), full_name: name, phone: document.getElementById('reg-phone').value.trim(), vehicle_type: 'سكوتر', vehicle_model: document.getElementById('reg-owner').value.trim(), vehicle_plate: document.getElementById('reg-extra').value.trim(), account_status: 'approved', verification_status: 'verified', availability_status: 'online', rating: 5.0, completed_today: 0, cash_on_hand: 0, lat: 30.074, lng: 31.339 });
        saveState(); document.getElementById('register-modal').close(); navigateView('drivers'); toast(`تمت إضافة المندوب «${name}»`, 'success');
      }
      e.target.reset();
    });

    if (window.__SEKKA_SINGLE_FILE__) {
      document.getElementById('back-to-site-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        window.__SEKKA_SWITCH_TO_PUBLIC__?.();
      });
    }
  });
})();
