/* ============================================================================
   SEKKA UNIFIED PLATFORM — Mobile-First Live Database Admin Controller
   - Instant optimistic UI + live database synchronization (ZERO demo data)
   - 6 streamlined sections + mobile bottom nav + Pro Zoom/Rotate Doc Viewer
   - Full Controls for Sekka Food, Sekka Restaurants, Sekka Delivery, Website,
     Receipts/OCR, Settlements/Ledger, Live Fleet Map/Zones, Support & Auth Users
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  const fmtTime = (iso) => {
    if (!iso) return '—';
    try {
      const diff = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
      if (diff < 1) return 'الآن';
      if (diff < 60) return `منذ ${diff} د`;
      const h = Math.round(diff / 60);
      if (h < 24) return `منذ ${h} س`;
      return `منذ ${Math.round(h / 24)} ي`;
    } catch (_) { return '—'; }
  };

  const formatBytes = (bytes) => {
    const n = Number(bytes || 0);
    if (n <= 0) return '0 ك.ب';
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} ك.ب`;
    return `${(n / (1024 * 1024)).toFixed(1)} م.ب`;
  };

  const formatRemainingUntilPurge = (expiresIso) => {
    if (!expiresIso) return { text: 'تُحذف تلقائياً بعد ٣ أيام', tone: 'ok' };
    try {
      const remMs = new Date(expiresIso).getTime() - Date.now();
      if (!Number.isFinite(remMs)) return { text: 'تُحذف تلقائياً بعد ٣ أيام', tone: 'ok' };
      if (remMs <= 0) return { text: 'مستحقة للحذف التلقائي الآن', tone: 'expired' };
      const totalMins = Math.max(1, Math.round(remMs / 60000));
      const days = Math.floor(totalMins / 1440);
      const hours = Math.floor((totalMins % 1440) / 60);
      const minutes = totalMins % 60;
      const dur = days > 0 ? { days, hours } : (hours > 0 ? { hours, minutes } : { minutes });
      let label = '';
      if (typeof Intl !== 'undefined' && typeof Intl.DurationFormat === 'function') {
        try {
          label = new Intl.DurationFormat('ar-EG', { style: 'short' }).format(dur);
        } catch (_) {}
      }
      if (!label) {
        const parts = [];
        if (days > 0) parts.push(`${days} يوم`);
        if (hours > 0) parts.push(`${hours} س`);
        if (days === 0 && minutes > 0) parts.push(`${minutes} د`);
        label = parts.join(' و ') || 'أقل من دقيقة';
      }
      const tone = remMs <= 12 * 3600 * 1000 ? 'soon' : 'ok';
      return { text: `تُحذف تلقائياً خلال ${label}`, tone };
    } catch (_) {
      return { text: 'تُحذف تلقائياً بعد ٣ أيام', tone: 'ok' };
    }
  };

  let state = window.createEmptySekkaState();
  let currentView = 'overview';
  let subTab = {
    overview: 'orders',     // 'orders' | 'proofs' | 'receipts' | 'finance'
    orderFilter: 'ALL',     // 'ALL' | 'ACTIVE' | 'DONE' | 'RETURNED' | 'CANCELLED'
    proofFilter: 'ALL',     // 'ALL' | 'PICKUP' | 'DELIVERY' | 'PURGED'
    dispatch: 'all',        // 'all' | 'working' | 'at_limit' | 'available_slot'
    couriers: 'pending',    // 'pending' | 'changes' | 'approved' | 'all' | 'web' | 'support'
    partners: 'all',        // 'all' | 'restaurants' | 'supermarkets' | 'pending' | 'web'
    apps: 'controls',       // 'controls' | 'releases' | 'cms' | 'notify'
    system: 'users'         // 'users' | 'admins' | 'audit' | 'cleanup'
  };
  const ACTIVE_ORDER_SET = new Set([
    'ACCEPTED', 'DRIVER_ACCEPTED', 'DRIVER_HEADING_TO_RESTAURANT',
    'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT',
    'PICKED_UP', 'DRIVER_HEADING_TO_CUSTOMER', 'HEADING_TO_CUSTOMER',
    'RETURNING_TO_RESTAURANT'
  ]);
  const PRE_PICKUP_SET = new Set([
    'ACCEPTED', 'DRIVER_ACCEPTED', 'DRIVER_HEADING_TO_RESTAURANT',
    'DRIVER_ARRIVED_AT_RESTAURANT', 'DRIVER_ARRIVED_RESTAURANT'
  ]);
  const restLogoHtml = (url, name) => url
    ? `<img src="${esc(url)}" alt="${esc(name || 'مطعم')}" class="rest-logo-mini" loading="lazy">`
    : `<div class="rest-logo-fallback">${esc((name || 'م').trim().charAt(0))}</div>`;
  let searchText = '';
  let isLoading = false;
  let isBootstrapped = false;
  let activeMap = null;
  let fleetPollTimer = null;
  let dashboardSyncTimer = null;
  let mapFilters = { driverMode: 'working', showZones: true, showBranches: true, showOrders: true };

  // Pro Document Viewer State
  let viewerItems = [];
  let viewerIndex = 0;
  let viewerZoom = 1;
  let viewerRot = 0;
  let viewerPanX = 0;
  let viewerPanY = 0;

  const VIEW_TITLES = {
    overview: 'الرئيسية والطلبات',
    dispatch: 'التعيين الفردي وتتبع المناديب',
    map: 'الخريطة المباشرة والمناطق',
    couriers: 'المناديب والمستندات',
    partners: 'الشركاء والفروع',
    apps: 'التطبيقات والموقع',
    system: 'الإدارة والنظام'
  };

  function toast(msg, kind = 'default') {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind !== 'default' ? 'toast-' + kind : ''}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  function setSyncIndicator(text, mode = 'live') {
    const t = document.getElementById('sync-status-text');
    const dot = document.querySelector('#sync-status-line .live-dot');
    if (t) t.textContent = text;
    if (dot) dot.className = 'live-dot' + (mode === 'busy' ? ' busy' : mode === 'off' ? ' off' : '');
  }

  function statusBadge(status, metaMap = window.SEKKA_DOC_STATUS_META) {
    const m = metaMap[status] || { labelAr: status || '—', badge: 'muted' };
    return `<span class="badge badge-${m.badge}">${esc(m.labelAr)}</span>`;
  }

  function availBadge(av) {
    const m = window.SEKKA_AVAILABILITY_META[av] || window.SEKKA_AVAILABILITY_META.offline;
    return `<span class="badge badge-${m.badge}">${esc(m.labelAr)}</span>`;
  }

  function toggleTheme() {
    const meta = document.querySelector('meta[name="color-scheme"]');
    const current = meta.content === 'dark' || (meta.content === 'light dark' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    meta.content = next;
    try { localStorage.setItem('sekka-color-scheme', next); } catch (_) {}
    toast(next === 'dark' ? 'تم تفعيل الوضع الداكن' : 'تم تفعيل الوضع الفاتح');
  }

  // --- Live Cloud Sync ---
  async function loadLiveBootstrap(silent = false) {
    if (isLoading) return;
    isLoading = true;
    setSyncIndicator('جاري المزامنة...', 'busy');
    if (!isBootstrapped && !silent) {
      const content = document.getElementById('dash-content');
      if (content) content.innerHTML = `<div class="loading-banner">جاري تحميل البيانات المباشرة من سحابة سِكّة...</div>`;
    }
    try {
      const res = await window.SekkaApi.adminCall('bootstrap');
      const empty = window.createEmptySekkaState();
      state = {
        ...empty,
        me: res.me || null,
        serverTime: res.serverTime || new Date().toISOString(),
        drivers: res.drivers || [],
        restaurants: res.restaurants || [],
        orders: res.orders || [],
        orderReceipts: res.orderReceipts || [],
        restaurantLedger: res.restaurantLedger || [],
        restaurantSettlements: res.restaurantSettlements || [],
        driverSettlements: res.driverSettlements || [],
        driverChangeRequests: res.driverChangeRequests || [],
        returnRequests: res.returnRequests || [],
        proofRetention: res.proofRetention || empty.proofRetention,
        notifications: res.notifications || [],
        zones: res.zones || [],
        webApplications: res.webApplications || [],
        supportTickets: res.supportTickets || [],
        authUsers: res.authUsers || [],
        admins: res.admins || [],
        auditLogs: res.auditLogs || [],
        appControls: {
          ...empty.appControls,
          ...(res.appControls || {}),
          website_cms: {
            ...empty.appControls.website_cms,
            ...(res.appControls?.website_cms || {}),
            sections: {
              ...empty.appControls.website_cms.sections,
              ...(res.appControls?.website_cms?.sections || {})
            }
          },
          app_releases: {
            partnerApp: { ...empty.appControls.app_releases.partnerApp, ...(res.appControls?.app_releases?.partnerApp || {}) },
            deliveryApp: { ...empty.appControls.app_releases.deliveryApp, ...(res.appControls?.app_releases?.deliveryApp || {}) }
          }
        },
        platformSettings: { ...empty.platformSettings, ...(res.platformSettings || {}) }
      };
      if (res.me) window.SekkaAuth.updateSessionRoleFromServer(res.me);
      isBootstrapped = true;
      setSyncIndicator(`متصل مباشر • ${fmtTime(state.serverTime)}`, 'live');
      updateBadges();
      renderView();
    } catch (err) {
      if (err.code === 'SESSION_EXPIRED') {
        toast('انتهت جلسة Google — اضغط زر Google للمتابعة مجدداً.', 'orange');
        evaluateAccessGate();
      } else if (err.code === 'FORBIDDEN') {
        toast('هذا الحساب غير مصرح له بدخول لوحة التحكم.', 'error');
        evaluateAccessGate(true);
      } else {
        setSyncIndicator('تعذر الاتصال بالخادم', 'off');
        toast('خطأ في تحميل البيانات: ' + err.message, 'error');
        if (!isBootstrapped) {
          document.getElementById('dash-content').innerHTML = `
            <div class="empty-card">
              <strong>تعذر الاتصال بالخادم الآن</strong>
              <small>${esc(err.message)}</small>
              <button type="button" class="btn btn-primary btn-sm" id="retry-boot-btn">إعادة المحاولة</button>
            </div>`;
          document.getElementById('retry-boot-btn')?.addEventListener('click', () => loadLiveBootstrap());
        }
      }
    } finally {
      isLoading = false;
    }
  }

  // Instant-feel action runner: disables button, updates local state immediately on OK, then syncs quietly!
  async function runAction(action, payload, successMsg, { optimisticFn = null, triggerEl = null, fullRefresh = true } = {}) {
    let origText = '';
    if (triggerEl) {
      triggerEl.disabled = true;
      origText = triggerEl.textContent;
      if (triggerEl.tagName === 'BUTTON') triggerEl.textContent = '...';
    }
    setSyncIndicator('جاري التنفيذ...', 'busy');
    try {
      const res = await window.SekkaApi.adminCall(action, payload);
      if (optimisticFn) {
        try { optimisticFn(res); } catch (_) {}
        updateBadges();
        renderView();
      }
      if (successMsg) toast(successMsg, 'success');
      setSyncIndicator('تم التحديث لحظياً ✓', 'live');
      if (fullRefresh) {
        loadLiveBootstrap(true);
      }
      return res;
    } catch (err) {
      if (err.code === 'SESSION_EXPIRED') {
        toast('انتهت جلسة Google — يرجى تسجيل الدخول مجدداً', 'orange');
        evaluateAccessGate();
      } else {
        toast('تعذر تنفيذ العملية: ' + err.message, 'error');
        setSyncIndicator('خطأ في العملية', 'off');
      }
      return null;
    } finally {
      if (triggerEl && triggerEl.isConnected) {
        triggerEl.disabled = false;
        if (origText && triggerEl.tagName === 'BUTTON') triggerEl.textContent = origText;
      }
    }
  }

  function stopDashboardSync() {
    if (dashboardSyncTimer) { clearInterval(dashboardSyncTimer); dashboardSyncTimer = null; }
  }

  function startDashboardSync() {
    stopDashboardSync();
    dashboardSyncTimer = setInterval(() => {
      if (document.hidden || isLoading || !isBootstrapped || currentView === 'map') return;
      if (document.querySelector('dialog[open]')) return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.id !== 'global-search-input') return;
      loadLiveBootstrap(true);
    }, 15000);
  }

  function stopFleetPolling() {
    if (fleetPollTimer) { clearInterval(fleetPollTimer); fleetPollTimer = null; }
  }

  function startFleetPolling() {
    stopFleetPolling();
    fleetPollTimer = setInterval(async () => {
      if (currentView !== 'map' || document.hidden) return;
      try {
        const res = await window.SekkaApi.adminCall('fleet_live');
        const locMap = new Map((res.drivers || []).map(d => [d.id, d]));
        state.drivers = state.drivers.map(d => {
          const live = locMap.get(d.id);
          return live ? { ...d, availability_status: live.availability_status, location: live.location, updated_at: live.updated_at } : d;
        });
        if (Array.isArray(res.zones)) state.zones = res.zones;
        if (activeMap) activeMap.refresh(state);
        setSyncIndicator(`تحديث حي ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`, 'live');
        updateBadges();
        const listEl = document.getElementById('live-fleet-list');
        if (listEl) listEl.innerHTML = renderLiveFleetRowsHtml();
        bindFleetRowButtons();
      } catch (_) {}
    }, 10000);
  }

  // --- Official Google Access Gate ---
  async function evaluateAccessGate(forceDenied = false) {
    const gate = document.getElementById('owner-gate');
    const card = document.getElementById('owner-gate-card');
    const dash = document.getElementById('dashboard-view');
    const session = window.SekkaAuth.getSession();
    const backHref = window.SekkaAuth.getCanonicalRootUrl() || './';

    if (session && !forceDenied) {
      if (!session.canAccessAdmin && !session.serverVerifiedRole) {
        gate.hidden = false;
        dash.hidden = true;
        card.innerHTML = `
          <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
          <strong>جاري التحقق من صلاحيات حسابك...</strong>
          <p dir="ltr">${esc(session.email)}</p>`;
        const synced = await window.SekkaApi.syncCurrentUserRole();
        if (synced && synced.canAccessAdmin) { evaluateAccessGate(); return; }
        evaluateAccessGate(true);
        return;
      }

      if (session.canAccessAdmin) {
        gate.hidden = true;
        dash.hidden = false;
        renderOwnerSidebarCard(session);
        if (!isBootstrapped) loadLiveBootstrap();
        startDashboardSync();
        return;
      }
    }

    stopFleetPolling();
    stopDashboardSync();
    if (activeMap) { activeMap.destroy(); activeMap = null; }
    isBootstrapped = false;
    dash.hidden = true;
    gate.hidden = false;
    document.getElementById('dash-content').innerHTML = '';

    if (!session) {
      card.innerHTML = `
        <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
        <span class="badge badge-purple">الدخول الرسمي بحساب Google</span>
        <h1>لوحة تحكم منظومة سِكّة</h1>
        <p>سجّل الدخول بضغطة واحدة بحساب Google الرسمي للمالك أو المشرف المعتمد للتحكم المباشر بالتطبيقات والموقع.</p>
        <div id="gate-real-gis-slot" style="display:flex;justify-content:center;min-block-size:44px;"></div>
        <div class="gate-actions">
          <button type="button" class="btn-google btn-google-lg" id="gate-official-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>فتح صفحة تسجيل دخول Google الرسمية</span>
          </button>
          <a href="${esc(backHref)}" class="btn btn-outline">← العودة للموقع العام</a>
        </div>`;

      window.SekkaAuth.mountOfficialGoogleButton(
        card.querySelector('#gate-real-gis-slot'),
        () => evaluateAccessGate(),
        { size: 'large', width: 280, enableOneTap: true }
      );
      card.querySelector('#gate-official-google-btn').addEventListener('click', () => {
        window.SekkaAuth.startOfficialGoogleRedirect('admin');
      });
    } else {
      card.innerHTML = `
        <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
        <span class="badge badge-red">غير مصرح بالدخول</span>
        <h1>حسابك لا يملك صلاحية الإدارة</h1>
        <p>تم تسجيل الدخول بحساب <strong dir="ltr">${esc(session.email)}</strong> لكنه غير مضاف ضمن المالك أو المشرفين المعتمدين.</p>
        <div class="gate-actions">
          <button type="button" class="btn btn-primary" id="gate-switch-btn">تبديل حساب Google</button>
          <a href="${esc(backHref)}" class="btn btn-outline">العودة للموقع العام</a>
        </div>`;
      card.querySelector('#gate-switch-btn').addEventListener('click', () => {
        window.SekkaAuth.signOut();
        evaluateAccessGate();
      });
    }
  }

  function renderOwnerSidebarCard(session) {
    const el = document.getElementById('owner-sidebar-card');
    if (!el || !session) return;
    const init = esc((session.name || 'A').charAt(0).toUpperCase());
    const avatar = session.picture
      ? `<img src="${esc(session.picture)}" alt="">`
      : `<div class="owner-mini-avatar">${init}</div>`;
    el.innerHTML = `${avatar}
      <div class="owner-mini-meta">
        <strong>${esc(session.name)}</strong>
        <small>${esc(session.roleLabel || 'مالك المنصة')}</small>
      </div>`;
  }

  function updateBadges() {
    const activeOrders = state.orders.filter(o => !['DELIVERED', 'COMPLETED', 'CANCELLED', 'RETURNED_TO_RESTAURANT'].includes(o.status)).length;
    const unassignedOrders = state.orders.filter(o => ['SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER'].includes(o.status) && !o.assigned_driver_id).length;
    const workingDrivers = state.drivers.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const pendingChanges = (state.driverChangeRequests || []).filter(c => c.status === 'PENDING_REVIEW').length;
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending').length +
      pendingChanges +
      state.webApplications.filter(a => a.applicant_type === 'driver' && a.status === 'PENDING_REVIEW').length;
    const pendingPartners = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length +
      state.webApplications.filter(a => a.applicant_type !== 'driver' && a.status === 'PENDING_REVIEW').length;

    const setB = (id, count) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(count);
      el.hidden = count === 0;
    };
    setB('badge-orders', activeOrders);
    setB('badge-dispatch', unassignedOrders);
    setB('badge-live-drivers', workingDrivers);
    setB('badge-couriers', pendingDrivers);
    setB('badge-partners', pendingPartners);
    setB('mob-badge-dispatch', unassignedOrders);
    setB('mob-badge-live', workingDrivers);
    setB('mob-badge-couriers', pendingDrivers);
    setB('mob-badge-partners', pendingPartners);
  }

  function navigateView(view) {
    if (!VIEW_TITLES[view]) view = 'overview';
    if (currentView === 'map' && view !== 'map') {
      stopFleetPolling();
      if (activeMap) { activeMap.destroy(); activeMap = null; }
    }
    currentView = view;
    document.getElementById('dash-view-title').textContent = VIEW_TITLES[view];
    document.querySelectorAll('#sidebar-nav .nav-item, #mobile-bottom-nav .mob-nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.getElementById('dashboard-view').classList.remove('sidebar-open');
    history.replaceState(null, '', '#' + view);
    renderView();
  }

  // ============================================================================
  // PRO DOCUMENT VIEWER (Zoom + Rotate + Pan + Prev/Next + Instant Review/Delete)
  // ============================================================================
  function applyViewerTransform() {
    const img = document.getElementById('dv-img');
    const lbl = document.getElementById('dv-zoom-label');
    if (img) img.style.transform = `translate(${viewerPanX}px, ${viewerPanY}px) scale(${viewerZoom}) rotate(${viewerRot}deg)`;
    if (lbl) lbl.textContent = `${Math.round(viewerZoom * 100)}%`;
  }

  function renderViewerSlide() {
    const item = viewerItems[viewerIndex];
    if (!item) return;
    viewerZoom = 1; viewerRot = 0; viewerPanX = 0; viewerPanY = 0;

    document.getElementById('dv-title').textContent = item.label || 'معاينة المستند';
    document.getElementById('dv-meta').textContent = `${item.ownerName || ''} • ${viewerIndex + 1} / ${viewerItems.length}`;
    document.getElementById('dv-download').href = item.url || '#';

    const img = document.getElementById('dv-img');
    const pdf = document.getElementById('dv-pdf');
    const isPdf = (item.mime || '').includes('pdf') || (item.url || '').toLowerCase().includes('.pdf');
    if (isPdf) {
      img.hidden = true; pdf.hidden = false; pdf.src = item.url;
    } else {
      pdf.hidden = true; pdf.src = ''; img.hidden = false; img.src = item.url; applyViewerTransform();
    }

    document.getElementById('dv-prev').hidden = viewerItems.length <= 1;
    document.getElementById('dv-next').hidden = viewerItems.length <= 1;

    const footer = document.getElementById('dv-footer');
    let actionsHtml = '';
    if ((item.kind === 'driver_doc' || item.kind === 'restaurant_doc') && item.id) {
      actionsHtml = `
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-success" id="dv-approve">اعتماد المستند ✓</button>
          <button type="button" class="btn btn-sm btn-orange" id="dv-reject">رفض المستند ✕</button>
          <button type="button" class="btn btn-sm btn-danger" id="dv-delete">حذف الصورة 🗑</button>
        </div>`;
    } else if (item.kind === 'receipt' && item.id) {
      actionsHtml = `
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-success" id="dv-rec-ok">اعتماد الفاتورة ✓</button>
          <button type="button" class="btn btn-sm btn-orange" id="dv-rec-flag">فرق بالمبلغ ⚠</button>
        </div>`;
    } else if (item.kind === 'order_proof' && item.orderId && item.proofKind) {
      actionsHtml = `
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-danger" id="dv-proof-delete">حذف صورة الإثبات الآن 🗑</button>
        </div>`;
    }
    const proofExpiryInfo = item.kind === 'order_proof' && item.expiresAt
      ? formatRemainingUntilPurge(item.expiresAt)
      : null;
    footer.innerHTML = `
      <div style="display:flex;align-items:center;gap:0.5rem;flex-wrap:wrap;">
        ${item.status ? statusBadge(item.status) : ''}
        ${proofExpiryInfo ? `<span class="proof-expiry-pill ${proofExpiryInfo.tone}">${esc(proofExpiryInfo.text)}</span>` : ''}
        ${item.note ? `<small style="color:#FCA5A5;">${esc(item.note)}</small>` : ''}
      </div>
      ${actionsHtml}`;

    footer.querySelector('#dv-approve')?.addEventListener('click', async (e) => {
      if (item.kind === 'driver_doc') {
        const ok = await runAction('driver_document_review', { docId: item.id, status: 'verified' }, 'تم اعتماد المستند بنجاح ✓', {
          triggerEl: e.currentTarget,
          optimisticFn: () => {
            item.status = 'verified'; item.note = '';
            state.drivers.forEach(d => (d.documents || []).forEach(doc => { if (doc.id === item.id) { doc.verification_status = 'verified'; doc.rejection_reason = null; } }));
          }
        });
        if (ok) renderViewerSlide();
      } else if (item.kind === 'restaurant_doc') {
        const ok = await runAction('restaurant_document_review', { docId: item.id, status: 'APPROVED' }, 'تم اعتماد مستند الشريك ✓', {
          triggerEl: e.currentTarget,
          optimisticFn: () => {
            item.status = 'APPROVED'; item.note = '';
            state.restaurants.forEach(r => (r.documents || []).forEach(doc => { if (doc.id === item.id) { doc.verification_status = 'APPROVED'; doc.admin_note_ar = null; } }));
          }
        });
        if (ok) renderViewerSlide();
      }
    });

    footer.querySelector('#dv-reject')?.addEventListener('click', async (e) => {
      const reason = prompt('اكتب سبب الرفض (اختياري):', 'الصورة غير واضحة — يرجى إعادة التصوير');
      if (reason === null) return;
      if (item.kind === 'driver_doc') {
        const ok = await runAction('driver_document_review', { docId: item.id, status: 'rejected', rejection_reason: reason }, 'تم رفض المستند', {
          triggerEl: e.currentTarget,
          optimisticFn: () => {
            item.status = 'rejected'; item.note = reason;
            state.drivers.forEach(d => (d.documents || []).forEach(doc => { if (doc.id === item.id) { doc.verification_status = 'rejected'; doc.rejection_reason = reason; } }));
          }
        });
        if (ok) renderViewerSlide();
      } else if (item.kind === 'restaurant_doc') {
        const ok = await runAction('restaurant_document_review', { docId: item.id, status: 'REJECTED', admin_note_ar: reason }, 'تم رفض مستند الشريك', {
          triggerEl: e.currentTarget,
          optimisticFn: () => {
            item.status = 'REJECTED'; item.note = reason;
            state.restaurants.forEach(r => (r.documents || []).forEach(doc => { if (doc.id === item.id) { doc.verification_status = 'REJECTED'; doc.admin_note_ar = reason; } }));
          }
        });
        if (ok) renderViewerSlide();
      }
    });

    footer.querySelector('#dv-delete')?.addEventListener('click', async (e) => {
      if (!confirm('هل تريد حذف هذا المستند وصورته نهائياً من قاعدة البيانات؟')) return;
      const act = item.kind === 'driver_doc' ? 'driver_document_delete' : 'restaurant_document_delete';
      const ok = await runAction(act, { docId: item.id }, 'تم حذف المستند نهائياً ✓', {
        triggerEl: e.currentTarget,
        optimisticFn: () => {
          state.drivers.forEach(d => { d.documents = (d.documents || []).filter(doc => doc.id !== item.id); });
          state.restaurants.forEach(r => { r.documents = (r.documents || []).filter(doc => doc.id !== item.id); });
        }
      });
      if (ok) {
        viewerItems.splice(viewerIndex, 1);
        if (!viewerItems.length) document.getElementById('doc-viewer-modal').close();
        else { viewerIndex = Math.min(viewerIndex, viewerItems.length - 1); renderViewerSlide(); }
      }
    });

    footer.querySelector('#dv-rec-ok')?.addEventListener('click', async (e) => {
      const ok = await runAction('receipt_review', { receiptId: item.id, verification_status: 'VERIFIED_BY_ADMIN' }, 'تم اعتماد الفاتورة ✓', {
        triggerEl: e.currentTarget,
        optimisticFn: () => { item.status = 'VERIFIED_BY_ADMIN'; state.orderReceipts.forEach(r => { if (r.id === item.id) r.verification_status = 'VERIFIED_BY_ADMIN'; }); }
      });
      if (ok) renderViewerSlide();
    });

    footer.querySelector('#dv-rec-flag')?.addEventListener('click', async (e) => {
      const ok = await runAction('receipt_review', { receiptId: item.id, verification_status: 'MISMATCH_FLAGGED' }, 'تم تسجيل فرق مبلغ بالفاتورة', {
        triggerEl: e.currentTarget,
        optimisticFn: () => { item.status = 'MISMATCH_FLAGGED'; state.orderReceipts.forEach(r => { if (r.id === item.id) r.verification_status = 'MISMATCH_FLAGGED'; }); }
      });
      if (ok) renderViewerSlide();
    });

    footer.querySelector('#dv-proof-delete')?.addEventListener('click', async (e) => {
      if (!confirm('حذف صورة الإثبات هذه نهائياً من التخزين الآن؟')) return;
      const nowIso = new Date().toISOString();
      const ok = await runAction('order_proof_delete', { orderId: item.orderId, kind: item.proofKind }, 'تم حذف صورة الإثبات نهائياً ✓', {
        triggerEl: e.currentTarget,
        optimisticFn: () => {
          const ord = state.orders.find(x => x.id === item.orderId);
          if (ord) {
            if (item.proofKind === 'pickup') {
              ord.pickup_proof_photo_path = null;
              ord.pickup_proof_url = '';
              ord.pickup_proof_expires_at = null;
              ord.pickup_proof_purged_at = nowIso;
            } else {
              ord.delivery_proof_photo_path = null;
              ord.delivery_proof_url = '';
              ord.delivery_proof_expires_at = null;
              ord.delivery_proof_purged_at = nowIso;
            }
          }
        }
      });
      if (ok) {
        viewerItems.splice(viewerIndex, 1);
        if (!viewerItems.length) document.getElementById('doc-viewer-modal').close();
        else { viewerIndex = Math.min(viewerIndex, viewerItems.length - 1); renderViewerSlide(); }
      }
    });
  }

  function openDocViewer(items, startIndex = 0) {
    viewerItems = (items || []).filter(i => i && i.url);
    if (!viewerItems.length) return toast('لا توجد صورة متاحة للعرض', 'orange');
    viewerIndex = Math.max(0, Math.min(startIndex, viewerItems.length - 1));
    renderViewerSlide();
    const dlg = document.getElementById('doc-viewer-modal');
    if (!dlg.open) dlg.showModal();
  }

  function wireDocumentViewerControls() {
    document.getElementById('dv-zoom-in').addEventListener('click', () => { viewerZoom = Math.min(4, +(viewerZoom + 0.35).toFixed(2)); applyViewerTransform(); });
    document.getElementById('dv-zoom-out').addEventListener('click', () => { viewerZoom = Math.max(0.5, +(viewerZoom - 0.35).toFixed(2)); applyViewerTransform(); });
    document.getElementById('dv-rot-right').addEventListener('click', () => { viewerRot = (viewerRot + 90) % 360; applyViewerTransform(); });
    document.getElementById('dv-rot-left').addEventListener('click', () => { viewerRot = (viewerRot - 90 + 360) % 360; applyViewerTransform(); });
    document.getElementById('dv-reset').addEventListener('click', () => { viewerZoom = 1; viewerRot = 0; viewerPanX = 0; viewerPanY = 0; applyViewerTransform(); });
    document.getElementById('dv-close').addEventListener('click', () => document.getElementById('doc-viewer-modal').close());
    document.getElementById('dv-prev').addEventListener('click', () => { viewerIndex = (viewerIndex - 1 + viewerItems.length) % viewerItems.length; renderViewerSlide(); });
    document.getElementById('dv-next').addEventListener('click', () => { viewerIndex = (viewerIndex + 1) % viewerItems.length; renderViewerSlide(); });

    const stage = document.getElementById('dv-stage');
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      viewerZoom = Math.max(0.5, Math.min(4, +(viewerZoom + (e.deltaY < 0 ? 0.2 : -0.2)).toFixed(2)));
      applyViewerTransform();
    }, { passive: false });

    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      dragging = true; sx = e.clientX; sy = e.clientY; ox = viewerPanX; oy = viewerPanY;
      stage.setPointerCapture?.(e.pointerId);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      viewerPanX = ox + (e.clientX - sx);
      viewerPanY = oy + (e.clientY - sy);
      applyViewerTransform();
    });
    const stopDrag = () => { dragging = false; };
    stage.addEventListener('pointerup', stopDrag);
    stage.addEventListener('pointercancel', stopDrag);
    stage.addEventListener('dblclick', () => { viewerZoom = viewerZoom > 1.2 ? 1 : 2.2; viewerPanX = 0; viewerPanY = 0; applyViewerTransform(); });
  }

  function renderView() {
    const root = document.getElementById('dash-content');
    if (!root) return;
    if (currentView !== 'map') {
      stopFleetPolling();
      if (activeMap) { activeMap.destroy(); activeMap = null; }
    }
    if (currentView === 'overview') return renderOverviewView(root);
    if (currentView === 'dispatch') return renderDispatchView(root);
    if (currentView === 'map') return renderMapView(root);
    if (currentView === 'couriers') return renderCouriersView(root);
    if (currentView === 'partners') return renderPartnersView(root);
    if (currentView === 'apps') return renderAppsView(root);
    if (currentView === 'system') return renderSystemView(root);
  }

  // ============================================================================
  // 1. OVERVIEW, LIVE ORDERS, RECEIPTS & FINANCIAL SETTLEMENTS
  // ============================================================================
  function renderOverviewView(root) {
    const workingDrivers = state.drivers.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending').length;
    const pendingChanges = (state.driverChangeRequests || []).filter(c => c.status === 'PENDING_REVIEW').length;
    const pendingPartners = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length;
    const pendingWeb = state.webApplications.filter(a => a.status === 'PENDING_REVIEW').length;
    const totalPending = pendingDrivers + pendingChanges + pendingPartners + pendingWeb;
    const activeOrders = state.orders.filter(o => !['DELIVERED', 'COMPLETED', 'CANCELLED', 'RETURNED_TO_RESTAURANT'].includes(o.status));
    const ac = state.appControls;
    const otab = subTab.overview;

    root.innerHTML = `
      <section class="kpi-strip">
        <div class="kpi-card green">
          <span class="kpi-card-label">مناديب شغالون الآن</span>
          <strong class="kpi-card-val num">${workingDrivers}</strong>
          <span class="kpi-card-sub">من إجمالي ${state.drivers.length} مندوب</span>
        </div>
        <div class="kpi-card orange">
          <span class="kpi-card-label">بانتظار المراجعة</span>
          <strong class="kpi-card-val num">${totalPending}</strong>
          <span class="kpi-card-sub">${pendingDrivers} مندوب • ${pendingPartners} شريك • ${pendingWeb} موقع</span>
        </div>
        <div class="kpi-card purple">
          <span class="kpi-card-label">طلبات توصيل نشطة</span>
          <strong class="kpi-card-val num">${activeOrders.length}</strong>
          <span class="kpi-card-sub">الإجمالي: ${state.orders.length} طلب</span>
        </div>
        <div class="kpi-card blue">
          <span class="kpi-card-label">الشركاء والمناطق</span>
          <strong class="kpi-card-val num">${state.restaurants.length}</strong>
          <span class="kpi-card-sub">${state.zones.filter(z => z.is_active).length} منطقة نشطة</span>
        </div>
      </section>

      ${totalPending > 0 ? `
      <section class="panel" style="border-color:rgba(244,122,38,0.45);background:color-mix(in srgb,var(--surface) 94%, var(--brand-orange));">
        <div class="panel-head">
          <div>
            <strong>يوجد ${totalPending} طلب تسجيل بمستندات بانتظار المراجعة</strong>
            <div style="font-size:0.8rem;color:var(--text-muted);">اضغط للمعاينة المباشرة وتكبير المستندات والاعتماد الفوري</div>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            ${pendingDrivers > 0 ? `<button type="button" class="btn btn-sm btn-orange" id="go-pending-drivers">مراجعة المناديب (${pendingDrivers})</button>` : ''}
            ${pendingChanges > 0 ? `<button type="button" class="btn btn-sm btn-orange" id="go-pending-changes">تعديلات صور/مستندات (${pendingChanges})</button>` : ''}
            ${pendingPartners > 0 ? `<button type="button" class="btn btn-sm btn-primary" id="go-pending-partners">مراجعة الشركاء (${pendingPartners})</button>` : ''}
          </div>
        </div>
      </section>` : ''}

      <section class="panel">
        <div class="panel-head"><h2>التحكم السريع بالتطبيقات والموقع (لحظي)</h2></div>
        <div class="master-grid">
          ${renderMasterToggleHtml('sekka_food_enabled', 'تطبيق سِكّة فود', ac.sekka_food_enabled)}
          ${renderMasterToggleHtml('sekka_restaurants_enabled', 'تطبيق سِكّة مطاعم', ac.sekka_restaurants_enabled)}
          ${renderMasterToggleHtml('sekka_delivery_enabled', 'تطبيق المندوب', ac.sekka_delivery_enabled)}
          ${renderMasterToggleHtml('website_enabled', 'الموقع العام', ac.website_enabled)}
        </div>
      </section>

      <div class="subtabs-bar">
        <button type="button" class="subtab-pill ${otab === 'orders' ? 'active' : ''}" data-ovt="orders">الطلبات المباشرة <span class="subtab-count">${state.orders.length}</span></button>
        <button type="button" class="subtab-pill ${otab === 'proofs' ? 'active' : ''}" data-ovt="proofs">صور الإثبات (٣ أيام) <span class="subtab-count">${state.orders.reduce((acc, o) => acc + (o.pickup_proof_url ? 1 : 0) + (o.delivery_proof_url ? 1 : 0), 0)}</span></button>
        <button type="button" class="subtab-pill ${otab === 'receipts' ? 'active' : ''}" data-ovt="receipts">مراجعة الفواتير <span class="subtab-count">${state.orderReceipts.length}</span></button>
        <button type="button" class="subtab-pill ${otab === 'finance' ? 'active' : ''}" data-ovt="finance">التسويات والعمولات <span class="subtab-count">${state.restaurantSettlements.length + state.driverSettlements.length}</span></button>
      </div>
      <div id="overview-sub-body"></div>`;

    root.querySelector('#go-pending-drivers')?.addEventListener('click', () => { subTab.couriers = 'pending'; navigateView('couriers'); });
    root.querySelector('#go-pending-changes')?.addEventListener('click', () => { subTab.couriers = 'changes'; navigateView('couriers'); });
    root.querySelector('#go-pending-partners')?.addEventListener('click', () => { subTab.partners = 'pending'; navigateView('partners'); });
    root.querySelectorAll('[data-ovt]').forEach(b => b.addEventListener('click', () => { subTab.overview = b.dataset.ovt; renderOverviewView(root); }));

    root.querySelectorAll('[data-master-toggle]').forEach(inp => {
      inp.addEventListener('change', async () => {
        const key = inp.dataset.masterToggle;
        const val = inp.checked;
        await runAction('app_controls_save', {
          appControls: { [key]: val },
          auditNote: `${val ? 'تشغيل' : 'إيقاف'} ${key}`
        }, val ? 'تم التشغيل فوراً ✓' : 'تم الإيقاف فوراً ✓', {
          triggerEl: inp,
          fullRefresh: false,
          optimisticFn: () => { state.appControls[key] = val; }
        });
      });
    });

    const subBody = root.querySelector('#overview-sub-body');
    if (otab === 'orders') renderOrdersSubTab(subBody, activeOrders.length);
    else if (otab === 'proofs') renderProofsSubTab(subBody);
    else if (otab === 'receipts') renderReceiptsSubTab(subBody);
    else if (otab === 'finance') renderFinanceSubTab(subBody);
  }

  function renderProofsSubTab(container) {
    const filter = subTab.proofFilter || 'ALL';
    const pr = state.proofRetention || { retentionDays: 3, stats: null, recentRuns: [] };
    const stats = pr.stats || {};
    const retentionDays = Number(pr.retentionDays || stats.retention_days || 3);
    const recentRuns = Array.isArray(pr.recentRuns) ? pr.recentRuns : [];

    const proofEntries = [];
    for (const o of state.orders) {
      if (o.pickup_proof_url) {
        proofEntries.push({
          order: o,
          kind: 'pickup',
          label: 'إثبات استلام الطلب من المطعم',
          url: o.pickup_proof_url,
          uploadedAt: o.pickup_proof_uploaded_at || o.picked_up_at || o.created_at,
          expiresAt: o.pickup_proof_expires_at,
          purgedAt: null
        });
      } else if (o.pickup_proof_purged_at) {
        proofEntries.push({
          order: o,
          kind: 'pickup',
          label: 'إثبات استلام الطلب من المطعم',
          url: '',
          uploadedAt: o.pickup_proof_uploaded_at || o.picked_up_at || o.created_at,
          expiresAt: null,
          purgedAt: o.pickup_proof_purged_at
        });
      }
      if (o.delivery_proof_url) {
        proofEntries.push({
          order: o,
          kind: 'delivery',
          label: 'إثبات تسليم الطلب عند العميل',
          url: o.delivery_proof_url,
          uploadedAt: o.delivery_proof_uploaded_at || o.delivered_at || o.created_at,
          expiresAt: o.delivery_proof_expires_at,
          purgedAt: null
        });
      } else if (o.delivery_proof_purged_at) {
        proofEntries.push({
          order: o,
          kind: 'delivery',
          label: 'إثبات تسليم الطلب عند العميل',
          url: '',
          uploadedAt: o.delivery_proof_uploaded_at || o.delivered_at || o.created_at,
          expiresAt: null,
          purgedAt: o.delivery_proof_purged_at
        });
      }
    }

    const activeItems = proofEntries.filter(p => Boolean(p.url));
    const pickupCount = activeItems.filter(p => p.kind === 'pickup').length;
    const deliveryCount = activeItems.filter(p => p.kind === 'delivery').length;
    const purgedCount = proofEntries.filter(p => !p.url && Boolean(p.purgedAt)).length;

    const filtered = proofEntries.filter(item => {
      if (filter === 'ALL' && !item.url) return false;
      if (filter === 'PICKUP' && (!item.url || item.kind !== 'pickup')) return false;
      if (filter === 'DELIVERY' && (!item.url || item.kind !== 'delivery')) return false;
      if (filter === 'PURGED' && item.url) return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        const o = item.order;
        return `${o.order_reference_number || ''} ${o.order_number || ''} ${o.restaurant_name || ''} ${o.driver_name || ''} ${o.customer_name || ''}`.toLowerCase().includes(q);
      }
      return true;
    });

    const cronActive = stats.cron_active !== false;
    const lastRun = recentRuns[0] || null;

    container.innerHTML = `
      <div style="display:grid;gap:0.85rem;">
        <section class="proof-retention-banner">
          <div class="proof-retention-meta">
            <strong>مراجعة صور إثبات الاستلام والتسليم (للإدارة فقط — حذف تلقائي كل ${retentionDays} أيام)</strong>
            <small>
              الصور المرفوعة من المناديب تظهر هنا فقط للمراجعة الإدارية ولا تظهر في تطبيق المطعم.
              • الجدولة الآلية: ${cronActive ? 'مفعّلة (فحص كل ٦ ساعات ✓)' : 'غير مفعّلة'}
              • المخزن حالياً: <span class="num">${Number(stats.active_files_count ?? activeItems.length)}</span> صورة (${formatBytes(stats.total_size_bytes)})
              ${Number(stats.expired_files_count || 0) > 0 ? `• بانتظار الحذف: <strong class="num" style="color:#C2410C;">${Number(stats.expired_files_count)}</strong>` : ''}
            </small>
            ${lastRun ? `<small>آخر تنظيف تلقائي/يدوي: ${fmtTime(lastRun.executed_at)} — ${esc(lastRun.details_ar || '')}</small>` : ''}
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-orange" id="proofs-cleanup-now-btn">حذف الصور المنتهية (+${retentionDays} أيام) الآن</button>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head">
            <h2>معرض صور الإثبات (${filtered.length})</h2>
            <div class="subtabs-bar">
              <button type="button" class="subtab-pill ${filter === 'ALL' ? 'active' : ''}" data-pf="ALL">النشطة <span class="subtab-count">${activeItems.length}</span></button>
              <button type="button" class="subtab-pill ${filter === 'PICKUP' ? 'active' : ''}" data-pf="PICKUP">الاستلام من المطعم <span class="subtab-count">${pickupCount}</span></button>
              <button type="button" class="subtab-pill ${filter === 'DELIVERY' ? 'active' : ''}" data-pf="DELIVERY">التسليم للعميل <span class="subtab-count">${deliveryCount}</span></button>
              <button type="button" class="subtab-pill ${filter === 'PURGED' ? 'active' : ''}" data-pf="PURGED">المحذوفة تلقائياً <span class="subtab-count">${purgedCount}</span></button>
            </div>
          </div>
          ${filtered.length === 0
            ? `<div class="empty-card">
                <strong>${filter === 'PURGED' ? 'لا توجد صور محذوفة بعد' : 'لا توجد صور إثبات نشطة حالياً'}</strong>
                <small>فور تصوير المندوب لاستلام الطلب من المطعم أو تسليمه للعميل، ستظهر الصور هنا فوراً للمراجعة وتُحذف تلقائياً بعد مرور ${retentionDays} أيام.</small>
              </div>`
            : `<div class="entity-grid">${filtered.map(item => {
                const o = item.order;
                const shortNum = o.order_number ? `#${o.order_number}` : `#${o.id.slice(0, 6)}`;
                const exp = item.url ? formatRemainingUntilPurge(item.expiresAt) : { text: `تم حذف الصورة ${fmtTime(item.purgedAt)}`, tone: 'purged' };
                return `
                  <article class="entity-card">
                    <div class="entity-head">
                      <div class="entity-title-row">
                        ${restLogoHtml(o.restaurant_logo_url, o.restaurant_name)}
                        <div class="entity-meta">
                          <strong>${esc(item.label)}</strong>
                          <small>طلب ${esc(shortNum)} ${o.order_reference_number ? `• ${esc(o.order_reference_number)}` : ''} • ${fmtTime(item.uploadedAt)}</small>
                        </div>
                      </div>
                      <span class="badge ${item.kind === 'pickup' ? 'badge-blue' : 'badge-green'}">${item.kind === 'pickup' ? 'استلام' : 'تسليم'}</span>
                    </div>
                    ${item.url ? `
                      <div class="proof-thumb-tile clickable" data-proof-open="${esc(o.id)}::${item.kind}">
                        <div class="proof-thumb-media">
                          <img src="${esc(item.url)}" alt="${esc(item.label)}" loading="lazy">
                        </div>
                        <div class="proof-thumb-body">
                          <span class="proof-expiry-pill ${exp.tone}">${esc(exp.text)}</span>
                        </div>
                      </div>` : `
                      <div class="proof-purged-box">
                        <strong>تم حذف صورة الإثبات من التخزين</strong>
                        <span>${esc(exp.text)} التزاماً بسياسة الاحتفاظ (${retentionDays} أيام)</span>
                      </div>`}
                    <div class="entity-info-chips">
                      <span class="info-chip">المطعم: ${esc(o.restaurant_name || '—')}</span>
                      <span class="info-chip">المندوب: ${esc(o.driver_name || '—')}</span>
                      <span class="info-chip">العميل: ${esc(o.customer_name || '—')}</span>
                    </div>
                    <div class="entity-actions">
                      ${item.url ? `<button type="button" class="btn btn-sm btn-primary" data-proof-open="${esc(o.id)}::${item.kind}">تكبير للمراجعة</button>` : ''}
                      <button type="button" class="btn btn-sm btn-outline" data-proof-order="${esc(o.id)}">تفاصيل الطلب</button>
                      ${item.url ? `<button type="button" class="btn btn-sm btn-danger" data-proof-del="${esc(o.id)}::${item.kind}">حذف الآن</button>` : ''}
                    </div>
                  </article>`;
              }).join('')}</div>`}
        </section>

        ${recentRuns.length ? `
          <section class="panel">
            <div class="panel-head"><h3>سجل عمليات الحذف التلقائي واليدوي لصور الإثبات (${recentRuns.length})</h3></div>
            <div style="display:grid;gap:0.4rem;">
              ${recentRuns.slice(0, 8).map(r => `
                <div class="cleanup-run-row">
                  <div>
                    <strong>${r.trigger_source === 'admin_manual' ? 'تنظيف يدوي من الإدارة' : 'حذف تلقائي مجدول (كل ٦ ساعات)'}</strong>
                    <span class="badge ${r.status === 'SUCCESS' ? 'badge-green' : r.status === 'PARTIAL' ? 'badge-orange' : 'badge-red'}" style="margin-inline-start:0.35rem;">${r.status === 'SUCCESS' ? 'ناجح ✓' : r.status === 'PARTIAL' ? 'جزئي' : 'فشل'}</span>
                    <div style="font-size:0.74rem;color:var(--text-muted);">${esc(r.details_ar || '')} ${r.freed_bytes ? `• تم توفير ${formatBytes(r.freed_bytes)}` : ''}</div>
                  </div>
                  <small style="color:var(--text-muted);">${fmtTime(r.executed_at)}</small>
                </div>`).join('')}
            </div>
          </section>` : ''}
      </div>`;

    container.querySelectorAll('[data-pf]').forEach(b => b.addEventListener('click', () => {
      subTab.proofFilter = b.dataset.pf;
      renderProofsSubTab(container);
    }));
    container.querySelectorAll('[data-proof-open]').forEach(el => el.addEventListener('click', () => {
      const [oid, kind] = el.dataset.proofOpen.split('::');
      openOrderProofViewer(oid, kind);
    }));
    container.querySelectorAll('[data-proof-order]').forEach(btn => btn.addEventListener('click', () => {
      openOrderModal(btn.dataset.proofOrder);
    }));
    container.querySelectorAll('[data-proof-del]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('حذف صورة الإثبات هذه نهائياً من التخزين الآن؟')) return;
      const [orderId, kind] = btn.dataset.proofDel.split('::');
      const nowIso = new Date().toISOString();
      await runAction('order_proof_delete', { orderId, kind }, 'تم حذف صورة الإثبات نهائياً ✓', {
        triggerEl: btn,
        optimisticFn: () => {
          const ord = state.orders.find(x => x.id === orderId);
          if (ord) {
            if (kind === 'pickup') {
              ord.pickup_proof_photo_path = null;
              ord.pickup_proof_url = '';
              ord.pickup_proof_expires_at = null;
              ord.pickup_proof_purged_at = nowIso;
            } else {
              ord.delivery_proof_photo_path = null;
              ord.delivery_proof_url = '';
              ord.delivery_proof_expires_at = null;
              ord.delivery_proof_purged_at = nowIso;
            }
          }
        }
      });
    }));
    container.querySelector('#proofs-cleanup-now-btn')?.addEventListener('click', async (e) => {
      await runAction('proofs_cleanup_now', { retentionDays }, 'تم فحص وحذف صور الإثبات المنتهية (+٣ أيام) ✓', {
        triggerEl: e.currentTarget
      });
    });
  }

  function renderOrdersSubTab(container, activeCount) {
    const filter = subTab.orderFilter;
    const returnedCount = state.orders.filter(o => ['RETURNING_TO_RESTAURANT', 'RETURNED_TO_RESTAURANT'].includes(o.status) || Boolean(o.return_request)).length;
    const filteredOrders = state.orders.filter(o => {
      const done = ['DELIVERED', 'COMPLETED'].includes(o.status);
      const ret = ['RETURNING_TO_RESTAURANT', 'RETURNED_TO_RESTAURANT'].includes(o.status) || Boolean(o.return_request);
      const canc = o.status === 'CANCELLED';
      if (filter === 'ACTIVE' && (done || canc || o.status === 'RETURNED_TO_RESTAURANT')) return false;
      if (filter === 'DONE' && !done) return false;
      if (filter === 'RETURNED' && !ret) return false;
      if (filter === 'CANCELLED' && !canc) return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${o.order_reference_number || o.order_number} ${o.customer_name} ${o.restaurant_name} ${o.driver_name}`.toLowerCase().includes(q);
      }
      return true;
    });

    container.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <h2>الطلبات (${filteredOrders.length})</h2>
          <div class="subtabs-bar">
            <button type="button" class="subtab-pill ${filter === 'ALL' ? 'active' : ''}" data-of="ALL">الكل <span class="subtab-count">${state.orders.length}</span></button>
            <button type="button" class="subtab-pill ${filter === 'ACTIVE' ? 'active' : ''}" data-of="ACTIVE">جارية <span class="subtab-count">${activeCount}</span></button>
            <button type="button" class="subtab-pill ${filter === 'DONE' ? 'active' : ''}" data-of="DONE">مكتملة</button>
            <button type="button" class="subtab-pill ${filter === 'RETURNED' ? 'active' : ''}" data-of="RETURNED">مرتجعات <span class="subtab-count">${returnedCount}</span></button>
            <button type="button" class="subtab-pill ${filter === 'CANCELLED' ? 'active' : ''}" data-of="CANCELLED">ملغاة</button>
          </div>
        </div>
        ${filteredOrders.length === 0
          ? `<div class="empty-card"><strong>لا توجد طلبات حالياً</strong><small>أي طلب ينشره مطعم في سِكّة مطاعم أو سِكّة فود سيظهر هنا فوراً للمتابعة والإسناد والتحكم الكامل.</small></div>`
          : `<div class="entity-grid">${filteredOrders.map(renderOrderCardHtml).join('')}</div>`}
      </section>`;

    container.querySelectorAll('[data-of]').forEach(b => b.addEventListener('click', () => { subTab.orderFilter = b.dataset.of; renderOrdersSubTab(container, activeCount); }));
    bindOrderCardEvents(container);
  }

  function renderReceiptsSubTab(container) {
    container.innerHTML = `
      <section class="panel">
        <div class="panel-head"><h2>مراجعة فواتير وإيصالات الطلبات (${state.orderReceipts.length})</h2></div>
        ${state.orderReceipts.length === 0
          ? `<div class="empty-card"><strong>لا توجد فواتير مرفوعة بعد</strong><small>صور إيصالات الطلبات المرفوعة من تطبيق المطعم ستظهر هنا لمقارنة المبلغ وتكبير الفاتورة واعتمادها.</small></div>`
          : `<div class="entity-grid">${state.orderReceipts.map((rec, idx) => `
              <article class="entity-card">
                <div class="entity-head">
                  <div class="entity-meta">
                    <strong>فاتورة طلب #${esc(rec.order_reference_number || rec.order_id.slice(0, 6))}</strong>
                    <small>${esc(rec.restaurant_name)} • ${fmtTime(rec.created_at)}</small>
                  </div>
                  ${statusBadge(rec.verification_status)}
                </div>
                <div class="entity-info-chips">
                  <span class="info-chip num">المبلغ المدخل: ${Number(rec.entered_invoice_amount || 0)} ج</span>
                  <span class="info-chip num">قراءة OCR: ${rec.ocr_extracted_amount ?? '—'}</span>
                </div>
                ${rec.signed_url ? `
                  <div class="doc-thumb-card" data-open-rec="${idx}" style="max-inline-size:200px;">
                    <div class="doc-thumb-img-wrap"><img src="${esc(rec.signed_url)}" alt="إيصال" loading="lazy"></div>
                    <div class="doc-thumb-caption">اضغط للتكبير والتدوير</div>
                  </div>` : ''}
                <div class="entity-actions">
                  <button type="button" class="btn btn-sm btn-success" data-rec-act="${esc(rec.id)}::VERIFIED_BY_ADMIN">اعتماد ✓</button>
                  <button type="button" class="btn btn-sm btn-orange" data-rec-act="${esc(rec.id)}::MISMATCH_FLAGGED">فرق مبلغ ⚠</button>
                </div>
              </article>`).join('')}</div>`}
      </section>`;

    container.querySelectorAll('[data-open-rec]').forEach(el => el.addEventListener('click', () => {
      const slides = state.orderReceipts.filter(r => r.signed_url).map(r => ({
        id: r.id, kind: 'receipt', url: r.signed_url, label: `فاتورة طلب #${r.order_reference_number}`, ownerName: r.restaurant_name, status: r.verification_status
      }));
      openDocViewer(slides, Number(el.dataset.openRec) || 0);
    }));
    container.querySelectorAll('[data-rec-act]').forEach(btn => btn.addEventListener('click', async () => {
      const [receiptId, verification_status] = btn.dataset.recAct.split('::');
      await runAction('receipt_review', { receiptId, verification_status }, 'تم تحديث حالة الفاتورة ✓', {
        triggerEl: btn,
        optimisticFn: () => { const r = state.orderReceipts.find(x => x.id === receiptId); if (r) r.verification_status = verification_status; }
      });
    }));
  }

  function renderFinanceSubTab(container) {
    container.innerHTML = `
      <div style="display:grid;gap:0.85rem;">
        <section class="panel">
          <div class="panel-head"><h2>دفتر عمولات المطاعم (${state.restaurantLedger.length})</h2></div>
          ${state.restaurantLedger.length === 0
            ? `<div class="empty-card"><strong>لا توجد قيود مالية للمطاعم بعد</strong><small>يتم تسجيل العمولة تلقائياً فور استلام المندوب للطلب (PICKED_UP).</small></div>`
            : `<div class="entity-grid">${state.restaurantLedger.map(l => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta">
                      <strong>${esc(l.restaurant_name)}</strong>
                      <small>طلب #${esc(l.order_reference_number || '')} • ${fmtTime(l.created_at)}</small>
                    </div>
                    ${statusBadge(l.commission_status)}
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip num">الفاتورة: ${Number(l.invoice_total || 0)} ج</span>
                    <span class="info-chip num">العمولة (${l.commission_rate_percent ?? 0}%): ${l.commission_amount ?? 0} ج</span>
                    <span class="info-chip">التسوية: ${esc(window.SEKKA_DOC_STATUS_META[l.settlement_status]?.labelAr || l.settlement_status)}</span>
                  </div>
                  <div class="entity-actions">
                    <button type="button" class="btn btn-sm btn-success" data-led-act="${esc(l.id)}::SETTLED::SETTLED">تم التحصيل ✓</button>
                    <button type="button" class="btn btn-sm btn-outline" data-led-act="${esc(l.id)}::WAIVED::SETTLED">إعفاء</button>
                  </div>
                </article>`).join('')}</div>`}
        </section>

        <section class="panel">
          <div class="panel-head"><h2>تسويات المطاعم الأسبوعية (${state.restaurantSettlements.length})</h2></div>
          ${state.restaurantSettlements.length === 0
            ? `<div class="empty-card"><strong>لا توجد تسويات أسبوعية للمطاعم بعد</strong></div>`
            : `<div class="entity-grid">${state.restaurantSettlements.map(s => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta"><strong>${esc(s.restaurant_name)}</strong><small dir="ltr">${esc(s.period_start)} → ${esc(s.period_end)}</small></div>
                    ${statusBadge(s.status)}
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip num">${s.orders_count} طلب</span>
                    <span class="info-chip num">مستحق العمولة: ${Number(s.total_restaurant_commission_due || 0)} ج</span>
                  </div>
                  <div class="entity-actions">
                    <button type="button" class="btn btn-sm btn-success" data-set-act="restaurant::${esc(s.id)}::SETTLED">تمت التسوية ✓</button>
                    <button type="button" class="btn btn-sm btn-orange" data-set-act="restaurant::${esc(s.id)}::DISPUTED">نزاع</button>
                    <button type="button" class="btn btn-sm btn-danger" data-set-del="restaurant::${esc(s.id)}">حذف</button>
                  </div>
                </article>`).join('')}</div>`}
        </section>

        <section class="panel">
          <div class="panel-head"><h2>تسويات المناديب الأسبوعية (${state.driverSettlements.length})</h2></div>
          ${state.driverSettlements.length === 0
            ? `<div class="empty-card"><strong>لا توجد تسويات أسبوعية للمناديب بعد</strong></div>`
            : `<div class="entity-grid">${state.driverSettlements.map(s => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta"><strong>${esc(s.driver_name)}</strong><small dir="ltr">${esc(s.period_start)} → ${esc(s.period_end)}</small></div>
                    ${statusBadge(s.status)}
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip num">${s.total_orders_count} طلب</span>
                    <span class="info-chip num">صافي المندوب: ${Number(s.total_driver_net_earnings || 0)} ج</span>
                    <span class="info-chip num">عمولة مستحقة: ${Number(s.total_driver_commission_due || 0)} ج</span>
                  </div>
                  <div class="entity-actions">
                    <button type="button" class="btn btn-sm btn-success" data-set-act="driver::${esc(s.id)}::SETTLED">تمت التسوية ✓</button>
                    <button type="button" class="btn btn-sm btn-orange" data-set-act="driver::${esc(s.id)}::DISPUTED">نزاع</button>
                    <button type="button" class="btn btn-sm btn-danger" data-set-del="driver::${esc(s.id)}">حذف</button>
                  </div>
                </article>`).join('')}</div>`}
        </section>
      </div>`;

    container.querySelectorAll('[data-led-act]').forEach(btn => btn.addEventListener('click', () => {
      const [ledgerId, commission_status, settlement_status] = btn.dataset.ledAct.split('::');
      runAction('ledger_update', { ledgerId, commission_status, settlement_status }, 'تم تحديث القيد المالي ✓', { triggerEl: btn });
    }));
    container.querySelectorAll('[data-set-act]').forEach(btn => btn.addEventListener('click', () => {
      const [kind, settlementId, status] = btn.dataset.setAct.split('::');
      runAction('settlement_update', { kind, settlementId, status }, 'تم تحديث التسوية ✓', { triggerEl: btn });
    }));
    container.querySelectorAll('[data-set-del]').forEach(btn => btn.addEventListener('click', () => {
      if (!confirm('حذف هذه التسوية نهائياً؟')) return;
      const [kind, settlementId] = btn.dataset.setDel.split('::');
      runAction('settlement_delete', { kind, settlementId }, 'تم حذف التسوية', { triggerEl: btn });
    }));
  }

  function renderMasterToggleHtml(key, title, enabled) {
    return `
      <div class="master-switch-card ${enabled ? '' : 'off'}">
        <div class="master-switch-info">
          <strong>${title}</strong>
          <small>${enabled ? 'يعمل الآن ✓' : 'متوقف مؤقتاً'}</small>
        </div>
        <label class="switch">
          <input type="checkbox" data-master-toggle="${key}" ${enabled ? 'checked' : ''}>
          <span class="switch-track"></span>
        </label>
      </div>`;
  }

  function renderOrderCardHtml(o) {
    const rr = o.return_request;
    const shortNum = o.order_number ? `#${o.order_number}` : `#${o.id.slice(0, 6)}`;
    const refNum = o.order_reference_number || '';
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-title-row">
            ${restLogoHtml(o.restaurant_logo_url, o.restaurant_name)}
            <div class="entity-meta">
              <strong>طلب ${esc(shortNum)} ${refNum ? `<span class="num" style="font-size:0.75rem;color:var(--primary);">(${esc(refNum)})</span>` : ''}</strong>
              <small>${esc(o.restaurant_name)} • ${fmtTime(o.created_at)}</small>
            </div>
          </div>
          ${statusBadge(o.status, window.SEKKA_ORDER_STATUS_META)}
        </div>
        <div class="entity-info-chips">
          <span class="info-chip">العميل: ${esc(o.customer_name || '—')}</span>
          ${o.customer_phone ? `<a class="info-chip" href="tel:${esc(o.customer_phone)}" dir="ltr" style="color:var(--primary);">${esc(o.customer_phone)}</a>` : ''}
          <span class="info-chip">المندوب: ${esc(o.driver_name || 'غير مسند')}</span>
          ${o.assigned_by_admin_email ? `<span class="info-chip" style="color:var(--primary);font-weight:800;">تعيين إداري تلقائي</span>` : ''}
          <span class="info-chip num">الفاتورة: ${Number(o.invoice_total || 0)} ج</span>
          <span class="info-chip num">التوصيل: ${Number(o.delivery_fee || 0)} ج</span>
        </div>
        <div style="font-size:0.8rem;color:var(--text-muted);">${esc(o.detailed_address_ar || '')}</div>
        ${o.cancellation_reason_ar ? `<div style="font-size:0.77rem;color:#9A3412;background:rgba(244,122,38,0.12);padding:0.42rem 0.62rem;border-radius:var(--radius-sm);">سبب الإلغاء / الملاحظة: ${esc(o.cancellation_reason_ar)}</div>` : ''}
        ${rr ? `
          <div class="return-code-box">
            <div>
              <strong>طلب استرجاع للفرع</strong> ${statusBadge(rr.status)}
              <div style="font-size:0.75rem;color:var(--text-muted);">${esc(rr.reason_ar || '')}</div>
            </div>
            <div style="text-align:center;">
              <div style="font-size:0.68rem;color:var(--text-muted);">كود الاسترجاع (سِكّة فود)</div>
              <span class="return-code-digits num" dir="ltr">${esc(rr.return_code_plain || '----')}</span>
            </div>
          </div>` : ''}
        ${(o.pickup_proof_purged_at && !o.pickup_proof_url) || (o.delivery_proof_purged_at && !o.delivery_proof_url) ? `
          <div class="entity-info-chips">
            ${o.pickup_proof_purged_at && !o.pickup_proof_url ? `<span class="proof-expiry-pill purged">حُذفت صورة الاستلام تلقائياً (٣ أيام)</span>` : ''}
            ${o.delivery_proof_purged_at && !o.delivery_proof_url ? `<span class="proof-expiry-pill purged">حُذفت صورة التسليم تلقائياً (٣ أيام)</span>` : ''}
          </div>` : ''}
        <div class="entity-actions">
          <button type="button" class="btn btn-sm btn-primary" data-open-order="${esc(o.id)}">تحكم بالطلب</button>
          ${o.pickup_proof_url ? `<button type="button" class="btn btn-sm btn-outline" data-view-proof="${esc(o.id)}::pickup">صورة الاستلام</button>` : ''}
          ${o.delivery_proof_url ? `<button type="button" class="btn btn-sm btn-success" data-view-proof="${esc(o.id)}::delivery">إثبات التسليم</button>` : ''}
          ${o.receipt_url ? `<button type="button" class="btn btn-sm btn-outline" data-view-receipt="${esc(o.id)}">الفاتورة</button>` : ''}
          <button type="button" class="btn btn-sm btn-danger" data-del-order="${esc(o.id)}">حذف</button>
        </div>
      </article>`;
  }

  function openOrderProofViewer(orderId, focusKind = 'pickup') {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const slides = [];
    if (o.pickup_proof_url) {
      slides.push({
        id: null, kind: 'order_proof', orderId: o.id, proofKind: 'pickup', url: o.pickup_proof_url,
        expiresAt: o.pickup_proof_expires_at || null,
        label: `صورة إثبات الاستلام من المطعم — طلب #${o.order_number || o.id.slice(0, 6)}`,
        ownerName: `${o.restaurant_name} • المندوب: ${o.driver_name || '—'}`, status: 'APPROVED'
      });
    }
    if (o.delivery_proof_url) {
      slides.push({
        id: null, kind: 'order_proof', orderId: o.id, proofKind: 'delivery', url: o.delivery_proof_url,
        expiresAt: o.delivery_proof_expires_at || null,
        label: `صورة إثبات التسليم عند العميل — طلب #${o.order_number || o.id.slice(0, 6)}`,
        ownerName: `${o.customer_name || 'عميل'} • المندوب: ${o.driver_name || '—'}`, status: 'APPROVED'
      });
    }
    if (o.receipt_url) {
      slides.push({
        id: o.receipt?.id || null, kind: o.receipt?.id ? 'receipt' : 'plain', url: o.receipt_url,
        label: `فاتورة الطلب #${o.order_reference_number || o.order_number}`,
        ownerName: o.restaurant_name, status: o.receipt?.verification_status || ''
      });
    }
    if (!slides.length) return;
    let startIdx = 0;
    if (focusKind === 'delivery') {
      const idx = slides.findIndex(s => s.proofKind === 'delivery');
      if (idx >= 0) startIdx = idx;
    } else if (focusKind === 'receipt') {
      const idx = slides.findIndex(s => s.label.includes('فاتورة'));
      if (idx >= 0) startIdx = idx;
    }
    openDocViewer(slides, startIdx);
  }

  function bindOrderCardEvents(root) {
    root.querySelectorAll('[data-open-order]').forEach(btn => btn.addEventListener('click', () => openOrderModal(btn.dataset.openOrder)));
    root.querySelectorAll('[data-view-receipt]').forEach(btn => btn.addEventListener('click', () => openOrderProofViewer(btn.dataset.viewReceipt, 'receipt')));
    root.querySelectorAll('[data-view-proof]').forEach(btn => btn.addEventListener('click', () => {
      const [oid, kind] = btn.dataset.viewProof.split('::');
      openOrderProofViewer(oid, kind);
    }));
    root.querySelectorAll('[data-del-order]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('حذف هذا الطلب وجميع سجلاته نهائياً من قاعدة البيانات؟')) return;
      const oid = btn.dataset.delOrder;
      await runAction('order_delete', { orderId: oid }, 'تم حذف الطلب نهائياً ✓', {
        triggerEl: btn,
        optimisticFn: () => { state.orders = state.orders.filter(x => x.id !== oid); }
      });
    }));
  }

  function openOrderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const approvedDrivers = state.drivers.filter(d => d.account_status === 'approved');
    const nextStatuses = window.SEKKA_NEXT_ORDER_STATUS[o.status] || [];
    const rr = o.return_request;
    const pickupExp = o.pickup_proof_url ? formatRemainingUntilPurge(o.pickup_proof_expires_at) : null;
    const deliveryExp = o.delivery_proof_url ? formatRemainingUntilPurge(o.delivery_proof_expires_at) : null;
    const hasAnyProofInfo = Boolean(o.pickup_proof_url || o.delivery_proof_url || o.pickup_proof_purged_at || o.delivery_proof_purged_at || o.receipt_url);
    document.getElementById('dm-title').textContent = `إدارة طلب #${o.order_number || o.id.slice(0, 6)} ${o.order_reference_number ? '(' + o.order_reference_number + ')' : ''}`;
    document.getElementById('dm-body').innerHTML = `
      <div class="kv-grid">
        <div class="kv-box"><span>المطعم</span><strong style="display:flex;align-items:center;gap:0.45rem;">${restLogoHtml(o.restaurant_logo_url, o.restaurant_name)} ${esc(o.restaurant_name)}</strong></div>
        <div class="kv-box"><span>العميل</span><strong>${esc(o.customer_name)} ${o.customer_phone ? `(<a href="tel:${esc(o.customer_phone)}" dir="ltr">${esc(o.customer_phone)}</a>)` : ''}</strong></div>
        <div class="kv-box"><span>الحالة الحالية</span><div>${statusBadge(o.status, window.SEKKA_ORDER_STATUS_META)}</div></div>
        <div class="kv-box"><span>الفاتورة / التوصيل</span><strong class="num">${Number(o.invoice_total || 0)} ج / ${Number(o.delivery_fee || 0)} ج</strong></div>
      </div>
      <div class="kv-box"><span>العنوان</span><strong>${esc(o.detailed_address_ar || '—')}</strong></div>
      ${o.assigned_by_admin_email ? `<div class="kv-box"><span>تعيين إداري تلقائي</span><strong>${esc(o.assigned_by_admin_email)} ${o.admin_assignment_note ? '• ' + esc(o.admin_assignment_note) : ''}</strong></div>` : ''}
      ${o.cancellation_reason_ar ? `<div class="kv-box" style="border-color:rgba(244,122,38,0.5);"><span>سبب الإلغاء / الملاحظة</span><strong>${esc(o.cancellation_reason_ar)}</strong></div>` : ''}
      ${rr ? `
        <div class="return-code-box">
          <div><strong>استرجاع للفرع</strong> ${statusBadge(rr.status)}<div style="font-size:0.78rem;">${esc(rr.reason_ar || '')}</div></div>
          <div><div style="font-size:0.7rem;color:var(--text-muted);">كود الاسترجاع</div><span class="return-code-digits num" dir="ltr">${esc(rr.return_code_plain || '----')}</span></div>
        </div>` : ''}
      ${hasAnyProofInfo ? `
        <div class="field">
          <label>صور الإثبات والفاتورة — للإدارة فقط (حذف تلقائي لصور التوصيل بعد ٣ أيام):</label>
          <div class="proof-thumb-pair">
            ${o.pickup_proof_url ? `
              <div class="proof-thumb-tile clickable" id="om-proof-pickup">
                <div class="proof-thumb-media"><img src="${esc(o.pickup_proof_url)}" alt="صورة الاستلام من المطعم" loading="lazy"></div>
                <div class="proof-thumb-body">
                  <strong>صورة الاستلام من المطعم</strong>
                  <span class="proof-expiry-pill ${pickupExp.tone}">${esc(pickupExp.text)}</span>
                </div>
              </div>` : (o.pickup_proof_purged_at ? `
              <div class="proof-purged-box">
                <strong>صورة الاستلام من المطعم</strong>
                <span>تم حذفها تلقائياً ${fmtTime(o.pickup_proof_purged_at)} بعد مرور ٣ أيام</span>
              </div>` : '')}
            ${o.delivery_proof_url ? `
              <div class="proof-thumb-tile clickable" id="om-proof-delivery">
                <div class="proof-thumb-media"><img src="${esc(o.delivery_proof_url)}" alt="صورة إثبات التسليم عند العميل" loading="lazy"></div>
                <div class="proof-thumb-body">
                  <strong>صورة إثبات التسليم عند العميل</strong>
                  <span class="proof-expiry-pill ${deliveryExp.tone}">${esc(deliveryExp.text)}</span>
                </div>
              </div>` : (o.delivery_proof_purged_at ? `
              <div class="proof-purged-box">
                <strong>صورة إثبات التسليم عند العميل</strong>
                <span>تم حذفها تلقائياً ${fmtTime(o.delivery_proof_purged_at)} بعد مرور ٣ أيام</span>
              </div>` : '')}
            ${o.receipt_url ? `
              <div class="proof-thumb-tile clickable" id="om-proof-receipt">
                <div class="proof-thumb-media"><img src="${esc(o.receipt_url)}" alt="فاتورة الطلب" loading="lazy"></div>
                <div class="proof-thumb-body">
                  <strong>فاتورة الطلب من المطعم</strong>
                  <span class="proof-expiry-pill ok">اضغط للتكبير والمراجعة</span>
                </div>
              </div>` : ''}
          </div>
        </div>` : ''}
      <div class="field">
        <label for="om-driver">تعيين / تحويل للمندوب (يسمح بإضافة طلب ٣ أو ٤ تلقائياً)</label>
        <div style="display:grid;gap:0.42rem;">
          <div style="display:flex;gap:0.45rem;">
            <select class="select" id="om-driver">
              <option value="">— فك الإسناد وإعادة للرادار —</option>
              ${approvedDrivers.map(d => `<option value="${esc(d.id)}" ${o.assigned_driver_id === d.id ? 'selected' : ''}>${esc(d.full_name)} (#${esc(d.driver_code || '—')}) • ${d.active_orders_count || 0} نشط (${esc(window.SEKKA_AVAILABILITY_META[d.availability_status]?.labelAr || d.availability_status)})</option>`).join('')}
            </select>
            <button type="button" class="btn btn-sm btn-primary" id="om-save-drv">تعيين</button>
          </div>
          <input type="text" class="input" id="om-assign-note" placeholder="ملاحظة للمندوب (اختياري) مثلاً: طلب ثالث بعد المكالمة...">
        </div>
      </div>
      ${nextStatuses.length ? `
        <div class="field">
          <label>نقل حالة الطلب للمرحلة التالية:</label>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            ${nextStatuses.map(st => `<button type="button" class="btn btn-sm ${st === 'CANCELLED' ? 'btn-orange' : 'btn-success'}" data-om-st="${st}">${esc(window.SEKKA_ORDER_STATUS_META[st]?.labelAr || st)}</button>`).join('')}
          </div>
        </div>` : ''}
      ${(o.history || []).length ? `
        <div>
          <strong style="font-size:0.84rem;">سجل مراحل الطلب:</strong>
          <div style="display:grid;gap:0.35rem;margin-top:0.4rem;">
            ${o.history.map(h => `<div style="font-size:0.78rem;padding:0.4rem 0.6rem;border-radius:var(--radius-sm);background:var(--surface-alt);display:flex;justify-content:space-between;gap:0.5rem;"><span>${esc(window.SEKKA_ORDER_STATUS_META[h.status]?.labelAr || h.status)}${h.note_ar ? ' — ' + esc(h.note_ar) : ''}</span><small>${fmtTime(h.created_at)}</small></div>`).join('')}
          </div>
        </div>` : ''}
      <button type="button" class="btn btn-sm btn-danger" id="om-delete">حذف الطلب نهائياً 🗑</button>`;

    document.getElementById('om-proof-pickup')?.addEventListener('click', () => openOrderProofViewer(o.id, 'pickup'));
    document.getElementById('om-proof-delivery')?.addEventListener('click', () => openOrderProofViewer(o.id, 'delivery'));
    document.getElementById('om-proof-receipt')?.addEventListener('click', () => openOrderProofViewer(o.id, 'receipt'));
    document.getElementById('om-save-drv')?.addEventListener('click', async (e) => {
      const driverId = document.getElementById('om-driver').value || null;
      const note = document.getElementById('om-assign-note')?.value?.trim() || '';
      const ok = await runAction('order_assign_driver', { orderId: o.id, driverId, note }, driverId ? 'تم تعيين الطلب للمندوب تلقائياً ✓' : 'تم فك الإسناد وإعادة الطلب للرادار ✓', { triggerEl: e.currentTarget });
      if (ok) document.getElementById('detail-modal').close();
    });
    document.querySelectorAll('[data-om-st]').forEach(b => b.addEventListener('click', async () => {
      const st = b.dataset.omSt;
      const ok = await runAction('order_update_status', { orderId: o.id, status: st }, 'تم تحديث حالة الطلب ✓', {
        triggerEl: b,
        optimisticFn: () => { o.status = st; }
      });
      if (ok) document.getElementById('detail-modal').close();
    }));
    document.getElementById('om-delete')?.addEventListener('click', async (e) => {
      if (!confirm('حذف الطلب نهائياً؟')) return;
      const ok = await runAction('order_delete', { orderId: o.id }, 'تم حذف الطلب نهائياً ✓', {
        triggerEl: e.currentTarget,
        optimisticFn: () => { state.orders = state.orders.filter(x => x.id !== o.id); }
      });
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  // ============================================================================
  // 1B. DEDICATED INDIVIDUAL COURIER DISPATCH & 3RD/4TH ORDER ASSIGNMENT CONTROL
  // ============================================================================
  function renderDispatchView(root) {
    const approvedDrivers = state.drivers.filter(d => d.account_status === 'approved');
    const unassignedOrders = state.orders.filter(o =>
      ['SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER'].includes(o.status) && !o.assigned_driver_id
    );
    const activeOrdersAll = state.orders.filter(o => ACTIVE_ORDER_SET.has(o.status));
    const adminAssignedActive = activeOrdersAll.filter(o => Boolean(o.assigned_by_admin_email)).length;

    const getDriverActiveOrders = (d) => {
      if (Array.isArray(d.active_orders) && d.active_orders.length) return d.active_orders;
      return activeOrdersAll.filter(o => o.assigned_driver_id === d.id);
    };

    const driversWithLoad = approvedDrivers.map(d => {
      const activeList = getDriverActiveOrders(d);
      return { ...d, _activeList: activeList, _load: activeList.length };
    }).sort((a, b) => {
      const rank = { busy: 0, online: 1, offline: 2 };
      const ra = rank[a.availability_status] ?? 3;
      const rb = rank[b.availability_status] ?? 3;
      if (ra !== rb) return ra - rb;
      return b._load - a._load;
    });

    const workingCount = driversWithLoad.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const atLimitCount = driversWithLoad.filter(d => d._load >= 2).length;
    const tab = subTab.dispatch;

    const filteredDrivers = driversWithLoad.filter(d => {
      if (tab === 'working' && !(d.availability_status === 'online' || d.availability_status === 'busy')) return false;
      if (tab === 'at_limit' && d._load < 2) return false;
      if (tab === 'available_slot' && d._load >= 2) return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${d.full_name} ${d.phone} ${d.driver_code} ${d.vehicle_plate_number}`.toLowerCase().includes(q);
      }
      return true;
    });

    const orderOptionLabel = (o) => {
      const code = o.order_number ? `#${o.order_number}` : `#${o.id.slice(0, 6)}`;
      const suf = o.order_suffix_3 ? ` (${o.order_suffix_3})` : '';
      return `${code}${suf} • ${o.restaurant_name} • ${Number(o.delivery_fee || 0)} ج • ${(o.detailed_address_ar || '').slice(0, 32)}`;
    };

    const loadPillHtml = (load) => {
      if (load === 0) return `<span class="dispatch-load-pill open">0 / 2 • الرادار مفتوح</span>`;
      if (load === 1) return `<span class="dispatch-load-pill one">1 / 2 • متاح طلب إضافي من الرادار</span>`;
      if (load === 2) return `<span class="dispatch-load-pill locked">2 / 2 • الرادار متوقف (ضبابة) — التعيين من الإدارة فقط</span>`;
      return `<span class="dispatch-load-pill extra">${load} طلبات نشطة • يتضمن تعيين إداري تلقائي</span>`;
    };

    root.innerHTML = `
      <section class="kpi-strip">
        <div class="kpi-card green">
          <span class="kpi-card-label">مناديب نشطون الآن</span>
          <strong class="kpi-card-val num">${workingCount}</strong>
          <span class="kpi-card-sub">من ${approvedDrivers.length} مندوب معتمد</span>
        </div>
        <div class="kpi-card orange">
          <span class="kpi-card-label">واصلون لحد الطلبين (رادار متوقف)</span>
          <strong class="kpi-card-val num">${atLimitCount}</strong>
          <span class="kpi-card-sub">يسمح التعيين التلقائي من هنا فقط</span>
        </div>
        <div class="kpi-card purple">
          <span class="kpi-card-label">طلبات بانتظار التعيين</span>
          <strong class="kpi-card-val num">${unassignedOrders.length}</strong>
          <span class="kpi-card-sub">جاهزة للإسناد الفوري لأي مندوب</span>
        </div>
        <div class="kpi-card blue">
          <span class="kpi-card-label">طلبات إضافية معيّنة من الإدارة</span>
          <strong class="kpi-card-val num">${adminAssignedActive}</strong>
          <span class="kpi-card-sub">تظهر تلقائياً على تطبيق المندوب</span>
        </div>
      </section>

      <section class="panel" style="border-color:rgba(111,56,197,0.35);">
        <div class="panel-head">
          <div>
            <h2>الطلبات المتاحة في الرادار الجاهزة للتعيين (${unassignedOrders.length})</h2>
            <small style="color:var(--text-muted);">اختر أي طلب متاح وعيّنه فوراً لأي مندوب حتى لو معاه طلبين (طلب تالت أو رابع تلقائياً)</small>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="dispatch-refresh-now">تحديث لحظي ↻</button>
        </div>
        ${unassignedOrders.length === 0
          ? `<div class="empty-card" style="padding:1rem;"><strong>لا توجد طلبات منتظرة حالياً</strong><small>أي طلب جديد من سِكّة فود سيظهر هنا فوراً لتعيينه لأي مندوب.</small></div>`
          : `<div class="entity-grid">
              ${unassignedOrders.map(o => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-title-row">
                      ${restLogoHtml(o.restaurant_logo_url, o.restaurant_name)}
                      <div class="entity-meta">
                        <strong>طلب #${esc(o.order_number || o.id.slice(0, 6))} ${o.order_reference_number ? `<span class="num" style="font-size:0.74rem;color:var(--primary);">(${esc(o.order_reference_number)})</span>` : ''}</strong>
                        <small>${esc(o.restaurant_name)} • ${fmtTime(o.created_at)}</small>
                      </div>
                    </div>
                    <span class="badge badge-orange">متاح بالرادار</span>
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip">العميل: ${esc(o.customer_name || '—')}</span>
                    <span class="info-chip num">التوصيل: ${Number(o.delivery_fee || 0)} ج</span>
                    ${o.distance_km ? `<span class="info-chip num">${esc(o.distance_km)} كم</span>` : ''}
                  </div>
                  <div style="font-size:0.79rem;color:var(--text-muted);">${esc(o.detailed_address_ar || '—')}</div>
                  <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;">
                    <select class="select" data-quick-drv-for="${esc(o.id)}" style="flex:1;min-inline-size:170px;">
                      <option value="">اختر المندوب للتعيين الفوري...</option>
                      ${driversWithLoad.map(d => `<option value="${esc(d.id)}">${esc(d.full_name)} (#${esc(d.driver_code || '—')}) • ${d._load} نشط ${d._load >= 2 ? '— طلب ' + (d._load + 1) : ''}</option>`).join('')}
                    </select>
                    <button type="button" class="btn btn-sm btn-primary" data-quick-assign="${esc(o.id)}">تعيين الآن</button>
                  </div>
                </article>`).join('')}
            </div>`}
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>التتبع الفردي لكل مندوب وتعيين الطلبات الإضافية (${filteredDrivers.length})</h2>
            <small style="color:var(--text-muted);">المندوب ممنوع ياخد أكتر من طلبين بنفسه من الرادار — من هنا تقدر تتابع كل مندوب فردياً وتضيفله الطلب الثالث أو الرابع تلقائياً</small>
          </div>
          <div class="subtabs-bar">
            <button type="button" class="subtab-pill ${tab === 'all' ? 'active' : ''}" data-dt="all">الكل <span class="subtab-count">${driversWithLoad.length}</span></button>
            <button type="button" class="subtab-pill ${tab === 'working' ? 'active' : ''}" data-dt="working">نشطون الآن <span class="subtab-count">${workingCount}</span></button>
            <button type="button" class="subtab-pill ${tab === 'at_limit' ? 'active' : ''}" data-dt="at_limit">واصلون لحد ٢ <span class="subtab-count">${atLimitCount}</span></button>
            <button type="button" class="subtab-pill ${tab === 'available_slot' ? 'active' : ''}" data-dt="available_slot">أقل من ٢</button>
          </div>
        </div>
        <input type="search" class="input" id="dispatch-search-input" value="${esc(searchText)}" placeholder="ابحث باسم المندوب أو كوده السداسي أو رقم هاتفه...">

        ${filteredDrivers.length === 0
          ? `<div class="empty-card"><strong>لا يوجد مناديب معتمدون مطابقون لهذا التصفية</strong></div>`
          : `<div class="entity-grid">
              ${filteredDrivers.map(d => {
                const init = esc((d.full_name || 'د').trim().charAt(0).toUpperCase());
                const av = d.avatar_url ? `<img src="${esc(d.avatar_url)}" alt="" class="entity-avatar">` : `<div class="entity-avatar">${init}</div>`;
                const nextOrdNum = d._load + 1;
                return `
                  <article class="entity-card">
                    <div class="entity-head">
                      <div class="entity-title-row">
                        ${av}
                        <div class="entity-meta">
                          <strong>${esc(d.full_name)}</strong>
                          <small dir="ltr">${esc(d.phone || '')} ${d.driver_code ? '• #' + esc(d.driver_code) : ''}</small>
                        </div>
                      </div>
                      ${availBadge(d.availability_status)}
                    </div>

                    <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;">
                      ${loadPillHtml(d._load)}
                      <small style="color:var(--text-muted);font-size:0.74rem;">${d.location ? 'آخر موقع: ' + fmtTime(d.location.updated_at) : 'لا يوجد موقع مباشر بعد'}</small>
                    </div>

                    <div class="entity-info-chips">
                      ${d.phone ? `<a class="info-chip" href="tel:${esc(d.phone)}" dir="ltr" style="color:var(--primary);">اتصال: ${esc(d.phone)}</a>` : ''}
                      ${d.vehicle_plate_number ? `<span class="info-chip">لوحة: ${esc(d.vehicle_plate_number)}</span>` : ''}
                      <button type="button" class="btn btn-xs btn-outline" data-dispatch-map="${esc(d.id)}">تتبع على الخريطة</button>
                    </div>

                    <div class="dispatch-order-stack">
                      <strong style="font-size:0.78rem;color:var(--primary);">الطلبات النشطة حالياً مع المندوب (${d._load}):</strong>
                      ${d._load === 0
                        ? `<div style="font-size:0.78rem;color:var(--text-muted);padding:0.45rem 0.6rem;border-radius:var(--radius-sm);background:var(--surface-alt);">لا توجد طلبات نشطة معه حالياً — متاح لاستقبال طلبين من الرادار أو التعيين المباشر.</div>`
                        : d._activeList.map((ord, idx) => `
                            <div class="dispatch-order-row ${ord.assigned_by_admin_email ? 'admin-extra' : ''}">
                              <div style="display:flex;align-items:center;gap:0.45rem;min-inline-size:0;flex:1;">
                                ${restLogoHtml(ord.restaurant_logo_url, ord.restaurant_name)}
                                <div style="min-inline-size:0;">
                                  <div style="font-size:0.8rem;font-weight:800;">(${idx + 1}) طلب #${esc(ord.order_number || ord.id.slice(0, 6))} • ${esc(ord.restaurant_name)}</div>
                                  <div style="font-size:0.73rem;color:var(--text-muted);">${esc(ord.detailed_address_ar || '')}</div>
                                  <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.2rem;">
                                    ${statusBadge(ord.status, window.SEKKA_ORDER_STATUS_META)}
                                    ${ord.assigned_by_admin_email ? `<span class="badge badge-purple">تعيين إداري تلقائي</span>` : ''}
                                  </div>
                                </div>
                              </div>
                              <div style="display:flex;gap:0.3rem;">
                                <button type="button" class="btn btn-xs btn-outline" data-open-order="${esc(ord.id)}">تفاصيل</button>
                                ${PRE_PICKUP_SET.has(ord.status) ? `<button type="button" class="btn btn-xs btn-orange" data-unassign-ord="${esc(ord.id)}">فك إسناد</button>` : ''}
                              </div>
                            </div>`).join('')}
                    </div>

                    <div class="dispatch-assign-box">
                      <strong style="font-size:0.79rem;">
                        ${d._load >= 2 ? `إضافة الطلب رقم (${nextOrdNum}) على المندوب تلقائياً (تجاوز قفل الرادار):` : 'تعيين طلب مباشر على هذا المندوب:'}
                      </strong>
                      ${unassignedOrders.length === 0
                        ? `<small style="color:var(--text-muted);">لا توجد طلبات متاحة في الرادار للتعيين حالياً.</small>`
                        : `
                          <select class="select" data-drv-order-select="${esc(d.id)}">
                            <option value="">— اختر الطلب المراد تعيينه للمندوب —</option>
                            ${unassignedOrders.map(o => `<option value="${esc(o.id)}">${esc(orderOptionLabel(o))}</option>`).join('')}
                          </select>
                          <div class="dispatch-preview-box" id="drv-ord-prev-${esc(d.id)}" hidden></div>
                          <input type="text" class="input" data-drv-note="${esc(d.id)}" placeholder="ملاحظة للمندوب (اختياري) مثلاً: طلب رقم ${nextOrdNum} بناءً على الاتصال الهاتفي">
                          <button type="button" class="btn btn-sm ${d._load >= 2 ? 'btn-orange' : 'btn-primary'}" data-drv-assign-btn="${esc(d.id)}">
                            تعيين الطلب رقم (${nextOrdNum}) على المندوب تلقائياً ✓
                          </button>`}
                    </div>
                  </article>`;
              }).join('')}
            </div>`}
      </section>`;

    root.querySelector('#dispatch-refresh-now')?.addEventListener('click', () => loadLiveBootstrap());
    root.querySelectorAll('[data-dt]').forEach(b => b.addEventListener('click', () => { subTab.dispatch = b.dataset.dt; renderDispatchView(root); }));
    root.querySelector('#dispatch-search-input')?.addEventListener('input', (e) => { searchText = e.target.value; renderDispatchView(root); });
    root.querySelectorAll('[data-open-order]').forEach(btn => btn.addEventListener('click', () => openOrderModal(btn.dataset.openOrder)));
    root.querySelectorAll('[data-dispatch-map]').forEach(btn => btn.addEventListener('click', () => { navigateView('map'); }));

    root.querySelectorAll('[data-unassign-ord]').forEach(btn => btn.addEventListener('click', async () => {
      const oid = btn.dataset.unassignOrd;
      if (!confirm('فك إسناد هذا الطلب وإعادته للرادار لمندوب آخر؟')) return;
      await runAction('order_assign_driver', { orderId: oid, driverId: null, note: 'فك إسناد من شاشة التعيين الفردي' }, 'تم فك الإسناد وإعادة الطلب للرادار ✓', { triggerEl: btn });
    }));

    // Live preview of selected order inside courier card
    root.querySelectorAll('[data-drv-order-select]').forEach(sel => {
      sel.addEventListener('change', () => {
        const drvId = sel.dataset.drvOrderSelect;
        const prev = document.getElementById(`drv-ord-prev-${drvId}`);
        if (!prev) return;
        const ord = unassignedOrders.find(x => x.id === sel.value);
        if (!ord) { prev.hidden = true; prev.innerHTML = ''; return; }
        prev.hidden = false;
        prev.innerHTML = `
          <strong>الطلب المختار: #${esc(ord.order_number || ord.id.slice(0, 6))} — ${esc(ord.restaurant_name)}</strong><br>
          العميل: ${esc(ord.customer_name || '—')} • العنوان: ${esc(ord.detailed_address_ar || '—')}<br>
          الفاتورة: <span class="num">${Number(ord.invoice_total || 0)} ج</span> • التوصيل: <span class="num">${Number(ord.delivery_fee || 0)} ج</span>`;
      });
    });

    // Assign from individual courier card
    root.querySelectorAll('[data-drv-assign-btn]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const drvId = btn.dataset.drvAssignBtn;
        const sel = root.querySelector(`[data-drv-order-select="${CSS.escape(drvId)}"]`);
        const noteEl = root.querySelector(`[data-drv-note="${CSS.escape(drvId)}"]`);
        const orderId = sel?.value || '';
        if (!orderId) return toast('اختر الطلب الأول من القائمة قبل التعيين.', 'orange');
        const note = noteEl?.value?.trim() || '';
        await runAction('order_assign_driver', { orderId, driverId: drvId, note }, 'تم تعيين الطلب على المندوب تلقائياً وسيظهر فوراً في تطبيقه ✓', { triggerEl: btn });
      });
    });

    // Quick assign from top waiting orders board
    root.querySelectorAll('[data-quick-assign]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const orderId = btn.dataset.quickAssign;
        const sel = root.querySelector(`[data-quick-drv-for="${CSS.escape(orderId)}"]`);
        const driverId = sel?.value || '';
        if (!driverId) return toast('اختر المندوب من القائمة أولاً.', 'orange');
        await runAction('order_assign_driver', { orderId, driverId, note: 'تعيين فوري من لوحة التحكم' }, 'تم تعيين الطلب للمندوب تلقائياً ✓', { triggerEl: btn });
      });
    });
  }

  // ============================================================================
  // 2. LIVE DELIVERY TRACKING MAP & OPERATING ZONES
  // ============================================================================
  function renderLiveFleetRowsHtml() {
    const sorted = [...state.drivers].sort((a, b) => {
      const rank = { busy: 0, online: 1, offline: 2 };
      return (rank[a.availability_status] ?? 3) - (rank[b.availability_status] ?? 3);
    });
    if (!sorted.length) return `<div class="empty-card" style="padding:1.2rem;"><strong>لا يوجد مناديب مسجلون بعد</strong></div>`;
    return sorted.map(d => {
      const hasGps = d.location && Number.isFinite(Number(d.location.latitude));
      const dotCls = d.availability_status === 'online' ? '' : d.availability_status === 'busy' ? 'busy' : 'off';
      return `
        <div class="fleet-row">
          <div style="min-inline-size:0;display:grid;gap:0.15rem;">
            <div style="display:flex;align-items:center;gap:0.4rem;">
              <span class="live-dot ${dotCls}"></span>
              <strong style="font-size:0.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(d.full_name)}</strong>
            </div>
            <small style="font-size:0.74rem;color:var(--text-muted);">
              ${availBadge(d.availability_status)} • ${hasGps ? `GPS ${fmtTime(d.location.updated_at)}` : 'لا يوجد موقع GPS بعد'}
            </small>
          </div>
          <div style="display:flex;gap:0.32rem;flex-shrink:0;">
            ${hasGps ? `<button type="button" class="btn btn-xs btn-primary" data-track-drv="${esc(d.id)}">تتبع</button>` : ''}
            ${d.phone ? `<a class="btn btn-xs btn-outline" href="tel:${esc(d.phone)}">اتصال</a>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  function bindFleetRowButtons() {
    document.querySelectorAll('[data-track-drv]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = state.drivers.find(x => x.id === btn.dataset.trackDrv);
        if (d?.location && activeMap) {
          activeMap.focusPoint(d.location.latitude, d.location.longitude);
          toast(`تم تحديد موقع ${d.full_name} على الخريطة`);
        }
      });
    });
  }

  async function renderMapView(root) {
    const workingCount = state.drivers.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const busyCount = state.drivers.filter(d => d.availability_status === 'busy').length;
    const withGpsCount = state.drivers.filter(d => d.location && Number.isFinite(Number(d.location.latitude))).length;

    root.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>خريطة متابعة الدليفري المباشرة (${workingCount} شغال الآن)</h2>
            <small style="color:var(--text-muted);">تحديث تلقائي كل 10 ثوانٍ • ${withGpsCount} لديهم GPS • ${busyCount} في توصيل</small>
          </div>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline" id="map-fit-btn">توسيط الخريطة</button>
            <button type="button" class="btn btn-sm btn-orange" id="start-draw-zone-btn">+ رسم منطقة تشغيل</button>
          </div>
        </div>

        <div class="subtabs-bar" id="map-filter-bar">
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'working' ? 'active' : ''}" data-dm="working">الشغالين الآن (${workingCount})</button>
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'busy' ? 'active' : ''}" data-dm="busy">في توصيل (${busyCount})</button>
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'all' ? 'active' : ''}" data-dm="all">كل المناديب (${state.drivers.length})</button>
          <button type="button" class="subtab-pill ${mapFilters.showBranches ? 'active' : ''}" id="tog-branches">المطاعم</button>
          <button type="button" class="subtab-pill ${mapFilters.showOrders ? 'active' : ''}" id="tog-orders">الطلبات</button>
          <button type="button" class="subtab-pill ${mapFilters.showZones ? 'active' : ''}" id="tog-zones">المناطق</button>
        </div>

        <form id="zone-draw-bar" hidden style="display:grid;gap:0.6rem;padding:0.8rem;border-radius:var(--radius-md);background:var(--surface-alt);border:1.5px solid var(--brand-orange);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">
            <strong style="font-size:0.88rem;color:var(--brand-orange-dark);">اضغط على الخريطة لرسم حدود المنطقة (3 نقاط على الأقل)</strong>
            <span class="badge badge-orange" id="draw-stats-badge">0 نقطة • 0 كم²</span>
          </div>
          <div class="form-grid-2">
            <input class="input" id="zd-name" required placeholder="اسم المنطقة (مثلاً: مدينة نصر / المعادي)">
            <div style="display:flex;gap:0.4rem;">
              <input class="input" id="zd-city" value="القاهرة" placeholder="المدينة / المحافظة">
              <input type="color" id="zd-color" value="#673B91" style="inline-size:48px;block-size:42px;border-radius:8px;border:1px solid var(--border);cursor:pointer;">
            </div>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline" id="zd-undo">تراجع عن نقطة</button>
            <button type="button" class="btn btn-sm btn-danger" id="zd-cancel">إلغاء الرسم</button>
            <button type="submit" class="btn btn-sm btn-success" id="zd-save-btn" style="margin-inline-start:auto;">حفظ المنطقة ✓</button>
          </div>
        </form>

        <div class="map-layout">
          <div id="live-ops-map" class="map-frame-box"></div>
          <div class="panel" style="padding:0.8rem;">
            <h3 style="font-size:0.9rem;">متابعة المناديب الآن (${state.drivers.length})</h3>
            <div class="fleet-list" id="live-fleet-list">${renderLiveFleetRowsHtml()}</div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>مناطق التشغيل المرسومة (${state.zones.length})</h2></div>
        ${state.zones.length === 0
          ? `<div class="empty-card"><strong>لا توجد مناطق مرسومة بعد</strong><small>اضغط «+ رسم منطقة تشغيل» بالأعلى وحدد النقاط على الخريطة لحفظها وتشغيل التطبيقات بداخلها.</small></div>`
          : `<div class="entity-grid">${state.zones.map(z => `
              <article class="entity-card">
                <div class="entity-head">
                  <div class="entity-title-row">
                    <span style="inline-size:14px;block-size:14px;border-radius:4px;background:${esc(z.color || '#673B91')};display:inline-block;"></span>
                    <div class="entity-meta">
                      <strong>${esc(z.name_ar)}</strong>
                      <small>${esc(z.city_ar || '')} • ${Number(z.area_km2 || 0).toFixed(2)} كم²</small>
                    </div>
                  </div>
                  <span class="badge ${z.is_active ? 'badge-green' : 'badge-red'}">${z.is_active ? 'نشطة' : 'متوقفة'}</span>
                </div>
                <div style="display:grid;gap:0.45rem;font-size:0.83rem;">
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>تشغيل المنطقة بالكامل</span><label class="switch"><input type="checkbox" data-z-tog="is_active" data-zid="${esc(z.id)}" ${z.is_active ? 'checked' : ''}><span class="switch-track"></span></label></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>سِكّة مطاعم وفود بالمنطقة</span><label class="switch"><input type="checkbox" data-z-tog="restaurants_enabled" data-zid="${esc(z.id)}" ${z.restaurants_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>تطبيق المندوب بالمنطقة</span><label class="switch"><input type="checkbox" data-z-tog="delivery_enabled" data-zid="${esc(z.id)}" ${z.delivery_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                </div>
                <div class="entity-actions">
                  <button type="button" class="btn btn-sm btn-outline" data-focus-zone="${esc(z.id)}">عرض على الخريطة</button>
                  <button type="button" class="btn btn-sm btn-danger" data-del-zone="${esc(z.id)}">حذف</button>
                </div>
              </article>`).join('')}</div>`}
      </section>`;

    activeMap = await window.SekkaMap.mountZonesMap(document.getElementById('live-ops-map'), state, {
      onDraftChange(count, area) {
        const b = document.getElementById('draw-stats-badge');
        if (b) b.textContent = `${count} نقطة • ${area.toFixed(2)} كم²`;
      }
    });
    if (activeMap) activeMap.setFilters(mapFilters);
    bindFleetRowButtons();
    startFleetPolling();

    root.querySelectorAll('[data-dm]').forEach(btn => btn.addEventListener('click', () => {
      mapFilters.driverMode = btn.dataset.dm;
      root.querySelectorAll('[data-dm]').forEach(x => x.classList.toggle('active', x.dataset.dm === mapFilters.driverMode));
      activeMap?.setFilters(mapFilters);
    }));
    root.querySelector('#tog-branches')?.addEventListener('click', (e) => { mapFilters.showBranches = !mapFilters.showBranches; e.currentTarget.classList.toggle('active', mapFilters.showBranches); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-orders')?.addEventListener('click', (e) => { mapFilters.showOrders = !mapFilters.showOrders; e.currentTarget.classList.toggle('active', mapFilters.showOrders); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-zones')?.addEventListener('click', (e) => { mapFilters.showZones = !mapFilters.showZones; e.currentTarget.classList.toggle('active', mapFilters.showZones); activeMap?.setFilters(mapFilters); });
    root.querySelector('#map-fit-btn')?.addEventListener('click', () => activeMap?.fitAll());

    const drawBar = document.getElementById('zone-draw-bar');
    root.querySelector('#start-draw-zone-btn')?.addEventListener('click', () => {
      drawBar.hidden = false; activeMap?.startDrawing();
      toast('اضغط على الخريطة لتحديد نقاط حدود المنطقة');
    });
    root.querySelector('#zd-undo')?.addEventListener('click', () => activeMap?.undoPoint());
    root.querySelector('#zd-cancel')?.addEventListener('click', () => { activeMap?.cancelDrawing(); drawBar.hidden = true; });
    drawBar?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pts = activeMap?.getDraftPoints() || [];
      if (pts.length < 3) return toast('حدد 3 نقاط على الأقل على الخريطة', 'orange');
      const area = window.SekkaMap.computePolygonAreaKm2(pts);
      const ok = await runAction('zone_create', {
        name_ar: document.getElementById('zd-name').value.trim(),
        city_ar: document.getElementById('zd-city').value.trim(),
        color: document.getElementById('zd-color').value,
        polygon: pts,
        area_km2: Number(area.toFixed(2))
      }, 'تم حفظ المنطقة بنجاح ✓', {
        triggerEl: document.getElementById('zd-save-btn'),
        optimisticFn: (res) => { if (res.zone) state.zones.unshift(res.zone); }
      });
      if (ok) { activeMap?.cancelDrawing(); drawBar.hidden = true; }
    });

    root.querySelectorAll('[data-z-tog]').forEach(inp => inp.addEventListener('change', () => {
      const zid = inp.dataset.zid, field = inp.dataset.zTog, val = inp.checked;
      runAction('zone_toggle', { zoneId: zid, [field]: val }, 'تم تحديث المنطقة ✓', {
        triggerEl: inp,
        fullRefresh: false,
        optimisticFn: () => { const z = state.zones.find(x => x.id === zid); if (z) z[field] = val; activeMap?.refresh(state); }
      });
    }));
    root.querySelectorAll('[data-focus-zone]').forEach(btn => btn.addEventListener('click', () => {
      const z = state.zones.find(x => x.id === btn.dataset.focusZone);
      if (z) { activeMap?.focusZone(z); document.getElementById('live-ops-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }));
    root.querySelectorAll('[data-del-zone]').forEach(btn => btn.addEventListener('click', () => {
      if (!confirm('حذف منطقة التشغيل هذه نهائياً؟')) return;
      const zid = btn.dataset.delZone;
      runAction('zone_delete', { zoneId: zid }, 'تم حذف المنطقة ✓', {
        triggerEl: btn,
        optimisticFn: () => { state.zones = state.zones.filter(x => x.id !== zid); }
      });
    }));
  }

  // ============================================================================
  // 3. COURIERS, REAL DOCUMENTS & SUPPORT TICKETS
  // ============================================================================
  function renderChangeRequestCardHtml(cr) {
    const label = window.SEKKA_DRIVER_DOC_LABELS[cr.change_type] || cr.change_type;
    const isPending = cr.status === 'PENDING_REVIEW';
    return `
      <article class="entity-card" style="${isPending ? 'border-color:rgba(244,122,38,0.55);' : ''}">
        <div class="entity-head">
          <div class="entity-meta">
            <strong>${esc(cr.driver_name)} • ${esc(label)}</strong>
            <small dir="ltr">${esc(cr.driver_phone || '')} ${cr.driver_code ? '• #' + esc(cr.driver_code) : ''} • ${fmtTime(cr.created_at)}</small>
          </div>
          ${statusBadge(cr.status)}
        </div>
        ${cr.reason_ar ? `<div style="font-size:0.8rem;color:var(--text-muted);background:var(--surface-alt);padding:0.42rem 0.6rem;border-radius:var(--radius-sm);">ملاحظة المندوب: ${esc(cr.reason_ar)}</div>` : ''}
        <div class="change-compare-grid">
          <div class="change-photo-box" data-cr-view="${esc(cr.id)}::current">
            ${cr.current_photo_url ? `<img src="${esc(cr.current_photo_url)}" alt="الحالية" loading="lazy">` : `<div style="block-size:130px;display:grid;place-items:center;color:var(--text-muted);font-size:0.78rem;">لا توجد صورة سابقة</div>`}
            <small>الصورة المعتمدة حالياً</small>
          </div>
          <div class="change-photo-box proposed" data-cr-view="${esc(cr.id)}::proposed">
            ${cr.proposed_photo_url ? `<img src="${esc(cr.proposed_photo_url)}" alt="الجديدة" loading="lazy">` : `<div style="block-size:130px;display:grid;place-items:center;color:var(--text-muted);font-size:0.78rem;">تعذر تحميل الصورة</div>`}
            <small style="color:var(--brand-orange-dark);">الصورة الجديدة المطلوب اعتمادها</small>
          </div>
        </div>
        ${cr.admin_notes_ar ? `<div style="font-size:0.78rem;color:var(--primary);">رد الإدارة: ${esc(cr.admin_notes_ar)}</div>` : ''}
        ${isPending ? `
          <div class="entity-actions">
            <button type="button" class="btn btn-sm btn-success" data-cr-review="${esc(cr.id)}::APPROVED">موافقة وتطبيق التعديل ✓</button>
            <button type="button" class="btn btn-sm btn-danger" data-cr-review="${esc(cr.id)}::REJECTED">رفض التعديل</button>
          </div>` : ''}
      </article>`;
  }

  function renderCouriersView(root) {
    const tab = subTab.couriers;
    const webDriverApps = state.webApplications.filter(a => a.applicant_type === 'driver');
    const allChanges = state.driverChangeRequests || [];
    const pendingChangesCount = allChanges.filter(c => c.status === 'PENDING_REVIEW').length;
    const pendingCount = state.drivers.filter(d => d.account_status === 'pending').length;
    const approvedCount = state.drivers.filter(d => d.account_status === 'approved').length;
    const openTickets = state.supportTickets.filter(t => t.status !== 'closed' && t.status !== 'resolved').length;

    const filterDrivers = () => state.drivers.filter(d => {
      if (tab === 'pending' && d.account_status !== 'pending') return false;
      if (tab === 'approved' && d.account_status !== 'approved') return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${d.full_name} ${d.phone} ${d.email} ${d.driver_code} ${d.vehicle_plate_number}`.toLowerCase().includes(q);
      }
      return true;
    });

    let bodyHtml = '';
    if (tab === 'changes') {
      bodyHtml = allChanges.length === 0
        ? `<div class="empty-card"><strong>لا توجد طلبات تعديل صور أو مستندات حالياً</strong><small>أي مندوب يطلب تغيير صورته الشخصية أو أي مستند سيظهر طلبه هنا للمقارنة والموافقة قبل أي تغيير.</small></div>`
        : `<div class="entity-grid">${allChanges.map(renderChangeRequestCardHtml).join('')}</div>`;
    } else if (tab === 'web') {
      bodyHtml = webDriverApps.length === 0
        ? `<div class="empty-card"><strong>لا توجد طلبات مناديب من الموقع العام حالياً</strong></div>`
        : `<div class="entity-grid">${webDriverApps.map(renderWebAppCardHtml).join('')}</div>`;
    } else if (tab === 'support') {
      bodyHtml = state.supportTickets.length === 0
        ? `<div class="empty-card"><strong>لا توجد تذاكر دعم فني حالياً</strong></div>`
        : `<div class="entity-grid">${state.supportTickets.map(renderSupportTicketCardHtml).join('')}</div>`;
    } else {
      const list = filterDrivers();
      bodyHtml = list.length === 0
        ? `<div class="empty-card"><strong>لا يوجد مناديب في هذا القسم</strong><small>أي مندوب يسجّل من تطبيق سِكّة توصيل ويرفع مستنداته سيظهر هنا فوراً.</small></div>`
        : `<div class="entity-grid">${list.map(renderDriverCardHtml).join('')}</div>`;
    }

    root.innerHTML = `
      <div class="subtabs-bar">
        <button type="button" class="subtab-pill ${tab === 'pending' ? 'active' : ''}" data-ct="pending">بانتظار المراجعة <span class="subtab-count">${pendingCount}</span></button>
        <button type="button" class="subtab-pill ${tab === 'changes' ? 'active' : ''}" data-ct="changes">تعديلات الصور والمستندات <span class="subtab-count">${pendingChangesCount}</span></button>
        <button type="button" class="subtab-pill ${tab === 'approved' ? 'active' : ''}" data-ct="approved">المعتمدون <span class="subtab-count">${approvedCount}</span></button>
        <button type="button" class="subtab-pill ${tab === 'all' ? 'active' : ''}" data-ct="all">الكل <span class="subtab-count">${state.drivers.length}</span></button>
        <button type="button" class="subtab-pill ${tab === 'web' ? 'active' : ''}" data-ct="web">طلبات الموقع <span class="subtab-count">${webDriverApps.length}</span></button>
        <button type="button" class="subtab-pill ${tab === 'support' ? 'active' : ''}" data-ct="support">الدعم الفني <span class="subtab-count">${openTickets}</span></button>
      </div>
      <input type="search" class="input" id="couriers-mobile-search" value="${esc(searchText)}" placeholder="ابحث بالاسم أو الهاتف أو كود المندوب...">
      ${bodyHtml}`;

    root.querySelectorAll('[data-ct]').forEach(b => b.addEventListener('click', () => { subTab.couriers = b.dataset.ct; renderCouriersView(root); }));
    root.querySelector('#couriers-mobile-search')?.addEventListener('input', (e) => { searchText = e.target.value; renderCouriersView(root); });

    root.querySelectorAll('[data-drv-doc-open]').forEach(el => {
      el.addEventListener('click', () => {
        const [drvId, idxStr] = el.dataset.drvDocOpen.split('::');
        const drv = state.drivers.find(d => d.id === drvId);
        if (!drv) return;
        const slides = (drv.documents || []).filter(doc => doc.signed_url).map(doc => ({
          id: doc.id,
          kind: 'driver_doc',
          url: doc.signed_url,
          mime: doc.mime_type,
          label: window.SEKKA_DRIVER_DOC_LABELS[doc.document_type] || doc.document_type,
          ownerName: drv.full_name,
          status: doc.verification_status,
          note: doc.rejection_reason
        }));
        openDocViewer(slides, Number(idxStr) || 0);
      });
    });

    root.querySelectorAll('[data-drv-action]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const [drvId, act] = btn.dataset.drvAction.split('::');
        const drv = state.drivers.find(x => x.id === drvId);
        if (act === 'delete') {
          if (!confirm('تحذير: سيتم حذف المندوب وجميع مستنداته وصوره نهائياً من قاعدة البيانات. هل أنت متأكد؟')) return;
          await runAction('driver_delete', { driverId: drvId }, 'تم حذف المندوب وجميع مستنداته نهائياً ✓', {
            triggerEl: btn,
            optimisticFn: () => { state.drivers = state.drivers.filter(x => x.id !== drvId); }
          });
        } else if (act === 'edit') {
          openDriverEditModal(drvId);
        } else if (act === 'rejected' || act === 'needs_correction') {
          const note = prompt('اكتب سبب الرفض أو التعديل المطلوب (سيظهر للمندوب في التطبيق):', '');
          if (note === null) return;
          await runAction('driver_review', { driverId: drvId, status: act, note }, 'تم تحديث حالة المندوب ✓', {
            triggerEl: btn,
            optimisticFn: () => {
              if (!drv) return;
              drv.account_status = act === 'rejected' ? 'rejected' : 'pending';
              if (drv.latest_request) drv.latest_request.administrator_notes_ar = note;
            }
          });
        } else {
          await runAction('driver_review', { driverId: drvId, status: act }, act === 'approved' ? 'تم اعتماد وتفعيل المندوب في التطبيق فوراً ✓' : 'تم تحديث حالة المندوب ✓', {
            triggerEl: btn,
            optimisticFn: () => {
              if (!drv) return;
              drv.account_status = act;
              if (act === 'approved') {
                drv.verification_status = 'verified';
                (drv.documents || []).forEach(doc => { doc.verification_status = 'verified'; doc.rejection_reason = null; });
              } else if (act === 'suspended') {
                drv.availability_status = 'offline';
              }
            }
          });
        }
      });
    });

    root.querySelectorAll('[data-cr-view]').forEach(box => {
      box.addEventListener('click', () => {
        const [crId, which] = box.dataset.crView.split('::');
        const cr = (state.driverChangeRequests || []).find(x => x.id === crId);
        if (!cr) return;
        const label = window.SEKKA_DRIVER_DOC_LABELS[cr.change_type] || cr.change_type;
        const slides = [];
        if (cr.current_photo_url) {
          slides.push({ id: null, kind: 'plain', url: cr.current_photo_url, label: `${label} (الحالية المعتمدة)`, ownerName: cr.driver_name, status: 'APPROVED' });
        }
        if (cr.proposed_photo_url) {
          slides.push({ id: null, kind: 'plain', url: cr.proposed_photo_url, label: `${label} (الجديدة المطلوب اعتمادها)`, ownerName: cr.driver_name, status: cr.status });
        }
        if (!slides.length) return;
        const startIdx = which === 'proposed' && slides.length > 1 ? 1 : 0;
        openDocViewer(slides, startIdx);
      });
    });

    root.querySelectorAll('[data-cr-review]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const [requestId, decision] = btn.dataset.crReview.split('::');
        let note = '';
        if (decision === 'REJECTED') {
          const input = prompt('اكتب سبب رفض تعديل الصورة/المستند (سيظهر للمندوب):', '');
          if (input === null) return;
          note = input.trim();
        }
        await runAction(
          'driver_change_request_review',
          { requestId, decision, note },
          decision === 'APPROVED' ? 'تم اعتماد وتطبيق التعديل الجديد على حساب المندوب ✓' : 'تم رفض طلب التعديل ✓',
          { triggerEl: btn }
        );
      });
    });

    bindWebAppEvents(root);
    bindSupportTicketEvents(root);
  }

  function renderDriverCardHtml(d) {
    const docs = d.documents || [];
    const init = esc((d.full_name || 'د').trim().charAt(0).toUpperCase());
    const avatar = d.avatar_url
      ? `<img src="${esc(d.avatar_url)}" alt="" class="entity-avatar">`
      : `<div class="entity-avatar">${init}</div>`;

    const docsHtml = docs.length === 0
      ? `<div style="font-size:0.8rem;color:var(--text-muted);padding:0.55rem;border-radius:var(--radius-sm);background:var(--surface-alt);">لم يرفع هذا المندوب مستندات بعد.</div>`
      : `<div>
          <div style="font-size:0.78rem;font-weight:800;margin-bottom:0.4rem;color:var(--primary);">المستندات المرفوعة (${docs.length}) — اضغط أي صورة للتكبير والتدوير والمراجعة:</div>
          <div class="doc-thumb-grid">
            ${docs.map((doc, idx) => {
              const label = window.SEKKA_DRIVER_DOC_LABELS[doc.document_type] || doc.document_type;
              const stLabel = window.SEKKA_DOC_STATUS_META[doc.verification_status]?.labelAr || doc.verification_status;
              return `
                <div class="doc-thumb-card" data-drv-doc-open="${esc(d.id)}::${idx}" title="اضغط للتكبير والتدوير">
                  <div class="doc-thumb-img-wrap">
                    ${doc.signed_url ? `<img src="${esc(doc.signed_url)}" alt="${esc(label)}" loading="lazy">` : `<span style="color:#aaa;font-size:0.72rem;">ملف</span>`}
                    <span class="doc-thumb-status-dot ${esc(doc.verification_status)}">${esc(stLabel)}</span>
                  </div>
                  <div class="doc-thumb-caption">${esc(label)}</div>
                </div>`;
            }).join('')}
          </div>
        </div>`;

    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-title-row">
            ${avatar}
            <div class="entity-meta">
              <strong>${esc(d.full_name)}</strong>
              <small dir="ltr">${esc(d.phone || '')} ${d.driver_code ? '• #' + esc(d.driver_code) : ''}</small>
            </div>
          </div>
          <div style="display:flex;gap:0.25rem;flex-wrap:wrap;justify-content:flex-end;">
            ${statusBadge(d.account_status)}
            ${availBadge(d.availability_status)}
          </div>
        </div>

        <div class="entity-info-chips">
          ${d.email ? `<span class="info-chip" dir="ltr">${esc(d.email)}</span>` : ''}
          ${d.vehicle_type ? `<span class="info-chip">${esc(d.vehicle_type)} ${esc(d.vehicle_model || '')}</span>` : '<span class="info-chip">لم تُحدد مركبة</span>'}
          ${d.vehicle_plate_number ? `<span class="info-chip">لوحة: ${esc(d.vehicle_plate_number)}</span>` : ''}
          <span class="info-chip">تسجيل: ${fmtTime(d.created_at)}</span>
        </div>

        ${d.latest_request?.administrator_notes_ar ? `<div style="font-size:0.78rem;color:var(--brand-orange-dark);background:var(--orange-soft);padding:0.45rem 0.65rem;border-radius:var(--radius-sm);">ملاحظة سابقة: ${esc(d.latest_request.administrator_notes_ar)}</div>` : ''}

        ${docsHtml}

        <div class="entity-actions">
          ${d.account_status !== 'approved' ? `<button type="button" class="btn btn-sm btn-success" data-drv-action="${esc(d.id)}::approved">اعتماد وتفعيل ✓</button>` : ''}
          ${d.account_status === 'pending' ? `<button type="button" class="btn btn-sm btn-orange" data-drv-action="${esc(d.id)}::needs_correction">طلب تعديل</button>` : ''}
          ${d.account_status !== 'suspended' ? `<button type="button" class="btn btn-sm btn-outline" data-drv-action="${esc(d.id)}::suspended">إيقاف</button>` : `<button type="button" class="btn btn-sm btn-success" data-drv-action="${esc(d.id)}::approved">إعادة تفعيل</button>`}
          <button type="button" class="btn btn-sm btn-outline" data-drv-action="${esc(d.id)}::edit">تعديل</button>
          <button type="button" class="btn btn-sm btn-danger" data-drv-action="${esc(d.id)}::delete">حذف نهائي</button>
        </div>
      </article>`;
  }

  function openDriverEditModal(driverId) {
    const d = state.drivers.find(x => x.id === driverId);
    if (!d) return;
    document.getElementById('dm-title').textContent = `تعديل بيانات المندوب: ${d.full_name}`;
    document.getElementById('dm-body').innerHTML = `
      <form id="drv-edit-form" style="display:grid;gap:0.7rem;">
        <div class="form-grid-2">
          <div class="field"><label>الاسم بالكامل</label><input class="input" id="de-name" value="${esc(d.full_name)}" required></div>
          <div class="field"><label>رقم الهاتف</label><input class="input" id="de-phone" dir="ltr" value="${esc(d.phone || '')}" required></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>نوع المركبة</label><input class="input" id="de-vtype" value="${esc(d.vehicle_type || '')}"></div>
          <div class="field"><label>الموديل</label><input class="input" id="de-vmodel" value="${esc(d.vehicle_model || '')}"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>رقم اللوحة</label><input class="input" id="de-plate" value="${esc(d.vehicle_plate_number || '')}"></div>
          <div class="field"><label>حالة التوفر</label>
            <select class="select" id="de-av">
              <option value="online" ${d.availability_status === 'online' ? 'selected' : ''}>متاح الآن (online)</option>
              <option value="busy" ${d.availability_status === 'busy' ? 'selected' : ''}>في توصيل (busy)</option>
              <option value="offline" ${d.availability_status === 'offline' ? 'selected' : ''}>غير متصل (offline)</option>
            </select>
          </div>
        </div>
        <button type="submit" class="btn btn-primary" id="de-save-btn">حفظ التعديلات في قاعدة البيانات ✓</button>
      </form>`;
    document.getElementById('drv-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const patch = {
        driverId: d.id,
        full_name: document.getElementById('de-name').value.trim(),
        phone: document.getElementById('de-phone').value.trim(),
        vehicle_type: document.getElementById('de-vtype').value.trim() || null,
        vehicle_model: document.getElementById('de-vmodel').value.trim() || null,
        vehicle_plate_number: document.getElementById('de-plate').value.trim() || null,
        availability_status: document.getElementById('de-av').value
      };
      const ok = await runAction('driver_update', patch, 'تم تحديث بيانات المندوب ✓', {
        triggerEl: document.getElementById('de-save-btn'),
        optimisticFn: () => Object.assign(d, patch)
      });
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  function renderSupportTicketCardHtml(t) {
    const msgs = t.messages || [];
    const isRestaurant = t.participant_type === 'restaurant' || (!t.driver_id && !!t.restaurant_id);
    const participantLabel = isRestaurant
      ? `المطعم: ${esc(t.restaurant_name || t.participant_name || 'مطعم')}`
      : `المندوب: ${esc(t.driver_name || t.participant_name || 'مندوب')}`;
    const roleBadge = isRestaurant
      ? `<span class="badge badge-purple" style="margin-inline-start:6px;">مطعم</span>`
      : `<span class="badge badge-orange" style="margin-inline-start:6px;">مندوب</span>`;
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-title-row">
            ${isRestaurant ? restLogoHtml(t.restaurant_logo_url, t.restaurant_name || 'مطعم') : ''}
            <div class="entity-meta">
              <strong>${esc(t.subject || (isRestaurant ? 'دعم فني للمطعم' : 'تذكرة دعم فني'))}${roleBadge}</strong>
              <small>${participantLabel} • ${fmtTime(t.updated_at)}</small>
            </div>
          </div>
          <span class="badge ${t.status === 'resolved' || t.status === 'closed' ? 'badge-green' : 'badge-orange'}">${esc(t.status)}</span>
        </div>
        <div class="chat-box">
          ${msgs.map(m => `<div class="chat-bubble ${(m.sender_role === 'driver' || m.sender_role === 'restaurant') ? 'driver' : 'support'}">${esc(m.message_text)}</div>`).join('')}
        </div>
        <form class="ticket-reply-form" data-tid="${esc(t.id)}" style="display:flex;gap:0.4rem;">
          <input class="input" required placeholder="${isRestaurant ? 'اكتب ردك للمطعم هنا...' : 'اكتب ردك للمندوب هنا...'}">
          <button type="submit" class="btn btn-sm btn-primary">إرسال</button>
        </form>
        <div class="entity-actions">
          <button type="button" class="btn btn-sm btn-outline" data-t-close="${esc(t.id)}">إغلاق التذكرة</button>
          <button type="button" class="btn btn-sm btn-danger" data-t-del="${esc(t.id)}">حذف</button>
        </div>
      </article>`;
  }

  function bindSupportTicketEvents(root) {
    root.querySelectorAll('.ticket-reply-form').forEach(f => f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = f.querySelector('input');
      const btn = f.querySelector('button[type="submit"]');
      const text = inp.value.trim();
      if (!text) return;
      const tid = f.dataset.tid;
      await runAction('support_reply', { ticketId: tid, message_text: text }, 'تم إرسال الرد فوراً ✓', {
        triggerEl: btn,
        optimisticFn: () => {
          const t = state.supportTickets.find(x => x.id === tid);
          if (t) { t.messages = t.messages || []; t.messages.push({ sender_role: 'admin', message_text: text, created_at: new Date().toISOString() }); }
        }
      });
    }));
    root.querySelectorAll('[data-t-close]').forEach(b => b.addEventListener('click', () => {
      const tid = b.dataset.tClose;
      runAction('support_status', { ticketId: tid, status: 'resolved' }, 'تم إغلاق التذكرة ✓', {
        triggerEl: b,
        optimisticFn: () => { const t = state.supportTickets.find(x => x.id === tid); if (t) t.status = 'resolved'; }
      });
    }));
    root.querySelectorAll('[data-t-del]').forEach(b => b.addEventListener('click', () => {
      if (!confirm('حذف تذكرة الدعم ورسائلها نهائياً؟')) return;
      const tid = b.dataset.tDel;
      runAction('support_delete', { ticketId: tid }, 'تم حذف التذكرة ✓', {
        triggerEl: b,
        optimisticFn: () => { state.supportTickets = state.supportTickets.filter(x => x.id !== tid); }
      });
    }));
  }

  // ============================================================================
  // 4. PARTNERS (RESTAURANTS + SUPERMARKETS + BRANCHES + DOCS + NOTES + WEB APPS)
  // ============================================================================
  function renderPartnersView(root) {
    const tab = subTab.partners;
    const isMarket = (r) => /ماركت|سوبر|بقالة|market/i.test(String(r.category_ar || ''));
    const webPartnerApps = state.webApplications.filter(a => a.applicant_type !== 'driver');
    const pendingCount = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length;
    const restaurantTickets = state.supportTickets.filter(t => t.participant_type === 'restaurant' || (!t.driver_id && !!t.restaurant_id));
    const openRestTickets = restaurantTickets.filter(t => t.status !== 'closed' && t.status !== 'resolved').length;

    const list = state.restaurants.filter(r => {
      if (tab === 'restaurants' && isMarket(r)) return false;
      if (tab === 'supermarkets' && !isMarket(r)) return false;
      if (tab === 'pending' && r.verification_status !== 'PENDING_REVIEW') return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${r.name_ar} ${r.owner_full_name_ar} ${r.contact_phone} ${r.category_ar}`.toLowerCase().includes(q);
      }
      return true;
    });

    root.innerHTML = `
      <div class="subtabs-bar">
        <button type="button" class="subtab-pill ${tab === 'all' ? 'active' : ''}" data-pt="all">الكل <span class="subtab-count">${state.restaurants.length}</span></button>
        <button type="button" class="subtab-pill ${tab === 'restaurants' ? 'active' : ''}" data-pt="restaurants">مطاعم</button>
        <button type="button" class="subtab-pill ${tab === 'supermarkets' ? 'active' : ''}" data-pt="supermarkets">سوبر ماركت</button>
        <button type="button" class="subtab-pill ${tab === 'pending' ? 'active' : ''}" data-pt="pending">بانتظار المراجعة <span class="subtab-count">${pendingCount}</span></button>
        <button type="button" class="subtab-pill ${tab === 'support' ? 'active' : ''}" data-pt="support">دعم المطاعم <span class="subtab-count">${openRestTickets}</span></button>
        <button type="button" class="subtab-pill ${tab === 'web' ? 'active' : ''}" data-pt="web">طلبات الموقع <span class="subtab-count">${webPartnerApps.length}</span></button>
      </div>
      <input type="search" class="input" id="partners-mobile-search" value="${esc(searchText)}" placeholder="ابحث باسم المطعم أو السوبر ماركت أو الهاتف...">
      ${tab === 'web'
        ? (webPartnerApps.length === 0
            ? `<div class="empty-card"><strong>لا توجد طلبات انضمام شركاء من الموقع حالياً</strong></div>`
            : `<div class="entity-grid">${webPartnerApps.map(renderWebAppCardHtml).join('')}</div>`)
        : tab === 'support'
        ? (restaurantTickets.length === 0
            ? `<div class="empty-card"><strong>لا توجد محادثات دعم من المطاعم حالياً</strong><small>أي مطعم يراسل الدعم الفني من تطبيق سِكّة فود ستظهر محادثته هنا للرد الفوري.</small></div>`
            : `<div class="entity-grid">${restaurantTickets.map(renderSupportTicketCardHtml).join('')}</div>`)
        : (list.length === 0
            ? `<div class="empty-card"><strong>لا يوجد شركاء مسجّلون في هذا القسم بعد</strong><small>أي مطعم أو سوبر ماركت يسجّل من تطبيق سِكّة مطاعم سيظهر هنا فوراً بكامل أوراقه وفروعه.</small></div>`
            : `<div class="entity-grid">${list.map(renderPartnerCardHtml).join('')}</div>`)}`;

    root.querySelectorAll('[data-pt]').forEach(b => b.addEventListener('click', () => { subTab.partners = b.dataset.pt; renderPartnersView(root); }));
    root.querySelector('#partners-mobile-search')?.addEventListener('input', (e) => { searchText = e.target.value; renderPartnersView(root); });

    root.querySelectorAll('[data-rest-doc-open]').forEach(el => {
      el.addEventListener('click', () => {
        const [rid, idxStr] = el.dataset.restDocOpen.split('::');
        const r = state.restaurants.find(x => x.id === rid);
        if (!r) return;
        const slides = (r.documents || []).filter(d => d.signed_url).map(doc => ({
          id: doc.id,
          kind: 'restaurant_doc',
          url: doc.signed_url,
          mime: doc.mime_type,
          label: window.SEKKA_PARTNER_DOC_LABELS[doc.document_type] || doc.document_type,
          ownerName: r.name_ar,
          status: doc.verification_status,
          note: doc.admin_note_ar
        }));
        openDocViewer(slides, Number(idxStr) || 0);
      });
    });

    root.querySelectorAll('[data-rest-act]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const [rid, act] = btn.dataset.restAct.split('::');
        const r = state.restaurants.find(x => x.id === rid);
        if (act === 'delete') {
          if (!confirm('حذف الشريك وجميع فروعه ومستنداته نهائياً من قاعدة البيانات؟')) return;
          await runAction('restaurant_delete', { restaurantId: rid }, 'تم حذف الشريك نهائياً ✓', {
            triggerEl: btn,
            optimisticFn: () => { state.restaurants = state.restaurants.filter(x => x.id !== rid); }
          });
        } else if (act === 'edit') {
          openPartnerEditModal(rid);
        } else if (act === 'add_branch') {
          openAddBranchModal(rid);
        } else if (act === 'internal_note') {
          if (!r?.latest_request?.id) return toast('لا يوجد طلب تسجيل مرتبط لإضافة ملاحظة عليه', 'orange');
          const note = prompt('ملاحظة إدارية داخلية (لا تظهر للمطعم):', '');
          if (!note || !note.trim()) return;
          await runAction('restaurant_internal_note', { registrationRequestId: r.latest_request.id, note: note.trim() }, 'تم حفظ الملاحظة الداخلية ✓', { triggerEl: btn });
        } else if (act === 'REJECTED' || act === 'NEEDS_CORRECTION') {
          const note = prompt('اكتب الملاحظة أو سبب التعديل (سيصل للمطعم كإشعار):', '');
          if (note === null) return;
          await runAction('restaurant_review', { restaurantId: rid, status: act, note }, 'تم تحديث حالة الشريك وإبلاغه ✓', {
            triggerEl: btn,
            optimisticFn: () => { if (r) { r.verification_status = act; r.is_active = false; } }
          });
        } else {
          await runAction('restaurant_review', { restaurantId: rid, status: act }, act === 'APPROVED' ? 'تم قبول وتفعيل الشريك في التطبيق فوراً ✓' : 'تم تحديث حالة الشريك ✓', {
            triggerEl: btn,
            optimisticFn: () => { if (r) { r.verification_status = act; r.is_active = act === 'APPROVED'; } }
          });
        }
      });
    });

    root.querySelectorAll('[data-tog-branch]').forEach(b => b.addEventListener('click', () => {
      const [branchId, next] = b.dataset.togBranch.split('::');
      runAction('branch_toggle', { branchId, is_active: next === 'true' }, 'تم تحديث حالة الفرع ✓', { triggerEl: b });
    }));
    root.querySelectorAll('[data-del-branch]').forEach(b => b.addEventListener('click', () => {
      if (!confirm('حذف هذا الفرع نهائياً؟')) return;
      runAction('branch_delete', { branchId: b.dataset.delBranch }, 'تم حذف الفرع ✓', { triggerEl: b });
    }));

    bindWebAppEvents(root);
    bindSupportTicketEvents(root);
  }

  function renderPartnerCardHtml(r) {
    const docs = r.documents || [];
    const branches = r.branches || [];
    const notes = r.internal_notes || [];
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-title-row">
            ${restLogoHtml(r.logo_signed_url, r.name_ar)}
            <div class="entity-meta">
              <strong>${esc(r.name_ar)}</strong>
              <small>${esc(r.category_ar || 'مطعم')} • المالك: ${esc(r.owner_full_name_ar || '—')}</small>
            </div>
          </div>
          ${statusBadge(r.verification_status)}
        </div>
        <div class="entity-info-chips">
          <a class="info-chip" href="tel:${esc(r.contact_phone || '')}" dir="ltr">${esc(r.contact_phone || '')}</a>
          ${r.email ? `<span class="info-chip" dir="ltr">${esc(r.email)}</span>` : ''}
          <span class="info-chip">${r.is_active ? 'نشط ✓' : 'متوقف'}</span>
          <span class="info-chip">${branches.length} فرع</span>
          ${r.allow_resubmission ? `<span class="info-chip" style="color:var(--brand-orange-dark);">مسموح بإعادة الرفع</span>` : ''}
        </div>

        ${branches.length ? `
        <div style="display:grid;gap:0.35rem;">
          <strong style="font-size:0.78rem;color:var(--text-muted);">الفروع المرتبطة:</strong>
          ${branches.map(b => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;padding:0.42rem 0.6rem;border-radius:var(--radius-sm);background:var(--surface-alt);font-size:0.78rem;flex-wrap:wrap;">
              <span><strong>${esc(b.name_ar)}</strong> — ${esc(b.address_ar || '')}</span>
              <div style="display:flex;gap:0.3rem;">
                <button type="button" class="btn btn-xs btn-outline" data-tog-branch="${esc(b.id)}::${!b.is_active}">${b.is_active ? 'إيقاف' : 'تفعيل'}</button>
                <button type="button" class="btn btn-xs btn-danger" data-del-branch="${esc(b.id)}">حذف</button>
              </div>
            </div>`).join('')}
        </div>` : ''}

        ${notes.length ? `
        <div style="font-size:0.76rem;background:var(--surface-alt);padding:0.45rem 0.6rem;border-radius:var(--radius-sm);">
          <strong>ملاحظات إدارية داخلية:</strong>
          ${notes.slice(0, 2).map(n => `<div>• ${esc(n.internal_note)}</div>`).join('')}
        </div>` : ''}

        ${docs.length ? `
        <div class="doc-thumb-grid">
          ${docs.map((doc, idx) => {
            const label = window.SEKKA_PARTNER_DOC_LABELS[doc.document_type] || doc.document_type;
            return `
              <div class="doc-thumb-card" data-rest-doc-open="${esc(r.id)}::${idx}">
                <div class="doc-thumb-img-wrap">
                  ${doc.signed_url ? `<img src="${esc(doc.signed_url)}" alt="${esc(label)}" loading="lazy">` : '<span>ملف</span>'}
                  <span class="doc-thumb-status-dot ${esc(doc.verification_status)}">${esc(window.SEKKA_DOC_STATUS_META[doc.verification_status]?.labelAr || doc.verification_status)}</span>
                </div>
                <div class="doc-thumb-caption">${esc(label)}</div>
              </div>`;
          }).join('')}
        </div>` : ''}

        <div class="entity-actions">
          ${r.verification_status !== 'APPROVED' ? `<button type="button" class="btn btn-sm btn-success" data-rest-act="${esc(r.id)}::APPROVED">اعتماد وتفعيل ✓</button>` : ''}
          <button type="button" class="btn btn-sm btn-orange" data-rest-act="${esc(r.id)}::NEEDS_CORRECTION">طلب تعديل</button>
          <button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::add_branch">+ فرع</button>
          <button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::edit">تعديل</button>
          <button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::internal_note">ملاحظة</button>
          <button type="button" class="btn btn-sm btn-danger" data-rest-act="${esc(r.id)}::delete">حذف نهائي</button>
        </div>
      </article>`;
  }

  function openPartnerEditModal(rid) {
    const r = state.restaurants.find(x => x.id === rid);
    if (!r) return;
    document.getElementById('dm-title').textContent = `تعديل بيانات الشريك: ${r.name_ar}`;
    document.getElementById('dm-body').innerHTML = `
      <form id="rest-edit-form" style="display:grid;gap:0.7rem;">
        <div class="form-grid-2">
          <div class="field"><label>اسم المطعم / السوبر ماركت</label><input class="input" id="re-name" value="${esc(r.name_ar)}" required></div>
          <div class="field"><label>التصنيف</label><input class="input" id="re-cat" value="${esc(r.category_ar || '')}"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>اسم المالك</label><input class="input" id="re-owner" value="${esc(r.owner_full_name_ar || '')}"></div>
          <div class="field"><label>رقم الهاتف</label><input class="input" id="re-phone" dir="ltr" value="${esc(r.contact_phone || '')}"></div>
        </div>
        <label style="display:flex;justify-content:space-between;align-items:center;"><span>الحساب نشط ويستقبل طلبات</span><label class="switch"><input type="checkbox" id="re-active" ${r.is_active ? 'checked' : ''}><span class="switch-track"></span></label></label>
        <label style="display:flex;justify-content:space-between;align-items:center;"><span>السماح بإعادة رفع المستندات</span><label class="switch"><input type="checkbox" id="re-resub" ${r.allow_resubmission ? 'checked' : ''}><span class="switch-track"></span></label></label>
        <button type="submit" class="btn btn-primary" id="re-save-btn">حفظ التعديلات ✓</button>
      </form>`;
    document.getElementById('rest-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const patch = {
        restaurantId: r.id,
        name_ar: document.getElementById('re-name').value.trim(),
        category_ar: document.getElementById('re-cat').value.trim(),
        owner_full_name_ar: document.getElementById('re-owner').value.trim(),
        contact_phone: document.getElementById('re-phone').value.trim(),
        is_active: document.getElementById('re-active').checked,
        allow_resubmission: document.getElementById('re-resub').checked
      };
      const ok = await runAction('restaurant_update', patch, 'تم تحديث بيانات الشريك ✓', {
        triggerEl: document.getElementById('re-save-btn'),
        optimisticFn: () => Object.assign(r, patch)
      });
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  function openAddBranchModal(restaurantId) {
    document.getElementById('dm-title').textContent = 'إضافة فرع جديد للشريك';
    document.getElementById('dm-body').innerHTML = `
      <form id="add-branch-form" style="display:grid;gap:0.7rem;">
        <div class="field"><label>اسم الفرع</label><input class="input" id="ab-name" required placeholder="مثلاً: فرع مدينة نصر"></div>
        <div class="field"><label>العنوان</label><input class="input" id="ab-addr" required placeholder="الشارع والمنطقة"></div>
        <div class="form-grid-2">
          <div class="field"><label>هاتف الفرع</label><input class="input" id="ab-phone" dir="ltr"></div>
          <div class="field"><label>ساعات العمل</label><input class="input" id="ab-hours" value="10 ص - 2 ص"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>خط العرض (Lat)</label><input class="input" id="ab-lat" type="number" step="any" value="30.0444"></div>
          <div class="field"><label>خط الطول (Lng)</label><input class="input" id="ab-lng" type="number" step="any" value="31.2357"></div>
        </div>
        <button type="submit" class="btn btn-primary" id="ab-save-btn">حفظ الفرع في قاعدة البيانات ✓</button>
      </form>`;
    document.getElementById('add-branch-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await runAction('branch_create', {
        restaurant_id: restaurantId,
        name_ar: document.getElementById('ab-name').value.trim(),
        address_ar: document.getElementById('ab-addr').value.trim(),
        phone_number: document.getElementById('ab-phone').value.trim(),
        operating_hours_ar: document.getElementById('ab-hours').value.trim(),
        pickup_latitude: Number(document.getElementById('ab-lat').value),
        pickup_longitude: Number(document.getElementById('ab-lng').value)
      }, 'تمت إضافة الفرع بنجاح ✓', { triggerEl: document.getElementById('ab-save-btn') });
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  function renderWebAppCardHtml(app) {
    const docs = Object.entries(app.signed_documents || {}).filter(([, v]) => v?.signed_url);
    const labelMap = app.applicant_type === 'driver' ? window.SEKKA_DRIVER_DOC_LABELS : window.SEKKA_PARTNER_DOC_LABELS;
    const typeLabel = app.applicant_type === 'driver' ? 'مندوب (من الموقع)' : app.applicant_type === 'supermarket' ? 'سوبر ماركت (من الموقع)' : 'مطعم (من الموقع)';
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-meta">
            <strong>${esc(app.business_name || app.full_name)}</strong>
            <small>${typeLabel} • ${esc(app.full_name)} • ${fmtTime(app.created_at)}</small>
          </div>
          ${statusBadge(app.status)}
        </div>
        <div class="entity-info-chips">
          <a class="info-chip" href="tel:${esc(app.phone)}" dir="ltr">${esc(app.phone)}</a>
          ${app.address_ar ? `<span class="info-chip">${esc(app.address_ar)}</span>` : ''}
          ${app.vehicle_type ? `<span class="info-chip">${esc(app.vehicle_type)} ${esc(app.vehicle_model || '')} • ${esc(app.vehicle_plate || '')}</span>` : ''}
        </div>
        ${docs.length ? `
        <div class="doc-thumb-grid">
          ${docs.map(([k, v], idx) => `
            <div class="doc-thumb-card" data-webapp-doc="${esc(app.id)}::${idx}">
              <div class="doc-thumb-img-wrap"><img src="${esc(v.signed_url)}" alt="${esc(k)}" loading="lazy"></div>
              <div class="doc-thumb-caption">${esc(labelMap[k] || k)}</div>
            </div>`).join('')}
        </div>` : ''}
        <div class="entity-actions">
          ${app.status !== 'APPROVED' ? `<button type="button" class="btn btn-sm btn-success" data-wa-act="${esc(app.id)}::APPROVED">قبول ✓</button>` : ''}
          ${app.status !== 'REJECTED' ? `<button type="button" class="btn btn-sm btn-orange" data-wa-act="${esc(app.id)}::REJECTED">رفض</button>` : ''}
          <button type="button" class="btn btn-sm btn-danger" data-wa-act="${esc(app.id)}::delete">حذف نهائي</button>
        </div>
      </article>`;
  }

  function bindWebAppEvents(root) {
    root.querySelectorAll('[data-webapp-doc]').forEach(el => {
      el.addEventListener('click', () => {
        const [id, idxStr] = el.dataset.webappDoc.split('::');
        const app = state.webApplications.find(a => a.id === id);
        if (!app) return;
        const labelMap = app.applicant_type === 'driver' ? window.SEKKA_DRIVER_DOC_LABELS : window.SEKKA_PARTNER_DOC_LABELS;
        const slides = Object.entries(app.signed_documents || {})
          .filter(([, v]) => v?.signed_url)
          .map(([k, v]) => ({ url: v.signed_url, label: labelMap[k] || k, ownerName: app.business_name || app.full_name, status: app.status }));
        openDocViewer(slides, Number(idxStr) || 0);
      });
    });
    root.querySelectorAll('[data-wa-act]').forEach(btn => {
      btn.addEventListener('click', () => {
        const [id, act] = btn.dataset.waAct.split('::');
        if (act === 'delete') {
          if (!confirm('حذف هذا الطلب وصوره نهائياً؟')) return;
          runAction('web_app_delete', { id }, 'تم حذف الطلب نهائياً ✓', {
            triggerEl: btn,
            optimisticFn: () => { state.webApplications = state.webApplications.filter(x => x.id !== id); }
          });
        } else {
          runAction('web_app_review', { id, status: act }, 'تم تحديث حالة الطلب ✓', {
            triggerEl: btn,
            optimisticFn: () => { const a = state.webApplications.find(x => x.id === id); if (a) a.status = act; }
          });
        }
      });
    });
  }

  // ============================================================================
  // 5. APPS, PRICING/POLICY, RELEASES, WEBSITE CMS & NOTIFICATIONS
  // ============================================================================
  function renderAppsView(root) {
    const tab = subTab.apps;
    const ac = state.appControls;
    const ps = state.platformSettings;
    const cms = ac.website_cms;
    const rel = ac.app_releases;

    root.innerHTML = `
      <div class="subtabs-bar">
        <button type="button" class="subtab-pill ${tab === 'controls' ? 'active' : ''}" data-at="controls">التحكم والتسعير</button>
        <button type="button" class="subtab-pill ${tab === 'releases' ? 'active' : ''}" data-at="releases">رفع وتحميل التطبيق</button>
        <button type="button" class="subtab-pill ${tab === 'cms' ? 'active' : ''}" data-at="cms">محتوى الموقع</button>
        <button type="button" class="subtab-pill ${tab === 'notify' ? 'active' : ''}" data-at="notify">الإشعارات (${state.notifications.length})</button>
      </div>
      <div id="apps-tab-body"></div>`;

    root.querySelectorAll('[data-at]').forEach(b => b.addEventListener('click', () => { subTab.apps = b.dataset.at; renderAppsView(root); }));
    const body = root.querySelector('#apps-tab-body');

    if (tab === 'controls') {
      body.innerHTML = `
        <form id="controls-settings-form" class="panel">
          <h2>التحكم المباشر بتطبيقات سِكّة (فود / مطاعم / توصيل) والموقع</h2>
          <div class="master-grid">
            ${renderMasterToggleHtml('sekka_food_enabled', 'تطبيق سِكّة فود', ac.sekka_food_enabled)}
            ${renderMasterToggleHtml('sekka_restaurants_enabled', 'تطبيق سِكّة مطاعم', ac.sekka_restaurants_enabled)}
            ${renderMasterToggleHtml('sekka_delivery_enabled', 'تطبيق المندوب', ac.sekka_delivery_enabled)}
            ${renderMasterToggleHtml('website_enabled', 'الموقع العام', ac.website_enabled)}
          </div>
          <div class="form-grid-2">
            ${renderMasterToggleHtml('allow_restaurant_registration', 'استقبال تسجيلات المطاعم الجديدة', ac.allow_restaurant_registration !== false)}
            ${renderMasterToggleHtml('allow_driver_registration', 'استقبال تسجيلات المناديب الجدد', ac.allow_driver_registration !== false)}
          </div>
          <div class="field">
            <label>رسالة الصيانة (تظهر عند إيقاف أي تطبيق أو الموقع)</label>
            <input class="input" id="ac-maint-msg" value="${esc(ac.maintenance_message_ar)}">
          </div>
          <hr style="border:0;border-top:1px solid var(--border);">
          <h3 style="font-size:0.94rem;">إعدادات التوصيل والعمولات وسياسة الفواتير (مباشر في قاعدة البيانات)</h3>
          <div class="form-grid-2">
            <div class="field"><label>الحد الأدنى لرسوم التوصيل (ج.م — لا يقل عن 50)</label><input class="input num" type="number" min="50" step="1" id="ps-min-fee" value="${Number(ps.min_delivery_fee || 50)}"></div>
            <div class="field"><label>المسافة الأساسية (كم)</label><input class="input num" type="number" min="0" step="0.5" id="ps-base-km" value="${Number(ps.base_distance_km || 3)}"></div>
            <div class="field"><label>سعر الكيلو الإضافي (ج.م)</label><input class="input num" type="number" min="0" step="0.5" id="ps-extra-km" value="${Number(ps.price_per_extra_km || 8)}"></div>
            <div class="field"><label>سياسة تحصيل الفواتير بين المطعم والمندوب</label>
              <select class="select" id="ps-inv-policy">
                <option value="PENDING_DECISION" ${ps.invoice_collection_policy === 'PENDING_DECISION' ? 'selected' : ''}>قيد القرار (افتراضي)</option>
                <option value="DRIVER_COLLECTS_FOR_RESTAURANT" ${ps.invoice_collection_policy === 'DRIVER_COLLECTS_FOR_RESTAURANT' ? 'selected' : ''}>المندوب يحصّل قيمة الفاتورة لصالح المطعم</option>
                <option value="RESTAURANT_SETTLED_DIRECTLY" ${ps.invoice_collection_policy === 'RESTAURANT_SETTLED_DIRECTLY' ? 'selected' : ''}>تسوية مباشرة مع المطعم</option>
              </select>
            </div>
            <div class="field"><label>عمولة المطعم % (اختياري)</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-rest-comm" value="${ps.restaurant_commission_percent ?? ''}"></div>
            <div class="field"><label>عمولة المندوب % (اختياري)</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-drv-comm" value="${ps.driver_commission_percent ?? ''}"></div>
          </div>
          <button type="submit" class="btn btn-primary" id="ctrl-save-btn">حفظ جميع الإعدادات وتطبيقها فوراً ✓</button>
        </form>`;

      body.querySelectorAll('[data-master-toggle]').forEach(inp => inp.addEventListener('change', () => {
        state.appControls[inp.dataset.masterToggle] = inp.checked;
        inp.closest('.master-switch-card')?.classList.toggle('off', !inp.checked);
      }));

      body.querySelector('#controls-settings-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await runAction('app_controls_save', {
          appControls: {
            sekka_food_enabled: state.appControls.sekka_food_enabled,
            sekka_restaurants_enabled: state.appControls.sekka_restaurants_enabled,
            sekka_delivery_enabled: state.appControls.sekka_delivery_enabled,
            website_enabled: state.appControls.website_enabled,
            allow_restaurant_registration: state.appControls.allow_restaurant_registration !== false,
            allow_driver_registration: state.appControls.allow_driver_registration !== false,
            maintenance_message_ar: document.getElementById('ac-maint-msg').value.trim()
          },
          platformSettings: {
            min_delivery_fee: Number(document.getElementById('ps-min-fee').value),
            base_distance_km: Number(document.getElementById('ps-base-km').value),
            price_per_extra_km: Number(document.getElementById('ps-extra-km').value),
            invoice_collection_policy: document.getElementById('ps-inv-policy').value,
            restaurant_commission_percent: document.getElementById('ps-rest-comm').value,
            driver_commission_percent: document.getElementById('ps-drv-comm').value
          },
          auditNote: 'تحديث مفاتيح التطبيقات والتسعير وسياسة الفواتير'
        }, 'تم حفظ وتطبيق الإعدادات فوراً ✓', { triggerEl: document.getElementById('ctrl-save-btn') });
      });
    } else if (tab === 'releases') {
      const renderRelCard = (key, title) => {
        const a = rel[key];
        return `
          <form class="panel rel-form" data-app-key="${key}">
            <div class="panel-head">
              <h3>${title}</h3>
              <label style="display:flex;align-items:center;gap:0.4rem;font-size:0.82rem;font-weight:700;">
                <span>إظهار زر التحميل بالموقع</span>
                <label class="switch"><input type="checkbox" name="published" ${a.published !== false ? 'checked' : ''}><span class="switch-track"></span></label>
              </label>
            </div>
            <div class="form-grid-2">
              <div class="field"><label>اسم التطبيق</label><input class="input" name="name" value="${esc(a.name)}"></div>
              <div class="field"><label>رقم الإصدار</label><input class="input num" dir="ltr" name="version" value="${esc(a.version || '1.0.0')}"></div>
            </div>
            <div class="field">
              <label>رفع ملف APK مباشر (يُرفع لسحابة سِكّة ويولّد رابط تحميل تلقائي)</label>
              <input class="input" type="file" accept=".apk,.zip,application/vnd.android.package-archive" data-apk-upload="${key}">
              <small id="up-status-${key}" style="color:var(--primary);font-weight:700;">${a.fileName ? `الملف الحالي: ${esc(a.fileName)} (${esc(a.sizeLabel || '')})` : 'لم يُرفع ملف بعد'}</small>
            </div>
            <div class="field"><label>رابط التحميل المباشر (APK)</label><input class="input" dir="ltr" name="downloadUrl" value="${esc(a.downloadUrl || '')}" placeholder="https://..."></div>
            <div class="field"><label>رابط المتجر (Google Play — اختياري)</label><input class="input" dir="ltr" name="storeUrl" value="${esc(a.storeUrl || '')}" placeholder="https://play.google.com/..."></div>
            <div class="field"><label>ما الجديد في هذا الإصدار؟</label><input class="input" name="changelog" value="${esc(a.changelog || '')}"></div>
            <button type="submit" class="btn btn-primary">حفظ ونشر رابط التحميل بالموقع ✓</button>
          </form>`;
      };
      body.innerHTML = `<div style="display:grid;gap:0.85rem;">${renderRelCard('partnerApp', 'تطبيق سِكّة للمطاعم والسوبر ماركت')}${renderRelCard('deliveryApp', 'تطبيق سِكّة توصيل (المندوب)')}</div>`;

      body.querySelectorAll('[data-apk-upload]').forEach(inp => inp.addEventListener('change', async () => {
        const file = inp.files?.[0];
        if (!file) return;
        const key = inp.dataset.apkUpload;
        const statusEl = document.getElementById(`up-status-${key}`);
        statusEl.textContent = `جاري رفع ${file.name}...`;
        try {
          const uploaded = await window.SekkaApi.uploadAppReleaseFile(key, file);
          const form = inp.closest('form');
          form.querySelector('[name="downloadUrl"]').value = uploaded.publicUrl;
          state.appControls.app_releases[key].fileName = uploaded.fileName;
          state.appControls.app_releases[key].sizeLabel = uploaded.sizeLabel;
          statusEl.textContent = `تم الرفع بنجاح: ${uploaded.fileName} (${uploaded.sizeLabel}) — اضغط حفظ للنشر`;
          toast('تم رفع ملف التطبيق بنجاح ✓', 'success');
        } catch (err) {
          statusEl.textContent = 'فشل الرفع: ' + err.message;
          toast('تعذر رفع الملف: ' + err.message, 'error');
        }
      }));

      body.querySelectorAll('.rel-form').forEach(form => form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const key = form.dataset.appKey;
        const nextRel = {
          ...state.appControls.app_releases,
          [key]: {
            ...state.appControls.app_releases[key],
            name: form.querySelector('[name="name"]').value.trim(),
            version: form.querySelector('[name="version"]').value.trim(),
            downloadUrl: form.querySelector('[name="downloadUrl"]').value.trim(),
            storeUrl: form.querySelector('[name="storeUrl"]').value.trim(),
            changelog: form.querySelector('[name="changelog"]').value.trim(),
            published: form.querySelector('[name="published"]').checked,
            updatedAt: new Date().toISOString()
          }
        };
        await runAction('app_controls_save', { appControls: { app_releases: nextRel }, auditNote: `تحديث إصدار ${key}` }, 'تم نشر إصدار التطبيق على الموقع ✓', { triggerEl: form.querySelector('button[type="submit"]') });
      }));
    } else if (tab === 'cms') {
      body.innerHTML = `
        <form id="cms-form" class="panel">
          <h2>التحكم بمحتوى وشريط إعلانات الموقع العام</h2>
          <label style="display:flex;justify-content:space-between;align-items:center;">
            <strong>تفعيل الشريط الإعلاني أعلى الموقع</strong>
            <label class="switch"><input type="checkbox" id="cms-ann-on" ${ac.announcement_enabled ? 'checked' : ''}><span class="switch-track"></span></label>
          </label>
          <div class="field"><label>نص الشريط الإعلاني</label><input class="input" id="cms-ann-txt" value="${esc(ac.announcement_text_ar)}"></div>
          <div class="field"><label>الشارة الرئيسية (Hero Badge)</label><input class="input" id="cms-badge" value="${esc(cms.heroBadge || '')}"></div>
          <div class="field"><label>العنوان الرئيسي للموقع</label><input class="input" id="cms-title" value="${esc(cms.heroTitle || '')}"></div>
          <div class="field"><label>الوصف المختصر</label><textarea class="input" rows="2" id="cms-sub">${esc(cms.heroSubtitle || '')}</textarea></div>
          <div class="form-grid-2">
            <div class="field"><label>رقم الهاتف للدعم</label><input class="input" dir="ltr" id="cms-phone" value="${esc(cms.supportPhone || '')}"></div>
            <div class="field"><label>رقم واتساب</label><input class="input" dir="ltr" id="cms-wa" value="${esc(cms.supportWhatsapp || '')}"></div>
          </div>
          <button type="submit" class="btn btn-primary" id="cms-save-btn">حفظ تحديثات الموقع العام ✓</button>
        </form>`;
      body.querySelector('#cms-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await runAction('app_controls_save', {
          appControls: {
            announcement_enabled: document.getElementById('cms-ann-on').checked,
            announcement_text_ar: document.getElementById('cms-ann-txt').value.trim(),
            website_cms: {
              ...cms,
              heroBadge: document.getElementById('cms-badge').value.trim(),
              heroTitle: document.getElementById('cms-title').value.trim(),
              heroSubtitle: document.getElementById('cms-sub').value.trim(),
              supportPhone: document.getElementById('cms-phone').value.trim(),
              supportWhatsapp: document.getElementById('cms-wa').value.trim()
            }
          },
          auditNote: 'تحديث محتوى الموقع العام'
        }, 'تم تحديث الموقع العام فوراً ✓', { triggerEl: document.getElementById('cms-save-btn') });
      });
    } else if (tab === 'notify') {
      body.innerHTML = `
        <form id="notify-form" class="panel">
          <h2>إرسال إشعار فوري لتطبيق المطاعم والسوبر ماركت</h2>
          <div class="field">
            <label>المستهدف</label>
            <select class="select" id="nf-target">
              <option value="">كل المطاعم والسوبر ماركت (${state.restaurants.length})</option>
              ${state.restaurants.map(r => `<option value="${esc(r.id)}">${esc(r.name_ar)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>عنوان الإشعار</label><input class="input" id="nf-title" required placeholder="مثلاً: تحديث مهم للتوصيل"></div>
          <div class="field"><label>نص الرسالة</label><textarea class="input" rows="3" id="nf-body" required placeholder="اكتب تفاصيل الإشعار..."></textarea></div>
          <button type="submit" class="btn btn-primary" id="nf-send-btn">إرسال الإشعار الآن ✓</button>
        </form>
        <div class="panel" style="margin-top:0.75rem;">
          <h3>سجل الإشعارات المرسلة (${state.notifications.length})</h3>
          ${state.notifications.length === 0
            ? `<div class="empty-card"><strong>لا توجد إشعارات مرسلة بعد</strong></div>`
            : `<div style="display:grid;gap:0.45rem;">${state.notifications.map(n => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;padding:0.6rem 0.75rem;border-radius:var(--radius-md);background:var(--surface-alt);border:1px solid var(--border);font-size:0.82rem;">
                  <div><strong>${esc(n.title_ar)}</strong> — <small>${esc(n.restaurant_name)} • ${fmtTime(n.created_at)}</small><div style="color:var(--text-muted);">${esc(n.body_ar)}</div></div>
                  <button type="button" class="btn btn-xs btn-danger" data-del-notif="${esc(n.id)}">حذف</button>
                </div>`).join('')}</div>`}
        </div>`;

      body.querySelector('#notify-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await runAction('restaurant_notify', {
          restaurantId: document.getElementById('nf-target').value || null,
          title_ar: document.getElementById('nf-title').value.trim(),
          body_ar: document.getElementById('nf-body').value.trim()
        }, null, { triggerEl: document.getElementById('nf-send-btn') });
        if (res) { toast(`تم إرسال الإشعار إلى ${res.count} شريك ✓`, 'success'); e.target.reset(); }
      });
      body.querySelectorAll('[data-del-notif]').forEach(b => b.addEventListener('click', () => {
        const nid = b.dataset.delNotif;
        runAction('notification_delete', { notificationId: nid }, 'تم حذف الإشعار ✓', {
          triggerEl: b,
          optimisticFn: () => { state.notifications = state.notifications.filter(x => x.id !== nid); }
        });
      }));
    }
  }

  // ============================================================================
  // 6. SYSTEM: AUTH USERS (CONFIRM/BAN/DELETE), OWNER ADMINS, AUDIT & CLEANUP
  // ============================================================================
  function renderSystemView(root) {
    const isOwner = Boolean(state.me?.isOwner);
    const tab = isOwner ? subTab.system : 'audit';

    root.innerHTML = `
      <div class="subtabs-bar">
        ${isOwner ? `<button type="button" class="subtab-pill ${tab === 'users' ? 'active' : ''}" data-st="users">حسابات التطبيقات <span class="subtab-count">${state.authUsers.length}</span></button>` : ''}
        ${isOwner ? `<button type="button" class="subtab-pill ${tab === 'admins' ? 'active' : ''}" data-st="admins">المشرفون <span class="subtab-count">${state.admins.length}</span></button>` : ''}
        <button type="button" class="subtab-pill ${tab === 'audit' ? 'active' : ''}" data-st="audit">سجل التدقيق <span class="subtab-count">${state.auditLogs.length}</span></button>
        ${isOwner ? `<button type="button" class="subtab-pill ${tab === 'cleanup' ? 'active' : ''}" data-st="cleanup">حذف وتنظيف البيانات</button>` : ''}
      </div>
      <div id="sys-tab-body"></div>`;

    root.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { subTab.system = b.dataset.st; renderSystemView(root); }));
    const body = root.querySelector('#sys-tab-body');

    if (tab === 'users' && isOwner) {
      body.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <div>
              <h2>إدارة حسابات الدخول بالتطبيقات (${state.authUsers.length})</h2>
              <small style="color:var(--text-muted);">التأكيد التلقائي للبريد مفعّل الآن • يمكنك تأكيد أي حساب أو تغيير نوعه أو حذفه بالكامل بضغطة واحدة.</small>
            </div>
          </div>
          ${state.authUsers.length === 0
            ? `<div class="empty-card"><strong>لا توجد حسابات مسجلة في التطبيقات بعد</strong></div>`
            : `<div class="entity-grid">${state.authUsers.map(u => {
                const confirmed = Boolean(u.email_confirmed_at);
                const banned = Boolean(u.banned_until && new Date(u.banned_until).getTime() > Date.now());
                return `
                  <article class="entity-card">
                    <div class="entity-head">
                      <div class="entity-meta">
                        <strong>${esc(u.full_name || u.email)}</strong>
                        <small dir="ltr">${esc(u.email)}</small>
                      </div>
                      <span class="badge ${banned ? 'badge-red' : confirmed ? 'badge-green' : 'badge-orange'}">${banned ? 'محظور' : confirmed ? 'بريد مؤكد ✓' : 'غير مؤكد'}</span>
                    </div>
                    <div class="entity-info-chips">
                      <span class="info-chip">النوع: ${esc(u.account_type === 'RESTAURANT' ? 'مطعم / شريك' : u.account_type === 'ADMIN' ? 'إدارة' : 'مندوب')}</span>
                      ${u.phone ? `<span class="info-chip" dir="ltr">${esc(u.phone)}</span>` : ''}
                      <span class="info-chip">تسجيل: ${fmtTime(u.created_at)}</span>
                    </div>
                    <div class="entity-actions">
                      ${!confirmed ? `<button type="button" class="btn btn-sm btn-success" data-u-confirm="${esc(u.id)}">تأكيد البريد الآن ✓</button>` : ''}
                      <button type="button" class="btn btn-sm btn-outline" data-u-role="${esc(u.id)}::${u.account_type === 'RESTAURANT' ? 'DRIVER' : 'RESTAURANT'}">تحويل إلى ${u.account_type === 'RESTAURANT' ? 'مندوب' : 'مطعم'}</button>
                      <button type="button" class="btn btn-sm btn-orange" data-u-ban="${esc(u.id)}::${!banned}">${banned ? 'فك الحظر' : 'حظر'}</button>
                      <button type="button" class="btn btn-sm btn-danger" data-u-del="${esc(u.id)}">حذف الحساب نهائياً</button>
                    </div>
                  </article>`;
              }).join('')}</div>`}
        </div>`;

      body.querySelectorAll('[data-u-confirm]').forEach(b => b.addEventListener('click', () => {
        const userId = b.dataset.uConfirm;
        runAction('auth_user_confirm', { userId }, 'تم تأكيد البريد الإلكتروني للحساب فوراً ✓', {
          triggerEl: b,
          optimisticFn: () => { const u = state.authUsers.find(x => x.id === userId); if (u) u.email_confirmed_at = new Date().toISOString(); }
        });
      }));
      body.querySelectorAll('[data-u-role]').forEach(b => b.addEventListener('click', () => {
        const [userId, account_type] = b.dataset.uRole.split('::');
        runAction('auth_user_role', { userId, account_type }, 'تم تغيير نوع الحساب ✓', {
          triggerEl: b,
          optimisticFn: () => { const u = state.authUsers.find(x => x.id === userId); if (u) u.account_type = account_type; }
        });
      }));
      body.querySelectorAll('[data-u-ban]').forEach(b => b.addEventListener('click', () => {
        const [userId, next] = b.dataset.uBan.split('::');
        runAction('auth_user_ban', { userId, ban: next === 'true' }, next === 'true' ? 'تم حظر الحساب' : 'تم فك الحظر ✓', { triggerEl: b });
      }));
      body.querySelectorAll('[data-u-del]').forEach(b => b.addEventListener('click', () => {
        if (!confirm('تحذير: سيتم حذف هذا الحساب بالكامل (بيانات الدخول + ملف المندوب/المطعم + جميع المستندات) نهائياً. هل أنت متأكد؟')) return;
        const userId = b.dataset.uDel;
        runAction('auth_user_delete', { userId }, 'تم حذف الحساب نهائياً من النظام ✓', {
          triggerEl: b,
          optimisticFn: () => {
            state.authUsers = state.authUsers.filter(x => x.id !== userId);
            state.drivers = state.drivers.filter(x => x.id !== userId);
          }
        });
      }));
    } else if (tab === 'admins' && isOwner) {
      body.innerHTML = `
        <form id="add-admin-form" class="panel">
          <h2>إضافة مشرف بحساب Google الرسمي (للمالك فقط)</h2>
          <p style="font-size:0.82rem;color:var(--text-muted);">أي بريد Gmail تضيفه هنا ستظهر له خانة «لوحة التحكم» تلقائياً على أي هاتف أو جهاز عند دخوله بحساب Google.</p>
          <div class="form-grid-2">
            <div class="field"><label>بريد Google (Gmail)</label><input class="input" type="email" dir="ltr" id="adm-email" required placeholder="name@gmail.com"></div>
            <div class="field"><label>الاسم</label><input class="input" id="adm-name" required placeholder="اسم المشرف"></div>
          </div>
          <div class="field"><label>الدور</label><input class="input" id="adm-role" value="مشرف تشغيل ومتابعة"></div>
          <button type="submit" class="btn btn-primary" id="adm-add-btn">+ إضافة المشرف إلى قاعدة البيانات ✓</button>
        </form>
        <div class="panel" style="margin-top:0.75rem;">
          <h3>المشرفون المعتمدون حالياً (${state.admins.length})</h3>
          ${state.admins.length === 0
            ? `<div class="empty-card"><strong>لا يوجد مشرفون إضافيون — الدخول حالياً للمالك فقط</strong></div>`
            : `<div class="entity-grid">${state.admins.map(a => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta">
                      <strong>${esc(a.display_name || a.email)}</strong>
                      <small dir="ltr">${esc(a.email)}</small>
                    </div>
                    <span class="badge ${a.is_active ? 'badge-green' : 'badge-red'}">${a.is_active ? 'نشط' : 'موقوف'}</span>
                  </div>
                  <div class="entity-actions">
                    <button type="button" class="btn btn-sm btn-outline" data-adm-tog="${esc(a.id)}::${!a.is_active}">${a.is_active ? 'إيقاف' : 'تفعيل'}</button>
                    <button type="button" class="btn btn-sm btn-danger" data-adm-del="${esc(a.id)}">حذف</button>
                  </div>
                </article>`).join('')}</div>`}
        </div>`;

      body.querySelector('#add-admin-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const ok = await runAction('admin_add', {
          email: document.getElementById('adm-email').value.trim(),
          display_name: document.getElementById('adm-name').value.trim(),
          role_label: document.getElementById('adm-role').value.trim()
        }, 'تمت إضافة المشرف بنجاح ✓', { triggerEl: document.getElementById('adm-add-btn') });
        if (ok) e.target.reset();
      });
      body.querySelectorAll('[data-adm-tog]').forEach(b => b.addEventListener('click', () => {
        const [adminId, next] = b.dataset.admTog.split('::');
        runAction('admin_toggle', { adminId, is_active: next === 'true' }, 'تم تحديث حالة المشرف ✓', { triggerEl: b });
      }));
      body.querySelectorAll('[data-adm-del]').forEach(b => b.addEventListener('click', () => {
        if (!confirm('حذف صلاحية هذا المشرف نهائياً؟')) return;
        const adminId = b.dataset.admDel;
        runAction('admin_delete', { adminId }, 'تم حذف المشرف ✓', {
          triggerEl: b,
          optimisticFn: () => { state.admins = state.admins.filter(x => x.id !== adminId); }
        });
      }));
    } else if (tab === 'audit') {
      body.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <h2>سجل العمليات والتدقيق (${state.auditLogs.length})</h2>
            ${isOwner && state.auditLogs.length ? `<button type="button" class="btn btn-sm btn-danger" id="clear-audit-btn">مسح السجل</button>` : ''}
          </div>
          ${state.auditLogs.length === 0
            ? `<div class="empty-card"><strong>سجل التدقيق نظيف حالياً</strong></div>`
            : `<div style="display:grid;gap:0.45rem;">${state.auditLogs.map(l => `
                <div style="display:flex;justify-content:space-between;gap:0.5rem;padding:0.6rem 0.75rem;border-radius:var(--radius-md);background:var(--surface-alt);border:1px solid var(--border);font-size:0.82rem;flex-wrap:wrap;">
                  <div><strong>${esc(l.scope)}</strong> — ${esc(l.action)} ${l.target ? `(${esc(l.target)})` : ''} <div style="font-size:0.74rem;color:var(--text-muted);">${esc(l.actor_name || l.actor_email)} ${l.note ? '• ' + esc(l.note) : ''}</div></div>
                  <small style="color:var(--text-muted);">${fmtTime(l.created_at)}</small>
                </div>`).join('')}</div>`}
        </div>`;
      body.querySelector('#clear-audit-btn')?.addEventListener('click', (e) => {
        if (!confirm('مسح جميع سجلات التدقيق؟')) return;
        runAction('audit_clear', {}, 'تم مسح سجل التدقيق ✓', { triggerEl: e.currentTarget, optimisticFn: () => { state.auditLogs = []; } });
      });
    } else if (tab === 'cleanup' && isOwner) {
      body.innerHTML = `
        <div class="panel" style="border-color:rgba(220,38,38,0.35);">
          <h2>تنظيف وحذف البيانات المجمّعة (قاعدة البيانات الحية)</h2>
          <p style="font-size:0.84rem;color:var(--text-muted);">يمكنك حذف أي سجل فردي (مندوب / مستند / مطعم / فرع / طلب / منطقة / حساب) من صفحته، أو استخدام أدوات التنظيف التالية:</p>
          <div class="entity-grid">
            <div class="entity-card"><strong>طلبات الموقع المرفوضة</strong><small>يحذف طلبات الانضمام المرفوضة الواردة من الموقع العام.</small><button type="button" class="btn btn-sm btn-danger" data-clean="rejected_web_apps">حذف المرفوضة</button></div>
            <div class="entity-card"><strong>كل طلبات الموقع العام</strong><small>تصفير كامل لقائمة طلبات الموقع العام.</small><button type="button" class="btn btn-sm btn-danger" data-clean="all_web_apps">تصفير طلبات الموقع</button></div>
            <div class="entity-card"><strong>تذاكر الدعم المغلقة</strong><small>حذف تذاكر الدعم الفني المحلولة والمغلقة.</small><button type="button" class="btn btn-sm btn-danger" data-clean="closed_tickets">حذف المغلقة</button></div>
            <div class="entity-card"><strong>صور إثبات التوصيل المنتهية (+٣ أيام)</strong><small>حذف صور إثبات الاستلام والتسليم الأقدم من ٣ أيام فوراً من التخزين (تُحذف تلقائياً كل ٦ ساعات).</small><button type="button" class="btn btn-sm btn-orange" data-clean="expired_delivery_proofs">تنظيف الصور المنتهية</button></div>
            <div class="entity-card"><strong>حذف جميع مناطق التشغيل</strong><small>إزالة كافة الزونات المرسومة للبدء من جديد.</small><button type="button" class="btn btn-sm btn-danger" data-clean="all_zones">حذف كل المناطق</button></div>
          </div>
        </div>`;
      body.querySelectorAll('[data-clean]').forEach(b => b.addEventListener('click', () => {
        if (!confirm('تأكيد الحذف النهائي من قاعدة البيانات؟')) return;
        runAction('bulk_cleanup', { scope: b.dataset.clean }, 'تم تنظيف البيانات بنجاح ✓', { triggerEl: b });
      }));
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const cb = window.SekkaAuth.handleGoogleOAuthCallback();
    if (cb && cb.error) toast('تعذر إتمام تسجيل الدخول من Google (' + cb.error + ')', 'error');

    const hv = location.hash.replace('#', '');
    if (VIEW_TITLES[hv]) currentView = hv;

    wireDocumentViewerControls();
    evaluateAccessGate();
    window.addEventListener('sekka-auth-change', () => evaluateAccessGate());

    document.querySelectorAll('#sidebar-nav .nav-item, #mobile-bottom-nav .mob-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => navigateView(btn.dataset.view));
    });
    document.getElementById('sidebar-open-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.add('sidebar-open'));
    document.getElementById('sidebar-close-btn')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('sidebar-scrim')?.addEventListener('click', () => document.getElementById('dashboard-view').classList.remove('sidebar-open'));
    document.getElementById('global-search-input')?.addEventListener('input', (e) => { searchText = e.target.value; renderView(); });
    document.getElementById('dash-refresh-btn')?.addEventListener('click', () => loadLiveBootstrap());
    document.getElementById('dash-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('admin-signout-btn')?.addEventListener('click', () => {
      stopFleetPolling();
      stopDashboardSync();
      window.SekkaAuth.signOut();
      toast('تم تسجيل الخروج بنجاح');
    });

    // Progressive fallback for <dialog closedby="any"> on browsers without native closedBy support
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dlg) => {
        const r = dlg.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      document.querySelectorAll('dialog[closedby="any"]').forEach((dlg) => {
        let pressedOutside = false;
        dlg.addEventListener('pointerdown', (e) => { pressedOutside = outside(e, dlg); });
        dlg.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e, dlg)) dlg.close(); });
      });
    }
  });
})();
