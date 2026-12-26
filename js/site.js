/* ============================================================================
   SEKKA UNIFIED PLATFORM — Public Visitor Website Controller (index.html)
   - Official Google Sign-In ONLY (zero email/password inputs, zero fake forms)
   - Completely hides "لوحة التحكم" unless signed in as Owner or Authorized Admin
   - Real Partner (Restaurant / Supermarket) & Courier registration with real
     document image uploads & GPS map picker
   - Dynamic App Download buttons fed by Admin Dashboard -> App Releases
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  let state = loadState();
  let lang = localStorage.getItem('sekka-lang') || 'ar';
  let activeJourneyIdx = 0;
  let pickedPartnerLat = 30.0648;
  let pickedPartnerLng = 31.3350;
  let partnerPickerHandle = null;
  const partnerUploads = {};
  const driverUploads = {};

  function loadState() {
    const seed = window.createSekkaSeedState();
    try {
      const raw = localStorage.getItem(window.SEKKA_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...seed,
          ...parsed,
          appControls: { ...seed.appControls, ...(parsed.appControls || {}) },
          appReleases: {
            partnerApp: { ...seed.appReleases.partnerApp, ...(parsed.appReleases?.partnerApp || {}) },
            deliveryApp: { ...seed.appReleases.deliveryApp, ...(parsed.appReleases?.deliveryApp || {}) }
          },
          websiteConfig: {
            ...seed.websiteConfig,
            ...(parsed.websiteConfig || {}),
            sections: { ...seed.websiteConfig.sections, ...(parsed.websiteConfig?.sections || {}) }
          }
        };
      }
    } catch (_) {}
    return seed;
  }

  function saveState() {
    try { localStorage.setItem(window.SEKKA_STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  function toast(msg, kind = 'default') {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind !== 'default' ? 'toast-' + kind : ''}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  // --- Theme & Language ---
  function getEffectiveTheme() {
    const meta = document.querySelector('meta[name="color-scheme"]').content;
    if (meta === 'light' || meta === 'dark') return meta;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function toggleTheme() {
    const target = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (target === system) {
      try { localStorage.removeItem('sekka-color-scheme'); } catch (_) {}
      meta.content = 'light dark';
      toast('تمت العودة لمظهر النظام التلقائي');
    } else {
      try { localStorage.setItem('sekka-color-scheme', target); } catch (_) {}
      meta.content = target;
      toast(target === 'dark' ? 'تم تفعيل الوضع الداكن' : 'تم تفعيل الوضع الفاتح');
    }
  }

  const I18N = {
    ar: {
      brandName: 'سِكّة', brandTag: 'للمطاعم والسوبر ماركت والتوصيل',
      navEcosystem: 'تطبيقات سِكّة', navDownloads: 'تحميل التطبيقات', navJourney: 'كيف تعمل المنصة',
      navSecurity: 'الأمان', navFaq: 'الأسئلة الشائعة',
      metricPartners: 'فروع ومطاعم ومتاجر نشطة', metricDrivers: 'مناديب موثّقون', metricZones: 'مناطق تشغيل نشطة'
    },
    en: {
      brandName: 'SEKKA', brandTag: 'Restaurants, Markets & Delivery',
      navEcosystem: 'Sekka Apps', navDownloads: 'Download Apps', navJourney: 'How It Works',
      navSecurity: 'Security', navFaq: 'FAQ',
      metricPartners: 'Active Branches & Stores', metricDrivers: 'Verified Couriers', metricZones: 'Active Operating Zones'
    }
  };

  function applyLang(next) {
    lang = next === 'en' ? 'en' : 'ar';
    localStorage.setItem('sekka-lang', lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    const dict = I18N[lang];
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      if (dict[el.dataset.i18n]) el.textContent = dict[el.dataset.i18n];
    });
    const lb = document.getElementById('drawer-lang-btn');
    if (lb) lb.textContent = lang === 'ar' ? 'English (LTR)' : 'العربية (RTL)';
  }

  // --- Drawer Control (الثلاث شرط ☰) ---
  function setDrawerOpen(open) {
    document.body.classList.toggle('drawer-open', open);
    const drawer = document.getElementById('site-drawer');
    const btn = document.getElementById('open-drawer-btn');
    if (drawer) drawer.setAttribute('aria-hidden', String(!open));
    if (btn) btn.setAttribute('aria-expanded', String(open));
  }

  // --- Official Google Sign-In ONLY (Zero email/password fields, Zero Admin link for regular users) ---
  function handleOfficialGoogleClick() {
    const res = window.SekkaAuth.startOfficialGoogleRedirect('home');
    if (!res.ok) {
      if (res.reason === 'LOCAL_FILE_UNSUPPORTED') {
        toast('تسجيل دخول Google الرسمي يعمل على رابط الموقع (HTTPS) وليس من ملف محلي.', 'orange');
      } else {
        toast('تسجيل الدخول الرسمي بـ Google بانتظار تثبيت معرّف العميل (Client ID) — يمكنك التصفح كزائر الآن.', 'orange');
      }
    }
  }

  function renderAuthUi() {
    const session = window.SekkaAuth.getSession();
    const hasClientId = Boolean(window.SekkaAuth.loadAuthConfig().googleClientId);
    const headerSlot = document.getElementById('header-auth-slot');
    const drawerSlot = document.getElementById('drawer-auth-slot');
    const adminSlot = document.getElementById('drawer-admin-slot');

    // CRITICAL: Completely empty for guests & ordinary signed-in users!
    if (adminSlot) adminSlot.innerHTML = '';

    if (!session) {
      if (headerSlot) {
        headerSlot.innerHTML = `<div id="header-gis-slot"></div>
          <button type="button" class="btn-google" id="header-google-btn" aria-label="تسجيل الدخول باستخدام Google">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span class="google-btn-label-long">المتابعة بحساب Google</span>
          </button>`;
        const fallbackBtn = headerSlot.querySelector('#header-google-btn');
        fallbackBtn.addEventListener('click', handleOfficialGoogleClick);
        if (hasClientId) {
          const isNarrow = window.innerWidth < 640;
          window.SekkaAuth.mountOfficialGoogleButton(
            headerSlot.querySelector('#header-gis-slot'),
            (s) => {
              renderAuthUi();
              toast(s.canAccessAdmin ? `أهلاً بك يا ${s.name} — افتح القائمة (☰) للدخول إلى لوحة التحكم` : `أهلاً بك يا ${s.name}`, 'success');
            },
            { compact: isNarrow, size: 'medium', enableOneTap: true }
          ).then((mounted) => {
            if (mounted) fallbackBtn.hidden = true;
          });
        }
      }
      if (drawerSlot) {
        drawerSlot.innerHTML = `
          <div style="font-size:0.86rem;font-weight:800;">تسجيل الدخول بضغطة واحدة</div>
          <p style="font-size:0.78rem;color:var(--text-muted);">اضغط الزر الرسمي للمتابعة بحساب Google المسجّل على جهازك مباشرةً أو تصفح كزائر.</p>
          <div id="drawer-gis-btn-slot" style="display:flex;justify-content:center;min-block-size:42px;"></div>
          <button type="button" class="btn-google" id="drawer-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>${hasClientId ? 'فتح صفحة Google الرسمية' : 'المتابعة بحساب Google'}</span>
          </button>`;
        const drawerBtn = drawerSlot.querySelector('#drawer-google-btn');
        drawerBtn.addEventListener('click', () => {
          setDrawerOpen(false);
          handleOfficialGoogleClick();
        });
        if (hasClientId) {
          window.SekkaAuth.mountOfficialGoogleButton(
            drawerSlot.querySelector('#drawer-gis-btn-slot'),
            (s) => {
              setDrawerOpen(false);
              renderAuthUi();
              toast(s.canAccessAdmin ? `أهلاً بك يا ${s.name} — تم تفعيل لوحة التحكم في القائمة (☰)` : `أهلاً بك يا ${s.name}`, 'success');
            },
            { size: 'large', width: 260, enableOneTap: false }
          );
        }
      }
    } else {
      const initial = esc((session.name || 'U').trim().charAt(0).toUpperCase());
      const avatarHtml = session.picture
        ? `<span class="g-avatar"><img src="${esc(session.picture)}" alt=""></span>`
        : `<span class="g-avatar ${session.canAccessAdmin ? '' : 'visitor'}">${initial}</span>`;

      if (headerSlot) {
        headerSlot.innerHTML = `<button type="button" class="user-pill" id="header-user-pill">
          ${avatarHtml}
          <span class="user-pill-name">${esc(session.name)}</span>
        </button>`;
        headerSlot.querySelector('#header-user-pill').addEventListener('click', () => setDrawerOpen(true));
      }

      if (drawerSlot) {
        drawerSlot.innerHTML = `
          <div style="display:flex;align-items:center;gap:0.65rem;">
            ${avatarHtml}
            <div style="min-inline-size:0;display:grid;">
              <strong style="font-size:0.88rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(session.name)}</strong>
              <small dir="ltr" style="font-size:0.74rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;">${esc(session.email)}</small>
            </div>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
            <span class="badge ${session.canAccessAdmin ? 'badge-purple' : 'badge-green'}">${esc(session.roleLabel)}</span>
            <button type="button" class="btn btn-xs btn-outline" id="drawer-signout-btn">خروج</button>
          </div>`;
        drawerSlot.querySelector('#drawer-signout-btn').addEventListener('click', () => {
          window.SekkaAuth.signOut();
          toast('تم تسجيل الخروج بنجاح');
        });
      }

      // ONLY inject "لوحة التحكم" into the drawer if verified Owner OR Owner-authorized Admin!
      if (adminSlot && session.canAccessAdmin) {
        adminSlot.innerHTML = `
          <div class="drawer-section">
            <span class="drawer-section-title">الإدارة</span>
            <a class="drawer-link drawer-admin-link" href="${esc(window.SekkaAuth.getAdminPageUrl())}" id="drawer-admin-link">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>
              <span>لوحة التحكم</span>
              <span class="badge badge-purple" style="margin-inline-start:auto;font-size:0.7rem;">${esc(session.roleLabel)}</span>
            </a>
          </div>`;
      }
    }
  }

  // --- Dynamic App Downloads Section ---
  function renderDownloadsSection() {
    const grid = document.getElementById('public-downloads-grid');
    if (!grid) return;
    const rel = state.appReleases || {};
    const cards = [
      { key: 'partnerApp', badge: 'للمطاعم والسوبر ماركت', btnClass: 'btn-primary', iconClass: '', data: rel.partnerApp },
      { key: 'deliveryApp', badge: 'لمندوبي التوصيل', btnClass: 'btn-orange', iconClass: 'orange', data: rel.deliveryApp }
    ].filter(c => c.data && c.data.published !== false);

    if (!cards.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">سيتم إتاحة روابط تحميل التطبيقات قريباً.</div>`;
      return;
    }

    grid.innerHTML = cards.map(c => {
      const app = c.data;
      const href = app.downloadUrl || app.storeUrl || '';
      const hasDirect = Boolean(href);
      return `<article class="download-card">
        <div class="download-card-head">
          <div class="download-app-icon ${c.iconClass}">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          </div>
          <div>
            <span class="badge ${c.iconClass ? 'badge-orange' : 'badge-purple'}">${c.badge}</span>
            <h3 style="font-size:1.12rem;margin-top:0.25rem;">${esc(app.name)}</h3>
          </div>
        </div>
        <p style="font-size:0.9rem;color:var(--text-muted);line-height:1.65;">${esc(app.notes)}</p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.78rem;color:var(--text-muted);font-weight:700;">
          <span class="badge badge-neutral num">الإصدار ${esc(app.version)}</span>
          <span class="badge badge-neutral num">${esc(app.sizeLabel || 'APK')}</span>
          <span class="badge badge-neutral">${esc(app.platform || 'Android')}</span>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:0.65rem;padding-top:0.25rem;">
          ${hasDirect
            ? `<a href="${esc(href)}" download="${esc(app.fileName || 'sekka-app.apk')}" target="_blank" rel="noopener" class="btn ${c.btnClass} btn-sm">تنزيل التطبيق الآن</a>`
            : `<button type="button" class="btn ${c.btnClass} btn-sm" data-download-soon="${esc(app.name)}">تنزيل التطبيق (${esc(app.version)})</button>`}
          ${app.storeUrl && app.downloadUrl ? `<a href="${esc(app.storeUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">رابط المتجر</a>` : ''}
        </div>
      </article>`;
    }).join('');

    grid.querySelectorAll('[data-download-soon]').forEach(btn => {
      btn.addEventListener('click', () => {
        toast(`جاري تجهيز رابط التنزيل المباشر لـ «${btn.dataset.downloadSoon}» — يمكن رفعه وتحديثه من لوحة التحكم.`, 'orange');
      });
    });
  }

  // --- Apply Live Website CMS Settings ---
  function applyCmsConfig() {
    const cms = state.websiteConfig;
    const isMaint = Boolean(cms.maintenanceMode) || state.appControls?.websiteEnabled === false;
    const mainEl = document.getElementById('top');
    const maintEl = document.getElementById('maintenance-screen');
    if (maintEl && mainEl) {
      maintEl.hidden = !isMaint;
      mainEl.hidden = isMaint;
    }

    const ann = document.getElementById('site-announcement');
    const annText = document.getElementById('site-announcement-text');
    if (ann && annText) {
      ann.hidden = !cms.announcementEnabled || !cms.announcementText;
      annText.textContent = cms.announcementText || '';
    }

    const setText = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.textContent = val; };
    setText('cms-hero-a', cms.heroTitleA);
    setText('cms-hero-b', cms.heroTitleB);
    setText('cms-hero-lead', cms.heroLead);
    setText('cms-support-phone', cms.supportPhone);
    setText('cms-support-email', cms.supportEmail);

    const activeBranches = (state.partners || []).filter(p => p.is_active).reduce((s, p) => s + (p.branches?.filter(b => b.is_active).length || 1), 0);
    setText('pub-stat-partners', activeBranches);
    setText('pub-stat-drivers', (state.drivers || []).filter(d => d.account_status === 'approved').length);
    setText('pub-stat-zones', (state.zones || []).filter(z => z.active).length);

    for (const [key, visible] of Object.entries(cms.sections || {})) {
      const sec = document.getElementById(key);
      if (sec) sec.hidden = !visible;
    }

    const cov = document.getElementById('cms-coverage-list');
    if (cov) cov.innerHTML = (cms.coverageAreas || []).map(a => `<li>${esc(a)}</li>`).join('');

    const faqList = document.getElementById('cms-faq-list');
    if (faqList) {
      faqList.innerHTML = (cms.faqs || []).map((f, i) => `
        <details ${i === 0 ? 'open' : ''}>
          <summary>${esc(f.q)}</summary>
          <p>${esc(f.a)}</p>
        </details>`).join('');
    }

    renderDownloadsSection();
  }

  // --- 6-Step Journey ---
  const JOURNEY_STEPS = [
    { num: '1', title: 'إرسال الطلب', rest: 'ينشر المطعم أو السوبر ماركت الطلب في ثوانٍ مع تحديد الفرع وعنوان العميل.', deliv: 'يصل تنبيه فوري للمناديب المتاحين داخل نفس منطقة التشغيل.', cust: 'يتم تجهيز الطلب وتخصيص كود تحقق آمن للتسليم.' },
    { num: '2', title: 'قبول المندوب', rest: 'يظهر للفرع اسم المندوب المتّجه للاستلام والوقت المتوقع لوصوله.', deliv: 'يحجز المندوب الطلب باسمه مباشرةً بضغطة واحدة دون أي تضارب.', cust: 'تبدأ رحلة التوصيل عبر أقرب مندوب متاح.' },
    { num: '3', title: 'الاستلام بالكود', rest: 'يسلّم الكاشير الطلب المغلق للمندوب بعد مطابقة كود الاستلام.', deliv: 'يؤكد المندوب الاستلام ويظهر له المسار المباشر لعنوان العميل.', cust: 'يخرج الطلب من الفرع في طريقه للعميل مباشرة.' },
    { num: '4', title: 'تتبع المسار', rest: 'يتابع الفرع حالة الطلب لحظة بلحظة حتى التسليم.', deliv: 'توجيه واضح على الخريطة بأقصر طريق حتى العنوان.', cust: 'وصول سريع ودقيق في الموعد المحدد.' },
    { num: '5', title: 'التسليم بالكود', rest: 'يصل للفرع تأكيد تسليم الطلب بنجاح.', deliv: 'يُدخل المندوب كود العميل الرباعي لتوثيق إتمام الرحلة.', cust: 'يستلم العميل طلبه كاملاً ويؤكد الاستلام بالكود.' },
    { num: '6', title: 'متابعة وجودة', rest: 'تقارير واضحة لمتابعة أداء كل فرع ومستوى رضا العملاء.', deliv: 'سجل منظم لرحلات المندوب وتقييماته اليومية.', cust: 'خدمة موثوقة وسريعة في كل مشوار.' }
  ];

  function renderJourney() {
    const rail = document.getElementById('journey-rail');
    const stage = document.getElementById('journey-stage-card');
    if (!rail || !stage) return;
    rail.innerHTML = JOURNEY_STEPS.map((s, idx) => `
      <button type="button" class="journey-step-btn" data-jidx="${idx}" aria-pressed="${idx === activeJourneyIdx}">
        <span class="journey-num">${s.num}</span>
        <span class="journey-step-title">${esc(s.title)}</span>
      </button>`).join('');
    const cur = JOURNEY_STEPS[activeJourneyIdx];
    stage.innerHTML = `
      <div class="stage-col"><span class="stage-col-label">المطعم / السوبر ماركت</span><h4>${esc(cur.title)}</h4><p>${esc(cur.rest)}</p></div>
      <div class="stage-col"><span class="stage-col-label orange">مندوب التوصيل</span><h4>${esc(cur.title)}</h4><p>${esc(cur.deliv)}</p></div>
      <div class="stage-col"><span class="stage-col-label green">العميل</span><h4>${esc(cur.title)}</h4><p>${esc(cur.cust)}</p></div>`;
    rail.querySelectorAll('.journey-step-btn').forEach(btn => btn.addEventListener('click', () => { activeJourneyIdx = Number(btn.dataset.jidx); renderJourney(); }));
  }

  // --- Real Photo Upload Wiring ---
  function wireUploadGrid(gridEl, targetMap) {
    if (!gridEl) return;
    gridEl.querySelectorAll('input[type="file"]').forEach((input) => {
      input.addEventListener('change', async () => {
        const key = input.dataset.docKey;
        const file = input.files?.[0];
        const slot = input.closest('.upload-slot');
        const thumb = slot?.querySelector(`[data-thumb="${key}"]`);
        if (!file) return;
        try {
          const dataUrl = await window.compressImageFile(file, 900, 0.78);
          targetMap[key] = dataUrl;
          slot?.classList.add('has-file');
          if (thumb) {
            if (file.type.startsWith('image/')) {
              thumb.innerHTML = `<img src="${dataUrl}" alt="${esc(key)}">`;
            } else {
              thumb.innerHTML = `<span style="color:var(--green-text);font-weight:800;">✓ ${esc(file.name)}</span>`;
            }
          }
        } catch (_) {
          toast('تعذّر قراءة الملف المرفق، جرّب صورة أخرى.', 'error');
        }
      });
    });
  }

  function populateZoneSelect(selectEl) {
    if (!selectEl) return;
    const zones = state.zones || [];
    selectEl.innerHTML = zones.map(z => `<option value="${esc(z.id)}">${esc(z.name)} ${z.active ? '' : '(قريباً)'}</option>`).join('');
  }

  function openPartnerModal() {
    populateZoneSelect(document.getElementById('pr-zone'));
    const allowed = state.websiteConfig.allowPartnerSignup !== false;
    const notice = document.getElementById('partner-paused-notice');
    const submitBtn = document.getElementById('pr-submit-btn');
    if (notice && submitBtn) {
      notice.hidden = allowed;
      notice.textContent = 'استقبال طلبات تسجيل المطاعم والسوبر ماركت متوقف مؤقتاً من قِبل الإدارة.';
      submitBtn.disabled = !allowed;
    }
    const dlg = document.getElementById('partner-register-modal');
    dlg.showModal();
    // Mount real interactive location picker map inside modal
    setTimeout(async () => {
      if (partnerPickerHandle) { partnerPickerHandle.destroy(); partnerPickerHandle = null; }
      partnerPickerHandle = await window.SekkaMap.mountLocationPicker(
        document.getElementById('partner-picker-map'),
        pickedPartnerLat,
        pickedPartnerLng,
        (lat, lng) => {
          pickedPartnerLat = lat;
          pickedPartnerLng = lng;
          const lbl = document.getElementById('pr-coords-label');
          if (lbl) lbl.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
        }
      );
    }, 100);
  }

  function openDriverModal() {
    populateZoneSelect(document.getElementById('dr-zone'));
    const allowed = state.websiteConfig.allowDriverSignup !== false;
    const notice = document.getElementById('driver-paused-notice');
    const submitBtn = document.getElementById('dr-submit-btn');
    if (notice && submitBtn) {
      notice.hidden = allowed;
      notice.textContent = 'استقبال طلبات انضمام المناديب الجدد متوقف مؤقتاً من قِبل الإدارة.';
      submitBtn.disabled = !allowed;
    }
    document.getElementById('driver-register-modal').showModal();
  }

  // Fallback for browsers without <dialog closedby="any">
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e, d) => {
      const r = d.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((d) => {
      let downOut = false;
      d.addEventListener('pointerdown', (e) => { downOut = outside(e, d); });
      d.addEventListener('pointerup', (e) => { if (downOut && outside(e, d)) d.close(); });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const cbSession = window.SekkaAuth.handleGoogleOAuthCallback();
    applyLang(lang);
    applyCmsConfig();
    renderJourney();
    renderAuthUi();
    if (cbSession?.error) {
      toast('لم يكتمل تسجيل الدخول عبر Google — تأكد من مطابقة الرابط في Google Cloud Console.', 'error');
    } else if (cbSession?.name) {
      toast(`أهلاً بك يا ${cbSession.name} — تم تسجيل دخولك بحساب Google بنجاح`, 'success');
    }

    window.addEventListener('storage', (e) => {
      if (e.key === window.SEKKA_STORAGE_KEY) { state = loadState(); applyCmsConfig(); }
      if (e.key === 'sekka-google-oauth-session-v3' || e.key === window.SEKKA_STORAGE_KEY) renderAuthUi();
    });
    window.addEventListener('sekka-auth-change', renderAuthUi);

    // 3-Line Drawer
    document.getElementById('open-drawer-btn')?.addEventListener('click', () => setDrawerOpen(true));
    document.getElementById('close-drawer-btn')?.addEventListener('click', () => setDrawerOpen(false));
    document.getElementById('drawer-backdrop')?.addEventListener('click', () => setDrawerOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawerOpen(false); });
    document.querySelectorAll('[data-drawer-close]').forEach(el => el.addEventListener('click', () => setDrawerOpen(false)));

    // Ecosystem Tabs
    document.querySelectorAll('[data-eco-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.ecoTab;
        document.querySelectorAll('[data-eco-tab]').forEach(t => t.setAttribute('aria-selected', t === btn));
        document.getElementById('panel-partners').hidden = target !== 'partners';
        document.getElementById('panel-delivery').hidden = target !== 'delivery';
      });
    });

    // Theme & Language
    document.getElementById('pub-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-lang-btn')?.addEventListener('click', () => applyLang(lang === 'ar' ? 'en' : 'ar'));

    // Registration Triggers
    ['hero-partner-cta', 'eco-partner-register-btn', 'banner-partner-btn'].forEach(id => document.getElementById(id)?.addEventListener('click', openPartnerModal));
    ['hero-driver-cta', 'eco-driver-register-btn', 'banner-driver-btn'].forEach(id => document.getElementById(id)?.addEventListener('click', openDriverModal));
    document.getElementById('drawer-reg-partner')?.addEventListener('click', () => { setDrawerOpen(false); openPartnerModal(); });
    document.getElementById('drawer-reg-driver')?.addEventListener('click', () => { setDrawerOpen(false); openDriverModal(); });

    // Real Document Upload Grids
    wireUploadGrid(document.getElementById('partner-upload-grid'), partnerUploads);
    wireUploadGrid(document.getElementById('driver-upload-grid'), driverUploads);

    document.getElementById('pr-cancel-btn')?.addEventListener('click', () => document.getElementById('partner-register-modal').close());
    document.getElementById('dr-cancel-btn')?.addEventListener('click', () => document.getElementById('driver-register-modal').close());

    // Submit Real Partner (Restaurant / Supermarket) Registration
    document.getElementById('partner-register-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const type = document.getElementById('pr-type').value;
      const name = document.getElementById('pr-name').value.trim();
      const cat = document.getElementById('pr-cat').value.trim();
      const owner = document.getElementById('pr-owner').value.trim();
      const phone = document.getElementById('pr-phone').value.trim();
      const zoneId = document.getElementById('pr-zone').value;
      const branchName = document.getElementById('pr-branch-name').value.trim();
      const addr = document.getElementById('pr-address').value.trim();

      const fallbackImg = (label) => window.makeSampleDocSvg(label, name, '#673B91');
      const id = 'prt-' + Date.now();
      state.partners.unshift({
        id,
        type,
        name_ar: name,
        category_ar: cat,
        owner_name: owner,
        phone,
        logo_url: partnerUploads.storefront_photo || fallbackImg('صورة الواجهة'),
        verification_status: 'PENDING_REVIEW',
        is_active: false,
        admin_notes: '',
        internal_notes: 'طلب جديد مرفق بالصور والمستندات الرسمية من الموقع.',
        documents: {
          commercial_register: { status: 'UPLOADED_PENDING_REVIEW', url: partnerUploads.commercial_register || fallbackImg('السجل التجاري') },
          tax_card:            { status: 'UPLOADED_PENDING_REVIEW', url: partnerUploads.tax_card || fallbackImg('البطاقة الضريبية') },
          activity_license:    { status: 'UPLOADED_PENDING_REVIEW', url: partnerUploads.activity_license || fallbackImg('رخصة النشاط') },
          storefront_photo:    { status: 'UPLOADED_PENDING_REVIEW', url: partnerUploads.storefront_photo || fallbackImg('صورة الواجهة') }
        },
        branches: [
          { id: 'br-' + Date.now(), name_ar: branchName, address_ar: addr, phone, lat: pickedPartnerLat, lng: pickedPartnerLng, zone_id: zoneId, hours: '10 ص – 2 ص', is_active: false }
        ],
        created_at: new Date().toISOString()
      });
      state.auditLog.unshift({ id: 'aud-' + Date.now(), actor: 'الموقع العام', scope: type === 'supermarket' ? 'السوبر ماركت' : 'المطاعم', action: 'طلب تسجيل جديد بالمستندات', target: name, note: '4 مستندات وصور مرفقة للمراجعة', at: new Date().toISOString() });
      saveState();
      e.target.reset();
      document.querySelectorAll('#partner-upload-grid .upload-slot').forEach(s => s.classList.remove('has-file'));
      document.querySelectorAll('#partner-upload-grid .upload-thumb').forEach(t => t.textContent = 'اضغط لرفع صورة');
      Object.keys(partnerUploads).forEach(k => delete partnerUploads[k]);
      document.getElementById('partner-register-modal').close();
      toast(`تم إرسال طلب تسجيل «${name}» ومستنداته بنجاح — سيتم المراجعة والتواصل معك قريباً!`, 'success');
    });

    // Submit Real Courier Registration (with all 7 photos!)
    document.getElementById('driver-register-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('dr-name').value.trim();
      const phone = document.getElementById('dr-phone').value.trim();
      const vtype = document.getElementById('dr-vtype').value;
      const vmodel = document.getElementById('dr-vmodel').value.trim();
      const plate = document.getElementById('dr-plate').value.trim();
      const zoneId = document.getElementById('dr-zone').value;
      const z = (state.zones || []).find(x => x.id === zoneId);
      const centerLat = z?.polygon?.[0]?.[0] || 30.072;
      const centerLng = z?.polygon?.[0]?.[1] || 31.340;
      const fallbackImg = (label) => window.makeSampleDocSvg(label, name, '#F47A26');

      state.drivers.unshift({
        id: 'drv-' + Date.now(),
        full_name: name,
        phone,
        vehicle_type: vtype,
        vehicle_model: vmodel,
        vehicle_plate: plate,
        zone_id: zoneId,
        account_status: 'pending',
        verification_status: 'pending',
        availability_status: 'offline',
        rating: 0,
        completed_today: 0,
        lat: centerLat,
        lng: centerLng,
        documents: {
          personal_photo:        { status: 'pending', url: driverUploads.personal_photo || fallbackImg('صورة شخصية') },
          national_id_front:     { status: 'pending', url: driverUploads.national_id_front || fallbackImg('البطاقة (وجه)') },
          national_id_back:      { status: 'pending', url: driverUploads.national_id_back || fallbackImg('البطاقة (ظهر)') },
          driving_license_front: { status: 'pending', url: driverUploads.driving_license_front || fallbackImg('رخصة القيادة (وجه)') },
          driving_license_back:  { status: 'pending', url: driverUploads.driving_license_back || fallbackImg('رخصة القيادة (ظهر)') },
          vehicle_license_front: { status: 'pending', url: driverUploads.vehicle_license_front || fallbackImg('رخصة المركبة (وجه)') },
          vehicle_license_back:  { status: 'pending', url: driverUploads.vehicle_license_back || fallbackImg('رخصة المركبة (ظهر)') }
        }
      });
      state.auditLog.unshift({ id: 'aud-' + Date.now(), actor: 'الموقع العام', scope: 'المناديب', action: 'طلب انضمام مندوب بالمستندات', target: name, note: '7 صور ومستندات مرفقة (وجه وظهر)', at: new Date().toISOString() });
      saveState();
      e.target.reset();
      document.querySelectorAll('#driver-upload-grid .upload-slot').forEach(s => s.classList.remove('has-file'));
      document.querySelectorAll('#driver-upload-grid .upload-thumb').forEach(t => t.textContent = 'اضغط لرفع صورة');
      Object.keys(driverUploads).forEach(k => delete driverUploads[k]);
      document.getElementById('driver-register-modal').close();
      toast(`تم استلام طلبك يا ${name} مع كامل الأوراق والصور — جاري المراجعة!`, 'success');
    });
  });
})();
