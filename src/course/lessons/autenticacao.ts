import { COL, cache, db, limiter, server, users } from '../builders';
import type { Lesson } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Autenticação em escala (roteiro 5). Toda requisição precisa saber quem é o usuário. Onde essa
 * resposta mora decide o custo: sessão no banco, sessão num cache, ou token assinado (JWT)
 * verificado localmente. `sagaOrder` do app escolhe as etapas de cada requisição.
 */
const api = (rps = 950, app: NodeParams = {}): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('users', { target: 'app', rps, keys: 20_000, zipf: 0.9 }, { label: 'Usuários logados' }),
    server('app', { concurrency: 128, serviceMs: 4, queueLimit: 400, pipeline: ['sessdb', 'svc'], sagaOrder: 'sessdb,svc', ...app }, { label: 'API' }),
    cache('sess', { capacity: 15_000, ttlMs: 60_000, downstream: 'sessdb', costPerMonth: 60 }, { label: 'Cache de sessões', y: 160 }),
    db('sessdb', { concurrency: 8, serviceMs: 8.5, queueLimit: 400 }, { label: 'Banco de sessões', x: COL.data, y: 160 }),
    server('svc', { concurrency: 64, serviceMs: 10, queueLimit: 400 }, { label: 'Lógica do pedido', x: COL.data, y: 400 }),
  ],
});
const AUTH = [
  { value: 'sessdb,svc', label: 'Sessão consultada no banco' },
  { value: 'sess,svc', label: 'Sessão num cache (Redis)' },
  { value: 'svc', label: 'Token assinado (JWT), verificado no app' },
];
const authSelect = { type: 'select' as const, node: 'app', param: 'sagaOrder' as const, label: 'Como saber quem é o usuário', options: AUTH };

/** Login: verificar a senha custa caro de propósito (bcrypt/argon2, ~100 ms de CPU). */
const login = (lim: NodeParams = {}, bot = 300): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('gente', { target: 'lim', rps: 20, heavyRatio: 1 }, { label: 'Pessoas fazendo login', group: 'normal', y: 200 }),
    users('bot', { target: 'lim', rps: bot, heavyRatio: 1 }, { label: 'Robô testando senhas', group: 'bot', y: 380 }),
    limiter('lim', { downstream: 'auth', enabled: false, perClientRps: 30, burst: 30, ...lim }, { label: 'Limite de tentativas' }),
    server('auth', { concurrency: 16, serviceMs: 10, heavyFactor: 10, queueLimit: 100 }, { label: 'Serviço de login' }),
  ],
});

export const lesson: Lesson = {
  slug: 'autenticacao',
  chapter: 'confiabilidade',
  title: 'Autenticação em escala',
  summary: 'Saber quem é o usuário em cada requisição tem um custo, e um alvo. Sessões no banco, no cache ou em tokens assinados; senha cara de propósito; e o robô que testa senhas.',
  minutes: 13,
  level: 'intermediário',
  goals: [
    'Autenticação × autorização',
    'Sessão no banco, no cache ou token assinado (JWT)',
    'O preço de não poder revogar um token',
    'Login caro de propósito e limite de tentativas',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'Quem é você? (950 vezes por segundo)',
      body: [
        '**Autenticação** responde "quem é você"; **autorização**, "você pode fazer isto". As duas acontecem em toda requisição. Aqui, cada chamada da API procura a sessão do usuário no banco antes de fazer o trabalho de verdade.',
        'São 950 requisições por segundo, e o banco de sessões aguenta pouco mais que isso. Ele vira o gargalo de tudo: a lógica do pedido está folgada, mas cada chamada espera a fila da sessão.',
      ],
      callout: { kind: 'ideia', text: 'É o mesmo desenho desta plataforma: a sessão fica no banco, com um cache em Redis na frente. A troca entre cada modelo é exatamente a dos próximos passos.' },
      scenario: api(),
      watch: ['p95', 'errorRate', 'dbRps', 'throughput'],
      resources: ['sessdb'],
      highlight: ['sessdb'],
    },
    {
      kind: 'solucao',
      title: 'Cache ou token assinado',
      body: [
        'Duas saídas. Um cache de sessões (Redis) responde a maioria das consultas da memória, e o banco só vê as que faltam. Ou um **token assinado** (JWT): o servidor de login assina "este é o usuário 42, vale até 10h15", e cada serviço confere a assinatura sozinho, sem consultar ninguém.',
        'Teste as três opções. As duas novas tiram o banco do caminho; o token assinado tira até o cache.',
      ],
      callout: {
        kind: 'alerta',
        text: 'O preço do token assinado: ele vale até expirar. Se o usuário sair, trocar a senha ou for bloqueado, o token roubado continua funcionando. Por isso tokens de acesso duram minutos, com um refresh token (revogável) para renová-los.',
      },
      scenario: api(),
      watch: ['p95', 'errorRate', 'dbRps', 'hitRate'],
      controls: [authSelect],
      highlight: ['app'],
    },
    {
      kind: 'problema',
      title: 'O robô que testa senhas',
      body: [
        'O login guarda senhas com bcrypt ou argon2: funções lentas de propósito (~100 ms de CPU por tentativa), para que um vazamento do banco não vire senhas em minutos. O preço é que cada tentativa de login é cara.',
        'Um robô testa 300 senhas por segundo (credential stuffing, com listas vazadas de outros sites). O serviço de login fica cheio, e as pessoas de verdade não conseguem entrar.',
      ],
      callout: { kind: 'dica', text: 'Senha nunca vai em texto, nem em log, nem cifrada com chave que o servidor guarda. Hash lento e com sal; o resto é só comparar.' },
      scenario: login(),
      watch: ['errorRate@normal', 'p95@normal', 'errorRate@bot', 'throughput'],
      highlight: ['auth'],
    },
    {
      kind: 'tecnica',
      title: 'Limite de tentativas',
      body: [
        'Ligue o limite por origem: cada origem pode tentar 30 logins por segundo (aqui, o robô é uma origem e as pessoas são outra; na vida real, o limite vale por IP e por conta). O robô é barrado no limitador, antes de gastar CPU no bcrypt, e as pessoas voltam a entrar.',
        'Na vida real, o limite vale por IP, por conta e por faixa de IP, cresce a cada falha (1 s, 2 s, 4 s...), e vem junto de um segundo fator (MFA) e de alertas para contas atacadas.',
      ],
      callout: { kind: 'alerta', text: 'Limite só por IP não basta: robôs usam milhares de IPs. Limite também por conta atacada, e responda igual para "usuário não existe" e "senha errada".' },
      scenario: login(),
      watch: ['errorRate@normal', 'p95@normal', 'errorRate@bot', 'throughput'],
      controls: [{ type: 'toggle', node: 'lim', param: 'enabled', label: 'Limitar tentativas por origem' }],
      highlight: ['lim'],
    },
    {
      kind: 'desafio',
      title: 'Pico de acesso',
      body: [
        'Promoção: 1.200 requisições por segundo de usuários logados, e cada uma consulta a sessão no banco. O time de segurança exige que um usuário bloqueado perca o acesso em segundos, então tokens que valem 15 minutos estão fora.',
        'Deixe a API rápida sem abrir mão de poder revogar sessões.',
      ],
      callout: { kind: 'dica', text: 'Das três opções, uma é rápida mas não revoga; outra revoga mas não aguenta. E a terceira? Apagar a sessão do cache e do banco revoga na hora.' },
      scenario: api(1200),
      watch: ['p95', 'errorRate', 'dbRps', 'hitRate'],
      controls: [authSelect],
      challenge: {
        goal: 'p95 abaixo de 100 ms e erros abaixo de 0,5%, com sessões revogáveis.',
        conditions: [
          { label: 'p95 < 100 ms', test: (s) => s.p95 != null && s.p95 < 100 },
          { label: 'erros < 0,5%', test: (s) => s.errorRate < 0.5 },
          { label: 'sessão revogável (consultada a cada requisição)', test: (s) => (s.nodes.sess?.rps ?? 0) + (s.nodes.sessdb?.rps ?? 0) > 600 },
        ],
        holdMs: 4000,
        solution: [{ node: 'app', param: 'sagaOrder', value: 'sess,svc' }],
        wrong: [[], [{ node: 'app', param: 'sagaOrder', value: 'svc' }]],
      },
      highlight: ['app'],
    },
  ],
  quiz: [
    {
      q: 'Qual a diferença entre autenticação e autorização?',
      options: [
        'Nenhuma',
        'Autenticação descobre quem é o usuário; autorização decide o que ele pode fazer',
        'Autenticação é para APIs; autorização é para sites',
        'Autorização acontece só no login',
      ],
      answer: 1,
      why: 'Primeiro se prova a identidade; depois, a cada ação, se confere a permissão daquela identidade.',
    },
    {
      q: 'Qual é a principal desvantagem de um JWT de longa duração?',
      options: ['É lento de verificar', 'Não dá para revogá-lo antes de expirar sem voltar a consultar algum estado', 'Não funciona entre serviços', 'Ocupa muito espaço no banco'],
      answer: 1,
      why: 'O token se valida sozinho; é isso que o torna rápido e também impossível de cancelar sem uma lista de revogação.',
    },
    {
      q: 'Por que limitar as tentativas de login antes de verificar a senha?',
      options: [
        'Para economizar banda',
        'Porque verificar a senha é caro de propósito, e o atacante faria o serviço gastar CPU em cada tentativa',
        'Porque o hash é rápido',
        'Para guardar menos logs',
      ],
      answer: 1,
      why: 'O limitador barra o abuso barato antes do trabalho caro, protegendo também quem está tentando entrar de verdade.',
    },
  ],
};
