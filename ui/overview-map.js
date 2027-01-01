import {
  fmtInt,
  fmtTimestamp,
  findingKindLabel,
  isGoodSideKind,
  patternToText,
} from './format.js';

function readThemePalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return {
    paper: v('--map-paper', '#f4f7f5'),
    plankBg: v('--map-plank-bg', '#eef3f0'),
    border: v('--border-subtle', '#c5d1cb'),
    hairline: v('--map-hairline', 'rgba(19, 34, 29, 0.08)'),
    ink: v('--ink-primary', '#13221d'),
    inkMuted: v('--ink-muted', '#4d645b'),
    grain: v('--map-grain', '#264239'),
    grainGood: v('--map-grain-good', '#1a685e'),
    resin: v('--resin-mark', '#d9480f'),
    resinCore: v('--resin-core', '#ff7b3d'),
    resinWash: v('--resin-wash', 'rgba(217, 72, 15, 0.14)'),
    good: v('--good-mark', '#147a6d'),
    goodWash: v('--good-wash', 'rgba(20, 122, 109, 0.14)'),
    badgeBg: v('--map-badge-bg', '#13221d'),
    badgeFg: v('--map-badge-fg', '#f7f9f8'),
    crosshair: v('--map-crosshair', 'rgba(19, 34, 29, 0.45)'),
    divLine: v('--resin-text', '#b83b0a'),
  };
}

export class OverviewMap {
  constructor(deps) {
    this.stage = document.getElementById('map-stage');
    this.canvas = document.getElementById('overview-canvas');
    this.tooltip = document.getElementById('map-tooltip');
    this.readout = document.getElementById('map-readout-text');
    this.srSummary = document.getElementById('map-sr-summary');
    this.legendGood = document.getElementById('legend-good');
    this.legendDiv = document.getElementById('legend-divergence');

    this.onSelectLine = deps.onSelectLine;
    this.onSelectFinding = deps.onSelectFinding;
    this.onSelectPattern = deps.onSelectPattern;

    this.report = null;
    this.grids = { a: null, b: null };
    this.rows = [];
    this.patternById = new Map();
    this.findingByPattern = new Map();
    this.findingRank = new Map();
    this.selectedFindingId = null;
    this.selectedPatternId = null;

    this.layout = null;
    this.knots = [];
    this.hover = null;
    this.kbCursor = null;
    this.hasFocus = false;

    this.bindEvents();
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.stage);
  }

  bindEvents() {
    this.canvas.addEventListener('pointermove', (ev) => this.handlePointerMove(ev));
    this.canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.tooltip.hidden = true;
      this.updateReadout(null);
      this.draw();
    });
    this.canvas.addEventListener('click', (ev) => this.handleClick(ev));

    this.canvas.addEventListener('focus', () => {
      this.hasFocus = true;
      if (!this.kbCursor && this.layout) {
        this.kbCursor = this.defaultCursor();
      }
      this.updateReadout(this.kbCursor);
      this.draw();
    });
    this.canvas.addEventListener('blur', () => {
      this.hasFocus = false;
      this.draw();
    });
    this.canvas.addEventListener('keydown', (ev) => this.handleKeyDown(ev));
  }

  setData(report, grids) {
    this.report = report;
    this.grids = grids || { a: null, b: null };
    this.patternById.clear();
    this.findingByPattern.clear();
    this.findingRank.clear();
    this.hover = null;
    this.kbCursor = null;
    this.tooltip.hidden = true;

    if (report) {
      for (const p of report.patterns) {
        this.patternById.set(p.id, p);
      }
      report.findings.forEach((f, i) => {
        const rank = i + 1;
        this.findingRank.set(f.id, rank);
        if (f.pattern != null && !this.findingByPattern.has(f.pattern)) {
          this.findingByPattern.set(f.pattern, { finding: f, rank });
        }
      });
    }

    this.rows = this.buildUnifiedRows();
    this.legendGood.hidden = !(report && report.mode === 'compare');
    this.legendDiv.hidden = !(report && report.mode === 'compare' && report.divergence);
    this.updateAccessibleSummary();
    this.draw();
  }

  setSelection({ findingId, patternId }) {
    this.selectedFindingId = findingId ?? null;
    this.selectedPatternId = patternId ?? null;
    this.draw();
  }

  buildUnifiedRows() {
    const gA = this.grids.a;
    const gB = this.grids.b;
    if (gB && gA) {
      // Contract: in compare mode both grids share identical rows in the same order.
      // Still merge safely if a custom source ever differs.
      const seen = new Set();
      const out = [];
      for (const id of gB.rows) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      for (const id of gA.rows) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
      return out;
    }
    if (gB) return Array.from(gB.rows);
    if (gA) return Array.from(gA.rows);
    return [];
  }

  updateAccessibleSummary() {
    if (!this.report) {
      this.srSummary.textContent = '';
      this.canvas.setAttribute('aria-label', 'Log grain overview map');
      return;
    }
    const r = this.report;
    const modeDesc = r.mode === 'compare'
      ? `Two aligned planks comparing good run ${r.sources.a?.name || ''} above bad run ${r.sources.b.name}.`
      : `Single plank for ${r.sources.b.name}.`;
    const findDesc = r.findings.length > 0
      ? `${r.findings.length} findings marked as knots. Top finding: ${r.findings[0].headline}.`
      : 'No findings marked.';
    const text = `${modeDesc} ${this.rows.length} pattern rows shown. ${findDesc} All findings are listed below.`;
    this.srSummary.textContent = text;
    this.canvas.setAttribute('aria-label', `Log grain overview map. ${findDesc}`);
  }

  computeLayout(cssW) {
    const isCompare = !!(this.report && this.report.mode === 'compare' && this.grids.a);
    const padLeft = cssW < 520 ? 10 : 16;
    const padRight = cssW < 520 ? 10 : 16;
    const padTop = 26;
    const axisH = 28;
    const seamH = isCompare ? 30 : 0;
    const plotW = Math.max(120, cssW - padLeft - padRight);

    const planks = [];
    let cssH;
    if (isCompare) {
      const plankH = cssW < 520 ? 124 : 158;
      cssH = padTop + plankH + seamH + plankH + axisH;
      planks.push({ side: 'a', label: 'Good run', x: padLeft, y: padTop, w: plotW, h: plankH });
      planks.push({ side: 'b', label: 'Bad run', x: padLeft, y: padTop + plankH + seamH, w: plotW, h: plankH });
    } else {
      const plankH = cssW < 520 ? 176 : 236;
      cssH = padTop + plankH + axisH;
      planks.push({ side: 'b', label: 'Log grain', x: padLeft, y: padTop, w: plotW, h: plankH });
    }

    return { cssW, cssH, padLeft, padRight, padTop, seamH, axisH, plotW, isCompare, planks };
  }

  lineToX(side, lineNo, plank) {
    const src = this.report?.sources?.[side];
    const total = src?.lines || 0;
    if (!total || !lineNo) return plank.x;
    const frac = Math.max(0, Math.min(1, (lineNo - 1) / Math.max(1, total - 1)));
    return plank.x + frac * plank.w;
  }

  draw() {
    if (!this.report) return;
    const rect = this.stage.getBoundingClientRect();
    const cssW = Math.max(260, Math.floor(rect.width));
    const layout = this.computeLayout(cssW);
    this.layout = layout;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.round(layout.cssW * dpr);
    this.canvas.height = Math.round(layout.cssH * dpr);
    this.canvas.style.width = `${layout.cssW}px`;
    this.canvas.style.height = `${layout.cssH}px`;

    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const pal = readThemePalette();
    ctx.fillStyle = pal.paper;
    ctx.fillRect(0, 0, layout.cssW, layout.cssH);

    const numRows = this.rows.length;
    const rowIndexMap = new Map();
    this.rows.forEach((id, idx) => rowIndexMap.set(id, idx));

    const fontSans = '600 11px system-ui, -apple-system, "Segoe UI", sans-serif';
    const fontMono = '500 10.5px ui-monospace, "Cascadia Mono", Consolas, monospace';

    // Draw each plank background, subtle grain hairlines, and pattern streaks
    for (const plank of layout.planks) {
      const grid = this.grids[plank.side];
      const src = this.report.sources[plank.side];

      // Plank plate label above top-left
      ctx.font = fontSans;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = plank.side === 'a' ? pal.good : (layout.isCompare ? pal.divLine : pal.inkMuted);
      const labelY = plank.y - 7;
      ctx.fillText(plank.label.toUpperCase(), plank.x, labelY);

      if (src) {
        ctx.font = fontMono;
        ctx.textAlign = 'right';
        ctx.fillStyle = pal.inkMuted;
        ctx.fillText(`${fmtInt(src.lines)} lines`, plank.x + plank.w, labelY);
      }

      // Plank interior fill
      ctx.fillStyle = pal.plankBg;
      ctx.fillRect(plank.x, plank.y, plank.w, plank.h);

      // Hover row highlight band across planks
      const activeCursor = this.hover || (this.hasFocus ? this.kbCursor : null);
      if (activeCursor && !activeCursor.knot && numRows > 0 && activeCursor.rowIdx < numRows) {
        const rowH = plank.h / numRows;
        const ry = plank.y + activeCursor.rowIdx * rowH;
        const bandH = Math.max(4, rowH);
        ctx.fillStyle = pal.hairline;
        ctx.fillRect(plank.x, ry - (bandH - rowH) / 2, plank.w, bandH);
      }

      // Selected row highlight band
      const selPatId = this.getSelectedPatternId();
      if (selPatId != null && rowIndexMap.has(selPatId) && numRows > 0) {
        const rIdx = rowIndexMap.get(selPatId);
        const rowH = plank.h / numRows;
        const ry = plank.y + rIdx * rowH;
        const bandH = Math.max(5, rowH);
        const fInfo = this.findingByPattern.get(selPatId);
        const useGood = fInfo && isGoodSideKind(fInfo.finding.kind) && plank.side === 'a';
        ctx.fillStyle = useGood ? pal.goodWash : pal.resinWash;
        ctx.fillRect(plank.x, ry - (bandH - rowH) / 2, plank.w, bandH);
        // Subtle left edge tick
        ctx.fillStyle = useGood ? pal.good : pal.resin;
        ctx.fillRect(plank.x, ry - (bandH - rowH) / 2, 3, bandH);
      }

      // Subtle engraved horizontal guides
      if (numRows > 1 && numRows <= 48) {
        ctx.strokeStyle = pal.hairline;
        ctx.lineWidth = 1;
        ctx.beginPath();
        const rowH = plank.h / numRows;
        for (let r = 1; r < numRows; r += 1) {
          const y = Math.round(plank.y + r * rowH) + 0.5;
          ctx.moveTo(plank.x, y);
          ctx.lineTo(plank.x + plank.w, y);
        }
        ctx.stroke();
      }

      if (!grid || grid.columns === 0 || numRows === 0 || !src || src.lines === 0) {
        ctx.font = fontSans;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = pal.inkMuted;
        ctx.fillText('No log entries', plank.x + plank.w / 2, plank.y + plank.h / 2);
      } else {
        this.drawPlankGrain(ctx, plank, grid, rowIndexMap, pal);
      }

      // Crisp scientific plate border
      ctx.strokeStyle = pal.border;
      ctx.lineWidth = 1;
      ctx.strokeRect(plank.x + 0.5, plank.y + 0.5, plank.w - 1, plank.h - 1);
    }

    // Draw divergence cut line across both planks in compare mode
    if (layout.isCompare && this.report.divergence) {
      this.drawDivergence(ctx, layout, pal);
    }

    // Draw knots (findings) + top numbered badges
    this.knots = this.drawKnots(ctx, layout, rowIndexMap, pal);

    // Draw bottom axis (line numbers + UTC timestamps)
    this.drawAxis(ctx, layout, pal, fontMono);

    // Draw active hover or keyboard focus crosshair
    const active = this.hover || (this.hasFocus ? this.kbCursor : null);
    if (active) {
      this.drawCursor(ctx, layout, active, pal);
    }
  }

  getSelectedPatternId() {
    if (this.selectedPatternId != null) return this.selectedPatternId;
    if (this.selectedFindingId != null && this.report) {
      const f = this.report.findings.find((item) => item.id === this.selectedFindingId);
      if (f && f.pattern != null) return f.pattern;
    }
    return null;
  }

  drawPlankGrain(ctx, plank, grid, rowIndexMap, pal) {
    const cols = grid.columns;
    const numRows = this.rows.length;
    const colW = plank.w / cols;
    const rowH = plank.h / numRows;

    // Build quick lookup from grid row index to unified row index
    const gridRows = grid.rows;
    let globalMax = 1;
    for (let i = 0; i < grid.counts.length; i += 1) {
      if (grid.counts[i] > globalMax) globalMax = grid.counts[i];
    }
    const logMax = Math.log1p(globalMax);

    for (let gr = 0; gr < gridRows.length; gr += 1) {
      const patId = gridRows[gr];
      const uRow = rowIndexMap.get(patId);
      if (uRow == null) continue;

      const fInfo = this.findingByPattern.get(patId);
      const isFinding = !!fInfo;
      const isSelected = patId === this.getSelectedPatternId();
      const cy = plank.y + (uRow + 0.5) * rowH;

      let baseColor = plank.side === 'a' ? pal.grainGood : pal.grain;
      if (isFinding) {
        if (isGoodSideKind(fInfo.finding.kind)) {
          baseColor = plank.side === 'a' ? pal.good : pal.resin;
        } else {
          baseColor = plank.side === 'b' ? pal.resin : pal.grainGood;
        }
      }

      const rowOffset = gr * cols;
      for (let c = 0; c < cols; c += 1) {
        const count = grid.counts[rowOffset + c];
        if (count === 0) continue;

        // Log scaling ensures 1 hit in a million stays clearly visible
        const norm = logMax > 0 ? Math.log1p(count) / logMax : 1;
        const x = plank.x + c * colW;
        const minW = isFinding ? 3 : 1.5;
        const w = Math.max(minW, colW + 0.4);
        const minH = isFinding ? 3 : 1.4;
        const maxH = Math.max(minH, Math.min(rowH * 0.78, isFinding ? 6 : 4.2));
        const h = minH + norm * (maxH - minH);

        const alpha = isFinding
          ? (isSelected ? 0.98 : 0.65 + norm * 0.33)
          : (isSelected ? 0.92 : 0.28 + norm * 0.62);

        ctx.globalAlpha = Math.min(1, alpha);
        ctx.fillStyle = baseColor;
        ctx.fillRect(x, cy - h / 2, w, h);
      }
    }
    ctx.globalAlpha = 1;
  }

  drawDivergence(ctx, layout, pal) {
    const div = this.report.divergence;
    const plankA = layout.planks[0];
    const plankB = layout.planks[1];
    const lineA = div.a?.line || div.shared?.a || 0;
    const lineB = div.b?.line || div.shared?.b || 0;
    if (!lineA && !lineB) return;

    const xA = this.lineToX('a', lineA || lineB, plankA);
    const xB = this.lineToX('b', lineB || lineA, plankB);

    ctx.save();
    ctx.strokeStyle = pal.divLine;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);

    // Line through good plank
    ctx.beginPath();
    ctx.moveTo(xA, plankA.y);
    ctx.lineTo(xA, plankA.y + plankA.h);
    ctx.stroke();

    // Line through bad plank
    ctx.beginPath();
    ctx.moveTo(xB, plankB.y);
    ctx.lineTo(xB, plankB.y + plankB.h);
    ctx.stroke();

    // Connector across the seam
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(xA, plankA.y + plankA.h);
    ctx.lineTo(xB, plankB.y);
    ctx.stroke();

    // Crisp pill label in the center seam, positioned away from the left "BAD RUN" label
    const midX = (xA + xB) / 2;
    const midY = plankA.y + plankA.h + layout.seamH / 2;
    const label = 'Part ways';
    ctx.font = '600 10px system-ui, -apple-system, "Segoe UI", sans-serif';
    const tw = ctx.measureText(label).width;
    const pw = tw + 14;
    const ph = 17;
    const minLeft = plankA.x + 76 + pw / 2;
    const maxRight = plankA.x + plankA.w - 88 - pw / 2;
    const clampedX = Math.max(minLeft, Math.min(maxRight, midX));

    if (Math.abs(clampedX - midX) > pw / 2) {
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(clampedX - pw / 2, midY);
      ctx.stroke();
    }

    ctx.fillStyle = pal.paper;
    ctx.fillRect(clampedX - pw / 2, midY - ph / 2, pw, ph);
    ctx.strokeStyle = pal.divLine;
    ctx.lineWidth = 1;
    ctx.strokeRect(clampedX - pw / 2 + 0.5, midY - ph / 2 + 0.5, pw - 1, ph - 1);

    ctx.fillStyle = pal.divLine;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, clampedX, midY + 0.5);
    ctx.restore();
  }

  drawKnots(ctx, layout, rowIndexMap, pal) {
    const knots = [];
    const findings = this.report.findings;
    if (!findings || findings.length === 0) return knots;

    const numRows = Math.max(1, this.rows.length);
    const plankMap = new Map(layout.planks.map((p) => [p.side, p]));
    const placedBadges = [];
    const pendingBadges = [];

    // Pass 1: draw all knot rings, cores, gap lines, and missing echoes
    findings.forEach((f, idx) => {
      const rank = idx + 1;
      const isSelected = f.id === this.selectedFindingId;
      const goodSide = isGoodSideKind(f.kind) && plankMap.has('a') && f.line.a > 0;
      const side = goodSide ? 'a' : (f.line.b > 0 || !plankMap.has('a') ? 'b' : 'a');
      const plank = plankMap.get(side);
      if (!plank) return;

      const lineNo = f.line[side] || f.line.b || f.line.a || 1;
      const x = Math.max(plank.x + 5, Math.min(plank.x + plank.w - 5, this.lineToX(side, lineNo, plank)));

      let y;
      if (f.pattern != null && rowIndexMap.has(f.pattern)) {
        const rIdx = rowIndexMap.get(f.pattern);
        y = plank.y + (rIdx + 0.5) * (plank.h / numRows);
      } else {
        y = plank.y + plank.h * 0.5;
      }

      const scoreNorm = Math.max(0, Math.min(1, (f.score || 50) / 100));
      const rOuter = 3.5 + scoreNorm * 3.8 + (isSelected ? 1.8 : 0);
      const rCore = Math.max(2, rOuter * 0.48);
      const color = goodSide ? pal.good : pal.resin;

      ctx.save();
      if (f.kind === 'gap') {
        ctx.strokeStyle = color;
        ctx.lineWidth = isSelected ? 2 : 1.3;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x, plank.y + 2);
        ctx.lineTo(x, plank.y + plank.h - 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Concentric woodcut knot cross-section
      ctx.beginPath();
      ctx.arc(x, y, rOuter + 1.4, 0, Math.PI * 2);
      ctx.fillStyle = pal.plankBg;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, rOuter, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? 2.2 : 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, rCore, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (f.kind === 'gone' && plankMap.has('b') && f.pattern != null && rowIndexMap.has(f.pattern)) {
        const plankB = plankMap.get('b');
        const rIdx = rowIndexMap.get(f.pattern);
        const yB = plankB.y + (rIdx + 0.5) * (plankB.h / numRows);
        const xB = Math.max(plankB.x + 5, Math.min(plankB.x + plankB.w - 5, this.lineToX('a', lineNo, plankB)));
        ctx.beginPath();
        ctx.arc(xB, yB, rOuter * 0.85, 0, Math.PI * 2);
        ctx.strokeStyle = pal.resin;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();

      if (rank <= 10 || isSelected) {
        pendingBadges.push({ rank, isSelected, x, y, rOuter, color, plank });
      }

      knots.push({ x, y, r: Math.max(10, rOuter + 5), finding: f, rank, side, line: lineNo });
    });

    // Pass 2: place and draw numbered plate callout badges on top (selected badge always last)
    pendingBadges.sort((a, b) => (a.isSelected === b.isSelected ? a.rank - b.rank : (a.isSelected ? -1 : 1)));
    const drawnBadges = [];
    for (const item of pendingBadges) {
      const { rank, isSelected, x, y, rOuter, color, plank } = item;
      const br = 8.2;
      const offset = rOuter + br + 2.5;
      const candidates = [
        [x + offset, y],
        [x - offset, y],
        [x + offset * 0.82, y - offset * 0.88],
        [x - offset * 0.82, y - offset * 0.88],
        [x + offset * 0.82, y + offset * 0.88],
        [x - offset * 0.82, y + offset * 0.88],
        [x, y - offset],
        [x, y + offset],
      ];

      let chosen = null;
      for (const [cx, cy] of candidates) {
        const bx = Math.max(plank.x + br + 2, Math.min(plank.x + plank.w - br - 2, cx));
        const by = Math.max(plank.y + br + 2, Math.min(plank.y + plank.h - br - 2, cy));
        const collides = placedBadges.some((b) => Math.hypot(b.x - bx, b.y - by) < 17.5);
        if (!collides || isSelected) {
          chosen = { x: bx, y: by };
          break;
        }
      }

      if (chosen) {
        placedBadges.push(chosen);
        drawnBadges.push({ ...item, bx: chosen.x, by: chosen.y, br });
      }
    }

    // Draw non-selected badges first, then selected badge on top
    drawnBadges.sort((a, b) => (a.isSelected === b.isSelected ? 0 : (a.isSelected ? 1 : -1)));
    for (const b of drawnBadges) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(b.bx, b.by, b.br, 0, Math.PI * 2);
      ctx.fillStyle = b.isSelected ? b.color : pal.badgeBg;
      ctx.fill();
      ctx.strokeStyle = pal.plankBg;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.font = '700 10px ui-monospace, "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = b.isSelected ? '#ffffff' : pal.badgeFg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(b.rank), b.bx, b.by + 0.5);
      ctx.restore();
    }

    return knots;
  }

  drawAxis(ctx, layout, pal, fontMono) {
    const bottomPlank = layout.planks[layout.planks.length - 1];
    const grid = this.grids[bottomPlank.side];
    const src = this.report.sources[bottomPlank.side];
    const yTop = bottomPlank.y + bottomPlank.h;

    ctx.save();
    ctx.font = fontMono;
    ctx.fillStyle = pal.inkMuted;
    ctx.strokeStyle = pal.border;
    ctx.lineWidth = 1;
    ctx.textBaseline = 'top';

    const hasDate = src?.clock === 'date';
    const sampleLabel = hasDate ? '2026-03-14 00:00:00' : '00:00:00';
    const minSpacing = Math.max(84, ctx.measureText(sampleLabel).width + 26);
    const maxTicks = Math.max(2, Math.min(7, Math.floor(bottomPlank.w / minSpacing) + 1));
    const useShortTime = hasDate && bottomPlank.w < 980;

    let lastRightEdge = -Infinity;
    const lastDatePrefix = { value: '' };

    for (let i = 0; i < maxTicks; i += 1) {
      const frac = maxTicks === 1 ? 0 : i / (maxTicks - 1);
      const x = bottomPlank.x + frac * bottomPlank.w;

      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yTop);
      ctx.lineTo(Math.round(x) + 0.5, yTop + 4);
      ctx.stroke();

      let label = '';
      if (grid && grid.columns > 0 && src && src.lines > 0) {
        const col = Math.min(grid.columns - 1, Math.floor(frac * (grid.columns - 1)));
        const t = grid.columnTime ? grid.columnTime[col] : NaN;
        const ts = src.clock && Number.isFinite(t) ? fmtTimestamp(t, src.clock) : '';
        if (ts) {
          if (src.clock === 'date') {
            const datePart = ts.slice(0, 10);
            const timePart = ts.slice(11);
            if (useShortTime) {
              label = timePart;
            } else if (i === 0 || datePart !== lastDatePrefix.value) {
              label = ts;
              lastDatePrefix.value = datePart;
            } else {
              label = timePart;
            }
          } else {
            label = ts;
          }
        } else {
          const line = i === maxTicks - 1 ? src.lines : (grid.columnLine[col] || 1);
          label = `L${fmtInt(line)}`;
        }
      }

      if (label) {
        const w = ctx.measureText(label).width;
        const align = i === 0 ? 'left' : i === maxTicks - 1 ? 'right' : 'center';
        const leftEdge = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
        const rightEdge = leftEdge + w;

        // Skip intermediate labels that would collide with neighbors
        if (i !== 0 && leftEdge < lastRightEdge + 12) continue;
        if (i !== maxTicks - 1 && rightEdge > bottomPlank.x + bottomPlank.w - 4) continue;

        ctx.textAlign = align;
        ctx.fillText(label, x, yTop + 7);
        lastRightEdge = rightEdge;
      }
    }
    ctx.restore();
  }

  drawCursor(ctx, layout, cursor, pal) {
    const plank = layout.planks.find((p) => p.side === cursor.side);
    if (!plank) return;
    const grid = this.grids[cursor.side];
    if (!grid || grid.columns === 0) return;

    const colW = plank.w / grid.columns;
    const x = plank.x + (cursor.col + 0.5) * colW;
    const numRows = Math.max(1, this.rows.length);
    const rowH = plank.h / numRows;
    const y = plank.y + (cursor.rowIdx + 0.5) * rowH;

    ctx.save();
    ctx.strokeStyle = pal.crosshair;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(x) + 0.5, plank.y);
    ctx.lineTo(Math.round(x) + 0.5, plank.y + plank.h);
    ctx.stroke();

    const boxW = Math.max(6, colW + 2);
    const boxH = Math.max(6, rowH + 2);
    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - boxW / 2, y - boxH / 2, boxW, boxH);
    ctx.restore();
  }

  hitTest(clientX, clientY) {
    if (!this.layout || !this.report) return null;
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    // Check numbered/finding knots first for easy clicking
    let nearestKnot = null;
    let bestDist = Infinity;
    for (const k of this.knots) {
      const d = Math.hypot(x - k.x, y - k.y);
      if (d <= k.r && d < bestDist) {
        bestDist = d;
        nearestKnot = k;
      }
    }

    const plank = this.layout.planks.find(
      (p) => x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h
    );
    if (!plank && !nearestKnot) return null;

    const activePlank = plank || this.layout.planks.find((p) => p.side === nearestKnot.side);
    const grid = this.grids[activePlank.side];
    if (!grid || grid.columns === 0 || this.rows.length === 0) {
      if (nearestKnot) {
        return { side: nearestKnot.side, rowIdx: 0, col: 0, knot: nearestKnot, x, y };
      }
      return null;
    }

    const col = Math.max(0, Math.min(grid.columns - 1, Math.floor(((x - activePlank.x) / activePlank.w) * grid.columns)));
    const rowIdx = Math.max(0, Math.min(this.rows.length - 1, Math.floor(((y - activePlank.y) / activePlank.h) * this.rows.length)));
    return { side: activePlank.side, rowIdx, col, knot: nearestKnot, x, y };
  }

  describeCursor(cur) {
    if (!cur || !this.report) return null;
    if (cur.knot) {
      const { finding, rank, side, line } = cur.knot;
      const pat = finding.pattern != null ? this.patternById.get(finding.pattern) : null;
      return {
        side,
        line,
        count: pat ? pat.count[side] : null,
        time: '',
        finding,
        rank,
        pattern: pat,
        patternText: pat ? patternToText(pat.parts, pat.slots) : finding.headline,
      };
    }

    const grid = this.grids[cur.side];
    const src = this.report.sources[cur.side];
    if (!grid || !src) return null;

    const patId = this.rows[cur.rowIdx];
    const gr = grid.rows.indexOf(patId);
    const idx = gr >= 0 ? gr * grid.columns + cur.col : -1;
    const count = idx >= 0 ? grid.counts[idx] : 0;
    const firstLine = idx >= 0 ? grid.first[idx] : 0;
    const line = firstLine || grid.columnLine[cur.col] || 1;
    const rawTime = grid.columnTime ? grid.columnTime[cur.col] : NaN;
    const time = src.clock && Number.isFinite(rawTime) ? fmtTimestamp(rawTime, src.clock) : '';
    const pat = patId >= 0 ? this.patternById.get(patId) : null;
    const fInfo = patId >= 0 ? this.findingByPattern.get(patId) : null;
    const patternText = pat
      ? patternToText(pat.parts, pat.slots)
      : (patId === -1 ? 'Other less-frequent patterns' : '');

    return {
      side: cur.side,
      line,
      count,
      time,
      finding: fInfo?.finding || null,
      rank: fInfo?.rank || null,
      pattern: pat,
      patternText,
    };
  }

  updateReadout(cur) {
    const info = this.describeCursor(cur);
    if (!info) {
      this.readout.textContent = 'Hover or use arrow keys on the map to inspect a slice. Click or press Enter to open that line.';
      return;
    }
    const sideName = this.report.mode === 'compare'
      ? (info.side === 'a' ? 'Good run' : 'Bad run')
      : 'Log';
    const pieces = [sideName, `Line ${fmtInt(info.line)}`];
    if (info.time) pieces.push(info.time);
    if (info.count != null) pieces.push(`${fmtInt(info.count)} in slice`);
    if (info.finding) pieces.push(`Finding #${info.rank}: ${info.finding.headline}`);
    else if (info.patternText) pieces.push(info.patternText);
    this.readout.textContent = pieces.join(' · ');
  }

  renderTooltip(cur) {
    const info = this.describeCursor(cur);
    if (!info) {
      this.tooltip.hidden = true;
      return;
    }

    this.tooltip.textContent = '';

    const head = document.createElement('div');
    head.className = 'tip-head';
    const sideSpan = document.createElement('span');
    sideSpan.className = info.side === 'a' ? 'tip-side tip-good' : 'tip-side tip-bad';
    sideSpan.textContent = this.report.mode === 'compare'
      ? (info.side === 'a' ? 'Good run' : 'Bad run')
      : 'Log';
    head.appendChild(sideSpan);

    if (info.finding) {
      const badge = document.createElement('span');
      badge.className = 'tip-badge';
      badge.textContent = `#${info.rank} ${findingKindLabel(info.finding.kind)}`;
      head.appendChild(badge);
    }
    this.tooltip.appendChild(head);

    if (info.finding) {
      const hl = document.createElement('div');
      hl.className = 'tip-headline';
      hl.textContent = info.finding.headline;
      this.tooltip.appendChild(hl);
    }

    if (info.patternText) {
      const patEl = document.createElement('div');
      patEl.className = 'tip-pattern';
      patEl.textContent = info.patternText.length > 110
        ? `${info.patternText.slice(0, 107)}...`
        : info.patternText;
      this.tooltip.appendChild(patEl);
    }

    const meta = document.createElement('div');
    meta.className = 'tip-meta';
    const parts = [`Line ${fmtInt(info.line)}`];
    if (info.count != null) parts.push(`${fmtInt(info.count)} ${info.count === 1 ? 'hit' : 'hits'}`);
    if (info.time) parts.push(info.time);
    meta.textContent = parts.join(' · ');
    this.tooltip.appendChild(meta);

    this.tooltip.hidden = false;

    const stageW = this.layout.cssW;
    const stageH = this.layout.cssH;
    const tipW = this.tooltip.offsetWidth || 220;
    const tipH = this.tooltip.offsetHeight || 72;
    let left = cur.x + 14;
    if (left + tipW > stageW - 8) left = Math.max(8, cur.x - tipW - 14);
    let top = cur.y - tipH - 10;
    if (top < 6) top = Math.min(stageH - tipH - 6, cur.y + 14);

    this.tooltip.style.left = `${Math.round(left)}px`;
    this.tooltip.style.top = `${Math.round(top)}px`;
  }

  handlePointerMove(ev) {
    const hit = this.hitTest(ev.clientX, ev.clientY);
    this.hover = hit;
    this.canvas.style.cursor = hit ? 'pointer' : 'default';
    if (hit) {
      this.renderTooltip(hit);
      this.updateReadout(hit);
    } else {
      this.tooltip.hidden = true;
      this.updateReadout(null);
    }
    this.draw();
  }

  handleClick(ev) {
    const hit = this.hitTest(ev.clientX, ev.clientY);
    if (!hit) return;
    this.activateCursor(hit);
  }

  defaultCursor() {
    const side = this.layout?.planks?.[this.layout.planks.length - 1]?.side || 'b';
    const grid = this.grids[side];
    const cols = grid ? grid.columns : 1;
    const selPat = this.getSelectedPatternId();
    const rowIdx = selPat != null && this.rows.includes(selPat) ? this.rows.indexOf(selPat) : 0;
    return { side, rowIdx, col: Math.floor(cols / 2), knot: null };
  }

  handleKeyDown(ev) {
    if (!this.layout || !this.report) return;
    if (!this.kbCursor) this.kbCursor = this.defaultCursor();
    const cur = { ...this.kbCursor, knot: null };
    const grid = this.grids[cur.side];
    const cols = Math.max(1, grid ? grid.columns : 1);
    const numRows = Math.max(1, this.rows.length);
    const stepCol = ev.shiftKey ? Math.max(1, Math.floor(cols / 16)) : Math.max(1, Math.floor(cols / 40));

    if (ev.key === 'ArrowRight') {
      ev.preventDefault();
      cur.col = Math.min(cols - 1, cur.col + stepCol);
    } else if (ev.key === 'ArrowLeft') {
      ev.preventDefault();
      cur.col = Math.max(0, cur.col - stepCol);
    } else if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      if (cur.rowIdx < numRows - 1) {
        cur.rowIdx += 1;
      } else if (this.layout.isCompare && cur.side === 'a') {
        cur.side = 'b';
        cur.rowIdx = 0;
      }
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (cur.rowIdx > 0) {
        cur.rowIdx -= 1;
      } else if (this.layout.isCompare && cur.side === 'b') {
        cur.side = 'a';
        cur.rowIdx = numRows - 1;
      }
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      this.activateCursor(cur);
      return;
    } else {
      return;
    }

    this.kbCursor = cur;
    this.updateReadout(cur);
    this.draw();
  }

  activateCursor(cur) {
    const info = this.describeCursor(cur);
    if (!info) return;
    if (info.finding) {
      this.onSelectFinding(info.finding.id, { jumpLine: info.line, jumpSide: info.side });
    } else if (info.pattern) {
      this.onSelectPattern(info.pattern.id, { jumpLine: info.line, jumpSide: info.side });
    } else {
      this.onSelectLine(info.side, info.line);
    }
  }
}
