export const terms: Record<string, string> = {
  'sessão':
    'Sequência de operações de um mesmo usuário, identificada pelo app (cookie ou token). É a unidade em que se medem e se garantem as consistências desta lição.',
  'janela de leitura no primário':
    'Período depois de uma escrita em que as leituras daquela sessão vão ao primário, que nunca está atrasado. Precisa cobrir o momento em que o usuário relê, e cada milissegundo a mais vira carga no primário.',
  'posição de replicação':
    'Até que ponto do log do primário uma réplica já aplicou as mudanças. Uma réplica “em dia” é a que já passou da última escrita da sessão.',
  'token de versão':
    'Marca que o app guarda por sessão (cookie ou cabeçalho) com a versão da última escrita dela, para saber o que a próxima leitura precisa enxergar.',
  'leituras monotônicas':
    'Garantia de que, depois de ler um valor, a sessão nunca lê um valor mais antigo da mesma chave. Violá-la é “voltar no tempo”.',
  'sessão fixa':
    'Roteamento em que cada sessão lê sempre da mesma réplica (sticky). Garante leituras monotônicas, mas deixa a carga desigual e não garante read-your-writes.',
};
