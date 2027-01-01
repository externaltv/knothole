import { Knothole } from '../engine/client.js';
import {
  buildSummary,
  fmtBytes,
  fmtInt,
  fmtTimeSpan,
  guessPairOrder,
  isGoodSideKind,
} from './format.js';
import { OverviewMap } from './overview-map.js';
import { FindingsView } from './findings.js';
import { PatternsView } from './patterns.js';
import { LogViewer } from './log-viewer.js';
import { BriefDialog } from './brief-dialog.js';

const THEME_KEY = 'knothole-theme';
const EXAMPLE_TITLES = {
  pair: 'Good and bad run',
  single: 'One log',
  big: 'A 184 MB log',
};

const app = {
  engine: null,
  loadSeq: 0,
  isLoading: false,

  // Active slot blobs (null when viewing an example or empty)
  files: { a: null, b: null },
  names: { a: '', b: '' },
  exampleKind: null,

  // Last successfully completed state so cancel/error restores it cleanly
  committed: null,
  settled: null,

  // Current selection
  selectedFindingId: null,
  selectedPatternId: null,

  // Components
  map: null,
  findingsView: null,
  patternsView: null,
  logViewer: null,
  briefDialog: null,
};

const el = {
  themeToggle: document.getElementById('theme-toggle'),
  themeToggleLabel: document.getElementById('theme-toggle-label'),
  dropOverlay: document.getElementById('drop-overlay'),

  slotB: document.getElementById('slot-b'),
  slotA: document.getElementById('slot-a'),
  inputB: document.getElementById('file-input-b'),
  inputA: document.getElementById('file-input-a'),
  pickB: document.getElementById('pick-b'),
  pickA: document.getElementById('pick-a'),
  clearB: document.getElementById('clear-b'),
  clearA: document.getElementById('clear-a'),
  nameB: document.getElementById('slot-name-b'),
  nameA: document.getElementById('slot-name-a'),
  metaB: document.getElementById('slot-meta-b'),
  metaA: document.getElementById('slot-meta-a'),
  swapBtn: document.getElementById('swap-slots'),
  exampleBtns: Array.from(document.querySelectorAll('[data-example]')),

  liveStatus: document.getElementById('live-status'),
  errorBanner: document.getElementById('error-banner'),
  errorMessage: document.getElementById('error-message'),
  errorDismiss: document.getElementById('error-dismiss'),

  progressPanel: document.getElementById('progress-panel'),
  progressPhase: document.getElementById('progress-phase'),
  progressDetail: document.getElementById('progress-detail'),
  progressBar: document.getElementById('progress-bar'),
  progressFill: document.getElementById('progress-fill'),
  cancelBtn: document.getElementById('cancel-load'),

  exampleBanner: document.getElementById('example-banner'),
  exampleBannerText: document.getElementById('example-banner-text'),

  emptyState: document.getElementById('empty-state'),
  emptyMessage: document.getElementById('empty-message'),
  reportRoot: document.getElementById('report-root'),
  summaryText: document.getElementById('summary-text'),
  summaryTiming: document.getElementById('summary-timing'),
  summaryMeta: document.getElementById('summary-meta'),
  openBriefBtn: document.getElementById('open-brief'),

  tabFindings: document.getElementById('tab-findings'),
  tabPatterns: document.getElementById('tab-patterns'),
  tabCountFindings: document.getElementById('tab-count-findings'),
  tabCountPatterns: document.getElementById('tab-count-patterns'),
  panelFindings: document.getElementById('panel-findings'),
  panelPatterns: document.getElementById('panel-patterns'),
};

function announce(text) {
  el.liveStatus.textContent = '';
  requestAnimationFrame(() => {
    el.liveStatus.textContent = text;
  });
}

function showError(msg) {
  el.errorMessage.textContent = msg;
  el.errorBanner.hidden = false;
}

function clearError() {
  el.errorBanner.hidden = true;
  el.errorMessage.textContent = '';
}

function getEffectiveTheme() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === 'dark' || explicit === 'light') return explicit;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme, persist = false) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.dataset.theme = theme;
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        // Storage unavailable
      }
    }
  }
  const effective = getEffectiveTheme();
  const isDark = effective === 'dark';
  el.themeToggle.setAttribute('aria-pressed', isDark ? 'true' : 'false');
  el.themeToggleLabel.textContent = isDark ? 'Light theme' : 'Dark theme';
  if (app.map) app.map.draw();
}

function initTheme() {
  let saved = null;
  try {
    saved = localStorage.getItem(THEME_KEY);
  } catch {
    saved = null;
  }
  if (saved === 'dark' || saved === 'light') {
    applyTheme(saved, false);
  } else {
    applyTheme(null, false);
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.dataset.theme) {
      applyTheme(null, false);
    }
  });

  el.themeToggle.addEventListener('click', () => {
    const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
  });
}

function switchMainTab(tab) {
  const isFindings = tab === 'findings';
  el.tabFindings.setAttribute('aria-selected', isFindings ? 'true' : 'false');
  el.tabPatterns.setAttribute('aria-selected', isFindings ? 'false' : 'true');
  el.panelFindings.hidden = !isFindings;
  el.panelPatterns.hidden = isFindings;
  if (!isFindings && app.patternsView) {
    app.patternsView.renderVisible();
  }
}

function updateSlotCards() {
  const report = app.committed?.report || null;

  const renderSlot = (side, slotEl, nameEl, metaEl, clearBtn, placeholderName, placeholderMeta) => {
    const file = app.files[side];
    const src = report?.sources?.[side] || null;
    const isExample = !!app.exampleKind && !file && !!src;
    const hasContent = !!file || isExample;

    slotEl.classList.toggle('has-file', hasContent);
    clearBtn.hidden = !hasContent;

    if (file) {
      const displayName = app.names[side] || file.name || `${side}.log`;
      nameEl.textContent = displayName;
      nameEl.title = displayName;
      const parts = [fmtBytes(file.size)];
      if (src && !app.isLoading) parts.push(`${fmtInt(src.lines)} lines`);
      if (src?.note && !app.isLoading) parts.push(src.note);
      metaEl.textContent = parts.join(' · ');
    } else if (isExample) {
      nameEl.textContent = `${src.name} (example)`;
      nameEl.title = src.name;
      const parts = [fmtBytes(src.bytes), `${fmtInt(src.lines)} lines`];
      if (src.note) parts.push(src.note);
      metaEl.textContent = parts.join(' · ');
    } else {
      nameEl.textContent = placeholderName;
      nameEl.title = '';
      metaEl.textContent = placeholderMeta;
    }
  };

  renderSlot('b', el.slotB, el.nameB, el.metaB, el.clearB, 'Choose or drop a log file', 'Any text, .gz or .zip file');
  renderSlot('a', el.slotA, el.nameA, el.metaA, el.clearA, 'Choose or drop a log of a run that worked', 'To see what changed');

  const canSwap = !!(app.files.a || app.files.b);
  el.swapBtn.disabled = !canSwap;

  el.exampleBtns.forEach((btn) => {
    const active = app.exampleKind === btn.dataset.example && !app.files.a && !app.files.b;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function updateExampleBanner() {
  if (app.exampleKind && app.committed?.report) {
    const title = EXAMPLE_TITLES[app.exampleKind] || 'Example';
    el.exampleBannerText.textContent = `Showing built-in example: ${title}. Drop your own log file above or paste text to inspect it.`;
    el.exampleBanner.hidden = false;
  } else {
    el.exampleBanner.hidden = true;
  }
}

function renderSummary(report) {
  const { text, timing } = buildSummary(report);
  el.summaryText.textContent = text;
  el.summaryTiming.textContent = timing ? ` ${timing}` : '';

  el.summaryMeta.textContent = '';
  const addChip = (label, cls = 'meta-pill') => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = label;
    el.summaryMeta.appendChild(span);
  };

  const b = report.sources.b;
  const a = report.sources.a;

  if (b.encoding) addChip(b.encoding.toUpperCase());
  const spanB = fmtTimeSpan(b.start, b.end, b.clock);
  if (spanB) addChip(spanB);

  const lvl = b.levels;
  if (lvl) {
    if (lvl.fatal > 0) addChip(`${fmtInt(lvl.fatal)} fatal`, 'meta-pill pill-bad');
    if (lvl.error > 0) addChip(`${fmtInt(lvl.error)} error`, 'meta-pill pill-bad');
    if (lvl.warn > 0) addChip(`${fmtInt(lvl.warn)} warn`, 'meta-pill');
  }

  if (b.note) addChip(b.note, 'meta-pill pill-note');
  if (a?.note) addChip(`Good run: ${a.note}`, 'meta-pill pill-note');

  el.tabCountFindings.textContent = fmtInt(report.findings.length);
  el.tabCountPatterns.textContent = fmtInt(report.patterns.length);
}

function setLoadingUI(loading) {
  app.isLoading = loading;
  el.progressPanel.hidden = !loading;
  el.reportRoot.classList.toggle('is-dimmed', loading);
  el.reportRoot.setAttribute('aria-busy', loading ? 'true' : 'false');
}

function renderReportState(state) {
  if (!state || !state.report) {
    el.reportRoot.hidden = true;
    el.emptyState.hidden = false;
    el.emptyMessage.textContent = app.files.a && !app.files.b
      ? 'Good run is loaded. Drop a log to investigate above, or click Swap to inspect the good run on its own.'
      : 'Drop a log file above, paste log text, or pick one of the built-in examples to see how Knothole works.';
    updateSlotCards();
    updateExampleBanner();
    return;
  }

  const { report, grids } = state;
  el.emptyState.hidden = true;
  el.reportRoot.hidden = false;

  renderSummary(report);
  app.map.setData(report, grids);
  app.findingsView.setReport(report);
  app.patternsView.setData(report, grids);
  app.logViewer.setReport(report);

  // Select top finding by default, or first pattern if no findings
  if (report.findings.length > 0) {
    const top = report.findings[0];
    selectFinding(top.id, {});
    switchMainTab('findings');
  } else if (report.patterns.length > 0) {
    selectPattern(report.patterns[0].id, {});
    switchMainTab('findings');
  } else {
    app.selectedFindingId = null;
    app.selectedPatternId = null;
    app.map.setSelection({ findingId: null, patternId: null });
    app.findingsView.showSelection({ findingId: null, patternId: null });
  }

  updateSlotCards();
  updateExampleBanner();
}

function selectFinding(findingId, opts = {}) {
  const report = app.committed?.report;
  if (!report) return;
  const f = report.findings.find((item) => item.id === findingId);
  if (!f) return;

  app.selectedFindingId = f.id;
  app.selectedPatternId = f.pattern ?? null;

  app.map.setSelection({ findingId: f.id, patternId: f.pattern });
  app.patternsView.setSelection(f.pattern);

  let side = opts.jumpSide;
  if (!side) {
    if (isGoodSideKind(f.kind) && report.mode === 'compare' && f.line.a > 0) side = 'a';
    else if (f.line.b > 0) side = 'b';
    else side = 'a';
  }
  const line = opts.jumpLine || f.line[side] || f.line.b || f.line.a || 1;

  app.findingsView.showSelection({
    findingId: f.id,
    patternId: f.pattern,
    jumpSide: side,
    jumpLine: line,
  });
  app.logViewer.goToLine(side, line, { highlight: true });
}

function selectPattern(patternId, opts = {}) {
  const report = app.committed?.report;
  if (!report) return;
  const pat = report.patterns.find((p) => p.id === patternId);
  if (!pat) return;

  const matchingFinding = report.findings.find((f) => f.pattern === patternId) || null;
  app.selectedFindingId = matchingFinding ? matchingFinding.id : null;
  app.selectedPatternId = pat.id;

  app.map.setSelection({ findingId: app.selectedFindingId, patternId: pat.id });
  app.patternsView.setSelection(pat.id);

  const side = opts.jumpSide || (pat.count.b > 0 ? 'b' : 'a');
  const line = opts.jumpLine || pat.first[side] || pat.first.b || pat.first.a || 1;

  app.findingsView.showSelection({
    findingId: app.selectedFindingId,
    patternId: pat.id,
    jumpSide: side,
    jumpLine: line,
  });
  app.logViewer.goToLine(side, line, { highlight: true });
}

async function fetchGridsForReport(report) {
  const cols = Math.min(360, Math.max(120, Math.floor((window.innerWidth || 1200) / 4)));
  if (report.mode === 'compare' && report.sources.a) {
    const [a, b] = await Promise.all([
      app.engine.grid('a', cols),
      app.engine.grid('b', cols),
    ]);
    return { a, b };
  }
  const b = await app.engine.grid('b', cols);
  return { a: null, b };
}

async function runLoad(runner, nextMeta) {
  clearError();
  const seq = ++app.loadSeq;
  const startedAt = performance.now();
  let lastProgressAnnounce = 0;

  // What to go back to is what the report on screen was made from, not a load that never finished.
  if (!app.isLoading) app.settled = { files: app.files, names: app.names, exampleKind: app.exampleKind };

  app.files = { ...nextMeta.files };
  app.names = { ...nextMeta.names };
  app.exampleKind = nextMeta.exampleKind;
  updateSlotCards();

  setLoadingUI(true);
  el.progressPhase.textContent = 'Starting analysis';
  el.progressDetail.textContent = '';
  el.progressFill.style.width = '4%';
  el.progressBar.setAttribute('aria-valuenow', '4');
  announce('Reading log file.');

  const onProgress = (p) => {
    if (seq !== app.loadSeq) return;
    const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
    const mbps = p.bytes > 0 ? p.bytes / 1e6 / elapsedSec : 0;
    const pct = p.totalBytes > 0
      ? Math.max(2, Math.min(99, Math.round((p.bytes / p.totalBytes) * 100)))
      : (p.phase === 'ranking' ? 92 : 40);

    const sideLabel = p.side === 'a' ? 'good run' : 'log';
    if (p.phase === 'making') {
      el.progressPhase.textContent = `Preparing example ${sideLabel}`;
    } else if (p.phase === 'ranking') {
      el.progressPhase.textContent = 'Ranking findings';
    } else {
      el.progressPhase.textContent = `Reading ${sideLabel}`;
    }

    const details = [];
    if (p.totalBytes > 0) details.push(`${fmtBytes(p.bytes)} / ${fmtBytes(p.totalBytes)}`);
    else if (p.bytes > 0) details.push(fmtBytes(p.bytes));
    if (p.lines > 0) details.push(`${fmtInt(p.lines)} lines`);
    if (p.patterns > 0) details.push(`${fmtInt(p.patterns)} patterns`);
    if (mbps >= 0.1) details.push(`${mbps.toFixed(1)} MB/s`);

    el.progressDetail.textContent = details.join(' · ');
    el.progressFill.style.width = `${pct}%`;
    el.progressBar.setAttribute('aria-valuenow', String(pct));

    const now = performance.now();
    if (now - lastProgressAnnounce > 1500) {
      lastProgressAnnounce = now;
      announce(`${el.progressPhase.textContent}, ${pct}% complete.`);
    }
  };

  try {
    const report = await runner(onProgress);
    if (seq !== app.loadSeq) return;

    const grids = await fetchGridsForReport(report);
    if (seq !== app.loadSeq) return;

    app.committed = {
      report,
      grids,
      files: { ...app.files },
      names: { ...app.names },
      exampleKind: app.exampleKind,
    };

    setLoadingUI(false);
    renderReportState(app.committed);
    const { text } = buildSummary(report);
    announce(`Analysis complete. ${text}`);
  } catch (err) {
    if (seq !== app.loadSeq) return;
    setLoadingUI(false);

    // Restore prior committed slots & report
    Object.assign(app, app.settled);
    updateSlotCards();
    updateExampleBanner();

    const isCancelled = err && err.message === 'cancelled';
    if (isCancelled) {
      announce('Loading cancelled. Previous report restored.');
    } else {
      const targetName = nextMeta.names?.b || nextMeta.names?.a || 'file';
      showError(`Could not read ${targetName}: ${err?.message || 'the file could not be opened.'}`);
      announce(`Error reading ${targetName}.`);
    }
  }
}

function loadCurrentRealFiles() {
  const b = app.files.b;
  const a = app.files.a;
  if (!b) {
    app.committed = null;
    renderReportState(null);
    return;
  }
  const files = { a, b };
  const names = {
    a: a ? (app.names.a || a.name || 'good.log') : '',
    b: app.names.b || b.name || 'bad.log',
  };
  runLoad(
    (onProgress) => app.engine.load({ b, a: a || undefined, names }, onProgress),
    { files, names, exampleKind: null }
  );
}

function loadExample(kind) {
  runLoad(
    (onProgress) => app.engine.loadExample(kind, onProgress),
    { files: { a: null, b: null }, names: { a: '', b: '' }, exampleKind: kind }
  );
}

function assignFileToSlot(side, file) {
  if (!file) return;
  const keepOther = app.exampleKind === null;
  const nextFiles = {
    a: side === 'a' ? file : (keepOther ? app.files.a : null),
    b: side === 'b' ? file : (keepOther ? app.files.b : null),
  };
  const nextNames = {
    a: nextFiles.a ? (side === 'a' ? file.name : app.names.a) : '',
    b: nextFiles.b ? (side === 'b' ? file.name : app.names.b) : '',
  };

  if (!nextFiles.b) {
    // Only side a was chosen while b is empty
    if (app.isLoading) {
      app.loadSeq += 1;
      app.engine.cancel();
      setLoadingUI(false);
    }
    app.files = nextFiles;
    app.names = nextNames;
    app.exampleKind = null;
    app.committed = null;
    renderReportState(null);
    return;
  }

  runLoad(
    (onProgress) => app.engine.load({
      b: nextFiles.b,
      a: nextFiles.a || undefined,
      names: nextNames,
    }, onProgress),
    { files: nextFiles, names: nextNames, exampleKind: null }
  );
}

function assignFilePair(file1, file2) {
  const { a, b } = guessPairOrder(file1, file2);
  const nextFiles = { a, b };
  const nextNames = { a: a.name || 'good.log', b: b.name || 'bad.log' };
  runLoad(
    (onProgress) => app.engine.load({ b, a, names: nextNames }, onProgress),
    { files: nextFiles, names: nextNames, exampleKind: null }
  );
}

function clearSlot(side) {
  if (app.isLoading) {
    app.loadSeq += 1;
    app.engine.cancel();
    setLoadingUI(false);
  }

  // Clearing side a on the pair example switches smoothly to the single example
  if (app.exampleKind && !app.files.a && !app.files.b) {
    if (side === 'a' && app.exampleKind === 'pair') {
      loadExample('single');
      return;
    }
    app.exampleKind = null;
    app.committed = null;
    renderReportState(null);
    return;
  }

  const nextFiles = { ...app.files, [side]: null };
  const nextNames = { ...app.names, [side]: '' };

  if (nextFiles.b) {
    runLoad(
      (onProgress) => app.engine.load({
        b: nextFiles.b,
        a: nextFiles.a || undefined,
        names: nextNames,
      }, onProgress),
      { files: nextFiles, names: nextNames, exampleKind: null }
    );
  } else {
    app.files = nextFiles;
    app.names = nextNames;
    app.exampleKind = null;
    app.committed = null;
    renderReportState(null);
  }
}

function swapSlots() {
  if (!app.files.a && !app.files.b) return;
  const nextFiles = { a: app.files.b, b: app.files.a };
  const nextNames = { a: app.names.b, b: app.names.a };

  if (nextFiles.b) {
    runLoad(
      (onProgress) => app.engine.load({
        b: nextFiles.b,
        a: nextFiles.a || undefined,
        names: nextNames,
      }, onProgress),
      { files: nextFiles, names: nextNames, exampleKind: null }
    );
  } else {
    app.files = nextFiles;
    app.names = nextNames;
    app.exampleKind = null;
    app.committed = null;
    renderReportState(null);
  }
}

function bindSlotControls() {
  const wireSlot = (side, slotEl, pickBtn, inputEl, clearBtn) => {
    pickBtn.addEventListener('click', () => {
      inputEl.value = '';
      inputEl.click();
    });

    inputEl.addEventListener('change', () => {
      const file = inputEl.files && inputEl.files[0];
      inputEl.value = '';
      if (!file) return;
      assignFileToSlot(side, file);
    });

    clearBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      clearSlot(side);
    });

    slotEl.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      slotEl.classList.add('is-dragover');
    });
    slotEl.addEventListener('dragleave', (ev) => {
      if (!slotEl.contains(ev.relatedTarget)) {
        slotEl.classList.remove('is-dragover');
      }
    });
    slotEl.addEventListener('drop', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      slotEl.classList.remove('is-dragover');
      el.dropOverlay.hidden = true;
      const dropped = Array.from(ev.dataTransfer?.files || []);
      if (dropped.length >= 2) {
        assignFilePair(dropped[0], dropped[1]);
      } else if (dropped.length === 1) {
        assignFileToSlot(side, dropped[0]);
      }
    });
  };

  wireSlot('b', el.slotB, el.pickB, el.inputB, el.clearB);
  wireSlot('a', el.slotA, el.pickA, el.inputA, el.clearA);

  el.swapBtn.addEventListener('click', () => swapSlots());

  el.exampleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.example;
      if (kind) loadExample(kind);
    });
  });

  el.cancelBtn.addEventListener('click', () => {
    if (app.engine && app.isLoading) {
      app.engine.cancel();
    }
  });

  el.errorDismiss.addEventListener('click', () => clearError());

  // Global drag-and-drop overlay
  let dragDepth = 0;
  const hasFiles = (ev) => Array.from(ev.dataTransfer?.types || []).includes('Files');

  window.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    el.dropOverlay.hidden = false;
  });
  window.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.hidden = true;
  });
  // In the capture phase, because a slot handles its own drops and stops them there.
  window.addEventListener('drop', () => {
    dragDepth = 0;
    el.dropOverlay.hidden = true;
  }, true);
  window.addEventListener('drop', (ev) => {
    const dropped = Array.from(ev.dataTransfer?.files || []);
    if (dropped.length === 0) return;
    ev.preventDefault();
    if (dropped.length >= 2) {
      assignFilePair(dropped[0], dropped[1]);
    } else {
      assignFileToSlot('b', dropped[0]);
    }
  });

  // Global paste outside form inputs loads pasted text as a log
  document.addEventListener('paste', (ev) => {
    const target = ev.target;
    if (target && (target.matches('input, textarea, select, [contenteditable="true"]') || target.isContentEditable)) {
      return;
    }
    const text = ev.clipboardData?.getData('text/plain');
    if (!text) return;
    ev.preventDefault();
    const file = new File([text], 'pasted-log.txt', { type: 'text/plain;charset=utf-8' });
    assignFileToSlot('b', file);
  });
}

function bindTabsAndDialogs() {
  el.tabFindings.addEventListener('click', () => switchMainTab('findings'));
  el.tabPatterns.addEventListener('click', () => switchMainTab('patterns'));

  const onTabKey = (ev) => {
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
      ev.preventDefault();
      const next = document.activeElement === el.tabFindings ? 'patterns' : 'findings';
      switchMainTab(next);
      (next === 'findings' ? el.tabFindings : el.tabPatterns).focus();
    }
  };
  el.tabFindings.addEventListener('keydown', onTabKey);
  el.tabPatterns.addEventListener('keydown', onTabKey);

  el.openBriefBtn.addEventListener('click', () => {
    app.briefDialog.open({
      opener: el.openBriefBtn,
      selectedFindingId: app.selectedFindingId,
      defaultScope: 'all',
    });
  });
}

function boot() {
  initTheme();
  bindSlotControls();
  bindTabsAndDialogs();

  app.engine = new Knothole();

  app.map = new OverviewMap({
    onSelectLine: (side, line) => app.logViewer.goToLine(side, line, { highlight: true }),
    onSelectFinding: (id, opts) => selectFinding(id, opts),
    onSelectPattern: (id, opts) => selectPattern(id, opts),
  });

  app.findingsView = new FindingsView({
    onSelectFinding: (id, opts) => selectFinding(id, opts),
    onJumpLine: (side, line) => app.logViewer.goToLine(side, line, { highlight: true }),
    onOpenBriefForFinding: (findingId, opener) => {
      app.briefDialog.open({ opener, selectedFindingId: findingId, defaultScope: 'one' });
    },
    onSwitchToPatterns: () => {
      switchMainTab('patterns');
      el.tabPatterns.focus();
    },
    fetchOccurrence: (side, patternId, line) => app.engine.occurrence(side, patternId, line),
  });

  app.patternsView = new PatternsView({
    onSelectPattern: (id, opts) => selectPattern(id, opts),
  });

  app.logViewer = new LogViewer({
    fetchLines: (side, first, count) => app.engine.lines(side, first, count),
  });

  app.briefDialog = new BriefDialog({
    getBrief: (opts) => app.engine.brief(opts),
  });

  // Immediately run the pair example on first visit
  loadExample('pair');
}

boot();
