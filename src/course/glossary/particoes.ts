export const terms: Record<string, string> = {
  partição:
    'Num log como o Kafka, uma das N filas ordenadas em que um tópico é dividido; a chave da mensagem escolhe a partição, e cada partição é lida por um consumidor de cada vez.',
  dlq: 'Dead letter queue, a fila de mensagens mortas: para onde vão as mensagens que falharam tantas vezes que não adianta tentar de novo.',
  'mensagem envenenada': 'Mensagem que faz o consumidor falhar toda vez que tenta processá-la.',
};
