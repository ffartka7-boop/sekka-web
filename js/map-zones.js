/* ============================================================================
   SEKKA UNIFIED PLATFORM — Interactive Real Map & Polygon Zone Drawing Engine
   Uses Leaflet (OpenStreetMap Streets + Esri Satellite + optional Google Maps).
   Supports:
   - Interactive Polygon Zone Drawing directly on the map (click vertices -> save)
   - Plotting Restaurants (purple), Supermarkets (green), Branches, and Couriers
   - Interactive Branch Location Picker for registration & branch editing
   ============================================================================ */

window.SekkaMap = (() => {
  'use strict';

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

  function makePinIcon(L, color, glyph) {
    return L.divIcon({
      className: 'sekka-map-marker',
      html: `<div style="width:30px;height:30px;border-radius:50% 50% 50% 4px;transform:rotate(-45deg);background:${color};border:2.5px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.32);display:grid;place-items:center;"><span style="transform:rotate(45deg);color:#fff;font-size:12px;font-weight:800;line-height:1;">${glyph}</span></div>`,
      iconSize: [30, 30],
      iconAnchor: [15, 30],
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

  // Approximate polygon area in km²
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

  // Interactive Operations & Polygon Zone Map for Admin Dashboard
  async function mountZonesMap(containerEl, state, callbacks = {}) {
    const L = await loadLeaflet();
    if (!L || !containerEl) {
      if (containerEl) {
        containerEl.innerHTML = `<div class="empty-state" style="padding:2rem;"><strong>الخريطة التفاعلية تحتاج اتصالاً بالإنترنت لتحميل طبقات الشوارع</strong><small>يمكنك الاستمرار في تشغيل/إيقاف المناطق من القائمة بجانبها.</small></div>`;
      }
      return null;
    }

    containerEl.innerHTML = '';
    const map = L.map(containerEl, { zoomControl: true }).setView([30.075, 31.340], 12);
    addBaseLayers(L, map);

    const layersGroup = L.layerGroup().addTo(map);
    const drawGroup = L.layerGroup().addTo(map);
    let isDrawing = false;
    let draftPoints = [];

    function renderAll() {
      layersGroup.clearLayers();

      // 1. Render Saved Polygon Zones
      (state.zones || []).forEach((z) => {
        if (!z.polygon || z.polygon.length < 3) return;
        const poly = L.polygon(z.polygon, {
          color: z.active ? z.color : '#8E8899',
          fillColor: z.active ? z.color : '#8E8899',
          fillOpacity: z.active ? 0.22 : 0.08,
          weight: z.active ? 3 : 2,
          dashArray: z.active ? null : '6 6'
        }).addTo(layersGroup);

        const area = computePolygonAreaKm2(z.polygon).toFixed(2);
        poly.bindPopup(`
          <div dir="rtl" style="font-family:Cairo,sans-serif;min-width:190px;">
            <strong style="font-size:14px;color:${z.color};">${z.name}</strong><br>
            <small>${z.city} • المساحة ~ ${area} كم²</small><hr style="margin:6px 0;opacity:0.2;">
            <div style="font-size:12px;">
              الحالة: <b>${z.active ? 'نشطة ✓' : 'متوقفة'}</b><br>
              المطاعم والسوبر ماركت: <b>${z.partnerAppActive ? 'يعمل' : 'متوقف'}</b><br>
              مناديب التوصيل: <b>${z.deliveryAppActive ? 'يعمل' : 'متوقف'}</b>
            </div>
          </div>`);
      });

      // 2. Render Partners (Restaurants & Supermarkets) & Branches
      (state.partners || []).forEach((p) => {
        const isMarket = p.type === 'supermarket';
        const color = isMarket ? '#22A85A' : '#673B91';
        const glyph = isMarket ? 'س' : 'م';
        (p.branches || []).forEach((b) => {
          if (typeof b.lat !== 'number' || typeof b.lng !== 'number') return;
          const m = L.marker([b.lat, b.lng], { icon: makePinIcon(L, color, glyph) }).addTo(layersGroup);
          m.bindPopup(`
            <div dir="rtl" style="font-family:Cairo,sans-serif;">
              <strong>${p.name_ar}</strong><br>
              <small>${isMarket ? 'سوبر ماركت' : 'مطعم'} • ${b.name_ar}</small><br>
              <small>${b.address_ar}</small>
            </div>`);
        });
      });

      // 3. Render Online/Busy Drivers
      (state.drivers || []).forEach((d) => {
        if (d.availability_status === 'offline' || typeof d.lat !== 'number') return;
        const color = d.availability_status === 'busy' ? '#F47A26' : '#2F7CF6';
        const m = L.marker([d.lat, d.lng], { icon: makePinIcon(L, color, 'د') }).addTo(layersGroup);
        m.bindPopup(`
          <div dir="rtl" style="font-family:Cairo,sans-serif;">
            <strong>مندوب: ${d.full_name}</strong><br>
            <small>${d.vehicle_type} — ${d.vehicle_plate}</small><br>
            <small>${d.availability_status === 'busy' ? 'في توصيل طلب' : 'متاح وجاهز'}</small>
          </div>`);
      });
    }

    function renderDraft() {
      drawGroup.clearLayers();
      if (!draftPoints.length) return;
      draftPoints.forEach((pt, idx) => {
        L.circleMarker(pt, { radius: 6, color: '#F47A26', fillColor: '#fff', fillOpacity: 1, weight: 3 })
          .bindTooltip(String(idx + 1), { permanent: true, direction: 'top' })
          .addTo(drawGroup);
      });
      if (draftPoints.length >= 2) {
        L.polyline(draftPoints, { color: '#F47A26', weight: 3, dashArray: '6 5' }).addTo(drawGroup);
      }
      if (draftPoints.length >= 3) {
        L.polygon(draftPoints, { color: '#F47A26', fillColor: '#F47A26', fillOpacity: 0.2, weight: 2 }).addTo(drawGroup);
      }
      callbacks.onDraftChange?.(draftPoints.length, computePolygonAreaKm2(draftPoints));
    }

    map.on('click', (e) => {
      if (!isDrawing) return;
      draftPoints.push([+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]);
      renderDraft();
    });

    renderAll();
    setTimeout(() => map.invalidateSize(), 180);

    return {
      map,
      refresh: renderAll,
      focusZone(z) {
        if (z?.polygon?.length >= 3) {
          map.fitBounds(L.polygon(z.polygon).getBounds(), { padding: [36, 36] });
        }
      },
      focusPoint(lat, lng) {
        map.setView([lat, lng], 15);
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

  // Interactive Location Picker Map for Registration / Branch Modal
  async function mountLocationPicker(containerEl, initialLat, initialLng, onPick) {
    const L = await loadLeaflet();
    if (!L || !containerEl) return null;
    containerEl.innerHTML = '';
    const lat = Number(initialLat) || 30.0648;
    const lng = Number(initialLng) || 31.3350;
    const map = L.map(containerEl).setView([lat, lng], 13);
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
