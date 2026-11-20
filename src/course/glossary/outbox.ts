export const terms: Record<string, string> = {
  outbox:
    'Tabela no mesmo banco em que a aplicação grava o evento junto com a escrita, na mesma transação; um relay lê a tabela e publica no broker, repetindo até conseguir.',
  'dupla escrita': 'Gravar a mesma mudança em dois sistemas (banco e broker) sem uma transação entre eles: uma escrita pode dar certo e a outra não.',
};
