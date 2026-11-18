export const terms: Record<string, string> = {
  'fila de mensagens':
    'Componente que guarda mensagens enviadas por produtores até que um consumidor as processe, desacoplando quem pede de quem executa (ex.: SQS, RabbitMQ, Kafka).',
  worker: 'Processo que consome mensagens de uma fila e executa o trabalho pesado fora do caminho da requisição do usuário.',
  backlog: 'Quantidade de mensagens esperando na fila. Se só cresce, a chegada supera a capacidade dos consumidores.',
  'at-least-once':
    'Garantia de entrega “pelo menos uma vez”: mensagens não confirmadas voltam para a fila, então nada se perde, mas um job pode rodar mais de uma vez.',
  idempotência:
    'Propriedade de uma operação que pode ser repetida sem mudar o resultado além da primeira execução (ex.: cobrar usando uma chave única por pedido).',
  backpressure:
    'Sinal que o consumidor sobrecarregado manda de volta ao produtor (recusa, fila cheia, espera) para que ele desacelere em vez de acumular trabalho sem limite.',
};
