export const terms: Record<string, string> = {
  'chave de idempotência':
    'Identificador único que o cliente gera para uma operação e repete em todas as tentativas, para o servidor reconhecer a repetição e não aplicá-la de novo.',
  'prazo de confirmação':
    'Tempo que a fila espera o consumidor confirmar um job antes de considerá-lo perdido e entregá-lo de novo (visibility timeout, no SQS).',
};
