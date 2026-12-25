/* ============================================================================
   SEKKA UNIFIED PLATFORM — Lightweight Accessible SVG Charts & Cairo Vector Map
   Zero external runtime dependencies; works offline in every preview sandbox.
   ============================================================================ */

window.SekkaCharts = {
  renderWeeklyBarChart(container, series) {
    const w = 600, h = 230;
    const padL = 42, padR = 16, padT = 18, padB = 34;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;
    const maxOrders = Math.max(...series.map(d => d.orders), 10);
    const niceMax = Math.ceil(maxOrders / 20) * 20;
    const slotW = innerW / series.length;
    const barW = Math.min(34, slotW * 0.56);

    const gridLines = [0, 0.25, 0.5, 0.75, 1].map(t => {
      const y = padT + innerH - t * innerH;
      const val = Math.round(niceMax * t);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border-subtle)" stroke-dasharray="${t === 0 ? 'none' : '4 4'}"/>
              <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11" font-family="var(--font-num)">${val}</text>`;
    }).join('');

    const bars = series.map((d, i) => {
      const x = padL + i * slotW + (slotW - barW) / 2;
      const barH = (d.orders / niceMax) * innerH;
      const y = padT + innerH - barH;
      const isPeak = d.orders === maxOrders;
      const fill = isPeak ? '#F47A26' : '#673B91';
      return `<g>
        <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="7" fill="${fill}" opacity="0.92">
          <title>${d.day}: ${d.orders} طلب • ${d.revenue.toLocaleString('en-US')} ج.م عمولات</title>
        </rect>
        <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="700" font-family="var(--font-num)">${d.orders}</text>
        <text x="${x + barW / 2}" y="${h - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="11.5" font-weight="600">${d.day}</text>
      </g>`;
    }).join('');

    container.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="حجم الطلبات اليومي خلال آخر 7 أيام" style="inline-size:100%;block-size:auto;">
      ${gridLines}${bars}
    </svg>`;
  },

  renderStatusDonut(container, counts) {
    const items = [
      { label: 'قيد البحث (رادار)', value: counts.searching, color: '#F47A26' },
      { label: 'قيد التنفيذ والاستلام', value: counts.active, color: '#673B91' },
      { label: 'مكتمل ومسلّم', value: counts.delivered, color: '#22A85A' },
      { label: 'ملغي', value: counts.cancelled, color: '#D63B3B' }
    ].filter(x => x.value > 0);

    const total = items.reduce((s, i) => s + i.value, 0) || 1;
    const r = 64, cx = 90, cy = 90, circ = 2 * Math.PI * r;
    let offset = 0;

    const slices = items.map(it => {
      const len = (it.value / total) * circ;
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="22"
        stroke-dasharray="${len} ${circ - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})">
        <title>${it.label}: ${it.value}</title></circle>`;
      offset += len;
      return seg;
    }).join('');

    const legend = items.map(it => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;font-size:0.84rem;">
        <span style="display:flex;align-items:center;gap:0.45rem;font-weight:700;">
          <span class="legend-dot" style="background:${it.color};margin:0;"></span>${it.label}
        </span>
        <strong class="num">${it.value}</strong>
      </div>`).join('');

    container.innerHTML = `<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:1.5rem;">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label="توزيع حالات الطلبات الحالية">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--surface-alt)" stroke-width="22"/>
        ${slices}
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="var(--text)" font-size="26" font-weight="800" font-family="var(--font-num)">${total}</text>
        <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="var(--text-muted)" font-size="11.5" font-weight="700">إجمالي الطلبات</text>
      </svg>
      <div style="display:grid;gap:0.55rem;min-inline-size:170px;flex:1;">${legend}</div>
    </div>`;
  },

  renderCairoLiveMap(container, state, onSelectOrder) {
    // Bounding box covering real Nasr City & Heliopolis GeoPoints from PreviewDriverLocalDataSource.kt
    const minLat = 30.045, maxLat = 30.107;
    const minLng = 31.326, maxLng = 31.363;
    const W = 800, H = 500;
    const proj = (lat, lng) => ({
      x: ((lng - minLng) / (maxLng - minLng)) * W,
      y: ((maxLat - lat) / (maxLat - minLat)) * H
    });

    const streets = `
      <rect width="${W}" height="${H}" fill="var(--map-land)"/>
      <!-- Parks (International Park & El Hegaz greens) -->
      <polygon points="150,390 250,360 310,435 190,465" fill="var(--map-park)" opacity="0.85"/>
      <polygon points="560,120 670,95 720,170 610,195" fill="var(--map-park)" opacity="0.65"/>
      <!-- City blocks -->
      <rect x="65" y="65" width="120" height="75" rx="8" fill="var(--map-block)"/>
      <rect x="220" y="95" width="145" height="65" rx="8" fill="var(--map-block)"/>
      <rect x="415" y="130" width="110" height="80" rx="8" fill="var(--map-block)"/>
      <rect x="110" y="210" width="140" height="90" rx="8" fill="var(--map-block)"/>
      <rect x="330" y="250" width="150" height="78" rx="8" fill="var(--map-block)"/>
      <rect x="545" y="250" width="160" height="82" rx="8" fill="var(--map-block)"/>
      <rect x="425" y="365" width="140" height="70" rx="8" fill="var(--map-block)"/>
      <!-- Major avenues -->
      <g stroke="var(--map-road-stroke)" stroke-width="14" stroke-linecap="round" fill="none">
        <path d="M0 190 Q 260 155, 520 190 T 800 175"/>
        <path d="M0 335 Q 280 310, 560 350 T 800 320"/>
        <path d="M180 0 Q 230 220, 200 500"/>
        <path d="M395 0 Q 430 250, 405 500"/>
        <path d="M610 0 Q 590 250, 625 500"/>
      </g>
      <g stroke="var(--map-road)" stroke-width="10" stroke-linecap="round" fill="none">
        <path d="M0 190 Q 260 155, 520 190 T 800 175"/>
        <path d="M0 335 Q 280 310, 560 350 T 800 320"/>
        <path d="M180 0 Q 230 220, 200 500"/>
        <path d="M395 0 Q 430 250, 405 500"/>
        <path d="M610 0 Q 590 250, 625 500"/>
      </g>
      <g fill="var(--map-label)" font-size="11.5" font-weight="700">
        <text x="195" y="50">ميدان الحجاز — مصر الجديدة</text>
        <text x="530" y="210">شارع الثورة</text>
        <text x="485" y="388">عباس العقاد • مكرم عبيد</text>
        <text x="120" y="438">الحديقة الدولية</text>
        <text x="485" y="315">سيتي ستارز</text>
      </g>
    `;

    const restMap = Object.fromEntries(state.restaurants.map(r => [r.id, r]));
    const activeOrders = state.orders.filter(o => o.status !== 'CANCELLED' && o.status !== 'COMPLETED');

    const routesSvg = activeOrders.map(o => {
      const r = restMap[o.restaurant_id];
      const br = r?.branches?.[0];
      if (!br) return '';
      const p1 = proj(br.lat, br.lng);
      const p2 = proj(o.customer_lat, o.customer_lng);
      const isSearching = o.status === 'SEARCHING_FOR_DRIVER';
      const isDone = o.status === 'DELIVERED';
      const stroke = isDone ? '#22A85A' : isSearching ? '#F47A26' : '#673B91';
      const midX = (p1.x + p2.x) / 2;
      const midY = (p1.y + p2.y) / 2 - 22;
      return `
        <path d="M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}"
              fill="none" stroke="${stroke}" stroke-width="${isSearching ? 3 : 4}"
              stroke-dasharray="${isSearching ? '7 6' : 'none'}" opacity="0.88"/>
        <g class="map-pin" data-order-id="${o.id}" style="cursor:pointer;">
          <circle cx="${p1.x.toFixed(1)}" cy="${p1.y.toFixed(1)}" r="10" fill="#673B91" stroke="#fff" stroke-width="2.5"/>
          <circle cx="${p2.x.toFixed(1)}" cy="${p2.y.toFixed(1)}" r="8" fill="${stroke}" stroke="#fff" stroke-width="2.2"/>
          <rect x="${(p2.x - 28).toFixed(1)}" y="${(p2.y - 31).toFixed(1)}" width="56" height="20" rx="10" fill="#25212A"/>
          <text x="${p2.x.toFixed(1)}" y="${(p2.y - 17).toFixed(1)}" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" font-family="var(--font-num)">#${o.order_number}</text>
          <title>الطلب #${o.order_number} — ${r.name_ar} ← ${o.customer_name}</title>
        </g>`;
    }).join('');

    const driversSvg = state.drivers.filter(d => d.availability_status !== 'offline').map(d => {
      const p = proj(d.lat, d.lng);
      const color = d.availability_status === 'busy' ? '#F47A26' : '#24B35B';
      return `<g>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="18" fill="${color}" opacity="0.18"/>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="11" fill="${color}" stroke="#fff" stroke-width="2.5"/>
        <text x="${p.x.toFixed(1)}" y="${(p.y + 4).toFixed(1)}" text-anchor="middle" fill="#fff" font-size="10" font-weight="800">م</text>
        <title>مندوب: ${d.full_name} (${d.availability_status === 'busy' ? 'في توصيل' : 'متصل وجاهز'})</title>
      </g>`;
    }).join('');

    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="خريطة القاهرة التفاعلية للطلبات النشطة والمناديب المتصلين">
      ${streets}${routesSvg}${driversSvg}
    </svg>`;

    container.querySelectorAll('.map-pin').forEach(el => {
      el.addEventListener('click', () => onSelectOrder(el.dataset.orderId));
    });
  }
};
