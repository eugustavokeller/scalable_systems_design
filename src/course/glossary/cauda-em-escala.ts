export const terms: Record<string, string> = {
  'amplificação da cauda':
    'Quando um pedido depende de muitas chamadas, a lentidão rara de cada uma vira comum no todo: com N chamadas, a chance de esperar uma lenta é 1 − (1 − p)ᴺ.',
  'pedido de reserva':
    'Hedged request: se a resposta não chega em um limite (perto do p95), envia uma segunda cópia do pedido e usa a que voltar primeiro.',
};
