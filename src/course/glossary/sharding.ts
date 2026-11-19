export const terms: Record<string, string> = {
  shard: 'Uma partição dos dados: um banco que é dono de uma parte das chaves e recebe só as leituras e escritas delas.',
  'partição por faixa':
    'Cada shard é dono de um intervalo contínuo de chaves. Facilita buscar faixas, mas concentra carga quando as chaves populares são vizinhas.',
  'hash de partição': 'Escolher o shard pelo hash da chave, o que embaralha chaves vizinhas e espalha a carga, mas perde a ordem.',
  'chave quente': 'Uma chave que recebe uma fatia desproporcional do tráfego. Ela tem um único dono, então nenhuma partição a divide.',
  'hash consistente':
    'Shards e chaves num anel de hash; cada chave pertence ao próximo shard no anel. Adicionar ou remover um shard move só ~1/N das chaves.',
  'scatter-gather':
    'Consulta que não tem a chave de partição: é enviada a todos os shards, e a resposta espera o mais lento deles.',
};
