export const terms: Record<string, string> = {
  'replicação sem líder':
    'Modelo em que toda réplica aceita escritas: o coordenador envia cada escrita e cada leitura a várias réplicas e espera um número mínimo de respostas.',
  quórum:
    'Número mínimo de réplicas que precisam responder: W para uma escrita ser confirmada, R para uma leitura. Com R + W > N, os grupos sempre se cruzam.',
  'read repair':
    'Durante uma leitura, o coordenador nota réplicas que devolveram versões mais velhas e reescreve nelas a versão mais nova.',
};
