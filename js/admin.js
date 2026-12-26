/* ============================================================================
   SEKKA UNIFIED PLATFORM — Mobile-First Live Database Admin Controller
   - 100% Real Database Sync via Sekka Cloud API (ZERO fake/demo data)
   - Streamlined 6-section layout + Mobile Bottom Nav
   - Live Delivery Fleet Map (10s auto-refresh) + Polygon Zones CRUD
   - Pro Document Viewer (Zoom 50%-400%, Rotate ±90°, Pan, Prev/Next, Review, Delete)
   - Full Control & Delete for Sekka Food, Sekka Restaurants, Sekka Delivery & Website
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

  let state = window.createEmptySekkaState();
  let currentView = 'overview';
  let subTab = {
    overview: 'ALL',
    couriers: 'pending',
    partners: 'all',
    apps: 'controls',
    system: 'admins'
  };
  let searchText = '';
  let isLoading = false;
  let isBootstrapped = false;
  let activeMap = null;
  let fleetPollTimer = null;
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
    if (dot) {
      dot.className = 'live-dot' + (mode === 'busy' ? ' busy' : mode === 'off' ? ' off' : '');
    }
  }

  function statusBadge(status, metaMap = window.SEKKA_DOC_STATUS_META) {
    const m = metaMap[status] || { labelAr: status || '—', badge: 'muted' };
    return `<span class="badge badge-${m.badge}">${esc(m.labelAr)}</span>`;
  }

  function availBadge(av) {
    const m = window.SEKKA_AVAILABILITY_META[av] || window.SEKKA_AVAILABILITY_META.offline;
    return `<span class="badge badge-${m.badge}">${esc(m.labelAr)}</span>`;
  }

  // --- Theme ---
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
        zones: res.zones || [],
        webApplications: res.webApplications || [],
        supportTickets: res.supportTickets || [],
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
      setSyncIndicator(`متصل • آخر تحديث ${fmtTime(state.serverTime)}`, 'live');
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

  async function runAction(action, payload, successMsg, refreshAfter = true) {
    setSyncIndicator('جاري الحفظ...', 'busy');
    try {
      const res = await window.SekkaApi.adminCall(action, payload);
      if (successMsg) toast(successMsg, 'success');
      if (refreshAfter) await loadLiveBootstrap(true);
      else setSyncIndicator('تم الحفظ في قاعدة البيانات ✓', 'live');
      return res;
    } catch (err) {
      if (err.code === 'SESSION_EXPIRED') {
        toast('انتهت جلسة Google — يرجى تسجيل الدخول مجدداً', 'orange');
        evaluateAccessGate();
      } else {
        toast('تعذر تنفيذ العملية: ' + err.message, 'error');
        setSyncIndicator('خطأ في المزامنة', 'off');
      }
      return null;
    }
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
      // If not yet verified as Owner locally, check server (supports Owner-added Admins!)
      if (!session.canAccessAdmin && !session.serverVerifiedRole) {
        gate.hidden = false;
        dash.hidden = true;
        card.innerHTML = `
          <img src="assets/sekka-logo.webp" alt="سِكّة" class="gate-logo">
          <strong>جاري التحقق من صلاحيات حسابك...</strong>
          <p dir="ltr">${esc(session.email)}</p>`;
        const synced = await window.SekkaApi.syncCurrentUserRole();
        if (synced && synced.canAccessAdmin) {
          evaluateAccessGate();
          return;
        }
        evaluateAccessGate(true);
        return;
      }

      if (session.canAccessAdmin) {
        gate.hidden = true;
        dash.hidden = false;
        renderOwnerSidebarCard(session);
        if (!isBootstrapped) loadLiveBootstrap();
        return;
      }
    }

    // Locked state — wipe dashboard DOM and stop polling
    stopFleetPolling();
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
    const activeOrders = state.orders.filter(o => !['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status)).length;
    const workingDrivers = state.drivers.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending').length +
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
    setB('badge-live-drivers', workingDrivers);
    setB('badge-couriers', pendingDrivers);
    setB('badge-partners', pendingPartners);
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
  // PRO DOCUMENT VIEWER (Zoom + Rotate + Pan + Prev/Next + Approve/Reject/Delete)
  // ============================================================================
  function applyViewerTransform() {
    const img = document.getElementById('dv-img');
    const lbl = document.getElementById('dv-zoom-label');
    if (img) {
      img.style.transform = `translate(${viewerPanX}px, ${viewerPanY}px) scale(${viewerZoom}) rotate(${viewerRot}deg)`;
    }
    if (lbl) lbl.textContent = `${Math.round(viewerZoom * 100)}%`;
  }

  function renderViewerSlide() {
    const item = viewerItems[viewerIndex];
    if (!item) return;
    viewerZoom = 1;
    viewerRot = 0;
    viewerPanX = 0;
    viewerPanY = 0;

    document.getElementById('dv-title').textContent = item.label || 'معاينة المستند';
    document.getElementById('dv-meta').textContent =
      `${item.ownerName || ''} • ${viewerIndex + 1} / ${viewerItems.length}`;
    const dl = document.getElementById('dv-download');
    dl.href = item.url || '#';

    const img = document.getElementById('dv-img');
    const pdf = document.getElementById('dv-pdf');
    const isPdf = (item.mime || '').includes('pdf') || (item.url || '').toLowerCase().includes('.pdf');
    if (isPdf) {
      img.hidden = true;
      pdf.hidden = false;
      pdf.src = item.url;
    } else {
      pdf.hidden = true;
      pdf.src = '';
      img.hidden = false;
      img.src = item.url;
      applyViewerTransform();
    }

    document.getElementById('dv-prev').hidden = viewerItems.length <= 1;
    document.getElementById('dv-next').hidden = viewerItems.length <= 1;

    const footer = document.getElementById('dv-footer');
    let actionsHtml = '';
    if (item.kind === 'driver_doc' && item.id) {
      actionsHtml = `
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-success" id="dv-approve">اعتماد المستند ✓</button>
          <button type="button" class="btn btn-sm btn-orange" id="dv-reject">رفض المستند ✕</button>
          <button type="button" class="btn btn-sm btn-danger" id="dv-delete">حذف الصورة 🗑</button>
        </div>`;
    } else if (item.kind === 'restaurant_doc' && item.id) {
      actionsHtml = `
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-success" id="dv-approve">اعتماد المستند ✓</button>
          <button type="button" class="btn btn-sm btn-orange" id="dv-reject">رفض المستند ✕</button>
          <button type="button" class="btn btn-sm btn-danger" id="dv-delete">حذف الصورة 🗑</button>
        </div>`;
    }
    footer.innerHTML = `
      <div style="display:flex;align-items:center;gap:0.5rem;">
        ${item.status ? statusBadge(item.status) : ''}
        ${item.note ? `<small style="color:#FCA5A5;">${esc(item.note)}</small>` : ''}
      </div>
      ${actionsHtml}`;

    footer.querySelector('#dv-approve')?.addEventListener('click', async () => {
      if (item.kind === 'driver_doc') {
        const ok = await runAction('driver_document_review', { docId: item.id, status: 'verified' }, 'تم اعتماد المستند بنجاح');
        if (ok) { item.status = 'verified'; renderViewerSlide(); }
      } else if (item.kind === 'restaurant_doc') {
        const ok = await runAction('restaurant_document_review', { docId: item.id, status: 'APPROVED' }, 'تم اعتماد مستند الشريك');
        if (ok) { item.status = 'APPROVED'; renderViewerSlide(); }
      }
    });

    footer.querySelector('#dv-reject')?.addEventListener('click', async () => {
      const reason = prompt('اكتب سبب الرفض (اختياري):', 'الصورة غير واضحة — يرجى إعادة التصوير');
      if (reason === null) return;
      if (item.kind === 'driver_doc') {
        const ok = await runAction('driver_document_review', { docId: item.id, status: 'rejected', rejection_reason: reason }, 'تم رفض المستند');
        if (ok) { item.status = 'rejected'; item.note = reason; renderViewerSlide(); }
      } else if (item.kind === 'restaurant_doc') {
        const ok = await runAction('restaurant_document_review', { docId: item.id, status: 'REJECTED', admin_note_ar: reason }, 'تم رفض مستند الشريك');
        if (ok) { item.status = 'REJECTED'; item.note = reason; renderViewerSlide(); }
      }
    });

    footer.querySelector('#dv-delete')?.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذا المستند وصورته نهائياً من قاعدة البيانات؟')) return;
      const act = item.kind === 'driver_doc' ? 'driver_document_delete' : 'restaurant_document_delete';
      const ok = await runAction(act, { docId: item.id }, 'تم حذف المستند نهائياً');
      if (ok) {
        viewerItems.splice(viewerIndex, 1);
        if (!viewerItems.length) document.getElementById('doc-viewer-modal').close();
        else {
          viewerIndex = Math.min(viewerIndex, viewerItems.length - 1);
          renderViewerSlide();
        }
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
    stage.addEventListener('dblclick', () => {
      viewerZoom = viewerZoom > 1.2 ? 1 : 2.2;
      viewerPanX = 0; viewerPanY = 0;
      applyViewerTransform();
    });
  }

  // ============================================================================
  // VIEW RENDERING ROUTER
  // ============================================================================
  function renderView() {
    const root = document.getElementById('dash-content');
    if (!root) return;
    if (currentView !== 'map') {
      stopFleetPolling();
      if (activeMap) { activeMap.destroy(); activeMap = null; }
    }
    if (currentView === 'overview') return renderOverviewView(root);
    if (currentView === 'map') return renderMapView(root);
    if (currentView === 'couriers') return renderCouriersView(root);
    if (currentView === 'partners') return renderPartnersView(root);
    if (currentView === 'apps') return renderAppsView(root);
    if (currentView === 'system') return renderSystemView(root);
  }

  // ============================================================================
  // 1. OVERVIEW & LIVE ORDERS (الرئيسية والطلبات)
  // ============================================================================
  function renderOverviewView(root) {
    const workingDrivers = state.drivers.filter(d => d.availability_status === 'online' || d.availability_status === 'busy').length;
    const pendingDrivers = state.drivers.filter(d => d.account_status === 'pending').length;
    const pendingPartners = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length;
    const pendingWeb = state.webApplications.filter(a => a.status === 'PENDING_REVIEW').length;
    const totalPending = pendingDrivers + pendingPartners + pendingWeb;
    const activeOrders = state.orders.filter(o => !['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status));
    const ac = state.appControls;

    const filter = subTab.overview;
    const filteredOrders = state.orders.filter(o => {
      const done = ['DELIVERED', 'COMPLETED'].includes(o.status);
      const canc = o.status === 'CANCELLED';
      if (filter === 'ACTIVE' && (done || canc)) return false;
      if (filter === 'DONE' && !done) return false;
      if (filter === 'CANCELLED' && !canc) return false;
      if (searchText) {
        const q = searchText.toLowerCase();
        return `${o.order_reference_number || o.order_number} ${o.customer_name} ${o.restaurant_name} ${o.driver_name}`.toLowerCase().includes(q);
      }
      return true;
    });

    root.innerHTML = `
      <section class="kpi-strip">
        <div class="kpi-card green">
          <span class="kpi-card-label">مناديب شغالون الآن</span>
          <strong class="kpi-card-val num">${workingDrivers}</strong>
          <span class="kpi-card-sub">من إجمالي ${state.drivers.length} مندوب مسجّل</span>
        </div>
        <div class="kpi-card orange">
          <span class="kpi-card-label">طلبات بانتظار المراجعة</span>
          <strong class="kpi-card-val num">${totalPending}</strong>
          <span class="kpi-card-sub">${pendingDrivers} مندوب • ${pendingPartners} شريك • ${pendingWeb} موقع</span>
        </div>
        <div class="kpi-card purple">
          <span class="kpi-card-label">طلبات توصيل نشطة</span>
          <strong class="kpi-card-val num">${activeOrders.length}</strong>
          <span class="kpi-card-sub">إجمالي الطلبات: ${state.orders.length}</span>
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
            <div style="font-size:0.8rem;color:var(--text-muted);">اضغط للمعاينة المباشرة وتكبير المستندات واتخاذ القرار فوراً</div>
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
            ${pendingDrivers > 0 ? `<button type="button" class="btn btn-sm btn-orange" id="go-pending-drivers">مراجعة المناديب (${pendingDrivers})</button>` : ''}
            ${pendingPartners > 0 ? `<button type="button" class="btn btn-sm btn-primary" id="go-pending-partners">مراجعة الشركاء (${pendingPartners})</button>` : ''}
          </div>
        </div>
      </section>` : ''}

      <section class="panel">
        <div class="panel-head">
          <h2>التحكم السريع بالتطبيقات والموقع (مباشر في قاعدة البيانات)</h2>
        </div>
        <div class="master-grid">
          ${renderMasterToggleHtml('sekka_food_enabled', 'تطبيق سِكّة فود', ac.sekka_food_enabled)}
          ${renderMasterToggleHtml('sekka_restaurants_enabled', 'تطبيق سِكّة مطاعم', ac.sekka_restaurants_enabled)}
          ${renderMasterToggleHtml('sekka_delivery_enabled', 'تطبيق المندوب (توصيل)', ac.sekka_delivery_enabled)}
          ${renderMasterToggleHtml('website_enabled', 'الموقع العام', ac.website_enabled)}
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>متابعة وإدارة الطلبات (${filteredOrders.length})</h2>
          <div class="subtabs-bar">
            <button type="button" class="subtab-pill ${filter === 'ALL' ? 'active' : ''}" data-of="ALL">الكل <span class="subtab-count">${state.orders.length}</span></button>
            <button type="button" class="subtab-pill ${filter === 'ACTIVE' ? 'active' : ''}" data-of="ACTIVE">جارية <span class="subtab-count">${activeOrders.length}</span></button>
            <button type="button" class="subtab-pill ${filter === 'DONE' ? 'active' : ''}" data-of="DONE">مكتملة</button>
            <button type="button" class="subtab-pill ${filter === 'CANCELLED' ? 'active' : ''}" data-of="CANCELLED">ملغاة</button>
          </div>
        </div>
        ${filteredOrders.length === 0
          ? `<div class="empty-card"><strong>لا توجد طلبات حالياً</strong><small>بمجرد إنشاء طلبات من تطبيق سِكّة مطاعم أو فود ستظهر هنا فوراً للمتابعة والإدارة.</small></div>`
          : `<div class="entity-grid">${filteredOrders.map(renderOrderCardHtml).join('')}</div>`}
      </section>`;

    root.querySelector('#go-pending-drivers')?.addEventListener('click', () => { subTab.couriers = 'pending'; navigateView('couriers'); });
    root.querySelector('#go-pending-partners')?.addEventListener('click', () => { subTab.partners = 'pending'; navigateView('partners'); });

    root.querySelectorAll('[data-master-toggle]').forEach(inp => {
      inp.addEventListener('change', async () => {
        const key = inp.dataset.masterToggle;
        const val = inp.checked;
        state.appControls[key] = val;
        await runAction('app_controls_save', {
          appControls: { [key]: val },
          auditNote: `${val ? 'تشغيل' : 'إيقاف'} ${key}`
        }, val ? 'تم التشغيل في قاعدة البيانات ✓' : 'تم الإيقاف في قاعدة البيانات ✓', false);
        renderOverviewView(root);
      });
    });

    root.querySelectorAll('[data-of]').forEach(b => b.addEventListener('click', () => { subTab.overview = b.dataset.of; renderOverviewView(root); }));
    bindOrderCardEvents(root);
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
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-meta">
            <strong>طلب #${esc(o.order_reference_number || o.order_number || o.id.slice(0, 6))}</strong>
            <small>${esc(o.restaurant_name)} • ${fmtTime(o.created_at)}</small>
          </div>
          ${statusBadge(o.status, window.SEKKA_ORDER_STATUS_META)}
        </div>
        <div class="entity-info-chips">
          <span class="info-chip">العميل: ${esc(o.customer_name || '—')}</span>
          <span class="info-chip">المندوب: ${esc(o.driver_name || 'غير مسند')}</span>
          <span class="info-chip num">الفاتورة: ${Number(o.invoice_total || 0)} ج</span>
          <span class="info-chip num">التوصيل: ${Number(o.delivery_fee || 0)} ج</span>
        </div>
        <div style="font-size:0.8rem;color:var(--text-muted);">${esc(o.detailed_address_ar || '')}</div>
        <div class="entity-actions">
          <button type="button" class="btn btn-sm btn-primary" data-open-order="${esc(o.id)}">إدارة الطلب</button>
          ${o.receipt_url ? `<button type="button" class="btn btn-sm btn-outline" data-view-receipt="${esc(o.id)}">الفاتورة</button>` : ''}
          <button type="button" class="btn btn-sm btn-danger" data-del-order="${esc(o.id)}">حذف</button>
        </div>
      </article>`;
  }

  function bindOrderCardEvents(root) {
    root.querySelectorAll('[data-open-order]').forEach(btn => btn.addEventListener('click', () => openOrderModal(btn.dataset.openOrder)));
    root.querySelectorAll('[data-view-receipt]').forEach(btn => btn.addEventListener('click', () => {
      const o = state.orders.find(x => x.id === btn.dataset.viewReceipt);
      if (o?.receipt_url) openDocViewer([{ url: o.receipt_url, label: `فاتورة طلب #${o.order_reference_number || o.order_number}`, ownerName: o.restaurant_name }], 0);
    }));
    root.querySelectorAll('[data-del-order]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذا الطلب وجميع سجلاته نهائياً من قاعدة البيانات؟')) return;
      await runAction('order_delete', { orderId: btn.dataset.delOrder }, 'تم حذف الطلب نهائياً');
    }));
  }

  function openOrderModal(orderId) {
    const o = state.orders.find(x => x.id === orderId);
    if (!o) return;
    const approvedDrivers = state.drivers.filter(d => d.account_status === 'approved');
    document.getElementById('dm-title').textContent = `إدارة طلب #${o.order_reference_number || o.order_number}`;
    document.getElementById('dm-body').innerHTML = `
      <div class="kv-grid">
        <div class="kv-box"><span>المطعم</span><strong>${esc(o.restaurant_name)}</strong></div>
        <div class="kv-box"><span>العميل</span><strong>${esc(o.customer_name)}</strong></div>
        <div class="kv-box"><span>الحالة</span><div>${statusBadge(o.status, window.SEKKA_ORDER_STATUS_META)}</div></div>
        <div class="kv-box"><span>المبلغ / التوصيل</span><strong class="num">${Number(o.invoice_total || 0)} ج / ${Number(o.delivery_fee || 0)} ج</strong></div>
      </div>
      <div class="kv-box"><span>العنوان</span><strong>${esc(o.detailed_address_ar || '—')}</strong></div>
      <div class="field">
        <label for="om-driver">إسناد / تغيير المندوب</label>
        <div style="display:flex;gap:0.45rem;">
          <select class="select" id="om-driver">
            <option value="">— بدون مندوب —</option>
            ${approvedDrivers.map(d => `<option value="${esc(d.id)}" ${o.assigned_driver_id === d.id ? 'selected' : ''}>${esc(d.full_name)} (${esc(d.availability_status)})</option>`).join('')}
          </select>
          <button type="button" class="btn btn-sm btn-primary" id="om-save-drv">حفظ</button>
        </div>
      </div>
      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;">
        ${o.status !== 'CANCELLED' && o.status !== 'DELIVERED' ? `<button type="button" class="btn btn-sm btn-orange" id="om-cancel">إلغاء الطلب</button>` : ''}
        <button type="button" class="btn btn-sm btn-danger" id="om-delete">حذف الطلب نهائياً</button>
      </div>`;

    document.getElementById('om-save-drv')?.addEventListener('click', async () => {
      const driverId = document.getElementById('om-driver').value || null;
      const ok = await runAction('order_assign_driver', { orderId: o.id, driverId }, 'تم تحديث إسناد المندوب');
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('om-cancel')?.addEventListener('click', async () => {
      if (!confirm('تأكيد إلغاء هذا الطلب؟')) return;
      const ok = await runAction('order_update_status', { orderId: o.id, status: 'CANCELLED' }, 'تم إلغاء الطلب');
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('om-delete')?.addEventListener('click', async () => {
      if (!confirm('تأكيد حذف هذا الطلب نهائياً؟')) return;
      const ok = await runAction('order_delete', { orderId: o.id }, 'تم حذف الطلب نهائياً');
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  // ============================================================================
  // 2. LIVE DELIVERY TRACKING MAP & OPERATING ZONES (الخريطة والمناطق)
  // ============================================================================
  function renderLiveFleetRowsHtml() {
    const sorted = [...state.drivers].sort((a, b) => {
      const rank = { busy: 0, online: 1, offline: 2 };
      return (rank[a.availability_status] ?? 3) - (rank[b.availability_status] ?? 3);
    });
    if (!sorted.length) {
      return `<div class="empty-card" style="padding:1.2rem;"><strong>لا يوجد مناديب مسجلون بعد</strong></div>`;
    }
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
            <small style="color:var(--text-muted);">تحديث تلقائي كل 10 ثوانٍ • ${withGpsCount} مندوب لديهم إحداثيات GPS • ${busyCount} في توصيل</small>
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

        <!-- Hidden Zone Drawing Form Bar -->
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
            <button type="submit" class="btn btn-sm btn-success" style="margin-inline-start:auto;">حفظ المنطقة في قاعدة البيانات ✓</button>
          </div>
        </form>

        <div class="map-layout">
          <div id="live-ops-map" class="map-frame-box"></div>
          <div style="display:grid;gap:0.75rem;">
            <div class="panel" style="padding:0.8rem;">
              <h3 style="font-size:0.9rem;">متابعة المناديب الآن (${state.drivers.length})</h3>
              <div class="fleet-list" id="live-fleet-list">${renderLiveFleetRowsHtml()}</div>
            </div>
          </div>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head">
          <h2>مناطق التشغيل المرسومة (${state.zones.length})</h2>
        </div>
        ${state.zones.length === 0
          ? `<div class="empty-card"><strong>لا توجد مناطق مرسومة بعد</strong><small>اضغط «+ رسم منطقة تشغيل» بالأعلى وحدد النقاط على الخريطة لحفظها وتشغيل التطبيقات بداخلها بشكل مستقل.</small></div>`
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
                  <label style="display:flex;justify-content:space-between;align-items:center;">
                    <span>تشغيل المنطقة بالكامل</span>
                    <label class="switch"><input type="checkbox" data-z-tog="is_active" data-zid="${esc(z.id)}" ${z.is_active ? 'checked' : ''}><span class="switch-track"></span></label>
                  </label>
                  <label style="display:flex;justify-content:space-between;align-items:center;">
                    <span>سِكّة مطاعم وفود بالمنطقة</span>
                    <label class="switch"><input type="checkbox" data-z-tog="restaurants_enabled" data-zid="${esc(z.id)}" ${z.restaurants_enabled ? 'checked' : ''}><span class="switch-track"></span></label>
                  </label>
                  <label style="display:flex;justify-content:space-between;align-items:center;">
                    <span>تطبيق المندوب بالمنطقة</span>
                    <label class="switch"><input type="checkbox" data-z-tog="delivery_enabled" data-zid="${esc(z.id)}" ${z.delivery_enabled ? 'checked' : ''}><span class="switch-track"></span></label>
                  </label>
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

    // Filter buttons
    root.querySelectorAll('[data-dm]').forEach(btn => btn.addEventListener('click', () => {
      mapFilters.driverMode = btn.dataset.dm;
      root.querySelectorAll('[data-dm]').forEach(x => x.classList.toggle('active', x.dataset.dm === mapFilters.driverMode));
      activeMap?.setFilters(mapFilters);
    }));
    root.querySelector('#tog-branches')?.addEventListener('click', (e) => { mapFilters.showBranches = !mapFilters.showBranches; e.currentTarget.classList.toggle('active', mapFilters.showBranches); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-orders')?.addEventListener('click', (e) => { mapFilters.showOrders = !mapFilters.showOrders; e.currentTarget.classList.toggle('active', mapFilters.showOrders); activeMap?.setFilters(mapFilters); });
    root.querySelector('#tog-zones')?.addEventListener('click', (e) => { mapFilters.showZones = !mapFilters.showZones; e.currentTarget.classList.toggle('active', mapFilters.showZones); activeMap?.setFilters(mapFilters); });
    root.querySelector('#map-fit-btn')?.addEventListener('click', () => activeMap?.fitAll());

    // Zone drawing controls
    const drawBar = document.getElementById('zone-draw-bar');
    root.querySelector('#start-draw-zone-btn')?.addEventListener('click', () => {
      drawBar.hidden = false;
      activeMap?.startDrawing();
      toast('اضغط على الخريطة لتحديد نقاط حدود المنطقة');
    });
    root.querySelector('#zd-undo')?.addEventListener('click', () => activeMap?.undoPoint());
    root.querySelector('#zd-cancel')?.addEventListener('click', () => {
      activeMap?.cancelDrawing();
      drawBar.hidden = true;
    });
    drawBar?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pts = activeMap?.getDraftPoints() || [];
      if (pts.length < 3) return toast('حدد 3 نقاط على الأقل على الخريطة لرسم المنطقة', 'orange');
      const area = window.SekkaMap.computePolygonAreaKm2(pts);
      const ok = await runAction('zone_create', {
        name_ar: document.getElementById('zd-name').value.trim(),
        city_ar: document.getElementById('zd-city').value.trim(),
        color: document.getElementById('zd-color').value,
        polygon: pts,
        area_km2: Number(area.toFixed(2))
      }, 'تم حفظ المنطقة في قاعدة البيانات ✓');
      if (ok) { activeMap?.cancelDrawing(); drawBar.hidden = true; }
    });

    // Zone switches & delete
    root.querySelectorAll('[data-z-tog]').forEach(inp => inp.addEventListener('change', async () => {
      await runAction('zone_toggle', { zoneId: inp.dataset.zid, [inp.dataset.zTog]: inp.checked }, 'تم تحديث المنطقة ✓');
    }));
    root.querySelectorAll('[data-focus-zone]').forEach(btn => btn.addEventListener('click', () => {
      const z = state.zones.find(x => x.id === btn.dataset.focusZone);
      if (z) { activeMap?.focusZone(z); document.getElementById('live-ops-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }));
    root.querySelectorAll('[data-del-zone]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف منطقة التشغيل هذه نهائياً؟')) return;
      await runAction('zone_delete', { zoneId: btn.dataset.delZone }, 'تم حذف المنطقة نهائياً');
    }));
  }

  // ============================================================================
  // 3. COURIERS, REAL DOCUMENTS & SUPPORT TICKETS (المناديب والمستندات)
  // ============================================================================
  function renderCouriersView(root) {
    const tab = subTab.couriers;
    const webDriverApps = state.webApplications.filter(a => a.applicant_type === 'driver');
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
    if (tab === 'web') {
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
        <button type="button" class="subtab-pill ${tab === 'approved' ? 'active' : ''}" data-ct="approved">المعتمدون <span class="subtab-count">${approvedCount}</span></button>
        <button type="button" class="subtab-pill ${tab === 'all' ? 'active' : ''}" data-ct="all">الكل <span class="subtab-count">${state.drivers.length}</span></button>
        <button type="button" class="subtab-pill ${tab === 'web' ? 'active' : ''}" data-ct="web">طلبات الموقع <span class="subtab-count">${webDriverApps.length}</span></button>
        <button type="button" class="subtab-pill ${tab === 'support' ? 'active' : ''}" data-ct="support">الدعم الفني <span class="subtab-count">${openTickets}</span></button>
      </div>
      <input type="search" class="input" id="couriers-mobile-search" value="${esc(searchText)}" placeholder="ابحث بالاسم أو الهاتف أو كود المندوب...">
      ${bodyHtml}`;

    root.querySelectorAll('[data-ct]').forEach(b => b.addEventListener('click', () => { subTab.couriers = b.dataset.ct; renderCouriersView(root); }));
    root.querySelector('#couriers-mobile-search')?.addEventListener('input', (e) => { searchText = e.target.value; renderCouriersView(root); });

    // Bind Driver Document Thumbnails -> Pro Zoom/Rotate Viewer!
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

    // Driver Review & Delete buttons
    root.querySelectorAll('[data-drv-action]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const [drvId, act] = btn.dataset.drvAction.split('::');
        if (act === 'delete') {
          if (!confirm('تحذير: سيتم حذف المندوب وجميع مستنداته وصوره نهائياً من قاعدة البيانات. هل أنت متأكد؟')) return;
          await runAction('driver_delete', { driverId: drvId }, 'تم حذف المندوب وجميع مستنداته نهائياً');
        } else if (act === 'edit') {
          openDriverEditModal(drvId);
        } else if (act === 'rejected' || act === 'needs_correction') {
          const note = prompt('اكتب سبب الرفض أو التعديل المطلوب (سيظهر للمندوب في التطبيق):', '');
          if (note === null) return;
          await runAction('driver_review', { driverId: drvId, status: act, note }, 'تم تحديث حالة المندوب ✓');
        } else {
          await runAction('driver_review', { driverId: drvId, status: act }, act === 'approved' ? 'تم اعتماد وتفعيل المندوب في التطبيق ✓' : 'تم تحديث حالة المندوب ✓');
        }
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
                    ${doc.signed_url
                      ? `<img src="${esc(doc.signed_url)}" alt="${esc(label)}" loading="lazy">`
                      : `<span style="color:#aaa;font-size:0.72rem;">ملف</span>`}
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
        <button type="submit" class="btn btn-primary">حفظ التعديلات في قاعدة البيانات</button>
      </form>`;
    document.getElementById('drv-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await runAction('driver_update', {
        driverId: d.id,
        full_name: document.getElementById('de-name').value.trim(),
        phone: document.getElementById('de-phone').value.trim(),
        vehicle_type: document.getElementById('de-vtype').value.trim() || null,
        vehicle_model: document.getElementById('de-vmodel').value.trim() || null,
        vehicle_plate_number: document.getElementById('de-plate').value.trim() || null,
        availability_status: document.getElementById('de-av').value
      }, 'تم تحديث بيانات المندوب ✓');
      if (ok) document.getElementById('detail-modal').close();
    });
    document.getElementById('detail-modal').showModal();
  }

  function renderSupportTicketCardHtml(t) {
    const msgs = t.messages || [];
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-meta">
            <strong>${esc(t.subject || 'تذكرة دعم فني')}</strong>
            <small>المندوب: ${esc(t.driver_name)} • ${fmtTime(t.updated_at)}</small>
          </div>
          <span class="badge ${t.status === 'resolved' || t.status === 'closed' ? 'badge-green' : 'badge-orange'}">${esc(t.status)}</span>
        </div>
        <div class="chat-box">
          ${msgs.map(m => `<div class="chat-bubble ${m.sender_role === 'driver' ? 'driver' : 'support'}">${esc(m.message_text)}</div>`).join('')}
        </div>
        <form class="ticket-reply-form" data-tid="${esc(t.id)}" style="display:flex;gap:0.4rem;">
          <input class="input" required placeholder="اكتب ردك للمندوب هنا...">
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
      const text = inp.value.trim();
      if (!text) return;
      await runAction('support_reply', { ticketId: f.dataset.tid, message_text: text }, 'تم إرسال الرد للمندوب ✓');
    }));
    root.querySelectorAll('[data-t-close]').forEach(b => b.addEventListener('click', () => runAction('support_status', { ticketId: b.dataset.tClose, status: 'resolved' }, 'تم إغلاق التذكرة')));
    root.querySelectorAll('[data-t-del]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('حذف تذكرة الدعم ورسائلها نهائياً؟')) return;
      await runAction('support_delete', { ticketId: b.dataset.tDel }, 'تم حذف التذكرة');
    }));
  }

  // ============================================================================
  // 4. PARTNERS (RESTAURANTS + SUPERMARKETS + BRANCHES + DOCS + WEB APPS)
  // ============================================================================
  function renderPartnersView(root) {
    const tab = subTab.partners;
    const isMarket = (r) => /ماركت|سوبر|بقالة|market/i.test(String(r.category_ar || ''));
    const webPartnerApps = state.webApplications.filter(a => a.applicant_type !== 'driver');
    const pendingCount = state.restaurants.filter(r => r.verification_status === 'PENDING_REVIEW').length;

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
        if (act === 'delete') {
          if (!confirm('حذف الشريك وجميع فروعه ومستنداته نهائياً من قاعدة البيانات؟')) return;
          await runAction('restaurant_delete', { restaurantId: rid }, 'تم حذف الشريك نهائياً');
        } else if (act === 'add_branch') {
          openAddBranchModal(rid);
        } else if (act === 'REJECTED' || act === 'NEEDS_CORRECTION') {
          const note = prompt('ملاحظة للمطعم:', '');
          if (note === null) return;
          await runAction('restaurant_review', { restaurantId: rid, status: act, note }, 'تم تحديث حالة الشريك ✓');
        } else {
          await runAction('restaurant_review', { restaurantId: rid, status: act }, act === 'APPROVED' ? 'تم قبول وتفعيل الشريك في التطبيق ✓' : 'تم تحديث حالة الشريك');
        }
      });
    });

    root.querySelectorAll('[data-del-branch]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('حذف هذا الفرع نهائياً؟')) return;
      await runAction('branch_delete', { branchId: b.dataset.delBranch }, 'تم حذف الفرع');
    }));

    bindWebAppEvents(root);
  }

  function renderPartnerCardHtml(r) {
    const docs = r.documents || [];
    const branches = r.branches || [];
    return `
      <article class="entity-card">
        <div class="entity-head">
          <div class="entity-meta">
            <strong>${esc(r.name_ar)}</strong>
            <small>${esc(r.category_ar || 'مطعم')} • المالك: ${esc(r.owner_full_name_ar || '—')}</small>
          </div>
          ${statusBadge(r.verification_status)}
        </div>
        <div class="entity-info-chips">
          <span class="info-chip" dir="ltr">${esc(r.contact_phone || '')}</span>
          ${r.email ? `<span class="info-chip" dir="ltr">${esc(r.email)}</span>` : ''}
          <span class="info-chip">${r.is_active ? 'نشط ✓' : 'متوقف'}</span>
          <span class="info-chip">${branches.length} فرع</span>
        </div>

        ${branches.length ? `
        <div style="display:grid;gap:0.35rem;">
          <strong style="font-size:0.78rem;color:var(--text-muted);">الفروع المرتبطة:</strong>
          ${branches.map(b => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;padding:0.42rem 0.6rem;border-radius:var(--radius-sm);background:var(--surface-alt);font-size:0.78rem;">
              <span><strong>${esc(b.name_ar)}</strong> — ${esc(b.address_ar || '')}</span>
              <button type="button" class="btn btn-xs btn-danger" data-del-branch="${esc(b.id)}">حذف</button>
            </div>`).join('')}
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
          <button type="button" class="btn btn-sm btn-outline" data-rest-act="${esc(r.id)}::add_branch">+ فرع</button>
          <button type="button" class="btn btn-sm btn-orange" data-rest-act="${esc(r.id)}::SUSPENDED">إيقاف</button>
          <button type="button" class="btn btn-sm btn-danger" data-rest-act="${esc(r.id)}::delete">حذف نهائي</button>
        </div>
      </article>`;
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
        <button type="submit" class="btn btn-primary">حفظ الفرع في قاعدة البيانات</button>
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
      }, 'تمت إضافة الفرع بنجاح ✓');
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
          <span class="info-chip" dir="ltr">${esc(app.phone)}</span>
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
      btn.addEventListener('click', async () => {
        const [id, act] = btn.dataset.waAct.split('::');
        if (act === 'delete') {
          if (!confirm('حذف هذا الطلب وصوره نهائياً؟')) return;
          await runAction('web_app_delete', { id }, 'تم حذف الطلب نهائياً');
        } else {
          await runAction('web_app_review', { id, status: act }, 'تم تحديث حالة الطلب ✓');
        }
      });
    });
  }

  // ============================================================================
  // 5. APPS, RELEASES, WEBSITE CMS & NOTIFICATIONS (التطبيقات والموقع)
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
        <button type="button" class="subtab-pill ${tab === 'notify' ? 'active' : ''}" data-at="notify">إشعارات الشركاء</button>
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
          <div class="field">
            <label>رسالة الصيانة (تظهر عند إيقاف أي تطبيق أو الموقع)</label>
            <input class="input" id="ac-maint-msg" value="${esc(ac.maintenance_message_ar)}">
          </div>
          <hr style="border:0;border-top:1px solid var(--border);">
          <h3 style="font-size:0.94rem;">إعدادات التوصيل والعمولات (قاعدة البيانات الحية)</h3>
          <div class="form-grid-2">
            <div class="field"><label>الحد الأدنى لرسوم التوصيل (ج.م — لا يقل عن 50)</label><input class="input num" type="number" min="50" step="1" id="ps-min-fee" value="${Number(ps.min_delivery_fee || 50)}"></div>
            <div class="field"><label>المسافة الأساسية (كم)</label><input class="input num" type="number" min="0" step="0.5" id="ps-base-km" value="${Number(ps.base_distance_km || 3)}"></div>
            <div class="field"><label>سعر الكيلو الإضافي (ج.م)</label><input class="input num" type="number" min="0" step="0.5" id="ps-extra-km" value="${Number(ps.price_per_extra_km || 8)}"></div>
            <div class="field"><label>عمولة المطعم % (اتركه فارغاً إن لم تُفعل)</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-rest-comm" value="${ps.restaurant_commission_percent ?? ''}"></div>
            <div class="field"><label>عمولة المندوب %</label><input class="input num" type="number" min="0" max="100" step="0.5" id="ps-drv-comm" value="${ps.driver_commission_percent ?? ''}"></div>
          </div>
          <button type="submit" class="btn btn-primary">حفظ جميع إعدادات التطبيقات والتسعير ✓</button>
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
            maintenance_message_ar: document.getElementById('ac-maint-msg').value.trim()
          },
          platformSettings: {
            min_delivery_fee: Number(document.getElementById('ps-min-fee').value),
            base_distance_km: Number(document.getElementById('ps-base-km').value),
            price_per_extra_km: Number(document.getElementById('ps-extra-km').value),
            restaurant_commission_percent: document.getElementById('ps-rest-comm').value,
            driver_commission_percent: document.getElementById('ps-drv-comm').value
          },
          auditNote: 'تحديث مفاتيح التطبيقات وإعدادات التسعير'
        }, 'تم حفظ الإعدادات وتطبيقها في قاعدة البيانات ✓');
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
        await runAction('app_controls_save', { appControls: { app_releases: nextRel }, auditNote: `تحديث إصدار ${key}` }, 'تم نشر إصدار التطبيق على الموقع بنجاح ✓');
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
          <button type="submit" class="btn btn-primary">حفظ تحديثات الموقع العام ✓</button>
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
        }, 'تم تحديث الموقع العام في قاعدة البيانات ✓');
      });
    } else if (tab === 'notify') {
      body.innerHTML = `
        <form id="notify-form" class="panel">
          <h2>إرسال إشعار فوري لتطبيق الشركاء والمطاعم</h2>
          <div class="field">
            <label>المستهدف</label>
            <select class="select" id="nf-target">
              <option value="">كل المطاعم والسوبر ماركت (${state.restaurants.length})</option>
              ${state.restaurants.map(r => `<option value="${esc(r.id)}">${esc(r.name_ar)}</option>`).join('')}
            </select>
          </div>
          <div class="field"><label>عنوان الإشعار</label><input class="input" id="nf-title" required placeholder="مثلاً: تحديث مهم للتوصيل"></div>
          <div class="field"><label>نص الرسالة</label><textarea class="input" rows="3" id="nf-body" required placeholder="اكتب تفاصيل الإشعار..."></textarea></div>
          <button type="submit" class="btn btn-primary">إرسال الإشعار الآن ✓</button>
        </form>`;
      body.querySelector('#notify-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await runAction('restaurant_notify', {
          restaurantId: document.getElementById('nf-target').value || null,
          title_ar: document.getElementById('nf-title').value.trim(),
          body_ar: document.getElementById('nf-body').value.trim()
        }, null, false);
        if (res) { toast(`تم إرسال الإشعار إلى ${res.count} شريك ✓`, 'success'); e.target.reset(); }
      });
    }
  }

  // ============================================================================
  // 6. SYSTEM: OWNER ADMINS, AUDIT LOG & BULK CLEANUP (الإدارة والنظام)
  // ============================================================================
  function renderSystemView(root) {
    const isOwner = Boolean(state.me?.isOwner);
    const tab = isOwner ? subTab.system : 'audit';

    root.innerHTML = `
      <div class="subtabs-bar">
        ${isOwner ? `<button type="button" class="subtab-pill ${tab === 'admins' ? 'active' : ''}" data-st="admins">المشرفون (${state.admins.length})</button>` : ''}
        <button type="button" class="subtab-pill ${tab === 'audit' ? 'active' : ''}" data-st="audit">سجل التدقيق (${state.auditLogs.length})</button>
        ${isOwner ? `<button type="button" class="subtab-pill ${tab === 'cleanup' ? 'active' : ''}" data-st="cleanup">حذف وتنظيف البيانات</button>` : ''}
      </div>
      <div id="sys-tab-body"></div>`;

    root.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => { subTab.system = b.dataset.st; renderSystemView(root); }));
    const body = root.querySelector('#sys-tab-body');

    if (tab === 'admins' && isOwner) {
      body.innerHTML = `
        <form id="add-admin-form" class="panel">
          <h2>إضافة مشرف بحساب Google الرسمي (للمالك فقط)</h2>
          <p style="font-size:0.82rem;color:var(--text-muted);">أي بريد Gmail تضيفه هنا ستظهر له خانة «لوحة التحكم» تلقائياً على أي هاتف أو جهاز عند دخوله بحساب Google.</p>
          <div class="form-grid-2">
            <div class="field"><label>بريد Google (Gmail)</label><input class="input" type="email" dir="ltr" id="adm-email" required placeholder="name@gmail.com"></div>
            <div class="field"><label>الاسم</label><input class="input" id="adm-name" required placeholder="اسم المشرف"></div>
          </div>
          <div class="field"><label>الدور</label><input class="input" id="adm-role" value="مشرف تشغيل ومتابعة"></div>
          <button type="submit" class="btn btn-primary">+ إضافة المشرف إلى قاعدة البيانات</button>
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
        }, 'تمت إضافة المشرف بنجاح ✓');
        if (ok) e.target.reset();
      });
      body.querySelectorAll('[data-adm-tog]').forEach(b => b.addEventListener('click', () => {
        const [adminId, next] = b.dataset.admTog.split('::');
        runAction('admin_toggle', { adminId, is_active: next === 'true' }, 'تم تحديث حالة المشرف');
      }));
      body.querySelectorAll('[data-adm-del]').forEach(b => b.addEventListener('click', async () => {
        if (!confirm('حذف صلاحية هذا المشرف نهائياً؟')) return;
        await runAction('admin_delete', { adminId: b.dataset.admDel }, 'تم حذف المشرف');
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
      body.querySelector('#clear-audit-btn')?.addEventListener('click', async () => {
        if (!confirm('مسح جميع سجلات التدقيق؟')) return;
        await runAction('audit_clear', {}, 'تم مسح سجل التدقيق');
      });
    } else if (tab === 'cleanup' && isOwner) {
      body.innerHTML = `
        <div class="panel" style="border-color:rgba(220,38,38,0.35);">
          <h2>تنظيف وحذف البيانات المجمّعة (قاعدة البيانات الحية)</h2>
          <p style="font-size:0.84rem;color:var(--text-muted);">يمكنك حذف أي سجل فردي (مندوب / مستند / مطعم / فرع / طلب / منطقة) من صفحته، أو استخدام أدوات التنظيف السريعة التالية:</p>
          <div class="entity-grid">
            <div class="entity-card">
              <strong>طلبات الموقع المرفوضة</strong>
              <small>يحذف طلبات الانضمام المرفوضة الواردة من الموقع العام.</small>
              <button type="button" class="btn btn-sm btn-danger" data-clean="rejected_web_apps">حذف المرفوضة</button>
            </div>
            <div class="entity-card">
              <strong>كل طلبات الموقع العام</strong>
              <small>تصفير كامل لقائمة طلبات الموقع العام.</small>
              <button type="button" class="btn btn-sm btn-danger" data-clean="all_web_apps">تصفير طلبات الموقع</button>
            </div>
            <div class="entity-card">
              <strong>تذاكر الدعم المغلقة</strong>
              <small>حذف تذاكر الدعم الفني المحلولة والمغلقة.</small>
              <button type="button" class="btn btn-sm btn-danger" data-clean="closed_tickets">حذف المغلقة</button>
            </div>
            <div class="entity-card">
              <strong>حذف جميع مناطق التشغيل</strong>
              <small>إزالة كافة الزونات المرسومة للبدء من جديد.</small>
              <button type="button" class="btn btn-sm btn-danger" data-clean="all_zones">حذف كل المناطق</button>
            </div>
          </div>
        </div>`;
      body.querySelectorAll('[data-clean]').forEach(b => b.addEventListener('click', async () => {
        if (!confirm('تأكيد الحذف النهائي من قاعدة البيانات؟ لا يمكن التراجع عن هذه العملية.')) return;
        await runAction('bulk_cleanup', { scope: b.dataset.clean }, 'تم تنظيف البيانات بنجاح ✓');
      }));
    }
  }

  // ============================================================================
  // INIT
  // ============================================================================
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
      window.SekkaAuth.signOut();
      toast('تم تسجيل الخروج بنجاح');
    });
  });
})();
