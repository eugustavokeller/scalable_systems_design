export const terms: Record<string, string> = {
  'rolling deploy': 'Deploy que troca os servidores em ondas, poucos por vez, para que a maior parte da frota continue atendendo.',
  canário: 'Primeiro servidor (ou pequena fração do tráfego) que recebe a versão nova; se as métricas pioram, a versão volta antes de chegar ao resto.',
  drenagem: 'Tirar um servidor da rotação do load balancer e esperar as requisições abertas terminarem antes de desligá-lo.',
};
