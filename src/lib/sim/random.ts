/** PRNG determinístico (mulberry32): o mesmo seed reproduz o mesmo passo. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Intervalo exponencial com média `mean`. */
export const expo = (rng: () => number, mean: number) => -Math.log(1 - rng()) * mean;

/**
 * Tempo de serviço com cauda realista: metade fixa + metade exponencial.
 * Média = `mean`, mas com p99 ≈ 2.8× a média (servidores reais não são constantes).
 */
export const serviceTime = (rng: () => number, mean: number) => mean * 0.5 + expo(rng, mean * 0.5);

/** Amostrador Zipf com CDF pré-calculada (busca binária). */
export function zipfSampler(n: number, s: number, rng: () => number): () => number {
  const cdf = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += 1 / Math.pow(i + 1, s);
    cdf[i] = sum;
  }
  for (let i = 0; i < n; i++) cdf[i] /= sum;
  return () => {
    const u = rng();
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cdf[mid] < u) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
}

export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}
