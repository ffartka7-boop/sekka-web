/* ============================================================================
   SEKKA UNIFIED PLATFORM — Clean Metadata & Label Dictionaries
   - ZERO fake/demo records, ZERO placeholder names, ZERO hardcoded counts.
   - All live operational data is fetched directly from Sekka Cloud API.
   ============================================================================ */

window.SEKKA_ORDER_STATUS_META = {
  SEARCHING_FOR_DRIVER:       { labelAr: 'بانتظار مندوب',         badge: 'orange' },
  SEARCHING_DRIVER:           { labelAr: 'بانتظار مندوب',         badge: 'orange' },
  ACCEPTED:                   { labelAr: 'تم قبول الطلب',         badge: 'purple' },
  DRIVER_ACCEPTED:            { labelAr: 'تم قبول الطلب',         badge: 'purple' },
  DRIVER_HEADING_TO_RESTAURANT:{ labelAr: 'المندوب في الطريق للمتجر', badge: 'blue' },
  DRIVER_ARRIVED_AT_RESTAURANT:{ labelAr: 'وصل المندوب للمتجر',    badge: 'blue' },
  DRIVER_ARRIVED_RESTAURANT:  { labelAr: 'وصل المندوب للمتجر',    badge: 'blue' },
  PICKED_UP:                  { labelAr: 'تم استلام الطلب',       badge: 'blue' },
  DRIVER_HEADING_TO_CUSTOMER: { labelAr: 'في الطريق للعميل',      badge: 'purple' },
  HEADING_TO_CUSTOMER:        { labelAr: 'في الطريق للعميل',      badge: 'purple' },
  DELIVERED:                  { labelAr: 'تم التسليم',            badge: 'green'  },
  COMPLETED:                  { labelAr: 'مكتمل',                 badge: 'green'  },
  CANCELLED:                  { labelAr: 'ملغي',                  badge: 'red'    }
};

window.SEKKA_DRIVER_DOC_LABELS = {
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
  COMMERCIAL_REGISTRATION: 'السجل التجاري',
  commercial_register:     'السجل التجاري',
  TAX_CARD:                'البطاقة الضريبية',
  tax_card:                'البطاقة الضريبية',
  RESTAURANT_LICENSE:      'رخصة النشاط',
  store_logo:              'شعار المتجر / المطعم',
  STOREFRONT_PHOTO:        'صورة واجهة المكان',
  storefront_photo:        'صورة واجهة المكان',
  ADDITIONAL_DOCUMENT:     'مستند إضافي'
};

window.SEKKA_DOC_STATUS_META = {
  pending:                 { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  UPLOADED_PENDING_REVIEW: { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  PENDING_REVIEW:          { labelAr: 'بانتظار المراجعة', badge: 'orange' },
  verified:                { labelAr: 'معتمد',            badge: 'green'  },
  APPROVED:                { labelAr: 'معتمد',            badge: 'green'  },
  approved:                { labelAr: 'معتمد',            badge: 'green'  },
  rejected:                { labelAr: 'مرفوض',            badge: 'red'    },
  REJECTED:                { labelAr: 'مرفوض',            badge: 'red'    },
  NEEDS_CORRECTION:        { labelAr: 'يحتاج تعديل',      badge: 'orange' },
  suspended:               { labelAr: 'موقوف',            badge: 'red'    },
  SUSPENDED:               { labelAr: 'موقوف',            badge: 'red'    }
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
    zones: [],
    webApplications: [],
    supportTickets: [],
    admins: [],
    auditLogs: [],
    appControls: {
      sekka_food_enabled: true,
      sekka_restaurants_enabled: true,
      sekka_delivery_enabled: true,
      website_enabled: true,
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
        partnerApp: { name: 'سِكّة للمطاعم والسوبر ماركت', version: '1.0.0', downloadUrl: '', storeUrl: '', fileName: '', sizeLabel: '', changelog: '', published: true, updatedAt: '' },
        deliveryApp: { name: 'سِكّة توصيل (المندوب)', version: '1.0.0', downloadUrl: '', storeUrl: '', fileName: '', sizeLabel: '', changelog: '', published: true, updatedAt: '' }
      }
    },
    platformSettings: {
      min_delivery_fee: 50,
      base_distance_km: 3,
      price_per_extra_km: 8,
      restaurant_commission_percent: null,
      driver_commission_percent: null,
      invoice_collection_policy: 'PENDING_DECISION'
    }
  };
};
