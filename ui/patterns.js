import {
  fmtInt,
  levelLabel,
  levelRank,
  patternToText,
  renderPatternParts,
} from './format.js';

const ROW_HEIGHT = 64;
const OVERSCAN = 6;
const MAX_VIRTUAL_HEIGHT = 1280000;

export class PatternsView {
  constructor(deps) {
    this.filterInput = document.getElementById('pattern-filter');
    this.levelSelect = document.getElementById('pattern-level');
    this.presenceWrap = document.getElementById('pattern-presence-wrap');
    this.presenceSelect = document.getElementById('pattern-presence');
    this.sortSelect = document.getElementById('pattern-sort');
    this.matchCountEl = document.getElementById('pattern-match-count');

    this.viewport = document.getElementById('patterns-viewport');
    this.spacer = document.getElementById('patterns-spacer');
    this.rowsEl = document.getElementById('patterns-rows');

    this.onSelectPattern = deps.onSelectPattern;

    this.report = null;
    this.grids = { a: null, b: null };
    this.searchIndex = new Map();
    this.sparkByPattern = new Map();
    this.filtered = [];
    this.selectedPatternId = null;

    this.bindEvents();
  }

  bindEvents() {
    this.filterInput.addEventListener('input', () => this.applyFilters());
    this.levelSelect.addEventListener('change', () => this.applyFilters());
    this.presenceSelect.addEventListener('change', () => this.applyFilters());
    this.sortSelect.addEventListener('change', () => this.applyFilters());
    this.viewport.addEventListener('scroll', () => this.renderVisible());
    window.addEventListener('resize', () => {
      if (this.report) this.renderVisible();
    });
  }

  setData(report, grids) {
    this.report = report;
    this.grids = grids || { a: null, b: null };
    this.searchIndex.clear();
    this.sparkByPattern.clear();

    const isCompare = report?.mode === 'compare';
    this.presenceWrap.hidden = !isCompare;
    if (!isCompare) this.presenceSelect.value = 'all';

    if (report) {
      for (const p of report.patterns) {
        this.searchIndex.set(p.id, patternToText(p.parts, p.slots).toLowerCase());
      }
      this.buildSparklines();
    }

    this.applyFilters();
  }

  setSelection(patternId) {
    this.selectedPatternId = patternId ?? null;
    const buttons = this.rowsEl.querySelectorAll('.pattern-row-btn');
    for (const btn of buttons) {
      const active = Number(btn.dataset.patternId) === this.selectedPatternId;
      btn.classList.toggle('is-selected', active);
      if (active) btn.setAttribute('aria-current', 'true');
      else btn.removeAttribute('aria-current');
    }
  }

  buildSparklines() {
    const gB = this.grids.b;
    const gA = this.grids.a;
    const bins = 24;

    const extract = (grid) => {
      const map = new Map();
      if (!grid || grid.columns === 0) return map;
      const cols = grid.columns;
      for (let r = 0; r < grid.rows.length; r += 1) {
        const pid = grid.rows[r];
        if (pid < 0) continue;
        const arr = new Float32Array(bins);
        let max = 0;
        const rowOff = r * cols;
        for (let c = 0; c < cols; c += 1) {
          const val = grid.counts[rowOff + c];
          if (val > 0) {
            const b = Math.min(bins - 1, Math.floor((c * bins) / cols));
            arr[b] += val;
            if (arr[b] > max) max = arr[b];
          }
        }
        if (max > 0) {
          const logMax = Math.log1p(max);
          for (let b = 0; b < bins; b += 1) {
            arr[b] = arr[b] > 0 ? Math.log1p(arr[b]) / logMax : 0;
          }
          map.set(pid, arr);
        }
      }
      return map;
    };

    const mapB = extract(gB);
    const mapA = extract(gA);
    for (const p of this.report.patterns) {
      const bArr = mapB.get(p.id) || null;
      const aArr = mapA.get(p.id) || null;
      if (bArr || aArr) {
        this.sparkByPattern.set(p.id, { a: aArr, b: bArr });
      }
    }
  }

  applyFilters() {
    if (!this.report) {
      this.filtered = [];
      this.renderVisible();
      return;
    }

    const q = this.filterInput.value.trim().toLowerCase();
    const lvl = this.levelSelect.value;
    const pres = this.presenceSelect.value;
    const sort = this.sortSelect.value;
    const isCompare = this.report.mode === 'compare';

    const list = [];
    for (const p of this.report.patterns) {
      if (lvl !== 'all') {
        if (lvl === 'none' ? p.level !== null : p.level !== lvl) continue;
      }
      if (isCompare && pres !== 'all') {
        if (pres === 'bad' && !(p.count.b > 0 && p.count.a === 0)) continue;
        if (pres === 'good' && !(p.count.a > 0 && p.count.b === 0)) continue;
        if (pres === 'both' && !(p.count.a > 0 && p.count.b > 0)) continue;
      }
      if (q) {
        const text = this.searchIndex.get(p.id) || '';
        if (!text.includes(q)) continue;
      }
      list.push(p);
    }

    if (sort === 'count') {
      list.sort((x, y) => (y.count.b + y.count.a) - (x.count.b + x.count.a));
    } else if (sort === 'first') {
      const firstOf = (p) => {
        if (p.first.b > 0 && p.first.a > 0) return Math.min(p.first.a, p.first.b);
        return p.first.b || p.first.a || Number.MAX_SAFE_INTEGER;
      };
      list.sort((x, y) => firstOf(x) - firstOf(y));
    } else if (sort === 'level') {
      list.sort((x, y) => {
        const d = levelRank(y.level) - levelRank(x.level);
        if (d !== 0) return d;
        return (y.count.b + y.count.a) - (x.count.b + x.count.a);
      });
    }

    this.filtered = list;
    const total = this.report.patterns.length;
    this.matchCountEl.textContent = list.length === total
      ? `${fmtInt(total)} ${total === 1 ? 'pattern' : 'patterns'}`
      : `Showing ${fmtInt(list.length)} of ${fmtInt(total)} patterns`;

    this.viewport.scrollTop = 0;
    const totalHeight = Math.min(list.length * ROW_HEIGHT, MAX_VIRTUAL_HEIGHT);
    this.spacer.style.height = `${Math.max(ROW_HEIGHT, totalHeight)}px`;
    this.renderVisible();
  }

  renderVisible() {
    const total = this.filtered.length;
    if (total === 0) {
      this.rowsEl.style.transform = 'translateY(0px)';
      this.rowsEl.textContent = '';
      const msg = document.createElement('p');
      msg.className = 'patterns-empty';
      msg.textContent = 'No patterns match these filters.';
      this.rowsEl.appendChild(msg);
      return;
    }

    const viewH = this.viewport.clientHeight || 420;
    const spacerH = Math.min(total * ROW_HEIGHT, MAX_VIRTUAL_HEIGHT);
    const maxScroll = Math.max(1, spacerH - viewH);
    const scrollTop = this.viewport.scrollTop;

    let firstIdx;
    if (total * ROW_HEIGHT <= MAX_VIRTUAL_HEIGHT) {
      firstIdx = Math.floor(scrollTop / ROW_HEIGHT);
    } else {
      const frac = Math.max(0, Math.min(1, scrollTop / maxScroll));
      const maxStart = Math.max(0, total - Math.ceil(viewH / ROW_HEIGHT));
      firstIdx = Math.floor(frac * maxStart);
    }

    const start = Math.max(0, firstIdx - OVERSCAN);
    const visibleCount = Math.ceil(viewH / ROW_HEIGHT) + OVERSCAN * 2;
    const end = Math.min(total, start + visibleCount);

    const offsetY = total * ROW_HEIGHT <= MAX_VIRTUAL_HEIGHT
      ? start * ROW_HEIGHT
      : Math.max(0, scrollTop - (firstIdx - start) * ROW_HEIGHT);
    this.rowsEl.style.transform = `translateY(${Math.round(offsetY)}px)`;

    // Preserve focus if user is focused on one of the visible pattern rows
    const focusedPid = document.activeElement?.classList?.contains('pattern-row-btn')
      ? Number(document.activeElement.dataset.patternId)
      : null;

    const isCompare = this.report.mode === 'compare';
    const frag = document.createDocumentFragment();
    let restoreBtn = null;

    for (let i = start; i < end; i += 1) {
      const p = this.filtered[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pattern-row-btn';
      btn.dataset.patternId = String(p.id);
      if (p.id === this.selectedPatternId) {
        btn.classList.add('is-selected');
        btn.setAttribute('aria-current', 'true');
      }
      if (p.id === focusedPid) restoreBtn = btn;

      const meta = document.createElement('div');
      meta.className = 'pattern-row-meta';

      const leftTags = document.createElement('span');
      leftTags.className = 'pattern-row-tags';

      if (p.level) {
        const lvl = document.createElement('span');
        lvl.className = `chip chip-level level-${p.level}`;
        lvl.textContent = levelLabel(p.level);
        leftTags.appendChild(lvl);
      }

      if (isCompare) {
        if (p.count.a === 0 && p.count.b > 0) {
          const tag = document.createElement('span');
          tag.className = 'chip chip-bad';
          tag.textContent = 'Bad only';
          leftTags.appendChild(tag);
        } else if (p.count.b === 0 && p.count.a > 0) {
          const tag = document.createElement('span');
          tag.className = 'chip chip-good';
          tag.textContent = 'Good only';
          leftTags.appendChild(tag);
        }
      }

      const firstLine = p.first.b || p.first.a;
      if (firstLine > 0) {
        const ln = document.createElement('span');
        ln.className = 'pattern-first-line';
        ln.textContent = `L${fmtInt(firstLine)}`;
        leftTags.appendChild(ln);
      }
      meta.appendChild(leftTags);

      const rightMeta = document.createElement('span');
      rightMeta.className = 'pattern-row-right';

      const spark = this.sparkByPattern.get(p.id);
      if (spark) {
        rightMeta.appendChild(this.makeSparklineSvg(spark.b || spark.a, !spark.b && !!spark.a));
      }

      const cnt = document.createElement('span');
      cnt.className = 'pattern-row-count';
      cnt.textContent = isCompare
        ? `${fmtInt(p.count.a)} \u2192 ${fmtInt(p.count.b)}`
        : fmtInt(p.count.b);
      rightMeta.appendChild(cnt);
      meta.appendChild(rightMeta);

      btn.appendChild(meta);

      const textEl = document.createElement('div');
      textEl.className = 'pattern-line pattern-line-compact';
      renderPatternParts(textEl, p.parts, p.slots);
      btn.appendChild(textEl);

      btn.addEventListener('click', () => {
        const side = p.count.b > 0 ? 'b' : 'a';
        const line = p.first[side] || 1;
        this.onSelectPattern(p.id, { jumpSide: side, jumpLine: line });
      });

      frag.appendChild(btn);
    }

    this.rowsEl.textContent = '';
    this.rowsEl.appendChild(frag);
    if (restoreBtn) restoreBtn.focus({ preventScroll: true });
  }

  makeSparklineSvg(bins, isGoodOnly) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 48 12');
    svg.setAttribute('width', '48');
    svg.setAttribute('height', '12');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', isGoodOnly ? 'sparkline sparkline-good' : 'sparkline');

    const w = 48 / bins.length;
    for (let i = 0; i < bins.length; i += 1) {
      const v = bins[i];
      if (v <= 0) continue;
      const h = Math.max(2, Math.round(v * 11));
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', (i * w).toFixed(1));
      rect.setAttribute('y', String(12 - h));
      rect.setAttribute('width', Math.max(1.2, w - 0.5).toFixed(1));
      rect.setAttribute('height', String(h));
      svg.appendChild(rect);
    }
    return svg;
  }
}
