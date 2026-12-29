/* ============================================================================
   SEKKA UNIFIED PLATFORM — Public Visitor Website Controller (index.html)
   - Official Google Sign-In ONLY (syncs Admin/Owner role with Sekka Cloud API)
   - Completely hides "لوحة التحكم" unless verified Owner or Authorized Admin
   - 100% Live data from Sekka Cloud API (zero fake counts or demo names)
   - Submits real Partner & Courier registrations + real photos straight to Cloud DB
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  let publicState = {
    controls: window.createEmptySekkaState().appControls,
    cities: [],
    zones: [],
    metrics: { activePartners: 0, verifiedDrivers: 0, activeZones: 0, activeCities: 0 }
  };
  let lang = localStorage.getItem('sekka-lang') || 'ar';
  let activeJourneyIdx = 0;
  let pickedPartnerLat = 30.0444;
  let pickedPartnerLng = 31.2357;
  let partnerPickerHandle = null;
  const partnerUploads = {};
  const driverUploads = {};

  function toast(msg, kind = 'default') {
    const stack = document.getElementById('toast-stack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind !== 'default' ? 'toast-' + kind : ''}`;
    el.textContent = msg;
    stack.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  // Self-contained image compression to base64 DataURL for fast mobile upload
  function compressImageFile(file, maxDim = 1000, quality = 0.78) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('NO_FILE'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('READ_FAILED'));
      reader.onload = () => {
        if (!file.type.startsWith('image/')) return resolve(String(reader.result));
        const img = new Image();
        img.onerror = () => resolve(String(reader.result));
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });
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

  function setDrawerOpen(open) {
    document.body.classList.toggle('drawer-open', open);
    const drawer = document.getElementById('site-drawer');
    const btn = document.getElementById('open-drawer-btn');
    if (drawer) drawer.setAttribute('aria-hidden', String(!open));
    if (btn) btn.setAttribute('aria-expanded', String(open));
  }

  // --- Official Google Sign-In ONLY ---
  function handleOfficialGoogleClick() {
    const res = window.SekkaAuth.startOfficialGoogleRedirect('home');
    if (!res.ok) {
      toast('تسجيل الدخول الرسمي بـ Google يعمل عبر رابط الموقع (HTTPS).', 'orange');
    }
  }

  async function afterGoogleSignIn(s) {
    const synced = await window.SekkaApi.syncCurrentUserRole();
    const cur = synced || s;
    renderAuthUi();
    toast(
      cur?.canAccessAdmin
        ? `أهلاً بك يا ${cur.name} — افتح القائمة (☰) للدخول إلى لوحة التحكم`
        : `أهلاً بك يا ${cur?.name || ''}`,
      'success'
    );
  }

  function renderAuthUi() {
    const session = window.SekkaAuth.getSession();
    const headerSlot = document.getElementById('header-auth-slot');
    const drawerSlot = document.getElementById('drawer-auth-slot');
    const adminSlot = document.getElementById('drawer-admin-slot');

    // CRITICAL: Always empty for guests & ordinary users!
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
        window.SekkaAuth.mountOfficialGoogleButton(
          headerSlot.querySelector('#header-gis-slot'),
          afterGoogleSignIn,
          { compact: window.innerWidth < 640, size: 'medium', enableOneTap: true }
        ).then((mounted) => { if (mounted) fallbackBtn.hidden = true; });
      }
      if (drawerSlot) {
        drawerSlot.innerHTML = `
          <div style="font-size:0.86rem;font-weight:800;">تسجيل الدخول بضغطة واحدة</div>
          <p style="font-size:0.78rem;color:var(--text-muted);">اضغط الزر الرسمي للمتابعة بحساب Google المسجّل على جهازك مباشرةً أو تصفح كزائر.</p>
          <div id="drawer-gis-btn-slot" style="display:flex;justify-content:center;min-block-size:42px;"></div>
          <button type="button" class="btn-google" id="drawer-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>فتح صفحة Google الرسمية</span>
          </button>`;
        const drawerFallbackBtn = drawerSlot.querySelector('#drawer-google-btn');
        drawerFallbackBtn.addEventListener('click', () => {
          setDrawerOpen(false);
          handleOfficialGoogleClick();
        });
        // إخفاء الزر الاحتياطي تلقائياً فور ظهور زر جوجل الرسمي لمنع التكرار
        window.SekkaAuth.mountOfficialGoogleButton(
          drawerSlot.querySelector('#drawer-gis-btn-slot'),
          (s) => { setDrawerOpen(false); afterGoogleSignIn(s); },
          { size: 'large', width: 260, enableOneTap: false }
        ).then((mounted) => { if (mounted && drawerFallbackBtn) drawerFallbackBtn.hidden = true; });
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

      // ONLY inject "لوحة التحكم" if verified Owner or Owner-authorized Admin!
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

  // --- Load Live Public Config from Sekka Cloud API ---
  async function loadPublicConfig() {
    try {
      const res = await window.SekkaApi.publicCall('public_config');
      if (res.controls) {
        const empty = window.createEmptySekkaState().appControls;
        publicState.controls = {
          ...empty,
          ...res.controls,
          website_cms: { ...empty.website_cms, ...(res.controls.website_cms || {}) },
          app_releases: {
            partnerApp: { ...empty.app_releases.partnerApp, ...(res.controls.app_releases?.partnerApp || {}) },
            deliveryApp: { ...empty.app_releases.deliveryApp, ...(res.controls.app_releases?.deliveryApp || {}) }
          }
        };
      }
      if (Array.isArray(res.cities)) publicState.cities = res.cities;
      if (Array.isArray(res.zones)) publicState.zones = res.zones;
      if (res.metrics) publicState.metrics = res.metrics;
    } catch (_) {
      // Keep clean zeroed defaults if offline
    }
    applyCmsConfig();
  }

  function renderDownloadsSection() {
    const grid = document.getElementById('public-downloads-grid');
    if (!grid) return;
    const rel = publicState.controls.app_releases || {};
    // منع استبدال روابط التحميل المباشر بروابط مستودعات خاصة أو روابط جوجل درايف التي تُظهر صفحة تحذير الفحص
    const safeReleases = {};
    ['partnerApp', 'deliveryApp'].forEach(key => {
      const defaults = window.createEmptySekkaState().appControls.app_releases[key] || {};
      const incoming = rel[key] || {};
      const rawUrl = String(incoming.downloadUrl || '');
      const isBlockedWarningHost =
        /github\.com\/ffartka7-boop\/sekka-food/i.test(rawUrl) ||
        /drive\.(google|usercontent\.google)\.com/i.test(rawUrl);
      const rawStore = String(incoming.storeUrl || '');
      const cleanStore = /drive\.(google|usercontent\.google)\.com/i.test(rawStore) ? '' : rawStore;
      safeReleases[key] = isBlockedWarningHost
        ? { ...defaults, ...incoming, downloadUrl: defaults.downloadUrl, storeUrl: cleanStore, fileName: defaults.fileName }
        : { ...defaults, ...incoming, storeUrl: cleanStore };
    });

    const cards = [
      { key: 'partnerApp', badge: 'للمطاعم والسوبر ماركت', btnClass: 'btn-primary', iconClass: '', qrFg: '#4C1D95', data: safeReleases.partnerApp },
      { key: 'deliveryApp', badge: 'لمندوبي التوصيل', btnClass: 'btn-orange', iconClass: 'orange', qrFg: '#9A3412', data: safeReleases.deliveryApp }
    ].filter(c => c.data && c.data.published !== false);

    if (!cards.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">سيتم إتاحة روابط تحميل التطبيقات قريباً.</div>`;
      return;
    }

    // مزامنة أزرار التحميل وبطاقات الباركود في الواجهة الرئيسية والشريط السفلي مع الروابط المباشرة الفورية
    ['partnerApp', 'deliveryApp'].forEach(key => {
      const app = safeReleases[key];
      const liveHref = app?.downloadUrl || app?.storeUrl || '';
      document.querySelectorAll(`[data-apk-trigger="${key}"]`).forEach(el => {
        if (liveHref) el.setAttribute('href', liveHref);
        if (app?.fileName) el.setAttribute('download', app.fileName);
        el.removeAttribute('target');
      });
    });

    // رسم الباركود المباشر داخل الواجهة الرئيسية لكلا التطبيقين
    if (window.SekkaQr && typeof window.SekkaQr.renderSvg === 'function') {
      const heroFoodQr = document.getElementById('hero-qr-food');
      const heroDrvQr = document.getElementById('hero-qr-delivery');
      const foodHref = safeReleases.partnerApp?.downloadUrl || '';
      const drvHref = safeReleases.deliveryApp?.downloadUrl || '';
      if (heroFoodQr && foodHref) {
        heroFoodQr.innerHTML = window.SekkaQr.renderSvg(foodHref, { fg: '#4C1D95', ariaLabel: 'باركود تحميل تطبيق سِكّة فود' });
      }
      if (heroDrvQr && drvHref) {
        heroDrvQr.innerHTML = window.SekkaQr.renderSvg(drvHref, { fg: '#9A3412', ariaLabel: 'باركود تحميل تطبيق سِكّة توصيل' });
      }
    }

    const foodVer = document.getElementById('hero-food-ver');
    if (foodVer && safeReleases.partnerApp?.version) foodVer.textContent = `للمطاعم والسوبر ماركت • إصدار ${safeReleases.partnerApp.version} — مباشر`;
    const drvVer = document.getElementById('hero-drv-ver');
    if (drvVer && safeReleases.deliveryApp?.version) drvVer.textContent = `للمناديب • إصدار ${safeReleases.deliveryApp.version} — مباشر`;

    grid.innerHTML = cards.map(c => {
      const app = c.data;
      const href = app.downloadUrl || app.storeUrl || '';
      const hasDirect = Boolean(href);
      const glowCls = c.iconClass ? 'orange' : 'purple';
      const qrSvg = (hasDirect && window.SekkaQr && typeof window.SekkaQr.renderSvg === 'function')
        ? window.SekkaQr.renderSvg(href, { fg: c.qrFg, ariaLabel: `باركود تحميل ${app.name}` })
        : '';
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
        ${app.changelog ? `<p style="font-size:0.9rem;color:var(--text-muted);line-height:1.65;">${esc(app.changelog)}</p>` : ''}
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.78rem;color:var(--text-muted);font-weight:700;">
          <span class="badge badge-neutral num">الإصدار ${esc(app.version || '1.0.0')}</span>
          ${app.sizeLabel ? `<span class="badge badge-neutral num">${esc(app.sizeLabel)}</span>` : ''}
          <span class="badge badge-green">تحميل مباشر وفوري بدون تحويل ✓</span>
        </div>
        ${qrSvg ? `<div class="dl-qr-row">
          <div class="dl-qr-box">${qrSvg}</div>
          <div style="display:grid;gap:0.25rem;">
            <strong style="font-size:0.88rem;">باركود التحميل المباشر</strong>
            <small style="font-size:0.78rem;color:var(--text-muted);line-height:1.5;">وجّه كاميرا هاتفك على الباركود ليبدأ تنزيل وتثبيت ${esc(app.name)} مباشرةً على الجهاز.</small>
          </div>
        </div>` : ''}
        <div style="display:grid;gap:0.5rem;padding-top:0.25rem;">
          ${hasDirect
            ? `<a href="${esc(href)}" download="${esc(app.fileName || 'sekka-app.apk')}" data-apk-trigger="${c.key}" class="glow-dl-btn ${glowCls} wide">
                <span class="glow-dl-icon" style="inline-size:32px;block-size:32px;font-size:1rem;" aria-hidden="true">⬇</span>
                <span>تنزيل وتثبيت التطبيق مباشرة</span>
              </a>`
            : `<button type="button" class="btn ${c.btnClass} btn-sm" data-download-soon="${esc(app.name)}">سيتم إتاحة رابط التنزيل قريباً</button>`}
          ${app.storeUrl && app.downloadUrl ? `<a href="${esc(app.storeUrl)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm" style="justify-self:center;">رابط المتجر الرسمي</a>` : ''}
        </div>
      </article>`;
    }).join('');

    bindApkDownloadTriggers(grid);
    grid.querySelectorAll('[data-download-soon]').forEach(btn => {
      btn.addEventListener('click', () => {
        toast(`سيتم نشر رابط تنزيل «${btn.dataset.downloadSoon}» قريباً من الإدارة.`, 'orange');
      });
    });
  }

  function bindApkDownloadTriggers(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('[data-apk-trigger]').forEach(el => {
      if (el.dataset.igBound) return;
      el.dataset.igBound = '1';
      el.addEventListener('click', () => {
        const key = el.dataset.apkTrigger;
        const appTitle = key === 'deliveryApp' ? 'سِكّة توصيل' : 'سِكّة فود';
        toast(`بدأ تنزيل ${appTitle} مباشرةً على جهازك — افتح الملف فور اكتماله للتثبيت ✓`, 'success');
      });
    });
  }

  const DEFAULT_FAQS = [
    { q: 'كيف أسجّل مطعمي أو السوبر ماركت في منظومة سِكّة؟', a: 'اضغط «سجّل مطعمك أو السوبر ماركت»، ارفع صور المستندات المطلوبة وحدد موقع الفرع على الخريطة ليتم مراجعة طلبك وتفعيله.' },
    { q: 'ما هي المستندات المطلوبة للانضمام كمندوب توصيل؟', a: 'صورة شخصية واضحة، صورة البطاقة الشخصية (وجه وظهر)، رخصة القيادة (وجه وظهر)، ورخصة المركبة (وجه وظهر).' },
    { q: 'كيف أثبّت التطبيق بعد تحميله مباشرة على هاتفي؟', a: 'افتح الملف بعد اكتمال التحميل، وإذا طلب الهاتف صلاحية «تثبيت التطبيقات من هذا المصدر»، اضغط الإعدادات وفعّل السماح ثم اضغط تثبيت وافتح التطبيق فوراً.' }
  ];

  function applyCmsConfig() {
    const ac = publicState.controls;
    const cms = ac.website_cms || {};
    const isMaint = ac.website_enabled === false;
    const mainEl = document.getElementById('top');
    const maintEl = document.getElementById('maintenance-screen');
    if (maintEl && mainEl) {
      maintEl.hidden = !isMaint;
      mainEl.hidden = isMaint;
    }
    const maintTxt = document.getElementById('cms-maint-msg');
    if (maintTxt && ac.maintenance_message_ar) maintTxt.textContent = ac.maintenance_message_ar;

    const ann = document.getElementById('site-announcement');
    const annText = document.getElementById('site-announcement-text');
    if (ann && annText) {
      ann.hidden = !ac.announcement_enabled || !ac.announcement_text_ar;
      annText.textContent = ac.announcement_text_ar || '';
    }

    const setText = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined && val !== null && val !== '') el.textContent = val; };
    if (cms.heroTitle) setText('cms-hero-a', cms.heroTitle);
    if (cms.heroBadge) setText('cms-hero-b', cms.heroBadge);
    if (cms.heroSubtitle) setText('cms-hero-lead', cms.heroSubtitle);
    setText('cms-support-phone', cms.supportPhone || '—');
    setText('cms-support-email', cms.supportWhatsapp || '—');

    document.getElementById('pub-stat-partners').textContent = String(publicState.metrics.activePartners || 0);
    document.getElementById('pub-stat-drivers').textContent = String(publicState.metrics.verifiedDrivers || 0);
    const activePlacesCount = (publicState.metrics.activeZones || 0) + (publicState.metrics.activeCities || (publicState.cities || []).length || 0);
    document.getElementById('pub-stat-zones').textContent = String(activePlacesCount);

    for (const [key, visible] of Object.entries(cms.sections || {})) {
      const sec = document.getElementById(key);
      if (sec) sec.hidden = !visible;
    }

    const cov = document.getElementById('cms-coverage-list');
    if (cov) {
      const items = [
        ...(publicState.cities || []).slice(0, 8).map(c => `${c.name_ar} (${c.governorate_ar})`),
        ...(publicState.zones || []).slice(0, 6).map(z => `${z.name_ar}${z.city_ar ? ' — ' + z.city_ar : ''}`)
      ];
      cov.innerHTML = items.length
        ? items.map(txt => `<li>${esc(txt)}</li>`).join('')
        : `<li>القاهرة والجيزة — جارٍ التوسّع</li>`;
    }

    const faqList = document.getElementById('cms-faq-list');
    if (faqList) {
      faqList.innerHTML = DEFAULT_FAQS.map((f, i) => `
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
          const dataUrl = await compressImageFile(file, 1000, 0.78);
          targetMap[key] = dataUrl;
          slot?.classList.add('has-file');
          if (thumb) {
            thumb.innerHTML = file.type.startsWith('image/')
              ? `<img src="${dataUrl}" alt="${esc(key)}">`
              : `<span style="color:var(--green-text);font-weight:800;">✓ ${esc(file.name)}</span>`;
          }
        } catch (_) {
          toast('تعذّر قراءة الملف المرفق، جرّب صورة أخرى.', 'error');
        }
      });
    });
  }

  function populateZoneSelect(selectEl) {
    if (!selectEl) return;
    if (!publicState.zones.length) {
      selectEl.innerHTML = `<option value="">سيتم التحديد أثناء المراجعة</option>`;
      return;
    }
    selectEl.innerHTML = publicState.zones.map(z => `<option value="${esc(z.id)}">${esc(z.name_ar)}</option>`).join('');
  }

  function openPartnerModal() {
    populateZoneSelect(document.getElementById('pr-zone'));
    const allowed = publicState.controls.allow_restaurant_registration !== false;
    const notice = document.getElementById('partner-paused-notice');
    const submitBtn = document.getElementById('pr-submit-btn');
    if (notice && submitBtn) {
      notice.hidden = allowed;
      notice.textContent = 'استقبال طلبات تسجيل المطاعم والسوبر ماركت متوقف مؤقتاً من قِبل الإدارة.';
      submitBtn.disabled = !allowed;
    }
    document.getElementById('partner-register-modal').showModal();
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
    const allowed = publicState.controls.allow_driver_registration !== false;
    const notice = document.getElementById('driver-paused-notice');
    const submitBtn = document.getElementById('dr-submit-btn');
    if (notice && submitBtn) {
      notice.hidden = allowed;
      notice.textContent = 'استقبال طلبات انضمام المناديب الجدد متوقف مؤقتاً من قِبل الإدارة.';
      submitBtn.disabled = !allowed;
    }
    document.getElementById('driver-register-modal').showModal();
  }

  document.addEventListener('DOMContentLoaded', () => {
    const cbSession = window.SekkaAuth.handleGoogleOAuthCallback();
    applyLang(lang);
    applyCmsConfig();
    renderJourney();
    renderAuthUi();
    bindApkDownloadTriggers(document);
    loadPublicConfig();

    if (cbSession?.error) {
      toast('لم يكتمل تسجيل الدخول عبر Google — حاول مرة أخرى.', 'error');
    } else if (cbSession?.name) {
      afterGoogleSignIn(cbSession);
    } else if (window.SekkaAuth.getSession()) {
      window.SekkaApi.syncCurrentUserRole().then(() => renderAuthUi());
    }

    window.addEventListener('sekka-auth-change', renderAuthUi);

    document.getElementById('open-drawer-btn')?.addEventListener('click', () => setDrawerOpen(true));
    document.getElementById('close-drawer-btn')?.addEventListener('click', () => setDrawerOpen(false));
    document.getElementById('drawer-backdrop')?.addEventListener('click', () => setDrawerOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawerOpen(false); });
    document.querySelectorAll('[data-drawer-close]').forEach(el => el.addEventListener('click', () => setDrawerOpen(false)));

    document.querySelectorAll('[data-eco-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.ecoTab;
        document.querySelectorAll('[data-eco-tab]').forEach(t => t.setAttribute('aria-selected', t === btn));
        document.getElementById('panel-partners').hidden = target !== 'partners';
        document.getElementById('panel-delivery').hidden = target !== 'delivery';
      });
    });

    document.getElementById('pub-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-lang-btn')?.addEventListener('click', () => applyLang(lang === 'ar' ? 'en' : 'ar'));

    ['hero-partner-cta', 'eco-partner-register-btn', 'banner-partner-btn'].forEach(id => document.getElementById(id)?.addEventListener('click', openPartnerModal));
    ['hero-driver-cta', 'eco-driver-register-btn', 'banner-driver-btn'].forEach(id => document.getElementById(id)?.addEventListener('click', openDriverModal));
    document.getElementById('drawer-reg-partner')?.addEventListener('click', () => { setDrawerOpen(false); openPartnerModal(); });
    document.getElementById('drawer-reg-driver')?.addEventListener('click', () => { setDrawerOpen(false); openDriverModal(); });

    wireUploadGrid(document.getElementById('partner-upload-grid'), partnerUploads);
    wireUploadGrid(document.getElementById('driver-upload-grid'), driverUploads);

    document.getElementById('pr-cancel-btn')?.addEventListener('click', () => document.getElementById('partner-register-modal').close());
    document.getElementById('dr-cancel-btn')?.addEventListener('click', () => document.getElementById('driver-register-modal').close());

    // Submit REAL Partner Registration straight to Sekka Cloud DB + Storage!
    document.getElementById('partner-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('pr-submit-btn');
      if (btn) { btn.disabled = true; btn.textContent = 'جاري رفع المستندات وإرسال الطلب...'; }
      try {
        await window.SekkaApi.publicCall('submit_application', {
          applicant_type: document.getElementById('pr-type').value === 'supermarket' ? 'supermarket' : 'restaurant',
          business_name: document.getElementById('pr-name').value.trim(),
          category_ar: document.getElementById('pr-cat').value.trim(),
          full_name: document.getElementById('pr-owner').value.trim(),
          phone: document.getElementById('pr-phone').value.trim(),
          zone_id: document.getElementById('pr-zone').value || null,
          branch_name: document.getElementById('pr-branch-name').value.trim(),
          address_ar: document.getElementById('pr-address').value.trim(),
          latitude: pickedPartnerLat,
          longitude: pickedPartnerLng,
          files: partnerUploads
        });
        e.target.reset();
        document.querySelectorAll('#partner-upload-grid .upload-slot').forEach(s => s.classList.remove('has-file'));
        document.querySelectorAll('#partner-upload-grid .upload-thumb').forEach(t => t.textContent = 'اضغط لرفع صورة');
        Object.keys(partnerUploads).forEach(k => delete partnerUploads[k]);
        document.getElementById('partner-register-modal').close();
        toast('تم إرسال طلبك ومستنداتك بنجاح إلى إدارة سِكّة للمراجعة ✓', 'success');
      } catch (err) {
        toast('تعذر إرسال الطلب الآن: ' + err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'إرسال الطلب والمستندات للمراجعة'; }
      }
    });

    // Submit REAL Courier Registration straight to Sekka Cloud DB + Storage!
    document.getElementById('driver-register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('dr-submit-btn');
      if (btn) { btn.disabled = true; btn.textContent = 'جاري رفع الصور والمستندات...'; }
      try {
        await window.SekkaApi.publicCall('submit_application', {
          applicant_type: 'driver',
          full_name: document.getElementById('dr-name').value.trim(),
          phone: document.getElementById('dr-phone').value.trim(),
          vehicle_type: document.getElementById('dr-vtype').value,
          vehicle_model: document.getElementById('dr-vmodel').value.trim(),
          vehicle_plate: document.getElementById('dr-plate').value.trim(),
          zone_id: document.getElementById('dr-zone').value || null,
          files: driverUploads
        });
        e.target.reset();
        document.querySelectorAll('#driver-upload-grid .upload-slot').forEach(s => s.classList.remove('has-file'));
        document.querySelectorAll('#driver-upload-grid .upload-thumb').forEach(t => t.textContent = 'اضغط لرفع صورة');
        Object.keys(driverUploads).forEach(k => delete driverUploads[k]);
        document.getElementById('driver-register-modal').close();
        toast('تم إرسال طلبك وكامل صور المستندات لإدارة سِكّة بنجاح ✓', 'success');
      } catch (err) {
        toast('تعذر إرسال الطلب الآن: ' + err.message, 'error');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'إرسال طلب المندوب بالمستندات'; }
      }
    });
  });
})();
