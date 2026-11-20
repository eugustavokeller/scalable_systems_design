export const terms: Record<string, string> = {
  'atualização perdida':
    'Duas escritas leem o mesmo valor e gravam em cima uma da outra; a primeira some sem que ninguém perceba (lost update).',
  'controle otimista':
    'Em vez de travar a linha, a escrita confere se a versão ainda é a que ela leu; se mudou, aborta e tenta de novo.',
  'linha quente': 'Uma linha do banco disputada por muitas escritas ao mesmo tempo, que passa a ser o gargalo do sistema inteiro.',
};
