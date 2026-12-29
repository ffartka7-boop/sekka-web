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
    zonesGov: 'ALL',        // 'ALL' | 'القاهرة' | 'الجيزة'
    couriers: 'pending',    // 'pending' | 'changes' | 'approved' | 'all' | 'web'
    partners: 'all',        // 'all' | 'restaurants' | 'supermarkets' | 'pending' | 'web'
    driverSupportTicketId: null,
    driverSupportFilter: 'ALL',
    restaurantSupportTicketId: null,
    restaurantSupportFilter: 'ALL',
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
  const restLogoHtml = (url, name, zoomable = true) => url
    ? `<img src="${esc(url)}" alt="${esc(name || 'مطعم')}" class="rest-logo-mini ${zoomable ? 'zoomable-media' : ''}" loading="lazy"${zoomable ? ` data-zoom-url="${esc(url)}" data-zoom-label="لوجو ${esc(name || 'المطعم')}" title="اضغط للتكبير"` : ''}>`
    : `<div class="rest-logo-fallback">${esc((name || 'م').trim().charAt(0))}</div>`;
  const restMediaPairHtml = (logoUrl, storefrontUrl, name) => {
    const safeName = esc(name || 'المطعم');
    const logoPart = restLogoHtml(logoUrl, name, true);
    const sfPart = storefrontUrl && storefrontUrl !== logoUrl
      ? `<img src="${esc(storefrontUrl)}" alt="واجهة ${safeName}" class="rest-storefront-thumb zoomable-media" loading="lazy" data-zoom-url="${esc(storefrontUrl)}" data-zoom-label="صورة واجهة ${safeName}" title="اضغط لتكبير صورة المطعم">`
      : '';
    return `<div class="rest-media-pair">${logoPart}${sfPart}</div>`;
  };
  const driverAvatarHtml = (url, name, size = 'lg', label = '') => {
    const init = esc((name || 'د').trim().charAt(0).toUpperCase());
    const cls = size === 'md' ? 'driver-avatar-md' : 'driver-avatar-lg';
    const fCls = size === 'md' ? 'driver-avatar-fallback md' : 'driver-avatar-fallback';
    const lbl = esc(label || `الصورة الشخصية — ${name || 'مندوب'}`);
    return url
      ? `<img src="${esc(url)}" alt="${lbl}" class="${cls} zoomable-media" loading="lazy" data-zoom-url="${esc(url)}" data-zoom-label="${lbl}" title="اضغط لتكبير الصورة الشخصية">`
      : `<div class="${fCls}">${init}</div>`;
  };
  function bindZoomableMedia(container) {
    if (!container) return;
    container.querySelectorAll('[data-zoom-url]').forEach(el => {
      if (el.dataset.zoomBound) return;
      el.dataset.zoomBound = '1';
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const url = el.dataset.zoomUrl;
        if (!url) return;
        openDocViewer([{ id: null, kind: 'plain', url, label: el.dataset.zoomLabel || 'معاينة الصورة', ownerName: '' }], 0);
      });
    });
  }
  let searchText = '';
  let isLoading = false;
  let isBootstrapped = false;
  let activeMap = null;
  let zonesMap = null;
  let fleetPollTimer = null;
  let dashboardSyncTimer = null;
  let supportPollTimer = null;
  let supportTypingIdleTimer = null;
  let supportMediaRecorder = null;
  let supportMediaStream = null;
  let supportRecChunks = [];
  let supportRecBlob = null;
  let supportRecMime = 'audio/webm';
  let supportRecTimer = null;
  let supportRecSec = 0;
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
    dispatch: 'التعيين الفردي وحساب المسافات',
    map: 'الخريطة الحية للتتبع',
    zones: 'المدن ومناطق التشغيل',
    couriers: 'المناديب والمستندات',
    partners: 'الشركاء والفروع',
    'driver-support': 'دعم المناديب الفني',
    'restaurant-support': 'دعم المطاعم الفني',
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
        courierFeeLedger: res.courierFeeLedger || [],
        courierFeeSummary: res.courierFeeSummary || [],
        courierFeeTableReady: Boolean(res.courierFeeTableReady),
        restaurantSettlements: res.restaurantSettlements || [],
        driverSettlements: res.driverSettlements || [],
        driverChangeRequests: res.driverChangeRequests || [],
        returnRequests: res.returnRequests || [],
        proofRetention: res.proofRetention || empty.proofRetention,
        notifications: res.notifications || [],
        zones: res.zones || [],
        cities: res.cities || [],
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
      if (document.hidden || isLoading || !isBootstrapped) return;
      if (currentView === 'map' || currentView === 'zones' || currentView === 'driver-support' || currentView === 'restaurant-support') return;
      if (document.querySelector('dialog[open]')) return;
      const ae = document.activeElement;
      if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && ae.id !== 'global-search-input') return;
      loadLiveBootstrap(true);
    }, 15000);
  }

  function stopFleetPolling() {
    if (fleetPollTimer) { clearInterval(fleetPollTimer); fleetPollTimer = null; }
  }

  async function pollFleetOnce() {
    if (currentView !== 'map' || document.hidden) return;
    try {
      const res = await window.SekkaApi.adminCall('fleet_live');
      const liveMap = new Map((res.drivers || []).map(d => [d.id, d]));
      state.drivers = state.drivers.map(d => {
        const live = liveMap.get(d.id);
        return live ? {
          ...d,
          availability_status: live.availability_status,
          avatar_url: live.avatar_url || d.avatar_url,
          personal_photo_url: live.personal_photo_url || d.personal_photo_url,
          active_orders: live.active_orders || d.active_orders || [],
          active_orders_count: live.active_orders_count ?? d.active_orders_count ?? 0,
          radar_locked_by_limit: Boolean(live.radar_locked_by_limit),
          location: live.location,
          updated_at: live.updated_at
        } : d;
      });
      if (Array.isArray(res.activeOrders)) {
        const ordLiveMap = new Map(res.activeOrders.map(o => [o.id, o]));
        state.orders = state.orders.map(o => ordLiveMap.has(o.id) ? { ...o, ...ordLiveMap.get(o.id) } : o);
        res.activeOrders.forEach(o => { if (!state.orders.some(x => x.id === o.id)) state.orders.unshift(o); });
      }
      if (Array.isArray(res.branches)) state.branches = res.branches;
      if (Array.isArray(res.zones)) state.zones = res.zones;
      if (Array.isArray(res.cities)) state.cities = res.cities;
      if (activeMap) activeMap.refresh(state);
      setSyncIndicator(`بث مباشر ${new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`, 'live');
      updateBadges();
      const listEl = document.getElementById('live-fleet-list');
      if (listEl) listEl.innerHTML = renderLiveFleetRowsHtml();
      bindFleetRowButtons();
    } catch (_) {}
  }

  function startFleetPolling() {
    stopFleetPolling();
    fleetPollTimer = setInterval(pollFleetOnce, 4000);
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
    stopSupportPolling();
    stopSupportVoiceRecording();
    if (activeMap) { activeMap.destroy(); activeMap = null; }
    if (zonesMap) { zonesMap.destroy(); zonesMap = null; }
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

      const gateFallbackBtn = card.querySelector('#gate-official-google-btn');
      window.SekkaAuth.mountOfficialGoogleButton(
        card.querySelector('#gate-real-gis-slot'),
        () => evaluateAccessGate(),
        { size: 'large', width: 280, enableOneTap: true }
      ).then((mounted) => { if (mounted && gateFallbackBtn) gateFallbackBtn.hidden = true; });
      gateFallbackBtn.addEventListener('click', () => {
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
    const activeCities = (state.cities || []).filter(c => c.is_active).length;
    const pendingChanges = (state.driverChangeRequests || []).filter(c => c.status === 'PENDING_REVIEW').length;
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending').length +
      pendingChanges +
      state.webApplications.filter(a => a.applicant_type === 'driver' && a.status === 'PENDING_REVIEW').length;
    const pendingPartners = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length +
      state.webApplications.filter(a => a.applicant_type !== 'driver' && a.status === 'PENDING_REVIEW').length;
    const drvUnread = (state.supportTickets || []).filter(t => t.participant_type !== 'restaurant' && (t.driver_id || !t.restaurant_id))
      .reduce((s, t) => s + (Number(t.unread_count || 0) || (t.status !== 'resolved' && t.status !== 'closed' ? 1 : 0)), 0);
    const restUnread = (state.supportTickets || []).filter(t => t.participant_type === 'restaurant' || (!t.driver_id && !!t.restaurant_id))
      .reduce((s, t) => s + (Number(t.unread_count || 0) || (t.status !== 'resolved' && t.status !== 'closed' ? 1 : 0)), 0);

    const setB = (id, count) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(count);
      el.hidden = count === 0;
    };
    setB('badge-orders', activeOrders);
    setB('badge-dispatch', unassignedOrders);
    setB('badge-live-drivers', workingDrivers);
    setB('badge-cities', activeCities);
    setB('badge-couriers', pendingDrivers);
    setB('badge-partners', pendingPartners);
    setB('badge-driver-support', drvUnread);
    setB('badge-restaurant-support', restUnread);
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
    if (currentView === 'zones' && view !== 'zones' && zonesMap) {
      zonesMap.destroy();
      zonesMap = null;
    }
    if ((currentView === 'driver-support' || currentView === 'restaurant-support') && view !== currentView) {
      stopSupportPolling();
      stopSupportVoiceRecording();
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
    if (currentView !== 'zones' && zonesMap) {
      zonesMap.destroy();
      zonesMap = null;
    }
    if (currentView !== 'driver-support' && currentView !== 'restaurant-support') {
      stopSupportPolling();
      stopSupportVoiceRecording();
    }
    if (currentView === 'overview') return renderOverviewView(root);
    if (currentView === 'dispatch') return renderDispatchView(root);
    if (currentView === 'map') return renderMapView(root);
    if (currentView === 'zones') return renderZonesView(root);
    if (currentView === 'couriers') return renderCouriersView(root);
    if (currentView === 'partners') return renderPartnersView(root);
    if (currentView === 'driver-support') return renderSupportStudioView(root, 'driver');
    if (currentView === 'restaurant-support') return renderSupportStudioView(root, 'restaurant');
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
    const unitFee = Number(state.platformSettings?.restaurant_courier_fee_egp ?? 5);
    const cfSummary = state.courierFeeSummary || [];
    const cfLedger = state.courierFeeLedger || [];
    const totalDueEgp = cfSummary.reduce((a, x) => a + Number(x.due_fee_egp || 0), 0);
    const totalSettledEgp = cfSummary.reduce((a, x) => a + Number(x.settled_fee_egp || 0), 0);
    const totalOrdersFeeCount = cfSummary.reduce((a, x) => a + Number(x.total_orders || 0), 0);
    const totalCancelledFeeCount = cfSummary.reduce((a, x) => a + Number(x.cancelled_count || 0) + Number(x.returned_count || 0), 0);

    container.innerHTML = `
      <div style="display:grid;gap:0.85rem;">
        <section class="panel" style="border-color:rgba(244,122,38,0.45);">
          <div class="panel-head">
            <div>
              <h2>عمولة المندوب على المطاعم (${unitFee} ج.م لكل أوردر موصّل أو ملغي)</h2>
              <small style="color:var(--text-muted);">حساب مستقل تماماً عن نسبة عمولة الفاتورة • يُحتسب آلياً على كل أوردر اتوصل أو اتلغى أو رجع للمطعم.</small>
            </div>
            <span class="badge badge-orange num">${cfLedger.length} قيد</span>
          </div>

          ${!state.courierFeeTableReady ? `
            <div style="padding:0.65rem 0.85rem;border-radius:var(--radius-md);background:var(--orange-soft);color:var(--brand-orange-dark);font-size:0.82rem;font-weight:700;">
              معاينة احتساب مباشر من الطلبات المنتهية — قم بتطبيق ملف التحديث على قاعدة البيانات لحفظ السجل وتفعيل التصفية التراكمية الدائمة.
            </div>` : ''}

          <div class="kpi-strip">
            <div class="kpi-card orange">
              <span class="kpi-card-label">مستحق على المطاعم الآن</span>
              <strong class="kpi-card-val num">${totalDueEgp} ج</strong>
              <span class="kpi-card-sub">قيمة ثابتة ${unitFee} ج / أوردر</span>
            </div>
            <div class="kpi-card green">
              <span class="kpi-card-label">تم تحصيله</span>
              <strong class="kpi-card-val num">${totalSettledEgp} ج</strong>
              <span class="kpi-card-sub">مستحقات تم تصفيتها</span>
            </div>
            <div class="kpi-card purple">
              <span class="kpi-card-label">إجمالي الأوردرات المحتسبة</span>
              <strong class="kpi-card-val num">${totalOrdersFeeCount}</strong>
              <span class="kpi-card-sub">موصّلة + ملغاة + مرتجعة</span>
            </div>
            <div class="kpi-card blue">
              <span class="kpi-card-label">أوردرات ملغاة / مرتجعة</span>
              <strong class="kpi-card-val num">${totalCancelledFeeCount}</strong>
              <span class="kpi-card-sub">محتسبة بـ ${unitFee} ج لكل طلب</span>
            </div>
          </div>

          <h3 style="font-size:0.9rem;margin-top:0.25rem;">ملخص حساب كل مطعم (${cfSummary.length})</h3>
          ${cfSummary.length === 0
            ? `<div class="empty-card"><strong>لا توجد طلبات منتهية أو ملغاة للمطاعم بعد</strong><small>أي طلب بيتوصل أو بيتلغي أو بيرجع للمطعم هيتسجل هنا تلقائياً بـ ${unitFee} ج.م.</small></div>`
            : `<div class="courier-fee-summary-grid">${cfSummary.map(s => `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta">
                      <strong>${esc(s.restaurant_name)}</strong>
                      <small>${s.last_recognized_at ? `آخر طلب: ${fmtTime(s.last_recognized_at)}` : '—'}</small>
                    </div>
                    <span class="badge ${Number(s.due_fee_egp || 0) > 0 ? 'badge-orange' : 'badge-green'} num">المستحق: ${Number(s.due_fee_egp || 0)} ج</span>
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip num">موصل: ${Number(s.delivered_count || 0)}</span>
                    <span class="info-chip num">ملغي/مرتجع: ${Number(s.cancelled_count || 0) + Number(s.returned_count || 0)}</span>
                    <span class="info-chip num">إجمالي (${Number(s.total_orders || 0)} طلب): ${Number(s.total_fee_egp || 0)} ج</span>
                    <span class="info-chip num">محصّل: ${Number(s.settled_fee_egp || 0)} ج</span>
                  </div>
                  ${Number(s.due_fee_egp || 0) > 0 && state.courierFeeTableReady ? `
                    <div class="entity-actions">
                      <button type="button" class="btn btn-sm btn-success" data-cf-settle-rest="${esc(s.restaurant_id)}">تصفية كل مستحقات المطعم (${Number(s.due_fee_egp || 0)} ج) ✓</button>
                    </div>` : ''}
                </article>`).join('')}</div>`}

          ${cfLedger.length > 0 ? `
            <h3 style="font-size:0.9rem;margin-top:0.35rem;">تفاصيل أوردرات عمولة المندوب (أحدث ${Math.min(cfLedger.length, 40)} طلب)</h3>
            <div class="entity-grid">${cfLedger.slice(0, 40).map(cf => {
              const reasonLabel = cf.event_reason === 'CANCELLED' ? 'ملغي' : cf.event_reason === 'RETURNED' ? 'مرتجع للفرع' : 'تم التوصيل';
              const reasonBadge = cf.event_reason === 'CANCELLED' ? 'badge-red' : cf.event_reason === 'RETURNED' ? 'badge-orange' : 'badge-green';
              return `
                <article class="entity-card">
                  <div class="entity-head">
                    <div class="entity-meta">
                      <strong>${esc(cf.restaurant_name)}</strong>
                      <small>طلب #${esc(cf.order_reference_number || cf.order_number || '')} • ${fmtTime(cf.recognized_at)}</small>
                    </div>
                    <div style="display:flex;gap:0.25rem;flex-wrap:wrap;justify-content:flex-end;">
                      <span class="badge ${reasonBadge}">${reasonLabel}</span>
                      ${statusBadge(cf.fee_status)}
                    </div>
                  </div>
                  <div class="entity-info-chips">
                    <span class="info-chip num">الرسوم: ${Number(cf.fee_amount_egp || unitFee)} ج</span>
                    ${cf.driver_name ? `<span class="info-chip">المندوب: ${esc(cf.driver_name)}</span>` : '<span class="info-chip">ألغي قبل إسناد مندوب</span>'}
                  </div>
                  ${!cf.virtual_preview ? `
                    <div class="entity-actions">
                      ${cf.fee_status !== 'SETTLED' ? `<button type="button" class="btn btn-sm btn-success" data-cf-upd="${esc(cf.id)}::SETTLED">تم التحصيل ✓</button>` : ''}
                      ${cf.fee_status !== 'WAIVED' ? `<button type="button" class="btn btn-sm btn-outline" data-cf-upd="${esc(cf.id)}::WAIVED">إعفاء</button>` : ''}
                      ${cf.fee_status !== 'DUE' ? `<button type="button" class="btn btn-sm btn-orange" data-cf-upd="${esc(cf.id)}::DUE">إرجاع كمستحق</button>` : ''}
                    </div>` : ''}
                </article>`;
            }).join('')}</div>` : ''}
        </section>

        <section class="panel">
          <div class="panel-head"><h2>دفتر عمولات المطاعم على الفواتير (${state.restaurantLedger.length})</h2></div>
          ${state.restaurantLedger.length === 0
            ? `<div class="empty-card"><strong>لا توجد قيود عمولة فواتير للمطاعم بعد</strong><small>هذا السجل خاص بنسبة عمولة الفاتورة إن تم تفعيلها في الإعدادات (منفصل عن رسوم المندوب الثابتة).</small></div>`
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

    container.querySelectorAll('[data-cf-settle-rest]').forEach(btn => btn.addEventListener('click', () => {
      const restaurantId = btn.dataset.cfSettleRest;
      if (!confirm('تصفية كافة مستحقات عمولة المناديب المفتوحة لهذا المطعم؟')) return;
      runAction('courier_fee_settle_restaurant', { restaurantId }, 'تمت تصفية مستحقات المناديب للمطعم ✓', { triggerEl: btn });
    }));
    container.querySelectorAll('[data-cf-upd]').forEach(btn => btn.addEventListener('click', () => {
      const [feeId, fee_status] = btn.dataset.cfUpd.split('::');
      runAction('courier_fee_update', { feeId, fee_status }, 'تم تحديث حالة قيد عمولة المندوب ✓', { triggerEl: btn });
    }));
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
            ${restMediaPairHtml(o.restaurant_logo_url, o.restaurant_storefront_url, o.restaurant_name)}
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
          <span class="info-chip" style="display:inline-flex;align-items:center;gap:0.3rem;">
            ${o.driver_avatar_url ? `<img src="${esc(o.driver_avatar_url)}" alt="" class="zoomable-media" data-zoom-url="${esc(o.driver_avatar_url)}" data-zoom-label="${esc(o.driver_name || 'مندوب')}" style="inline-size:20px;block-size:20px;border-radius:50%;object-fit:cover;">` : ''}
            <span>المندوب: ${esc(o.driver_name || 'غير مسند')}</span>
          </span>
          ${o.assigned_by_admin_email ? `<span class="info-chip" style="color:var(--primary);font-weight:800;">تعيين إداري تلقائي</span>` : ''}
          <span class="info-chip num">الفاتورة: ${Number(o.invoice_total || 0)} ج</span>
          <span class="info-chip num">التوصيل: ${Number(o.delivery_fee || 0)} ج</span>
          ${o.driver_compensated_on_cancel ? `<span class="info-chip" style="color:var(--primary);font-weight:800;">تعويض إلغاء للمندوب ✓</span>` : ''}
          ${Number.isFinite(Number(o.customer_latitude)) && Number.isFinite(Number(o.customer_longitude)) ? `<a class="info-chip" target="_blank" rel="noopener" href="https://maps.google.com/?q=${o.customer_latitude},${o.customer_longitude}" style="color:var(--primary);">موقع العميل على الخريطة ↗</a>` : ''}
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
  // 1B. DEDICATED INDIVIDUAL COURIER DISPATCH + INDEPENDENT DISTANCE PER ORDER×COURIER
  // ============================================================================
  function calcOrderCourierDist(order, driver) {
    const pickLat = Number(order?.pickup_latitude);
    const pickLng = Number(order?.pickup_longitude);
    const custLat = Number(order?.customer_latitude);
    const custLng = Number(order?.customer_longitude);
    const drvLat = Number(driver?.location?.latitude);
    const drvLng = Number(driver?.location?.longitude);
    const hasDrv = driver?.location && Number.isFinite(drvLat) && Number.isFinite(drvLng);
    const hasPick = Number.isFinite(pickLat) && Number.isFinite(pickLng);
    const hasCust = Number.isFinite(custLat) && Number.isFinite(custLng);

    const leg1Straight = (hasDrv && hasPick) ? window.SekkaMap.haversineKm(drvLat, drvLng, pickLat, pickLng) : null;
    const leg2Straight = (hasPick && hasCust) ? window.SekkaMap.haversineKm(pickLat, pickLng, custLat, custLng) : null;
    const directStraight = (hasDrv && hasCust && !hasPick) ? window.SekkaMap.haversineKm(drvLat, drvLng, custLat, custLng) : null;

    const toRestKm = leg1Straight !== null ? window.SekkaMap.estimateRoadKm(leg1Straight) : null;
    const toCustKm = leg2Straight !== null ? window.SekkaMap.estimateRoadKm(leg2Straight) : (Number(order?.distance_km) > 0 ? Number(order.distance_km) : null);
    const fallbackTotal = directStraight !== null ? window.SekkaMap.estimateRoadKm(directStraight) : null;

    const totalKm = (toRestKm !== null && toCustKm !== null)
      ? +(toRestKm + toCustKm).toFixed(2)
      : (toRestKm ?? toCustKm ?? fallbackTotal);
    const etaMin = totalKm !== null ? window.SekkaMap.estimateEtaMin(totalKm) : null;
    const toRestEta = toRestKm !== null ? window.SekkaMap.estimateEtaMin(toRestKm) : null;
    return { toRestKm, toCustKm, totalKm, etaMin, toRestEta, hasDrvGps: hasDrv, hasPick, hasCust };
  }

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

    const orderOptionLabelForDriver = (o, drv) => {
      const code = o.order_number ? `#${o.order_number}` : `#${o.id.slice(0, 6)}`;
      const suf = o.order_suffix_3 ? ` (${o.order_suffix_3})` : '';
      const dist = calcOrderCourierDist(o, drv);
      const dTxt = dist.toRestKm !== null ? ` • للمطعم ${dist.toRestKm} كم` : '';
      const tTxt = dist.totalKm !== null ? ` • إجمالي ${dist.totalKm} كم` : '';
      return `${code}${suf} • ${o.restaurant_name}${dTxt}${tTxt} • ${Number(o.delivery_fee || 0)} ج`;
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
          <span class="kpi-card-sub">بحساب المسافة المستقلة لكل مندوب</span>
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
            <h2>الطلبات المتاحة في الرادار مع حساب المسافة المستقل لكل مندوب (${unassignedOrders.length})</h2>
            <small style="color:var(--text-muted);">كل طلب يُحسب له مستقلّاً: المسافة من كل مندوب للمطعم + من المطعم للعميل + الوقت التقديري للوصول</small>
          </div>
          <button type="button" class="btn btn-sm btn-outline" id="dispatch-refresh-now">تحديث لحظي ↻</button>
        </div>
        ${unassignedOrders.length === 0
          ? `<div class="empty-card" style="padding:1rem;"><strong>لا توجد طلبات منتظرة حالياً</strong><small>أي طلب جديد من سِكّة فود سيظهر هنا فوراً مع أقرب المناديب ومسافة كل واحد بدقة.</small></div>`
          : `<div class="entity-grid">
              ${unassignedOrders.map(o => {
                const ranked = driversWithLoad.map(d => ({ d, dist: calcOrderCourierDist(o, d) }))
                  .sort((a, b) => {
                    const da = a.dist.toRestKm ?? a.dist.totalKm ?? 9999;
                    const db = b.dist.toRestKm ?? b.dist.totalKm ?? 9999;
                    return da - db;
                  });
                const restDist = calcOrderCourierDist(o, null);
                return `
                  <article class="entity-card">
                    <div class="entity-head">
                      <div class="entity-title-row">
                        ${restMediaPairHtml(o.restaurant_logo_url, o.restaurant_storefront_url, o.restaurant_name)}
                        <div class="entity-meta">
                          <strong>طلب #${esc(o.order_number || o.id.slice(0, 6))} ${o.order_reference_number ? `<span class="num" style="font-size:0.74rem;color:var(--primary);">(${esc(o.order_reference_number)})</span>` : ''}</strong>
                          <small>${esc(o.restaurant_name)} • ${fmtTime(o.created_at)}</small>
                        </div>
                      </div>
                      <span class="badge badge-orange">متاح بالرادار</span>
                    </div>
                    <div class="distance-chips-row">
                      <span class="info-chip">العميل: ${esc(o.customer_name || '—')}</span>
                      <span class="info-chip num">التوصيل: ${Number(o.delivery_fee || 0)} ج</span>
                      ${restDist.toCustKm !== null ? `<span class="dist-chip purple num">المطعم ← العميل: ${restDist.toCustKm} كم</span>` : ''}
                    </div>
                    <div style="font-size:0.79rem;color:var(--text-muted);">${esc(o.detailed_address_ar || '—')}</div>

                    <div class="dispatch-nearest-list" id="nearest-list-${esc(o.id)}">
                      <strong style="font-size:0.75rem;color:var(--primary);">ترتيب المناديب حسب الأقرب لهذا الطلب:</strong>
                      ${ranked.slice(0, 4).map(({ d, dist }) => `
                        <div class="dispatch-nearest-row">
                          <div style="display:flex;align-items:center;gap:0.4rem;">
                            ${driverAvatarHtml(d.personal_photo_url || d.avatar_url, d.full_name, 'md', `الصورة الشخصية — ${d.full_name}`)}
                            <div>
                              <strong style="font-size:0.78rem;">${esc(d.full_name)}</strong>
                              <small style="display:block;color:var(--text-muted);font-size:0.7rem;">${d._load} طلب نشط ${d._load >= 2 ? '• رادار مقفول' : ''}</small>
                            </div>
                          </div>
                          <div class="distance-chips-row">
                            ${dist.toRestKm !== null ? `<span class="dist-chip green num">للمطعم ${dist.toRestKm} كم</span>` : `<span class="dist-chip orange">بدون موقع</span>`}
                            ${dist.totalKm !== null ? `<span class="dist-chip num">إجمالي ${dist.totalKm} كم • ${dist.etaMin} د</span>` : ''}
                            <button type="button" class="btn btn-xs ${d._load >= 2 ? 'btn-orange' : 'btn-primary'}" data-quick-pair="${esc(o.id)}::${esc(d.id)}">${d._load >= 2 ? `إضافة ${d._load + 1}` : 'تعيين'}</button>
                          </div>
                        </div>`).join('')}
                    </div>

                    <div style="display:flex;gap:0.4rem;flex-wrap:wrap;align-items:center;">
                      <select class="select" data-quick-drv-for="${esc(o.id)}" style="flex:1;min-inline-size:180px;">
                        <option value="">اختر أي مندوب آخر للتعيين...</option>
                        ${ranked.map(({ d, dist }) => `<option value="${esc(d.id)}">${esc(d.full_name)} • ${dist.toRestKm !== null ? dist.toRestKm + ' كم للمطعم' : 'بدون موقع'} • ${d._load} نشط ${d._load >= 2 ? '— طلب ' + (d._load + 1) : ''}</option>`).join('')}
                      </select>
                      <button type="button" class="btn btn-sm btn-outline" data-calc-osrm="${esc(o.id)}" title="حساب المسافة الفعلية عبر الشوارع">مسافة الشوارع</button>
                      <button type="button" class="btn btn-sm btn-primary" data-quick-assign="${esc(o.id)}">تعيين الآن</button>
                    </div>
                  </article>`;
              }).join('')}
            </div>`}
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>التتبع الفردي لكل مندوب وتعيين الطلب الثالث والرابع (${filteredDrivers.length})</h2>
            <small style="color:var(--text-muted);">اضغط صورة أي مندوب أو مطعم للتكبير • القوائم مرتّبة تلقائياً من الأقرب للمندوب</small>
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
          ? `<div class="empty-card"><strong>لا يوجد مناديب معتمدون مطابقون لهذه التصفية</strong></div>`
          : `<div class="entity-grid">
              ${filteredDrivers.map(d => {
                const av = driverAvatarHtml(d.personal_photo_url || d.avatar_url, d.full_name, 'lg', `الصورة الشخصية — ${d.full_name}`);
                const nextOrdNum = d._load + 1;
                const sortedOrdersForDrv = [...unassignedOrders].sort((a, b) => {
                  const da = calcOrderCourierDist(a, d).toRestKm ?? 9999;
                  const db = calcOrderCourierDist(b, d).toRestKm ?? 9999;
                  return da - db;
                });
                const accTxt = d.location && Number(d.location.accuracy_meters) > 0 ? ` • دقة ±${Math.round(Number(d.location.accuracy_meters))}م` : '';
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
                      <small style="color:var(--text-muted);font-size:0.74rem;">${d.location ? 'آخر بث: ' + window.SekkaMap.formatAgo(d.location.updated_at) + accTxt : 'لا يوجد موقع مباشر بعد'}</small>
                    </div>

                    <div class="entity-info-chips">
                      ${d.phone ? `<a class="info-chip" href="tel:${esc(d.phone)}" dir="ltr" style="color:#15803D;font-weight:800;">اتصال: ${esc(d.phone)}</a>` : ''}
                      ${d.vehicle_plate_number ? `<span class="info-chip">لوحة: ${esc(d.vehicle_plate_number)}</span>` : ''}
                      <button type="button" class="btn btn-xs btn-outline" data-dispatch-map="${esc(d.id)}">تتبع على الخريطة</button>
                    </div>

                    <div class="dispatch-order-stack">
                      <strong style="font-size:0.78rem;color:var(--primary);">الطلبات النشطة حالياً مع المندوب (${d._load}):</strong>
                      ${d._load === 0
                        ? `<div style="font-size:0.78rem;color:var(--text-muted);padding:0.45rem 0.6rem;border-radius:var(--radius-sm);background:var(--surface-alt);">لا توجد طلبات نشطة معه حالياً — متاح لاستقبال طلبين من الرادار أو التعيين المباشر.</div>`
                        : d._activeList.map((ord, idx) => {
                            const od = calcOrderCourierDist(ord, d);
                            return `
                              <div class="dispatch-order-row ${ord.assigned_by_admin_email ? 'admin-extra' : ''}">
                                <div style="display:flex;align-items:center;gap:0.45rem;min-inline-size:0;flex:1;">
                                  ${restLogoHtml(ord.restaurant_logo_url, ord.restaurant_name, true)}
                                  <div style="min-inline-size:0;">
                                    <div style="font-size:0.8rem;font-weight:800;">(${idx + 1}) طلب #${esc(ord.order_number || ord.id.slice(0, 6))} • ${esc(ord.restaurant_name)}</div>
                                    <div style="font-size:0.73rem;color:var(--text-muted);">${esc(ord.detailed_address_ar || '')}</div>
                                    <div style="display:flex;gap:0.35rem;flex-wrap:wrap;margin-top:0.2rem;">
                                      ${statusBadge(ord.status, window.SEKKA_ORDER_STATUS_META)}
                                      ${od.totalKm !== null ? `<span class="dist-chip purple num">${od.totalKm} كم • ${od.etaMin} د</span>` : ''}
                                      ${ord.assigned_by_admin_email ? `<span class="badge badge-purple">تعيين إداري تلقائي</span>` : ''}
                                    </div>
                                  </div>
                                </div>
                                <div style="display:flex;gap:0.3rem;">
                                  <button type="button" class="btn btn-xs btn-outline" data-open-order="${esc(ord.id)}">تفاصيل</button>
                                  ${PRE_PICKUP_SET.has(ord.status) ? `<button type="button" class="btn btn-xs btn-orange" data-unassign-ord="${esc(ord.id)}">فك إسناد</button>` : ''}
                                </div>
                              </div>`;
                          }).join('')}
                    </div>

                    <div class="dispatch-assign-box">
                      <strong style="font-size:0.79rem;">
                        ${d._load >= 2 ? `إضافة الطلب رقم (${nextOrdNum}) على المندوب تلقائياً (تجاوز قفل الرادار):` : 'تعيين طلب مباشر على هذا المندوب:'}
                      </strong>
                      ${unassignedOrders.length === 0
                        ? `<small style="color:var(--text-muted);">لا توجد طلبات متاحة في الرادار للتعيين حالياً.</small>`
                        : `
                          <select class="select" data-drv-order-select="${esc(d.id)}">
                            <option value="">— اختر الطلب (مرتّب حسب الأقرب للمندوب) —</option>
                            ${sortedOrdersForDrv.map(o => `<option value="${esc(o.id)}">${esc(orderOptionLabelForDriver(o, d))}</option>`).join('')}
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

    bindZoomableMedia(root);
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

    root.querySelectorAll('[data-quick-pair]').forEach(btn => btn.addEventListener('click', async () => {
      const [orderId, driverId] = btn.dataset.quickPair.split('::');
      await runAction('order_assign_driver', { orderId, driverId, note: 'تعيين سريع بحسب أقرب مسافة' }, 'تم تعيين الطلب على المندوب تلقائياً ✓', { triggerEl: btn });
    }));

    root.querySelectorAll('[data-calc-osrm]').forEach(btn => btn.addEventListener('click', async () => {
      const oid = btn.dataset.calcOsrm;
      const ord = unassignedOrders.find(x => x.id === oid);
      if (!ord) return;
      btn.disabled = true;
      btn.textContent = 'جاري الحساب...';
      let found = 0;
      for (const drv of driversWithLoad.slice(0, 4)) {
        if (!drv.location || !Number.isFinite(Number(ord.pickup_latitude))) continue;
        const leg1 = await window.SekkaMap.fetchOsrmDistanceKm(drv.location.latitude, drv.location.longitude, ord.pickup_latitude, ord.pickup_longitude);
        const leg2 = Number.isFinite(Number(ord.customer_latitude))
          ? await window.SekkaMap.fetchOsrmDistanceKm(ord.pickup_latitude, ord.pickup_longitude, ord.customer_latitude, ord.customer_longitude)
          : null;
        if (leg1) {
          found++;
          const totalKm = leg2 ? +(leg1.km + leg2.km).toFixed(2) : leg1.km;
          const totalMin = leg2 ? leg1.min + leg2.min : leg1.min;
          const box = root.querySelector(`#nearest-list-${CSS.escape(oid)}`);
          if (box) {
            const note = document.createElement('div');
            note.style.cssText = 'font-size:0.74rem;color:#15803D;font-weight:700;padding:0.25rem 0.5rem;background:rgba(22,163,74,0.08);border-radius:8px;';
            note.textContent = `${drv.full_name}: مسافة طريق فعلية للمطعم ${leg1.km} كم (${leg1.min} د)${leg2 ? ` • للعميل ${leg2.km} كم • الإجمالي ${totalKm} كم (${totalMin} د)` : ''}`;
            box.appendChild(note);
          }
        }
      }
      btn.disabled = false;
      btn.textContent = 'مسافة الشوارع';
      toast(found ? `تم حساب مسافات الطرق الفعلية لـ ${found} مندوب ✓` : 'لا توجد إحداثيات كافية لحساب طريق فعلي بعد', found ? 'success' : 'orange');
    }));

    root.querySelectorAll('[data-drv-order-select]').forEach(sel => {
      sel.addEventListener('change', () => {
        const drvId = sel.dataset.drvOrderSelect;
        const prev = document.getElementById(`drv-ord-prev-${drvId}`);
        if (!prev) return;
        const ord = unassignedOrders.find(x => x.id === sel.value);
        const drv = driversWithLoad.find(x => x.id === drvId);
        if (!ord) { prev.hidden = true; prev.innerHTML = ''; return; }
        const dist = calcOrderCourierDist(ord, drv);
        prev.hidden = false;
        prev.innerHTML = `
          <strong>الطلب المختار: #${esc(ord.order_number || ord.id.slice(0, 6))} — ${esc(ord.restaurant_name)}</strong><br>
          العميل: ${esc(ord.customer_name || '—')} • العنوان: ${esc(ord.detailed_address_ar || '—')}<br>
          ${dist.toRestKm !== null ? `المسافة من المندوب للمطعم: <b class="num">${dist.toRestKm} كم</b> • ` : ''}
          ${dist.toCustKm !== null ? `من المطعم للعميل: <b class="num">${dist.toCustKm} كم</b> • ` : ''}
          ${dist.totalKm !== null ? `الإجمالي: <b class="num">${dist.totalKm} كم (~${dist.etaMin} د)</b><br>` : ''}
          الفاتورة: <span class="num">${Number(ord.invoice_total || 0)} ج</span> • التوصيل: <span class="num">${Number(ord.delivery_fee || 0)} ج</span>`;
      });
    });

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

  // Quick Assign Modal triggered directly from Live Map marker or fleet row
  function openQuickAssignModalForDriver(driverId) {
    const drv = state.drivers.find(d => d.id === driverId);
    if (!drv) return;
    const unassigned = state.orders.filter(o =>
      ['SEARCHING_FOR_DRIVER', 'SEARCHING_DRIVER'].includes(o.status) && !o.assigned_driver_id
    ).sort((a, b) => (calcOrderCourierDist(a, drv).toRestKm ?? 9999) - (calcOrderCourierDist(b, drv).toRestKm ?? 9999));
    const load = Number(drv.active_orders_count || (drv.active_orders || []).length || 0);
    document.getElementById('dm-title').textContent = `تعيين طلب سريع للمندوب: ${drv.full_name} (الطلب رقم ${load + 1})`;
    document.getElementById('dm-body').innerHTML = `
      <div style="display:flex;align-items:center;gap:0.7rem;padding-bottom:0.5rem;border-bottom:1px solid var(--border);">
        ${driverAvatarHtml(drv.personal_photo_url || drv.avatar_url, drv.full_name, 'lg', drv.full_name)}
        <div>
          <strong>${esc(drv.full_name)}</strong>
          <div style="font-size:0.78rem;color:var(--text-muted);">معه حالياً ${load} طلب نشط ${load >= 2 ? '• تجاوز حد الرادار وتعيين إداري تلقائي' : ''}</div>
        </div>
      </div>
      ${unassigned.length === 0
        ? `<div class="empty-card"><strong>لا توجد طلبات متاحة بالرادار حالياً</strong><small>بمجرد نزول طلب من سِكّة فود يمكنك إسناده فوراً من هنا.</small></div>`
        : `<div style="display:grid;gap:0.55rem;">
            ${unassigned.map(o => {
              const dist = calcOrderCourierDist(o, drv);
              return `
                <div class="dispatch-order-row">
                  <div style="display:flex;align-items:center;gap:0.5rem;flex:1;min-inline-size:0;">
                    ${restLogoHtml(o.restaurant_logo_url, o.restaurant_name, true)}
                    <div>
                      <strong>#${esc(o.order_number || o.id.slice(0, 6))} — ${esc(o.restaurant_name)}</strong>
                      <div style="font-size:0.74rem;color:var(--text-muted);">${esc(o.detailed_address_ar || '')}</div>
                      <div class="distance-chips-row" style="margin-top:0.2rem;">
                        ${dist.toRestKm !== null ? `<span class="dist-chip green num">للمطعم ${dist.toRestKm} كم</span>` : ''}
                        ${dist.totalKm !== null ? `<span class="dist-chip purple num">إجمالي ${dist.totalKm} كم • ${dist.etaMin} د</span>` : ''}
                        <span class="info-chip num">${Number(o.delivery_fee || 0)} ج</span>
                      </div>
                    </div>
                  </div>
                  <button type="button" class="btn btn-sm ${load >= 2 ? 'btn-orange' : 'btn-primary'}" data-qa-ord="${esc(o.id)}">تعيين الطلب ${load + 1} ✓</button>
                </div>`;
            }).join('')}
          </div>`}`;
    document.getElementById('dm-body').querySelectorAll('[data-qa-ord]').forEach(b => b.addEventListener('click', async () => {
      const ok = await runAction('order_assign_driver', { orderId: b.dataset.qaOrd, driverId, note: `تعيين سريع من الخريطة (طلب ${load + 1})` }, 'تم تعيين الطلب على المندوب تلقائياً ✓', { triggerEl: b });
      if (ok) document.getElementById('detail-modal').close();
    }));
    document.getElementById('detail-modal').showModal();
  }

  window.__sekkaQuickAssignDriver = openQuickAssignModalForDriver;
  window.__sekkaZoomAvatar = (name, url) => {
    if (!url) return;
    openDocViewer([{ id: null, kind: 'plain', url, label: name || 'صورة مكبّرة', ownerName: name || '' }], 0);
  };

  // ============================================================================
  // 2. LIVE DELIVERY TRACKING MAP (High Precision 4s Polling, No Flicker)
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
      const acc = hasGps && Number(d.location.accuracy_meters) > 0 ? ` • ±${Math.round(Number(d.location.accuracy_meters))}م` : '';
      const spd = hasGps && Number(d.location.speed_mps) > 0 ? ` • ${Math.round(Number(d.location.speed_mps) * 3.6)} كم/س` : '';
      const load = Number(d.active_orders_count || (d.active_orders || []).length || 0);
      return `
        <div class="fleet-row">
          <div style="display:flex;align-items:center;gap:0.55rem;min-inline-size:0;flex:1;">
            ${driverAvatarHtml(d.personal_photo_url || d.avatar_url, d.full_name, 'md', `الصورة الشخصية — ${d.full_name}`)}
            <div style="min-inline-size:0;display:grid;gap:0.12rem;">
              <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;">
                <span class="live-dot ${dotCls}"></span>
                <strong style="font-size:0.84rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(d.full_name)}</strong>
                ${load > 0 ? `<span class="badge ${load >= 2 ? 'badge-orange' : 'badge-purple'}" style="font-size:0.64rem;">${load} طلب</span>` : ''}
              </div>
              <small style="font-size:0.72rem;color:var(--text-muted);">
                ${hasGps ? `${window.SekkaMap.formatAgo(d.location.updated_at)}${acc}${spd}` : 'في انتظار إشارة الموقع من التطبيق'}
              </small>
            </div>
          </div>
          <div style="display:flex;gap:0.28rem;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end;">
            ${hasGps ? `<button type="button" class="btn btn-xs btn-primary" data-track-drv="${esc(d.id)}">تتبع</button>` : ''}
            <button type="button" class="btn btn-xs ${load >= 2 ? 'btn-orange' : 'btn-outline'}" data-map-qa="${esc(d.id)}">${load >= 2 ? `+${load + 1}` : '+ طلب'}</button>
            ${d.phone ? `<a class="btn btn-xs btn-success" href="tel:${esc(d.phone)}">اتصال</a>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  function bindFleetRowButtons() {
    const listEl = document.getElementById('live-fleet-list');
    if (listEl) bindZoomableMedia(listEl);
    document.querySelectorAll('[data-track-drv]').forEach(btn => {
      btn.addEventListener('click', () => {
        const d = state.drivers.find(x => x.id === btn.dataset.trackDrv);
        if (d?.location && activeMap) {
          activeMap.focusPoint(d.location.latitude, d.location.longitude, 17);
          toast(`تم تحديد موقع ${d.full_name} على الخريطة بدقة عالية`);
        }
      });
    });
    document.querySelectorAll('[data-map-qa]').forEach(btn => {
      btn.addEventListener('click', () => openQuickAssignModalForDriver(btn.dataset.mapQa));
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
            <h2>خريطة التتبع اللحظي الدقيق للمناديب (${workingCount} شغال الآن)</h2>
            <small style="color:var(--text-muted);">بث حي كل ٤ ثوانٍ بدون وميض • دوائر دقة الإشارة والسرعة واتجاه الحركة • ${withGpsCount} بإشارة موقع • ${busyCount} في توصيل</small>
          </div>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline" id="map-fit-btn">توسيط الخريطة</button>
            <button type="button" class="btn btn-sm btn-primary" id="map-open-zones-btn">المدن ومناطق التشغيل ↗</button>
          </div>
        </div>

        <div class="subtabs-bar" id="map-filter-bar">
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'working' ? 'active' : ''}" data-dm="working">الشغالين الآن (${workingCount})</button>
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'busy' ? 'active' : ''}" data-dm="busy">في توصيل (${busyCount})</button>
          <button type="button" class="subtab-pill ${mapFilters.driverMode === 'all' ? 'active' : ''}" data-dm="all">كل المناديب (${state.drivers.length})</button>
          <button type="button" class="subtab-pill ${mapFilters.showBranches ? 'active' : ''}" id="tog-branches">المطاعم</button>
          <button type="button" class="subtab-pill ${mapFilters.showOrders ? 'active' : ''}" id="tog-orders">الطلبات</button>
          <button type="button" class="subtab-pill ${mapFilters.showZones ? 'active' : ''}" id="tog-zones">حدود المناطق</button>
        </div>

        <div class="map-layout">
          <div id="live-ops-map" class="map-frame-box"></div>
          <div class="panel" style="padding:0.8rem;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
              <h3 style="font-size:0.9rem;">الأسطول الآن (${state.drivers.length})</h3>
              <button type="button" class="btn btn-xs btn-outline" id="fleet-refresh-now">تحديث ↻</button>
            </div>
            <div class="fleet-list" id="live-fleet-list">${renderLiveFleetRowsHtml()}</div>
          </div>
        </div>
      </section>`;

    activeMap = await window.SekkaMap.mountZonesMap(document.getElementById('live-ops-map'), state);
    if (activeMap) activeMap.setFilters(mapFilters);
    bindFleetRowButtons();
    startFleetPolling();

    root.querySelector('#map-open-zones-btn')?.addEventListener('click', () => navigateView('zones'));
    root.querySelector('#fleet-refresh-now')?.addEventListener('click', () => pollFleetOnce());
    root.querySelectorAll('[data-dm]').forEach(btn => btn.addEventListener('click', () => {
      mapFilters.driverMode = btn.dataset.dm;
      root.querySelectorAll('[data-dm]').forEach(x => x.classList.toggle('active', x.dataset.dm === mapFilters.driverMode));
      activeMap?.setFilters(mapFilters);
    }));
    root.querySelector('#tog-branches')?.addEventListener('click', (e) => { mapFilters.showBranches = !mapFilters.showBranches; e.currentTarget.classList.toggle('active', mapFilters.showBranches); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-orders')?.addEventListener('click', (e) => { mapFilters.showOrders = !mapFilters.showOrders; e.currentTarget.classList.toggle('active', mapFilters.showOrders); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-zones')?.addEventListener('click', (e) => { mapFilters.showZones = !mapFilters.showZones; e.currentTarget.classList.toggle('active', mapFilters.showZones); activeMap?.setFilters(mapFilters); });
    root.querySelector('#map-fit-btn')?.addEventListener('click', () => activeMap?.fitAll());
  }

  // ============================================================================
  // 2B. DEDICATED OPERATING CITIES & ZONES STUDIO (Cairo, Giza & Custom Areas)
  // ============================================================================
  function openAddCityModal() {
    document.getElementById('dm-title').textContent = 'إضافة مدينة أو مكان عمل جديد';
    document.getElementById('dm-body').innerHTML = `
      <form id="add-city-form" style="display:grid;gap:0.7rem;">
        <div class="form-grid-2">
          <div class="field"><label>اسم المدينة / الحي / المنطقة</label><input class="input" id="nc-name" required placeholder="مثال: الشروق / التجمع الخامس / حدائق الأهرام"></div>
          <div class="field"><label>المحافظة</label>
            <select class="select" id="nc-gov">
              <option value="القاهرة">القاهرة</option>
              <option value="الجيزة">الجيزة</option>
              <option value="القليوبية">القليوبية</option>
              <option value="الإسكندرية">الإسكندرية</option>
              <option value="محافظة أخرى">محافظة أخرى</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>حدد مركز المدينة على الخريطة (اسحب الدبوس أو اضغط المكان)</label>
          <div id="nc-picker-map" style="block-size:240px;border-radius:12px;border:1px solid var(--border);overflow:hidden;"></div>
        </div>
        <div class="form-grid-2">
          <div class="field"><label>خط العرض</label><input class="input num" id="nc-lat" dir="ltr" value="30.0444" required></div>
          <div class="field"><label>خط الطول</label><input class="input num" id="nc-lng" dir="ltr" value="31.2357" required></div>
        </div>
        <div style="display:flex;gap:1rem;flex-wrap:wrap;font-size:0.84rem;">
          <label style="display:flex;align-items:center;gap:0.4rem;"><input type="checkbox" id="nc-active" checked> تفعيل التشغيل فوراً</label>
          <label style="display:flex;align-items:center;gap:0.4rem;"><input type="checkbox" id="nc-rest" checked> سِكّة مطاعم</label>
          <label style="display:flex;align-items:center;gap:0.4rem;"><input type="checkbox" id="nc-drv" checked> تطبيق المناديب</label>
        </div>
        <button type="submit" class="btn btn-primary" id="nc-save-btn">حفظ مكان العمل الجديد ✓</button>
      </form>`;
    let picker = null;
    window.SekkaMap.mountLocationPicker(document.getElementById('nc-picker-map'), 30.0444, 31.2357, (lat, lng) => {
      document.getElementById('nc-lat').value = String(lat);
      document.getElementById('nc-lng').value = String(lng);
    }).then(p => { picker = p; });
    const dlg = document.getElementById('detail-modal');
    dlg.addEventListener('close', () => { picker?.destroy(); }, { once: true });
    document.getElementById('add-city-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await runAction('city_create', {
        name_ar: document.getElementById('nc-name').value.trim(),
        governorate_ar: document.getElementById('nc-gov').value,
        center_lat: Number(document.getElementById('nc-lat').value) || 30.0444,
        center_lng: Number(document.getElementById('nc-lng').value) || 31.2357,
        default_zoom: 13,
        is_active: document.getElementById('nc-active').checked,
        restaurants_enabled: document.getElementById('nc-rest').checked,
        delivery_enabled: document.getElementById('nc-drv').checked
      }, 'تم إضافة مدينة العمل الجديدة وربطها بالتطبيق فوراً ✓', {
        triggerEl: document.getElementById('nc-save-btn'),
        optimisticFn: (res) => { if (res.city) state.cities.push(res.city); }
      });
      if (ok) dlg.close();
    });
    dlg.showModal();
  }

  async function renderZonesView(root) {
    const cities = state.cities || [];
    const govFilter = subTab.zonesGov || 'ALL';
    const filteredCities = cities.filter(c => {
      if (govFilter === 'ALL') return true;
      return c.governorate_ar === govFilter;
    });
    const activeCitiesCount = cities.filter(c => c.is_active).length;
    const cairoCount = cities.filter(c => c.governorate_ar === 'القاهرة').length;
    const gizaCount = cities.filter(c => c.governorate_ar === 'الجيزة').length;
    const activeZonesCount = state.zones.filter(z => z.is_active).length;

    root.innerHTML = `
      <section class="kpi-strip">
        <div class="kpi-card green"><span class="kpi-card-label">مدن نشطة للتشغيل</span><strong class="kpi-card-val num">${activeCitiesCount}</strong><span class="kpi-card-sub">من ${cities.length} مدينة مضافة</span></div>
        <div class="kpi-card purple"><span class="kpi-card-label">مناطق القاهرة</span><strong class="kpi-card-val num">${cairoCount}</strong><span class="kpi-card-sub">جاهزة للتفعيل والرسم</span></div>
        <div class="kpi-card orange"><span class="kpi-card-label">مناطق الجيزة</span><strong class="kpi-card-val num">${gizaCount}</strong><span class="kpi-card-sub">جاهزة للتفعيل والرسم</span></div>
        <div class="kpi-card blue"><span class="kpi-card-label">حدود مناطق مرسومة</span><strong class="kpi-card-val num">${activeZonesCount}</strong><span class="kpi-card-sub">مرتبطة بتطبيق المناديب</span></div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>رسم وتحديد مناطق العمل على الخريطة (مربوطة مباشرة بتطبيق المناديب)</h2>
            <small style="color:var(--text-muted);">اختر مدينة من القائمة للانتقال إليها فوراً، ثم ارسم الحدود بالنقاط (مع إمكانية سحب أي نقطة) أو أنشئ نطاقاً دائرياً سريعاً</small>
          </div>
          <div style="display:flex;gap:0.4rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="add-city-btn">+ إضافة مدينة / مكان عمل</button>
            <button type="button" class="btn btn-sm btn-orange" id="z-start-draw-btn">+ رسم منطقة بالنقاط</button>
            <button type="button" class="btn btn-sm btn-outline" id="z-circle-helper-btn">نطاق دائري سريع</button>
          </div>
        </div>

        <form id="z-draw-panel" hidden style="display:grid;gap:0.65rem;padding:0.85rem;border-radius:var(--radius-md);background:var(--surface-alt);border:1.5px solid var(--brand-orange);">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.4rem;">
            <strong style="font-size:0.9rem;color:var(--brand-orange-dark);">اضغط على الخريطة لتحديد نقاط حدود المنطقة (واسحب أي نقطة للتعديل السلس)</strong>
            <span class="badge badge-orange" id="z-draw-stats">0 نقطة • 0 كم²</span>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label>اسم منطقة التشغيل</label>
              <input class="input" id="zd-name" required placeholder="مثال: مدينة نصر — المنطقة الأولى">
            </div>
            <div class="field">
              <label>المدينة المرتبطة (القاهرة / الجيزة)</label>
              <select class="select" id="zd-city-select">
                ${cities.map(c => `<option value="${esc(c.id)}" data-name="${esc(c.name_ar)}" data-gov="${esc(c.governorate_ar)}">${esc(c.governorate_ar)} — ${esc(c.name_ar)}</option>`).join('')}
                <option value="">مدينة مخصصة</option>
              </select>
            </div>
          </div>
          <div class="form-grid-2">
            <div class="field">
              <label>ملاحظات للمناديب (تظهر في التطبيق)</label>
              <input class="input" id="zd-notes" placeholder="مثال: بداية التشغيل اليومي من ١٠ صباحاً">
            </div>
            <div style="display:flex;gap:0.6rem;align-items:flex-end;">
              <div class="field" style="flex:1;">
                <label>نصف قطر الدائرة (كم)</label>
                <input type="number" class="input num" id="zd-radius" step="0.5" min="0.5" max="25" value="2.5">
              </div>
              <button type="button" class="btn btn-sm btn-outline" id="zd-make-circle" style="block-size:42px;">توليد دائرة</button>
              <input type="color" id="zd-color" value="#673B91" style="inline-size:48px;block-size:42px;border-radius:8px;border:1px solid var(--border);cursor:pointer;">
            </div>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-outline" id="zd-undo">تراجع عن نقطة</button>
            <button type="button" class="btn btn-sm btn-danger" id="zd-cancel">إلغاء الرسم</button>
            <button type="submit" class="btn btn-sm btn-success" id="zd-save-btn" style="margin-inline-start:auto;">حفظ ونشر المنطقة للمناديب ✓</button>
          </div>
        </form>

        <div id="zones-studio-map" class="zones-map-box"></div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>المدن وأماكن التشغيل (${filteredCities.length})</h2>
          <div class="subtabs-bar">
            <button type="button" class="subtab-pill ${govFilter === 'ALL' ? 'active' : ''}" data-gov="ALL">الكل (${cities.length})</button>
            <button type="button" class="subtab-pill ${govFilter === 'القاهرة' ? 'active' : ''}" data-gov="القاهرة">القاهرة (${cairoCount})</button>
            <button type="button" class="subtab-pill ${govFilter === 'الجيزة' ? 'active' : ''}" data-gov="الجيزة">الجيزة (${gizaCount})</button>
          </div>
        </div>
        ${filteredCities.length === 0
          ? `<div class="empty-card"><strong>لا توجد مدن في هذا التصنيف</strong><small>اضغط «+ إضافة مدينة / مكان عمل» لإضافة أي منطقة جديدة.</small></div>`
          : `<div class="cities-grid">
              ${filteredCities.map(c => `
                <article class="city-card ${c.is_active ? 'active-city' : ''}">
                  <div class="city-card-head">
                    <div>
                      <strong>${esc(c.name_ar)}</strong>
                      <small>${c.is_active ? 'متاحة للعمل الآن ✓' : 'موقوفة مؤقتاً'}</small>
                    </div>
                    <span class="city-gov-pill">${esc(c.governorate_ar)}</span>
                  </div>
                  <div style="display:grid;gap:0.35rem;font-size:0.78rem;">
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>تفعيل المدينة</span><label class="switch"><input type="checkbox" data-c-tog="is_active" data-cid="${esc(c.id)}" ${c.is_active ? 'checked' : ''}><span class="switch-track"></span></label></label>
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>سِكّة مطاعم</span><label class="switch"><input type="checkbox" data-c-tog="restaurants_enabled" data-cid="${esc(c.id)}" ${c.restaurants_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                    <label style="display:flex;justify-content:space-between;align-items:center;"><span>تطبيق المناديب</span><label class="switch"><input type="checkbox" data-c-tog="delivery_enabled" data-cid="${esc(c.id)}" ${c.delivery_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                  </div>
                  <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">
                    <button type="button" class="btn btn-xs btn-primary" data-fly-city="${esc(c.id)}">تركيز الخريطة</button>
                    <button type="button" class="btn btn-xs btn-orange" data-quick-zone-city="${esc(c.id)}">+ زون سريع</button>
                    <button type="button" class="btn btn-xs btn-danger" data-del-city="${esc(c.id)}" style="margin-inline-start:auto;">حذف</button>
                  </div>
                </article>`).join('')}
            </div>`}
      </section>

      <section class="panel">
        <div class="panel-head"><h2>مناطق التشغيل المرسومة والمرتبطة بالمناديب (${state.zones.length})</h2></div>
        ${state.zones.length === 0
          ? `<div class="empty-card"><strong>لا توجد مناطق مرسومة بعد</strong><small>اختر أي مدينة من القاهرة أو الجيزة بالأعلى واضغط «+ زون سريع» أو «+ رسم منطقة بالنقاط».</small></div>`
          : `<div class="entity-grid">${state.zones.map(z => `
              <article class="entity-card">
                <div class="entity-head">
                  <div class="entity-title-row">
                    <span style="inline-size:16px;block-size:16px;border-radius:5px;background:${esc(z.color || '#673B91')};display:inline-block;"></span>
                    <div class="entity-meta">
                      <strong>${esc(z.name_ar)}</strong>
                      <small>${esc(z.city_ar || '')} • ${Number(z.area_km2 || 0).toFixed(2)} كم²</small>
                    </div>
                  </div>
                  <span class="badge ${z.is_active ? 'badge-green' : 'badge-red'}">${z.is_active ? 'نشطة' : 'متوقفة'}</span>
                </div>
                ${z.notes_ar ? `<div style="font-size:0.78rem;color:var(--text-muted);">${esc(z.notes_ar)}</div>` : ''}
                <div style="display:grid;gap:0.42rem;font-size:0.83rem;">
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>تشغيل المنطقة بالكامل</span><label class="switch"><input type="checkbox" data-z-tog="is_active" data-zid="${esc(z.id)}" ${z.is_active ? 'checked' : ''}><span class="switch-track"></span></label></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>سِكّة مطاعم وفود بالمنطقة</span><label class="switch"><input type="checkbox" data-z-tog="restaurants_enabled" data-zid="${esc(z.id)}" ${z.restaurants_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                  <label style="display:flex;justify-content:space-between;align-items:center;"><span>تطبيق المندوب بالمنطقة</span><label class="switch"><input type="checkbox" data-z-tog="delivery_enabled" data-zid="${esc(z.id)}" ${z.delivery_enabled ? 'checked' : ''}><span class="switch-track"></span></label></label>
                </div>
                <div class="entity-actions">
                  <button type="button" class="btn btn-sm btn-outline" data-focus-zone="${esc(z.id)}">عرض على الخريطة</button>
                  <button type="button" class="btn btn-sm btn-orange" data-edit-zone="${esc(z.id)}">تعديل الحدود</button>
                  <button type="button" class="btn btn-sm btn-danger" data-del-zone="${esc(z.id)}">حذف</button>
                </div>
              </article>`).join('')}</div>`}
      </section>`;

    let editingZoneId = null;
    zonesMap = await window.SekkaMap.mountZonesMap(document.getElementById('zones-studio-map'), state, {
      defaultDriverMode: 'all',
      showBranches: true,
      showOrders: false,
      showZones: true,
      initialCenter: [30.0444, 31.2357],
      initialZoom: 11,
      onDraftChange(count, area) {
        const b = document.getElementById('z-draw-stats');
        if (b) b.textContent = `${count} نقطة • ${area.toFixed(2)} كم²`;
      }
    });

    const drawPanel = document.getElementById('z-draw-panel');
    const openDrawForCity = (cityObj, createCircle = false) => {
      editingZoneId = null;
      drawPanel.hidden = false;
      if (cityObj) {
        const sel = document.getElementById('zd-city-select');
        if (sel) sel.value = cityObj.id;
        const nameEl = document.getElementById('zd-name');
        if (nameEl && !nameEl.value.trim()) nameEl.value = `نطاق ${cityObj.name_ar}`;
        zonesMap?.focusCity(cityObj);
        if (createCircle) {
          const rad = Number(document.getElementById('zd-radius').value) || 2.5;
          const pts = window.SekkaMap.buildCirclePolygon(cityObj.center_lat, cityObj.center_lng, rad, 24);
          zonesMap?.setDraftPolygon(pts);
          toast(`تم توليد دائرة ${rad} كم حول ${cityObj.name_ar} — اسحب أي نقطة أو اضغط حفظ ✓`);
          return;
        }
      }
      zonesMap?.startDrawing();
      toast('اضغط على الخريطة لتحديد نقاط حدود المنطقة');
      drawPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    root.querySelector('#add-city-btn')?.addEventListener('click', openAddCityModal);
    root.querySelector('#z-start-draw-btn')?.addEventListener('click', () => openDrawForCity(null, false));
    root.querySelector('#z-circle-helper-btn')?.addEventListener('click', () => {
      const selId = document.getElementById('zd-city-select')?.value;
      const city = cities.find(x => x.id === selId) || cities[0];
      openDrawForCity(city, true);
    });
    root.querySelector('#zd-make-circle')?.addEventListener('click', () => {
      const selId = document.getElementById('zd-city-select')?.value;
      const city = cities.find(x => x.id === selId);
      const center = city ? [city.center_lat, city.center_lng] : [zonesMap?.map.getCenter().lat || 30.0444, zonesMap?.map.getCenter().lng || 31.2357];
      const rad = Number(document.getElementById('zd-radius').value) || 2.5;
      zonesMap?.setDraftPolygon(window.SekkaMap.buildCirclePolygon(center[0], center[1], rad, 24));
    });
    root.querySelector('#zd-undo')?.addEventListener('click', () => zonesMap?.undoPoint());
    root.querySelector('#zd-cancel')?.addEventListener('click', () => {
      editingZoneId = null;
      zonesMap?.cancelDrawing();
      drawPanel.hidden = true;
    });
    drawPanel?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pts = zonesMap?.getDraftPoints() || [];
      if (pts.length < 3) return toast('حدد ٣ نقاط على الأقل على الخريطة', 'orange');
      const sel = document.getElementById('zd-city-select');
      const opt = sel?.selectedOptions?.[0];
      const cityId = sel?.value || null;
      const cityName = opt?.dataset?.name || opt?.textContent || 'القاهرة';
      const area = window.SekkaMap.computePolygonAreaKm2(pts);
      const payload = {
        name_ar: document.getElementById('zd-name').value.trim(),
        city_ar: cityName,
        city_id: cityId,
        notes_ar: document.getElementById('zd-notes').value.trim() || null,
        color: document.getElementById('zd-color').value,
        polygon: pts,
        area_km2: Number(area.toFixed(2))
      };
      const ok = editingZoneId
        ? await runAction('zone_update', { zoneId: editingZoneId, ...payload }, 'تم تعديل حدود المنطقة بنجاح ✓', {
            triggerEl: document.getElementById('zd-save-btn'),
            optimisticFn: (res) => {
              const idx = state.zones.findIndex(x => x.id === editingZoneId);
              if (idx >= 0 && res.zone) state.zones[idx] = res.zone;
            }
          })
        : await runAction('zone_create', payload, 'تم حفظ ونشر المنطقة لتطبيق المناديب بنجاح ✓', {
            triggerEl: document.getElementById('zd-save-btn'),
            optimisticFn: (res) => { if (res.zone) state.zones.unshift(res.zone); }
          });
      if (ok) {
        editingZoneId = null;
        zonesMap?.cancelDrawing();
        drawPanel.hidden = true;
      }
    });

    root.querySelectorAll('[data-gov]').forEach(b => b.addEventListener('click', () => { subTab.zonesGov = b.dataset.gov; renderZonesView(root); }));
    root.querySelectorAll('[data-fly-city]').forEach(b => b.addEventListener('click', () => {
      const c = cities.find(x => x.id === b.dataset.flyCity);
      if (c) { zonesMap?.focusCity(c); document.getElementById('zones-studio-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }));
    root.querySelectorAll('[data-quick-zone-city]').forEach(b => b.addEventListener('click', () => {
      const c = cities.find(x => x.id === b.dataset.quickZoneCity);
      if (c) {
        document.getElementById('zd-name').value = `نطاق ${c.name_ar}`;
        openDrawForCity(c, true);
      }
    }));
    root.querySelectorAll('[data-c-tog]').forEach(inp => inp.addEventListener('change', () => {
      const cid = inp.dataset.cid, field = inp.dataset.cTog, val = inp.checked;
      runAction('city_toggle', { cityId: cid, [field]: val }, 'تم تحديث حالة المدينة فوراً ✓', {
        triggerEl: inp,
        fullRefresh: false,
        optimisticFn: () => { const c = state.cities.find(x => x.id === cid); if (c) c[field] = val; updateBadges(); }
      });
    }));
    root.querySelectorAll('[data-del-city]').forEach(b => b.addEventListener('click', () => {
      if (!confirm('حذف هذه المدينة من القائمة؟')) return;
      const cid = b.dataset.delCity;
      runAction('city_delete', { cityId: cid }, 'تم حذف المدينة ✓', {
        triggerEl: b,
        optimisticFn: () => { state.cities = state.cities.filter(x => x.id !== cid); }
      });
    }));
    root.querySelectorAll('[data-z-tog]').forEach(inp => inp.addEventListener('change', () => {
      const zid = inp.dataset.zid, field = inp.dataset.zTog, val = inp.checked;
      runAction('zone_toggle', { zoneId: zid, [field]: val }, 'تم تحديث المنطقة وتطبيق المناديب ✓', {
        triggerEl: inp,
        fullRefresh: false,
        optimisticFn: () => { const z = state.zones.find(x => x.id === zid); if (z) z[field] = val; zonesMap?.refresh(state); }
      });
    }));
    root.querySelectorAll('[data-focus-zone]').forEach(btn => btn.addEventListener('click', () => {
      const z = state.zones.find(x => x.id === btn.dataset.focusZone);
      if (z) { zonesMap?.focusZone(z); document.getElementById('zones-studio-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }));
    root.querySelectorAll('[data-edit-zone]').forEach(btn => btn.addEventListener('click', () => {
      const z = state.zones.find(x => x.id === btn.dataset.editZone);
      if (!z) return;
      editingZoneId = z.id;
      drawPanel.hidden = false;
      document.getElementById('zd-name').value = z.name_ar || '';
      document.getElementById('zd-notes').value = z.notes_ar || '';
      document.getElementById('zd-color').value = z.color || '#673B91';
      if (z.city_id) document.getElementById('zd-city-select').value = z.city_id;
      if (Array.isArray(z.polygon) && z.polygon.length >= 3) zonesMap?.setDraftPolygon(z.polygon);
      else zonesMap?.startDrawing();
      drawPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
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
  // 2C. SEPARATE SUPPORT STUDIOS (Driver Support & Restaurant Support)
  // - Large spacious chat, bidirectional typing indicator, voice notes, 1-tap call
  // ============================================================================
  function stopSupportVoiceRecording() {
    if (supportRecTimer) { clearInterval(supportRecTimer); supportRecTimer = null; }
    if (supportMediaRecorder && supportMediaRecorder.state !== 'inactive') {
      try { supportMediaRecorder.stop(); } catch (_) {}
    }
    if (supportMediaStream) {
      supportMediaStream.getTracks().forEach(t => t.stop());
      supportMediaStream = null;
    }
    supportMediaRecorder = null;
  }

  function stopSupportPolling() {
    if (supportPollTimer) { clearInterval(supportPollTimer); supportPollTimer = null; }
    if (supportTypingIdleTimer) { clearTimeout(supportTypingIdleTimer); supportTypingIdleTimer = null; }
  }

  function formatSecClock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function formatMsgClock(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
    } catch (_) { return ''; }
  }

  function renderSupportMessagesHtml(msgs, isRest) {
    if (!msgs || !msgs.length) {
      return `<div class="empty-card" style="margin:auto;"><strong>ابدأ المحادثة الآن</strong><small>اكتب رسالتك أو اضغط زر المايك لإرسال رسالة صوتية مباشرة.</small></div>`;
    }
    return msgs.map(m => {
      const incoming = m.sender_role === 'driver' || m.sender_role === 'restaurant';
      const isAudio = m.message_type === 'audio' || Boolean(m.audio_storage_path) || Boolean(m.audio_signed_url);
      const isImage = m.message_type === 'image' || Boolean(m.image_storage_path) || Boolean(m.image_signed_url);
      let bodyHtml = '';
      if (isAudio) {
        bodyHtml = `<div class="support-audio-label">رسالة صوتية ${m.audio_duration_sec ? `(${formatSecClock(m.audio_duration_sec)})` : ''}</div>
           ${m.audio_signed_url
             ? `<audio controls preload="metadata" class="support-audio-player" src="${esc(m.audio_signed_url)}"></audio>`
             : `<small style="opacity:0.85;">جاري تجهيز الملف الصوتي...</small>`}`;
      } else if (isImage) {
        const caption = m.message_text && m.message_text !== 'صورة مرسلة من الكاميرا' ? `<div style="margin-top:6px;">${esc(m.message_text)}</div>` : '';
        bodyHtml = m.image_signed_url
          ? `<img src="${esc(m.image_signed_url)}" alt="صورة من الكاميرا" loading="lazy"
                 data-zoom-url="${esc(m.image_signed_url)}" data-zoom-label="صورة دعم فني من الكاميرا"
                 style="max-width:240px;max-height:240px;border-radius:12px;cursor:zoom-in;display:block;object-fit:cover;border:1px solid rgba(255,255,255,0.22);">${caption}`
          : `<small style="opacity:0.85;">جاري تجهيز الصورة...</small>${caption}`;
      } else {
        bodyHtml = `<div>${esc(m.message_text || '')}</div>`;
      }
      return `
        <div class="support-msg-row ${incoming ? 'incoming' : 'outgoing'}">
          <div class="support-msg-bubble">${bodyHtml}</div>
          <span class="support-msg-time">${incoming ? (isRest ? 'المطعم' : 'المندوب') : 'دعم سِكّة'} • ${formatMsgClock(m.created_at)}</span>
        </div>`;
    }).join('');
  }

  function renderSupportStudioView(root, participantType) {
    stopSupportPolling();
    const isRest = participantType === 'restaurant';
    const selKey = isRest ? 'restaurantSupportTicketId' : 'driverSupportTicketId';
    const filterKey = isRest ? 'restaurantSupportFilter' : 'driverSupportFilter';
    const statusFilter = subTab[filterKey] || 'ALL';
    const allForRole = (state.supportTickets || []).filter(t =>
      isRest ? (t.participant_type === 'restaurant' || (!t.driver_id && !!t.restaurant_id))
             : (t.participant_type !== 'restaurant' && (!!t.driver_id || !t.restaurant_id))
    );
    const filtered = allForRole.filter(t => {
      if (statusFilter === 'OPEN' && (t.status === 'resolved' || t.status === 'closed')) return false;
      if (statusFilter === 'RESOLVED' && t.status !== 'resolved' && t.status !== 'closed') return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${t.participant_name} ${t.participant_phone} ${t.subject}`.toLowerCase().includes(q);
      }
      return true;
    }).sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));

    let activeId = subTab[selKey];
    if (activeId && !allForRole.some(x => x.id === activeId)) activeId = null;
    if (!activeId && filtered.length > 0 && window.innerWidth > 900) activeId = filtered[0].id;
    subTab[selKey] = activeId;
    const activeTicket = allForRole.find(x => x.id === activeId) || null;
    const isTypingPeer = activeTicket ? (isRest ? activeTicket.restaurant_is_typing : activeTicket.driver_is_typing) : false;

    const quickReplies = isRest
      ? ['أهلاً بك، جاري مراجعة الطلب فوراً.', 'تم تعيين مندوب والتوجه للفرع الآن.', 'برجاء تأكيد جاهزية الطلب.', 'هل يوجد أي ملاحظات على الفاتورة؟', 'تم حل المشكلة، تحت أمركم دائماً.']
      : ['أهلاً بك، بنراجع موقعك وطلبك حالياً.', 'توجّه للفرع واستلم الطلب وصوّر الإثبات.', 'جارٍ التواصل مع المطعم والعميل فوراً.', 'تمام، تم تسجيل الملاحظة في النظام.', 'يعطيك العافية، بالتوفيق في التوصيل.'];

    const renderThreadListHtml = (list) => {
      if (!list.length) return `<div class="empty-card" style="padding:1.2rem;margin:0.5rem;"><strong>لا توجد محادثات</strong><small>${isRest ? 'أي مطعم يراسل الدعم من تطبيق سِكّة فود سيظهر هنا فوراً.' : 'أي مندوب يراسل الدعم من تطبيق سِكّة توصيل سيظهر هنا فوراً.'}</small></div>`;
      return list.map(t => {
        const msgs = t.messages || [];
        const last = msgs[msgs.length - 1];
        const typing = isRest ? t.restaurant_is_typing : t.driver_is_typing;
        const preview = typing
          ? 'يكتب الآن...'
          : last
            ? ((last.message_type === 'audio' || last.audio_storage_path) ? 'رسالة صوتية' : String(last.message_text || '').slice(0, 46))
            : (t.subject || 'محادثة جديدة');
        const avUrl = isRest ? (t.restaurant_logo_url || t.restaurant_storefront_url) : (t.driver_avatar_url || t.participant_avatar_url);
        const avHtml = isRest ? restLogoHtml(avUrl, t.participant_name) : driverAvatarHtml(avUrl, t.participant_name, 'md');
        return `
          <button type="button" class="support-thread-item ${t.id === activeId ? 'active' : ''}" data-sel-ticket="${esc(t.id)}">
            ${avHtml}
            <div class="support-thread-meta">
              <div class="support-thread-top">
                <strong>${esc(t.participant_name || (isRest ? 'مطعم' : 'مندوب'))}</strong>
                <small style="font-size:0.68rem;color:var(--text-muted);">${fmtTime(t.updated_at)}</small>
              </div>
              <div class="support-thread-preview" style="${typing ? 'color:var(--primary);font-weight:800;' : ''}">${esc(preview)}</div>
            </div>
            ${Number(t.unread_count || 0) > 0 ? `<span class="support-unread-pill">${t.unread_count}</span>` : ''}
          </button>`;
      }).join('');
    };

    const phone = activeTicket?.participant_phone || '';
    const activeAvUrl = activeTicket ? (isRest ? (activeTicket.restaurant_logo_url || activeTicket.restaurant_storefront_url) : (activeTicket.driver_avatar_url || activeTicket.participant_avatar_url)) : '';

    root.innerHTML = `
      <div class="support-studio ${activeTicket ? 'thread-open' : ''}" id="support-studio-root">
        <aside class="support-list-pane">
          <div class="support-list-head">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;">
              <strong style="font-size:0.94rem;">${isRest ? 'محادثات المطاعم' : 'محادثات المناديب'} (${allForRole.length})</strong>
              <div style="display:flex;gap:0.3rem;align-items:center;">
                <button type="button" class="btn btn-xs btn-primary" id="sup-new-chat-btn">+ محادثة جديدة</button>
                <button type="button" class="btn btn-xs btn-outline" id="sup-refresh-btn" title="تحديث">↻</button>
              </div>
            </div>
            <input type="search" class="input" id="sup-search-input" value="${esc(searchText)}" placeholder="بحث بالاسم أو الهاتف...">
            <div class="subtabs-bar" style="gap:0.28rem;">
              <button type="button" class="subtab-pill ${statusFilter === 'ALL' ? 'active' : ''}" data-sf="ALL">الكل</button>
              <button type="button" class="subtab-pill ${statusFilter === 'OPEN' ? 'active' : ''}" data-sf="OPEN">مفتوحة</button>
              <button type="button" class="subtab-pill ${statusFilter === 'RESOLVED' ? 'active' : ''}" data-sf="RESOLVED">محلولة</button>
            </div>
          </div>
          <div class="support-threads-scroll" id="sup-threads-list">${renderThreadListHtml(filtered)}</div>
        </aside>

        <section class="support-chat-pane">
          ${!activeTicket
            ? `<div class="empty-card" style="margin:auto;border:0;"><strong>اختر محادثة أو ابدأ محادثة جديدة</strong><small>${isRest ? 'اضغط «+ محادثة جديدة» لاختيار أي مطعم أو سوبر ماركت وبدء الشات معه فوراً، أو اختر محادثة قائمة.' : 'اضغط «+ محادثة جديدة» لاختيار أي مندوب وبدء الشات معه فوراً، أو اختر محادثة قائمة.'}</small></div>`
            : `
              <header class="support-chat-header">
                <div style="display:flex;align-items:center;gap:0.65rem;min-inline-size:0;">
                  <button type="button" class="btn-icon dash-mobile-only" id="sup-back-btn" aria-label="العودة للقائمة">→</button>
                  ${isRest
                    ? restMediaPairHtml(activeTicket.restaurant_logo_url, activeTicket.restaurant_storefront_url, activeTicket.participant_name)
                    : driverAvatarHtml(activeAvUrl, activeTicket.participant_name, 'lg', activeTicket.participant_name)}
                  <div style="min-inline-size:0;">
                    <strong style="display:block;font-size:0.98rem;">${esc(activeTicket.participant_name || (isRest ? 'مطعم' : 'مندوب'))}</strong>
                    <small id="sup-header-status" style="color:${isTypingPeer ? 'var(--primary)' : 'var(--text-muted)'};font-weight:${isTypingPeer ? '800' : '600'};">
                      ${isTypingPeer ? (isRest ? 'المطعم يكتب الآن...' : 'المندوب يكتب الآن...') : esc(activeTicket.subject || 'محادثة دعم مباشر')}
                    </small>
                  </div>
                </div>
                <div style="display:flex;align-items:center;gap:0.42rem;flex-wrap:wrap;">
                  ${phone
                    ? `<a href="tel:${esc(phone)}" class="support-call-btn" dir="ltr"><span>اتصال:</span><span>${esc(phone)}</span></a>`
                    : `<span class="badge badge-muted">لا يوجد رقم مسجّل</span>`}
                  <button type="button" class="btn btn-xs btn-outline" id="sup-toggle-status">${activeTicket.status === 'resolved' ? 'إعادة فتح' : 'إغلاق التذكرة'}</button>
                  <button type="button" class="btn btn-xs btn-danger" id="sup-del-ticket">حذف</button>
                </div>
              </header>

              <div class="support-messages-stage" id="sup-messages-stage">
                ${renderSupportMessagesHtml(activeTicket.messages || [], isRest)}
                <div class="typing-indicator-pill" id="sup-typing-pill" ${isTypingPeer ? '' : 'hidden'}>
                  <span>${isRest ? 'المطعم يكتب الآن' : 'المندوب يكتب الآن'}</span>
                  <span class="typing-dots"><span></span><span></span><span></span></span>
                </div>
              </div>

              <div class="support-quick-replies">
                ${quickReplies.map(txt => `<button type="button" class="quick-reply-chip" data-qr="${esc(txt)}">${esc(txt)}</button>`).join('')}
              </div>

              <form class="support-composer" id="sup-composer-form">
                <input type="file" id="sup-img-input" accept="image/*" hidden>
                <div class="voice-preview-bar" id="sup-voice-bar" hidden>
                  <div id="sup-voice-status" class="voice-rec-timer"></div>
                  <audio id="sup-voice-audio" controls hidden style="max-inline-size:210px;block-size:34px;"></audio>
                  <div style="display:flex;gap:0.35rem;">
                    <button type="button" class="btn btn-xs btn-danger" id="sup-voice-discard">إلغاء</button>
                    <button type="button" class="btn btn-xs btn-success" id="sup-voice-send" hidden>إرسال الصوت ✓</button>
                  </div>
                </div>
                <div class="support-composer-row">
                  <button type="button" class="voice-rec-btn" id="sup-mic-btn" title="تسجيل رسالة صوتية" aria-label="تسجيل رسالة صوتية">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                  </button>
                  <button type="button" class="support-attach-btn" id="sup-img-btn" title="إرسال صورة" aria-label="إرسال صورة">📷</button>
                  <textarea class="input" id="sup-msg-input" rows="2" placeholder="${isRest ? 'اكتب ردك للمطعم هنا... (اضغط إرسال أو Enter)' : 'اكتب ردك للمندوب هنا... (اضغط إرسال أو Enter)'}"></textarea>
                  <button type="submit" class="btn btn-primary" id="sup-send-btn" style="block-size:46px;padding-inline:1.15rem;">إرسال</button>
                </div>
              </form>
            `}
        </section>
      </div>`;

    bindZoomableMedia(root);
    const stage = document.getElementById('sup-messages-stage');
    if (stage) stage.scrollTop = stage.scrollHeight;

    root.querySelector('#sup-new-chat-btn')?.addEventListener('click', () => {
      const items = isRest
        ? state.restaurants.map(r => ({ id: r.id, name: r.name_ar || 'مطعم', sub: r.contact_phone || r.category_ar || '' }))
        : state.drivers.map(d => ({ id: d.id, name: d.full_name || 'مندوب', sub: `${d.phone || ''} ${d.driver_code ? '• #' + d.driver_code : ''}` }));
      document.getElementById('dm-title').textContent = isRest ? 'بدء محادثة دعم مع مطعم / شريك' : 'بدء محادثة دعم مع مندوب';
      document.getElementById('dm-body').innerHTML = `
        <div style="display:grid;gap:0.65rem;">
          <input type="search" class="input" id="sup-picker-q" placeholder="ابحث بالاسم أو الهاتف أو الكود...">
          <div id="sup-picker-list" style="display:grid;gap:0.4rem;max-block-size:55vh;overflow-y:auto;"></div>
        </div>`;
      const renderPickerRows = (qStr = '') => {
        const q = qStr.trim().toLowerCase();
        const list = items.filter(it => !q || `${it.name} ${it.sub}`.toLowerCase().includes(q));
        const listEl = document.getElementById('sup-picker-list');
        if (!listEl) return;
        listEl.innerHTML = list.length === 0
          ? `<div class="empty-card"><strong>لا توجد نتائج مطابقة</strong></div>`
          : list.map(it => `
              <button type="button" class="support-thread-item" data-pick-part="${esc(it.id)}">
                <div class="support-thread-meta">
                  <strong>${esc(it.name)}</strong>
                  <small dir="ltr">${esc(it.sub)}</small>
                </div>
                <span class="badge badge-purple">فتح الشات ←</span>
              </button>`).join('');
        listEl.querySelectorAll('[data-pick-part]').forEach(pBtn => pBtn.addEventListener('click', async () => {
          const pid = pBtn.dataset.pickPart;
          document.getElementById('detail-modal').close();
          await openOrCreateSupportChat(participantType, pid, pBtn);
        }));
      };
      renderPickerRows('');
      document.getElementById('sup-picker-q')?.addEventListener('input', (e) => renderPickerRows(e.target.value));
      document.getElementById('detail-modal').showModal();
    });
    root.querySelector('#sup-refresh-btn')?.addEventListener('click', () => loadLiveBootstrap());
    root.querySelector('#sup-search-input')?.addEventListener('input', (e) => { searchText = e.target.value; renderSupportStudioView(root, participantType); });
    root.querySelectorAll('[data-sf]').forEach(b => b.addEventListener('click', () => { subTab[filterKey] = b.dataset.sf; renderSupportStudioView(root, participantType); }));
    root.querySelectorAll('[data-sel-ticket]').forEach(b => b.addEventListener('click', () => {
      stopSupportVoiceRecording();
      supportRecBlob = null;
      subTab[selKey] = b.dataset.selTicket;
      renderSupportStudioView(root, participantType);
    }));
    root.querySelector('#sup-back-btn')?.addEventListener('click', () => {
      stopSupportVoiceRecording();
      subTab[selKey] = null;
      document.getElementById('support-studio-root')?.classList.remove('thread-open');
    });

    if (activeTicket) {
      const tid = activeTicket.id;
      const msgInput = document.getElementById('sup-msg-input');
      let lastTypingSent = 0;

      const emitTyping = (flag) => {
        window.SekkaApi.adminCall('support_typing', { ticketId: tid, isTyping: flag }).catch(() => {});
      };

      msgInput?.addEventListener('input', () => {
        const now = Date.now();
        if (now - lastTypingSent > 2400 && msgInput.value.trim()) {
          lastTypingSent = now;
          emitTyping(true);
        }
        if (supportTypingIdleTimer) clearTimeout(supportTypingIdleTimer);
        supportTypingIdleTimer = setTimeout(() => emitTyping(false), 3000);
      });

      msgInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          document.getElementById('sup-composer-form')?.requestSubmit();
        }
      });

      root.querySelectorAll('[data-qr]').forEach(chip => chip.addEventListener('click', () => {
        if (msgInput) { msgInput.value = chip.dataset.qr; msgInput.focus(); emitTyping(true); }
      }));

      document.getElementById('sup-composer-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = msgInput?.value.trim() || '';
        if (!text) return;
        const btn = document.getElementById('sup-send-btn');
        msgInput.value = '';
        emitTyping(false);
        await runAction('support_reply', { ticketId: tid, message_text: text, message_type: 'text' }, 'تم إرسال الرد فوراً ✓', {
          triggerEl: btn,
          fullRefresh: false,
          optimisticFn: (res) => {
            const t = state.supportTickets.find(x => x.id === tid);
            if (t) {
              t.messages = t.messages || [];
              t.messages.push(res.message || { sender_role: 'support', message_text: text, message_type: 'text', created_at: new Date().toISOString() });
              t.updated_at = new Date().toISOString();
            }
            if (stage) {
              const pill = document.getElementById('sup-typing-pill');
              stage.innerHTML = renderSupportMessagesHtml(t?.messages || [], isRest);
              if (pill) stage.appendChild(pill);
              stage.scrollTop = stage.scrollHeight;
            }
          }
        });
      });

      const imgBtn = document.getElementById('sup-img-btn');
      const imgInput = document.getElementById('sup-img-input');
      imgBtn?.addEventListener('click', () => imgInput?.click());
      imgInput?.addEventListener('change', async () => {
        const file = imgInput.files?.[0];
        imgInput.value = '';
        if (!file) return;
        imgBtn.disabled = true;
        try {
          const uploaded = await window.SekkaApi.uploadSupportImage(tid, file);
          await runAction('support_reply', {
            ticketId: tid,
            message_type: 'image',
            message_text: 'صورة مرفقة من الدعم',
            image_storage_path: uploaded.path
          }, 'تم إرسال الصورة في المحادثة ✓', {
            fullRefresh: false,
            optimisticFn: (res) => {
              const t = state.supportTickets.find(x => x.id === tid);
              if (t && res.message) {
                t.messages = t.messages || [];
                t.messages.push(res.message);
                t.updated_at = new Date().toISOString();
                if (stage) {
                  const pill = document.getElementById('sup-typing-pill');
                  stage.innerHTML = renderSupportMessagesHtml(t.messages, isRest);
                  if (pill) stage.appendChild(pill);
                  bindZoomableMedia(stage);
                  stage.scrollTop = stage.scrollHeight;
                }
              }
            }
          });
        } catch (err) {
          toast('تعذر إرسال الصورة: ' + err.message, 'error');
        } finally {
          imgBtn.disabled = false;
        }
      });

      // Voice Notes Recorder (MediaRecorder -> support-audio bucket)
      const micBtn = document.getElementById('sup-mic-btn');
      const voiceBar = document.getElementById('sup-voice-bar');
      const voiceStatus = document.getElementById('sup-voice-status');
      const voiceAudio = document.getElementById('sup-voice-audio');
      const voiceSend = document.getElementById('sup-voice-send');
      const voiceDiscard = document.getElementById('sup-voice-discard');

      const resetVoiceUi = () => {
        stopSupportVoiceRecording();
        supportRecBlob = null;
        supportRecSec = 0;
        micBtn?.classList.remove('recording');
        if (voiceBar) voiceBar.hidden = true;
        if (voiceAudio) { voiceAudio.hidden = true; voiceAudio.src = ''; }
        if (voiceSend) voiceSend.hidden = true;
      };

      voiceDiscard?.addEventListener('click', resetVoiceUi);

      micBtn?.addEventListener('click', async () => {
        if (supportMediaRecorder && supportMediaRecorder.state === 'recording') {
          supportMediaRecorder.stop();
          return;
        }
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          return toast('متصفحك الحالي لا يدعم التسجيل الصوتي المباشر.', 'orange');
        }
        try {
          supportMediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg', 'audio/mp4'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
          supportMediaRecorder = preferred ? new MediaRecorder(supportMediaStream, { mimeType: preferred }) : new MediaRecorder(supportMediaStream);
          supportRecMime = supportMediaRecorder.mimeType || preferred || 'audio/webm';
          supportRecChunks = [];
          supportRecSec = 0;
          supportMediaRecorder.ondataavailable = (ev) => { if (ev.data?.size > 0) supportRecChunks.push(ev.data); };
          supportMediaRecorder.onstop = () => {
            if (supportRecTimer) { clearInterval(supportRecTimer); supportRecTimer = null; }
            if (supportMediaStream) { supportMediaStream.getTracks().forEach(t => t.stop()); supportMediaStream = null; }
            micBtn.classList.remove('recording');
            if (supportRecChunks.length) {
              supportRecBlob = new Blob(supportRecChunks, { type: supportRecMime });
              const objUrl = URL.createObjectURL(supportRecBlob);
              voiceAudio.src = objUrl;
              voiceAudio.hidden = false;
              voiceSend.hidden = false;
              voiceStatus.textContent = `تسجيل جاهز (${formatSecClock(supportRecSec)})`;
            }
          };
          supportMediaRecorder.start();
          micBtn.classList.add('recording');
          voiceBar.hidden = false;
          voiceAudio.hidden = true;
          voiceSend.hidden = true;
          voiceStatus.textContent = '● جاري التسجيل... 00:00 (اضغط المايك للإيقاف)';
          supportRecTimer = setInterval(() => {
            supportRecSec += 1;
            voiceStatus.textContent = `● جاري التسجيل... ${formatSecClock(supportRecSec)} (اضغط المايك للإيقاف)`;
            if (supportRecSec >= 120 && supportMediaRecorder?.state === 'recording') supportMediaRecorder.stop();
          }, 1000);
        } catch (err) {
          toast('اسمح للمتصفح باستخدام الميكروفون لتسجيل رسالة صوتية.', 'orange');
        }
      });

      voiceSend?.addEventListener('click', async () => {
        if (!supportRecBlob) return;
        voiceSend.disabled = true;
        voiceSend.textContent = 'جاري الرفع...';
        try {
          const uploaded = await window.SekkaApi.uploadSupportAudio(tid, supportRecBlob, supportRecMime, supportRecSec);
          const ok = await runAction('support_reply', {
            ticketId: tid,
            message_type: 'audio',
            message_text: 'رسالة صوتية',
            audio_storage_path: uploaded.path,
            audio_mime_type: uploaded.mimeType,
            audio_duration_sec: uploaded.durationSec
          }, 'تم إرسال الرسالة الصوتية فوراً ✓', {
            fullRefresh: false,
            optimisticFn: (res) => {
              const t = state.supportTickets.find(x => x.id === tid);
              if (t && res.message) {
                t.messages = t.messages || [];
                t.messages.push(res.message);
                t.updated_at = new Date().toISOString();
                if (stage) {
                  const pill = document.getElementById('sup-typing-pill');
                  stage.innerHTML = renderSupportMessagesHtml(t.messages, isRest);
                  if (pill) stage.appendChild(pill);
                  stage.scrollTop = stage.scrollHeight;
                }
              }
            }
          });
          if (ok) resetVoiceUi();
        } catch (err) {
          toast('تعذر رفع الرسالة الصوتية: ' + err.message, 'error');
        } finally {
          voiceSend.disabled = false;
          voiceSend.textContent = 'إرسال الصوت ✓';
        }
      });

      document.getElementById('sup-toggle-status')?.addEventListener('click', () => {
        const nextSt = activeTicket.status === 'resolved' ? 'open' : 'resolved';
        runAction('support_status', { ticketId: tid, status: nextSt }, nextSt === 'resolved' ? 'تم إغلاق التذكرة ✓' : 'تمت إعادة فتح التذكرة ✓', {
          optimisticFn: () => { activeTicket.status = nextSt; }
        });
      });

      document.getElementById('sup-del-ticket')?.addEventListener('click', () => {
        if (!confirm('حذف المحادثة بالكامل مع جميع رسائلها وتسجيلاتها؟')) return;
        runAction('support_delete', { ticketId: tid }, 'تم حذف المحادثة ✓', {
          optimisticFn: () => {
            state.supportTickets = state.supportTickets.filter(x => x.id !== tid);
            subTab[selKey] = null;
          }
        });
      });

      // Live Poll every 2.5s for new messages & real-time typing status without wiping input!
      const pollSupportOnce = async () => {
        if (document.hidden || (currentView !== 'driver-support' && currentView !== 'restaurant-support')) return;
        try {
          const res = await window.SekkaApi.adminCall('support_poll', { ticketId: tid, markRead: true });
          if (Array.isArray(res.tickets)) state.supportTickets = res.tickets;
          const freshTicket = state.supportTickets.find(x => x.id === tid);
          if (freshTicket && Array.isArray(res.messages)) {
            const prevLen = (freshTicket.messages || []).length;
            const prevSig = `${prevLen}_${freshTicket.messages?.[prevLen - 1]?.id || ''}`;
            const nextLen = res.messages.length;
            const nextSig = `${nextLen}_${res.messages[nextLen - 1]?.id || ''}`;
            freshTicket.messages = res.messages;
            const typ = isRest ? freshTicket.restaurant_is_typing : freshTicket.driver_is_typing;
            const pill = document.getElementById('sup-typing-pill');
            const hStat = document.getElementById('sup-header-status');
            if (pill) pill.hidden = !typ;
            if (hStat) {
              hStat.textContent = typ ? (isRest ? 'المطعم يكتب الآن...' : 'المندوب يكتب الآن...') : (freshTicket.subject || 'محادثة دعم مباشر');
              hStat.style.color = typ ? 'var(--primary)' : 'var(--text-muted)';
              hStat.style.fontWeight = typ ? '800' : '600';
            }
            if (stage && prevSig !== nextSig) {
              const nearBottom = stage.scrollHeight - stage.scrollTop - stage.clientHeight < 120;
              const pillEl = document.getElementById('sup-typing-pill');
              stage.innerHTML = renderSupportMessagesHtml(res.messages, isRest);
              if (pillEl) stage.appendChild(pillEl);
              bindZoomableMedia(stage);
              if (nearBottom) stage.scrollTop = stage.scrollHeight;
            }
          }
          const tList = document.getElementById('sup-threads-list');
          if (tList) {
            const updatedRoleList = state.supportTickets.filter(t =>
              isRest ? (t.participant_type === 'restaurant' || (!t.driver_id && !!t.restaurant_id))
                     : (t.participant_type !== 'restaurant' && (!!t.driver_id || !t.restaurant_id))
            ).sort((a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0));
            tList.innerHTML = renderThreadListHtml(updatedRoleList);
            tList.querySelectorAll('[data-sel-ticket]').forEach(b => b.addEventListener('click', () => {
              stopSupportVoiceRecording();
              supportRecBlob = null;
              subTab[selKey] = b.dataset.selTicket;
              renderSupportStudioView(root, participantType);
            }));
          }
          updateBadges();
        } catch (_) {}
      };
      supportPollTimer = setInterval(pollSupportOnce, 2500);
    }
  }

  // فتح أو إنشاء تذكرة شات دعم مباشر لأي شريك أو مندوب فوراً
  async function openOrCreateSupportChat(participantType, participantId, triggerEl = null) {
    const isRest = participantType === 'restaurant';
    const selKey = isRest ? 'restaurantSupportTicketId' : 'driverSupportTicketId';
    const viewName = isRest ? 'restaurant-support' : 'driver-support';
    const existing = state.supportTickets.find(t =>
      isRest ? t.restaurant_id === participantId : t.driver_id === participantId
    );
    if (existing) {
      subTab[selKey] = existing.id;
      navigateView(viewName);
      return;
    }
    const res = await runAction(
      'support_get_or_create_ticket',
      { participantType, participantId },
      null,
      { triggerEl, fullRefresh: false }
    );
    if (res?.ticket) {
      state.supportTickets.unshift(res.ticket);
      subTab[selKey] = res.ticket.id;
      navigateView(viewName);
    }
  }

  // ============================================================================
  // 3. COURIERS, REAL DOCUMENTS & CHANGE REQUESTS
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
    const drvSupportUnread = state.supportTickets.filter(t => t.participant_type !== 'restaurant' && t.status !== 'closed' && t.status !== 'resolved').length;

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
        <button type="button" class="subtab-pill" id="jump-driver-support-btn">فتح شات دعم المناديب ↗ <span class="subtab-count">${drvSupportUnread}</span></button>
      </div>
      <input type="search" class="input" id="couriers-mobile-search" value="${esc(searchText)}" placeholder="ابحث بالاسم أو الهاتف أو كود المندوب...">
      ${bodyHtml}`;

    root.querySelectorAll('[data-ct]').forEach(b => b.addEventListener('click', () => { subTab.couriers = b.dataset.ct; renderCouriersView(root); }));
    root.querySelector('#jump-driver-support-btn')?.addEventListener('click', () => navigateView('driver-support'));
    root.querySelector('#couriers-mobile-search')?.addEventListener('input', (e) => { searchText = e.target.value; renderCouriersView(root); });

    bindZoomableMedia(root);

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
          const deleteAuth = confirm('هل تريد أيضاً حذف حساب الدخول والبريد الإلكتروني بالكامل من التطبيق حتى لا يتمكن من الدخول نهائياً؟');
          await runAction('driver_delete', { driverId: drvId, delete_auth_user: deleteAuth }, 'تم حذف المندوب وجميع بياناته نهائياً ✓', {
            triggerEl: btn,
            optimisticFn: () => {
              state.drivers = state.drivers.filter(x => x.id !== drvId);
              if (deleteAuth) state.authUsers = state.authUsers.filter(u => u.id !== drvId);
            }
          });
        } else if (act === 'edit') {
          openDriverEditModal(drvId);
        } else if (act === 'chat') {
          await openOrCreateSupportChat('driver', drvId, btn);
        } else if (act === 'ban') {
          const note = prompt('سبب الحظر الكامل وإغلاق الحساب على التطبيق (سيظهر للمندوب):', 'تم حظر حسابك وإيقافه من قِبل الإدارة.');
          if (note === null) return;
          await runAction('driver_review', { driverId: drvId, status: 'suspended', note, ban_auth_user: true }, 'تم حظر المندوب وإغلاق حسابه فوراً ✓', {
            triggerEl: btn,
            optimisticFn: () => {
              if (!drv) return;
              drv.account_status = 'suspended';
              drv.availability_status = 'offline';
              drv.is_banned = true;
            }
          });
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
  }

  function renderDriverCardHtml(d) {
    const docs = d.documents || [];
    const photoUrl = d.personal_photo_url || d.avatar_url || '';
    const avatar = driverAvatarHtml(photoUrl, d.full_name, 'lg', `الصورة الشخصية — ${d.full_name || 'مندوب'}`);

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
            ${d.is_banned ? `<span class="badge badge-red">محظور نهائياً</span>` : ''}
            ${statusBadge(d.account_status)}
            ${availBadge(d.availability_status)}
          </div>
        </div>

        <div class="entity-info-chips">
          ${d.phone ? `<a class="info-chip" href="tel:${esc(d.phone)}" dir="ltr" style="color:#15803D;font-weight:800;">اتصال: ${esc(d.phone)}</a>` : ''}
          ${d.email ? `<span class="info-chip" dir="ltr">${esc(d.email)}</span>` : ''}
          ${d.vehicle_type ? `<span class="info-chip">${esc(d.vehicle_type)} ${esc(d.vehicle_model || '')}</span>` : '<span class="info-chip">لم تُحدد مركبة</span>'}
          ${d.vehicle_plate_number ? `<span class="info-chip">لوحة: ${esc(d.vehicle_plate_number)}</span>` : ''}
          <span class="info-chip">تسجيل: ${fmtTime(d.created_at)}</span>
        </div>

        ${d.latest_request?.administrator_notes_ar ? `<div style="font-size:0.78rem;color:var(--brand-orange-dark);background:var(--orange-soft);padding:0.45rem 0.65rem;border-radius:var(--radius-sm);">ملاحظة سابقة: ${esc(d.latest_request.administrator_notes_ar)}</div>` : ''}

        ${docsHtml}

        <div class="entity-actions">
          ${(d.account_status !== 'approved' || d.is_banned) ? `<button type="button" class="btn btn-sm btn-success" data-drv-action="${esc(d.id)}::approved">${d.is_banned ? 'فك الحظر وإعادة التفعيل ✓' : 'اعتماد وتفعيل ✓'}</button>` : ''}
          ${d.account_status === 'pending' ? `<button type="button" class="btn btn-sm btn-orange" data-drv-action="${esc(d.id)}::needs_correction">طلب تعديل</button>` : ''}
          <button type="button" class="btn btn-sm btn-outline" data-drv-action="${esc(d.id)}::chat">شات الدعم</button>
          ${d.account_status !== 'suspended' ? `<button type="button" class="btn btn-sm btn-outline" data-drv-action="${esc(d.id)}::suspended">إيقاف</button>` : ''}
          ${!d.is_banned ? `<button type="button" class="btn btn-sm btn-orange" data-drv-action="${esc(d.id)}::ban">حظر الحساب</button>` : ''}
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
              <option value="online" ${d.availability_status === 'online' ? 'selected' : ''}>متاح الآن</option>
              <option value="busy" ${d.availability_status === 'busy' ? 'selected' : ''}>في توصيل</option>
              <option value="offline" ${d.availability_status === 'offline' ? 'selected' : ''}>غير متصل</option>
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

  // ============================================================================
  // 4. PARTNERS (RESTAURANTS + SUPERMARKETS + LOGO & STOREFRONT + BRANCHES)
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
        <button type="button" class="subtab-pill ${tab === 'web' ? 'active' : ''}" data-pt="web">طلبات الموقع <span class="subtab-count">${webPartnerApps.length}</span></button>
        <button type="button" class="subtab-pill" id="jump-rest-support-btn">فتح شات دعم المطاعم ↗ <span class="subtab-count">${openRestTickets}</span></button>
      </div>
      <input type="search" class="input" id="partners-mobile-search" value="${esc(searchText)}" placeholder="ابحث باسم المطعم أو السوبر ماركت أو الهاتف...">
      ${tab === 'web'
        ? (webPartnerApps.length === 0
            ? `<div class="empty-card"><strong>لا توجد طلبات انضمام شركاء من الموقع حالياً</strong></div>`
            : `<div class="entity-grid">${webPartnerApps.map(renderWebAppCardHtml).join('')}</div>`)
        : (list.length === 0
            ? `<div class="empty-card"><strong>لا يوجد شركاء مسجّلون في هذا القسم بعد</strong><small>أي مطعم أو سوبر ماركت يسجّل من تطبيق سِكّة مطاعم سيظهر هنا فوراً بكامل أوراقه وفروعه.</small></div>`
            : `<div class="entity-grid">${list.map(renderPartnerCardHtml).join('')}</div>`)}`;

    root.querySelectorAll('[data-pt]').forEach(b => b.addEventListener('click', () => { subTab.partners = b.dataset.pt; renderPartnersView(root); }));
    root.querySelector('#jump-rest-support-btn')?.addEventListener('click', () => navigateView('restaurant-support'));
    root.querySelector('#partners-mobile-search')?.addEventListener('input', (e) => { searchText = e.target.value; renderPartnersView(root); });

    bindZoomableMedia(root);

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
          const deleteAuth = confirm('هل تريد أيضاً حذف حساب الدخول والبريد الإلكتروني للمالك من النظام بالكامل؟');
          await runAction('restaurant_delete', { restaurantId: rid, delete_auth_user: deleteAuth }, 'تم حذف الشريك وجميع بياناته نهائياً ✓', {
            triggerEl: btn,
            optimisticFn: () => {
              state.restaurants = state.restaurants.filter(x => x.id !== rid);
              if (deleteAuth && r?.owner_user_id) state.authUsers = state.authUsers.filter(u => u.id !== r.owner_user_id);
            }
          });
        } else if (act === 'edit') {
          openPartnerEditModal(rid);
        } else if (act === 'add_branch') {
          openAddBranchModal(rid);
        } else if (act === 'chat') {
          await openOrCreateSupportChat('restaurant', rid, btn);
        } else if (act === 'BAN') {
          const note = prompt('اكتب سبب حظر المطعم وإيقاف حساب المالك فوراً:', 'تم حظر المطعم وإيقاف الحساب من قِبل الإدارة.');
          if (note === null) return;
          await runAction('restaurant_review', { restaurantId: rid, status: 'SUSPENDED', note, ban_auth_user: true }, 'تم حظر المطعم وإغلاق حساب المالك فوراً ✓', {
            triggerEl: btn,
            optimisticFn: () => { if (r) { r.verification_status = 'SUSPENDED'; r.is_active = false; r.is_banned = true; r.owner_is_banned = true; } }
          });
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
  }

  function renderPartnerCardHtml(r) {
    const docs = r.documents || [];
    const branches = r.branches || [];
    const notes = r.internal_notes || [];
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-title-row">
            ${restMediaPairHtml(r.logo_signed_url, r.storefront_signed_url, r.name_ar)}
            <div class="entity-meta">
              <strong>${esc(r.name_ar)}</strong>
              <small>${esc(r.category_ar || 'مطعم')} • المالك: ${esc(r.owner_full_name_ar || '—')}</small>
            </div>
          </div>
          <div style="display:flex;gap:0.25rem;flex-wrap:wrap;justify-content:flex-end;">
            ${(r.is_banned || r.owner_is_banned) ? `<span class="badge badge-red">الحساب محظور</span>` : ''}
            ${statusBadge(r.verification_status)}
          </div>
        </div>
        <div class="entity-info-chips">
          ${r.contact_phone ? `<a class="info-chip" href="tel:${esc(r.contact_phone)}" dir="ltr" style="color:#15803D;font-weight:800;">اتصال: ${esc(r.contact_phone)}</a>` : ''}
          ${(r.owner_email || r.email) ? `<span class="info-chip" dir="ltr">${esc(r.owner_email || r.email)}</span>` : ''}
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
          ${(r.verification_status !== 'APPROVED' || !r.is_active || r.is_banned) ? `<button type="button" class="btn btn-sm btn-success" data-rest-act="${esc(r.id)}::APPROVED">${r.is_banned ? 'فك الحظر وتفعيل المطعم ✓' : 'اعتماد وتفعيل ✓'}</button>` : ''}
          <button type="button" class="btn btn-sm btn-orange" data-rest-act="${esc(r.id)}::NEEDS_CORRECTION">طلب تعديل</button>
          <button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::chat">شات الدعم</button>
          ${r.verification_status !== 'SUSPENDED' ? `<button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::SUSPENDED">إيقاف</button>` : ''}
          ${!(r.is_banned || r.owner_is_banned) ? `<button type="button" class="btn btn-sm btn-orange" data-rest-act="${esc(r.id)}::BAN">حظر الحساب</button>` : ''}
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
          <h3 style="font-size:0.94rem;">حاسبة المسافة والكيلومترات والعمولات (متزامنة لحظياً مع تطبيق سِكّة فود)</h3>
          <div class="form-grid-2">
            <div class="field"><label>الحد الأدنى لأجرة التوصيل (ج.م — لا يقل عن 50)</label><input class="input num" type="number" min="50" step="1" id="ps-min-fee" value="${Number(ps.min_delivery_fee || 50)}"></div>
            <div class="field"><label>المسافة المشمولة في الحد الأدنى الـ 50 ج.م (كم)</label><input class="input num" type="number" min="0" step="0.5" id="ps-base-km" value="${Number(ps.base_distance_km ?? 3)}"></div>
            <div class="field"><label>سعر الكيلو الإضافي بعد الـ 50 ج.م (ج.م / كم)</label><input class="input num" type="number" min="0" step="0.5" id="ps-extra-km" value="${Number(ps.price_per_extra_km ?? 5)}"></div>
            <div class="field"><label>سياسة تحصيل الفواتير بين المطعم والمندوب</label>
              <select class="select" id="ps-inv-policy">
                <option value="PENDING_DECISION" ${ps.invoice_collection_policy === 'PENDING_DECISION' ? 'selected' : ''}>قيد القرار (افتراضي)</option>
                <option value="DRIVER_COLLECTS_FOR_RESTAURANT" ${ps.invoice_collection_policy === 'DRIVER_COLLECTS_FOR_RESTAURANT' ? 'selected' : ''}>المندوب يحصّل قيمة الفاتورة لصالح المطعم</option>
                <option value="RESTAURANT_SETTLED_DIRECTLY" ${ps.invoice_collection_policy === 'RESTAURANT_SETTLED_DIRECTLY' ? 'selected' : ''}>تسوية مباشرة مع المطعم</option>
              </select>
            </div>
            <div class="field"><label>عمولة المطعم % على الفاتورة (اختياري)</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-rest-comm" value="${ps.restaurant_commission_percent ?? ''}"></div>
            <div class="field"><label>عمولة المندوب % (اختياري)</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-drv-comm" value="${ps.driver_commission_percent ?? ''}"></div>
            <div class="field"><label>عمولة المندوب الثابتة على المطعم لكل أوردر موصّل أو ملغي (ج.م)</label><input class="input num" type="number" min="0" step="0.5" id="ps-courier-fee" value="${Number(ps.restaurant_courier_fee_egp ?? 5)}"></div>
          </div>
          <div id="ps-distance-preview" style="padding:0.8rem 0.95rem;border-radius:var(--radius-md);background:color-mix(in srgb,var(--primary) 8%,var(--surface-alt));border:1px solid color-mix(in srgb,var(--primary) 28%,var(--border));display:grid;gap:0.45rem;">
            <strong style="font-size:0.84rem;color:var(--primary);">معاينة فورية لحساب أجرة التوصيل عند تحديد نقطة العميل على الخريطة:</strong>
            <div id="ps-distance-samples" style="display:flex;flex-wrap:wrap;gap:0.45rem;font-size:0.8rem;font-weight:700;"></div>
          </div>
          <button type="submit" class="btn btn-primary" id="ctrl-save-btn">حفظ جميع الإعدادات وتطبيقها فوراً ✓</button>
        </form>`;

      const updateDistancePreview = () => {
        const minFee = Math.max(50, Number(document.getElementById('ps-min-fee')?.value || 50));
        const baseKm = Math.max(0, Number(document.getElementById('ps-base-km')?.value || 0));
        const extraRate = Math.max(0, Number(document.getElementById('ps-extra-km')?.value || 0));
        const box = document.getElementById('ps-distance-samples');
        if (!box) return;
        const samples = [2, 5, 8, 12];
        box.innerHTML = samples.map(km => {
          const extraKm = Math.max(0, km - baseKm);
          const fee = Math.max(minFee, Math.round(minFee + extraKm * extraRate));
          return `<span class="badge badge-purple num">${km} كم ← ${fee} ج.م</span>`;
        }).join('');
      };
      ['ps-min-fee', 'ps-base-km', 'ps-extra-km'].forEach(id => {
        document.getElementById(id)?.addEventListener('input', updateDistancePreview);
      });
      updateDistancePreview();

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
            min_delivery_fee: Math.max(50, Number(document.getElementById('ps-min-fee').value || 50)),
            base_distance_km: Math.max(0, Number(document.getElementById('ps-base-km').value || 0)),
            price_per_extra_km: Math.max(0, Number(document.getElementById('ps-extra-km').value || 0)),
            invoice_collection_policy: document.getElementById('ps-inv-policy').value,
            restaurant_commission_percent: document.getElementById('ps-rest-comm').value,
            driver_commission_percent: document.getElementById('ps-drv-comm').value,
            restaurant_courier_fee_egp: Number(document.getElementById('ps-courier-fee').value || 0)
          },
          auditNote: 'تحديث مفاتيح التطبيقات وحاسبة الكيلومترات وسياسة الفواتير'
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
          <h2>إرسال إشعار فوري للتطبيقات (سِكّة فود / سِكّة توصيل)</h2>
          <div class="form-grid-2">
            <div class="field">
              <label>التطبيق المستهدف</label>
              <select class="select" id="nf-audience">
                <option value="restaurants">تطبيق سِكّة فود — المطاعم والسوبر ماركت (${state.restaurants.length})</option>
                <option value="drivers">تطبيق سِكّة توصيل — المناديب (${state.drivers.length})</option>
              </select>
            </div>
            <div class="field">
              <label>المستهدف المحدد</label>
              <select class="select" id="nf-target">
                <option value="">كل المطاعم والسوبر ماركت (${state.restaurants.length})</option>
                ${state.restaurants.map(r => `<option value="${esc(r.id)}">${esc(r.name_ar)}</option>`).join('')}
              </select>
            </div>
          </div>
          <div class="field"><label>عنوان الإشعار</label><input class="input" id="nf-title" required placeholder="مثلاً: تحديث مهم للتوصيل"></div>
          <div class="field"><label>نص الرسالة</label><textarea class="input" rows="3" id="nf-body" required placeholder="اكتب تفاصيل الإشعار..."></textarea></div>
          <button type="submit" class="btn btn-primary" id="nf-send-btn">إرسال الإشعار الآن ✓</button>
        </form>
        <div class="panel" style="margin-top:0.75rem;">
          <h3>سجل إشعارات المطاعم المرسلة (${state.notifications.length})</h3>
          ${state.notifications.length === 0
            ? `<div class="empty-card"><strong>لا توجد إشعارات مرسلة بعد</strong></div>`
            : `<div style="display:grid;gap:0.45rem;">${state.notifications.map(n => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;padding:0.6rem 0.75rem;border-radius:var(--radius-md);background:var(--surface-alt);border:1px solid var(--border);font-size:0.82rem;">
                  <div><strong>${esc(n.title_ar)}</strong> — <small>${esc(n.restaurant_name)} • ${fmtTime(n.created_at)}</small><div style="color:var(--text-muted);">${esc(n.body_ar)}</div></div>
                  <button type="button" class="btn btn-xs btn-danger" data-del-notif="${esc(n.id)}">حذف</button>
                </div>`).join('')}</div>`}
        </div>`;

      const audienceSel = body.querySelector('#nf-audience');
      const targetSel = body.querySelector('#nf-target');
      audienceSel.addEventListener('change', () => {
        if (audienceSel.value === 'drivers') {
          targetSel.innerHTML = `<option value="">كل المناديب (${state.drivers.length})</option>` +
            state.drivers.map(d => `<option value="${esc(d.id)}">${esc(d.full_name || d.name || d.phone || d.id)}</option>`).join('');
        } else {
          targetSel.innerHTML = `<option value="">كل المطاعم والسوبر ماركت (${state.restaurants.length})</option>` +
            state.restaurants.map(r => `<option value="${esc(r.id)}">${esc(r.name_ar)}</option>`).join('');
        }
      });

      body.querySelector('#notify-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const isDrivers = audienceSel.value === 'drivers';
        if (isDrivers) {
          const res = await runAction('driver_notify', {
            driverId: targetSel.value || null,
            title_ar: document.getElementById('nf-title').value.trim(),
            body_ar: document.getElementById('nf-body').value.trim()
          }, null, { triggerEl: document.getElementById('nf-send-btn') });
          if (res) { toast(`تم إرسال الإشعار الفوري إلى ${res.count} مندوب ✓`, 'success'); e.target.reset(); }
        } else {
          const res = await runAction('restaurant_notify', {
            restaurantId: targetSel.value || null,
            title_ar: document.getElementById('nf-title').value.trim(),
            body_ar: document.getElementById('nf-body').value.trim()
          }, null, { triggerEl: document.getElementById('nf-send-btn') });
          if (res) { toast(`تم إرسال الإشعار إلى ${res.count} شريك ✓`, 'success'); e.target.reset(); }
        }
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
      const userFilter = subTab.userFilter || 'ALL';
      const userQ = String(subTab.userSearch || '').trim().toLowerCase();
      const filteredUsers = state.authUsers.filter(u => {
        const isBan = Boolean(u.is_banned) || Boolean(u.banned_until && new Date(u.banned_until).getTime() > Date.now());
        if (userFilter === 'BANNED' && !isBan) return false;
        if (userFilter === 'ACTIVE' && isBan) return false;
        if (userQ) {
          return `${u.full_name || ''} ${u.email || ''} ${u.phone || ''} ${u.account_type || ''}`.toLowerCase().includes(userQ);
        }
        return true;
      });
      body.innerHTML = `
        <div class="panel">
          <div class="panel-head">
            <div>
              <h2>إدارة حسابات الدخول والإيميلات بالتطبيقات (${filteredUsers.length} / ${state.authUsers.length})</h2>
              <small style="color:var(--text-muted);">يمكنك البحث بأي إيميل أو هاتف، وحظر الإيميل وإغلاق الحساب أو حذفه نهائياً بالكامل.</small>
            </div>
            <div class="subtabs-bar" style="gap:0.3rem;">
              <button type="button" class="subtab-pill ${userFilter === 'ALL' ? 'active' : ''}" data-uf="ALL">الكل</button>
              <button type="button" class="subtab-pill ${userFilter === 'ACTIVE' ? 'active' : ''}" data-uf="ACTIVE">النشطة</button>
              <button type="button" class="subtab-pill ${userFilter === 'BANNED' ? 'active' : ''}" data-uf="BANNED">المحظورة</button>
            </div>
          </div>
          <input type="search" class="input" id="auth-users-search" value="${esc(subTab.userSearch || '')}" placeholder="ابحث بالبريد الإلكتروني أو الاسم أو رقم الهاتف...">
          ${filteredUsers.length === 0
            ? `<div class="empty-card"><strong>لا توجد حسابات مطابقة في التطبيقات</strong></div>`
            : `<div class="entity-grid">${filteredUsers.map(u => {
                const confirmed = Boolean(u.email_confirmed_at);
                const banned = Boolean(u.is_banned) || Boolean(u.banned_until && new Date(u.banned_until).getTime() > Date.now());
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
                      <button type="button" class="btn btn-sm ${banned ? 'btn-success' : 'btn-orange'}" data-u-ban="${esc(u.id)}::${!banned}">${banned ? 'فك الحظر ✓' : 'حظر الإيميل والحساب'}</button>
                      <button type="button" class="btn btn-sm btn-danger" data-u-del="${esc(u.id)}">حذف الحساب نهائياً</button>
                    </div>
                  </article>`;
              }).join('')}</div>`}
        </div>`;

      body.querySelectorAll('[data-uf]').forEach(b => b.addEventListener('click', () => {
        subTab.userFilter = b.dataset.uf;
        renderSystemView(root);
      }));
      body.querySelector('#auth-users-search')?.addEventListener('input', (e) => {
        subTab.userSearch = e.target.value;
        renderSystemView(root);
      });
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
        const banFlag = next === 'true';
        const reason = banFlag ? prompt('سبب حظر هذا الإيميل والحساب (اختياري):', 'تم حظر الحساب وإيقافه من قِبل الإدارة.') : '';
        if (banFlag && reason === null) return;
        runAction('auth_user_ban', { userId, ban: banFlag, reason: reason || '' }, banFlag ? 'تم حظر الإيميل وإيقاف الحساب وسحب جلساته ✓' : 'تم فك حظر الحساب ✓', {
          triggerEl: b,
          optimisticFn: () => {
            const u = state.authUsers.find(x => x.id === userId);
            if (u) {
              u.is_banned = banFlag;
              u.banned_until = banFlag ? new Date(Date.now() + 87600 * 3600 * 1000).toISOString() : null;
            }
          }
        });
      }));
      body.querySelectorAll('[data-u-del]').forEach(b => b.addEventListener('click', () => {
        if (!confirm('تحذير: سيتم حذف هذا الحساب بالكامل (بيانات الدخول + ملف المندوب/المطعم + جميع المستندات) نهائياً. هل أنت متأكد؟')) return;
        const userId = b.dataset.uDel;
        runAction('auth_user_delete', { userId }, 'تم حذف الحساب نهائياً من النظام ✓', {
          triggerEl: b,
          optimisticFn: () => {
            state.authUsers = state.authUsers.filter(x => x.id !== userId);
            state.drivers = state.drivers.filter(x => x.id !== userId);
            state.restaurants = state.restaurants.filter(x => x.owner_user_id !== userId);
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
      stopSupportPolling();
      stopSupportVoiceRecording();
      if (zonesMap) { zonesMap.destroy(); zonesMap = null; }
      window.SekkaAuth.signOut();
      toast('تم تسجيل الخروج بنجاح');
    });

    // Global delegated handler: clicking ANY avatar/logo/storefront zooms cleanly in Pro Viewer
    document.getElementById('dash-content')?.addEventListener('click', (e) => {
      const target = e.target?.closest?.('[data-zoom-url]');
      if (!target || target.dataset.zoomBound) return;
      e.stopPropagation();
      const url = target.dataset.zoomUrl;
      if (!url) return;
      openDocViewer([{ id: null, kind: 'plain', url, label: target.dataset.zoomLabel || 'معاينة الصورة', ownerName: '' }], 0);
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
