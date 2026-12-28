/* ============================================================================
   SEKKA UNIFIED PLATFORM — High-Precision Live Fleet & Operating Zones Engine
   - Smooth in-place courier marker updates (no clearLayers flicker!)
   - GPS accuracy radius circles, speed/heading/freshness badges
   - Real courier personal photos & restaurant logos inside map pins
   - Independent Haversine + Road-adjusted distance & ETA + optional OSRM route
   - Operating cities focus, smooth polygon drawing, vertex dragging, circle helper
   ============================================================================ */

window.SekkaMap = (() => {
  'use strict';

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);

  function loadLeaflet() {
    return new Promise((resolve) => {
      if (window.L) return resolve(window.L);
      if (!document.getElementById('leaflet-css')) {
        const link = document.createElement('link');
        link.id = 'leaflet-css';
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);
      }
      if (!document.getElementById('leaflet-js')) {
        const sc = document.createElement('script');
        sc.id = 'leaflet-js';
        sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        sc.onload = () => resolve(window.L || null);
        sc.onerror = () => resolve(null);
        document.head.appendChild(sc);
      } else {
        setTimeout(() => resolve(window.L || null), 600);
      }
    });
  }

  // --- Distance & ETA Utilities (Independent Order × Courier Math) ---
  function haversineKm(lat1, lng1, lat2, lng2) {
    const a1 = Number(lat1), o1 = Number(lng1), a2 = Number(lat2), o2 = Number(lng2);
    if (![a1, o1, a2, o2].every(Number.isFinite)) return null;
    const R = 6371;
    const dLat = (a2 - a1) * Math.PI / 180;
    const dLng = (o2 - o1) * Math.PI / 180;
    const s = Math.sin(dLat / 2) ** 2 +
      Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(Math.max(0, 1 - s)));
  }

  function estimateRoadKm(straightKm) {
    if (!Number.isFinite(straightKm)) return null;
    return +(straightKm * 1.28).toFixed(2);
  }

  function estimateEtaMin(roadKm, speedKmh = 26) {
    if (!Number.isFinite(roadKm)) return null;
    return Math.max(2, Math.round((roadKm / Math.max(10, speedKmh)) * 60) + 2);
  }

  const osrmCache = new Map();
  async function fetchOsrmDistanceKm(lat1, lng1, lat2, lng2) {
    const key = `${Number(lat1).toFixed(4)},${Number(lng1).toFixed(4)}_${Number(lat2).toFixed(4)},${Number(lng2).toFixed(4)}`;
    if (osrmCache.has(key)) return osrmCache.get(key);
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${Number(lng1)},${Number(lat1)};${Number(lng2)},${Number(lat2)}?overview=false`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const data = await res.json();
      const rt = data?.routes?.[0];
      if (!rt) return null;
      const out = { km: +(rt.distance / 1000).toFixed(2), min: Math.max(1, Math.round(rt.duration / 60)) };
      osrmCache.set(key, out);
      return out;
    } catch (_) {
      return null;
    }
  }

  function buildCirclePolygon(centerLat, centerLng, radiusKm = 2.5, sides = 24) {
    const lat0 = Number(centerLat);
    const lng0 = Number(centerLng);
    const rKm = Math.max(0.3, Math.min(40, Number(radiusKm) || 2.5));
    const dLat = rKm / 111.32;
    const dLng = rKm / (111.32 * Math.max(0.15, Math.cos(lat0 * Math.PI / 180)));
    const pts = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      pts.push([
        +(lat0 + dLat * Math.sin(ang)).toFixed(5),
        +(lng0 + dLng * Math.cos(ang)).toFixed(5)
      ]);
    }
    return pts;
  }

  function makePinIcon(L, color, glyph, pulse = false) {
    const pulseRing = pulse ? `<span class="map-pulse-ring" style="border-color:${color};"></span>` : '';
    return L.divIcon({
      className: 'sekka-map-marker',
      html: `<div style="position:relative;width:34px;height:34px;display:grid;place-items:center;">
        ${pulseRing}
        <div style="width:30px;height:30px;border-radius:50% 50% 50% 4px;transform:rotate(-45deg);background:${color};border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.34);display:grid;place-items:center;position:relative;z-index:2;">
          <span style="transform:rotate(45deg);color:#fff;font-size:12px;font-weight:800;line-height:1;">${glyph}</span>
        </div>
      </div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 32],
      popupAnchor: [0, -29]
    });
  }

  function makeAvatarPinIcon(L, color, imgUrl, fallbackGlyph, pulse = false, badgeText = '', headingDeg = null) {
    const pulseRing = pulse ? `<span class="map-pulse-ring" style="border-color:${color};"></span>` : '';
    const arrowHtml = Number.isFinite(headingDeg) && headingDeg > 0
      ? `<span style="position:absolute;inset-block-start:-7px;inset-inline-start:50%;transform:translateX(-50%) rotate(${Math.round(headingDeg)}deg);width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid ${color};z-index:4;filter:drop-shadow(0 1px 2px rgba(0,0,0,0.4));"></span>`
      : '';
    const badgeHtml = badgeText
      ? `<span style="position:absolute;inset-block-end:-3px;inset-inline-end:-5px;min-width:18px;height:18px;padding:0 4px;border-radius:999px;background:#111827;color:#fff;border:1.5px solid #fff;font-size:10px;font-weight:800;display:grid;place-items:center;z-index:5;">${esc(badgeText)}</span>`
      : '';
    const inner = imgUrl
      ? `<img src="${esc(imgUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;" onerror="this.style.display='none';this.nextElementSibling.style.display='grid';"><span style="display:none;width:100%;height:100%;place-items:center;color:#fff;font-size:13px;font-weight:800;">${esc(fallbackGlyph)}</span>`
      : `<span style="width:100%;height:100%;display:grid;place-items:center;color:#fff;font-size:13px;font-weight:800;">${esc(fallbackGlyph)}</span>`;
    return L.divIcon({
      className: 'sekka-map-marker',
      html: `<div style="position:relative;width:44px;height:44px;display:grid;place-items:center;">
        ${pulseRing}
        ${arrowHtml}
        <div style="width:38px;height:38px;border-radius:50%;background:${color};border:3px solid ${color};box-shadow:0 4px 14px rgba(0,0,0,0.38);overflow:hidden;position:relative;z-index:2;padding:1px;">
          <div style="width:100%;height:100%;border-radius:50%;overflow:hidden;background:${color};border:1.5px solid #fff;">
            ${inner}
          </div>
        </div>
        ${badgeHtml}
      </div>`,
      iconSize: [44, 44],
      iconAnchor: [22, 22],
      popupAnchor: [0, -24]
    });
  }

  function addBaseLayers(L, map) {
    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19,
      attribution: '&copy; Esri Satellite'
    });
    osm.addTo(map);
    L.control.layers({ 'خريطة الشوارع': osm, 'القمر الصناعي': sat }, null, { position: 'topleft' }).addTo(map);
  }

  function computePolygonAreaKm2(coords) {
    if (!coords || coords.length < 3) return 0;
    const R = 6371;
    let total = 0;
    for (let i = 0; i < coords.length; i++) {
      const [lat1, lng1] = coords[i];
      const [lat2, lng2] = coords[(i + 1) % coords.length];
      total += (lng2 - lng1) * Math.PI / 180 * (2 + Math.sin(lat1 * Math.PI / 180) + Math.sin(lat2 * Math.PI / 180));
    }
    return Math.abs(total * R * R / 2);
  }

  function formatAgo(iso) {
    if (!iso) return 'غير محدد';
    const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 60) return `منذ ${sec} ث`;
    const min = Math.round(sec / 60);
    if (min < 60) return `منذ ${min} د`;
    return `منذ ${Math.round(min / 60)} س`;
  }

  function freshnessColor(iso) {
    if (!iso) return '#64748B';
    const sec = (Date.now() - new Date(iso).getTime()) / 1000;
    if (sec <= 20) return '#16A34A';
    if (sec <= 90) return '#F59E0B';
    return '#DC2626';
  }

  async function mountZonesMap(containerEl, state, callbacks = {}) {
    const L = await loadLeaflet();
    if (!L || !containerEl) {
      if (containerEl) {
        containerEl.innerHTML = `<div class="empty-state" style="padding:2rem;"><strong>الخريطة التفاعلية تحتاج اتصالاً بالإنترنت لتحميل الشوارع</strong></div>`;
      }
      return null;
    }

    containerEl.innerHTML = '';
    const defaultCenter = callbacks.initialCenter || [30.0444, 31.2357];
    const defaultZoom = callbacks.initialZoom || 11;
    const map = L.map(containerEl, { zoomControl: true }).setView(defaultCenter, defaultZoom);
    addBaseLayers(L, map);

    const zonesGroup = L.layerGroup().addTo(map);
    const branchesGroup = L.layerGroup().addTo(map);
    const ordersGroup = L.layerGroup().addTo(map);
    const couriersGroup = L.layerGroup().addTo(map);
    const drawGroup = L.layerGroup().addTo(map);

    // Persistent Maps for flicker-free in-place updates!
    const courierMarkers = new Map();
    const courierAccuracyCircles = new Map();
    const branchMarkers = new Map();
    const orderMarkers = new Map();

    let isDrawing = false;
    let draftPoints = [];
    let filters = {
      driverMode: callbacks.defaultDriverMode || 'working',
      showZones: callbacks.showZones !== undefined ? callbacks.showZones : true,
      showBranches: callbacks.showBranches !== undefined ? callbacks.showBranches : true,
      showOrders: callbacks.showOrders !== undefined ? callbacks.showOrders : true
    };
    let didInitialFit = false;

    function buildCourierPopupHtml(d, loc, color, label, actCount) {
      const acc = Number(loc.accuracy_meters);
      const accTxt = Number.isFinite(acc) && acc > 0 ? `±${Math.round(acc)} م` : 'غير مسجلة';
      const spd = Number(loc.speed_mps);
      const spdTxt = Number.isFinite(spd) && spd >= 0 ? `${Math.round(spd * 3.6)} كم/س` : '';
      const fColor = freshnessColor(loc.updated_at);
      const avatarHtml = d.avatar_url
        ? `<img src="${esc(d.avatar_url)}" alt="" style="width:46px;height:46px;border-radius:50%;object-fit:cover;border:2px solid ${color};cursor:pointer;" onclick="window.__sekkaZoomAvatar && window.__sekkaZoomAvatar('${esc(d.full_name)}','${esc(d.avatar_url)}')">`
        : `<div style="width:46px;height:46px;border-radius:50%;background:${color};color:#fff;font-weight:800;display:grid;place-items:center;">${esc((d.full_name || 'د').slice(0, 1))}</div>`;
      const provTxt = loc.provider === 'gps' ? 'أقمار صناعية' : loc.provider === 'network' ? 'شبكة وموقع' : '';
      return `
        <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:225px;display:grid;gap:6px;">
          <div style="display:flex;align-items:center;gap:8px;">
            ${avatarHtml}
            <div>
              <strong style="font-size:14px;display:block;">${esc(d.full_name)}</strong>
              <span style="display:inline-block;padding:1px 8px;border-radius:999px;background:${color};color:#fff;font-size:11px;font-weight:700;">${label}${actCount ? ` (${actCount} طلب)` : ''}</span>
            </div>
          </div>
          <div style="font-size:12px;line-height:1.65;">
            <div>${esc(d.vehicle_type || 'مركبة')} ${esc(d.vehicle_model || '')} ${d.vehicle_plate_number ? '• ' + esc(d.vehicle_plate_number) : ''}</div>
            <div><b style="color:${fColor};">●</b> آخر بث: <b>${formatAgo(loc.updated_at)}</b>${provTxt ? ` (${provTxt})` : ''}</div>
            <div>الدقة: <b>${accTxt}</b>${spdTxt ? ` • السرعة: <b>${spdTxt}</b>` : ''}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:4px;border-top:1px solid rgba(0,0,0,0.08);">
            ${d.phone ? `<a href="tel:${esc(d.phone)}" style="flex:1;text-align:center;padding:5px 8px;border-radius:8px;background:#16A34A;color:#fff;text-decoration:none;font-weight:800;font-size:12px;">اتصال</a>` : ''}
            <button type="button" onclick="window.__sekkaQuickAssignDriver && window.__sekkaQuickAssignDriver('${esc(d.id)}')" style="flex:1.2;padding:5px 8px;border-radius:8px;background:#673B91;color:#fff;border:0;font-weight:800;font-size:12px;cursor:pointer;font-family:Cairo,sans-serif;">${actCount >= 2 ? 'تعيين 3/4' : 'تعيين طلب'}</button>
          </div>
        </div>`;
    }

    function renderAll(nextState) {
      if (nextState) state = nextState;
      const boundsPts = [];

      // 1. Saved Polygon Zones
      zonesGroup.clearLayers();
      if (filters.showZones) {
        (state.zones || []).forEach((z) => {
          const polyPts = Array.isArray(z.polygon) ? z.polygon : [];
          if (polyPts.length < 3) return;
          const active = z.is_active !== false;
          const color = z.color || '#673B91';
          const poly = L.polygon(polyPts, {
            color: active ? color : '#8E8899',
            fillColor: active ? color : '#8E8899',
            fillOpacity: active ? 0.2 : 0.07,
            weight: active ? 3 : 2,
            dashArray: active ? null : '6 6'
          }).addTo(zonesGroup);
          polyPts.forEach((pt) => boundsPts.push(pt));
          const area = Number(z.area_km2 || computePolygonAreaKm2(polyPts)).toFixed(2);
          poly.bindPopup(`
            <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:190px;">
              <strong style="font-size:14px;color:${esc(color)};">${esc(z.name_ar)}</strong><br>
              <small>${esc(z.city_ar || '')} • ${area} كم²</small><hr style="margin:6px 0;opacity:0.2;">
              <div style="font-size:12px;">
                الحالة: <b>${active ? 'نشطة' : 'متوقفة'}</b><br>
                سِكّة مطاعم: <b>${z.restaurants_enabled !== false ? 'يعمل' : 'متوقف'}</b><br>
                سِكّة توصيل: <b>${z.delivery_enabled !== false ? 'يعمل' : 'متوقف'}</b>
              </div>
            </div>`);
        });
      }

      // 2. Restaurant / Supermarket Branches (in-place update)
      const seenBranches = new Set();
      if (filters.showBranches) {
        const branchItems = [];
        if (Array.isArray(state.branches) && state.branches.length) {
          state.branches.forEach((b) => branchItems.push({
            id: b.id, name_ar: b.name_ar, address_ar: b.address_ar,
            lat: b.pickup_latitude, lng: b.pickup_longitude,
            restName: b.restaurant_name || 'مطعم', logoUrl: b.restaurant_logo_url || '', category: ''
          }));
        } else {
          (state.restaurants || []).forEach((r) => {
            (r.branches || []).forEach((b) => branchItems.push({
              id: b.id || `${r.id}_${b.name_ar}`,
              name_ar: b.name_ar, address_ar: b.address_ar,
              lat: b.pickup_latitude, lng: b.pickup_longitude,
              restName: r.name_ar, logoUrl: r.logo_signed_url || r.storefront_signed_url || '', category: r.category_ar || ''
            }));
          });
        }
        branchItems.forEach((bi) => {
          const lat = Number(bi.lat), lng = Number(bi.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          seenBranches.add(bi.id);
          boundsPts.push([lat, lng]);
          const isMarket = /ماركت|سوبر|بقالة|market/i.test(String(bi.category));
          const color = isMarket ? '#16A34A' : '#673B91';
          const icon = makeAvatarPinIcon(L, color, bi.logoUrl, isMarket ? 'س' : 'م', false);
          const popupHtml = `
            <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:190px;display:flex;align-items:center;gap:8px;">
              ${bi.logoUrl ? `<img src="${esc(bi.logoUrl)}" alt="" style="width:40px;height:40px;border-radius:10px;object-fit:cover;border:1px solid #ddd;">` : ''}
              <div>
                <strong>${esc(bi.restName)}</strong><br>
                <small>${esc(bi.name_ar || 'الفرع الرئيسي')}</small><br>
                <small>${esc(bi.address_ar || '')}</small>
              </div>
            </div>`;
          const existing = branchMarkers.get(bi.id);
          if (existing) {
            existing.setLatLng([lat, lng]);
            existing.setPopupContent(popupHtml);
          } else {
            const m = L.marker([lat, lng], { icon }).bindPopup(popupHtml).addTo(branchesGroup);
            branchMarkers.set(bi.id, m);
          }
        });
      }
      for (const [id, marker] of branchMarkers.entries()) {
        if (!seenBranches.has(id)) {
          branchesGroup.removeLayer(marker);
          branchMarkers.delete(id);
        }
      }

      // 3. Active Orders Customer Destinations (in-place update)
      const seenOrders = new Set();
      if (filters.showOrders) {
        (state.orders || []).forEach((o) => {
          if (['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status)) return;
          const lat = Number(o.customer_latitude), lng = Number(o.customer_longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          seenOrders.add(o.id);
          boundsPts.push([lat, lng]);
          const popupHtml = `
            <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:190px;">
              <strong>طلب #${esc(o.order_suffix_3 || o.order_reference_number || o.order_number || '')}</strong><br>
              <small>${esc(o.restaurant_name || '')} ← ${esc(o.customer_name || '')}</small><br>
              <small>${esc(o.detailed_address_ar || '')}</small>
            </div>`;
          const existing = orderMarkers.get(o.id);
          if (existing) {
            existing.setLatLng([lat, lng]);
            existing.setPopupContent(popupHtml);
          } else {
            const m = L.marker([lat, lng], { icon: makePinIcon(L, '#2563EB', 'ط', false) }).bindPopup(popupHtml).addTo(ordersGroup);
            orderMarkers.set(o.id, m);
          }
        });
      }
      for (const [id, marker] of orderMarkers.entries()) {
        if (!seenOrders.has(id)) {
          ordersGroup.removeLayer(marker);
          orderMarkers.delete(id);
        }
      }

      // 4. Live Couriers — Smooth In-Place Marker & Accuracy Circle Updates!
      const seenDrivers = new Set();
      (state.drivers || []).forEach((d) => {
        const loc = d.location;
        if (!loc || !Number.isFinite(Number(loc.latitude)) || !Number.isFinite(Number(loc.longitude))) return;
        const av = d.availability_status || 'offline';
        if (filters.driverMode === 'working' && av === 'offline') return;
        if (filters.driverMode === 'busy' && av !== 'busy') return;

        const lat = Number(loc.latitude);
        const lng = Number(loc.longitude);
        seenDrivers.add(d.id);
        boundsPts.push([lat, lng]);
        const isBusy = av === 'busy';
        const isOnline = av === 'online';
        const actCount = Number(d.active_orders_count || (d.active_orders || []).length || 0);
        const color = isBusy ? '#F47A26' : isOnline ? '#16A34A' : '#64748B';
        const label = isBusy ? 'في توصيل طلب' : isOnline ? 'متاح وشغال الآن' : 'غير متصل';
        const heading = Number.isFinite(Number(loc.heading)) ? Number(loc.heading) : null;
        const icon = makeAvatarPinIcon(L, color, d.avatar_url || d.personal_photo_url || '', 'د', isOnline || isBusy, actCount > 0 ? String(actCount) : '', heading);
        const popupHtml = buildCourierPopupHtml(d, loc, color, label, actCount);

        const existing = courierMarkers.get(d.id);
        if (existing) {
          existing.setLatLng([lat, lng]);
          existing.setIcon(icon);
          existing.setPopupContent(popupHtml);
        } else {
          const m = L.marker([lat, lng], { icon, zIndexOffset: 600 }).bindPopup(popupHtml).addTo(couriersGroup);
          courierMarkers.set(d.id, m);
        }

        // GPS accuracy radius ring
        const acc = Number(loc.accuracy_meters);
        if (Number.isFinite(acc) && acc > 3 && acc <= 2500) {
          const existingCircle = courierAccuracyCircles.get(d.id);
          if (existingCircle) {
            existingCircle.setLatLng([lat, lng]);
            existingCircle.setRadius(acc);
            existingCircle.setStyle({ color, fillColor: color });
          } else {
            const circ = L.circle([lat, lng], {
              radius: acc,
              color,
              fillColor: color,
              fillOpacity: 0.11,
              weight: 1.5,
              dashArray: '4 4'
            }).addTo(couriersGroup);
            courierAccuracyCircles.set(d.id, circ);
          }
        } else if (courierAccuracyCircles.has(d.id)) {
          couriersGroup.removeLayer(courierAccuracyCircles.get(d.id));
          courierAccuracyCircles.delete(d.id);
        }
      });

      for (const [id, marker] of courierMarkers.entries()) {
        if (!seenDrivers.has(id)) {
          couriersGroup.removeLayer(marker);
          courierMarkers.delete(id);
        }
      }
      for (const [id, circ] of courierAccuracyCircles.entries()) {
        if (!seenDrivers.has(id)) {
          couriersGroup.removeLayer(circ);
          courierAccuracyCircles.delete(id);
        }
      }

      if (!didInitialFit && boundsPts.length > 0) {
        didInitialFit = true;
        try {
          if (boundsPts.length === 1) map.setView(boundsPts[0], 14);
          else map.fitBounds(L.latLngBounds(boundsPts), { padding: [40, 40], maxZoom: 15 });
        } catch (_) {}
      }
    }

    function renderDraft() {
      drawGroup.clearLayers();
      if (!draftPoints.length) return;
      draftPoints.forEach((pt, idx) => {
        const vm = L.marker(pt, {
          draggable: true,
          icon: L.divIcon({
            className: 'sekka-vertex-pin',
            html: `<div style="width:22px;height:22px;border-radius:50%;background:#fff;border:3px solid #F47A26;color:#673B91;font-size:10px;font-weight:800;display:grid;place-items:center;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${idx + 1}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11]
          })
        }).addTo(drawGroup);
        vm.on('drag', (ev) => {
          const ll = ev.target.getLatLng();
          draftPoints[idx] = [+ll.lat.toFixed(5), +ll.lng.toFixed(5)];
          updateDraftShapeOnly();
        });
      });
      updateDraftShapeOnly();
    }

    let draftLine = null;
    let draftPoly = null;
    function updateDraftShapeOnly() {
      if (draftLine) { drawGroup.removeLayer(draftLine); draftLine = null; }
      if (draftPoly) { drawGroup.removeLayer(draftPoly); draftPoly = null; }
      if (draftPoints.length >= 2) {
        draftLine = L.polyline(draftPoints, { color: '#F47A26', weight: 3, dashArray: '6 5' }).addTo(drawGroup);
      }
      if (draftPoints.length >= 3) {
        draftPoly = L.polygon(draftPoints, { color: '#F47A26', fillColor: '#F47A26', fillOpacity: 0.24, weight: 2.5 }).addTo(drawGroup);
      }
      callbacks.onDraftChange?.(draftPoints.length, computePolygonAreaKm2(draftPoints));
    }

    map.on('click', (e) => {
      if (!isDrawing) return;
      draftPoints.push([+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]);
      renderDraft();
    });

    renderAll(state);
    setTimeout(() => map.invalidateSize(), 180);

    return {
      map,
      refresh: renderAll,
      setFilters(patch) {
        filters = { ...filters, ...patch };
        renderAll();
      },
      fitAll() {
        didInitialFit = false;
        renderAll();
      },
      focusCity(city) {
        if (city && Number.isFinite(Number(city.center_lat)) && Number.isFinite(Number(city.center_lng))) {
          map.setView([Number(city.center_lat), Number(city.center_lng)], Number(city.default_zoom) || 13, { animate: true });
        }
      },
      focusZone(z) {
        if (Array.isArray(z?.polygon) && z.polygon.length >= 3) {
          map.fitBounds(L.polygon(z.polygon).getBounds(), { padding: [36, 36] });
        }
      },
      focusPoint(lat, lng, zoom = 16) {
        if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
          map.setView([Number(lat), Number(lng)], zoom, { animate: true });
        }
      },
      startDrawing() {
        isDrawing = true;
        draftPoints = [];
        renderDraft();
        containerEl.style.cursor = 'crosshair';
      },
      setDraftPolygon(pts) {
        if (!Array.isArray(pts) || pts.length < 3) return;
        isDrawing = true;
        draftPoints = pts.map((p) => [+Number(p[0]).toFixed(5), +Number(p[1]).toFixed(5)]);
        renderDraft();
        containerEl.style.cursor = 'crosshair';
        try {
          map.fitBounds(L.polygon(draftPoints).getBounds(), { padding: [40, 40] });
        } catch (_) {}
      },
      undoPoint() {
        draftPoints.pop();
        renderDraft();
      },
      cancelDrawing() {
        isDrawing = false;
        draftPoints = [];
        draftLine = null;
        draftPoly = null;
        drawGroup.clearLayers();
        containerEl.style.cursor = '';
        callbacks.onDraftChange?.(0, 0);
      },
      getDraftPoints() {
        return [...draftPoints];
      },
      destroy() {
        try { map.remove(); } catch (_) {}
      }
    };
  }

  async function mountLocationPicker(containerEl, initialLat, initialLng, onPick) {
    const L = await loadLeaflet();
    if (!L || !containerEl) return null;
    containerEl.innerHTML = '';
    const lat = Number(initialLat) || 30.0444;
    const lng = Number(initialLng) || 31.2357;
    const map = L.map(containerEl).setView([lat, lng], 12);
    addBaseLayers(L, map);
    const marker = L.marker([lat, lng], { draggable: true, icon: makePinIcon(L, '#F47A26', '●') }).addTo(map);
    const emit = (ll) => onPick?.(+ll.lat.toFixed(5), +ll.lng.toFixed(5));
    marker.on('dragend', () => emit(marker.getLatLng()));
    map.on('click', (e) => { marker.setLatLng(e.latlng); emit(e.latlng); });
    setTimeout(() => map.invalidateSize(), 240);
    return {
      map,
      setPoint(nextLat, nextLng) {
        if (Number.isFinite(Number(nextLat)) && Number.isFinite(Number(nextLng))) {
          marker.setLatLng([Number(nextLat), Number(nextLng)]);
          map.setView([Number(nextLat), Number(nextLng)], 13, { animate: true });
        }
      },
      destroy() { try { map.remove(); } catch (_) {} }
    };
  }

  return {
    mountZonesMap,
    mountLocationPicker,
    computePolygonAreaKm2,
    buildCirclePolygon,
    haversineKm,
    estimateRoadKm,
    estimateEtaMin,
    fetchOsrmDistanceKm,
    formatAgo
  };
})();
