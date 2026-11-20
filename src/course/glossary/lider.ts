export const terms: Record<string, string> = {
  heartbeat: 'Sinal periódico que um nó manda para dizer que está vivo; a falta dele por um tempo é o que dispara a eleição de outro líder.',
  'split brain': 'Situação em que dois nós se acham líderes ao mesmo tempo e os dois aceitam escrita, fazendo os dados divergirem.',
  lease: 'Permissão com prazo: o líder só pode agir enquanto ela vale, e precisa renová-la com o coordenador antes de vencer.',
  'fencing token': 'Número que cresce a cada eleição e vai junto em cada escrita; o armazenamento recusa escritas com um número menor que o último visto.',
};
