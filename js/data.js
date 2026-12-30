/* ============================================================================
   SEKKA UNIFIED PLATFORM — Clean Metadata & Label Dictionaries
   - ZERO fake/demo records, ZERO placeholder names, ZERO hardcoded counts.
   - All live operational data is fetched directly from Sekka Cloud API.
   ============================================================================ */

window.SEKKA_ORDER_STATUS_META = {
  SEARCHING_FOR_DRIVER:         { labelAr: 'بانتظار مندوب',           badge: 'orange' },
  SEARCHING_DRIVER:             { labelAr: 'بانتظار مندوب',           badge: 'orange' },
  ACCEPTED:                     { labelAr: 'تم قبول الطلب',           badge: 'purple' },
  DRIVER_ACCEPTED:              { labelAr: 'تم قبول الطلب',           badge: 'purple' },
  DRIVER_HEADING_TO_RESTAURANT: { labelAr: 'في الطريق للمطعم',        badge: 'blue'   },
  DRIVER_ARRIVED_AT_RESTAURANT: { labelAr: 'وصل المندوب للمطعم',      badge: 'blue'   },
  DRIVER_ARRIVED_RESTAURANT:    { labelAr: 'وصل المندوب للمطعم',      badge: 'blue'   },
  PICKED_UP:                    { labelAr: 'تم الاستلام من المطعم',   badge: 'blue'   },
  DRIVER_HEADING_TO_CUSTOMER:   { labelAr: 'في الطريق للعميل',        badge: 'purple' },
  HEADING_TO_CUSTOMER:          { labelAr: 'في الطريق للعميل',        badge: 'purple' },
  DELIVERED:                    { labelAr: 'تم التسليم',              badge: 'green'  },
  COMPLETED:                    { labelAr: 'مكتمل',                   badge: 'green'  },
  RETURNING_TO_RESTAURANT:      { labelAr: 'جاري الإرجاع للفرع',      badge: 'orange' },
  RETURNED_TO_RESTAURANT:       { labelAr: 'تم الاسترجاع للفرع',      badge: 'red'    },
  CANCELLED:                    { labelAr: 'ملغي',                    badge: 'red'    }
};

window.SEKKA_NEXT_ORDER_STATUS = {
  SEARCHING_FOR_DRIVER:         ['ACCEPTED', 'CANCELLED'],
  SEARCHING_DRIVER:             ['ACCEPTED', 'CANCELLED'],
  ACCEPTED:                     ['DRIVER_HEADING_TO_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'CANCELLED'],
  DRIVER_ACCEPTED:              ['DRIVER_HEADING_TO_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'CANCELLED'],
  DRIVER_HEADING_TO_RESTAURANT: ['DRIVER_ARRIVED_AT_RESTAURANT', 'SEARCHING_FOR_DRIVER', 'CANCELLED'],
  DRIVER_ARRIVED_AT_RESTAURANT: ['PICKED_UP', 'SEARCHING_FOR_DRIVER', 'CANCELLED'],
  DRIVER_ARRIVED_RESTAURANT:    ['PICKED_UP', 'SEARCHING_FOR_DRIVER', 'CANCELLED'],
  PICKED_UP:                    ['DRIVER_HEADING_TO_CUSTOMER', 'DELIVERED', 'RETURNING_TO_RESTAURANT'],
  DRIVER_HEADING_TO_CUSTOMER:   ['DELIVERED', 'RETURNING_TO_RESTAURANT'],
  HEADING_TO_CUSTOMER:          ['DELIVERED', 'RETURNING_TO_RESTAURANT'],
  RETURNING_TO_RESTAURANT:      ['RETURNED_TO_RESTAURANT'],
  DELIVERED:                    ['COMPLETED']
};

window.SEKKA_DRIVER_DOC_LABELS = {
  profile_photo:         'الصورة الشخصية',
  personal_photo:        'الصورة الشخصية',
  national_id_front:     'البطاقة الشخصية (وجه)',
  national_id_back:      'البطاقة الشخصية (ظهر)',
  driving_license_front: 'رخصة القيادة (وجه)',
  driving_license_back:  'رخصة القيادة (ظهر)',
  vehicle_license_front: 'رخصة المركبة (وجه)',
  vehicle_license_back:  'رخصة المركبة (ظهر)',
  driving_license:       'رخصة القيادة',
  vehicle_license:       'رخصة المركبة',
  criminal_record:       'فيش وتشبيه',
  other:                 'مستند إضافي'
};

window.SEKKA_PARTNER_DOC_LABELS = {
  OWNER_NATIONAL_ID:       'بطاقة صاحب المطعم أو المسؤول',
  owner_national_id:       'بطاقة صاحب المطعم أو المسؤول',
  COMMERCIAL_REGISTRATION: 'صورة السجل التجاري',
  commercial_register:     'صورة السجل التجاري',
  TAX_CARD:                'البطاقة الضريبية',
  tax_card:                'البطاقة الضريبية',
  RESTAURANT_LICENSE:      'رخصة تشغيل المطعم',
  activity_license:        'رخصة النشاط',
  store_logo:              'شعار المتجر / المطعم',
  STOREFRONT_PHOTO:        'صورة واجهة المكان',
  storefront_photo:        'صورة واجهة المكان',
  ADDITIONAL_DOCUMENT:     'مستند تحقق إضافي'
};

window.SEKKA_DOC_STATUS_META = {
  pending:                 { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  UPLOADED_PENDING_REVIEW: { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  PENDING_REVIEW:          { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  PENDING_RETURN:          { labelAr: 'جاري الإرجاع للفرع', badge: 'orange' },
  CONFIRMED_RETURNED:      { labelAr: 'تم تأكيد الإرجاع بالكود', badge: 'green' },
  NOT_PROCESSED:           { labelAr: 'لم يُراجع بعد',    badge: 'muted'  },
  MATCHED:                 { labelAr: 'متطابق',           badge: 'green'  },
  MISMATCH_FLAGGED:        { labelAr: 'فرق في المبلغ',    badge: 'red'    },
  VERIFIED_BY_ADMIN:       { labelAr: 'معتمد إدارياً',    badge: 'green'  },
  verified:                { labelAr: 'معتمد',            badge: 'green'  },
  APPROVED:                { labelAr: 'معتمد',            badge: 'green'  },
  approved:                { labelAr: 'معتمد',            badge: 'green'  },
  rejected:                { labelAr: 'مرفوض',            badge: 'red'    },
  REJECTED:                { labelAr: 'مرفوض',            badge: 'red'    },
  NEEDS_CORRECTION:        { labelAr: 'يحتاج تعديل',      badge: 'orange' },
  suspended:               { labelAr: 'موقوف',            badge: 'red'    },
  SUSPENDED:               { labelAr: 'موقوف',            badge: 'red'    },
  OPEN:                    { labelAr: 'مفتوح',            badge: 'blue'   },
  DUE:                     { labelAr: 'مستحق',            badge: 'orange' },
  NOT_YET_DUE:             { labelAr: 'غير مستحق بعد',    badge: 'muted'  },
  SETTLED:                 { labelAr: 'تمت التسوية',      badge: 'green'  },
  WAIVED:                  { labelAr: 'معفى',             badge: 'purple' },
  DISPUTED:                { labelAr: 'قيد النزاع',       badge: 'red'    },
  CANCELLED:               { labelAr: 'ملغي',             badge: 'red'    }
};

window.SEKKA_AVAILABILITY_META = {
  online:  { labelAr: 'متاح الآن',   badge: 'green',  color: '#16A34A' },
  busy:    { labelAr: 'في توصيل',    badge: 'orange', color: '#F47A26' },
  offline: { labelAr: 'غير متصل',    badge: 'muted',  color: '#94A3B8' }
};

window.createEmptySekkaState = function createEmptySekkaState() {
  return {
    me: null,
    serverTime: null,
    drivers: [],
    restaurants: [],
    orders: [],
    orderReceipts: [],
    restaurantLedger: [],
    courierFeeLedger: [],
    courierFeeSummary: [],
    courierFeeTableReady: false,
    restaurantSettlements: [],
    driverSettlements: [],
    driverChangeRequests: [],
    returnRequests: [],
    proofRetention: {
      retentionDays: 3,
      stats: null,
      recentRuns: []
    },
    notifications: [],
    zones: [],
    cities: [],
    webApplications: [],
    supportTickets: [],
    authUsers: [],
    admins: [],
    auditLogs: [],
    appControls: {
      sekka_food_enabled: true,
      sekka_restaurants_enabled: true,
      sekka_delivery_enabled: true,
      website_enabled: true,
      allow_driver_registration: true,
      allow_restaurant_registration: true,
      maintenance_message_ar: 'المنصة في صيانة سريعة وسنعود خلال دقائق.',
      announcement_enabled: false,
      announcement_text_ar: '',
      website_cms: {
        heroBadge: 'منظومة سِكّة للمطاعم والسوبر ماركت والتوصيل',
        heroTitle: 'سِكّة تجمع المطاعم والسوبر ماركت ومناديب التوصيل في منظومة واحدة',
        heroSubtitle: 'منصة متكاملة لإدارة الطلبات والتوصيل السريع بوضوح وموثوقية تامة.',
        supportPhone: '',
        supportWhatsapp: '',
        sections: { ecosystem: true, downloads: true, journey: true, security: true, faq: true }
      },
      app_releases: {
        partnerApp: { name: 'سِكّة فود للمطاعم والسوبر ماركت', version: '8.4.2', downloadUrl: 'https://eerymnwjpnhgezfxaoyc.supabase.co/storage/v1/object/public/app-releases/sekka-food-v8.4.2.apk?download=sekka-food-v8.4.2.apk', storeUrl: '', fileName: 'sekka-food-v8.4.2.apk', sizeLabel: '٤١.١ ميجابايت', changelog: 'حذف الدخول بالبريد الإلكتروني والاقتصار على حساب جوجل الرسمي فقط، إلغاء احتساب الطلبات الملغاة من عمولة المندوب المنفصلة (٥ ج.م)، إصلاح شارة جرس الإشعارات بالواجهة الرئيسية، وتجهيز التوقيع والسياسات الكاملة لمتجر جوجل بلاي.', published: true, updatedAt: '' },
        deliveryApp: { name: 'سِكّة توصيل (المندوب)', version: '1.0.3', downloadUrl: 'https://eerymnwjpnhgezfxaoyc.supabase.co/storage/v1/object/public/app-releases/sekka-delivery-v1.0.3.apk?download=sekka-delivery-v1.0.3.apk', storeUrl: '', fileName: 'sekka-delivery-v1.0.3.apk', sizeLabel: '٣٤.٣ ميجابايت', changelog: 'إصلاح قبول الطلبات ومشغلات مراحل الرحلة بالكامل، إصلاح خطأ مركز الإشعارات وتجديد الجلسة تلقائياً، تفعيل المزامنة اللحظية الفورية للطلبات بين جميع الهواتف، تحسين دورة الرحلة بشريط المراحل والتوجيه المباشر بالخريطة، وتقوية استقرار التطبيق ومنع الانهيار.', published: true, updatedAt: '' }
      }
    },
    platformSettings: {
      min_delivery_fee: 50,
      base_distance_km: 3,
      price_per_extra_km: 5,
      restaurant_courier_fee_egp: 5,
      restaurant_commission_percent: null,
      driver_commission_percent: null,
      invoice_collection_policy: 'PENDING_DECISION'
    }
  };
};
