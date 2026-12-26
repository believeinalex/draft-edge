(function () {
  const CATS = [['fgPct', 'FG%'], ['ftPct', 'FT%'], ['tpm', '3PM'], ['pts', 'PTS'], ['treb', 'REB'], ['ast', 'AST'], ['stl', 'STL'], ['blk', 'BLK']];
  const CL = Object.fromEntries(CATS);
  const pd = d3.utcParse('%Y-%m-%d');
  const fd = d3.utcFormat('%b %-d');
  const MUTED = 'var(--cds-chart-muted)';
  const GRID = 'var(--cds-chart-grid)';
  const AXIS = 'var(--cds-chart-axis)';
  const NEG = '#d4622b';
  const POS = '#2b7fc4';
  const DEFAULTS = { team: 'Shut Up and Jam Gaiden', compare: 'Finn will turn Bert into bacon', period: '2026-11-17', metric: 'topThird', view: 'rank', cohort: 'years' };

  const rows = (id) => {
    const g = dash.data(id);
    return g.status === 'ok' && Array.isArray(g.data) && g.data.length ? g.data : null;
  };
  const P = () => {
    const p = dash.params() || {};
    return { team: p.team || DEFAULTS.team, compare: p.compare == null ? DEFAULTS.compare : p.compare, period: p.period || DEFAULTS.period, metric: p.metric || DEFAULTS.metric, view: p.view || DEFAULTS.view, cohort: p.cohort || DEFAULTS.cohort };
  };
  const col = (i) => (dash.colors && dash.colors.length ? dash.colors[i % dash.colors.length] : '#2b7fc4');
  const trunc = (s, n) => { const a = Array.from(s); return a.length > n ? a.slice(0, Math.max(1, n - 1)).join('') + '…' : s; };
  const ord = (n) => { const r = Math.round(n); const s = ['th', 'st', 'nd', 'rd']; const v = r % 100; return r + (s[(v - 20) % 10] || s[v] || s[0]); };
  const num = (v, d = 1) => (v == null ? '–' : (Math.round(v * 10 ** d) / 10 ** d).toString());
  const sgn = (v, d = 1) => (v == null ? '–' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(Math.round(v * 10 ** d) / 10 ** d));
  const pct = (v) => Math.round(v * 100) + '%';
  const latestOf = (rs) => { const d = d3.max(rs, (r) => r.date); return rs.filter((r) => r.date === d); };
  const placeholder = (el) => { el.classList.remove('cv-frame'); el.textContent = '—'; };
  const teamColor = (t, p) => (t === p.team ? col(0) : t && t === p.compare ? col(1) : MUTED);
  const isHi = (t, p) => t === p.team || (t && t === p.compare);
  const valFmt = (c, v) => (v == null ? '–' : c === 'fgPct' || c === 'ftPct' ? (v * 100).toFixed(1) + '%' : String(Math.round(v)));

  // Touch: a tap shows the tooltip and keeps it up (no hover to end it); dragging sideways scrubs line
  // charts; tapping elsewhere dismisses it. Every chart's handlers listen for pointermove/pointerleave,
  // so a tap is replayed as a pointermove and the touch's own pointerleave (fired on lift) is swallowed.
  let touchTip = null; // { el, target } of the tooltip a tap left open
  function clearTouchTip() {
    const t = touchTip; touchTip = null;
    if (t && t.target.isConnected) t.target.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
  }
  document.addEventListener('pointerdown', (e) => { if (touchTip && !touchTip.el.contains(e.target)) clearTouchTip(); }, true);
  function frame(el) {
    el.classList.add('cv-frame');
    el.replaceChildren();
    const tip = document.createElement('div');
    tip.className = 'cv-tip';
    tip.hidden = true;
    el.appendChild(tip);
    if (!el.dataset.touchTips) {
      el.dataset.touchTips = '1';
      el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'touch') e.stopPropagation(); }, true);
      el.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        if (touchTip && touchTip.target !== e.target) clearTouchTip();
        touchTip = { el, target: e.target };
        e.target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: e.clientX, clientY: e.clientY, pointerType: 'touch' }));
      });
    }
    return {
      show(lines, ev) {
        tip.replaceChildren(...lines.map((l, i) => { const d = document.createElement('div'); if (i === 0) d.className = 'cv-tip-h'; d.textContent = l; return d; }));
        tip.hidden = false;
        const r = el.getBoundingClientRect();
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        let x, y;
        if (ev.pointerType === 'touch') {
          // Above the finger, centred on it, so the finger doesn't cover it.
          x = Math.min(Math.max(0, ev.clientX - r.left - tw / 2), Math.max(0, el.clientWidth - tw));
          y = ev.clientY - r.top - th - 28;
          if (y < 0) y = ev.clientY - r.top + 28;
        } else {
          x = ev.clientX - r.left + 14; y = ev.clientY - r.top + 14;
          if (x + tw > el.clientWidth) x = Math.max(0, ev.clientX - r.left - tw - 14);
          if (y + th > el.clientHeight) y = Math.max(0, ev.clientY - r.top - th - 14);
        }
        tip.style.left = x + 'px';
        tip.style.top = y + 'px';
      },
      hide() { tip.hidden = true; },
    };
  }
  const mkSvg = (el, w, h, aria) => d3.select(el).insert('svg', '.cv-tip').attr('viewBox', `0 0 ${w} ${h}`).attr('width', w).attr('height', h).attr('role', 'img').attr('aria-label', aria);
  function legend(el, items) {
    const d = document.createElement('div');
    d.className = 'cv-legend';
    items.forEach((it) => {
      const s = document.createElement('span');
      const sw = document.createElement('i');
      sw.className = 'cv-sw' + (it.dash ? ' dash' : '');
      sw.style.background = it.dash ? 'transparent' : it.color;
      if (it.dash) sw.style.borderColor = it.color;
      s.append(sw, document.createTextNode(' ' + it.label));
      d.appendChild(s);
    });
    el.insertBefore(d, el.firstChild);
  }
  const teamLegend = (el, p, extra) => legend(el, [{ color: col(0), label: p.team }].concat(p.compare ? [{ color: col(1), label: p.compare }] : [], [{ color: MUTED, label: 'Other teams' }], extra || []));
  const thin = (dates, x) => { const out = []; let last = -1e9; dates.forEach((d) => { if (x(d) - last >= 56) { out.push(d); last = x(d); } }); return out; };
  function tradeMarkers(p) {
    const T = rows('trades');
    if (!T) return [];
    return T.filter((t) => t.team === p.team || (p.compare && t.team === p.compare)).map((t) => ({ date: pd(t.date), label: t.team + ' trade: got ' + t.received }));
  }
  function drawMarkers(g, x, ms, y0, y1) {
    const dom = x.domain();
    ms.filter((m) => m.date >= dom[0] && m.date <= dom[1]).forEach((m) => {
      g.append('line').attr('x1', x(m.date)).attr('x2', x(m.date)).attr('y1', y0).attr('y2', y1).attr('stroke', AXIS).attr('stroke-dasharray', '3 3').style('pointer-events', 'none');
    });
  }
  const nearTrade = (ms, x, px) => ms.find((m) => Math.abs(x(m.date) - px) < 6);

  // ---------- selects
  const optionsFor = (sel, list, value) => { sel.replaceChildren(...list.map(([v, t]) => new Option(t, v))); sel.value = value; };
  function teamList() {
    const S = rows('standings');
    if (!S) return null;
    return latestOf(S).sort((a, b) => b.rotoTotal - a.rotoTotal).map((r) => [r.team, r.team]);
  }
  dash.draw('team', (sel) => {
    const l = teamList(); if (!l) return;
    optionsFor(sel, l, P().team);
    sel.onchange = () => dash.setParams({ team: sel.value });
  });
  dash.draw('compare', (sel) => {
    const l = teamList(); if (!l) return;
    optionsFor(sel, [['', 'None']].concat(l), P().compare);
    sel.onchange = () => dash.setParams({ compare: sel.value });
  });
  dash.draw('period', (sel) => {
    const R = rows('periods'); if (!R) return;
    const seen = new Map();
    R.forEach((r) => { if (!seen.has(r.periodEnd)) seen.set(r.periodEnd, r.periodStart); });
    const list = [...seen.entries()].map(([end, st]) => [end, (st === 'start' ? 'Season start' : fd(pd(st))) + ' → ' + fd(pd(end))]);
    optionsFor(sel, list.reverse(), P().period);
    sel.onchange = () => dash.setParams({ period: sel.value });
  });
  dash.draw('metric', (sel) => {
    optionsFor(sel, [['topThird', 'Top five finish'], ['top3', 'Top three finish'], ['first', 'First place']], P().metric);
    sel.onchange = () => dash.setParams({ metric: sel.value });
  });

  dash.draw('cohort', (sel) => {
    optionsFor(sel, [['years', 'Year in the NBA'], ['age', 'Age']], P().cohort);
    sel.onchange = () => dash.setParams({ cohort: sel.value });
  });

  dash.draw('view', (sel) => {
    optionsFor(sel, [['rank', 'Rank'], ['raw', 'Raw total']], P().view);
    sel.onchange = () => dash.setParams({ view: sel.value });
  });

  // ---------- headline
  dash.draw('headline', (el) => {
    const S = rows('standings'); if (!S) { el.textContent = '—'; return; }
    const p = P();
    const last = latestOf(S).find((r) => r.team === p.team);
    if (!last) { el.textContent = '—'; return; }
    const dates = [...new Set(S.map((r) => r.date))].sort();
    const ref = dates.filter((d) => d <= '2026-11-12').pop() || dates[0];
    const before = S.find((r) => r.date === ref && r.team === p.team);
    const best = CATS.map(([c, l]) => [l, last['rp_' + c]]).sort((a, b) => b[1] - a[1]);
    const O = rows('odds');
    const od = O ? latestOf(O).find((r) => r.team === p.team) : null;
    let t = `${p.team} is ${ord(last.rotoRank)} in roto with ${num(last.rotoTotal)} points`;
    if (before && ref !== last.date) t += ` (${sgn(last.rotoTotal - before.rotoTotal)} since ${fd(pd(ref))})`;
    t += `. Best category: ${best[0][0]} (${num(best[0][1])} pts). Weakest: ${best[best.length - 1][0]} (${num(best[best.length - 1][1])} pts).`;
    if (od) t += ` Season sim: ${pct(od.topThird)} top five, ${pct(od.first)} to finish first.`;
    el.textContent = t;
  });

  // ---------- heatmap (velocity, consistency, vs projection)
  function heatmap(el, spec) {
    const f = frame(el);
    const p = P();
    const w = Math.max(300, el.clientWidth), lab = Math.min(150, Math.round(w * 0.3)), ext = spec.extra ? 44 : 0, rowH = 24, hd = 26;
    const cw = (w - lab - ext) / 8, h = hd + spec.teams.length * rowH + 4;
    const svg = mkSvg(el, w, h, spec.aria);
    CATS.forEach(([, l], i) => svg.append('text').attr('x', lab + cw * (i + 0.5)).attr('y', 16).attr('text-anchor', 'middle').attr('class', 'cv-h').text(l));
    if (spec.extra) svg.append('text').attr('x', w - ext / 2).attr('y', 16).attr('text-anchor', 'middle').attr('class', 'cv-h').text(spec.extraHead);
    spec.teams.forEach((t, r) => {
      const y0 = hd + r * rowH;
      svg.append('text').attr('x', lab - 8).attr('y', y0 + 15).attr('text-anchor', 'end').attr('class', isHi(t, p) ? 'cv-lab hi' : 'cv-lab').text(trunc(t, Math.floor(lab / 6.4)));
      CATS.forEach(([c], i) => {
        const v = spec.val(t, c);
        const g = svg.append('g');
        const rect = g.append('rect').attr('x', lab + i * cw + 1).attr('y', y0).attr('width', Math.max(2, cw - 2)).attr('height', rowH - 2).attr('rx', 3);
        if (!v || v.z == null) {
          rect.attr('fill', 'none').attr('stroke', GRID);
          g.append('text').attr('x', lab + cw * (i + 0.5)).attr('y', y0 + 15).attr('text-anchor', 'middle').attr('class', 'cv-cell').text('–');
        } else {
          const o = spec.seq ? 0.1 + 0.6 * Math.min(1, v.z / spec.seqMax) : 0.1 + 0.6 * Math.min(Math.abs(v.z), 2) / 2;
          rect.attr('fill', spec.seq ? POS : v.z >= 0 ? POS : NEG).attr('fill-opacity', o);
          g.append('text').attr('x', lab + cw * (i + 0.5)).attr('y', y0 + 15).attr('text-anchor', 'middle').attr('class', 'cv-cell').text(v.text);
        }
        g.on('pointermove', (ev) => f.show(v && v.lines ? v.lines : [t, CL[c], 'no data'], ev)).on('pointerleave', f.hide);
      });
      if (spec.extra) svg.append('text').attr('x', w - ext / 2).attr('y', y0 + 15).attr('text-anchor', 'middle').attr('class', 'cv-cell').text(spec.extra(t));
      if (isHi(t, p)) svg.append('rect').attr('x', 0.5).attr('y', y0 - 1).attr('width', w - 1).attr('height', rowH).attr('rx', 4).attr('fill', 'none').attr('stroke', teamColor(t, p)).attr('stroke-width', 1.5).style('pointer-events', 'none');
    });
  }

  dash.draw('velocity', (el) => {
    const R = rows('periods'); if (!R) return placeholder(el);
    const p = P();
    let end = p.period; if (!R.some((r) => r.periodEnd === end)) end = d3.max(R, (r) => r.periodEnd);
    const rs = R.filter((r) => r.periodEnd === end).sort((a, b) => b.rotoEnd - a.rotoEnd);
    const by = new Map(rs.map((r) => [r.team, r]));
    heatmap(el, {
      aria: 'Heatmap of each team\'s category production in the selected period, in standard deviations above or below the league average',
      teams: rs.map((r) => r.team), extraHead: 'Δ pts',
      extra: (t) => { const r = by.get(t); return r.rotoStart == null ? '' : sgn(r.rotoEnd - r.rotoStart); },
      val: (t, c) => {
        const r = by.get(t); const z = r['z_' + c]; if (z == null) return null;
        const raw = r['v_' + c];
        const rawTxt = c === 'fgPct' || c === 'ftPct' ? sgn(raw * 100, 2) + ' pts of average' : num(raw, 2) + ' per team-game';
        return { z, text: sgn(z), lines: [t + ' · ' + CL[c], (r.periodStart === 'start' ? 'Season start' : fd(pd(r.periodStart))) + ' → ' + fd(pd(r.periodEnd)) + ' · ' + r.dgp + ' games', rawTxt, sgn(z) + ' standard deviations vs league'] };
      },
    });
  });

  dash.draw('consistency', (el) => {
    const R = rows('periods'); if (!R) return placeholder(el);
    const teams = [...new Set(R.map((r) => r.team))];
    const stat = new Map();
    teams.forEach((t) => {
      const o = {};
      CATS.forEach(([c]) => { const zs = R.filter((r) => r.team === t && r['z_' + c] != null).map((r) => r['z_' + c]); o[c] = zs.length >= 3 ? { sd: d3.deviation(zs), n: zs.length, zs } : null; });
      stat.set(t, o);
    });
    const meanSd = (t) => d3.mean(CATS.map(([c]) => stat.get(t)[c]).filter(Boolean), (s) => s.sd) || 0;
    const mx = d3.max(teams, (t) => d3.max(CATS.map(([c]) => stat.get(t)[c]).filter(Boolean), (s) => s.sd)) || 1;
    heatmap(el, {
      aria: 'Heatmap of how much each team\'s weekly category production varies; darker means streakier', seq: true, seqMax: mx,
      teams: teams.sort((a, b) => meanSd(a) - meanSd(b)), extraHead: 'Avg', extra: (t) => num(meanSd(t), 2),
      val: (t, c) => { const s = stat.get(t)[c]; if (!s) return null; return { z: s.sd, text: num(s.sd, 1), lines: [t + ' · ' + CL[c], 'Spread of period scores: ' + num(s.sd, 2), 'Across ' + s.n + ' periods: ' + s.zs.map((z) => sgn(z)).join(', ')] }; },
    });
  });

  dash.draw('vsproj', (el) => {
    const D = rows('projection'); if (!D) return placeholder(el);
    const teams = [...new Set(D.map((r) => r.team))];
    const tot = {}; CATS.forEach(([c]) => { tot[c] = { p: d3.sum(D.filter((r) => r.cat === c), (r) => r.projected), a: d3.sum(D.filter((r) => r.cat === c), (r) => r.actual) }; });
    const resid = {};
    D.forEach((r) => {
      const isPct = r.cat === 'fgPct' || r.cat === 'ftPct';
      resid[r.team + '|' + r.cat] = isPct ? r.actual - r.projected : (r.actual / tot[r.cat].a) / (r.projected / tot[r.cat].p) - 1;
    });
    const sdc = {}; CATS.forEach(([c]) => { sdc[c] = d3.deviation(teams.map((t) => resid[t + '|' + c])) || 1; });
    const score = (t) => d3.sum(CATS, ([c]) => resid[t + '|' + c] / sdc[c]);
    const rec = (t, c) => D.find((r) => r.team === t && r.cat === c);
    heatmap(el, {
      aria: 'Heatmap of each team\'s category production relative to its draft-day projection',
      teams: teams.sort((a, b) => score(b) - score(a)), extraHead: 'Sum', extra: (t) => sgn(score(t)),
      val: (t, c) => {
        const r = rec(t, c); if (!r) return null; const x = resid[t + '|' + c]; const isPct = c === 'fgPct' || c === 'ftPct';
        return { z: x / sdc[c], text: isPct ? sgn(x * 100, 1) : sgn(x * 100, 0) + '%', lines: [t + ' · ' + CL[c], 'Projected full season: ' + valFmt(c, r.projected), 'Actual so far: ' + valFmt(c, r.actual), isPct ? 'Percentage points vs projection' : 'Share of league total vs projected share'] };
      },
    });
  });

  // ---------- generic line chart
  function lineChart(el, spec) {
    const f = frame(el); const p = P();
    const w = Math.max(280, el.clientWidth), h = spec.h || 300, m = { l: 44, r: 16, t: 12, b: 28 };
    const svg = mkSvg(el, w, h, spec.aria);
    const xs = spec.series.flatMap((s) => s.pts.map((q) => q[0]));
    const x = d3.scaleUtc().domain(d3.extent(xs)).range([m.l, w - m.r]);
    const y = d3.scaleLinear().domain(spec.y).nice().range([h - m.b, m.t]);
    y.ticks(5).forEach((v) => {
      svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID);
      svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(spec.yFmt(v));
    });
    const dates = [...new Set(xs.map((d) => +d))].sort((a, b) => a - b).map((d) => new Date(d));
    thin(dates, x).forEach((d) => svg.append('text').attr('x', x(d)).attr('y', h - 8).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(fd(d)));
    const g = svg.append('g');
    drawMarkers(g, x, spec.markers || [], m.t, h - m.b);
    const line = d3.line().x((q) => x(q[0])).y((q) => y(q[1])).defined((q) => q[1] != null);
    [...spec.series].sort((a, b) => a.order - b.order).forEach((s) => {
      g.append('path').datum(s.pts).attr('d', line).attr('fill', 'none').attr('stroke', s.color).attr('stroke-width', s.hi ? 2.5 : 1.2).attr('stroke-opacity', s.hi ? 1 : 0.55).attr('stroke-linejoin', 'round');
      const last = s.pts[s.pts.length - 1];
      if (s.hi && last) g.append('circle').attr('cx', x(last[0])).attr('cy', y(last[1])).attr('r', 4).attr('fill', s.color).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2);
    });
    const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('opacity', 0);
    const dots = svg.append('g');
    svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', w - m.l - m.r).attr('height', h).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const dt = dates.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a));
        cross.attr('x1', x(dt)).attr('x2', x(dt)).attr('opacity', 1);
        const hi = spec.series.filter((s) => s.hi);
        dots.selectAll('circle').remove();
        const lines = [fd(dt)];
        hi.forEach((s) => { const q = s.pts.find((z) => +z[0] === +dt); if (q && q[1] != null) { dots.append('circle').attr('cx', x(dt)).attr('cy', y(q[1])).attr('r', 4).attr('fill', s.color).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2); lines.push(s.label + ': ' + spec.yFmt(q[1])); } });
        const all = spec.series.map((s) => { const q = s.pts.find((z) => +z[0] === +dt); return q && q[1] != null ? [s.label, q[1]] : null; }).filter(Boolean).sort((a, b) => b[1] - a[1]);
        if (all.length) lines.push('League leader: ' + all[0][0] + ' ' + spec.yFmt(all[0][1]));
        const tr = nearTrade(spec.markers || [], x, px); if (tr) lines.push(tr.label);
        f.show(lines, ev);
      })
      .on('pointerleave', () => { cross.attr('opacity', 0); dots.selectAll('circle').remove(); f.hide(); });
    teamLegend(el, p, (spec.markers || []).length ? [{ color: AXIS, label: 'Trade involving a highlighted team', dash: true }] : []);
  }
  const seriesFrom = (R, keyFn, valFn, p) => {
    const teams = [...new Set(R.map((r) => r.team))];
    return teams.map((t) => ({ label: t, color: teamColor(t, p), hi: isHi(t, p), order: isHi(t, p) ? (t === p.team ? 3 : 2) : 0, pts: R.filter((r) => r.team === t).sort((a, b) => (a.date < b.date ? -1 : 1)).map((r) => [pd(r.date), valFn(r)]) }));
  };

  dash.draw('rototime', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P();
    lineChart(el, { aria: 'Roto points over time for every team', series: seriesFrom(S, null, (r) => r.rotoTotal, p), y: [0, d3.max(S, (r) => r.rotoTotal) + 5], yFmt: (v) => String(Math.round(v)), markers: tradeMarkers(p), h: 320 });
  });
  dash.draw('odds', (el) => {
    const O = rows('odds'); if (!O) return placeholder(el);
    const p = P(); const k = p.metric;
    lineChart(el, { aria: 'Season-sim odds over time for every team', series: seriesFrom(O, null, (r) => r[k], p), y: [0, 1], yFmt: (v) => Math.round(v * 100) + '%', markers: tradeMarkers(p), h: 320 });
  });

  // ---------- area (roto points by category)
  dash.draw('area', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P(); const f = frame(el);
    const R = S.filter((r) => r.team === p.team).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!R.length) return placeholder(el);
    const w = Math.max(280, el.clientWidth), h = 330, m = { l: 40, r: w > 520 ? 54 : 16, t: 12, b: 28 };
    const svg = mkSvg(el, w, h, 'Stacked area of roto points by category for ' + p.team);
    const x = d3.scaleUtc().domain(d3.extent(R, (r) => pd(r.date))).range([m.l, w - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(R, (r) => r.rotoTotal) * 1.05]).nice().range([h - m.b, m.t]);
    y.ticks(5).forEach((v) => { svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID); svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(v); });
    const dates = R.map((r) => pd(r.date));
    thin(dates, x).forEach((d) => svg.append('text').attr('x', x(d)).attr('y', h - 8).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(fd(d)));
    const stack = d3.stack().keys(CATS.map(([c]) => 'rp_' + c))(R);
    const area = d3.area().x((d, i) => x(dates[i])).y0((d) => y(d[0])).y1((d) => y(d[1]));
    stack.forEach((layer, i) => {
      svg.append('path').datum(layer).attr('d', area).attr('fill', col(i)).attr('fill-opacity', 0.9).attr('stroke', 'var(--color-bg)').attr('stroke-width', 1.5);
      if (w > 520) { const lst = layer[layer.length - 1]; const hh = y(lst[0]) - y(lst[1]); if (hh > 11) svg.append('text').attr('x', w - m.r + 6).attr('y', (y(lst[0]) + y(lst[1])) / 2 + 4).attr('class', 'cv-tick').text(CATS[i][1]); }
    });
    const g = svg.append('g'); const ms = tradeMarkers({ team: p.team, compare: '' });
    drawMarkers(g, x, ms, m.t, h - m.b);
    const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', 'var(--color-fg)').attr('opacity', 0);
    svg.append('rect').attr('x', m.l).attr('width', w - m.l - m.r).attr('height', h).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev);
        const i = d3.leastIndex(dates, (d) => Math.abs(x(d) - px)); const r = R[i];
        cross.attr('x1', x(dates[i])).attr('x2', x(dates[i])).attr('opacity', 0.6);
        const lines = [fd(dates[i]) + ' · ' + num(r.rotoTotal) + ' pts · ' + ord(r.rotoRank)].concat(CATS.map(([c, l]) => l + ' ' + num(r['rp_' + c])));
        const tr = nearTrade(ms, x, px); if (tr) lines.push(tr.label);
        f.show(lines, ev);
      }).on('pointerleave', () => { cross.attr('opacity', 0); f.hide(); });
    legend(el, CATS.map(([, l], i) => ({ color: col(i), label: l })).concat(ms.length ? [{ color: AXIS, label: 'Trade', dash: true }] : []));
  });

  // ---------- small multiples
  function panels(el, f, build) {
    const w = el.clientWidth || 600; const cols = w >= 900 ? 4 : w >= 560 ? 2 : 1; const gap = 12;
    const pw = Math.floor((w - gap * (cols - 1)) / cols);
    const grid = document.createElement('div'); grid.className = 'cv-grid'; grid.style.gridTemplateColumns = `repeat(${cols}, ${pw}px)`;
    el.insertBefore(grid, el.querySelector('.cv-tip'));
    CATS.forEach(([c, l]) => {
      const box = document.createElement('div'); box.className = 'cv-panel';
      const t = document.createElement('div'); t.className = 'cv-ptitle'; t.textContent = l; box.appendChild(t); grid.appendChild(box);
      const h = 150; const svg = d3.select(box).append('svg').attr('viewBox', `0 0 ${pw} ${h}`).attr('width', pw).attr('height', h).attr('role', 'img').attr('aria-label', l);
      build(svg, pw, h, c, l);
    });
  }

  dash.draw('bump', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P(); const raw = p.view === 'raw'; const f = frame(el); const ms = tradeMarkers(p);
    const teams = [...new Set(S.map((r) => r.team))]; const dates = [...new Set(S.map((r) => r.date))].sort();
    panels(el, f, (svg, w, h, c, l) => {
      const m = { l: raw ? 36 : 26, r: 8, t: 6, b: 18 };
      const x = d3.scaleUtc().domain([pd(dates[0]), pd(dates[dates.length - 1])]).range([m.l, w - m.r]);
      const isPct = c === 'fgPct' || c === 'ftPct';
      const tf = (v) => (isPct ? (v * 100).toFixed(1) : String(Math.round(v)));
      const ext = d3.extent(S, (r) => r[c]); const pad = (ext[1] - ext[0]) * 0.05 || 1;
      const y = raw ? d3.scaleLinear().domain([ext[0] - pad, ext[1] + pad]).range([h - m.b, m.t]) : d3.scaleLinear().domain([0.5, 15.5]).range([m.t, h - m.b]);
      const yv = (r) => y(raw ? r[c] : r['rk_' + c]);
      const ticks = raw ? y.ticks(3) : [1, 5, 10, 15];
      ticks.forEach((v) => { svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID); svg.append('text').attr('x', m.l - 5).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(raw ? tf(v) : v); });
      [dates[0], dates[dates.length - 1]].forEach((d, i) => svg.append('text').attr('x', x(pd(d))).attr('y', h - 4).attr('text-anchor', i ? 'end' : 'start').attr('class', 'cv-tick').text(fd(pd(d))));
      const g = svg.append('g'); drawMarkers(g, x, ms, m.t, h - m.b);
      const line = d3.line().x((r) => x(pd(r.date))).y(yv);
      [...teams].sort((a, b) => isHi(a, p) - isHi(b, p) || (a === p.team) - (b === p.team)).forEach((t) => {
        const R = S.filter((r) => r.team === t).sort((a, b) => (a.date < b.date ? -1 : 1));
        g.append('path').datum(R).attr('d', line).attr('fill', 'none').attr('stroke', teamColor(t, p)).attr('stroke-width', isHi(t, p) ? 2.4 : 1).attr('stroke-opacity', isHi(t, p) ? 1 : 0.5).attr('stroke-linejoin', 'round');
        if (isHi(t, p)) { const q = R[R.length - 1]; g.append('circle').attr('cx', x(pd(q.date))).attr('cy', yv(q)).attr('r', 3.5).attr('fill', teamColor(t, p)).attr('stroke', 'var(--color-bg)').attr('stroke-width', 1.5); }
      });
      const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('opacity', 0);
      svg.append('rect').attr('x', m.l).attr('width', w - m.l - m.r).attr('height', h).attr('fill', 'transparent')
        .on('pointermove', (ev) => {
          const [px] = d3.pointer(ev); const dt = dates.reduce((a, b) => (Math.abs(x(pd(b)) - px) < Math.abs(x(pd(a)) - px) ? b : a));
          cross.attr('x1', x(pd(dt))).attr('x2', x(pd(dt))).attr('opacity', 1);
          const lines = [l + (raw ? ' total · ' : ' rank · ') + fd(pd(dt))];
          [p.team, p.compare].filter(Boolean).forEach((t) => { const r = S.find((q) => q.date === dt && q.team === t); if (r) lines.push(t + ': ' + (raw ? valFmt(c, r[c]) + ' (rank ' + num(r['rk_' + c]) + ')' : num(r['rk_' + c]) + ' (' + valFmt(c, r[c]) + ')')); });
          const tr = nearTrade(ms, x, px); if (tr) lines.push(tr.label);
          f.show(lines, ev);
        }).on('pointerleave', () => { cross.attr('opacity', 0); f.hide(); });
    });
    teamLegend(el, p, ms.length ? [{ color: AXIS, label: 'Trade', dash: true }] : []);
  });

  function neighbors(S, team, c, sigma) {
    const dates = [...new Set(S.map((r) => r.date))].sort();
    return dates.map((d) => {
      const rs = S.filter((r) => r.date === d); const me = rs.find((r) => r.team === team); if (!me) return null;
      const abv = d3.min(rs.filter((r) => r[c] > me[c]), (r) => r[c]); const blw = d3.max(rs.filter((r) => r[c] < me[c]), (r) => r[c]);
      return { date: d, up: abv == null ? null : (abv - me[c]) / sigma, down: blw == null ? null : (me[c] - blw) / sigma, rawUp: abv == null ? null : abv - me[c], rawDown: blw == null ? null : me[c] - blw };
    }).filter(Boolean);
  }
  const sigmaOf = (S, c) => d3.deviation(latestOf(S), (r) => r[c]) || 1;

  dash.draw('gaps', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P(); const f = frame(el); const ms = tradeMarkers({ team: p.team, compare: '' });
    const data = {}; let ymax = 0;
    CATS.forEach(([c]) => { data[c] = neighbors(S, p.team, c, sigmaOf(S, c)); ymax = Math.max(ymax, d3.max(data[c], (d) => Math.max(d.up || 0, d.down || 0)) || 0); });
    const dates = [...new Set(S.map((r) => r.date))].sort();
    panels(el, f, (svg, w, h, c, l) => {
      const m = { l: 26, r: 8, t: 6, b: 18 };
      const x = d3.scaleUtc().domain([pd(dates[0]), pd(dates[dates.length - 1])]).range([m.l, w - m.r]);
      const y = d3.scaleLinear().domain([0, Math.ceil(ymax * 2) / 2]).range([h - m.b, m.t]);
      y.ticks(3).forEach((v) => { svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID); svg.append('text').attr('x', m.l - 5).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(v); });
      [dates[0], dates[dates.length - 1]].forEach((d, i) => svg.append('text').attr('x', x(pd(d))).attr('y', h - 4).attr('text-anchor', i ? 'end' : 'start').attr('class', 'cv-tick').text(fd(pd(d))));
      const g = svg.append('g'); drawMarkers(g, x, ms, m.t, h - m.b);
      [['up', col(2)], ['down', col(3)]].forEach(([k, cl]) => {
        g.append('path').datum(data[c]).attr('d', d3.line().x((d) => x(pd(d.date))).y((d) => y(d[k])).defined((d) => d[k] != null)).attr('fill', 'none').attr('stroke', cl).attr('stroke-width', 2.2).attr('stroke-linejoin', 'round');
        const q = [...data[c]].reverse().find((d) => d[k] != null); if (q && q === data[c][data[c].length - 1]) g.append('circle').attr('cx', x(pd(q.date))).attr('cy', y(q[k])).attr('r', 3.5).attr('fill', cl).attr('stroke', 'var(--color-bg)').attr('stroke-width', 1.5);
      });
      const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('opacity', 0);
      svg.append('rect').attr('x', m.l).attr('width', w - m.l - m.r).attr('height', h).attr('fill', 'transparent')
        .on('pointermove', (ev) => {
          const [px] = d3.pointer(ev); const d = data[c].reduce((a, b) => (Math.abs(x(pd(b.date)) - px) < Math.abs(x(pd(a.date)) - px) ? b : a));
          cross.attr('x1', x(pd(d.date))).attr('x2', x(pd(d.date))).attr('opacity', 1);
          const raw = (v) => (v == null ? '' : ' (' + (c === 'fgPct' || c === 'ftPct' ? (v * 100).toFixed(2) + ' pts' : Math.round(v)) + ')');
          const lines = [l + ' · ' + fd(pd(d.date)), 'To the team ahead: ' + (d.up == null ? 'none, you lead' : num(d.up, 2) + 'σ' + raw(d.rawUp)), 'Lead over the team behind: ' + (d.down == null ? 'none, you trail' : num(d.down, 2) + 'σ' + raw(d.rawDown))];
          const tr = nearTrade(ms, x, px); if (tr) lines.push(tr.label);
          f.show(lines, ev);
        }).on('pointerleave', () => { cross.attr('opacity', 0); f.hide(); });
    });
    legend(el, [{ color: col(2), label: 'Gap to the team ahead' }, { color: col(3), label: 'Cushion over the team behind' }].concat(ms.length ? [{ color: AXIS, label: 'Trade', dash: true }] : []));
  });

  // ---------- odds vs velocity scatter
  dash.draw('oddsvel', (el) => {
    const O = rows('odds'), R = rows('periods'); if (!O || !R) return placeholder(el);
    const p = P(); const f = frame(el);
    const end = d3.max(R, (r) => r.periodEnd); const rs = R.filter((r) => r.periodEnd === end && r.rotoStart != null);
    const od = [...new Set(O.map((r) => r.date))].sort();
    const start = rs.length ? rs[0].periodStart : null; const oStart = od.filter((d) => d <= start).pop() || od[0]; const oEnd = od[od.length - 1];
    const pts = rs.map((r) => { const a = O.find((o) => o.date === oStart && o.team === r.team), b = O.find((o) => o.date === oEnd && o.team === r.team); return a && b ? { team: r.team, dx: r.rotoEnd - r.rotoStart, dy: (b.topThird - a.topThird) * 100, from: a.topThird, to: b.topThird } : null; }).filter(Boolean);
    if (!pts.length) return placeholder(el);
    const w = Math.max(280, el.clientWidth), h = Math.min(380, Math.max(300, w * 0.6)), m = { l: 46, r: 16, t: 12, b: 36 };
    const svg = mkSvg(el, w, h, 'Scatter of roto point change against change in top-five odds');
    const ex = d3.extent(pts, (d) => d.dx), ey = d3.extent(pts, (d) => d.dy);
    const x = d3.scaleLinear().domain([Math.min(-1, ex[0]), Math.max(1, ex[1])]).nice().range([m.l, w - m.r]);
    const y = d3.scaleLinear().domain([Math.min(-1, ey[0]), Math.max(1, ey[1])]).nice().range([h - m.b, m.t]);
    y.ticks(5).forEach((v) => { svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', v === 0 ? AXIS : GRID); svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(sgn(v, 0)); });
    x.ticks(6).forEach((v) => { svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', v === 0 ? AXIS : GRID); svg.append('text').attr('x', x(v)).attr('y', h - 18).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(sgn(v, 0)); });
    svg.append('text').attr('x', (m.l + w - m.r) / 2).attr('y', h - 3).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('Roto points gained, ' + fd(pd(start)) + ' → ' + fd(pd(end)));
    svg.append('text').attr('transform', `translate(11 ${(m.t + h - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('Top-five odds change (pts)');
    [...pts].sort((a, b) => isHi(a.team, p) - isHi(b.team, p)).forEach((d) => {
      svg.append('circle').attr('cx', x(d.dx)).attr('cy', y(d.dy)).attr('r', isHi(d.team, p) ? 7 : 5).attr('fill', teamColor(d.team, p)).attr('fill-opacity', isHi(d.team, p) ? 1 : 0.7).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2)
        .on('pointermove', (ev) => f.show([d.team, 'Roto points: ' + sgn(d.dx), 'Top-five odds: ' + pct(d.from) + ' → ' + pct(d.to)], ev)).on('pointerleave', f.hide);
      if (isHi(d.team, p)) svg.append('text').attr('x', x(d.dx) + 10).attr('y', y(d.dy) + 4).attr('class', 'cv-lab hi').text(trunc(d.team, 18)).style('pointer-events', 'none');
    });
    teamLegend(el, p);
  });

  // ---------- target map
  dash.draw('targets', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P(); const f = frame(el);
    const pts = CATS.map(([c, l]) => { const nb = neighbors(S, p.team, c, sigmaOf(S, c)); const d = nb[nb.length - 1]; const me = latestOf(S).find((r) => r.team === p.team); return d ? { c, l, up: d.up == null ? 0 : d.up, down: d.down == null ? null : d.down, lead: d.up == null, rp: me['rp_' + c], d } : null; }).filter(Boolean);
    const w = Math.max(280, el.clientWidth), h = Math.min(420, Math.max(320, w * 0.7)), m = { l: 46, r: 16, t: 14, b: 40 };
    const svg = mkSvg(el, w, h, 'Target map: gap to the team ahead against cushion over the team behind, by category');
    const xm = Math.max(1, d3.max(pts, (d) => d.up)) * 1.1; const ym = Math.max(1, d3.max(pts, (d) => d.down || 0)) * 1.1;
    const x = d3.scaleLinear().domain([0, xm]).range([m.l, w - m.r]); const y = d3.scaleLinear().domain([0, ym]).range([h - m.b, m.t]);
    const mx = d3.median(pts, (d) => d.up), my = d3.median(pts, (d) => d.down || 0);
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', w - m.l - m.r).attr('height', h - m.t - m.b).attr('fill', 'none').attr('stroke', GRID);
    svg.append('line').attr('x1', x(mx)).attr('x2', x(mx)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('stroke-dasharray', '3 3');
    svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(my)).attr('y2', y(my)).attr('stroke', AXIS).attr('stroke-dasharray', '3 3');
    [['Gain a spot, safe', m.l + 6, m.t + 14, 'start'], ['Contested both ways', m.l + 6, h - m.b - 8, 'start'], ['Stuck but safe', w - m.r - 6, m.t + 14, 'end'], ['Hard to climb, easy to lose', w - m.r - 6, h - m.b - 8, 'end']].forEach(([t, qx, qy, a]) => svg.append('text').attr('x', qx).attr('y', qy).attr('text-anchor', a).attr('class', 'cv-quad').text(t));
    x.ticks(5).forEach((v) => svg.append('text').attr('x', x(v)).attr('y', h - m.b + 14).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(v));
    y.ticks(5).forEach((v) => svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(v));
    svg.append('text').attr('x', (m.l + w - m.r) / 2).attr('y', h - 4).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('Gap to the team ahead (σ of league spread)');
    svg.append('text').attr('transform', `translate(11 ${(m.t + h - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('Cushion over team behind (σ)');
    pts.forEach((d) => {
      const cy = d.down == null ? h - m.b : y(d.down);
      svg.append('circle').attr('cx', x(d.up)).attr('cy', cy).attr('r', 8).attr('fill', col(0)).attr('fill-opacity', 0.85).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2)
        .on('pointermove', (ev) => f.show([d.l + ' · ' + num(d.rp) + ' roto pts', d.lead ? 'You lead the league' : 'Gap to team ahead: ' + num(d.up, 2) + 'σ', d.down == null ? 'Last in the league' : 'Cushion over team behind: ' + num(d.down, 2) + 'σ'], ev)).on('pointerleave', f.hide);
      svg.append('text').attr('x', x(d.up) + 11).attr('y', cy + 4).attr('class', 'cv-lab hi').text(d.l).style('pointer-events', 'none');
    });
    legend(el, [{ color: col(0), label: p.team + ', latest standings' }]);
  });

  // ---------- player contribution
  dash.draw('contrib', (el) => {
    const D = rows('players'); if (!D) return placeholder(el);
    const p = P(); const f = frame(el);
    const T = D.filter((r) => r.team === p.team); if (!T.length) return placeholder(el);
    const wcol = (c) => (c === 'fgPct' ? 't_fga' : c === 'ftPct' ? 't_fta' : 't_' + c);
    const tot = {}; CATS.forEach(([c]) => { tot[c] = d3.sum(T, (r) => r[wcol(c)]) || 1; });
    const overall = new Map(T.map((r) => [r.player, d3.sum(CATS, ([c]) => r[wcol(c)] / tot[c])]));
    const order = [...T].sort((a, b) => overall.get(b.player) - overall.get(a.player));
    const colorOf = new Map(order.map((r, i) => [r.player, i < 4 ? col(i) : MUTED]));
    const w = Math.max(300, el.clientWidth), lab = 44, rowH = 30, h = CATS.length * rowH + 22, m = { l: lab, r: 8 };
    const svg = mkSvg(el, w, h, 'Share of each category total contributed by each player on ' + p.team);
    const x = d3.scaleLinear().domain([0, 1]).range([m.l, w - m.r]);
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => svg.append('text').attr('x', x(v)).attr('y', h - 4).attr('text-anchor', v === 0 ? 'start' : v === 1 ? 'end' : 'middle').attr('class', 'cv-tick').text(Math.round(v * 100) + '%'));
    CATS.forEach(([c, l], i) => {
      const y0 = i * rowH + 2; svg.append('text').attr('x', lab - 8).attr('y', y0 + 17).attr('text-anchor', 'end').attr('class', 'cv-lab').text(l);
      let acc = 0;
      order.forEach((r, k) => {
        const v = r[wcol(c)]; if (!v) return; const s = v / tot[c]; const x0 = x(acc), x1 = x(acc + s); acc += s;
        const g = svg.append('g');
        g.append('rect').attr('x', x0).attr('y', y0).attr('width', Math.max(0, x1 - x0 - 2)).attr('height', rowH - 8).attr('rx', 3).attr('fill', colorOf.get(r.player)).attr('fill-opacity', colorOf.get(r.player) === MUTED ? (k % 2 ? 0.45 : 0.7) : 0.95);
        const wid = x1 - x0 - 2;
        if (wid > 44) g.append('text').attr('x', x0 + 6).attr('y', y0 + 15).attr('class', 'cv-seg').text(trunc(r.player.split(' ').slice(-1)[0], Math.floor(wid / 6.5)));
        g.on('pointermove', (ev) => f.show([r.player + ' · ' + l, 'Share of team total: ' + Math.round(s * 100) + '%', c === 'fgPct' ? 'Share of field-goal attempts' : c === 'ftPct' ? 'Share of free-throw attempts' : 'Total: ' + Math.round(r['t_' + c]), r.gp + ' games, ' + r.acquired], ev)).on('pointerleave', f.hide);
      });
    });
    legend(el, order.slice(0, 4).map((r, i) => ({ color: col(i), label: r.player })).concat([{ color: MUTED, label: 'Everyone else' }]));
  });

  // ---------- draft value retro
  const money = (v) => (v < 0 ? '−$' : '$') + Math.abs(Math.round(v));
  const smoney = (v) => (v > 0 ? '+$' : v < 0 ? '−$' : '$') + Math.abs(Math.round(v));
  // Horizontal diverging bars around zero. rows: [{key, label, v, hi, color, mark, lines}]
  function divBars(el, f, rows, aria, opts = {}) {
    const w = Math.max(280, el.clientWidth), lab = Math.min(opts.labMax || 190, Math.round(w * 0.42)), valW = 46, rowH = opts.rowH || 22, m = { t: 4, b: 20 };
    const h = m.t + rows.length * rowH + m.b;
    const svg = mkSvg(el, w, h, aria);
    const ext = d3.extent(rows.flatMap((r) => [r.v, r.mark == null ? r.v : r.mark, 0]));
    const x = d3.scaleLinear().domain(ext).nice().range([lab, w - valW]);
    x.ticks(w < 520 ? 3 : 5).forEach((v) => {
      svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', v === 0 ? AXIS : GRID);
      svg.append('text').attr('x', x(v)).attr('y', h - 6).attr('text-anchor', 'middle').attr('class', 'cv-tick').text((opts.tick || smoney)(v));
    });
    rows.forEach((r, i) => {
      const y0 = m.t + i * rowH, g = svg.append('g');
      g.append('rect').attr('x', 0).attr('y', y0).attr('width', w).attr('height', rowH).attr('fill', 'transparent');
      g.append('text').attr('x', lab - 8).attr('y', y0 + rowH / 2 + 4).attr('text-anchor', 'end').attr('class', r.hi ? 'cv-lab hi' : 'cv-lab').text(trunc(r.label, Math.floor(lab / (r.hi ? 7.4 : 6.6))));
      g.append('rect').attr('x', Math.min(x(0), x(r.v))).attr('y', y0 + 4).attr('width', Math.max(1, Math.abs(x(r.v) - x(0)))).attr('height', rowH - 8).attr('rx', 3)
        .attr('fill', r.color || (r.v >= 0 ? POS : NEG)).attr('fill-opacity', r.hi || opts.allHi ? 0.95 : 0.55);
      if (r.mark != null) g.append('circle').attr('cx', x(r.mark)).attr('cy', y0 + rowH / 2).attr('r', 4).attr('fill', 'var(--color-bg)').attr('stroke', 'var(--color-fg)').attr('stroke-width', 1.5);
      g.append('text').attr('x', w - valW + 6).attr('y', y0 + rowH / 2 + 4).attr('class', 'cv-cell').text(r.valText || smoney(r.v));
      if (r.hi && r.outline) svg.append('rect').attr('x', 0.5).attr('y', y0).attr('width', w - 1).attr('height', rowH).attr('rx', 4).attr('fill', 'none').attr('stroke', r.outline).attr('stroke-width', 1.5).style('pointer-events', 'none');
      g.on('pointermove', (ev) => f.show(r.lines, ev)).on('pointerleave', f.hide);
    });
  }

  dash.draw('draftteams', (el) => {
    const D = rows('draftTeams'); if (!D) return placeholder(el);
    const p = P(); const f = frame(el);
    const S = rows('standings'); const now = S ? new Map(latestOf(S).map((r) => [r.team, r])) : new Map();
    const R = [...D].sort((a, b) => b.surplusVol - a.surplusVol).map((t) => {
      const st = now.get(t.team);
      return {
        label: t.team, v: t.surplusVol, mark: t.surplus, hi: isHi(t.team, p), outline: teamColor(t.team, p),
        lines: [t.team, 'Paid ' + money(t.paid) + ', earned ' + money(t.earnedVol) + ' (' + smoney(t.surplusVol) + ')', 'Per game: earned ' + money(t.earned) + ' (' + smoney(t.surplus) + ')',
          t.best ? 'Best buy: ' + t.best.player + ' ' + money(t.best.paid) + ' → ' + money(t.best.earnedVol) : '', t.worst ? 'Worst buy: ' + t.worst.player + ' ' + money(t.worst.paid) + ' → ' + money(t.worst.earnedVol) : '',
          st ? 'Now ' + ord(st.rotoRank) + ' in roto (' + num(st.rotoTotal) + ' pts)' : ''].filter(Boolean),
      };
    });
    divBars(el, f, R, 'Bar chart of each team\'s draft surplus: dollars earned so far minus dollars paid');
    legend(el, [{ color: POS, label: 'Earned more than paid' }, { color: NEG, label: 'Earned less' }]);
  });

  dash.draw('draftpicks', (el) => {
    const D = rows('draftPicks'); if (!D) return placeholder(el);
    const p = P(); const f = frame(el);
    const T = D.filter((r) => r.team === p.team).sort((a, b) => b.paid - a.paid || b.earnedVol - a.earnedVol);
    if (!T.length) return placeholder(el);
    const w = Math.max(280, el.clientWidth), lab = Math.min(150, Math.round(w * 0.36)), valW = 46, rowH = 24, m = { t: 4, b: 20 };
    const h = m.t + T.length * rowH + m.b;
    const svg = mkSvg(el, w, h, 'Dumbbell chart of price paid against dollars earned for each pick by ' + p.team);
    const x = d3.scaleLinear().domain([0, d3.max(T, (r) => Math.max(r.paid, r.earnedVol)) || 1]).nice().range([lab, w - valW]);
    x.ticks(w < 520 ? 4 : 5).forEach((v) => {
      svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', GRID);
      svg.append('text').attr('x', x(v)).attr('y', h - 6).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('$' + v);
    });
    T.forEach((r, i) => {
      const y = m.t + i * rowH + rowH / 2, d = r.earnedVol - r.paid, cl = d >= 0 ? POS : NEG, g = svg.append('g');
      g.append('rect').attr('x', 0).attr('y', y - rowH / 2).attr('width', w).attr('height', rowH).attr('fill', 'transparent');
      g.append('text').attr('x', lab - 8).attr('y', y + 4).attr('text-anchor', 'end').attr('class', 'cv-lab').text(trunc(r.player, Math.floor(lab / 6.4)));
      g.append('line').attr('x1', x(r.paid)).attr('x2', x(r.earnedVol)).attr('y1', y).attr('y2', y).attr('stroke', cl).attr('stroke-width', 3).attr('stroke-opacity', 0.6);
      g.append('circle').attr('cx', x(r.paid)).attr('cy', y).attr('r', 4.5).attr('fill', 'var(--color-bg)').attr('stroke', AXIS).attr('stroke-width', 2);
      g.append('circle').attr('cx', x(r.earnedVol)).attr('cy', y).attr('r', 5).attr('fill', cl).attr('stroke', 'var(--color-bg)').attr('stroke-width', 1.5);
      g.append('text').attr('x', w - valW + 6).attr('y', y + 4).attr('class', 'cv-cell').text(smoney(d));
      g.on('pointermove', (ev) => f.show([r.player, 'Paid ' + money(r.paid) + ', earned ' + money(r.earnedVol) + ' (' + smoney(d) + ')', 'Per game: ' + money(r.earned) + ' (' + smoney(r.earned - r.paid) + ')', r.gp + ' games played', r.owner !== r.team ? 'Now with ' + r.owner : 'Still on the roster'], ev)).on('pointerleave', f.hide);
    });
    legend(el, [{ color: AXIS, label: 'Price paid (hollow)' }, { color: POS, label: 'Earned, beat price' }, { color: NEG, label: 'Earned, fell short' }]);
  });

  // Groups of picks (price brackets, age groups) as dollars earned per $1 paid. The bar runs from
  // 100% (broke even); raw net dollars would let a cheap group's many small misses vanish behind one hit.
  const rpct = (v) => Math.round(v) + '%';
  function groupBars(el, D, what, aria) {
    const f = frame(el);
    divBars(el, f, D.filter((b) => b.n).map((b) => ({
      label: b.label + ' · ' + b.hits + '/' + b.n + (el.clientWidth < 560 ? '' : ' paid off'), v: (b.rate - 1) * 100, valText: rpct(b.rate * 100),
      lines: [b.label + ' (' + b.n + ' picks' + (what ? ', ' + what : '') + ')', 'Paid ' + money(b.paid) + ', earned ' + money(b.earned) + ': ' + rpct(b.rate * 100) + ' of price',
        'Net ' + smoney(b.net) + ' (' + smoney(b.perPick) + ' per pick)', b.hits + ' of ' + b.n + ' earned their price; ' + b.zeros + ' earned $0',
        'Median pick earned ' + money(b.medianEarned), b.best ? 'Best pick: ' + b.best.name + ' ' + money(b.best.paid) + ' → ' + money(b.best.earnedVol) : '',
        b.best ? 'Net without him: ' + smoney(b.netWithoutBest) : ''].filter(Boolean),
    })), aria, { labMax: 230, rowH: 26, allHi: true, tick: (v) => rpct(v + 100) });
  }

  dash.draw('draftbrackets', (el) => {
    const D = rows('draftBrackets'); if (!D) return placeholder(el);
    groupBars(el, D, '', 'Bar chart of dollars earned per dollar paid, by price bracket');
  });

  dash.draw('draftages', (el) => {
    const byYears = P().cohort !== 'age';
    const D = rows(byYears ? 'draftYears' : 'draftAges'); if (!D) { placeholder(el); el.textContent = 'No player bios loaded yet (npm run ages).'; return; }
    groupBars(el, D, byYears ? 'year in the NBA, rookies = year 1' : 'age on Feb 1, 2027',
      'Bar chart of dollars earned per dollar paid, by ' + (byYears ? 'year in the NBA' : 'player age'));
  });

  // ---------- radar
  dash.draw('radar', (el) => {
    const S = rows('standings'); if (!S) return placeholder(el);
    const p = P(); const f = frame(el); const L = latestOf(S);
    const size = Math.min(440, Math.max(280, el.clientWidth)); const cx = size / 2, cy = size / 2, R = size / 2 - 40;
    const svg = mkSvg(el, size, size, 'Radar of roto points by category'); svg.style('display', 'block').style('margin', '0 auto');
    const ang = (i) => (i / CATS.length) * 2 * Math.PI - Math.PI / 2;
    const rr = d3.scaleLinear().domain([0, 15]).range([0, R]);
    [3, 6, 9, 12, 15].forEach((v) => svg.append('circle').attr('cx', cx).attr('cy', cy).attr('r', rr(v)).attr('fill', 'none').attr('stroke', GRID));
    CATS.forEach(([c, l], i) => {
      svg.append('line').attr('x1', cx).attr('y1', cy).attr('x2', cx + R * Math.cos(ang(i))).attr('y2', cy + R * Math.sin(ang(i))).attr('stroke', GRID);
      svg.append('text').attr('x', cx + (R + 16) * Math.cos(ang(i))).attr('y', cy + (R + 16) * Math.sin(ang(i)) + 4).attr('text-anchor', 'middle').attr('class', 'cv-lab').text(l);
    });
    const poly = (vals) => d3.line().x((v, i) => cx + rr(v) * Math.cos(ang(i))).y((v, i) => cy + rr(v) * Math.sin(ang(i))).curve(d3.curveLinearClosed)(vals);
    const avg = CATS.map(([c]) => d3.mean(L, (r) => r['rp_' + c]));
    const mine = L.find((r) => r.team === p.team), cmp = p.compare ? L.find((r) => r.team === p.compare) : null;
    svg.append('path').attr('d', poly(avg)).attr('fill', 'none').attr('stroke', AXIS).attr('stroke-dasharray', '4 3').attr('stroke-width', 1.5);
    [[cmp, col(1)], [mine, col(0)]].forEach(([r, cl]) => {
      if (!r) return; const vals = CATS.map(([c]) => r['rp_' + c]);
      svg.append('path').attr('d', poly(vals)).attr('fill', cl).attr('fill-opacity', 0.14).attr('stroke', cl).attr('stroke-width', 2.4).attr('stroke-linejoin', 'round');
      vals.forEach((v, i) => svg.append('circle').attr('cx', cx + rr(v) * Math.cos(ang(i))).attr('cy', cy + rr(v) * Math.sin(ang(i))).attr('r', 5).attr('fill', cl).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2)
        .on('pointermove', (ev) => f.show([r.team + ' · ' + CATS[i][1], num(v) + ' roto pts (rank ' + num(r['rk_' + CATS[i][0]]) + ')', valFmt(CATS[i][0], r[CATS[i][0]]) + ' · league average ' + num(avg[i]) + ' pts'], ev)).on('pointerleave', f.hide));
    });
    legend(el, [{ color: col(0), label: p.team }].concat(cmp ? [{ color: col(1), label: p.compare }] : [], [{ color: AXIS, label: 'League average', dash: true }]));
  });
  dash.draw('hindsight', (el) => {
    const D = rows('hindsight'); if (!D) return placeholder(el);
    const p = P(); const f = frame(el);
    const T = [...D].sort((a, b) => a.actualRank - b.actualRank || b.actualPts - a.actualPts);
    const N = T.length, w = Math.max(300, el.clientWidth), narrow = w < 520;
    const lab = Math.min(170, Math.round(w * (narrow ? 0.34 : 0.26))), valW = 56, rowH = 26, m = { t: 22, b: 6 };
    const h = m.t + N * rowH + m.b;
    const svg = mkSvg(el, w, h, 'Dot chart of each team\'s actual roto place against its best possible place with perfect weekly lineups');
    const x = d3.scaleLinear().domain([N, 1]).range([lab + 10, w - valW - 10]);
    const ticks = narrow ? [N, 10, 5, 1] : d3.range(N, 0, -1);
    ticks.forEach((v) => {
      svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t - 4).attr('y2', h - m.b).attr('stroke', GRID);
      svg.append('text').attr('x', x(v)).attr('y', 12).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(ord(v));
    });
    svg.append('text').attr('x', w - 4).attr('y', 12).attr('text-anchor', 'end').attr('class', 'cv-tick').text('Pts');
    const catList = (cg) => cg.filter((c) => c.d > 0).map((c) => CL[c.cat] + ' +' + num(c.d)).join(', ');
    T.forEach((r, i) => {
      const y = m.t + i * rowH + rowH / 2, hi = isHi(r.team, p), g = svg.append('g');
      g.append('rect').attr('x', 0).attr('y', y - rowH / 2).attr('width', w).attr('height', rowH).attr('rx', 4).attr('fill', hi ? 'var(--color-panel)' : 'transparent');
      g.append('text').attr('x', lab - 8).attr('y', y + 4).attr('text-anchor', 'end').attr('class', hi ? 'cv-lab hi' : 'cv-lab').text(trunc(r.team, Math.floor(lab / (hi ? 7.4 : 6.6))));
      if (r.aloneRank !== r.actualRank) g.append('line').attr('x1', x(r.actualRank)).attr('x2', x(r.aloneRank)).attr('y1', y).attr('y2', y).attr('stroke', POS).attr('stroke-width', 3).attr('stroke-opacity', 0.45).attr('stroke-linecap', 'round');
      g.append('circle').attr('cx', x(r.actualRank)).attr('cy', y).attr('r', 5.5).attr('fill', 'var(--color-bg)').attr('stroke', AXIS).attr('stroke-width', 2);
      g.append('circle').attr('cx', x(r.aloneRank)).attr('cy', y).attr('r', 6).attr('fill', POS).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2);
      // Drawn last and small so it stays visible when it lands on the ring or the dot
      const ds = 4.5; g.append('path').attr('d', `M${x(r.allRank)},${y - ds}L${x(r.allRank) + ds},${y}L${x(r.allRank)},${y + ds}L${x(r.allRank) - ds},${y}Z`).attr('fill', 'var(--cds-text-secondary)').attr('stroke', 'var(--color-bg)').attr('stroke-width', 1.2);
      g.append('text').attr('x', w - 4).attr('y', y + 4).attr('text-anchor', 'end').attr('class', 'cv-cell').text(sgn(r.alonePts - r.actualPts));
      const lines = [r.team,
        'Actual: ' + ord(r.actualRank) + ' (' + num(r.actualPts) + ' pts)',
        'Perfect lineups, only this team: ' + ord(r.aloneRank) + ' (' + num(r.alonePts) + ' pts, ' + sgn(r.alonePts - r.actualPts) + ')',
        catList(r.catGain) ? 'Gains: ' + catList(r.catGain) : '',
        r.catGain.some((c) => c.d < 0) ? 'Gives back: ' + r.catGain.filter((c) => c.d < 0).map((c) => CL[c.cat] + ' ' + sgn(c.d)).join(', ') : '',
        'If every team did it: ' + ord(r.allRank) + ' (' + num(r.allPts) + ' pts)',
        r.benched.length ? 'Benched most: ' + r.benched.map((b) => b.player + ' (' + b.weeks + ' wk)').join(', ') : 'Started the best nine every week'].filter(Boolean);
      g.on('pointermove', (ev) => f.show(lines, ev)).on('pointerleave', f.hide);
    });
    legend(el, [{ color: AXIS, label: 'Actual place (hollow)' }, { color: POS, label: 'Best place, this team alone perfect' }, { color: 'var(--cds-text-secondary)', label: 'Place if every team were perfect (diamond)' }]);
  });
  dash.draw('benchgames', (el) => {
    const D = rows('hindsight'); if (!D) return placeholder(el);
    const p = P();
    const T = D.filter((r) => r.bigGame).sort((a, b) => b.bigGame.value - a.bigGame.value);
    if (!T.length) return placeholder(el);
    const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const grid = mk('div', 'bg-grid');
    const dfmt = d3.utcFormat('%a %b %-d');
    T.forEach((r) => {
      const g = r.bigGame, l = g.line, card = mk('div', 'bg-card' + (isHi(r.team, p) ? ' hi' : ''));
      const shot = mk('div', 'bg-shot'), initials = g.player.split(/\s+/).map((w) => w[0]).slice(0, 2).join('');
      if (g.espnId) {
        const img = document.createElement('img');
        img.alt = g.player; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.src = 'https://a.espncdn.com/i/headshots/nba/players/full/' + g.espnId + '.png';
        img.onerror = () => { shot.replaceChildren(document.createTextNode(initials)); };
        shot.appendChild(img);
      } else shot.textContent = initials;
      const body = mk('div', 'bg-body');
      const pct = (m, a) => (a ? m + '-' + a : '0-0');
      const stat = (v, lab) => { const s = mk('span'); s.append(mk('b', null, String(v)), document.createTextNode(' ' + lab)); return s; };
      const line1 = mk('div', 'bg-line'), line2 = mk('div', 'bg-meta');
      [[l.pts, 'pts'], [l.treb, 'reb'], [l.ast, 'ast'], [l.tpm, '3pm'], [l.stl, 'stl'], [l.blk, 'blk']].forEach(([v, lab], i) => { if (i) line1.append(document.createTextNode(' · ')); line1.append(stat(v, lab)); });
      line2.textContent = pct(l.fgm, l.fga) + ' FG · ' + pct(l.ftm, l.fta) + ' FT';
      body.append(mk('div', 'bg-team', r.team), mk('div', 'bg-player', g.player),
        mk('div', 'bg-meta', g.nbaTeam + ' · ' + dfmt(pd(g.date)) + (g.slot === 'BN' ? '' : ' · ' + g.slot + ' slot')), line1, line2);
      card.append(shot, body);
      card.title = r.team + ': ' + g.player + ', ' + g.date + ' (8-cat value ' + num(g.value) + ')';
      grid.appendChild(card);
    });
    el.replaceChildren(grid);
  });

  // ---------- injuries (one hue throughout: darker or longer = more value out)
  const namesLine = (label, ns, max) => (ns.length ? label + ': ' + ns.slice(0, max).join(', ') + (ns.length > max ? ' +' + (ns.length - max) + ' more' : '') : '');

  dash.draw('injtop', (el) => {
    const D = rows('injTop'); if (!D) return placeholder(el);
    const f = frame(el);
    const R = D.map((r) => ({ d: pd(r.date), out: r.out, maybe: r.maybe, a: r.out.length, b: r.out.length + r.maybe.length }));
    const w = Math.max(280, el.clientWidth), h = 260, m = { l: 40, r: 44, t: 12, b: 28 };
    const svg = mkSvg(el, w, h, 'Area chart of the share of the preseason top 100 players who are out or questionable each day');
    const x = d3.scaleUtc().domain(d3.extent(R, (r) => r.d)).range([m.l, w - m.r]);
    const y = d3.scaleLinear().domain([0, d3.max(R, (r) => r.b) || 1]).nice().range([h - m.b, m.t]);
    y.ticks(5).forEach((v) => {
      svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID);
      svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(v + '%');
    });
    thin(R.map((r) => r.d), x).forEach((d) => svg.append('text').attr('x', x(d)).attr('y', h - 8).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(fd(d)));
    const area = (lo, hi) => d3.area().x((r) => x(r.d)).y0((r) => y(lo(r))).y1((r) => y(hi(r)))(R);
    svg.append('path').attr('d', area((r) => r.a, (r) => r.b)).attr('fill', NEG).attr('fill-opacity', 0.22);
    svg.append('path').attr('d', area(() => 0, (r) => r.a)).attr('fill', NEG).attr('fill-opacity', 0.55);
    svg.append('path').attr('d', d3.line().x((r) => x(r.d)).y((r) => y(r.a))(R)).attr('fill', 'none').attr('stroke', NEG).attr('stroke-width', 2).attr('stroke-linejoin', 'round');
    const last = R[R.length - 1];
    svg.append('circle').attr('cx', x(last.d)).attr('cy', y(last.a)).attr('r', 4).attr('fill', NEG).attr('stroke', 'var(--color-bg)').attr('stroke-width', 2);
    svg.append('text').attr('x', x(last.d) + 8).attr('y', y(last.a) + 4).attr('class', 'cv-lab hi').text(last.a + '%');
    const cross = svg.append('line').attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('opacity', 0);
    svg.append('rect').attr('x', m.l).attr('y', 0).attr('width', w - m.l - m.r).attr('height', h).attr('fill', 'transparent')
      .on('pointermove', (ev) => {
        const [px] = d3.pointer(ev), r = R.reduce((a, b) => (Math.abs(x(b.d) - px) < Math.abs(x(a.d) - px) ? b : a));
        cross.attr('x1', x(r.d)).attr('x2', x(r.d)).attr('opacity', 1);
        f.show([fd(r.d) + ': ' + r.a + '% out, ' + r.maybe.length + '% questionable', namesLine('Biggest names out', r.out, 6), namesLine('Questionable', r.maybe, 4)].filter(Boolean), ev);
      })
      .on('pointerleave', () => { cross.attr('opacity', 0); f.hide(); });
    legend(el, [{ color: 'rgba(212,98,43,.65)', label: 'Out' }, { color: 'rgba(212,98,43,.25)', label: 'Questionable or doubtful' }]);
  });

  dash.draw('injnow', (el) => {
    const D = rows('injNow'); if (!D) return placeholder(el);
    const p = P(), f = frame(el);
    const T = [...D].sort((a, b) => b.out - a.out || b.maybe - a.maybe);
    const w = Math.max(280, el.clientWidth), lab = Math.min(170, Math.round(w * 0.38)), valW = 40, rowH = 24, m = { t: 4, b: 20 };
    const h = m.t + T.length * rowH + m.b;
    const svg = mkSvg(el, w, h, 'Bar chart of the share of each team\'s roster value that is out or questionable today');
    const x = d3.scaleLinear().domain([0, 1]).range([lab, w - valW]);
    [0, 0.25, 0.5, 0.75, 1].forEach((v) => {
      svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', v === 0 ? AXIS : GRID);
      svg.append('text').attr('x', x(v)).attr('y', h - 6).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(pct(v));
    });
    const list = (ps) => ps.map((q) => q.player + ' $' + q.value);
    T.forEach((r, i) => {
      const y0 = m.t + i * rowH, hi = isHi(r.team, p), g = svg.append('g');
      g.append('rect').attr('x', 0).attr('y', y0).attr('width', w).attr('height', rowH).attr('fill', 'transparent');
      g.append('text').attr('x', lab - 8).attr('y', y0 + rowH / 2 + 4).attr('text-anchor', 'end').attr('class', hi ? 'cv-lab hi' : 'cv-lab').text(trunc(r.team, Math.floor(lab / (hi ? 7.4 : 6.6))));
      const wOut = x(r.out) - x(0), wMay = x(r.maybe) - x(0), gap = wOut > 2 && wMay > 2 ? 2 : 0;
      if (wOut > 0) g.append('rect').attr('x', x(0)).attr('y', y0 + 5).attr('width', Math.max(1, wOut)).attr('height', rowH - 10).attr('rx', 3).attr('fill', NEG).attr('fill-opacity', 0.85);
      if (wMay > 0) g.append('rect').attr('x', x(r.out) + gap).attr('y', y0 + 5).attr('width', Math.max(1, wMay - gap)).attr('height', rowH - 10).attr('rx', 3).attr('fill', NEG).attr('fill-opacity', 0.3);
      g.append('circle').attr('cx', x(r.top.share)).attr('cy', y0 + rowH / 2).attr('r', 4).attr('fill', 'var(--color-bg)').attr('stroke', 'var(--color-fg)').attr('stroke-width', 1.5);
      g.append('text').attr('x', w - valW + 8).attr('y', y0 + rowH / 2 + 4).attr('class', 'cv-cell').text(pct(r.out));
      if (hi) svg.append('rect').attr('x', 0.5).attr('y', y0).attr('width', w - 1).attr('height', rowH).attr('rx', 4).attr('fill', 'none').attr('stroke', teamColor(r.team, p)).attr('stroke-width', 1.5).style('pointer-events', 'none');
      g.on('pointermove', (ev) => f.show([r.team, pct(r.out) + ' of $' + r.total + ' roster value out' + (r.maybe ? ', ' + pct(r.maybe) + ' questionable' : ''),
        namesLine('Out', list(r.outPlayers), 6) || 'Nobody out', namesLine('Questionable', list(r.maybePlayers), 4), 'Top player: ' + r.top.player + ', ' + pct(r.top.share) + ' of value'].filter(Boolean), ev)).on('pointerleave', f.hide);
    });
    legend(el, [{ color: 'rgba(212,98,43,.85)', label: 'Out' }, { color: 'rgba(212,98,43,.3)', label: 'Questionable or doubtful' }, { color: 'var(--color-fg)', label: 'Top player\'s share (hollow)' }]);
  });

  dash.draw('injluck', (el) => {
    const D = rows('injSeason'), S = rows('standings'); if (!D || !S) return placeholder(el);
    const p = P(), f = frame(el), st = new Map(latestOf(S).map((r) => [r.team, r]));
    const R = D.filter((r) => st.has(r.team)).map((r) => ({ team: r.team, v: r.outToStandings, pts: st.get(r.team).rotoTotal, rank: st.get(r.team).rotoRank }));
    const w = Math.max(280, el.clientWidth), h = 400, m = { l: 36, r: 14, t: 14, b: 40 };
    const svg = mkSvg(el, w, h, 'Scatter plot of season-average roster value lost to injury against current roto points, one dot per team');
    const x = d3.scaleLinear().domain([0, d3.max(R, (r) => r.v) || 0.1]).nice().range([m.l + 6, w - m.r]);
    const y = d3.scaleLinear().domain(d3.extent(R, (r) => r.pts)).nice().range([h - m.b, m.t]);
    x.ticks(5).forEach((v) => {
      svg.append('line').attr('x1', x(v)).attr('x2', x(v)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', GRID);
      svg.append('text').attr('x', x(v)).attr('y', h - m.b + 15).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(pct(v));
    });
    y.ticks(5).forEach((v) => {
      svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(v)).attr('y2', y(v)).attr('stroke', GRID);
      svg.append('text').attr('x', m.l - 6).attr('y', y(v) + 4).attr('text-anchor', 'end').attr('class', 'cv-tick').text(v);
    });
    svg.append('text').attr('x', (m.l + w - m.r) / 2).attr('y', h - 5).attr('text-anchor', 'middle').attr('class', 'cv-tick').text('Average share of roster value out');
    const mx = d3.mean(R, (r) => r.v), my = d3.mean(R, (r) => r.pts);
    svg.append('line').attr('x1', x(mx)).attr('x2', x(mx)).attr('y1', m.t).attr('y2', h - m.b).attr('stroke', AXIS).attr('stroke-dasharray', '4 3');
    svg.append('line').attr('x1', m.l).attr('x2', w - m.r).attr('y1', y(my)).attr('y2', y(my)).attr('stroke', AXIS).attr('stroke-dasharray', '4 3');
    // Label where there is room, followed teams first; the rest are on hover
    const boxes = R.map((r) => [x(r.v) - 7, y(r.pts) - 7, x(r.v) + 7, y(r.pts) + 7]);
    const order = [...R].sort((a, b) => isHi(b.team, p) - isHi(a.team, p) || Math.abs(b.v - mx) - Math.abs(a.v - mx));
    order.forEach((r) => {
      const hi = isHi(r.team, p), t = trunc(r.team, hi ? 26 : 20), tw = Array.from(t).length * (hi ? 7 : 6.3), cx = x(r.v), cy = y(r.pts), own = boxes[R.indexOf(r)];
      const spots = [[cx + 9, cy + 4, 'start'], [cx - 9, cy + 4, 'end'], [cx, cy - 10, 'middle'], [cx, cy + 18, 'middle'], [m.l + 4, cy - 12, 'start'], [m.l + 4, cy + 20, 'start']];
      for (const [tx, ty, an] of spots) {
        const x0 = an === 'start' ? tx : an === 'end' ? tx - tw : tx - tw / 2, b = [x0, ty - 10, x0 + tw, ty + 3];
        if (b[0] < m.l || b[2] > w || b[1] < 0 || b[3] > h - m.b) continue;
        if (boxes.some((o) => o !== own && b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
        boxes.push(b);
        svg.append('text').attr('x', tx).attr('y', ty).attr('text-anchor', an).attr('class', hi ? 'cv-lab hi' : 'cv-tick').text(t);
        break;
      }
    });
    [...R].sort((a, b) => isHi(a.team, p) - isHi(b.team, p)).forEach((r) => {
      const g = svg.append('g');
      g.append('circle').attr('cx', x(r.v)).attr('cy', y(r.pts)).attr('r', 13).attr('fill', 'transparent');
      g.append('circle').attr('cx', x(r.v)).attr('cy', y(r.pts)).attr('r', isHi(r.team, p) ? 7 : 5).attr('fill', teamColor(r.team, p)).attr('stroke', 'var(--color-panel)').attr('stroke-width', 2);
      g.on('pointermove', (ev) => f.show([r.team, num(r.pts) + ' roto points (' + ord(r.rank) + ')', pct(r.v) + ' of roster value out on an average day (league ' + pct(mx) + ')'], ev)).on('pointerleave', f.hide);
    });
    teamLegend(el, p, [{ color: AXIS, label: 'League average', dash: true }]);
  });

  dash.draw('injheat', (el) => {
    const D = rows('injWeekly'), S = rows('injSeason'); if (!D || !S) return placeholder(el);
    const p = P(), f = frame(el), weeks = [...new Set(D.map((r) => r.week))].sort(), avg = new Map(S.map((r) => [r.team, r.out]));
    const teams = [...avg.keys()].sort((a, b) => avg.get(b) - avg.get(a)), by = new Map(D.map((r) => [r.team + '|' + r.week, r]));
    const w = Math.max(300, el.clientWidth), lab = Math.min(200, Math.round(w * 0.28)), ext = 40, rowH = 24, hd = 26, cw = (w - lab - ext) / weeks.length;
    const h = hd + teams.length * rowH + 4, every = Math.ceil(42 / cw);
    const svg = mkSvg(el, w, h, 'Heatmap of the average share of each team\'s roster value that was out, by week');
    weeks.forEach((k, i) => { if (i % every === 0 && (cw >= 42 || i < weeks.length - 1)) svg.append('text').attr('x', lab + cw * (i + 0.5)).attr('y', 16).attr('text-anchor', 'middle').attr('class', 'cv-tick').text(fd(pd(k))); });
    svg.append('text').attr('x', w - ext / 2).attr('y', 16).attr('text-anchor', 'middle').attr('class', 'cv-h').text('Avg');
    teams.forEach((t, r) => {
      const y0 = hd + r * rowH, hi = isHi(t, p);
      svg.append('text').attr('x', lab - 8).attr('y', y0 + 15).attr('text-anchor', 'end').attr('class', hi ? 'cv-lab hi' : 'cv-lab').text(trunc(t, Math.floor(lab / (hi ? 7.8 : 7.2))));
      weeks.forEach((k, i) => {
        const c = by.get(t + '|' + k); if (!c) return;
        const g = svg.append('g');
        g.append('rect').attr('x', lab + i * cw + 1).attr('y', y0).attr('width', Math.max(2, cw - 2)).attr('height', rowH - 2).attr('rx', 3).attr('fill', NEG).attr('fill-opacity', 0.05 + 0.75 * Math.min(1, c.out / 0.8));
        if (cw >= 26) g.append('text').attr('x', lab + cw * (i + 0.5)).attr('y', y0 + 15).attr('text-anchor', 'middle').attr('class', 'cv-cell').text(Math.round(c.out * 100));
        g.on('pointermove', (ev) => f.show([t, 'Week of ' + fd(pd(k)) + (c.days < 7 ? ' (' + c.days + ' days of reports)' : '') + ': ' + pct(c.out) + ' out', namesLine('Most value lost', c.who, 4) || 'Nobody of value out'], ev)).on('pointerleave', f.hide);
      });
      svg.append('text').attr('x', w - ext / 2).attr('y', y0 + 15).attr('text-anchor', 'middle').attr('class', 'cv-cell').text(pct(avg.get(t)));
      if (hi) svg.append('rect').attr('x', 0.5).attr('y', y0 - 1).attr('width', w - 1).attr('height', rowH).attr('rx', 4).attr('fill', 'none').attr('stroke', teamColor(t, p)).attr('stroke-width', 1.5).style('pointer-events', 'none');
    });
  });

  dash.draw('injcostly', (el) => {
    const D = rows('injCostly'); if (!D) return placeholder(el);
    const p = P(), mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const grid = mk('div', 'bg-grid');
    D.forEach((c) => {
      const card = mk('div', 'bg-card' + (isHi(c.owner, p) ? ' hi' : '')), shot = mk('div', 'bg-shot'), initials = c.player.split(/\s+/).map((s) => s[0]).slice(0, 2).join('');
      if (c.espnId) {
        const img = document.createElement('img');
        img.alt = c.player; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.src = 'https://a.espncdn.com/i/headshots/nba/players/full/' + c.espnId + '.png';
        img.onerror = () => { shot.replaceChildren(document.createTextNode(initials)); };
        shot.appendChild(img);
      } else shot.textContent = initials;
      const body = mk('div', 'bg-body'), line = mk('div', 'bg-line');
      line.append(mk('b', null, '$' + c.value), document.createTextNode(' value · '), mk('b', null, String(c.days)), document.createTextNode(' of ' + c.of + ' days out'));
      body.append(mk('div', 'bg-team', c.owner || 'Free agent'), mk('div', 'bg-player', c.player), line,
        mk('div', 'bg-meta', (c.current ? 'Out now' + (c.note ? ' (' + c.note.toLowerCase() + ')' : '') : 'Last out ' + fd(pd(c.last))) + (c.paid != null ? ' · drafted for $' + c.paid : '')));
      card.append(shot, body);
      grid.appendChild(card);
    });
    el.replaceChildren(grid);
  });
})();
