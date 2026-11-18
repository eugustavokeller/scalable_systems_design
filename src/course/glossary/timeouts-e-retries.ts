export const terms: Record<string, string> = {
  retry: 'Repetir automaticamente uma chamada que falhou ou estourou o timeout, na esperança de que a falha tenha sido passageira.',
  amplificação:
    'Quantas chamadas reais cada requisição lógica gera por causa de retries. Em sobrecarga, ela multiplica a carga justamente quando falta capacidade.',
  'backoff exponencial': 'Política de retry em que a espera entre tentativas dobra a cada falha (ex.: 100 ms, 200 ms, 400 ms…).',
  jitter: 'Aleatoriedade somada à espera do backoff para que clientes que falharam juntos não voltem todos no mesmo instante.',
  'falha metaestável':
    'Estado ruim que se sustenta sozinho: um gatilho passageiro (lentidão, pico) inicia um ciclo de retries e filas cheias que continua mesmo depois que a causa some.',
  'descarte de carga':
    'Recusar trabalho de propósito quando o sistema está saturado (load shedding), por exemplo com filas curtas, para atender bem o que for aceito.',
};
