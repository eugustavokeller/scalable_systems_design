import { COL, db, server, users } from '../builders';
import type { Lesson, ScriptEvent } from '../types';
import type { NodeParams, Scenario } from '@/lib/sim/types';

/**
 * Backup e recuperação (roteiro 5): o disco do banco se perde e ele volta do último ponto
 * recuperável. Tempo comprimido: "a cada 30 s" faz o papel de "todo dia".
 */
const loja = (banco: NodeParams = {}): Scenario => ({
  windowMs: 5000,
  nodes: [
    users('users', { target: 'app', rps: 80, writeRatio: 0.3 }, { label: 'Clientes' }),
    server('app', { concurrency: 64, serviceMs: 5, queueLimit: 200, downstream: 'db' }, { label: 'App' }),
    db('db', { concurrency: 8, serviceMs: 12, backupEveryMs: 30_000, backupMs: 3000, walArchive: false, restoreMs: 15_000, ...banco }, { label: 'Banco', x: COL.data }),
  ],
});
const desastre: ScriptEvent[] = [{ at: 20_000, label: 'O disco do banco se perde', run: (sim) => sim.disaster('db') }];
const backupSlider = { type: 'slider' as const, node: 'db', param: 'backupEveryMs' as const, label: 'Backup completo a cada', min: 2000, max: 30_000, step: 1000, unit: 'ms' };
const walToggle = { type: 'toggle' as const, node: 'db', param: 'walArchive' as const, label: 'Arquivar o log (WAL) continuamente' };

export const lesson: Lesson = {
  slug: 'backup',
  chapter: 'dados',
  title: 'Backup, recuperação e retenção',
  summary: 'RPO e RTO: quanto dado você aceita perder e quanto tempo pode ficar fora. Backups completos, o log arquivado para voltar a qualquer instante, e o teste que quase ninguém faz.',
  minutes: 12,
  level: 'intermediário',
  goals: [
    'RPO e RTO: os dois números da recuperação',
    'Backup completo: frequência, custo e perda',
    'Recuperação até um ponto no tempo com o log arquivado',
    'Retenção, expurgo e testar a restauração',
  ],
  steps: [
    {
      kind: 'problema',
      title: 'O disco se foi',
      body: [
        'O banco tira um backup completo por "dia" (aqui, a cada 30 s de simulação). Aos 20 s, o disco se perde de vez: corrupção, um `DROP TABLE` errado, o volume apagado. Réplica não ajuda: ela copia o erro junto.',
        'A restauração volta ao último backup. Olhe **Dados perdidos (RPO)**: tudo o que foi escrito desde então sumiu. E **Tempo fora (RTO)**: o banco fica 15 s restaurando, com o app fora do ar.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Réplicas protegem contra a perda de uma máquina; backups protegem contra a perda dos dados. Um comando destrutivo chega às réplicas em milissegundos.',
      },
      scenario: loja(),
      script: desastre,
      watch: ['rpoMs', 'rtoMs', 'errorRate', 'p95'],
      highlight: ['db'],
    },
    {
      kind: 'solucao',
      title: 'Backups mais frequentes',
      body: [
        'O RPO é, no pior caso, o intervalo entre backups. Tire backups com mais frequência e o RPO cai junto. Antes do desastre, repare no preço: cada backup lê o banco inteiro e divide o disco com o tráfego, e o p95 tem picos a cada cópia.',
        'Baixe o intervalo e compare o p95 antes do desastre com o RPO depois dele. Não existe intervalo que dê RPO de segundos sem o banco passar o dia copiando.',
      ],
      callout: { kind: 'dica', text: 'Backups incrementais (só o que mudou desde o anterior) e snapshots do volume reduzem esse custo, mas continuam sendo fotos em instantes separados.' },
      scenario: loja(),
      script: desastre,
      watch: ['rpoMs', 'p95', 'rtoMs', 'errorRate'],
      controls: [backupSlider],
      highlight: ['db'],
    },
    {
      kind: 'tecnica',
      title: 'Voltar a qualquer instante',
      body: [
        'Todo banco escreve antes num log (o WAL, write-ahead log). Arquivando esse log continuamente num armazenamento à parte, dá para restaurar o último backup completo e **reaplicar** o log até um segundo antes do desastre: recuperação até um ponto no tempo (PITR).',
        'Ligue o arquivamento do log. O RPO cai para cerca de um segundo. O RTO sobe: além de restaurar, o banco reaplica todo o log desde o último backup completo. Quanto mais longe o último backup, mais longo o replay.',
      ],
      callout: { kind: 'ideia', text: 'Por isso PITR e backup completo andam juntos: o backup encurta o replay; o log fecha o buraco entre um backup e outro.' },
      scenario: loja(),
      script: desastre,
      watch: ['rpoMs', 'rtoMs', 'p95', 'errorRate'],
      controls: [walToggle],
      highlight: ['db'],
    },
    {
      kind: 'experimento',
      title: 'Quanto guardar, e por quanto tempo',
      body: [
        'Agora com o log arquivado, ajuste o intervalo do backup completo e veja o RTO: backups frequentes encurtam o replay, mas pesam no p95. O ponto certo depende de quanto tempo fora você aceita.',
        'Guardar também tem decisão: quantos backups manter (o de ontem, o da semana passada, o do mês), quando apagar dados que a lei manda apagar, e quando mover dados velhos para armazenamento barato. Retenção é custo, conformidade (LGPD) e capacidade de voltar atrás, tudo ao mesmo tempo.',
      ],
      callout: {
        kind: 'alerta',
        text: 'Backup que nunca foi restaurado é só esperança. Restaure de verdade, num ambiente separado, com frequência, e meça o tempo: é o seu RTO real.',
      },
      scenario: loja({ walArchive: true }),
      script: desastre,
      watch: ['rtoMs', 'rpoMs', 'p95', 'errorRate'],
      controls: [backupSlider],
      highlight: ['db'],
    },
    {
      kind: 'desafio',
      title: 'Os números do contrato',
      body: [
        'O contrato com o cliente diz: em caso de desastre, perder no máximo 2 s de dados e voltar em no máximo 30 s. Hoje o banco faz um backup completo a cada 30 s, sem log arquivado.',
        'Configure a proteção do banco. O disco se perde aos 20 s.',
      ],
      callout: { kind: 'dica', text: 'O RPO pede uma coisa; o RTO, com ela ligada, pede outra.' },
      scenario: loja(),
      script: desastre,
      watch: ['rpoMs', 'rtoMs', 'p95', 'errorRate'],
      controls: [walToggle, backupSlider],
      challenge: {
        goal: 'No desastre: RPO de até 2 s e RTO de até 30 s.',
        conditions: [
          { label: 'RPO ≤ 2 s', test: (s) => s.rpoMs != null && s.rpoMs <= 2000 },
          { label: 'RTO ≤ 30 s', test: (s) => s.rtoMs != null && s.rtoMs <= 30_000 },
        ],
        holdMs: 3000,
        solution: [
          { node: 'db', param: 'walArchive', value: true },
          { node: 'db', param: 'backupEveryMs', value: 10_000 },
        ],
        wrong: [[], [{ node: 'db', param: 'walArchive', value: true }], [{ node: 'db', param: 'backupEveryMs', value: 15_000 }]],
      },
      highlight: ['db'],
    },
  ],
  quiz: [
    {
      q: 'Backups completos a cada 24 h, sem log arquivado. Qual é o pior RPO?',
      options: ['Zero', 'Alguns segundos', 'Até 24 horas de dados', 'O tempo da restauração'],
      answer: 2,
      why: 'Se o desastre acontece logo antes do próximo backup, tudo desde o anterior se perde.',
    },
    {
      q: 'Por que réplicas não substituem backups?',
      options: [
        'Porque réplicas são mais lentas',
        'Porque um erro lógico (apagar dados, corromper) é replicado para elas em instantes',
        'Porque réplicas não guardam todos os dados',
        'Porque réplicas ficam em outra região',
      ],
      answer: 1,
      why: 'Réplicas copiam tudo, inclusive o erro. Backups guardam o passado.',
    },
    {
      q: 'Com o log arquivado, o que define o tempo de recuperação?',
      options: ['Só o tamanho do banco', 'Restaurar o último backup completo e reaplicar o log desde ele', 'O tempo desde o desastre', 'O número de réplicas'],
      answer: 1,
      why: 'O replay cresce com a distância até o último backup completo. Por isso os dois trabalham juntos.',
    },
  ],
};
