/* ============================================================================
   SEKKA UNIFIED PLATFORM — Live Delivery Tracking & Polygon Zones Map Engine
   - Live real-time courier pins (Online pulsing green, Busy pulsing orange)
   - Active restaurant/supermarket branch pins & active order customer pins
   - Interactive Polygon Zone drawing (tap/click vertices -> live km² -> save)
   - Streets + Satellite layers + Fit-to-Fleet + Location Picker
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

  function makePinIcon(L, color, glyph, pulse = false) {
    const pulseRing = pulse
      ? `<span class="map-pulse-ring" style="border-color:${color};"></span>`
      : '';
    return L.divIcon({
      className: 'sekka-map-marker',
      html: `<div style="position:relative;width:32px;height:32px;display:grid;place-items:center;">
        ${pulseRing}
        <div style="width:30px;height:30px;border-radius:50% 50% 50% 4px;transform:rotate(-45deg);background:${color};border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.34);display:grid;place-items:center;position:relative;z-index:2;">
          <span style="transform:rotate(45deg);color:#fff;font-size:12px;font-weight:800;line-height:1;">${glyph}</span>
        </div>
      </div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 31],
      popupAnchor: [0, -28]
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

  async function mountZonesMap(containerEl, state, callbacks = {}) {
    const L = await loadLeaflet();
    if (!L || !containerEl) {
      if (containerEl) {
        containerEl.innerHTML = `<div class="empty-state" style="padding:2rem;"><strong>الخريطة التفاعلية تحتاج اتصالاً بالإنترنت لتحميل الشوارع</strong></div>`;
      }
      return null;
    }

    containerEl.innerHTML = '';
    const map = L.map(containerEl, { zoomControl: true }).setView([30.0444, 31.2357], 11);
    addBaseLayers(L, map);

    const layersGroup = L.layerGroup().addTo(map);
    const drawGroup = L.layerGroup().addTo(map);
    let isDrawing = false;
    let draftPoints = [];
    let filters = {
      driverMode: 'working', // 'working' (online+busy) | 'busy' | 'all'
      showZones: true,
      showBranches: true,
      showOrders: true
    };
    let didInitialFit = false;

    function renderAll(nextState) {
      if (nextState) state = nextState;
      layersGroup.clearLayers();
      const boundsPts = [];

      // 1. Saved Polygon Zones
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
          }).addTo(layersGroup);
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

      // 2. Active Restaurant / Supermarket Branches
      if (filters.showBranches) {
        (state.restaurants || []).forEach((r) => {
          const isMarket = /ماركت|سوبر|بقالة|market/i.test(String(r.category_ar || ''));
          const color = isMarket ? '#16A34A' : '#673B91';
          const glyph = isMarket ? 'س' : 'م';
          (r.branches || []).forEach((b) => {
            const lat = Number(b.pickup_latitude);
            const lng = Number(b.pickup_longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
            boundsPts.push([lat, lng]);
            const m = L.marker([lat, lng], { icon: makePinIcon(L, color, glyph, false) }).addTo(layersGroup);
            m.bindPopup(`
              <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:180px;">
                <strong>${esc(r.name_ar)}</strong><br>
                <small>${esc(b.name_ar || 'الفرع الرئيسي')}</small><br>
                <small>${esc(b.address_ar || '')}</small>
              </div>`);
          });
        });
      }

      // 3. Active Orders Customer Destinations
      if (filters.showOrders) {
        (state.orders || []).forEach((o) => {
          if (['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status)) return;
          const lat = Number(o.customer_latitude);
          const lng = Number(o.customer_longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
          boundsPts.push([lat, lng]);
          const m = L.marker([lat, lng], { icon: makePinIcon(L, '#2563EB', 'ط', false) }).addTo(layersGroup);
          m.bindPopup(`
            <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:180px;">
              <strong>طلب #${esc(o.order_reference_number || o.order_number || '')}</strong><br>
              <small>العميل: ${esc(o.customer_name || '')}</small><br>
              <small>${esc(o.detailed_address_ar || '')}</small>
            </div>`);
        });
      }

      // 4. Live Couriers (Online / Busy / All with GPS)
      (state.drivers || []).forEach((d) => {
        const loc = d.location;
        if (!loc || !Number.isFinite(Number(loc.latitude)) || !Number.isFinite(Number(loc.longitude))) return;
        const av = d.availability_status || 'offline';
        if (filters.driverMode === 'working' && av === 'offline') return;
        if (filters.driverMode === 'busy' && av !== 'busy') return;

        const lat = Number(loc.latitude);
        const lng = Number(loc.longitude);
        boundsPts.push([lat, lng]);
        const isBusy = av === 'busy';
        const isOnline = av === 'online';
        const color = isBusy ? '#F47A26' : isOnline ? '#16A34A' : '#64748B';
        const label = isBusy ? 'في توصيل طلب' : isOnline ? 'متاح وشغال الآن' : 'غير متصل';
        const m = L.marker([lat, lng], { icon: makePinIcon(L, color, 'د', isOnline || isBusy) }).addTo(layersGroup);
        m.bindPopup(`
          <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:195px;">
            <strong style="font-size:14px;">${esc(d.full_name)}</strong><br>
            <span style="display:inline-block;margin:3px 0;padding:2px 8px;border-radius:999px;background:${color};color:#fff;font-size:11px;font-weight:700;">${label}</span><br>
            <small>${esc(d.vehicle_type || 'مركبة')} ${esc(d.vehicle_model || '')} ${d.vehicle_plate_number ? '• ' + esc(d.vehicle_plate_number) : ''}</small><br>
            <small>آخر موقع: ${formatAgo(loc.updated_at)}</small><br>
            ${d.phone ? `<a href="tel:${esc(d.phone)}" style="display:inline-block;margin-top:6px;color:#673B91;font-weight:800;">اتصال: ${esc(d.phone)}</a>` : ''}
          </div>`);
      });

      if (!didInitialFit && boundsPts.length > 0) {
        didInitialFit = true;
        try {
          if (boundsPts.length === 1) map.setView(boundsPts[0], 14);
          else map.fitBounds(L.latLngBounds(boundsPts), { padding: [36, 36], maxZoom: 15 });
        } catch (_) {}
      }
    }

    function renderDraft() {
      drawGroup.clearLayers();
      if (!draftPoints.length) return;
      draftPoints.forEach((pt, idx) => {
        L.circleMarker(pt, { radius: 7, color: '#F47A26', fillColor: '#fff', fillOpacity: 1, weight: 3 })
          .bindTooltip(String(idx + 1), { permanent: true, direction: 'top' })
          .addTo(drawGroup);
      });
      if (draftPoints.length >= 2) {
        L.polyline(draftPoints, { color: '#F47A26', weight: 3, dashArray: '6 5' }).addTo(drawGroup);
      }
      if (draftPoints.length >= 3) {
        L.polygon(draftPoints, { color: '#F47A26', fillColor: '#F47A26', fillOpacity: 0.22, weight: 2.5 }).addTo(drawGroup);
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
      focusZone(z) {
        if (Array.isArray(z?.polygon) && z.polygon.length >= 3) {
          map.fitBounds(L.polygon(z.polygon).getBounds(), { padding: [32, 32] });
        }
      },
      focusPoint(lat, lng) {
        if (Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
          map.setView([Number(lat), Number(lng)], 16, { animate: true });
        }
      },
      startDrawing() {
        isDrawing = true;
        draftPoints = [];
        renderDraft();
        containerEl.style.cursor = 'crosshair';
      },
      undoPoint() {
        draftPoints.pop();
        renderDraft();
      },
      cancelDrawing() {
        isDrawing = false;
        draftPoints = [];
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
    let marker = L.marker([lat, lng], { draggable: true, icon: makePinIcon(L, '#F47A26', '●') }).addTo(map);
    const emit = (ll) => onPick?.(+ll.lat.toFixed(5), +ll.lng.toFixed(5));
    marker.on('dragend', () => emit(marker.getLatLng()));
    map.on('click', (e) => { marker.setLatLng(e.latlng); emit(e.latlng); });
    setTimeout(() => map.invalidateSize(), 240);
    return { map, destroy() { try { map.remove(); } catch (_) {} } };
  }

  return { mountZonesMap, mountLocationPicker, computePolygonAreaKm2 };
})();
