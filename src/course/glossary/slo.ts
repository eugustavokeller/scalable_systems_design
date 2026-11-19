export const terms: Record<string, string> = {
  sli: 'Service Level Indicator: a medida do que é um pedido bom para o usuário, como "respondeu com sucesso em até 300 ms".',
  slo: 'Service Level Objective: a meta para o SLI numa janela, como "99% dos pedidos bons em 30 dias".',
  'orçamento de erros': 'O quanto o SLO deixa falhar: com 99%, 1% dos pedidos da janela pode ser ruim. Gasto com incidentes, deploys e experimentos.',
  'burn rate': 'Velocidade de consumo do orçamento de erros: 1× gasta o orçamento exatamente no prazo da janela; 10×, em um décimo dele.',
};
