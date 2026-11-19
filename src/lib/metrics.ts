import type { GroupMetricKey, MetricKey, Snapshot, WatchKey } from './sim/types';

export type Level = 'good' | 'warn' | 'bad' | 'none';

interface MetricDef {
  label: string;
  hint: string;
  fmt: (v: number | null) => string;
  level?: (v: number | null) => Level;
  /** Para a sparkline: maior é melhor? */
  higherIsBetter?: boolean;
}

/** Decimal com vírgula (pt-BR). */
const dec = (v: number, digits: number) => v.toFixed(digits).replace('.', ',');
const ms = (v: number | null) => (v == null ? '—' : v >= 1000 ? `${dec(v / 1000, v >= 10_000 ? 0 : 1)} s` : `${Math.round(v)} ms`);
const pct = (v: number | null) => (v == null ? '—' : `${v < 10 && v > 0 ? dec(v, 1) : Math.round(v)}%`);
const num = (v: number | null) => (v == null ? '—' : v >= 1000 ? `${dec(v / 1000, 1)}k` : `${Math.round(v)}`);
const latLevel = (good: number, warn: number) => (v: number | null): Level =>
  v == null ? 'none' : v <= good ? 'good' : v <= warn ? 'warn' : 'bad';

export const METRICS: Record<MetricKey, MetricDef> = {
  offered: { label: 'Carga', hint: 'Requisições concluídas (com ou sem sucesso) por segundo.', fmt: (v) => `${num(v)}/s` },
  throughput: {
    label: 'Vazão útil',
    hint: 'Requisições respondidas com sucesso por segundo (goodput).',
    fmt: (v) => `${num(v)}/s`,
    higherIsBetter: true,
  },
  errorRate: {
    label: 'Erros',
    hint: 'Fração das requisições que falharam ou estouraram o timeout.',
    fmt: pct,
    level: (v) => (v == null ? 'none' : v < 0.5 ? 'good' : v < 5 ? 'warn' : 'bad'),
  },
  p50: { label: 'Latência p50', hint: 'Metade das requisições é mais rápida que isto.', fmt: ms, level: latLevel(120, 400) },
  p95: { label: 'Latência p95', hint: '95% das requisições são mais rápidas que isto.', fmt: ms, level: latLevel(250, 800) },
  p99: { label: 'Latência p99', hint: 'A cauda: 1 em cada 100 é mais lenta que isto.', fmt: ms, level: latLevel(400, 1200) },
  amplification: {
    label: 'Tentativas / req.',
    hint: 'Quantas chamadas cada requisição lógica gerou. Acima de 1 = retries.',
    fmt: (v) => (v == null ? '—' : `${dec(v, 2)}×`),
    level: (v) => (v == null ? 'none' : v < 1.1 ? 'good' : v < 1.6 ? 'warn' : 'bad'),
  },
  cost: { label: 'Custo / mês', hint: 'Soma do custo mensal dos componentes ligados.', fmt: (v) => (v == null ? '—' : `US$ ${num(v)}`) },
  hitRate: {
    label: 'Acerto do cache',
    hint: 'Fração das leituras servidas pelo cache.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v > 0.8 ? 'good' : v > 0.5 ? 'warn' : 'bad'),
    higherIsBetter: true,
  },
  staleRate: {
    label: 'Leituras velhas',
    hint: 'Leituras em réplicas que ainda não receberam a última escrita.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.01 ? 'good' : v < 0.05 ? 'warn' : 'bad'),
  },
  rywRate: {
    label: 'Escrita própria sumida',
    hint: 'Leituras em que o usuário não viu a própria escrita (read-your-writes violado), entre as leituras de chaves que ele já escreveu.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.01 ? 'good' : v < 0.05 ? 'warn' : 'bad'),
  },
  monotonicRate: {
    label: 'Voltas no tempo',
    hint: 'Releituras em que o usuário viu um dado mais velho do que já tinha visto (leituras monotônicas violadas).',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.01 ? 'good' : v < 0.05 ? 'warn' : 'bad'),
  },
  primaryReadRate: {
    label: 'Leituras no primário',
    hint: 'Fração das leituras servidas pelo primário. Quanto maior, menos o banco de leitura alivia o primário.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.15 ? 'good' : v < 0.5 ? 'warn' : 'bad'),
  },
  inconsistentRate: {
    label: 'Pedidos inconsistentes',
    hint: 'Sagas que falharam no meio e deixaram etapas aplicadas sem desfazer (estoque reservado de um pedido que não foi pago).',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v === 0 ? 'good' : v < 0.01 ? 'warn' : 'bad'),
  },
  compensationRate: {
    label: 'Compensações/s',
    hint: 'Etapas desfeitas por segundo: trabalho feito e jogado fora porque uma etapa seguinte falhou.',
    fmt: (v) => (v == null ? '—' : `${dec(v, v < 10 ? 1 : 0)}/s`),
  },
  tokenRate: {
    label: 'Tokens/s',
    hint: 'Tokens gerados por segundo nos pedidos que deram certo: a vazão de um serviço de modelos.',
    fmt: num,
    higherIsBetter: true,
  },
  costPerMTok: {
    label: 'US$ por milhão de tokens',
    hint: 'Custo mensal da infraestrutura dividido pelos tokens que ela gera num mês nesse ritmo.',
    fmt: (v) => (v == null ? '—' : `US$ ${dec(v, v < 10 ? 2 : 0)}`),
  },
  sloGood: {
    label: 'Pedidos bons (SLI)',
    hint: 'Fração dos pedidos que deram certo e responderam abaixo do limite de latência do SLO.',
    fmt: (v) => (v == null ? '—' : `${dec(v * 100, v > 0.99 ? 2 : 1)}%`),
    higherIsBetter: true,
  },
  burnRate: {
    label: 'Burn rate',
    hint: 'Velocidade de consumo do orçamento de erros: 1× gasta o orçamento exatamente no prazo; 10× acaba com ele em um décimo do tempo.',
    fmt: (v) => (v == null ? '—' : `${dec(v, v < 10 ? 1 : 0)}×`),
    level: (v) => (v == null ? 'none' : v <= 1 ? 'good' : v <= 5 ? 'warn' : 'bad'),
  },
  budgetLeft: {
    label: 'Orçamento restante',
    hint: 'Quanto do orçamento de erros da janela ainda sobra. Abaixo de zero, o SLO foi quebrado.',
    fmt: (v) => (v == null ? '—' : `${Math.round(v * 100)}%`),
    level: (v) => (v == null ? 'none' : v > 0.5 ? 'good' : v > 0 ? 'warn' : 'bad'),
    higherIsBetter: true,
  },
  hedgeRate: {
    label: 'Pedidos de reserva',
    hint: 'Fração das chamadas a backends que demoraram mais que o limite e ganharam uma segunda cópia: carga extra nos backends.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.05 ? 'good' : v < 0.2 ? 'warn' : 'bad'),
  },
  duplicateRate: {
    label: 'Efeitos duplicados',
    hint: 'Operações (escritas, jobs) aplicadas mais de uma vez: a cobrança em dobro, o e-mail repetido.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v === 0 ? 'good' : v < 0.01 ? 'warn' : 'bad'),
  },
  quorumStaleRate: {
    label: 'Leituras velhas (quórum)',
    hint: 'Leituras que devolveram uma versão mais velha que a última escrita já confirmada ao cliente.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.005 ? 'good' : v < 0.03 ? 'warn' : 'bad'),
  },
  shardSkew: {
    label: 'Desequilíbrio',
    hint: 'Carga do shard mais carregado dividida pela média dos shards. 1× = equilibrado.',
    fmt: (v) => (v == null ? '—' : `${dec(v, 2)}×`),
    level: (v) => (v == null ? 'none' : v < 1.3 ? 'good' : v < 2 ? 'warn' : 'bad'),
  },
  movedRate: {
    label: 'Chaves a migrar',
    hint: 'Fração das chaves que mudaram de shard na última mudança no número de shards ou na estratégia: dados que teriam de ser copiados.',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.1 ? 'good' : v < 0.4 ? 'warn' : 'bad'),
  },
  scatterP95: {
    label: 'Busca em todos p95',
    hint: 'p95 das buscas sem chave, que perguntam a todos os shards e esperam o mais lento.',
    fmt: ms,
    level: latLevel(250, 800),
  },
  degradedRate: {
    label: 'Respostas degradadas',
    hint: 'Fração das respostas com sucesso que vieram do fallback (resposta pior, mas sem erro).',
    fmt: (v) => pct(v == null ? null : v * 100),
    level: (v) => (v == null ? 'none' : v < 0.05 ? 'good' : v < 0.3 ? 'warn' : 'bad'),
  },
  backlog: {
    label: 'Fila acumulada',
    hint: 'Mensagens esperando um worker.',
    fmt: num,
    level: (v) => (v == null ? 'none' : v < 50 ? 'good' : v < 500 ? 'warn' : 'bad'),
  },
  jobLatency: {
    label: 'Tempo do job p95',
    hint: 'Do pedido até o job terminar no worker.',
    fmt: ms,
    level: latLevel(2000, 10_000),
  },
  dbRps: { label: 'Carga no banco', hint: 'Consultas por segundo que chegam aos bancos.', fmt: (v) => `${num(v)}/s` },
};

/** Nome de exibição dos grupos de clientes usados nas lições (o id do grupo, se não estiver aqui). */
const GROUP_LABEL: Record<string, string> = {
  catalogo: 'catálogo',
  checkout: 'checkout',
  normal: 'normais',
  bot: 'script',
  brasil: 'Brasil',
  asia: 'Ásia',
  leitura: 'leituras',
  escrita: 'escritas',
};

const isGroupKey = (k: WatchKey): k is GroupMetricKey => k.includes('@');

const splitGroupKey = (k: GroupMetricKey) => {
  const i = k.indexOf('@');
  return { metric: k.slice(0, i) as 'errorRate' | 'throughput' | 'p50' | 'p95', group: k.slice(i + 1) };
};

/** Definição de uma métrica do painel, incluindo as de grupo (`errorRate@catalogo`). */
export function metricDef(k: WatchKey): MetricDef {
  if (!isGroupKey(k)) return METRICS[k];
  const { metric, group } = splitGroupKey(k);
  const base = METRICS[metric];
  const g = GROUP_LABEL[group] ?? group;
  return { ...base, label: `${base.label} · ${g}`, hint: `${base.hint} Só os pedidos de ${g}.` };
}

export function metricValue(s: Snapshot, k: WatchKey): number | null {
  if (!isGroupKey(k)) return s[k] as number | null;
  const { metric, group } = splitGroupKey(k);
  const g = s.byGroup[group];
  return g ? g[metric] : null;
}

export const fmtMs = ms;
export const fmtNum = num;
