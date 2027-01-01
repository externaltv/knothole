// The page's side of the engine. Every load gets a fresh worker, and the old one keeps answering until
// the new report is ready, so cancelling is instant and two loads can never mix.

class Session {
  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.calls = new Map();
    this.next = 1;
    this.worker.onmessage = ({ data: { id, progress, result, error } }) => {
      const call = this.calls.get(id);
      if (!call) return;
      if (progress) return call.progress?.(progress);
      this.calls.delete(id);
      if (error !== undefined) call.reject(new Error(error)); else call.resolve(result);
    };
    this.worker.onerror = (event) => {
      event.preventDefault();
      this.end(new Error(event.message || 'The analysis stopped unexpectedly. The file may be too large for this browser.'));
    };
  }

  call(action, args, progress) {
    if (this.ended) return Promise.reject(this.ended);
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.calls.set(id, { resolve, reject, progress });
      this.worker.postMessage({ id, action, ...args });
    });
  }

  end(reason) {
    this.ended = reason;
    this.worker.terminate();
    for (const call of this.calls.values()) call.reject(reason);
    this.calls.clear();
  }
}

export class Knothole {
  load({ a, b, names = {} }, progress) {
    return this.start('load', { sources: { a, b }, names }, progress);
  }

  loadExample(which, progress) {
    return this.start('example', { which }, progress);
  }

  async start(action, args, progress) {
    this.cancel();
    const session = (this.loading = new Session());
    try {
      const report = await session.call(action, args, progress);
      this.current?.end(new Error('cancelled'));
      this.current = session;
      return report;
    } catch (error) {
      if (!session.ended) session.end(error);
      throw error;
    } finally {
      if (this.loading === session) this.loading = null;
    }
  }

  cancel() {
    this.loading?.end(new Error('cancelled'));
    this.loading = null;
  }

  ask(action, args) {
    return this.current ? this.current.call(action, args) : Promise.reject(new Error('No log is loaded.'));
  }

  grid(side, columns) { return this.ask('grid', { side, columns }); }
  lines(side, first, count) { return this.ask('lines', { side, first, count }); }
  hits(side, pattern, from = 1, limit = 1) { return this.ask('hits', { side, pattern, from, limit }); }
  brief(options = {}) { return this.ask('brief', { options }); }
}
