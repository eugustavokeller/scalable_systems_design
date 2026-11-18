export const terms: Record<string, string> = {
  'load balancer': 'Componente que recebe todo o tráfego por um único endereço e o distribui entre vários servidores (o pool).',
  'round robin': 'Estratégia de balanceamento que envia cada pedido ao próximo servidor da lista, em rodízio.',
  'menos conexões': 'Estratégia que envia o pedido ao servidor com menos requisições em andamento (least connections).',
  'health check': 'Verificação periódica (ex.: GET /health) que o balanceador faz para tirar do pool servidores que não respondem.',
};
