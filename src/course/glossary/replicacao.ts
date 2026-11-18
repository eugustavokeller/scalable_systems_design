export const terms: Record<string, string> = {
  'primário': 'O nó do banco que aceita escritas e as propaga para as réplicas (também chamado de líder).',
  'réplicas de leitura':
    'Cópias do banco que recebem as mudanças do primário e atendem leituras, dividindo essa carga entre várias máquinas.',
  'replicação assíncrona':
    'O primário confirma a escrita ao cliente antes de as réplicas a aplicarem; é rápida, mas as réplicas ficam um pouco atrás.',
  'atraso de replicação': 'Tempo entre uma escrita ser confirmada no primário e ficar visível numa réplica (replication lag).',
  'leitura velha': 'Leitura servida por uma réplica que ainda não aplicou a escrita mais recente daquele dado (stale read).',
  'read-your-writes':
    'Garantia de que um usuário sempre enxerga as próprias escritas nas leituras seguintes, mesmo que outros ainda vejam o valor antigo.',
  'consistência eventual':
    'Garantia de que, sem novas escritas, todas as cópias acabam convergindo para o mesmo valor, mas sem prazo fixo.',
  failover: 'Promover uma réplica a primário quando o primário falha, para que as escritas voltem a funcionar.',
  sharding: 'Dividir os dados em partições (shards), cada uma com seu próprio primário, para escalar escritas e armazenamento.',
};
