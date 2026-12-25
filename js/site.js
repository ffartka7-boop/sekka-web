/* ============================================================================
   SEKKA UNIFIED PLATFORM — Public Visitor Website Controller (index.html)
   - Reads live Website CMS & Commission settings configured in admin.html
   - Handles Google Sign-In UI in Header & 3-Line Slide-Over Drawer
   - Powers Ecosystem Tabs, 6-Step Journey, Commission Calculator, and Registration
   ============================================================================ */

(() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  const fmtMoney = (n) => `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ج.م`;
  const fmtMoney2 = (n) => `${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

  let state = loadState();
  let lang = localStorage.getItem('sekka-lang') || 'ar';
  let activeJourneyIdx = 0;
  let regType = 'restaurant';

  function loadState() {
    const seed = window.createSekkaSeedState();
    try {
      const raw = localStorage.getItem(window.SEKKA_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (!parsed.websiteConfig) parsed.websiteConfig = seed.websiteConfig;
        if (!parsed.websiteConfig.sections) parsed.websiteConfig.sections = seed.websiteConfig.sections;
        if (!parsed.websiteConfig.faqs) parsed.websiteConfig.faqs = seed.websiteConfig.faqs;
        return parsed;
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
    setTimeout(() => el.remove(), 3400);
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
      brandName: 'سِكّة', brandTag: 'للمطاعم والتوصيل',
      navEcosystem: 'تطبيقات سِكّة', navJourney: 'كيف تعمل المنصة', navCalc: 'حاسبة العمولات',
      navSecurity: 'الأمان', navFaq: 'الأسئلة الشائعة',
      metricRestaurants: 'مطاعم وفروع نشطة', metricDrivers: 'مناديب معتمدون', metricVerify: 'تحقق مزدوج بالأكواد'
    },
    en: {
      brandName: 'SEKKA', brandTag: 'Restaurants & Delivery',
      navEcosystem: 'Sekka Apps', navJourney: 'How It Works', navCalc: 'Commission Calc',
      navSecurity: 'Security', navFaq: 'FAQ',
      metricRestaurants: 'Active Restaurants', metricDrivers: 'Approved Couriers', metricVerify: '2× Code Verification'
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

  // --- Google Auth Rendering in Header & 3-Line Drawer ---
  function renderAuthUi() {
    const session = window.SekkaAuth.getSession();
    const headerSlot = document.getElementById('header-auth-slot');
    const drawerSlot = document.getElementById('drawer-auth-slot');

    if (!session) {
      if (headerSlot) {
        headerSlot.innerHTML = `<button type="button" class="btn-google" id="header-google-btn">
          ${window.SekkaAuth.GOOGLE_ICON_SVG}
          <span class="google-btn-label-long">تسجيل الدخول بـ Google</span>
        </button>`;
        headerSlot.querySelector('#header-google-btn').addEventListener('click', triggerGoogleLogin);
      }
      if (drawerSlot) {
        drawerSlot.innerHTML = `
          <div style="font-size:0.84rem;font-weight:800;">حسابك في سِكّة</div>
          <p style="font-size:0.78rem;color:var(--text-muted);">سجّل الدخول بحساب Google الموجود على جهازك لمتابعة طلباتك.</p>
          <button type="button" class="btn-google" id="drawer-google-btn" style="inline-size:100%;">
            ${window.SekkaAuth.GOOGLE_ICON_SVG}
            <span>المتابعة بحساب Google</span>
          </button>`;
        drawerSlot.querySelector('#drawer-google-btn').addEventListener('click', () => {
          setDrawerOpen(false);
          triggerGoogleLogin();
        });
      }
    } else {
      const initial = esc((session.name || session.email || 'U').trim().charAt(0).toUpperCase());
      const avatarHtml = session.picture
        ? `<span class="g-avatar"><img src="${esc(session.picture)}" alt=""></span>`
        : `<span class="g-avatar ${session.isOwner ? '' : 'visitor'}">${initial}</span>`;

      if (headerSlot) {
        headerSlot.innerHTML = `<button type="button" class="user-pill" id="header-user-pill" title="${esc(session.email)}">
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
            <span class="badge ${session.isOwner ? 'badge-purple' : 'badge-green'}">${session.isOwner ? 'مالك المنصة' : 'حساب Google متصل'}</span>
            <button type="button" class="btn btn-xs btn-outline" id="drawer-signout-btn">تسجيل الخروج</button>
          </div>`;
        drawerSlot.querySelector('#drawer-signout-btn').addEventListener('click', () => {
          window.SekkaAuth.signOut();
          toast('تم تسجيل الخروج من حساب Google');
        });
      }
    }
  }

  function triggerGoogleLogin() {
    window.SekkaAuth.openGoogleSignIn({
      onSuccess: (session) => {
        renderAuthUi();
        if (session.isOwner) {
          toast(`أهلاً بك يا مالك سِكّة (${session.name}) — يمكنك فتح «لوحة التحكم» من القائمة ☰`, 'success');
        } else {
          toast(`أهلاً بك يا ${session.name} — تم تسجيل دخولك بحساب Google بنجاح`, 'success');
        }
      }
    });
  }

  // --- Apply Live Website CMS Settings edited in admin.html ---
  function applyCmsConfig() {
    const cms = state.websiteConfig;
    const mainEl = document.getElementById('top');
    const maintEl = document.getElementById('maintenance-screen');
    if (maintEl && mainEl) {
      maintEl.hidden = !cms.maintenanceMode;
      mainEl.hidden = Boolean(cms.maintenanceMode);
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
    setText('pub-stat-restaurants', state.restaurants.filter(r => r.is_active).length);
    setText('pub-stat-drivers', state.drivers.filter(d => d.account_status === 'approved').length);

    // Toggle Section Visibility
    for (const [key, visible] of Object.entries(cms.sections || {})) {
      const sec = document.getElementById(key);
      if (sec) sec.hidden = !visible;
    }

    // Coverage Areas
    const cov = document.getElementById('cms-coverage-list');
    if (cov) {
      cov.innerHTML = (cms.coverageAreas || []).map(a => `<li>${esc(a)}</li>`).join('');
    }

    // FAQs
    const faqList = document.getElementById('cms-faq-list');
    if (faqList) {
      faqList.innerHTML = (cms.faqs || []).map((f, i) => `
        <details ${i === 0 ? 'open' : ''}>
          <summary>${esc(f.q)}</summary>
          <p>${esc(f.a)}</p>
        </details>`).join('');
    }

    // Sync Commission Calculator defaults
    const rp = document.getElementById('calc-rest-pct');
    const dp = document.getElementById('calc-drv-pct');
    if (rp && dp) {
      rp.value = state.platformSettings.restaurant_commission_percent;
      dp.value = state.platformSettings.driver_commission_percent;
      updateCalculator();
    }
  }

  // --- 6-Step Journey (Visitor-facing: Restaurant + Courier + Customer) ---
  const JOURNEY_STEPS = [
    {
      num: '1', title: 'نشر الطلب',
      rest: 'يُدخل المطعم تفاصيل الطلب، قيمة الفاتورة، وصورة الإيصال لمطابقة المبلغ تلقائياً عبر OCR.',
      deliv: 'يظهر الطلب فوراً في شاشة الرادار الخفيفة مع المسافة وصافي ربح المندوب قبل القبول.',
      cust: 'يتم تأكيد تجهيز الطلب وتوليد كود استلام خاص بالمطعم وكود تسليم رباعي آمن للعميل.'
    },
    {
      num: '2', title: 'قبول ذري آمن',
      rest: 'يتغير وضع الطلب إلى «تم القبول» ويظهر اسم المندوب المتّجه للفرع.',
      deliv: 'يُحجز الطلب باسم المندوب فوراً عبر قفل ذري يمنع قبول مندوبين لنفس الطلب.',
      cust: 'يُخصص المندوب الأقرب والأعلى تقييماً لبدء الرحلة في أسرع وقت.'
    },
    {
      num: '3', title: 'الاستلام بالكود',
      rest: 'يتأكد الكاشير من كود الاستلام ويسلّم الكيس المغلق للمندوب بأمان.',
      deliv: 'يؤكد المندوب الاستلام وتُفتح له تفاصيل المسار الكاملة نحو عنوان العميل.',
      cust: 'يتلقى العميل تحديثاً بأن طلبه أصبح في طريقه إليه ساخناً وطازجاً.'
    },
    {
      num: '4', title: 'مسار OSRM حقيقي',
      rest: 'يتابع الفرع حالة الطلب لحظة بلحظة بدون الحاجة لاتصالات متكررة.',
      deliv: 'يتبع المندوب مسار شوارع حقيقي عبر MapLibre وOSRM مع إمكانية التواصل المباشر.',
      cust: 'يصل المندوب في الزمن المتوقع (ETA) وبأقصر طريق فعلي.'
    },
    {
      num: '5', title: 'التسليم بكود 4 أرقام',
      rest: 'يتلقى المطعم تأكيد التسليم الناجح وتحديث حالة تحصيل الفاتورة.',
      deliv: 'يُدخل المندوب كود العميل ذو الـ 4 أرقام لإغلاق الرحلة وتوثيق التسليم.',
      cust: 'يستلم العميل طلبه كاملاً ويشارك الكود الرباعي لتأكيد الاستلام الآمن.'
    },
    {
      num: '6', title: 'الدفتر والتسوية',
      rest: 'يُسجل الطلب في الدفتر المالي الأسبوعي للمطعم بشفافية كاملة.',
      deliv: 'يُضاف صافي ربح المندوب مباشرةً إلى محفظته دون أي خصومات مفاجئة.',
      cust: 'تجربة توصيل موثوقة ترفع رضا العملاء وتعيد طلباتهم للمطعم باستمرار.'
    }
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
      <div class="stage-col">
        <span class="stage-col-label">تطبيق سِكّة للمطاعم</span>
        <h4>${esc(cur.title)} — للمطعم</h4>
        <p>${esc(cur.rest)}</p>
      </div>
      <div class="stage-col">
        <span class="stage-col-label orange">تطبيق سِكّة للتوصيل</span>
        <h4>${esc(cur.title)} — للمندوب</h4>
        <p>${esc(cur.deliv)}</p>
      </div>
      <div class="stage-col">
        <span class="stage-col-label green">تجربة العميل</span>
        <h4>${esc(cur.title)} — للعميل</h4>
        <p>${esc(cur.cust)}</p>
      </div>`;
    rail.querySelectorAll('.journey-step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeJourneyIdx = Number(btn.dataset.jidx);
        renderJourney();
      });
    });
  }

  function updateCalculator() {
    const food = Number(document.getElementById('calc-food').value);
    const fee = Number(document.getElementById('calc-fee').value);
    const rp = Number(document.getElementById('calc-rest-pct').value);
    const dp = Number(document.getElementById('calc-drv-pct').value);
    const r = window.calcOrderFinancials(food, fee, rp, dp);
    document.getElementById('calc-food-val').textContent = fmtMoney(food);
    document.getElementById('calc-fee-val').textContent = fmtMoney(fee);
    document.getElementById('calc-rest-pct-val').textContent = `${rp}%`;
    document.getElementById('calc-drv-pct-val').textContent = `${dp}%`;
    document.getElementById('calc-out-driver-net').textContent = fmtMoney2(r.driverNet);
    document.getElementById('calc-out-rest-net-kpi').textContent = fmtMoney2(r.restaurantNet);
    document.getElementById('calc-out-platform').textContent = fmtMoney2(r.platformTotal);
    document.getElementById('calc-out-rest-comm').textContent = fmtMoney2(r.restaurantCommission);
    document.getElementById('calc-out-drv-comm').textContent = fmtMoney2(r.driverCommission);
    document.getElementById('calc-out-total').textContent = fmtMoney2(r.grandTotal);
  }

  // --- Registration Modal ---
  function openRegisterModal(type = 'restaurant') {
    regType = type;
    const cms = state.websiteConfig;
    const allowed = type === 'restaurant' ? cms.allowRestaurantSignup : cms.allowDriverSignup;
    document.querySelectorAll('[data-reg-type]').forEach(b => b.setAttribute('aria-pressed', b.dataset.regType === type));
    document.getElementById('reg-name-label').textContent = type === 'restaurant' ? 'اسم المطعم' : 'الاسم الكامل للمندوب';
    document.getElementById('reg-owner-label').textContent = type === 'restaurant' ? 'اسم المسؤول / المالك' : 'نوع المركبة والموديل';
    document.getElementById('reg-extra-label').textContent = type === 'restaurant' ? 'تصنيف المطعم' : 'رقم اللوحة';
    const pausedBox = document.getElementById('reg-paused-notice');
    const submitBtn = document.getElementById('reg-submit-btn');
    if (pausedBox && submitBtn) {
      pausedBox.hidden = allowed;
      pausedBox.textContent = type === 'restaurant'
        ? 'استقبال طلبات تسجيل المطاعم الجديدة متوقف مؤقتاً من قِبل الإدارة.'
        : 'استقبال طلبات انضمام المناديب الجدد متوقف مؤقتاً من قِبل الإدارة.';
      submitBtn.disabled = !allowed;
    }
    const dlg = document.getElementById('register-modal');
    if (!dlg.open) dlg.showModal();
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
    window.SekkaAuth.checkSupabaseOAuthRedirect();
    applyLang(lang);
    applyCmsConfig();
    renderJourney();
    renderAuthUi();

    // Sync live if Admin updates CMS in another tab
    window.addEventListener('storage', (e) => {
      if (e.key === window.SEKKA_STORAGE_KEY) {
        state = loadState();
        applyCmsConfig();
      }
      if (e.key === 'sekka-google-session-v2') renderAuthUi();
    });
    window.addEventListener('sekka-auth-change', renderAuthUi);

    // 3-Line Drawer Events
    document.getElementById('open-drawer-btn')?.addEventListener('click', () => setDrawerOpen(true));
    document.getElementById('close-drawer-btn')?.addEventListener('click', () => setDrawerOpen(false));
    document.getElementById('drawer-backdrop')?.addEventListener('click', () => setDrawerOpen(false));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setDrawerOpen(false); });
    document.querySelectorAll('[data-drawer-close]').forEach(el => el.addEventListener('click', () => setDrawerOpen(false)));

    // Single-file Desktop bundle hook (when bundled as 1 offline HTML file)
    if (window.__SEKKA_SINGLE_FILE__) {
      document.querySelectorAll('a[href="admin.html"]').forEach((link) => {
        link.addEventListener('click', (e) => {
          e.preventDefault();
          setDrawerOpen(false);
          window.__SEKKA_SWITCH_TO_ADMIN__?.();
        });
      });
    }

    // Ecosystem Tabs
    document.querySelectorAll('[data-eco-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.ecoTab;
        document.querySelectorAll('[data-eco-tab]').forEach(t => t.setAttribute('aria-selected', t === btn));
        document.getElementById('panel-restaurants').hidden = target !== 'restaurants';
        document.getElementById('panel-delivery').hidden = target !== 'delivery';
      });
    });

    // Calculator
    ['calc-food', 'calc-fee', 'calc-rest-pct', 'calc-drv-pct'].forEach(id => {
      document.getElementById(id)?.addEventListener('input', updateCalculator);
    });

    // Theme & Language
    document.getElementById('pub-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-theme-btn')?.addEventListener('click', toggleTheme);
    document.getElementById('drawer-lang-btn')?.addEventListener('click', () => applyLang(lang === 'ar' ? 'en' : 'ar'));

    // Registration Triggers
    ['hero-rest-cta', 'eco-rest-register-btn', 'banner-rest-btn'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', () => openRegisterModal('restaurant'));
    });
    ['hero-driver-cta', 'eco-driver-register-btn', 'banner-driver-btn'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', () => openRegisterModal('driver'));
    });
    document.getElementById('drawer-reg-rest')?.addEventListener('click', () => { setDrawerOpen(false); openRegisterModal('restaurant'); });
    document.getElementById('drawer-reg-driver')?.addEventListener('click', () => { setDrawerOpen(false); openRegisterModal('driver'); });
    document.querySelectorAll('[data-reg-type]').forEach(b => b.addEventListener('click', () => openRegisterModal(b.dataset.regType)));
    document.getElementById('reg-cancel-btn')?.addEventListener('click', () => document.getElementById('register-modal').close());

    document.getElementById('register-form')?.addEventListener('submit', (e) => {
      if (window.__SEKKA_SINGLE_FILE__ && document.getElementById('bundle-public-page')?.hidden) return;
      e.preventDefault();
      const name = document.getElementById('reg-name').value.trim();
      const owner = document.getElementById('reg-owner').value.trim();
      const phone = document.getElementById('reg-phone').value.trim();
      const extra = document.getElementById('reg-extra').value.trim();
      const addr = document.getElementById('reg-address').value.trim();
      if (regType === 'restaurant') {
        state.restaurants.unshift({
          id: 'rest-' + Date.now(),
          external_restaurant_id: 'EXT-REST-' + Math.floor(200 + Math.random() * 799),
          name_ar: name, category_ar: extra, owner_full_name_ar: owner, contact_phone: phone,
          email: window.SekkaAuth.getSession()?.email || '',
          verification_status: 'PENDING_REVIEW', is_active: false, allow_resubmission: false,
          administrator_notes_ar: '', internal_notes: 'طلب تسجيل جديد وارد من الموقع العام.',
          branches: [{ id: 'br-' + Date.now(), name_ar: 'الفرع الرئيسي', address_ar: addr, phone_number: phone, lat: 30.071, lng: 31.341, hours: '11:00 ص – 02:00 ص', is_primary: true, is_active: false }],
          created_at: new Date().toISOString()
        });
        state.auditLog.unshift({ id: 'aud-' + Date.now(), actor: 'الموقع العام', scope: 'المطاعم', action: 'طلب تسجيل مطعم', target: name, note: 'PENDING_REVIEW', at: new Date().toISOString() });
        saveState();
        document.getElementById('register-modal').close();
        toast(`تم استلام طلب تسجيل «${name}» بنجاح — سيتواصل معك فريق سِكّة قريباً`, 'success');
      } else {
        state.drivers.unshift({
          id: 'drv-' + Date.now(), full_name: name, phone, vehicle_type: 'سكوتر', vehicle_model: owner, vehicle_plate: extra,
          account_status: 'pending', verification_status: 'pending', availability_status: 'offline',
          rating: 0, completed_today: 0, cash_on_hand: 0, lat: 30.074, lng: 31.339
        });
        state.auditLog.unshift({ id: 'aud-' + Date.now(), actor: 'الموقع العام', scope: 'التوصيل', action: 'طلب انضمام مندوب', target: name, note: 'pending', at: new Date().toISOString() });
        saveState();
        document.getElementById('register-modal').close();
        toast(`تم استلام طلب انضمامك يا ${name} بنجاح`, 'success');
      }
      e.target.reset();
    });
  });
})();
