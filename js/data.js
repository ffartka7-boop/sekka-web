/* ============================================================================
   SEKKA UNIFIED PLATFORM — Comprehensive State & Seed Data Model
   Covers:
   - Restaurants + Supermarkets + Linked Multi-Branches + Store Photos
   - Delivery Couriers + All 7 Identity/License Photos (Front & Back)
   - Operating Polygon Zones on Real Interactive Map + Independent App Toggles
   - App Releases & APK/Store Downloads (Partners App + Couriers App)
   - Owner-Managed Authorized Admin Google Accounts
   - Website CMS (ZERO public prices/commissions, ZERO DB/owner name leaks)
   ============================================================================ */

window.SEKKA_STORAGE_KEY = 'sekka-platform-state-v3';

window.SEKKA_ORDER_STATUS_META = {
  SEARCHING_FOR_DRIVER:         { labelAr: 'بانتظار مندوب',     badge: 'badge-orange', kanban: 'available' },
  ACCEPTED:                     { labelAr: 'تم القبول',         badge: 'badge-blue',   kanban: 'active' },
  DRIVER_ARRIVED_AT_RESTAURANT: { labelAr: 'وصل نقطة الاستلام', badge: 'badge-purple', kanban: 'active' },
  PICKED_UP:                    { labelAr: 'تم الاستلام',       badge: 'badge-purple', kanban: 'onway' },
  DRIVER_HEADING_TO_CUSTOMER:   { labelAr: 'في الطريق للعميل',  badge: 'badge-amber',  kanban: 'onway' },
  DELIVERED:                    { labelAr: 'تم التسليم',        badge: 'badge-green',  kanban: 'done' },
  CANCELLED:                    { labelAr: 'ملغي',              badge: 'badge-red',    kanban: 'done' }
};

window.SEKKA_VERIF_META = {
  APPROVED:                { labelAr: 'معتمد',          badge: 'badge-green' },
  PENDING_REVIEW:          { labelAr: 'قيد المراجعة',   badge: 'badge-amber' },
  NEEDS_CORRECTION:        { labelAr: 'يحتاج تعديل',    badge: 'badge-orange' },
  REJECTED:                { labelAr: 'مرفوض',          badge: 'badge-red' },
  SUSPENDED:               { labelAr: 'موقوف',          badge: 'badge-neutral' },
  UPLOADED_PENDING_REVIEW: { labelAr: 'بانتظار المراجعة', badge: 'badge-amber' },
  verified:                { labelAr: 'موثّق',          badge: 'badge-green' },
  approved:                { labelAr: 'معتمد',          badge: 'badge-green' },
  pending:                 { labelAr: 'قيد المراجعة',   badge: 'badge-amber' },
  rejected:                { labelAr: 'مرفوض',          badge: 'badge-red' },
  suspended:               { labelAr: 'موقوف',          badge: 'badge-neutral' }
};

window.SEKKA_PARTNER_DOC_LABELS = {
  commercial_register: 'السجل التجاري',
  tax_card:            'البطاقة الضريبية',
  activity_license:    'رخصة النشاط',
  storefront_photo:    'صورة الواجهة / الشعار'
};

window.SEKKA_DRIVER_DOC_LABELS = {
  personal_photo:        'الصورة الشخصية',
  national_id_front:     'البطاقة الشخصية (وجه)',
  national_id_back:      'البطاقة الشخصية (ظهر)',
  driving_license_front: 'رخصة القيادة (وجه)',
  driving_license_back:  'رخصة القيادة (ظهر)',
  vehicle_license_front: 'رخصة المركبة (وجه)',
  vehicle_license_back:  'رخصة المركبة (ظهر)'
};

// Lightweight crisp SVG document preview generator so sample docs open cleanly in Lightbox
window.makeSampleDocSvg = function (title, subtitle, accent = '#673B91') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">
    <rect width="640" height="400" rx="24" fill="#F5EFFA"/>
    <rect x="24" y="24" width="592" height="352" rx="18" fill="#FFFFFF" stroke="${accent}" stroke-width="3" stroke-dasharray="10 8"/>
    <rect x="48" y="48" width="544" height="62" rx="12" fill="${accent}"/>
    <text x="320" y="88" text-anchor="middle" fill="#FFFFFF" font-family="sans-serif" font-size="24" font-weight="bold">${title}</text>
    <text x="320" y="195" text-anchor="middle" fill="#25212A" font-family="sans-serif" font-size="22" font-weight="bold">${subtitle}</text>
    <rect x="110" y="230" width="420" height="14" rx="7" fill="#E3D7F0"/>
    <rect x="160" y="260" width="320" height="14" rx="7" fill="#EDE4F6"/>
    <text x="320" y="330" text-anchor="middle" fill="#6F667C" font-family="sans-serif" font-size="16">مستند مرفق للمراجعة والتدقيق — منظومة سِكّة</text>
  </svg>`;
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
};

// Client-side image compressor for real partner/courier document uploads (keeps localStorage fast!)
window.compressImageFile = function (file, maxWidth = 900, quality = 0.78) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّر قراءة الملف'));
    reader.onload = () => {
      if (!file.type.startsWith('image/')) {
        return resolve(reader.result);
      }
      const img = new Image();
      img.onerror = () => resolve(reader.result);
      img.onload = () => {
        const scale = Math.min(1, maxWidth / Math.max(img.width, img.height, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL('image/webp', quality));
        } catch (_) {
          resolve(canvas.toDataURL('image/jpeg', quality));
        }
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
};

window.createSekkaSeedState = function () {
  const now = Date.now();
  const minsAgo = (m) => new Date(now - m * 60000).toISOString();
  const docImg = window.makeSampleDocSvg;

  return {
    // Master switches to control running apps + website
    appControls: {
      partnerAppEnabled: true,   // تطبيق المطاعم والسوبر ماركت
      deliveryAppEnabled: true,  // تطبيق مناديب التوصيل
      websiteEnabled: true,      // الموقع العام
      updatedAt: minsAgo(25)
    },

    // Owner-managed Admin Google Accounts (ONLY Owner can edit!)
    authorizedAdmins: [],

    // App Releases & Downloads (uploaded/published from Admin Dashboard -> shown on Public Website!)
    appReleases: {
      partnerApp: {
        name: 'تطبيق سِكّة للمطاعم والسوبر ماركت',
        version: '1.4.0',
        sizeLabel: '24.8 MB',
        platform: 'Android APK',
        downloadUrl: '',
        storeUrl: '',
        fileName: 'sekka-partners-v1.4.0.apk',
        notes: 'إدارة الطلبات، الفروع، السوبر ماركت، ومتابعة التوصيل لحظياً.',
        published: true,
        updatedAt: minsAgo(360)
      },
      deliveryApp: {
        name: 'تطبيق سِكّة توصيل للمناديب',
        version: '1.3.2',
        sizeLabel: '21.4 MB',
        platform: 'Android APK',
        downloadUrl: '',
        storeUrl: '',
        fileName: 'sekka-delivery-v1.3.2.apk',
        notes: 'رادار الطلبات السريع، خرائط الشوارع، وتأكيد التسليم بكود العميل.',
        published: true,
        updatedAt: minsAgo(240)
      }
    },

    // Independent Operating Zones (Drawable Polygons on Real Interactive Map!)
    zones: [
      {
        id: 'zone-nasr',
        name: 'منطقة مدينة نصر',
        city: 'القاهرة',
        color: '#673B91',
        active: true,
        partnerAppActive: true,
        deliveryAppActive: true,
        maxDrivers: 45,
        polygon: [
          [30.0815, 31.3210],
          [30.0815, 31.3635],
          [30.0465, 31.3635],
          [30.0465, 31.3210]
        ],
        createdAt: minsAgo(20000)
      },
      {
        id: 'zone-helio',
        name: 'منطقة مصر الجديدة وأرض الجولف',
        city: 'القاهرة',
        color: '#F47A26',
        active: true,
        partnerAppActive: true,
        deliveryAppActive: true,
        maxDrivers: 35,
        polygon: [
          [30.1120, 31.3180],
          [30.1120, 31.3600],
          [30.0825, 31.3600],
          [30.0825, 31.3180]
        ],
        createdAt: minsAgo(16000)
      },
      {
        id: 'zone-maadi',
        name: 'منطقة المعادي (توسّع جديد)',
        city: 'القاهرة',
        color: '#22A85A',
        active: false,
        partnerAppActive: false,
        deliveryAppActive: false,
        maxDrivers: 25,
        polygon: [
          [29.9780, 31.2420],
          [29.9780, 31.2880],
          [29.9480, 31.2880],
          [29.9480, 31.2420]
        ],
        createdAt: minsAgo(4000)
      }
    ],

    // Public Website CMS (Clean commercial copy — ZERO commission rates or DB names)
    websiteConfig: {
      announcementEnabled: true,
      announcementText: 'انضم الآن لمنظومة سِكّة للمطاعم والسوبر ماركت ومندوبي التوصيل!',
      maintenanceMode: false,
      allowPartnerSignup: true,
      allowDriverSignup: true,
      heroTitleA: 'منظومة سِكّة: بنوصل المطاعم والسوبر ماركت',
      heroTitleB: 'بأسرع مناديب في مدينتك',
      heroLead: 'منصة مصرية متكاملة تجمع تطبيق سِكّة للمطاعم والسوبر ماركت مع تطبيق سِكّة للتوصيل: إدارة سهلة للفروع والطلبات، تتبع مباشر على الخريطة، وتسليم موثّق وآمن حتى باب العميل.',
      supportPhone: '010-2000-7352',
      supportEmail: 'support@sekka-eg.com',
      coverageAreas: ['القاهرة — مدينة نصر', 'القاهرة — مصر الجديدة وأرض الجولف', 'التوسع القادم: المعادي والتجمع الخامس'],
      sections: {
        ecosystem: true,
        downloads: true,
        journey: true,
        security: true,
        faq: true
      },
      faqs: [
        {
          id: 'faq-1',
          q: 'كيف أسجّل مطعمي أو السوبر ماركت في سِكّة؟',
          a: 'اضغط على زر «سجّل مطعمك أو متجرك»، أدخل بيانات النشاط وموقع الفرع على الخريطة، وأرفق صور المستندات المطلوبة (السجل التجاري، البطاقة الضريبية، الرخصة، وصورة الواجهة) ليقوم فريق المراجعة بتفعيل حسابك سريعاً.'
        },
        {
          id: 'faq-2',
          q: 'ما هي الأوراق المطلوبة للانضمام كمندوب توصيل؟',
          a: 'تحتاج إلى إرفاق صورة شخصية واضحة، صورة البطاقة الشخصية (وجه وظهر)، رخصة القيادة (وجه وظهر)، ورخصة المركبة (وجه وظهر) مباشرةً من نموذج التسجيل.'
        },
        {
          id: 'faq-3',
          q: 'كيف يتم حماية بيانات العملاء وضمان دقة التسليم؟',
          a: 'يظل رقم العميل محمياً ولا يظهر إلا للمندوب المكلّف بالطلب فقط، كما يتم تأكيد الاستلام والتسليم عبر أكواد تحقق آمنة عند المطعم وعند باب العميل.'
        },
        {
          id: 'faq-4',
          q: 'هل يمكنني ربط أكثر من فرع للمطعم أو السوبر ماركت؟',
          a: 'نعم، تدعم منظومة سِكّة ربط عدة فروع تحت نفس العلامة التجارية مع تحديد موقع وساعات عمل كل فرع بشكل مستقل.'
        }
      ]
    },

    // Unified Partners: BOTH Restaurants (`restaurant`) AND Supermarkets (`supermarket`)
    partners: [
      {
        id: 'prt-1',
        type: 'restaurant',
        name_ar: 'مطعم بيتزا الشام',
        category_ar: 'بيتزا ومعجنات',
        owner_name: 'هاني الشافعي',
        phone: '010-0000-1011',
        logo_url: docImg('بيتزا الشام', 'شعار المطعم — مدينة نصر', '#673B91'),
        verification_status: 'APPROVED',
        is_active: true,
        admin_notes: 'جميع الأوراق مستوفاة والفرع نشط.',
        internal_notes: 'التزام ممتاز بوقت التجهيز.',
        documents: {
          commercial_register: { status: 'APPROVED', url: docImg('السجل التجاري', 'مطعم بيتزا الشام — سجل #44120', '#673B91') },
          tax_card:            { status: 'APPROVED', url: docImg('البطاقة الضريبية', 'مطعم بيتزا الشام — سارية', '#4B2573') },
          activity_license:    { status: 'APPROVED', url: docImg('رخصة النشاط', 'رخصة مطعم معتمدة', '#22A85A') },
          storefront_photo:    { status: 'APPROVED', url: docImg('صورة الواجهة', 'واجهة فرع شارع الجامعة', '#F47A26') }
        },
        branches: [
          { id: 'br-101', name_ar: 'فرع مدينة نصر — شارع الجامعة', address_ar: 'شارع الجامعة — مدينة نصر', phone: '02-2270-0011', lat: 30.0648, lng: 31.3318, zone_id: 'zone-nasr', hours: '11 ص – 2 ص', is_active: true },
          { id: 'br-102', name_ar: 'فرع مكرم عبيد', address_ar: 'شارع مكرم عبيد — مدينة نصر', phone: '02-2270-0019', lat: 30.0628, lng: 31.3478, zone_id: 'zone-nasr', hours: '12 م – 3 ص', is_active: true }
        ],
        created_at: minsAgo(18000)
      },
      {
        id: 'prt-2',
        type: 'restaurant',
        name_ar: 'مشويات الأصيل',
        category_ar: 'مشويات شرقية',
        owner_name: 'محمود عبد الفتاح',
        phone: '011-0000-2022',
        logo_url: docImg('مشويات الأصيل', 'شعار المطعم — مصر الجديدة', '#F47A26'),
        verification_status: 'APPROVED',
        is_active: true,
        admin_notes: 'معتمد وجاهز للطلبات.',
        internal_notes: 'أعلى تقييم عملاء في مصر الجديدة.',
        documents: {
          commercial_register: { status: 'APPROVED', url: docImg('السجل التجاري', 'مشويات الأصيل — سجل #89102', '#673B91') },
          tax_card:            { status: 'APPROVED', url: docImg('البطاقة الضريبية', 'مشويات الأصيل', '#4B2573') },
          activity_license:    { status: 'APPROVED', url: docImg('رخصة النشاط', 'رخصة مطعم سارية', '#22A85A') },
          storefront_photo:    { status: 'APPROVED', url: docImg('صورة الواجهة', 'ميدان الحجاز — مصر الجديدة', '#F47A26') }
        },
        branches: [
          { id: 'br-201', name_ar: 'فرع ميدان الحجاز', address_ar: 'ميدان الحجاز — مصر الجديدة', phone: '02-2630-0022', lat: 30.1016, lng: 31.3418, zone_id: 'zone-helio', hours: '12 م – 3 ص', is_active: true }
        ],
        created_at: minsAgo(14000)
      },
      {
        id: 'prt-3',
        type: 'supermarket',
        name_ar: 'سوبر ماركت البركة فريش',
        category_ar: 'سوبر ماركت وبقالة يومية',
        owner_name: 'طارق المنشاوي',
        phone: '012-0000-3033',
        logo_url: docImg('البركة فريش', 'سوبر ماركت — مدينة نصر', '#22A85A'),
        verification_status: 'APPROVED',
        is_active: true,
        admin_notes: 'فرعان مرتبطان ومفعّلان.',
        internal_notes: 'تغليف ممتاز للطلبات السريعة.',
        documents: {
          commercial_register: { status: 'APPROVED', url: docImg('السجل التجاري', 'البركة فريش للتجارة #55210', '#22A85A') },
          tax_card:            { status: 'APPROVED', url: docImg('البطاقة الضريبية', 'سارية', '#4B2573') },
          activity_license:    { status: 'APPROVED', url: docImg('رخصة النشاط', 'سوبر ماركت معتمد', '#22A85A') },
          storefront_photo:    { status: 'APPROVED', url: docImg('صورة الواجهة', 'شارع عباس العقاد', '#673B91') }
        },
        branches: [
          { id: 'br-301', name_ar: 'البركة فريش — عباس العقاد', address_ar: 'شارع عباس العقاد — مدينة نصر', phone: '02-2410-0033', lat: 30.0604, lng: 31.3372, zone_id: 'zone-nasr', hours: '24 ساعة', is_active: true },
          { id: 'br-302', name_ar: 'البركة فريش — أرض الجولف', address_ar: 'شارع النزهة — أرض الجولف', phone: '02-2410-0039', lat: 30.0865, lng: 31.3340, zone_id: 'zone-helio', hours: '7 ص – 2 ص', is_active: true }
        ],
        created_at: minsAgo(9000)
      },
      {
        id: 'prt-4',
        type: 'restaurant',
        name_ar: 'مطعم فطائر الشرق',
        category_ar: 'فطائر ومخبوزات شرقية',
        owner_name: 'سامح الديب',
        phone: '010-0000-5055',
        logo_url: docImg('فطائر الشرق', 'طلب تسجيل جديد', '#F47A26'),
        verification_status: 'PENDING_REVIEW',
        is_active: false,
        admin_notes: '',
        internal_notes: 'طلب جديد — يرجى فحص وضوح السجل التجاري.',
        documents: {
          commercial_register: { status: 'UPLOADED_PENDING_REVIEW', url: docImg('السجل التجاري', 'فطائر الشرق — بانتظار الاعتماد', '#F47A26') },
          tax_card:            { status: 'UPLOADED_PENDING_REVIEW', url: docImg('البطاقة الضريبية', 'فطائر الشرق', '#673B91') },
          activity_license:    { status: 'UPLOADED_PENDING_REVIEW', url: docImg('رخصة النشاط', 'رخصة تشغيل مطعم', '#4B2573') },
          storefront_photo:    { status: 'UPLOADED_PENDING_REVIEW', url: docImg('صورة الواجهة', 'مصطفى النحاس — مدينة نصر', '#22A85A') }
        },
        branches: [
          { id: 'br-401', name_ar: 'فرع مصطفى النحاس', address_ar: 'شارع مصطفى النحاس — مدينة نصر', phone: '02-2670-0055', lat: 30.0562, lng: 31.3516, zone_id: 'zone-nasr', hours: '8 ص – 1 ص', is_active: false }
        ],
        created_at: minsAgo(75)
      },
      {
        id: 'prt-5',
        type: 'supermarket',
        name_ar: 'سوبر ماركت النور إكسبريس',
        category_ar: 'سوبر ماركت ومنتجات ألبان',
        owner_name: 'ياسر نبيل',
        phone: '015-0000-6066',
        logo_url: docImg('النور إكسبريس', 'سوبر ماركت — طلب جديد', '#2F7CF6'),
        verification_status: 'PENDING_REVIEW',
        is_active: false,
        admin_notes: '',
        internal_notes: 'طلب انضمام سوبر ماركت في نطاق مصر الجديدة.',
        documents: {
          commercial_register: { status: 'UPLOADED_PENDING_REVIEW', url: docImg('السجل التجاري', 'النور إكسبريس #91204', '#2F7CF6') },
          tax_card:            { status: 'UPLOADED_PENDING_REVIEW', url: docImg('البطاقة الضريبية', 'النور إكسبريس', '#673B91') },
          activity_license:    { status: 'UPLOADED_PENDING_REVIEW', url: docImg('رخصة النشاط', 'نشاط سوبر ماركت', '#22A85A') },
          storefront_photo:    { status: 'UPLOADED_PENDING_REVIEW', url: docImg('صورة الواجهة', 'ميدان تريومف — مصر الجديدة', '#F47A26') }
        },
        branches: [
          { id: 'br-501', name_ar: 'فرع تريومف الرئيسي', address_ar: 'ميدان تريومف — مصر الجديدة', phone: '02-2640-0066', lat: 30.0980, lng: 31.3385, zone_id: 'zone-helio', hours: '8 ص – 2 ص', is_active: false }
        ],
        created_at: minsAgo(40)
      }
    ],

    // Delivery Couriers with ALL 7 Required Photos (Personal + ID F/B + Driving F/B + Vehicle F/B)
    drivers: [
      {
        id: 'drv-1',
        full_name: 'مصطفى صلاح',
        phone: '010-0000-8811',
        vehicle_type: 'سكوتر',
        vehicle_model: 'SYM Jet X 2025',
        vehicle_plate: 'ق ص ع 4821',
        zone_id: 'zone-nasr',
        account_status: 'approved',
        verification_status: 'verified',
        availability_status: 'busy',
        rating: 4.9,
        completed_today: 7,
        lat: 30.0686,
        lng: 31.3390,
        documents: {
          personal_photo:        { status: 'verified', url: docImg('صورة شخصية', 'مصطفى صلاح — مندوب معتمد', '#673B91') },
          national_id_front:     { status: 'verified', url: docImg('البطاقة (وجه)', 'بطاقة رقم قومي سارية', '#4B2573') },
          national_id_back:      { status: 'verified', url: docImg('البطاقة (ظهر)', 'بيانات العنوان والمهنة', '#4B2573') },
          driving_license_front: { status: 'verified', url: docImg('رخصة القيادة (وجه)', 'رخصة قيادة دراجة نارية', '#22A85A') },
          driving_license_back:  { status: 'verified', url: docImg('رخصة القيادة (ظهر)', 'سارية حتى 2029', '#22A85A') },
          vehicle_license_front: { status: 'verified', url: docImg('رخصة المركبة (وجه)', 'ق ص ع 4821', '#F47A26') },
          vehicle_license_back:  { status: 'verified', url: docImg('رخصة المركبة (ظهر)', 'تأمين وفحص فني ساري', '#F47A26') }
        }
      },
      {
        id: 'drv-2',
        full_name: 'إسلام عبد الله',
        phone: '011-0000-8822',
        vehicle_type: 'دراجة نارية',
        vehicle_model: 'Bajaj Boxer 150',
        vehicle_plate: 'ق ط ل 7190',
        zone_id: 'zone-helio',
        account_status: 'approved',
        verification_status: 'verified',
        availability_status: 'online',
        rating: 4.8,
        completed_today: 6,
        lat: 30.0940,
        lng: 31.3395,
        documents: {
          personal_photo:        { status: 'verified', url: docImg('صورة شخصية', 'إسلام عبد الله', '#673B91') },
          national_id_front:     { status: 'verified', url: docImg('البطاقة (وجه)', 'سارية', '#4B2573') },
          national_id_back:      { status: 'verified', url: docImg('البطاقة (ظهر)', 'سارية', '#4B2573') },
          driving_license_front: { status: 'verified', url: docImg('رخصة القيادة (وجه)', 'سارية', '#22A85A') },
          driving_license_back:  { status: 'verified', url: docImg('رخصة القيادة (ظهر)', 'سارية', '#22A85A') },
          vehicle_license_front: { status: 'verified', url: docImg('رخصة المركبة (وجه)', 'ق ط ل 7190', '#F47A26') },
          vehicle_license_back:  { status: 'verified', url: docImg('رخصة المركبة (ظهر)', 'سارية', '#F47A26') }
        }
      },
      {
        id: 'drv-3',
        full_name: 'عمر حسن علي',
        phone: '012-0000-8833',
        vehicle_type: 'سكوتر',
        vehicle_model: 'Benelli Caffenero',
        vehicle_plate: 'ق ن م 3305',
        zone_id: 'zone-nasr',
        account_status: 'approved',
        verification_status: 'verified',
        availability_status: 'online',
        rating: 4.7,
        completed_today: 5,
        lat: 30.0585,
        lng: 31.3450,
        documents: {
          personal_photo:        { status: 'verified', url: docImg('صورة شخصية', 'عمر حسن علي', '#673B91') },
          national_id_front:     { status: 'verified', url: docImg('البطاقة (وجه)', 'سارية', '#4B2573') },
          national_id_back:      { status: 'verified', url: docImg('البطاقة (ظهر)', 'سارية', '#4B2573') },
          driving_license_front: { status: 'verified', url: docImg('رخصة القيادة (وجه)', 'سارية', '#22A85A') },
          driving_license_back:  { status: 'verified', url: docImg('رخصة القيادة (ظهر)', 'سارية', '#22A85A') },
          vehicle_license_front: { status: 'verified', url: docImg('رخصة المركبة (وجه)', 'ق ن م 3305', '#F47A26') },
          vehicle_license_back:  { status: 'verified', url: docImg('رخصة المركبة (ظهر)', 'سارية', '#F47A26') }
        }
      },
      {
        id: 'drv-4',
        full_name: 'رامي سعيد محمود',
        phone: '010-0000-8855',
        vehicle_type: 'سكوتر',
        vehicle_model: 'SYM Fiddle 4',
        vehicle_plate: 'ق و هـ 1147',
        zone_id: 'zone-nasr',
        account_status: 'pending',
        verification_status: 'pending',
        availability_status: 'offline',
        rating: 0,
        completed_today: 0,
        lat: 30.0725,
        lng: 31.3340,
        documents: {
          personal_photo:        { status: 'pending', url: docImg('صورة شخصية', 'رامي سعيد — طلب جديد', '#673B91') },
          national_id_front:     { status: 'pending', url: docImg('البطاقة (وجه)', 'بانتظار المطابقة', '#4B2573') },
          national_id_back:      { status: 'pending', url: docImg('البطاقة (ظهر)', 'بانتظار المطابقة', '#4B2573') },
          driving_license_front: { status: 'pending', url: docImg('رخصة القيادة (وجه)', 'بانتظار المطابقة', '#22A85A') },
          driving_license_back:  { status: 'pending', url: docImg('رخصة القيادة (ظهر)', 'بانتظار المطابقة', '#22A85A') },
          vehicle_license_front: { status: 'pending', url: docImg('رخصة المركبة (وجه)', 'ق و هـ 1147', '#F47A26') },
          vehicle_license_back:  { status: 'pending', url: docImg('رخصة المركبة (ظهر)', 'بانتظار المطابقة', '#F47A26') }
        }
      }
    ],

    orders: [
      {
        id: 'ord-2458', order_number: 2458, partner_id: 'prt-1', branch_id: 'br-101', zone_id: 'zone-nasr',
        assigned_driver_id: 'drv-1', customer_name: 'أحمد الشريف', customer_phone_hidden: '010-0000-7284',
        phone_revealed: false, customer_address: 'أمام مول سيتي ستارز — عمارة 8، الدور 4',
        customer_lat: 30.0729, customer_lng: 31.3458, distance_km: 2.5, estimated_minutes: 12,
        status: 'DRIVER_HEADING_TO_CUSTOMER', verification_code: '7284',
        items: ['بيتزا مارجريتا عائلي ×1', 'بيتزا دجاج باربكيو ×1', 'مشروب غازي ×2'],
        created_at: minsAgo(22),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(22), note: 'نُشر الطلب من مطعم بيتزا الشام' },
          { status: 'ACCEPTED', at: minsAgo(18), note: 'استلمه المندوب مصطفى صلاح' },
          { status: 'DRIVER_HEADING_TO_CUSTOMER', at: minsAgo(6), note: 'المندوب في طريقه للعميل الآن' }
        ]
      },
      {
        id: 'ord-2459', order_number: 2459, partner_id: 'prt-3', branch_id: 'br-301', zone_id: 'zone-nasr',
        assigned_driver_id: null, customer_name: 'سلمى عادل', customer_phone_hidden: '011-0000-4910',
        phone_revealed: false, customer_address: 'شارع النزهة — أرض الجولف، عمارة 21',
        customer_lat: 30.0846, customer_lng: 31.3324, distance_km: 3.0, estimated_minutes: 14,
        status: 'SEARCHING_FOR_DRIVER', verification_code: '4910',
        items: ['مشتريات سوبر ماركت (ألبان ومخبوزات وخضروات طازجة)'],
        created_at: minsAgo(7),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(7), note: 'طلب سوبر ماركت البركة فريش بانتظار مندوب' }
        ]
      },
      {
        id: 'ord-2460', order_number: 2460, partner_id: 'prt-2', branch_id: 'br-201', zone_id: 'zone-helio',
        assigned_driver_id: 'drv-2', customer_name: 'كريم منصور', customer_phone_hidden: '012-0000-6352',
        phone_revealed: false, customer_address: 'شارع الثورة — مصر الجديدة، الدور 5',
        customer_lat: 30.0880, customer_lng: 31.3470, distance_km: 2.1, estimated_minutes: 11,
        status: 'DRIVER_ARRIVED_AT_RESTAURANT', verification_code: '6352',
        items: ['وجبة مشويات مشكل ×2', 'سلطة طحينة ×2'],
        created_at: minsAgo(13),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(13), note: 'نُشر من فرع ميدان الحجاز' },
          { status: 'DRIVER_ARRIVED_AT_RESTAURANT', at: minsAgo(3), note: 'وصل المندوب إسلام عبد الله للاستلام' }
        ]
      },
      {
        id: 'ord-2461', order_number: 2461, partner_id: 'prt-1', branch_id: 'br-102', zone_id: 'zone-nasr',
        assigned_driver_id: 'drv-3', customer_name: 'يوسف حلمي', customer_phone_hidden: '015-0000-8149',
        phone_revealed: false, customer_address: 'بجوار الحديقة الدولية — مدينة نصر',
        customer_lat: 30.0496, customer_lng: 31.3368, distance_km: 2.8, estimated_minutes: 12,
        status: 'DELIVERED', verification_code: '8149',
        items: ['بيتزا سوبريم عائلي ×1', 'أصابع موتزاريلا ×1'],
        created_at: minsAgo(80),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(80), note: 'نُشر من فرع مكرم عبيد' },
          { status: 'DELIVERED', at: minsAgo(52), note: 'تم التسليم بنجاح بكود التحقق' }
        ]
      }
    ],

    notifications: [
      { id: 'nt-1', target: 'ALL_PARTNERS', title: 'تحديث أوقات الذروة لنهاية الأسبوع', body: 'يرجى التأكد من تفعيل الفروع المتاحة قبل الساعة 5 مساءً لضمان سرعة وصول المناديب.', created_at: minsAgo(620) },
      { id: 'nt-2', target: 'ALL_DRIVERS', title: 'تغطية منطقة مصر الجديدة', body: 'نشاط مرتفع للطلبات الآن في نطاق ميدان الحجاز وأرض الجولف.', created_at: minsAgo(90) }
    ],

    auditLog: [
      { id: 'aud-1', actor: 'النظام', scope: 'المناطق', action: 'تفعيل منطقة تشغيل', target: 'مدينة نصر + مصر الجديدة', note: 'التطبيقان نشطان بشكل مستقل في كل منطقة', at: minsAgo(180) },
      { id: 'aud-2', actor: 'النظام', scope: 'الشركاء', action: 'ربط فروع متعددة', target: 'سوبر ماركت البركة فريش', note: 'ربط فرع عباس العقاد وفرع أرض الجولف', at: minsAgo(120) }
    ],

    dailySeries: [
      { day: 'السبت',   orders: 68 },
      { day: 'الأحد',   orders: 74 },
      { day: 'الإثنين', orders: 64 },
      { day: 'الثلاثاء', orders: 86 },
      { day: 'الأربعاء', orders: 95 },
      { day: 'الخميس',  orders: 112 },
      { day: 'الجمعة',  orders: 124 }
    ]
  };
};
