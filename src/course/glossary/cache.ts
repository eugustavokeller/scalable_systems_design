export const terms: Record<string, string> = {
  'cache-aside':
    'Padrão em que o app consulta o cache primeiro; em caso de falha, lê do banco e grava o resultado no cache (também chamado de lazy loading).',
  'taxa de acerto': 'Fração das leituras respondidas pelo cache sem ir ao banco (hit rate).',
  'distribuição zipf':
    'Distribuição em que poucos itens concentram a maior parte dos acessos; o item de posição k é acessado na proporção de 1/kˢ.',
  lru: 'Least Recently Used: política de descarte que remove a entrada acessada há mais tempo quando o cache enche.',
  'cache frio': 'Cache vazio (recém-iniciado ou reiniciado): quase todas as leituras são falhas até ele ser preenchido.',
  ttl: 'Time To Live: por quanto tempo uma entrada do cache é considerada válida antes de expirar.',
  'invalidação': 'Remover uma entrada do cache quando o dado de origem muda, para que a próxima leitura busque o valor novo.',
  'thundering herd':
    'Avalanche de pedidos simultâneos que vão à origem ao mesmo tempo, por exemplo quando uma chave quente expira ou o cache volta vazio.',
};
