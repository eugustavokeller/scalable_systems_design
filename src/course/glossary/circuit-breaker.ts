export const terms: Record<string, string> = {
  'falha em cascata':
    'Quando a falha ou a lentidão de um componente se espalha para quem depende dele e, dali, para tudo que divide recursos com quem depende.',
  'circuit breaker':
    'Proteção na chamada a uma dependência: depois de muitas falhas numa janela, para de chamar por um tempo (aberto) e falha na hora, sem esperar.',
  'meio aberto':
    'Estado do circuit breaker depois do tempo aberto: deixa passar poucas chamadas de teste. Se derem certo ele fecha, se falharem ele abre de novo.',
  fallback: 'Resposta alternativa, pior mas útil, usada quando a dependência falha: um valor estimado, a última resposta guardada, um padrão.',
};
