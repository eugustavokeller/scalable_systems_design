export const terms: Record<string, string> = {
  'escala vertical': 'Aumentar a capacidade trocando a máquina por uma maior (mais CPU, memória, disco). Em inglês, scale up.',
  'escala horizontal': 'Aumentar a capacidade somando mais máquinas que dividem a carga, em geral atrás de um balanceador. Em inglês, scale out.',
  'ponto único de falha': 'Componente cuja falha sozinha derruba o sistema inteiro (single point of failure, SPOF).',
  stateless:
    'Servidor que não guarda nada importante entre pedidos na memória ou disco local; qualquer instância pode atender qualquer pedido.',
  'n+1': 'Dimensionar com a quantidade de máquinas necessária para o pico mais uma de sobra, para tolerar a perda de qualquer uma.',
};
