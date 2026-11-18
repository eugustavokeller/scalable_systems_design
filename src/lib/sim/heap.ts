/** Min-heap de eventos por tempo; empate resolvido por ordem de inserção (estável). */
export interface Event {
  t: number;
  seq: number;
  fn: () => void;
}

export class EventHeap {
  private a: Event[] = [];
  private seq = 0;

  get size() {
    return this.a.length;
  }

  peek(): Event | undefined {
    return this.a[0];
  }

  push(t: number, fn: () => void) {
    const e = { t, seq: this.seq++, fn };
    const a = this.a;
    a.push(e);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(a[p], a[i])) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }

  pop(): Event | undefined {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

const less = (x: Event, y: Event) => x.t < y.t || (x.t === y.t && x.seq < y.seq);
