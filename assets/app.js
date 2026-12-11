// brownbone.com: works out where we are from _data/trip.json (built into the page), then draws the "Now" card,
// the timeline (one lane each, split when we're apart), the departures board,
// the leg map and the world map. Add ?date=2027-02-18 to the address to see the board as of that day.
(() => {
  'use strict';

  const RAD = Math.PI / 180;
  const DAY = 864e5;
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const query = new URLSearchParams(location.search);
  const forcedDate = /^\d{4}-\d{2}-\d{2}$/.test(query.get('date') || '') ? query.get('date') : null;
  // 08:00 UTC is the same calendar date everywhere from New York (UTC-5) to New Zealand (UTC+13).
  const instant = () => (forcedDate ? new Date(`${forcedDate}T08:00:00Z`) : new Date());
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // ---------- dates ----------
  const partsIn = (d, tz, opts) => {
    const out = {};
    for (const p of new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).formatToParts(d)) out[p.type] = p.value;
    return out;
  };
  const localISO = (d, tz) => {
    const p = partsIn(d, tz, { year: 'numeric', month: '2-digit', day: '2-digit' });
    return `${p.year}-${p.month}-${p.day}`;
  };
  const clock = (d, tz) => {
    const p = partsIn(d, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return `${p.hour}:${p.minute}`;
  };
  const wday = (d, tz) => partsIn(d, tz, { weekday: 'short' }).weekday.toUpperCase();
  const utc = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
  const md = (iso) => `${MON[+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}`;
  const span = (a, b) => (a.slice(0, 7) === b.slice(0, 7) ? `${md(a)}–${+b.slice(8, 10)}` : `${md(a)} – ${md(b)}`);
  const longDay = (iso) => new Date(utc(iso)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const tileDay = (iso) => `${new Date(utc(iso)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }).toUpperCase()} ${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`;
  const whenText = (s) => (s.when ? s.when.toUpperCase() : span(s.start, s.end));
  const titled = (text) => text.replace(/\b([A-Z])([A-Z]+)\b/g, (m, a, b) => a + b.toLowerCase());
  const pad2 = (n) => String(n).padStart(2, '0');
  const ago = (ms) => (ms < 3600e3 ? `${Math.max(1, Math.round(ms / 60e3))} min ago` : ms < DAY ? `${Math.round(ms / 3600e3)} h ago` : `${Math.round(ms / DAY)} d ago`);

  // ---------- split-flap letters ----------
  const FLAP_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function flap(el, text) {
    el.classList.add('board-h');
    el.setAttribute('aria-label', text);
    const tiles = [];
    el.innerHTML = `<span class="sf-line" aria-hidden="true">${text.split(/\s+/).filter(Boolean).map((w) => `<span class="sf-word">${[...w].map(() => '<span class="sf"></span>').join('')}</span>`).join('')}</span>`;
    const chars = text.split(/\s+/).join('');
    el.querySelectorAll('.sf').forEach((s, i) => tiles.push([s, [...chars][i]]));
    if (still) { tiles.forEach(([s, c]) => { s.textContent = c; }); return; }
    // Each letter flips through the alphabet for a moment, then settles, left to right.
    const t0 = performance.now();
    const step = (now) => {
      let busy = false;
      tiles.forEach(([s, c], i) => {
        const settle = 350 + i * 70;
        if (now - t0 < settle && FLAP_CHARS.includes(c)) {
          busy = true;
          s.textContent = FLAP_CHARS[Math.floor(Math.random() * FLAP_CHARS.length)];
          s.classList.add('spin');
        } else { s.textContent = c; s.classList.remove('spin'); }
      });
      if (busy) setTimeout(() => requestAnimationFrame(step), 55);
    };
    requestAnimationFrame(step);
  }

  // ---------- map projections (numbers come from assets/maps/maps.json) ----------
  const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2;
  const wrap = (deg) => ((deg + 540) % 360) - 180;
  function project(map, lon, lat) {
    if (map.type === 'miller') {
      // The flat world map: straight meridians and parallels, like a wall map.
      const lam = wrap(lon - map.rotate) * RAD;
      const y = 1.25 * Math.log(Math.tan(Math.PI / 4 + 0.4 * lat * RAD));
      return [map.tx + map.k * lam, map.ty - map.k * y];
    }
    if (map.type === 'equalEarth') {
      const lam = wrap(lon - map.rotate) * RAD;
      const l = Math.asin(M * Math.sin(lat * RAD)), l2 = l * l, l6 = l2 * l2 * l2;
      const x = (lam * Math.cos(l)) / (M * (A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)));
      const y = l * (A1 + A2 * l2 + l6 * (A3 + A4 * l2));
      return [map.tx + map.k * x, map.ty - map.k * y];
    }
    const y = Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
    return [map.tx + map.k * lon * RAD, map.ty - map.k * y];
  }
  const xy = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;

  function greatCircle(a, b, n) {
    const x0 = a[0] * RAD, y0 = a[1] * RAD, x1 = b[0] * RAD, y1 = b[1] * RAD;
    const cy0 = Math.cos(y0), sy0 = Math.sin(y0), cy1 = Math.cos(y1), sy1 = Math.sin(y1);
    const kx0 = cy0 * Math.cos(x0), ky0 = cy0 * Math.sin(x0), kx1 = cy1 * Math.cos(x1), ky1 = cy1 * Math.sin(x1);
    const hav = (v) => Math.sin(v / 2) ** 2;
    const d = 2 * Math.asin(Math.sqrt(hav(y1 - y0) + cy0 * cy1 * hav(x1 - x0)));
    if (d < 1e-6) return [a, b];
    const k = Math.sin(d), out = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * d, B = Math.sin(t) / k, A = Math.sin(d - t) / k;
      const x = A * kx0 + B * kx1, y = A * ky0 + B * ky1, z = A * sy0 + B * sy1;
      out.push([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD]);
    }
    return out;
  }

  // A line through lon/lat waypoints along great circles, split where it runs off one edge of the map.
  function worldPath(map, pts) {
    let d = '', prev = null;
    for (let i = 0; i < pts.length - 1; i++) {
      for (const p of greatCircle(pts[i], pts[i + 1], 48)) {
        if (prev) {
          const pl = wrap(prev[0] - map.rotate), l = wrap(p[0] - map.rotate);
          if (Math.abs(l - pl) > 180) {
            const edge = pl > 0 ? 180 : -180, eps = pl > 0 ? 1e-6 : -1e-6;
            const f = (edge - pl) / (l + (pl > 0 ? 360 : -360) - pl);
            const lat = prev[1] + f * (p[1] - prev[1]);
            d += `L${xy(project(map, map.rotate + edge - eps, lat))}M${xy(project(map, map.rotate - edge + eps, lat))}`;
          }
        }
        d += (d ? 'L' : 'M') + xy(project(map, p[0], p[1]));
        prev = p;
      }
    }
    return d;
  }

  const arc = (a, b, bend) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    return `M${xy(a)}Q${xy([(a[0] + b[0]) / 2 + bend * dy, (a[1] + b[1]) / 2 - bend * dx])} ${xy(b)}`;
  };

  const STROKE = { past: '#6B7785', booked: '#7DB2FF', planned: '#D9C58F', penciled: '#D9C58F', open: '#FF9E80' };
  const SIDE = {
    right: 'translate(10px,-50%)',
    left: 'translate(calc(-100% - 10px),-50%)',
    above: 'translate(-50%,calc(-100% - 10px))',
    below: 'translate(-50%,12px)',
    'right-above': 'translate(8px,calc(-100% - 3px))',
    'right-below': 'translate(8px,3px)',
    'left-above': 'translate(calc(-100% - 8px),calc(-100% - 3px))',
    'left-below': 'translate(calc(-100% - 8px),3px)',
  };

  function pointSVG(p, r) {
    const [x, y] = p.xy.map((v) => v.toFixed(1));
    const rr = p.r || r;
    switch (p.kind) {
      case 'now':
        return `<circle cx="${x}" cy="${y}" r="${rr * 3.2}" fill="#FFB000" fill-opacity=".16"/><circle cx="${x}" cy="${y}" r="${rr * 1.4}" fill="#FFB000" stroke="#0E1116" stroke-width="${rr * 0.5}"/>`;
      case 'past':
        return `<circle cx="${x}" cy="${y}" r="${rr}" fill="#6B7785"/>`;
      case 'home':
        return `<rect x="${(p.xy[0] - rr).toFixed(1)}" y="${(p.xy[1] - rr).toFixed(1)}" width="${rr * 2}" height="${rr * 2}" fill="#C9D3DD"/>`;
      case 'booked':
        return `<circle cx="${x}" cy="${y}" r="${rr}" fill="#0E1116" stroke="#7DB2FF" stroke-width="${rr * 0.5}"/>`;
      default:
        return `<circle cx="${x}" cy="${y}" r="${rr}" fill="#0E1116" stroke="${STROKE[p.kind] || STROKE.planned}" stroke-width="${rr * 0.5}" stroke-dasharray="${(rr * 0.35).toFixed(1)} ${(rr * 0.55).toFixed(1)}"/>`;
    }
  }

  function drawMap(el, map, drawing, opts) {
    const vb = map.viewBox;
    const pos = (p) => `left:${(((p[0] - vb[0]) / vb[2]) * 100).toFixed(2)}%;top:${(((p[1] - vb[1]) / vb[3]) * 100).toFixed(2)}%`;
    const segs = drawing.segs.slice().sort((a, b) => (a.kind === 'past' ? 0 : 1) - (b.kind === 'past' ? 0 : 1));
    let svg = '';
    for (const s of segs) {
      const dash = s.flight ? opts.flightDash : s.kind === 'past' || s.kind === 'booked' ? '' : opts.dotDash;
      svg += `<path d="${s.d}" fill="none" stroke="${STROKE[s.kind] || STROKE.planned}" stroke-width="${s.flight ? opts.width * 0.7 : opts.width}" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
    }
    const pts = drawing.points.slice().sort((a, b) => (a.kind === 'now') - (b.kind === 'now'));
    for (const p of pts) svg += pointSVG(p, opts.r);
    el.style.aspectRatio = `${vb[2]} / ${vb[3]}`;
    el.innerHTML =
      `<img src="/assets/maps/${map.file}" alt=""><svg viewBox="${vb.join(' ')}" role="img" aria-label="${esc(opts.label)}">${svg}</svg>` +
      drawing.labels.map((l) => `<span class="tag ${l.cls || ''}" style="${pos(l.xy)};transform:${SIDE[l.side] || SIDE.right}">${esc(l.text)}</span>`).join('');
  }

  const kindOf = (s) => (s.state === 'now' ? 'now' : s.state === 'done' ? 'past' : s.status);
  const tagClass = (s) => (s.state === 'now' ? 'now' : s.state === 'done' ? 'past' : s.status === 'open' ? 'open' : '');
  const TRAVELERS = ['andrew', 'christine'];
  const hasXY = (s) => s.lat != null && s.lon != null;
  // Each traveler's own path through a list of stops: stops with no `who` are shared, the rest belong to one of us.
  const pathOf = (list, who) => list.filter((s) => hasXY(s) && (!s.who || s.who.includes(who)));
  const segKind = (b) => (b.state === 'future' ? b.status : 'past');

  function legDrawing(map, trip, stops, legId, checkin, people) {
    const P = (s) => project(map, s.lon, s.lat);
    const leg = trip.legs[legId] || {};
    const idx = stops.map((s, i) => (s.leg === legId ? i : -1)).filter((i) => i >= 0);
    let list = idx.map((i) => stops[i]);
    const ctx = new Set();
    if (leg.context) {
      const before = stops.slice(0, idx[0]).filter((s) => !s.who && hasXY(s)).pop();
      const after = stops.slice(idx[idx.length - 1] + 1).find((s) => !s.who && hasXY(s));
      if (before) { list = [before, ...list]; ctx.add(before.id); }
      if (after) { list = [...list, after]; ctx.add(after.id); }
    }
    const segs = [], seen = new Set();
    for (const who of TRAVELERS) {
      const seq = pathOf(list, who);
      for (let i = 1; i < seq.length; i++) {
        const a = seq[i - 1], b = seq[i], key = `${a.id}>${b.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const kind = segKind(b);
        if (b.arrive && b.arrive.flight) {
          const via = b.arrive.via ? project(map, b.arrive.via[0], b.arrive.via[1]) : P(b);
          segs.push({ d: arc(P(a), via, b.arrive.bend || 0.4), kind, flight: true });
          if (b.arrive.via) segs.push({ d: `M${xy(via)}L${xy(P(b))}`, kind });
        } else segs.push({ d: `M${xy(P(a))}L${xy(P(b))}`, kind, flight: !!leg.context });
      }
    }
    const shown = list.filter(hasXY);
    const points = shown.map((s) => ({ xy: P(s), kind: checkin && s.state === 'now' ? 'past' : kindOf(s), r: ctx.has(s.id) ? 4 : undefined }));
    const labels = shown.filter((s) => s.legLabel !== 'none').map((s) => {
      const name = s.name.toUpperCase() + (s.who ? ` (${s.who.map((w) => people[w] || w).join(' & ').toUpperCase()})` : '');
      const isNow = !checkin && s.state === 'now';
      return {
        xy: P(s),
        side: s.legLabel || 'right',
        cls: ctx.has(s.id) ? 'past' : checkin && s.state === 'now' ? '' : tagClass(s),
        // Labels on the left grow toward the map's edge, so they don't get the "NOW ·" prefix.
        text: isNow && !String(s.legLabel || '').startsWith('left') ? `NOW · ${name}` : name + (s.state === 'future' && s.status === 'open' ? '?' : ''),
      };
    });
    if (checkin && checkin.lat != null) {
      const p = project(map, checkin.lon, checkin.lat);
      points.push({ xy: p, kind: 'now' });
      labels.push({ xy: p, side: 'below', cls: 'now', text: `NOW · ${checkin.place.toUpperCase()}` });
    }
    return { segs, points, labels };
  }

  function worldDrawing(map, trip, stops, mode, checkin) {
    const home = trip.home;
    const H = { id: 'home', lon: home.lon, lat: home.lat };
    const segs = [], seen = new Set();
    for (const who of TRAVELERS) {
      const seq = [H, ...pathOf(stops, who), H];
      for (let i = 1; i < seq.length; i++) {
        const a = seq[i - 1], b = seq[i], key = `${a.id}>${b.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const kind = b === H ? (mode === 'home' ? 'past' : 'planned') : segKind(b);
        segs.push({ d: worldPath(map, [[a.lon, a.lat], ...(b.via || []), [b.lon, b.lat]]), kind });
      }
    }
    const P = (o) => project(map, o.lon, o.lat);
    const shown = stops.filter(hasXY);
    const points = shown.map((s) => ({ xy: P(s), kind: checkin && s.state === 'now' ? 'past' : kindOf(s), r: s.worldLabel ? 3.2 : 2, stop: s }));
    points.push({ xy: P(home), kind: 'home', r: 3 });
    const labels = shown.filter((s) => s.worldLabel && s.worldLabel !== 'none').map((s) => ({ xy: P(s), side: s.worldLabel, cls: tagClass(s), text: (s.worldText || s.name).toUpperCase() }));
    labels.push({ xy: P(home), side: home.worldLabel || 'right', cls: '', text: (home.worldText || home.name).toUpperCase() });
    if (checkin && checkin.lat != null) {
      points.push({ xy: P(checkin), kind: 'now', r: 3.2 });
      labels.push({ xy: P(checkin), side: 'below', cls: 'now', text: 'NOW' });
    } else {
      for (const s of shown.filter((x) => x.state === 'now' && !(x.worldLabel && x.worldLabel !== 'none'))) labels.push({ xy: P(s), side: 'below', cls: 'now', text: 'NOW' });
    }
    return { segs, points, labels };
  }


  // ---------- whole-route map: countries on the route fill in; hover or tap a country or a stop for
  // its dates, tap to pin it and zoom in; + / − / reset, drag to pan, pinch on a trackpad ----------
  const CFILL = { past: '#34404F', now: '#5A4614', booked: '#22437A', planned: '#4A4428', penciled: '#4A4428', open: '#5A352D' };
  const CHOVER = { past: '#465569', now: '#7A5E18', booked: '#2D58A0', planned: '#655C34', penciled: '#655C34', open: '#7A473C' };
  const STATUS_TEXT = { booked: 'Booked', planned: 'Planned', penciled: 'Penciled in', open: 'Not booked yet' };
  const codesOf = (s) => String(s.country || '').split('/').map((c) => c.trim()).filter((c) => /^[A-Z]{2}$/.test(c));
  const stateText = (s) => (s.state === 'now' ? 'Here now' : s.state === 'done' ? 'Been' : STATUS_TEXT[s.status] || '');

  // Back-to-back or overlapping stays become one span: "JAN 4–31 · MAY 31 – JUN 12".
  function spans(list) {
    const out = [];
    for (const s of list.filter((x) => x.start && x.end).sort((a, b) => (a.start < b.start ? -1 : 1))) {
      const last = out[out.length - 1];
      if (last && s.start <= last.end) { if (s.end > last.end) last.end = s.end; } else out.push({ start: s.start, end: s.end });
    }
    return out;
  }

  // Which parts of a country to fill: its main landmass, any part with one of our stops on it, and parts
  // close to those (Corsica, the Aleutians). Far-off territories stay unfilled: French Guiana isn't France
  // on this map, and Svalbard isn't Norway.
  function nearParts(map, parts, list) {
    const gap = (a, b) => Math.max(0, a[1] - b[3], b[1] - a[3]) + Math.max(0, a[2] - b[4], b[2] - a[4]);
    const pts = list.map((s) => project(map, s.lon, s.lat));
    const has = (q, [x, y]) => x >= q[1] - 3 && x <= q[3] + 3 && y >= q[2] - 3 && y <= q[4] + 3;
    const keep = new Set([parts.reduce((m, q) => (q[5] > m[5] ? q : m))]);
    for (const q of parts) if (pts.some((p) => has(q, p))) keep.add(q);
    for (let grew = true; grew;) {
      grew = false;
      for (const q of parts) if (!keep.has(q) && [...keep].some((r) => gap(q, r) < 6)) { keep.add(q); grew = true; }
    }
    return { on: parts.filter((q) => keep.has(q)), off: parts.filter((q) => !keep.has(q)) };
  }

  function routeFacts(map, stops, outlines) {
    const byCountry = new Map();
    for (const s of stops.filter(hasXY)) {
      for (const cc of codesOf(s)) {
        if (!outlines[cc]) continue;
        if (!byCountry.has(cc)) byCountry.set(cc, []);
        byCountry.get(cc).push(s);
      }
    }
    const countries = [...byCountry].map(([cc, list]) => {
      const now = list.some((s) => s.state === 'now');
      const fut = list.find((s) => s.state === 'future');
      const { on, off } = nearParts(map, outlines[cc].p, list);
      return { cc, list, name: outlines[cc].n, continent: outlines[cc].c, state: now ? 'now' : fut ? fut.status : 'past', d: on.map((q) => q[0]).join(''), off };
    });
    return { countries };
  }

  function stats(trip, stops, mode, outlines) {
    const home = trip.home;
    const away = stops.filter((s) => hasXY(s) && !(s.lat === home.lat && s.lon === home.lon));
    const seen = (list) => list.filter((s) => s.state !== 'future');
    const places = (list) => new Set(list.map((s) => s.name)).size;
    const ccs = (list) => new Set(list.flatMap(codesOf).filter((c) => outlines[c]));
    const conts = (list) => new Set([...ccs(list)].map((c) => outlines[c].c).filter(Boolean));
    const homeToday = localISO(instant(), home.tz);
    const total = daysBetween(home.leaves, home.back);
    const sofar = Math.max(0, Math.min(total, daysBetween(home.leaves, homeToday)));
    const started = mode !== 'pre';
    const row = (k, all, done) => `<div><dt class="cap">${k}</dt><dd>${all}</dd>${started ? `<dd class="so">${done} so far</dd>` : ''}</div>`;
    const allC = ccs(away);
    $('route-stats').innerHTML =
      row('Stops', places(away), places(seen(away))) +
      row('Countries', allC.size, ccs(seen(away)).size) +
      row('Continents', conts(away).size, conts(seen(away)).size) +
      row('Days away', total, sofar);
    $('route-stats').hidden = false;
    $('route-stats').setAttribute('aria-label', `${places(away)} stops in ${allC.size} countries: ${[...allC].map((c) => outlines[c].n).join(', ')}`);
  }

  function drawWorld(el, map, drawing, opts, facts, outlines, people) {
    const VB = map.viewBox;
    const MAXZ = 6;
    let view = VB.slice();
    const z = () => VB[2] / view[2];
    const svgNS = 'http://www.w3.org/2000/svg';
    const segs = drawing.segs.slice().sort((a, b) => (a.kind === 'past' ? 0 : 1) - (b.kind === 'past' ? 0 : 1));

    // Every other country, drawn as outlines under the route countries.
    const onRoute = new Set(facts.countries.map((c) => c.cc));
    let landSVG = '';
    for (const [cc, o] of Object.entries(outlines)) if (!onRoute.has(cc)) landSVG += `<path d="${o.p.map((q) => q[0]).join('')}"/>`;
    for (const c of facts.countries) if (c.off.length) landSVG += `<path d="${c.off.map((q) => q[0]).join('')}"/>`;
    let countriesSVG = '';
    facts.countries.forEach((c, i) => {
      countriesSVG += `<path class="wm-c s-${c.state}" data-i="${i}" d="${c.d}" fill="${CFILL[c.state] || CFILL.planned}" tabindex="0" role="button" aria-label="${esc(`${c.name}: ${c.list.map((s) => s.name).join(', ')}`)}"/>`;
    });
    let routeSVG = '';
    for (const s of segs) {
      const dash = s.flight ? opts.flightDash : s.kind === 'past' || s.kind === 'booked' ? '' : opts.dotDash;
      routeSVG += `<path class="k-${s.kind}" d="${s.d}" fill="none" stroke="${STROKE[s.kind] || STROKE.planned}" data-w="${opts.width}"${dash ? ` data-dash="${dash}"` : ''} stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    const pts = drawing.points.slice().sort((a, b) => (a.kind === 'now') - (b.kind === 'now'));
    let pointSVGs = '', hits = '';
    const withStop = drawing.points.filter((p) => p.stop);
    for (const p of pts) pointSVGs += `<g data-x="${p.xy[0]}" data-y="${p.xy[1]}">${pointSVG({ ...p, xy: [0, 0] }, opts.r)}</g>`;
    withStop.forEach((p, i) => {
      hits += `<circle class="wm-s" data-s="${i}" cx="${p.xy[0].toFixed(1)}" cy="${p.xy[1].toFixed(1)}" r="7" tabindex="0" role="button" aria-label="${esc(`${p.stop.name}, ${whenText(p.stop)}`)}"/>`;
    });
    // The flight-chart look: navy sea, a faint 15° grid, coastlines as thin lines.
    let grid = '';
    for (let lon = -180; lon < 180; lon += 15) {
      const a = project(map, lon, -55), b = project(map, lon, 74);
      if (Math.abs(a[0] - VB[0]) > 0.5) grid += `M${xy(a)}L${xy(b)}`;
    }
    for (let lat = -45; lat <= 74; lat += 15) {
      const y = project(map, map.rotate, lat)[1];
      grid += `M${VB[0]},${y.toFixed(1)}H${VB[0] + VB[2]}`;
    }
    el.style.aspectRatio = `${VB[2]} / ${VB[3]}`;
    el.innerHTML =
      `<svg viewBox="${VB.join(' ')}" role="img" aria-label="${esc(opts.label)}">` +
      `<rect class="wm-sea" x="${VB[0]}" y="${VB[1]}" width="${VB[2]}" height="${VB[3]}"/><path class="wm-grid" d="${grid}"/>` +
      `<g class="wm-land">${landSVG}</g><g>${countriesSVG}</g>` +
      `<g class="wm-r" pointer-events="none">${routeSVG}</g><g class="wm-p" pointer-events="none">${pointSVGs}</g><g>${hits}</g></svg>` +
      drawing.labels.map((l) => `<span class="tag ${l.cls || ''}" data-x="${l.xy[0]}" data-y="${l.xy[1]}" style="transform:${SIDE[l.side] || SIDE.right}">${esc(l.text)}</span>`).join('') +
      `<div class="wm-tip" role="status" hidden></div>` +
      `<div class="wm-zoom m"><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out">−</button><button type="button" data-z="reset" aria-label="Show the whole route">⤢</button></div>`;

    const svg = el.querySelector('svg');
    const tip = el.querySelector('.wm-tip');
    const routePaths = [...el.querySelectorAll('.wm-r path')];
    const pointGs = [...el.querySelectorAll('.wm-p g')];
    const hitEls = [...el.querySelectorAll('.wm-s')];
    const tags = [...el.querySelectorAll('.tag')];
    const btn = (k) => el.querySelector(`[data-z="${k}"]`);

    function apply() {
      const k = z();
      svg.setAttribute('viewBox', view.map((v) => v.toFixed(2)).join(' '));
      for (const p of routePaths) {
        p.setAttribute('stroke-width', (p.dataset.w / k).toFixed(3));
        if (p.dataset.dash) p.setAttribute('stroke-dasharray', p.dataset.dash.split(' ').map((v) => (v / k).toFixed(3)).join(' '));
      }
      // Dots keep their size on screen as the map zooms; only the distances between them grow.
      for (const g of pointGs) g.setAttribute('transform', `translate(${g.dataset.x} ${g.dataset.y}) scale(${(1 / k).toFixed(4)})`);
      for (const h of hitEls) h.setAttribute('r', (7 / k).toFixed(3));
      for (const t of tags) {
        t.style.left = `${(((t.dataset.x - view[0]) / view[2]) * 100).toFixed(3)}%`;
        t.style.top = `${(((t.dataset.y - view[1]) / view[3]) * 100).toFixed(3)}%`;
      }
      el.classList.toggle('zoomed', k > 1.01);
      btn('in').disabled = k >= MAXZ - 0.01;
      btn('out').disabled = btn('reset').disabled = k <= 1.01;
      if (pinned) placeTip(pinned.at);
    }

    const clampView = (v) => {
      const w = Math.min(VB[2], Math.max(VB[2] / MAXZ, v[2])), h = (w * VB[3]) / VB[2];
      const cx = v[0] + v[2] / 2, cy = v[1] + v[3] / 2;
      const x = Math.min(VB[0] + VB[2] - w, Math.max(VB[0], cx - w / 2));
      const y = Math.min(VB[1] + VB[3] - h, Math.max(VB[1], cy - h / 2));
      return [x, y, w, h];
    };
    let anim = 0;
    function goTo(target, instantly) {
      target = clampView(target);
      cancelAnimationFrame(anim);
      if (still || instantly) { view = target; apply(); return; }
      const from = view.slice(), t0 = performance.now(), dur = 420;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur), e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        // Interpolate the zoom level geometrically so the move feels even at every scale.
        const w = from[2] * (target[2] / from[2]) ** e, h = (w * VB[3]) / VB[2];
        const cx = from[0] + from[2] / 2 + (target[0] + target[2] / 2 - from[0] - from[2] / 2) * e;
        const cy = from[1] + from[3] / 2 + (target[1] + target[3] / 2 - from[1] - from[3] / 2) * e;
        view = [cx - w / 2, cy - h / 2, w, h];
        apply();
        if (t < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }
    // Zoom by a factor around a point in map units (the centre of the view by default).
    function zoomBy(f, at, instantly) {
      const [ax, ay] = at || [view[0] + view[2] / 2, view[1] + view[3] / 2];
      const w = view[2] / f, h = view[3] / f;
      goTo([ax - ((ax - view[0]) / view[2]) * w, ay - ((ay - view[1]) / view[3]) * h, w, h], instantly);
    }
    const toMap = (cx, cy) => {
      const r = svg.getBoundingClientRect();
      return [view[0] + ((cx - r.left) / r.width) * view[2], view[1] + ((cy - r.top) / r.height) * view[3]];
    };
    const toBox = (mx, my) => [((mx - view[0]) / view[2]) * el.clientWidth, ((my - view[1]) / view[3]) * el.clientHeight];

    // ----- tooltip -----
    let pinned = null;
    function countryHTML(c, full) {
      const when = spans(c.list).map((x) => span(x.start, x.end)).join(' · ');
      const names = [];
      for (const s of c.list) if (!names.includes(s.name)) names.push(s.name);
      const head = `<b>${esc(c.name.toUpperCase())}</b><span class="when">${esc(when)}</span>`;
      if (!full) return `${head}<span class="hint">${names.length} ${names.length === 1 ? 'stop' : 'stops'} · ${matchMedia('(hover: hover)').matches ? 'click' : 'tap'} for the list</span>`;
      const rows = [];
      for (const s of c.list) {
        const who = s.who ? ` <small>${esc(s.who.map((w) => (people[w] || w).toUpperCase()).join(' & '))}</small>` : '';
        rows.push(`<li class="${s.state}"><span>${esc(whenText(s))}</span><span>${esc(s.name)}${who}</span></li>`);
      }
      return `${head}<ol>${rows.join('')}</ol>`;
    }
    function stopHTML(s) {
      const who = s.who ? ` · ${s.who.map((w) => people[w] || w).join(' & ')}` : '';
      return `<b>${esc(s.name.toUpperCase())}</b><span class="when">${esc(whenText(s))}</span><span class="area">${esc(s.area || '')}</span><span class="st ${s.state === 'now' ? 'now' : s.state === 'done' ? 'past' : s.status}">${esc(stateText(s) + who)}</span>`;
    }
    function placeTip(at) {
      const [x, y] = toBox(at[0], at[1]);
      const W = el.clientWidth, H = el.clientHeight, tw = tip.offsetWidth, th = tip.offsetHeight;
      let left = x + 14, top = y - th / 2;
      if (left + tw > W - 8) left = x - tw - 14;
      left = Math.max(8, Math.min(W - tw - 8, left));
      top = Math.max(8, Math.min(H - th - 8, top));
      tip.style.left = `${left}px`;
      tip.style.top = `${top}px`;
    }
    function showTip(html, at, pin) {
      tip.innerHTML = html;
      tip.hidden = false;
      tip.classList.toggle('pinned', !!pin);
      placeTip(at);
    }
    function hideTip() { if (!pinned) tip.hidden = true; }
    function unpin() {
      pinned = null;
      tip.hidden = true;
      el.querySelectorAll('.on').forEach((n) => n.classList.remove('on'));
    }
    const countryEl = (i) => el.querySelector(`.wm-c[data-i="${i}"]`);
    const hoverFill = (path, on) => {
      const c = facts.countries[path.dataset.i];
      path.setAttribute('fill', on || path.classList.contains('on') ? CHOVER[c.state] || CHOVER.planned : CFILL[c.state] || CFILL.planned);
    };

    function pinCountry(i, at) {
      unpin();
      const c = facts.countries[i];
      const path = countryEl(i);
      path.classList.add('on');
      for (const p of el.querySelectorAll('.wm-c')) hoverFill(p, false);
      // Zoom to the stops in this country (not the whole country: Alaska shouldn't pull the US view north).
      const xs = c.list.map((s) => project(map, s.lon, s.lat));
      const x0 = Math.min(...xs.map((p) => p[0])), x1 = Math.max(...xs.map((p) => p[0]));
      const y0 = Math.min(...xs.map((p) => p[1])), y1 = Math.max(...xs.map((p) => p[1]));
      const pad = 18;
      let w = Math.max(x1 - x0 + pad * 2, VB[2] / 3.5), h = Math.max(y1 - y0 + pad * 2, VB[3] / 3.5);
      if (w / h < VB[2] / VB[3]) w = (h * VB[2]) / VB[3]; else h = (w * VB[3]) / VB[2];
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      pinned = { at: [x1 + 4, cy] };
      showTip(countryHTML(c, true), pinned.at, true);
      goTo([cx - w / 2, cy - h / 2, w, h]);
    }
    function pinStop(i) {
      unpin();
      const p = withStop[i];
      hitEls[i].classList.add('on');
      pinned = { at: p.xy };
      showTip(stopHTML(p.stop), p.xy, true);
    }

    // ----- pointer: hover, tap, drag to pan -----
    let drag = null, dragged = false;
    svg.addEventListener('pointerdown', (e) => {
      if (z() <= 1.01 || e.button !== 0) return;
      drag = { x: e.clientX, y: e.clientY, view: view.slice(), id: e.pointerId };
      dragged = false;
    });
    svg.addEventListener('pointermove', (e) => {
      if (drag && e.pointerId === drag.id) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!dragged && Math.hypot(dx, dy) < 4) return;
        if (!dragged) { dragged = true; svg.setPointerCapture(e.pointerId); el.classList.add('dragging'); tip.hidden = true; }
        const r = svg.getBoundingClientRect();
        view = clampView([drag.view[0] - (dx / r.width) * view[2], drag.view[1] - (dy / r.height) * view[3], view[2], view[3]]);
        apply();
        return;
      }
      if (pinned || e.pointerType !== 'mouse') return;
      const t = e.target;
      if (t.classList.contains('wm-c')) showTip(countryHTML(facts.countries[t.dataset.i], false), toMap(e.clientX, e.clientY));
      else if (t.classList.contains('wm-s')) showTip(stopHTML(withStop[t.dataset.s].stop), withStop[t.dataset.s].xy);
      else hideTip();
    });
    const endDrag = () => {
      if (drag && dragged) { el.classList.remove('dragging'); if (pinned) { tip.hidden = false; placeTip(pinned.at); } }
      drag = null;
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('pointerleave', () => { if (!drag) hideTip(); });
    svg.addEventListener('pointerover', (e) => { if (e.target.classList.contains('wm-c')) hoverFill(e.target, true); });
    svg.addEventListener('pointerout', (e) => { if (e.target.classList.contains('wm-c')) hoverFill(e.target, false); });
    svg.addEventListener('click', (e) => {
      if (dragged) { dragged = false; return; }
      const t = e.target;
      if (t.classList.contains('wm-s')) pinStop(+t.dataset.s);
      else if (t.classList.contains('wm-c')) {
        if (t.classList.contains('on')) { unpin(); hoverFill(t, true); } else pinCountry(+t.dataset.i, toMap(e.clientX, e.clientY));
      } else unpin();
    });
    svg.addEventListener('dblclick', (e) => { e.preventDefault(); zoomBy(2, toMap(e.clientX, e.clientY)); });
    // Trackpad pinch (sent as ctrl + wheel) zooms; a plain wheel still scrolls the page.
    svg.addEventListener('wheel', (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY / 100), toMap(e.clientX, e.clientY), true);
    }, { passive: false });
    svg.addEventListener('keydown', (e) => {
      const t = e.target;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (t.classList.contains('wm-s')) pinStop(+t.dataset.s);
        else if (t.classList.contains('wm-c')) pinCountry(+t.dataset.i);
      }
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { unpin(); goTo(VB); } });
    btn('in').onclick = () => zoomBy(2);
    btn('out').onclick = () => zoomBy(0.5);
    btn('reset').onclick = () => { unpin(); goTo(VB); };
    let rz;
    addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(apply, 100); });
    apply();
  }

  // ---------- timeline: one lane each, bars span both lanes when we're together ----------
  function timeline(trip, stops, todayISO, mode) {
    const home = trip.home;
    const el = $('tl'), scroller = $('tl-scroll');
    const y0 = home.leaves.slice(0, 4);
    const from = `${home.leaves.slice(0, 7)}-01`;
    const backM = +home.back.slice(5, 7);
    const to = home.back.slice(8, 10) === '01' ? home.back.replace(/-01$/, '-15') : `${y0}-${pad2(backM + 1)}-01`;
    const total = daysBetween(from, to);
    const W = Math.max(scroller.clientWidth, 900);
    const X = (iso) => (daysBetween(from, iso) / total) * W;
    const LANE = 38, GAP = 8, TOP = 26, H2 = LANE * 2 + GAP;

    // Bars: back-to-back stops with the same timeline name and the same people become one bar.
    const bars = [], last = {};
    for (const s of stops) {
      const lane = s.who ? s.who.join('+') : 'both';
      const name = s.tl || s.name;
      const prev = last[lane];
      if (prev && prev.name === name && prev.end === s.start) {
        prev.end = s.end;
        prev.stops.push(s);
      } else {
        const bar = { lane, name, start: s.start, end: s.end, stops: [s] };
        bars.push(bar);
        last[lane] = bar;
      }
    }
    let html = '';
    // month grid
    for (let m = +from.slice(5, 7); ; m++) {
      const iso = `${y0}-${pad2(m)}-01`;
      if (iso >= to || m > 12) break;
      const x = X(iso);
      html += `<span class="tl-m" style="left:${x.toFixed(1)}px"><span>${MON[m - 1]}</span></span>`;
    }
    const below = [];
    for (const b of bars) {
      // Very short stays (a layover day) get a minimum width, borrowed from the stop before, so a short label fits inside.
      const raw = X(b.end) - X(b.start) - 2, w = Math.max(raw, b.name.length <= 3 ? 14 : 4), x = X(b.start) - (w - Math.max(raw, 4));
      const state = b.stops.some((s) => s.state === 'now') ? 'now' : b.stops.every((s) => s.state === 'done') ? 'done' : '';
      const status = b.stops[0].status;
      const top = b.lane === 'both' ? TOP : b.lane.startsWith('andrew') ? TOP : TOP + LANE + GAP;
      const h = b.lane === 'both' ? H2 : LANE;
      const fits = b.name.length * 8.2 + 14 <= w;
      const when = b.stops[0].when && b.stops.length === 1 ? b.stops[0].when : span(b.start, b.end);
      // Too narrow for the name across: write it up the bar in smaller type instead.
      const vert = !fits && w >= 10 && b.name.length * 6.6 + 10 <= h;
      const inner = fits ? `<span>${esc(b.name.toUpperCase())}</span>` : vert ? `<span class="v">${esc(b.name.toUpperCase())}</span>` : '';
      html += `<div class="tl-bar ${status} ${state}${vert ? ' vert' : ''}" style="left:${(x + 1).toFixed(1)}px;top:${top}px;width:${w.toFixed(1)}px;height:${h}px" title="${esc(`${b.name} · ${when}`)}">${inner}</div>`;
      if (!fits && !vert) below.push({ x: x + 1, name: b.name.toUpperCase(), cls: `${status} ${state}` });
    }
    // labels that don't fit go under the bars, stepping down a row when they'd overlap
    const rows = [];
    for (const l of below) {
      const wpx = l.name.length * 7 + 12;
      let r = rows.findIndex((end) => end <= l.x);
      if (r < 0) { r = rows.length; rows.push(0); }
      rows[r] = l.x + wpx;
      html += `<span class="tl-lbl ${l.cls}" style="left:${l.x.toFixed(1)}px;top:${TOP + H2 + 8 + r * 18}px">${esc(l.name)}</span>`;
    }
    const mid = TOP + H2 / 2;
    html += `<span class="tl-pin" style="left:${X(home.leaves).toFixed(1)}px;top:${mid}px"></span>`;
    html += `<span class="tl-pin home${mode === 'home' ? ' now' : ''}" style="left:${X(home.back).toFixed(1)}px;top:${mid}px"><span>HOME</span></span>`;
    const height = TOP + H2 + 8 + rows.length * 18 + 30;
    if (todayISO >= from && todayISO < to) {
      const tx = X(todayISO) + (X(`${y0}-01-02`) - X(`${y0}-01-01`)) / 2;
      html += `<span class="tl-today" style="left:${tx.toFixed(1)}px;top:${TOP - 4}px;height:${height - TOP - 8}px"><span>TODAY</span></span>`;
    }
    el.style.width = `${W}px`;
    el.style.height = `${height + 6}px`;
    el.innerHTML = html;
    const tx = X(todayISO);
    if (W > scroller.clientWidth && tx > 0 && tx < W) scroller.scrollLeft = Math.max(0, tx - scroller.clientWidth / 3);
  }

  // ---------- departures board ----------
  function board(trip, stops, mode) {
    const people = trip.people || {};
    const rows = stops.map((s) => {
      const who = s.who ? ` <small>${esc(s.who.map((w) => (people[w] || w).toUpperCase()).join(' & '))}</small>` : '';
      return `<li class="${s.state === 'done' ? 'past' : s.state === 'now' ? 'cur' : ''}"><span class="flap">${esc(whenText(s))}</span><span class="flap w">${esc(s.name.toUpperCase())}${who}</span><span>${esc(s.country)}</span></li>`;
    });
    const h = trip.home;
    rows.push(`<li class="${mode === 'home' ? 'cur' : ''}"><span class="flap">${esc(md(h.back))}</span><span class="flap w">${esc(h.name.toUpperCase())}</span><span>${esc(h.country)}</span></li>`);
    // The last two stops and the next dozen; the button shows the rest.
    const firstOpen = stops.findIndex((s) => s.state !== 'done');
    const lo = firstOpen < 0 ? Math.max(0, stops.length - 2) : Math.max(0, firstOpen - 2);
    const hi = mode === 'home' ? rows.length : Math.min(rows.length, lo + 14);
    const list = $('board-rows'), more = $('board-more');
    const draw = (all) => {
      list.innerHTML = (all ? rows : rows.slice(lo, hi)).join('');
      more.hidden = all || (lo === 0 && hi >= rows.length);
    };
    more.textContent = `SHOW ALL ${stops.length} STOPS`;
    more.onclick = () => draw(true);
    draw(false);
  }

  // ---------- the whole page ----------
  function render(trip, maps, outlines) {
    const t = instant();
    const home = trip.home;
    const people = trip.people || {};
    const stops = trip.stops.map((s) => {
      const today = localISO(t, s.tz);
      return { ...s, today, state: today >= s.end ? 'done' : today >= s.start ? 'now' : 'future' };
    });
    const first = stops[0];
    const homeToday = localISO(t, home.tz);
    const current = stops.filter((s) => s.state === 'now');
    const next = stops.find((s) => s.state === 'future' && !s.who) || stops.find((s) => s.state === 'future') || null;
    const prev = stops.filter((s) => s.state === 'done').pop() || null;
    const apart = current.length > 0 && current.some((s) => s.who);
    const mode = homeToday < home.leaves ? 'pre' : homeToday >= home.back ? 'home' : apart ? 'apart' : current.length ? 'at' : 'gap';
    const cur = current[current.length - 1] || null;

    // A check-in in trip.json overrides the schedule for four days.
    let checkin = null;
    if (trip.checkin && trip.checkin.at && trip.checkin.place) {
      const age = t - new Date(trip.checkin.at);
      if (age >= 0 && age < 4 * DAY) checkin = { ...trip.checkin, age, tz: trip.checkin.tz || (cur || prev || first).tz };
    }

    const world = maps.world;
    const worldOpts = {
      width: 1.8, r: 3.2, dotDash: '0.5 4.5', flightDash: '4 4',
      label: `World map of the route: New York, ${stops.filter(hasXY).map((s) => s.name).join(', ')}, then home`,
    };
    // The Map tab (/map/) has only the route map and its tiles, not the board.
    if (!$('now')) {
      const heres = checkin ? [{ name: checkin.place, tz: checkin.tz }] : mode === 'apart' || mode === 'at' ? current : [];
      const clocks = () => {
        const tt = instant();
        const items = heres.filter((h) => h.tz !== home.tz).map((h) => [h.name, h.tz]);
        items.push([home.name, home.tz]);
        $('clocks').innerHTML = items.map(([n, tz]) => `<span>${esc(n.toUpperCase())} <b>${clock(tt, tz)}</b></span>`).join('');
      };
      clocks();
      if (!forcedDate) setInterval(clocks, 1000);
      if (outlines) {
        drawWorld($('world-map'), world, worldDrawing(world, trip, stops, mode, checkin), worldOpts, routeFacts(world, stops, outlines), outlines, people);
        stats(trip, stops, mode, outlines);
      } else drawMap($('world-map'), world, worldDrawing(world, trip, stops, mode, checkin), worldOpts);
      if (forcedDate && $('map-cap')) $('map-cap').innerHTML = `Preview of ${md(forcedDate)}, ${forcedDate.slice(0, 4)} · <a href="/map/">back to today</a>`;
      return;
    }

    // Now card
    const dayN = (iso) => pad2(daysBetween(home.leaves, iso) + 1);
    const nextTile = next ? `${next.name.toUpperCase()} · ${next.when ? next.when.toUpperCase() : tileDay(next.start)}` : `${home.name.toUpperCase()} · ${tileDay(home.back)}`;
    const sched = 'Going by our schedule · town-level only, never an exact location';
    let label, place = '', sub = '', tiles, note, duo = '';
    if (checkin) {
      label = 'Now';
      place = checkin.place.toUpperCase();
      sub = checkin.area || '';
      tiles = [['Day', dayN(localISO(t, checkin.tz))], ['Local time', { tz: checkin.tz }], ['Next', nextTile, true]];
      note = `Last check-in ${ago(checkin.age)} · town-level only, never an exact location`;
    } else if (mode === 'pre') {
      label = 'Next up';
      place = home.name.toUpperCase();
      const firstTogether = stops.find((s) => !s.who) || first;
      const solo = stops.find((s) => s.who && !(s.lat === home.lat && s.lon === home.lon));
      sub = solo && solo.start < firstTogether.start
        ? `Still home. ${solo.who.map((w) => people[w] || w).join(' & ')} heads to ${solo.name} on ${longDay(solo.start)}; together we land in ${firstTogether.name} on ${longDay(firstTogether.start)}.`
        : `Still home. We fly out ${longDay(home.leaves)} and land in ${first.name} on ${longDay(first.start)}.`;
      tiles = [['Days to go', String(daysBetween(homeToday, home.leaves))], ['Local time', { tz: home.tz }], ['First stop', `${(solo || first).name.toUpperCase()} · ${tileDay((solo || first).start)}`, true]];
      note = 'The timeline and board below are the plan';
    } else if (mode === 'apart') {
      const back = stops.find((s) => !s.who && s.start >= cur.start && s.state === 'future');
      label = back ? `Now · apart until ${md(back.start)}` : 'Now · apart';
      duo = TRAVELERS.map((w) => {
        const s = current.find((x) => !x.who || x.who.includes(w));
        if (!s) return '';
        return `<div class="who"><p class="cap">${esc(people[w] || w)}</p><h2 class="m board-h" data-flap="${esc(s.name.toUpperCase())}"></h2><p class="sub">${esc(s.area)} · <span data-hm="${esc(s.tz)}">${clock(t, s.tz)}</span> local</p></div>`;
      }).join('');
      tiles = [['Day', dayN(homeToday)], ['New York time', { tz: home.tz }], back ? ['Back together', `${back.name.toUpperCase()} · ${tileDay(back.start)}`, true] : ['Next', nextTile, true]];
      note = sched;
    } else if (mode === 'at') {
      const unsure = cur.status === 'open' ? ' · not booked yet' : cur.status === 'penciled' ? ' · penciled in' : '';
      label = 'Now';
      place = cur.name.toUpperCase();
      sub = `${cur.area} · here since ${longDay(cur.start)}${unsure}`;
      tiles = [['Day', dayN(cur.today)], ['Local time', { tz: cur.tz }], ['Next', nextTile, true]];
      note = sched;
    } else if (mode === 'gap') {
      label = 'Between stops';
      place = 'ON THE MOVE';
      sub = prev ? `Last stop: ${prev.name}. Next: ${next.name}, ${next.when || longDay(next.start)}.` : `Flying out of ${home.name}. First stop: ${first.name}, ${longDay(first.start)}.`;
      tiles = [['Day', dayN(homeToday)], ['New York time', { tz: home.tz }], ['Next', nextTile, true]];
      note = sched;
    } else {
      label = 'Back home';
      place = home.name.toUpperCase();
      sub = `Home since ${longDay(home.back)}. Thanks for following along.`;
      tiles = [['Days away', String(daysBetween(home.leaves, home.back))], ['Stops', String(stops.length)], ['Local time', { tz: home.tz }]];
      note = 'The journal stays up';
    }
    $('now-label').textContent = label;
    $('now-one').hidden = !!duo;
    $('now-duo').hidden = !duo;
    $('now-duo').innerHTML = duo;
    flap($('now-place'), place);
    for (const h of $('now-duo').querySelectorAll('[data-flap]')) flap(h, h.dataset.flap);
    $('intro-h').textContent = `${trip.travelers} ${mode === 'pre' ? 'are starting their sabbatical soon.' : mode === 'home' ? 'are back home.' : `are away until ${new Date(utc(home.back)).toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })}.`}`;
    $('now-sub').textContent = sub;
    $('now-tiles').innerHTML = tiles.map(([k, v, wide]) => `<div class="flap${wide ? ' wide' : ''}"><dt class="cap">${esc(k)}</dt><dd${typeof v === 'object' ? ` data-tz="${esc(v.tz)}"` : ''}>${typeof v === 'object' ? `${clock(t, v.tz)} ${wday(t, v.tz)}` : esc(v)}</dd></div>`).join('');
    $('now-note').textContent = note;

    // Clocks in the header
    const heres = checkin ? [{ name: checkin.place, tz: checkin.tz }] : mode === 'apart' || mode === 'at' ? current : [];
    const clocks = () => {
      const tt = instant();
      const items = heres.filter((h) => h.tz !== home.tz).map((h) => [h.name, h.tz]);
      items.push([home.name, home.tz]);
      $('clocks').innerHTML = items.map(([n, tz]) => `<span>${esc(n.toUpperCase())} <b>${clock(tt, tz)}</b></span>`).join('');
    };
    // Every clock on the page ticks on its own, without a reload.
    const tick = () => {
      clocks();
      const tt = instant();
      for (const el of document.querySelectorAll('[data-tz]')) el.textContent = `${clock(tt, el.dataset.tz)} ${wday(tt, el.dataset.tz)}`;
      for (const el of document.querySelectorAll('[data-hm]')) el.textContent = clock(tt, el.dataset.hm);
    };
    tick();
    if (!forcedDate) setInterval(tick, 1000);
    if (forcedDate) $('intro-cap').innerHTML = `Preview of ${md(forcedDate)}, ${forcedDate.slice(0, 4)} · <a href="/">back to today</a>`;

    // Timeline
    const drawTimeline = () => timeline(trip, stops, homeToday, mode);
    drawTimeline();
    let rt;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(drawTimeline, 150); });

    // Leg map (left) and world map (bottom)
    const legId = mode === 'apart' ? cur.leg : mode === 'at' ? cur.leg : mode === 'gap' ? next.leg : mode === 'pre' ? first.leg : null;
    const leg = (legId && trip.legs[legId]) || {};
    const legStops = stops.filter((s) => s.leg === legId);
    const legMap = leg.map && maps[leg.map];
    if (legMap) {
      const which = mode === 'pre' ? 'First leg' : mode === 'gap' && (!prev || prev.leg !== legId) ? 'Next leg' : 'Current leg';
      $('leg-h').textContent = leg.title || `${which} · ${leg.name}`;
      $('leg-dates').textContent = span(legStops[0].start, legStops[legStops.length - 1].end);
      drawMap($('leg-map'), legMap, legDrawing(legMap, trip, stops, legId, checkin, people), {
        width: 3, r: 6, dotDash: '0.5 9', flightDash: '6 7',
        label: `Map of ${leg.name} with ${legStops.map((s) => s.name).join(', ')}`,
      });
    } else {
      // No close-up map for this stretch: drop the leg panel and let the full-width route map carry it.
      document.querySelector('.col-l').hidden = true;
    }
    if (outlines) {
      drawWorld($('world-map'), world, worldDrawing(world, trip, stops, mode, checkin), worldOpts, routeFacts(world, stops, outlines), outlines, people);
      stats(trip, stops, mode, outlines);
    } else drawMap($('world-map'), world, worldDrawing(world, trip, stops, mode, checkin), worldOpts);

    board(trip, stops, mode);
  }

  Promise.all([
    // The itinerary is built into the page (from _data/trip.json), so it's encrypted along with it.
    Promise.resolve().then(() => JSON.parse($('trip-data').textContent)),
    fetch('/assets/maps/maps.json', { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(`maps.json ${r.status}`); return r.json(); }),
  ])
    // Country outlines make the route map interactive; if they don't load, the plain map still draws.
    .then(([trip, maps]) => (maps.world.countries
      ? fetch(`/assets/maps/${maps.world.countries}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      : Promise.resolve(null)).then((outlines) => render(trip, maps, outlines)))
    .catch((err) => {
      console.error(err);
      $('now-label').textContent = 'Offline';
      flap($('now-place'), 'SEE YOU SOON');
      $('now-sub').innerHTML = 'The itinerary didn\'t load. Email <a href="mailto:andrew@brownbone.com">andrew@brownbone.com</a> and we\'ll tell you where we are.';
    });
})();
