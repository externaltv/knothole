import { fmtInt } from './format.js';

export class BriefDialog {
  constructor(deps) {
    this.dialog = document.getElementById('brief-dialog');
    this.closeBtn = document.getElementById('brief-close');
    this.scopeAll = this.dialog.querySelector('input[name="brief-scope"][value="all"]');
    this.scopeOne = document.getElementById('brief-scope-one');
    this.scopeOneLabel = document.getElementById('brief-scope-one-label');
    this.maskCheck = document.getElementById('brief-mask');
    this.preview = document.getElementById('brief-preview');
    this.charCount = document.getElementById('brief-char-count');
    this.feedback = document.getElementById('brief-feedback');
    this.copyBtn = document.getElementById('brief-copy');
    this.downloadBtn = document.getElementById('brief-download');

    this.getBrief = deps.getBrief;
    this.opener = null;
    this.selectedFindingId = null;
    this.reqSeq = 0;
    this.feedbackTimer = null;

    this.bindEvents();
  }

  bindEvents() {
    this.closeBtn.addEventListener('click', () => this.close());
    this.dialog.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      this.close();
    });
    this.dialog.addEventListener('click', (ev) => {
      if (ev.target === this.dialog) this.close();
    });

    this.scopeAll.addEventListener('change', () => this.refresh());
    this.scopeOne.addEventListener('change', () => this.refresh());
    this.maskCheck.addEventListener('change', () => this.refresh());

    this.copyBtn.addEventListener('click', () => this.copyText());
    this.downloadBtn.addEventListener('click', () => this.downloadMd());
  }

  open({ opener, selectedFindingId, defaultScope = 'all' }) {
    this.opener = opener || document.activeElement;
    this.selectedFindingId = selectedFindingId;
    const hasFinding = selectedFindingId != null;

    this.scopeOne.disabled = !hasFinding;
    this.scopeOneLabel.classList.toggle('is-disabled', !hasFinding);

    if (defaultScope === 'one' && hasFinding) {
      this.scopeOne.checked = true;
    } else {
      this.scopeAll.checked = true;
    }

    this.feedback.textContent = '';
    this.copyBtn.textContent = 'Copy brief';
    if (!this.dialog.open) {
      this.dialog.showModal();
    }
    this.closeBtn.focus();
    this.refresh();
  }

  close() {
    if (this.dialog.open) {
      this.dialog.close();
    }
    if (this.opener && typeof this.opener.focus === 'function' && this.opener.isConnected) {
      this.opener.focus();
    }
    this.opener = null;
  }

  async refresh() {
    const seq = ++this.reqSeq;
    const findings = this.scopeOne.checked && this.selectedFindingId != null
      ? [this.selectedFindingId]
      : undefined;
    const mask = this.maskCheck.checked;

    this.ready = false;
    this.preview.value = 'Building brief...';
    this.charCount.textContent = '...';

    try {
      const text = await this.getBrief({
        findings,
        context: 3,
        mask,
        maxChars: 12000,
      });
      if (seq !== this.reqSeq) return;
      const safeText = typeof text === 'string' ? text : '';
      this.preview.value = safeText;
      this.ready = true;
      this.charCount.textContent = `${fmtInt(safeText.length)} characters`;
    } catch (err) {
      if (seq !== this.reqSeq) return;
      this.preview.value = `Could not generate brief: ${err?.message || 'unknown error'}`;
      this.charCount.textContent = '0 characters';
    }
  }

  async copyText() {
    if (!this.ready) return;
    const text = this.preview.value;

    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      try {
        this.preview.focus();
        this.preview.select();
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
    }

    clearTimeout(this.feedbackTimer);
    if (copied) {
      this.copyBtn.textContent = 'Copied';
      this.feedback.textContent = 'Copied to clipboard.';
      this.feedbackTimer = setTimeout(() => {
        this.copyBtn.textContent = 'Copy brief';
      }, 2200);
    } else {
      this.preview.focus();
      this.preview.select();
      this.feedback.textContent = 'Clipboard blocked. Text is selected so you can press Ctrl+C or Cmd+C.';
    }
  }

  downloadMd() {
    if (!this.ready) return;
    const text = this.preview.value;
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'knothole-brief.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.feedback.textContent = 'Downloaded knothole-brief.md.';
  }
}
