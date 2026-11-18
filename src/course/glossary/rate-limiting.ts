export const terms: Record<string, string> = {
  'rate limiter':
    'Componente que limita quantos pedidos cada cliente (chave de API, conta, IP) pode fazer por intervalo de tempo e recusa o excesso.',
  '429': 'Código HTTP “Too Many Requests”: o cliente passou do limite. Costuma vir com o cabeçalho Retry-After dizendo quando tentar de novo.',
  'token bucket':
    'Algoritmo de rate limiting: um balde de fichas reabastecido a uma taxa fixa até um máximo; cada pedido gasta uma ficha e, sem fichas, é recusado. A taxa controla o uso médio e o tamanho do balde, a rajada.',
};
