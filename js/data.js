/* ============================================================================
   SEKKA UNIFIED PLATFORM — Seed Store & Exact Financial Formulas
   Matches BOTH:
   - Sekka Restaurants Supabase schema
   - Sekka Delivery Android schema & PreviewDriverLocalDataSource.kt
   ============================================================================ */

window.SEKKA_STORAGE_KEY = 'sekka-unified-sandbox-v1';

window.SEKKA_ORDER_STATUS_META = {
  SEARCHING_FOR_DRIVER:       { labelAr: 'يبحث عن مندوب', labelEn: 'Searching',     badge: 'badge-orange', step: 0, kanban: 'available' },
  ACCEPTED:                   { labelAr: 'تم قبول الطلب', labelEn: 'Accepted',      badge: 'badge-blue',   step: 1, kanban: 'active' },
  DRIVER_HEADING_TO_RESTAURANT:{ labelAr: 'في الطريق للمطعم', labelEn: 'To Restaurant', badge: 'badge-blue', step: 1, kanban: 'active' },
  DRIVER_ARRIVED_AT_RESTAURANT:{ labelAr: 'وصل المطعم',  labelEn: 'At Restaurant', badge: 'badge-purple', step: 2, kanban: 'active' },
  PICKED_UP:                  { labelAr: 'تم الاستلام',   labelEn: 'Picked Up',     badge: 'badge-purple', step: 3, kanban: 'onway' },
  DRIVER_HEADING_TO_CUSTOMER: { labelAr: 'في الطريق للعميل', labelEn: 'On The Way', badge: 'badge-amber', step: 4, kanban: 'onway' },
  DELIVERED:                  { labelAr: 'تم التسليم',    labelEn: 'Delivered',     badge: 'badge-green',  step: 5, kanban: 'done' },
  COMPLETED:                  { labelAr: 'مكتمل',         labelEn: 'Completed',     badge: 'badge-green',  step: 5, kanban: 'done' },
  CANCELLED:                  { labelAr: 'ملغي',          labelEn: 'Cancelled',     badge: 'badge-red',    step: -1, kanban: 'done' }
};

window.SEKKA_VERIF_META = {
  APPROVED:                { labelAr: 'معتمد',           labelEn: 'Approved',        badge: 'badge-green' },
  PENDING_REVIEW:          { labelAr: 'قيد المراجعة',    labelEn: 'Pending Review',  badge: 'badge-amber' },
  NEEDS_CORRECTION:        { labelAr: 'يحتاج تصحيح',     labelEn: 'Needs Fix',       badge: 'badge-orange' },
  REJECTED:                { labelAr: 'مرفوض',           labelEn: 'Rejected',        badge: 'badge-red' },
  SUSPENDED:               { labelAr: 'موقوف',           labelEn: 'Suspended',       badge: 'badge-neutral' },
  DRAFT:                   { labelAr: 'مسودة',           labelEn: 'Draft',           badge: 'badge-neutral' },
  UPLOADED_PENDING_REVIEW: { labelAr: 'بانتظار المراجعة', labelEn: 'Pending',        badge: 'badge-amber' },
  verified:                { labelAr: 'موثّق',           labelEn: 'Verified',        badge: 'badge-green' },
  approved:                { labelAr: 'معتمد',           labelEn: 'Approved',        badge: 'badge-green' },
  pending:                 { labelAr: 'قيد المراجعة',    labelEn: 'Pending',         badge: 'badge-amber' },
  rejected:                { labelAr: 'مرفوض',           labelEn: 'Rejected',        badge: 'badge-red' },
  suspended:               { labelAr: 'موقوف',           labelEn: 'Suspended',       badge: 'badge-neutral' }
};

window.SEKKA_DOC_TYPES = {
  COMMERCIAL_REGISTRATION: 'السجل التجاري',
  STOREFRONT_PHOTO:        'صورة واجهة المطعم',
  RESTAURANT_LICENSE:      'رخصة تشغيل المطعم',
  TAX_CARD:                'البطاقة الضريبية',
  ADDITIONAL_DOCUMENT:     'مستند إضافي',
  national_id_front:       'البطاقة الشخصية (أمام)',
  national_id_back:        'البطاقة الشخصية (خلف)',
  driving_license:         'رخصة القيادة',
  vehicle_license:         'رخصة المركبة',
  personal_photo:          'صورة شخصية',
  criminal_record:         'فيش جنائي'
};

window.calcOrderFinancials = function (foodTotal, deliveryFee, restPct, driverPct) {
  const f = Math.max(0, Number(foodTotal) || 0);
  const d = Math.max(0, Number(deliveryFee) || 0);
  const rp = Math.min(100, Math.max(0, Number(restPct) || 0));
  const dp = Math.min(100, Math.max(0, Number(driverPct) || 0));
  const restaurantCommission = Math.round(f * rp) / 100;
  const driverCommission = Math.round(f * dp) / 100;
  const driverNet = Math.round((d - driverCommission) * 100) / 100;
  const restaurantNet = Math.round((f - restaurantCommission) * 100) / 100;
  const platformTotal = Math.round((restaurantCommission + driverCommission) * 100) / 100;
  return {
    foodTotal: f,
    deliveryFee: d,
    restaurantCommission,
    driverCommission,
    driverNet,
    restaurantNet,
    platformTotal,
    grandTotal: Math.round((f + d) * 100) / 100
  };
};

window.createSekkaSeedState = function () {
  const now = Date.now();
  const minsAgo = (m) => new Date(now - m * 60000).toISOString();

  return {
    meta: {
      isSandbox: true,
      lastResetAt: new Date().toISOString()
    },
    platformSettings: {
      id: 1,
      restaurant_commission_percent: 8.0,
      driver_commission_percent: 2.0,
      invoice_collection_policy: 'DRIVER_COLLECTS_FOR_RESTAURANT',
      updated_at: minsAgo(140)
    },
    websiteConfig: {
      announcementEnabled: true,
      announcementText: 'انضم الآن لمنظومة سِكّة — تفعيل سريع للمطاعم والمناديب في مدينة نصر ومصر الجديدة!',
      maintenanceMode: false,
      allowRestaurantSignup: true,
      allowDriverSignup: true,
      heroTitleA: 'منظومة سِكّة: بنوصل المطاعم',
      heroTitleB: 'بأسرع مناديب في مدينتك',
      heroLead: 'منصة مصرية متكاملة تربط تطبيق سِكّة للمطاعم بتطبيق سِكّة للتوصيل: نشر لحظي للطلبات، رادار ذكي للمناديب، مسارات OSRM فعلية، مطابقة إيصالات OCR، وتسويات أسبوعية شفافة بالكامل.',
      supportPhone: '010-2000-7352',
      supportWhatsapp: '201020007352',
      supportEmail: 'support@sekka-eg.com',
      coverageAreas: ['القاهرة — مدينة نصر', 'القاهرة — مصر الجديدة', 'أرض الجولف • تريومف', 'التوسع القادم: المعادي والتجمع'],
      sections: {
        ecosystem: true,
        journey: true,
        calculator: true,
        security: true,
        faq: true
      },
      faqs: [
        {
          id: 'faq-1',
          q: 'كيف يتم حساب عمولة المنصة وصافي ربح المندوب؟',
          a: 'تُحتسب العمولة كنسبة مئوية من قيمة الطعام فقط وليس من رسوم التوصيل. مثال: طلب فاتورته 400 ج.م ورسوم توصيله 60 ج.م مع عمولة مندوب 2% ← تُخصم 8 ج.م عمولة ويبقى صافي ربح المندوب 52 ج.م.'
        },
        {
          id: 'faq-2',
          q: 'كيف يسجّل مطعمي ويبدأ استقبال المناديب؟',
          a: 'اضغط «سجّل مطعمك» وأرسل بيانات الفرع والمستندات المطلوبة (السجل التجاري، البطاقة الضريبية، رخصة التشغيل، صورة الواجهة)، وتتم المراجعة والتفعيل سريعاً من إدارة سِكّة.'
        },
        {
          id: 'faq-3',
          q: 'هل يظهر رقم هاتف العميل لكل المناديب في التطبيق؟',
          a: 'لا أبداً. تحجب سِكّة رقم هاتف العميل بالكامل في شاشة الرادار ولا تتيحه إلا للمندوب الذي قبل الطلب فعلياً لضمان أعلى مستوى خصوصية.'
        },
        {
          id: 'faq-4',
          q: 'كيف يتم ضمان تسليم الطلب بشكل صحيح؟',
          a: 'تعتمد سِكّة على نظام تحقق مزدوج: كود استلام من المطعم (PICKUP_CODE) ثم كود تسليم رباعي مشفّر (4 أرقام) يستلمه المندوب من العميل عند الباب قبل إغلاق الطلب.'
        }
      ]
    },
    restaurants: [
      {
        id: 'rest-1',
        external_restaurant_id: 'EXT-REST-101',
        name_ar: 'مطعم بيتزا ديليفري',
        category_ar: 'بيتزا ومعجنات',
        owner_full_name_ar: 'هاني فؤاد الشافعي',
        contact_phone: '010-0000-1011',
        email: 'pizza.delivery@example.test',
        verification_status: 'APPROVED',
        is_active: true,
        allow_resubmission: false,
        administrator_notes_ar: 'جميع المستندات مستوفاة وتم تفعيل الفرع الرئيسي.',
        internal_notes: 'التزام ممتاز بوقت التجهيز (14 دقيقة متوسط).',
        branches: [
          { id: 'br-1', name_ar: 'مدينة نصر — شارع الجامعة', address_ar: 'شارع الجامعة - مدينة نصر', phone_number: '02-2270-0011', lat: 30.0648, lng: 31.3318, hours: '11:00 ص – 02:00 ص', is_primary: true, is_active: true }
        ],
        created_at: minsAgo(18000)
      },
      {
        id: 'rest-2',
        external_restaurant_id: 'EXT-REST-102',
        name_ar: 'مطعم كبايجي',
        category_ar: 'مشويات شرقية',
        owner_full_name_ar: 'محمود عبد الفتاح',
        contact_phone: '011-0000-2022',
        email: 'kababgy@example.test',
        verification_status: 'APPROVED',
        is_active: true,
        allow_resubmission: false,
        administrator_notes_ar: 'معتمد وجاهز لاستقبال المناديب.',
        internal_notes: 'أعلى متوسط قيمة فاتورة في مصر الجديدة.',
        branches: [
          { id: 'br-2', name_ar: 'مصر الجديدة — ميدان الحجاز', address_ar: 'ميدان الحجاز - مصر الجديدة', phone_number: '02-2630-0022', lat: 30.1016, lng: 31.3418, hours: '12:00 م – 03:00 ص', is_primary: true, is_active: true }
        ],
        created_at: minsAgo(15200)
      },
      {
        id: 'rest-3',
        external_restaurant_id: 'EXT-REST-103',
        name_ar: 'مطعم شاورما الأصلي',
        category_ar: 'شاورما ومأكولات سورية',
        owner_full_name_ar: 'أنس الخطيب',
        contact_phone: '012-0000-3033',
        email: 'asli.shawarma@example.test',
        verification_status: 'APPROVED',
        is_active: true,
        allow_resubmission: false,
        administrator_notes_ar: 'تم اعتماد الحساب بنجاح.',
        internal_notes: 'طلب قوي في أوقات الذروة المسائية.',
        branches: [
          { id: 'br-3', name_ar: 'مدينة نصر — شارع النزهة', address_ar: 'شارع النزهة - مدينة نصر', phone_number: '02-2410-0033', lat: 30.0772, lng: 31.3422, hours: '10:00 ص – 02:30 ص', is_primary: true, is_active: true }
        ],
        created_at: minsAgo(12400)
      },
      {
        id: 'rest-4',
        external_restaurant_id: 'EXT-REST-104',
        name_ar: 'مطعم برجر لاند',
        category_ar: 'برجر ووجبات سريعة',
        owner_full_name_ar: 'كريم مجدي',
        contact_phone: '015-0000-4044',
        email: 'burger.land@example.test',
        verification_status: 'APPROVED',
        is_active: true,
        allow_resubmission: false,
        administrator_notes_ar: 'مفعّل على شبكة التوصيل.',
        internal_notes: 'ينصح بتذكيره برفع صورة إيصال واضحة لـ OCR.',
        branches: [
          { id: 'br-4', name_ar: 'مدينة نصر — مكرم عبيد', address_ar: 'شارع مكرم عبيد - مدينة نصر', phone_number: '02-2280-0044', lat: 30.0620, lng: 31.3490, hours: '12:00 م – 04:00 ص', is_primary: true, is_active: true }
        ],
        created_at: minsAgo(9100)
      },
      {
        id: 'rest-5',
        external_restaurant_id: 'EXT-REST-105',
        name_ar: 'مطعم فطائر الشرق',
        category_ar: 'فطائر شرقية ومخبوزات',
        owner_full_name_ar: 'سامح إبراهيم الديب',
        contact_phone: '010-0000-5055',
        email: 'sharq.pies@example.test',
        verification_status: 'PENDING_REVIEW',
        is_active: false,
        allow_resubmission: false,
        administrator_notes_ar: '',
        internal_notes: 'طلب جديد — يرجى مراجعة وضوح البطاقة الضريبية.',
        branches: [
          { id: 'br-5', name_ar: 'مدينة نصر — مصطفى النحاس', address_ar: 'شارع مصطفى النحاس - مدينة نصر', phone_number: '02-2670-0055', lat: 30.0562, lng: 31.3516, hours: '08:00 ص – 01:00 ص', is_primary: true, is_active: false }
        ],
        created_at: minsAgo(95)
      },
      {
        id: 'rest-6',
        external_restaurant_id: 'EXT-REST-106',
        name_ar: 'مطعم مشويات النيل',
        category_ar: 'مشويات وطواجن',
        owner_full_name_ar: 'علاء الدين فتحي',
        contact_phone: '011-0000-6066',
        email: 'nile.grills@example.test',
        verification_status: 'NEEDS_CORRECTION',
        is_active: false,
        allow_resubmission: true,
        administrator_notes_ar: 'يرجى إعادة رفع صورة رخصة المطعم بدقة أوضح مع إظهار تاريخ السريان.',
        internal_notes: 'الصورة المرفوعة سابقاً مقطوعة من الحافة السفلية.',
        branches: [
          { id: 'br-6', name_ar: 'مصر الجديدة — شارع الثورة', address_ar: 'شارع الثورة - مصر الجديدة', phone_number: '02-2418-0066', lat: 30.0825, lng: 31.3472, hours: '11:30 ص – 02:00 ص', is_primary: true, is_active: false }
        ],
        created_at: minsAgo(620)
      }
    ],
    restaurantDocuments: [
      { id: 'rdoc-1', restaurant_id: 'rest-5', document_type: 'COMMERCIAL_REGISTRATION', file_name: 'cr-sharq-pies.pdf', size_kb: 840, verification_status: 'UPLOADED_PENDING_REVIEW', admin_note_ar: '' },
      { id: 'rdoc-2', restaurant_id: 'rest-5', document_type: 'TAX_CARD', file_name: 'tax-sharq-pies.jpg', size_kb: 612, verification_status: 'UPLOADED_PENDING_REVIEW', admin_note_ar: '' },
      { id: 'rdoc-3', restaurant_id: 'rest-5', document_type: 'STOREFRONT_PHOTO', file_name: 'front-sharq.webp', size_kb: 420, verification_status: 'APPROVED', admin_note_ar: 'واضحة ومطابقة للعنوان' },
      { id: 'rdoc-4', restaurant_id: 'rest-6', document_type: 'RESTAURANT_LICENSE', file_name: 'license-nile.jpg', size_kb: 1120, verification_status: 'NEEDS_CORRECTION', admin_note_ar: 'تاريخ الانتهاء غير ظاهر' },
      { id: 'rdoc-5', restaurant_id: 'rest-1', document_type: 'COMMERCIAL_REGISTRATION', file_name: 'cr-pizza-delivery.pdf', size_kb: 780, verification_status: 'APPROVED', admin_note_ar: 'ساري حتى 2028' }
    ],
    drivers: [
      { id: 'drv-1', full_name: 'مصطفى صلاح', phone: '010-0000-8811', vehicle_type: 'سكوتر', vehicle_model: 'SYM Jet X 2025', vehicle_plate: 'ق ص ع 4821', account_status: 'approved', verification_status: 'verified', availability_status: 'busy', rating: 4.9, completed_today: 7, cash_on_hand: 860, lat: 30.0686, lng: 31.3390 },
      { id: 'drv-2', full_name: 'إسلام عبد الله', phone: '011-0000-8822', vehicle_type: 'دراجة نارية', vehicle_model: 'Bajaj Boxer 150', vehicle_plate: 'ق ط ل 7190', account_status: 'approved', verification_status: 'verified', availability_status: 'online', rating: 4.8, completed_today: 6, cash_on_hand: 540, lat: 30.0920, lng: 31.3385 },
      { id: 'drv-3', full_name: 'عمر حسن علي', phone: '012-0000-8833', vehicle_type: 'سكوتر', vehicle_model: 'Benelli Caffenero', vehicle_plate: 'ق ن م 3305', account_status: 'approved', verification_status: 'verified', availability_status: 'online', rating: 4.7, completed_today: 4, cash_on_hand: 390, lat: 30.0642, lng: 31.3455 },
      { id: 'drv-4', full_name: 'زياد محمد رشدي', phone: '015-0000-8844', vehicle_type: 'دراجة نارية', vehicle_model: 'Haojue KA150', vehicle_plate: 'ق د ر 9012', account_status: 'approved', verification_status: 'verified', availability_status: 'offline', rating: 4.6, completed_today: 2, cash_on_hand: 0, lat: 30.0580, lng: 31.3510 },
      { id: 'drv-5', full_name: 'رامي سعيد محمود', phone: '010-0000-8855', vehicle_type: 'سكوتر', vehicle_model: 'SYM Fiddle 4', vehicle_plate: 'ق و هـ 1147', account_status: 'pending', verification_status: 'pending', availability_status: 'offline', rating: 0, completed_today: 0, cash_on_hand: 0, lat: 30.0750, lng: 31.3330 }
    ],
    driverDocuments: [
      { id: 'ddoc-1', driver_id: 'drv-5', document_type: 'national_id_front', verification_status: 'pending', rejection_reason: '' },
      { id: 'ddoc-2', driver_id: 'drv-5', document_type: 'driving_license', verification_status: 'pending', rejection_reason: '' },
      { id: 'ddoc-3', driver_id: 'drv-5', document_type: 'criminal_record', verification_status: 'pending', rejection_reason: '' },
      { id: 'ddoc-4', driver_id: 'drv-1', document_type: 'driving_license', verification_status: 'verified', rejection_reason: '' },
      { id: 'ddoc-5', driver_id: 'drv-2', document_type: 'vehicle_license', verification_status: 'verified', rejection_reason: '' }
    ],
    orders: [
      {
        id: 'ord-2458',
        order_number: 2458,
        restaurant_id: 'rest-1',
        branch_id: 'br-1',
        assigned_driver_id: 'drv-1',
        customer_name: 'أحمد محمد',
        customer_phone_hidden: '010-0000-7284',
        phone_revealed: false,
        customer_address: 'أمام مول سيتي ستارز — عمارة 8، الدور 4، شقة 12',
        landmark_ar: 'البوابة المقابلة للسوق التجاري',
        customer_lat: 30.0729,
        customer_lng: 31.3458,
        invoice_total: 400,
        delivery_fee: 56,
        distance_km: 2.5,
        estimated_minutes: 12,
        payment_method: 'cash_on_delivery',
        status: 'DRIVER_HEADING_TO_CUSTOMER',
        verification_code: '7284',
        pickup_code: '3190',
        items: [
          { name: 'بيتزا مارجريتا عائلي', qty: 1, price: 210 },
          { name: 'بيتزا دجاج باربكيو وسط', qty: 1, price: 150 },
          { name: 'مشروب غازي بارد', qty: 2, price: 20 }
        ],
        receipt: { entered_invoice_amount: 400, ocr_extracted_amount: 400, verification_status: 'MATCHED' },
        created_at: minsAgo(24),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(24), note: 'تم نشر الطلب من تطبيق المطاعم إلى الرادار' },
          { status: 'ACCEPTED', at: minsAgo(19), note: 'قبله المندوب مصطفى صلاح (قفل ذري ناجح)' },
          { status: 'PICKED_UP', at: minsAgo(9), note: 'تم تأكيد كود الاستلام من المطعم' },
          { status: 'DRIVER_HEADING_TO_CUSTOMER', at: minsAgo(6), note: 'المندوب في طريقه للعميل عبر مسار OSRM' }
        ]
      },
      {
        id: 'ord-2459',
        order_number: 2459,
        restaurant_id: 'rest-2',
        branch_id: 'br-2',
        assigned_driver_id: null,
        customer_name: 'سارة خالد',
        customer_phone_hidden: '011-0000-4910',
        phone_revealed: false,
        customer_address: 'شارع النزهة — أرض الجولف، عمارة 21، الدور 2',
        landmark_ar: 'بجوار صيدلية النزهة',
        customer_lat: 30.0846,
        customer_lng: 31.3324,
        invoice_total: 420,
        delivery_fee: 60,
        distance_km: 3.1,
        estimated_minutes: 14,
        payment_method: 'online_paid',
        status: 'SEARCHING_FOR_DRIVER',
        verification_code: '4910',
        pickup_code: '8821',
        items: [
          { name: 'وجبة مشويات مشكل كبير', qty: 1, price: 360 },
          { name: 'سلطة طحينة ومخلل', qty: 2, price: 30 }
        ],
        receipt: { entered_invoice_amount: 420, ocr_extracted_amount: 445, verification_status: 'MISMATCH_FLAGGED' },
        created_at: minsAgo(8),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(8), note: 'منشور في الرادار — بانتظار قبول مندوب (تنبيه فرق OCR: 25 ج.م)' }
        ]
      },
      {
        id: 'ord-2460',
        order_number: 2460,
        restaurant_id: 'rest-3',
        branch_id: 'br-3',
        assigned_driver_id: 'drv-2',
        customer_name: 'يوسف طارق',
        customer_phone_hidden: '012-0000-6352',
        phone_revealed: false,
        customer_address: 'شارع عباس العقاد — برج الأندلس، الدور 6',
        landmark_ar: 'مدخل البرج الشرقي',
        customer_lat: 30.0604,
        customer_lng: 31.3372,
        invoice_total: 390,
        delivery_fee: 53,
        distance_km: 3.8,
        estimated_minutes: 16,
        payment_method: 'cash_on_delivery',
        status: 'DRIVER_ARRIVED_AT_RESTAURANT',
        verification_code: '6352',
        pickup_code: '5402',
        items: [
          { name: 'ساندوتش شاورما دجاج كبير', qty: 3, price: 100 },
          { name: 'بطاطس مقرمشة', qty: 2, price: 45 }
        ],
        receipt: { entered_invoice_amount: 390, ocr_extracted_amount: 390, verification_status: 'PENDING_REVIEW' },
        created_at: minsAgo(14),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(14), note: 'تم نشر الطلب من الفرع' },
          { status: 'ACCEPTED', at: minsAgo(11), note: 'قبله المندوب إسلام عبد الله' },
          { status: 'DRIVER_ARRIVED_AT_RESTAURANT', at: minsAgo(3), note: 'وصل المندوب إلى فرع النزهة للاستلام' }
        ]
      },
      {
        id: 'ord-2461',
        order_number: 2461,
        restaurant_id: 'rest-4',
        branch_id: 'br-4',
        assigned_driver_id: 'drv-3',
        customer_name: 'محمود حسن',
        customer_phone_hidden: '015-0000-8149',
        phone_revealed: false,
        customer_address: 'بجوار الحديقة الدولية — شارع عباس العقاد الفرعي',
        landmark_ar: 'مقابل المدخل الغربي للحديقة',
        customer_lat: 30.0496,
        customer_lng: 31.3368,
        invoice_total: 460,
        delivery_fee: 64,
        distance_km: 3.4,
        estimated_minutes: 13,
        payment_method: 'online_paid',
        status: 'DELIVERED',
        verification_code: '8149',
        pickup_code: '1104',
        items: [
          { name: 'وجبة برجر كلاسيك', qty: 2, price: 195 },
          { name: 'حلقات بصل مقرمشة', qty: 1, price: 70 }
        ],
        receipt: { entered_invoice_amount: 460, ocr_extracted_amount: 460, verification_status: 'VERIFIED_BY_ADMIN' },
        created_at: minsAgo(90),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(90), note: 'تم نشر الطلب' },
          { status: 'ACCEPTED', at: minsAgo(84), note: 'قبله المندوب عمر حسن علي' },
          { status: 'PICKED_UP', at: minsAgo(71), note: 'تم الاستلام' },
          { status: 'DELIVERED', at: minsAgo(55), note: 'تم التحقق من كود العميل (8149) وإتمام التسليم بنجاح' }
        ]
      },
      {
        id: 'ord-2462',
        order_number: 2462,
        restaurant_id: 'rest-1',
        branch_id: 'br-1',
        assigned_driver_id: 'drv-1',
        customer_name: 'نور الدين سامي',
        customer_phone_hidden: '010-0000-3319',
        phone_revealed: false,
        customer_address: 'المنطقة الثامنة — شارع حسن المأمون',
        landmark_ar: 'أمام مدرسة المنهل',
        customer_lat: 30.0684,
        customer_lng: 31.3574,
        invoice_total: 350,
        delivery_fee: 58,
        distance_km: 2.9,
        estimated_minutes: 11,
        payment_method: 'cash_on_delivery',
        status: 'DELIVERED',
        verification_code: '3319',
        pickup_code: '7741',
        items: [
          { name: 'فطيرة سجق وجبن عائلي', qty: 1, price: 240 },
          { name: 'فطيرة كاسترد وسكر', qty: 1, price: 110 }
        ],
        receipt: { entered_invoice_amount: 350, ocr_extracted_amount: 350, verification_status: 'MATCHED' },
        created_at: minsAgo(155),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(155), note: 'تم نشر الطلب' },
          { status: 'DELIVERED', at: minsAgo(125), note: 'تم التسليم بنجاح والتحصيل نقداً' }
        ]
      },
      {
        id: 'ord-2463',
        order_number: 2463,
        restaurant_id: 'rest-2',
        branch_id: 'br-2',
        assigned_driver_id: null,
        customer_name: 'منى إبراهيم',
        customer_phone_hidden: '011-0000-9045',
        phone_revealed: false,
        customer_address: 'ميدان تريومف — مصر الجديدة',
        landmark_ar: 'عمارة البنك التجاري',
        customer_lat: 30.1004,
        customer_lng: 31.3358,
        invoice_total: 520,
        delivery_fee: 66,
        distance_km: 3.6,
        estimated_minutes: 15,
        payment_method: 'online_paid',
        status: 'SEARCHING_FOR_DRIVER',
        verification_code: '9045',
        pickup_code: '6203',
        items: [
          { name: 'كيلو كفتة مشوية', qty: 1, price: 420 },
          { name: 'أرز بسمتي بالمكسرات', qty: 2, price: 50 }
        ],
        receipt: { entered_invoice_amount: 520, ocr_extracted_amount: 520, verification_status: 'MATCHED' },
        created_at: minsAgo(4),
        history: [
          { status: 'SEARCHING_FOR_DRIVER', at: minsAgo(4), note: 'بانتظار قبول مندوب في نطاق مصر الجديدة' }
        ]
      }
    ],
    notifications: [
      { id: 'nt-1', restaurant_id: 'rest-6', type: 'DOCUMENT_ACTION', title_ar: 'تحديث مطلوب في رخصة المطعم', body_ar: 'يرجى رفع صورة واضحة لرخصة المطعم مع إظهار تاريخ الانتهاء لإعادة المراجعة.', is_read: false, created_at: minsAgo(610) },
      { id: 'nt-2', restaurant_id: 'rest-2', type: 'OCR_ALERT', title_ar: 'تنبيه فرق إيصال في الطلب #2459', body_ar: 'قيمة الإيصال المستخرجة بالـ OCR (445 ج.م) تختلف عن المدخلة (420 ج.م).', is_read: false, created_at: minsAgo(7) },
      { id: 'nt-3', restaurant_id: 'ALL', type: 'POLICY', title_ar: 'تحديث ساعات الذروة لنهاية الأسبوع', body_ar: 'يرجى التأكد من تفعيل الفروع المتاحة قبل الساعة 5 مساءً لضمان سرعة الربط بالمناديب.', is_read: true, created_at: minsAgo(1440) }
    ],
    settlements: [
      { id: 'st-r1', scope: 'restaurant', entity_id: 'rest-1', entity_name: 'مطعم بيتزا ديليفري', period: '2026-12-18 → 2026-12-25', orders_count: 42, invoice_volume: 16800, delivery_fees: 2352, commission_due: 1344, status: 'PENDING_REVIEW' },
      { id: 'st-r2', scope: 'restaurant', entity_id: 'rest-2', entity_name: 'مطعم كبايجي', period: '2026-12-18 → 2026-12-25', orders_count: 31, invoice_volume: 14260, delivery_fees: 1860, commission_due: 1140.8, status: 'OPEN' },
      { id: 'st-r3', scope: 'restaurant', entity_id: 'rest-4', entity_name: 'مطعم برجر لاند', period: '2026-12-11 → 2026-12-18', orders_count: 27, invoice_volume: 10800, delivery_fees: 1620, commission_due: 864, status: 'SETTLED' },
      { id: 'st-d1', scope: 'driver', entity_id: 'drv-1', entity_name: 'مصطفى صلاح', period: '2026-12-18 → 2026-12-25', orders_count: 48, invoice_volume: 17900, delivery_fees: 2784, commission_due: 358, status: 'PENDING_REVIEW' },
      { id: 'st-d2', scope: 'driver', entity_id: 'drv-2', entity_name: 'إسلام عبد الله', period: '2026-12-18 → 2026-12-25', orders_count: 39, invoice_volume: 14200, delivery_fees: 2184, commission_due: 284, status: 'OPEN' },
      { id: 'st-d3', scope: 'driver', entity_id: 'drv-3', entity_name: 'عمر حسن علي', period: '2026-12-11 → 2026-12-18', orders_count: 34, invoice_volume: 12100, delivery_fees: 1904, commission_due: 242, status: 'SETTLED' }
    ],
    driverEvents: [
      { id: 'ev-1', order_number: 2458, driver_name: 'مصطفى صلاح', event_type: 'order_accepted', detail: 'قبول ذري عبر الرادار (مدينة نصر)', at: minsAgo(19) },
      { id: 'ev-2', order_number: 2459, driver_name: 'عمر حسن علي', event_type: 'order_previewed', detail: 'معاينة تفاصيل الطلب دون كشف هاتف العميل', at: minsAgo(6) },
      { id: 'ev-3', order_number: 2461, driver_name: 'عمر حسن علي', event_type: 'delivery_completed', detail: 'تطابق كود العميل (bcrypt verify)', at: minsAgo(55) },
      { id: 'ev-4', order_number: 2460, driver_name: 'زياد محمد رشدي', event_type: 'order_ignored', detail: 'تجاهل الطلب لابتعاد نطاق العمل', at: minsAgo(12) }
    ],
    auditLog: [
      { id: 'aud-1', actor: 'مدير النظام', scope: 'المطاعم', action: 'تعليق اعتماد مستند', target: 'مشويات النيل — رخصة المطعم', note: 'طلب إعادة رفع صورة واضحة وتفعيل allow_resubmission', at: minsAgo(615) },
      { id: 'aud-2', actor: 'مدير النظام', scope: 'الطلبات', action: 'تأكيد إيصال OCR', target: 'الطلب #2461 — برجر لاند', note: 'VERIFIED_BY_ADMIN بقيمة 460 ج.م', at: minsAgo(65) },
      { id: 'aud-3', actor: 'النظام الآلي', scope: 'الأمان', action: 'رصد فرق إيصال OCR', target: 'الطلب #2459 — كبايجي', note: 'المبلغ المدخل 420 ج.م مقابل OCR 445 ج.م', at: minsAgo(7) }
    ],
    dailySeries: [
      { day: 'السبت',   orders: 68, revenue: 3920 },
      { day: 'الأحد',   orders: 74, revenue: 4310 },
      { day: 'الإثنين', orders: 61, revenue: 3580 },
      { day: 'الثلاثاء', orders: 83, revenue: 4820 },
      { day: 'الأربعاء', orders: 91, revenue: 5290 },
      { day: 'الخميس',  orders: 108, revenue: 6410 },
      { day: 'الجمعة',  orders: 119, revenue: 7180 }
    ]
  };
};
