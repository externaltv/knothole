import {
  fmtInt,
  fmtNumber,
  findingKindLabel,
  isGoodSideKind,
  levelLabel,
  renderPatternParts,
  slotLabel,
} from './format.js';

export class FindingsView {
  constructor(deps) {
    this.listEl = document.getElementById('findings-list');
    this.emptyEl = document.getElementById('findings-empty');
    this.emptyTextEl = document.getElementById('findings-empty-text');
    this.jumpPatternsBtn = document.getElementById('jump-to-patterns');

    this.divergenceStrip = document.getElementById('divergence-strip');
    this.divergenceGrid = document.getElementById('divergence-grid');

    this.detailHeading = document.getElementById('detail-heading');
    this.detailSubtitle = document.getElementById('detail-subtitle');
    this.detailBriefBtn = document.getElementById('detail-brief-btn');
    this.detailBody = document.getElementById('detail-body');

    this.onSelectFinding = deps.onSelectFinding;
    this.onJumpLine = deps.onJumpLine;
    this.onOpenBriefForFinding = deps.onOpenBriefForFinding;
    this.onSwitchToPatterns = deps.onSwitchToPatterns;
    this.fetchHits = deps.fetchHits;

    this.report = null;
    this.patternById = new Map();
    this.selectedFindingId = null;
    this.selectedPatternId = null;

    // Occurrence navigation state
    this.occState = {
      side: 'b',
      patternId: null,
      lines: [],
      index: 0,
      hasMore: false,
      loading: false,
    };
    this.occReqSeq = 0;

    this.jumpPatternsBtn.addEventListener('click', () => this.onSwitchToPatterns());
    this.detailBriefBtn.addEventListener('click', () => {
      if (this.selectedFindingId != null) {
        this.onOpenBriefForFinding(this.selectedFindingId, this.detailBriefBtn);
      }
    });
  }

  setReport(report) {
    this.report = report;
    this.patternById.clear();
    if (report) {
      for (const p of report.patterns) {
        this.patternById.set(p.id, p);
      }
    }
    this.renderDivergence();
    this.renderFindingsList();
  }

  renderDivergence() {
    const div = this.report?.mode === 'compare' ? this.report.divergence : null;
    if (!div || (!div.shared && !div.a && !div.b)) {
      this.divergenceStrip.hidden = true;
      this.divergenceGrid.textContent = '';
      return;
    }

    this.divergenceStrip.hidden = false;
    this.divergenceGrid.textContent = '';

    const makeCard = (title, roleClass, text, links) => {
      const card = document.createElement('div');
      card.className = `div-card ${roleClass}`;

      const top = document.createElement('div');
      top.className = 'div-card-head';

      const heading = document.createElement('span');
      heading.className = 'div-card-title';
      heading.textContent = title;
      top.appendChild(heading);

      const linkWrap = document.createElement('span');
      linkWrap.className = 'div-card-links';
      for (const item of links) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'line-link';
        btn.textContent = item.label;
        btn.addEventListener('click', () => this.onJumpLine(item.side, item.line));
        linkWrap.appendChild(btn);
      }
      top.appendChild(linkWrap);
      card.appendChild(top);

      const msg = document.createElement('code');
      msg.className = 'div-card-code';
      const displayText = text || '(end of log)';
      msg.textContent = displayText;
      msg.title = displayText;
      card.appendChild(msg);
      return card;
    };

    if (div.shared) {
      const links = [];
      if (div.shared.a > 0) links.push({ side: 'a', line: div.shared.a, label: `Good L${fmtInt(div.shared.a)}` });
      if (div.shared.b > 0) links.push({ side: 'b', line: div.shared.b, label: `Bad L${fmtInt(div.shared.b)}` });
      this.divergenceGrid.appendChild(makeCard('Last shared step', 'div-shared', div.shared.text, links));
    }

    if (div.a) {
      this.divergenceGrid.appendChild(
        makeCard('Good run next', 'div-good', div.a.text, [{ side: 'a', line: div.a.line, label: `Line ${fmtInt(div.a.line)}` }])
      );
    }

    if (div.b) {
      this.divergenceGrid.appendChild(
        makeCard('Bad run next', 'div-bad', div.b.text, [{ side: 'b', line: div.b.line, label: `Line ${fmtInt(div.b.line)}` }])
      );
    }
  }

  renderFindingsList() {
    this.listEl.textContent = '';
    if (!this.report) return;

    const findings = this.report.findings;
    if (findings.length === 0) {
      this.emptyEl.hidden = false;
      const nPat = this.report.patterns.length;
      if (this.report.sources.b.lines === 0) {
        this.emptyTextEl.textContent = 'The log file has no lines to inspect.';
      } else {
        this.emptyTextEl.textContent = `All ${fmtInt(nPat)} message ${nPat === 1 ? 'pattern looks' : 'patterns look'} steady. You can browse every pattern or inspect the raw log.`;
      }
      return;
    }

    this.emptyEl.hidden = true;
    const isCompare = this.report.mode === 'compare';

    findings.forEach((f, idx) => {
      const rank = idx + 1;
      const pat = f.pattern != null ? this.patternById.get(f.pattern) : null;

      const li = document.createElement('li');
      li.className = 'finding-item';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'finding-card';
      btn.dataset.findingId = String(f.id);
      if (f.id === this.selectedFindingId) {
        btn.classList.add('is-selected');
        btn.setAttribute('aria-current', 'true');
      }

      const topRow = document.createElement('div');
      topRow.className = 'finding-top';

      const rankEl = document.createElement('span');
      rankEl.className = isGoodSideKind(f.kind) ? 'finding-rank rank-good' : 'finding-rank rank-bad';
      rankEl.textContent = String(rank);
      topRow.appendChild(rankEl);

      const kindEl = document.createElement('span');
      kindEl.className = isGoodSideKind(f.kind) ? 'chip chip-good' : 'chip chip-bad';
      kindEl.textContent = findingKindLabel(f.kind);
      topRow.appendChild(kindEl);

      if (f.level) {
        const lvlEl = document.createElement('span');
        lvlEl.className = `chip chip-level level-${f.level}`;
        lvlEl.textContent = levelLabel(f.level);
        topRow.appendChild(lvlEl);
      }

      if (pat) {
        const cntEl = document.createElement('span');
        cntEl.className = 'finding-count';
        cntEl.textContent = isCompare
          ? `${fmtInt(pat.count.a)} \u2192 ${fmtInt(pat.count.b)}`
          : `${fmtInt(pat.count.b)}`;
        topRow.appendChild(cntEl);
      }

      btn.appendChild(topRow);

      const headlineEl = document.createElement('div');
      headlineEl.className = 'finding-headline';
      headlineEl.textContent = f.headline;
      btn.appendChild(headlineEl);

      if (f.detail) {
        const detailEl = document.createElement('div');
        detailEl.className = 'finding-detail';
        detailEl.textContent = f.detail;
        btn.appendChild(detailEl);
      }

      if (pat) {
        const patEl = document.createElement('div');
        patEl.className = 'pattern-line';
        renderPatternParts(patEl, pat.parts, pat.slots);
        btn.appendChild(patEl);
      }

      if (Array.isArray(f.why) && f.why.length > 0) {
        const whyEl = document.createElement('p');
        whyEl.className = 'finding-why-preview';
        whyEl.textContent = f.why.join(' · ');
        btn.appendChild(whyEl);
      }

      btn.addEventListener('click', () => {
        this.onSelectFinding(f.id, {});
      });

      li.appendChild(btn);
      this.listEl.appendChild(li);
    });
  }

  updateListSelection() {
    const cards = this.listEl.querySelectorAll('.finding-card');
    for (const card of cards) {
      const active = Number(card.dataset.findingId) === this.selectedFindingId;
      card.classList.toggle('is-selected', active);
      if (active) card.setAttribute('aria-current', 'true');
      else card.removeAttribute('aria-current');
    }
  }

  showSelection({ findingId, patternId, jumpSide, jumpLine }) {
    this.selectedFindingId = findingId ?? null;
    this.selectedPatternId = patternId ?? null;
    this.updateListSelection();

    const finding = findingId != null && this.report
      ? this.report.findings.find((f) => f.id === findingId) || null
      : null;
    const patId = patternId != null ? patternId : (finding ? finding.pattern : null);
    const pattern = patId != null ? this.patternById.get(patId) || null : null;

    this.renderDetail(finding, pattern, { jumpSide, jumpLine });
  }

  renderDetail(finding, pattern, opts = {}) {
    this.detailBody.textContent = '';

    if (!finding && !pattern) {
      this.detailHeading.textContent = 'Details';
      this.detailSubtitle.textContent = 'Select a finding or message pattern to inspect its values and occurrences.';
      this.detailBriefBtn.hidden = true;
      return;
    }

    const isCompare = this.report?.mode === 'compare';
    this.detailBriefBtn.hidden = !finding;

    if (finding) {
      const rank = this.report.findings.findIndex((f) => f.id === finding.id) + 1;
      this.detailHeading.textContent = `Finding #${rank} · ${findingKindLabel(finding.kind)}`;
      this.detailSubtitle.textContent = finding.headline;
    } else {
      this.detailHeading.textContent = 'Message pattern';
      this.detailSubtitle.textContent = isCompare
        ? `Good run: ${fmtInt(pattern.count.a)} · Bad run: ${fmtInt(pattern.count.b)}`
        : `${fmtInt(pattern.count.b)} ${pattern.count.b === 1 ? 'occurrence' : 'occurrences'}`;
    }

    if (finding?.detail) {
      const dLine = document.createElement('p');
      dLine.className = 'detail-highlight';
      dLine.textContent = finding.detail;
      this.detailBody.appendChild(dLine);
    }

    if (pattern) {
      const patBlock = document.createElement('div');
      patBlock.className = 'detail-pattern-box';
      renderPatternParts(patBlock, pattern.parts, pattern.slots);
      this.detailBody.appendChild(patBlock);
    }

    // Why bullets
    if (finding && Array.isArray(finding.why) && finding.why.length > 0) {
      const sec = document.createElement('div');
      sec.className = 'detail-section';
      const h = document.createElement('h3');
      h.className = 'detail-subhead';
      h.textContent = 'Why this stands out';
      sec.appendChild(h);

      const ul = document.createElement('ul');
      ul.className = 'why-list';
      for (const reason of finding.why) {
        const li = document.createElement('li');
        li.textContent = reason;
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      this.detailBody.appendChild(sec);
    }

    // Occurrence stepper (for patterns) or direct jump button (for gaps)
    if (pattern) {
      this.renderOccurrenceBar(pattern, finding, opts);
    } else if (finding) {
      const side = finding.line.b > 0 ? 'b' : 'a';
      const ln = finding.line[side];
      if (ln > 0) {
        const bar = document.createElement('div');
        bar.className = 'occ-bar';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-quiet btn-sm';
        btn.textContent = `Jump to line ${fmtInt(ln)}`;
        btn.addEventListener('click', () => this.onJumpLine(side, ln));
        bar.appendChild(btn);
        this.detailBody.appendChild(bar);
      }
    }

    // Slot values comparison
    if (pattern && Array.isArray(pattern.slots) && pattern.slots.length > 0) {
      const populatedSlots = pattern.slots.filter((s) => s.a || s.b);
      if (populatedSlots.length > 0) {
        this.renderSlotsSection(pattern, isCompare);
      }
    }

    // Sample entry
    if (pattern && (pattern.sample.b || pattern.sample.a)) {
      const sec = document.createElement('div');
      sec.className = 'detail-section';
      const h = document.createElement('h3');
      h.className = 'detail-subhead';
      h.textContent = 'Sample entry';
      sec.appendChild(h);

      if (pattern.sample.b) {
        if (isCompare && pattern.sample.a) {
          const lbl = document.createElement('div');
          lbl.className = 'sample-label sample-bad';
          lbl.textContent = 'Bad run';
          sec.appendChild(lbl);
        }
        const pre = document.createElement('pre');
        pre.className = 'sample-pre';
        pre.textContent = pattern.sample.b;
        sec.appendChild(pre);
      }

      if (isCompare && pattern.sample.a) {
        const lbl = document.createElement('div');
        lbl.className = 'sample-label sample-good';
        lbl.textContent = 'Good run';
        sec.appendChild(lbl);
        const pre = document.createElement('pre');
        pre.className = 'sample-pre';
        pre.textContent = pattern.sample.a;
        sec.appendChild(pre);
      }
      this.detailBody.appendChild(sec);
    }
  }

  renderOccurrenceBar(pattern, finding, opts) {
    const isCompare = this.report?.mode === 'compare';
    const hasB = pattern.count.b > 0;
    const hasA = isCompare && pattern.count.a > 0;

    let side = opts.jumpSide;
    if (!side || (side === 'a' && !hasA) || (side === 'b' && !hasB)) {
      if (finding && isGoodSideKind(finding.kind) && hasA) side = 'a';
      else if (hasB) side = 'b';
      else side = 'a';
    }

    const bar = document.createElement('div');
    bar.className = 'occ-bar';

    const left = document.createElement('div');
    left.className = 'occ-left';

    const label = document.createElement('span');
    label.className = 'occ-label';
    label.textContent = 'Occurrences';
    left.appendChild(label);

    if (hasA && hasB) {
      const switcher = document.createElement('div');
      switcher.className = 'segmented segmented-sm';
      for (const s of ['b', 'a']) {
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.className = 'seg-btn';
        sb.textContent = s === 'b' ? `Bad (${fmtInt(pattern.count.b)})` : `Good (${fmtInt(pattern.count.a)})`;
        sb.setAttribute('aria-pressed', s === side ? 'true' : 'false');
        sb.addEventListener('click', () => {
          this.initOccurrences(pattern, s, null, bar);
        });
        switcher.appendChild(sb);
      }
      left.appendChild(switcher);
    }

    const controls = document.createElement('div');
    controls.className = 'occ-controls';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-quiet btn-sm';
    prevBtn.textContent = 'Previous';
    prevBtn.dataset.role = 'occ-prev';

    const posEl = document.createElement('span');
    posEl.className = 'occ-pos';
    posEl.dataset.role = 'occ-pos';
    posEl.textContent = '...';

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-quiet btn-sm';
    nextBtn.textContent = 'Next';
    nextBtn.dataset.role = 'occ-next';

    controls.appendChild(prevBtn);
    controls.appendChild(posEl);
    controls.appendChild(nextBtn);

    bar.appendChild(left);
    bar.appendChild(controls);
    this.detailBody.appendChild(bar);

    prevBtn.addEventListener('click', () => this.stepOccurrence(-1, pattern, bar));
    nextBtn.addEventListener('click', () => this.stepOccurrence(1, pattern, bar));

    const startLine = opts.jumpLine || (finding ? finding.line[side] : 0) || pattern.first[side] || 1;
    this.initOccurrences(pattern, side, startLine, bar);
  }

  async initOccurrences(pattern, side, targetLine, barEl) {
    const seq = ++this.occReqSeq;
    this.occState = {
      side,
      patternId: pattern.id,
      lines: [],
      index: 0,
      hasMore: false,
      loading: true,
    };

    // Update side switcher pressed state if present
    const segBtns = barEl.querySelectorAll('.seg-btn');
    segBtns.forEach((b, i) => {
      const btnSide = i === 0 ? 'b' : 'a';
      b.setAttribute('aria-pressed', btnSide === side ? 'true' : 'false');
    });

    this.updateOccurrenceUI(barEl, pattern);

    try {
      const firstBatch = await this.fetchHits(side, pattern.id, 1, 100);
      if (seq !== this.occReqSeq) return;
      let lines = Array.isArray(firstBatch) ? firstBatch.slice() : [];
      let index = 0;

      if (targetLine && lines.length > 0) {
        const exact = lines.indexOf(targetLine);
        if (exact >= 0) {
          index = exact;
        } else if (targetLine > lines[lines.length - 1]) {
          const fromBatch = await this.fetchHits(side, pattern.id, targetLine, 50);
          if (seq !== this.occReqSeq) return;
          if (Array.isArray(fromBatch) && fromBatch.length > 0) {
            lines = fromBatch;
            index = 0;
          }
        } else {
          // Closest entry >= targetLine
          const nextIdx = lines.findIndex((ln) => ln >= targetLine);
          if (nextIdx >= 0) index = nextIdx;
        }
      }

      const totalCount = pattern.count[side] || lines.length;
      this.occState = {
        side,
        patternId: pattern.id,
        lines,
        index,
        hasMore: lines.length > 0 && lines[lines.length - 1] < pattern.last[side],
        loading: false,
        totalCount,
      };
      this.updateOccurrenceUI(barEl, pattern);
    } catch {
      if (seq !== this.occReqSeq) return;
      this.occState.loading = false;
      this.updateOccurrenceUI(barEl, pattern);
    }
  }

  async stepOccurrence(delta, pattern, barEl) {
    const st = this.occState;
    if (st.loading || st.lines.length === 0) return;

    const nextIdx = st.index + delta;
    if (nextIdx >= 0 && nextIdx < st.lines.length) {
      st.index = nextIdx;
      this.updateOccurrenceUI(barEl, pattern);
      this.onJumpLine(st.side, st.lines[st.index]);
      return;
    }

    if (delta > 0 && st.hasMore) {
      const seq = ++this.occReqSeq;
      const lastLine = st.lines[st.lines.length - 1];
      st.loading = true;
      this.updateOccurrenceUI(barEl, pattern);
      try {
        const more = await this.fetchHits(st.side, pattern.id, lastLine + 1, 100);
        if (seq !== this.occReqSeq) return;
        st.loading = false;
        if (Array.isArray(more) && more.length > 0) {
          const prevLen = st.lines.length;
          st.lines.push(...more);
          st.index = prevLen;
          st.hasMore = st.lines[st.lines.length - 1] < pattern.last[st.side];
          this.updateOccurrenceUI(barEl, pattern);
          this.onJumpLine(st.side, st.lines[st.index]);
        } else {
          st.hasMore = false;
          this.updateOccurrenceUI(barEl, pattern);
        }
      } catch {
        if (seq !== this.occReqSeq) return;
        st.loading = false;
        this.updateOccurrenceUI(barEl, pattern);
      }
      return;
    }

    if (delta < 0 && st.lines[0] > pattern.first[st.side]) {
      // Reload from start and step to the line before current
      const currentLine = st.lines[0];
      const seq = ++this.occReqSeq;
      st.loading = true;
      this.updateOccurrenceUI(barEl, pattern);
      try {
        const fromStart = await this.fetchHits(st.side, pattern.id, 1, 100);
        if (seq !== this.occReqSeq) return;
        st.loading = false;
        if (Array.isArray(fromStart) && fromStart.length > 0) {
          st.lines = fromStart;
          const idx = Math.max(0, fromStart.findIndex((ln) => ln >= currentLine) - 1);
          st.index = idx >= 0 ? idx : fromStart.length - 1;
          st.hasMore = st.lines[st.lines.length - 1] < pattern.last[st.side];
          this.updateOccurrenceUI(barEl, pattern);
          this.onJumpLine(st.side, st.lines[st.index]);
        }
      } catch {
        if (seq !== this.occReqSeq) return;
        st.loading = false;
        this.updateOccurrenceUI(barEl, pattern);
      }
    }
  }

  updateOccurrenceUI(barEl, pattern) {
    const prevBtn = barEl.querySelector('[data-role="occ-prev"]');
    const nextBtn = barEl.querySelector('[data-role="occ-next"]');
    const posEl = barEl.querySelector('[data-role="occ-pos"]');
    if (!prevBtn || !nextBtn || !posEl) return;

    const st = this.occState;
    if (st.loading) {
      posEl.textContent = 'Finding...';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }

    if (st.lines.length === 0) {
      const ln = pattern.first[st.side];
      posEl.textContent = ln ? `Line ${fmtInt(ln)}` : 'None';
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      return;
    }

    const line = st.lines[st.index];
    const total = pattern.count[st.side] || st.lines.length;
    const canPrev = st.index > 0 || st.lines[0] > pattern.first[st.side];
    const canNext = st.index < st.lines.length - 1 || st.hasMore;

    prevBtn.disabled = !canPrev;
    nextBtn.disabled = !canNext;
    posEl.textContent = `Line ${fmtInt(line)} (${fmtInt(total)} total)`;
  }

  renderSlotsSection(pattern, isCompare) {
    const sec = document.createElement('div');
    sec.className = 'detail-section';
    const h = document.createElement('h3');
    h.className = 'detail-subhead';
    h.textContent = 'Variable values';
    sec.appendChild(h);

    const grid = document.createElement('div');
    grid.className = 'slots-detail-list';

    pattern.slots.forEach((slot, idx) => {
      if (!slot.a && !slot.b) return;
      const card = document.createElement('div');
      card.className = 'slot-stat-card';

      const header = document.createElement('div');
      header.className = 'slot-stat-head';
      const displayName = slot.name || slotLabel({ slot: idx, kind: slot.kind }, pattern.slots);
      const nameEl = document.createElement('span');
      nameEl.className = `slot-token slot-kind-${slot.kind || 'any'}`;
      nameEl.textContent = displayName;
      header.appendChild(nameEl);

      if (slot.name && slot.kind && slot.kind !== displayName) {
        const kindEl = document.createElement('span');
        kindEl.className = 'slot-stat-kind';
        kindEl.textContent = slot.kind;
        header.appendChild(kindEl);
      }
      card.appendChild(header);

      const colsWrap = document.createElement('div');
      colsWrap.className = isCompare ? 'slot-stat-cols is-compare' : 'slot-stat-cols';

      if (isCompare) {
        colsWrap.appendChild(this.renderSlotSide('Good run', 'side-good', slot.a));
        colsWrap.appendChild(this.renderSlotSide('Bad run', 'side-bad', slot.b));
      } else {
        colsWrap.appendChild(this.renderSlotSide('Values', 'side-single', slot.b));
      }

      card.appendChild(colsWrap);
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    this.detailBody.appendChild(sec);
  }

  renderSlotSide(title, cls, stats) {
    const col = document.createElement('div');
    col.className = `slot-side-box ${cls}`;

    const t = document.createElement('div');
    t.className = 'slot-side-title';
    t.textContent = title;
    col.appendChild(t);

    if (!stats) {
      const none = document.createElement('p');
      none.className = 'slot-side-empty';
      none.textContent = 'Not present';
      col.appendChild(none);
      return col;
    }

    if (stats.min != null && stats.max != null) {
      const nums = document.createElement('div');
      nums.className = 'slot-nums';
      nums.textContent = `min ${fmtNumber(stats.min)} · mean ${fmtNumber(stats.mean)} · max ${fmtNumber(stats.max)}`;
      col.appendChild(nums);
    }

    if (stats.more) {
      const note = document.createElement('p');
      note.className = 'slot-side-empty';
      note.textContent = `${fmtInt(stats.distinct)}+ distinct values (too many to list)`;
      col.appendChild(note);
    } else if (Array.isArray(stats.top) && stats.top.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'slot-top-list';
      for (const [val, cnt] of stats.top) {
        const li = document.createElement('li');
        const vSpan = document.createElement('code');
        vSpan.className = 'slot-val';
        vSpan.textContent = String(val);
        const cSpan = document.createElement('span');
        cSpan.className = 'slot-val-count';
        cSpan.textContent = fmtInt(cnt);
        li.appendChild(vSpan);
        li.appendChild(cSpan);
        ul.appendChild(li);
      }
      col.appendChild(ul);
    } else {
      const note = document.createElement('p');
      note.className = 'slot-side-empty';
      note.textContent = `${fmtInt(stats.distinct)} distinct`;
      col.appendChild(note);
    }

    return col;
  }
}
