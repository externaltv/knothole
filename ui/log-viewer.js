import { fmtInt } from './format.js';

const ROW_HEIGHT = 22;
const PAGE_SIZE = 120;
const MAX_CACHE_PAGES = 40;
const MAX_SCROLL_HEIGHT = 1000000;

export class LogViewer {
  constructor(deps) {
    this.panel = document.getElementById('log-panel');
    this.workbench = document.getElementById('workbench');
    this.sideTabsWrap = document.getElementById('log-side-tabs');
    this.tabB = document.getElementById('log-tab-b');
    this.tabA = document.getElementById('log-tab-a');
    this.gotoForm = document.getElementById('goto-form');
    this.gotoInput = document.getElementById('goto-line-input');
    this.wrapBtn = document.getElementById('log-wrap-toggle');
    this.expandBtn = document.getElementById('log-expand-toggle');

    this.viewport = document.getElementById('log-viewport');
    this.linesContainer = document.getElementById('log-lines-container');
    this.scrollbar = document.getElementById('log-scrollbar');
    this.scrollbarSpacer = document.getElementById('log-scrollbar-spacer');
    this.statusRange = document.getElementById('log-status-range');
    this.statusFile = document.getElementById('log-status-file');

    this.fetchLines = deps.fetchLines;

    this.report = null;
    this.generation = 0;
    this.side = 'b';
    this.topLine = 1;
    this.highlighted = { side: null, line: 0 };
    this.wrapped = false;
    this.expanded = false;

    this.cache = new Map();
    this.pendingPages = new Set();
    this.placedAt = -1;     // where we put the scrollbar ourselves
    this.wheelRest = 0;
    this.renderRaf = 0;

    this.bindEvents();
  }

  bindEvents() {
    this.tabB.addEventListener('click', () => this.switchSide('b'));
    this.tabA.addEventListener('click', () => this.switchSide('a'));

    this.gotoForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const n = parseInt(this.gotoInput.value, 10);
      if (Number.isFinite(n) && n >= 1) {
        this.goToLine(this.side, n, { highlight: true });
      }
    });

    this.wrapBtn.addEventListener('click', () => {
      this.wrapped = !this.wrapped;
      this.wrapBtn.setAttribute('aria-pressed', this.wrapped ? 'true' : 'false');
      this.viewport.classList.toggle('is-wrapped', this.wrapped);
      this.render();
    });

    this.expandBtn.addEventListener('click', () => {
      this.expanded = !this.expanded;
      this.expandBtn.setAttribute('aria-pressed', this.expanded ? 'true' : 'false');
      this.expandBtn.textContent = this.expanded ? 'Dock' : 'Wide';
      this.workbench.classList.toggle('is-log-expanded', this.expanded);
      this.updateScrollbarMetrics();
      this.render();
    });

    this.scrollbar.addEventListener('scroll', () => {
      // In a huge file one pixel stands for several lines, so our own moves must not be read back.
      if (Math.abs(this.scrollbar.scrollTop - this.placedAt) < 2) return;
      this.placedAt = -1;
      const total = this.totalLines();
      if (total <= 1) return;
      const maxTop = this.maxTopLine();
      const maxScroll = Math.max(1, this.scrollbarSpacer.offsetHeight - this.scrollbar.clientHeight);
      const frac = Math.max(0, Math.min(1, this.scrollbar.scrollTop / maxScroll));
      const nextTop = 1 + Math.round(frac * (maxTop - 1));
      if (nextTop !== this.topLine) {
        this.topLine = nextTop;
        this.scheduleRender();
      }
    });

    this.viewport.addEventListener('wheel', (ev) => {
      if (Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return;
      const unit = ev.deltaMode === 1 ? 1 : ev.deltaMode === 2 ? 1 / this.visibleRows() : ROW_HEIGHT;
      if (this.scrollByPixels((ev.deltaY / unit) * ROW_HEIGHT)) ev.preventDefault();
    }, { passive: false });

    let touchY = null;
    this.viewport.addEventListener('touchstart', (ev) => { touchY = ev.touches[0].clientY; }, { passive: true });
    this.viewport.addEventListener('touchmove', (ev) => {
      const y = ev.touches[0].clientY;
      if (this.scrollByPixels(touchY - y) && ev.cancelable) ev.preventDefault();
      touchY = y;
    }, { passive: false });

    this.viewport.addEventListener('keydown', (ev) => {
      const page = Math.max(1, this.visibleRows() - 2);
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        this.setTopLine(this.topLine + 1);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        this.setTopLine(this.topLine - 1);
      } else if (ev.key === 'PageDown' || ev.key === ' ') {
        ev.preventDefault();
        this.setTopLine(this.topLine + page);
      } else if (ev.key === 'PageUp') {
        ev.preventDefault();
        this.setTopLine(this.topLine - page);
      } else if (ev.key === 'Home') {
        ev.preventDefault();
        this.setTopLine(1);
      } else if (ev.key === 'End') {
        ev.preventDefault();
        this.setTopLine(this.maxTopLine());
      }
    });

    window.addEventListener('resize', () => {
      if (this.report) {
        this.updateScrollbarMetrics();
        this.render();
      }
    });
  }

  setReport(report) {
    this.report = report;
    this.generation += 1;
    this.cache.clear();
    this.pendingPages.clear();
    this.highlighted = { side: null, line: 0 };
    this.topLine = 1;
    this.side = 'b';

    const isCompare = !!(report && report.mode === 'compare' && report.sources.a);
    this.sideTabsWrap.hidden = !isCompare;
    if (isCompare) {
      this.tabB.textContent = `Bad (${fmtInt(report.sources.b.lines)})`;
      this.tabA.textContent = `Good (${fmtInt(report.sources.a.lines)})`;
    }

    this.updateSideTabs();
    this.updateScrollbarMetrics();
    this.syncScrollbarPosition();
    this.render();
  }

  totalLines() {
    return this.report?.sources?.[this.side]?.lines || 0;
  }

  visibleRows() {
    const h = this.viewport.clientHeight || 400;
    const base = Math.max(8, Math.floor(h / ROW_HEIGHT));
    return this.wrapped ? Math.min(base, 28) : base;
  }

  maxTopLine() {
    const total = this.totalLines();
    return Math.max(1, total - this.visibleRows() + 1);
  }

  switchSide(side) {
    if (!this.report?.sources?.[side]) return;
    if (this.side === side) return;
    this.side = side;
    this.topLine = 1;
    this.updateSideTabs();
    this.updateScrollbarMetrics();
    this.syncScrollbarPosition();
    this.render();
  }

  updateSideTabs() {
    this.tabB.setAttribute('aria-selected', this.side === 'b' ? 'true' : 'false');
    this.tabA.setAttribute('aria-selected', this.side === 'a' ? 'true' : 'false');
    const src = this.report?.sources?.[this.side];
    this.gotoInput.max = src ? String(Math.max(1, src.lines)) : '1';
    this.statusFile.textContent = src ? `${src.name} (${fmtInt(src.lines)} lines)` : '';
  }

  updateScrollbarMetrics() {
    const total = this.totalLines();
    const h = Math.min(Math.max(this.viewport.clientHeight || 400, total * ROW_HEIGHT), MAX_SCROLL_HEIGHT);
    this.scrollbarSpacer.style.height = `${h}px`;
  }

  syncScrollbarPosition() {
    const maxTop = this.maxTopLine();
    const maxScroll = Math.max(0, this.scrollbarSpacer.offsetHeight - this.scrollbar.clientHeight);
    const frac = maxTop <= 1 ? 0 : (this.topLine - 1) / (maxTop - 1);
    this.placedAt = Math.round(frac * maxScroll);
    this.scrollbar.scrollTop = this.placedAt;
  }

  // Collects small movements into whole lines. Returns false at either end, so that the page scrolls on from there.
  scrollByPixels(pixels) {
    if (this.wrapped && this.viewport.scrollHeight > this.viewport.clientHeight) {
      const before = this.viewport.scrollTop;
      this.viewport.scrollTop += pixels;
      if (this.viewport.scrollTop !== before) return true;
    }
    if (pixels < 0 ? this.topLine <= 1 : this.topLine >= this.maxTopLine()) return false;
    this.wheelRest += pixels / ROW_HEIGHT;
    const whole = Math.trunc(this.wheelRest);
    this.wheelRest -= whole;
    if (whole) this.setTopLine(this.topLine + whole);
    return true;
  }

  setTopLine(line) {
    const clamped = Math.max(1, Math.min(this.maxTopLine(), Math.round(line)));
    if (clamped === this.topLine) return;
    this.topLine = clamped;
    this.syncScrollbarPosition();
    this.scheduleRender();
  }

  goToLine(side, lineNumber, { highlight = true } = {}) {
    if (!this.report) return;
    const targetSide = this.report.sources[side] ? side : 'b';
    if (this.side !== targetSide) {
      this.side = targetSide;
      this.updateSideTabs();
      this.updateScrollbarMetrics();
    }
    const total = this.totalLines();
    if (total === 0) return;

    const clamped = Math.max(1, Math.min(total, Math.round(lineNumber)));
    if (highlight) {
      this.highlighted = { side: this.side, line: clamped };
    }
    const offset = Math.floor(this.visibleRows() / 3);
    this.topLine = Math.max(1, Math.min(this.maxTopLine(), clamped - offset));
    this.gotoInput.value = String(clamped);
    this.syncScrollbarPosition();
    this.render();
  }

  scheduleRender() {
    if (this.renderRaf) return;
    this.renderRaf = requestAnimationFrame(() => {
      this.renderRaf = 0;
      this.render();
    });
  }

  pageStartFor(lineNo) {
    return Math.floor((lineNo - 1) / PAGE_SIZE) * PAGE_SIZE + 1;
  }

  cacheKey(side, pageStart) {
    return `${this.generation}:${side}:${pageStart}`;
  }

  ensurePage(side, pageStart) {
    const key = this.cacheKey(side, pageStart);
    if (this.cache.has(key) || this.pendingPages.has(key)) return;
    this.pendingPages.add(key);
    const gen = this.generation;

    this.fetchLines(side, pageStart, PAGE_SIZE)
      .then((rows) => {
        this.pendingPages.delete(key);
        if (gen !== this.generation) return;
        const map = new Map();
        if (Array.isArray(rows)) {
          for (const row of rows) {
            map.set(row.n, row);
          }
        }
        this.cache.set(key, map);
        if (this.cache.size > MAX_CACHE_PAGES) {
          const oldest = this.cache.keys().next().value;
          this.cache.delete(oldest);
        }
        if (this.side === side) {
          this.scheduleRender();
        }
      })
      .catch(() => {
        this.pendingPages.delete(key);
      });
  }

  lookupLine(side, lineNo) {
    const ps = this.pageStartFor(lineNo);
    const page = this.cache.get(this.cacheKey(side, ps));
    if (!page) {
      this.ensurePage(side, ps);
      return null;
    }
    return page.get(lineNo) || { n: lineNo, text: '' };
  }

  render() {
    const total = this.totalLines();
    if (!this.report || total === 0) {
      this.linesContainer.textContent = '';
      const empty = document.createElement('div');
      empty.className = 'log-empty';
      empty.textContent = 'This log file has no lines.';
      this.linesContainer.appendChild(empty);
      this.statusRange.textContent = '0 lines';
      return;
    }

    const vis = this.visibleRows();
    const start = Math.max(1, Math.min(total, this.topLine));
    const end = Math.min(total, start + vis - 1);

    // Pre-fetch needed pages (plus one ahead for smooth scrolling)
    const firstPage = this.pageStartFor(start);
    const lastPage = this.pageStartFor(end);
    for (let ps = firstPage; ps <= lastPage; ps += PAGE_SIZE) {
      this.ensurePage(this.side, ps);
    }
    if (lastPage + PAGE_SIZE <= total) {
      this.ensurePage(this.side, lastPage + PAGE_SIZE);
    }

    const gutterDigits = Math.max(4, String(end).length);
    const frag = document.createDocumentFragment();

    for (let n = start; n <= end; n += 1) {
      const entry = this.lookupLine(this.side, n);
      const row = document.createElement('div');
      row.className = 'log-row';
      row.dataset.line = String(n);

      if (this.highlighted.side === this.side && this.highlighted.line === n) {
        row.classList.add(this.side === 'a' ? 'is-highlighted-good' : 'is-highlighted-bad');
      }

      const numEl = document.createElement('span');
      numEl.className = 'log-gutter';
      numEl.style.minWidth = `${gutterDigits + 2}ch`;
      numEl.textContent = String(n);
      row.appendChild(numEl);

      const textEl = document.createElement('span');
      textEl.className = 'log-text';
      if (entry === null) {
        textEl.classList.add('is-loading');
        textEl.textContent = '...';
      } else {
        textEl.textContent = entry.text;
        if (entry.cut) {
          const cutBadge = document.createElement('span');
          cutBadge.className = 'log-cut-badge';
          cutBadge.textContent = ' [cut at 20,000 chars]';
          textEl.appendChild(cutBadge);
        }
      }
      row.appendChild(textEl);
      frag.appendChild(row);
    }

    this.linesContainer.textContent = '';
    this.linesContainer.appendChild(frag);
    this.statusRange.textContent = `Lines ${fmtInt(start)} to ${fmtInt(end)} of ${fmtInt(total)}`;
  }
}
