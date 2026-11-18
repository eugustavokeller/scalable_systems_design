export const terms: Record<string, string> = {
  'latência': 'Tempo entre o cliente enviar um pedido e receber a resposta. Soma rede, espera em filas e processamento.',
  'vazão': 'Quantos pedidos o sistema conclui por unidade de tempo (ex.: pedidos por segundo). Em inglês, throughput.',
  percentil:
    'Valor abaixo do qual fica uma fração das medições. p95 = 200 ms significa que 95% dos pedidos levaram até 200 ms e 5% levaram mais.',
  'utilização': 'Fração do tempo em que um recurso está ocupado. Perto de 100%, a espera em fila cresce de forma explosiva.',
  'lei de little':
    'L = λ · W: itens dentro do sistema = taxa de chegada × tempo que cada um passa lá. Serve para estimar capacidade e concorrência.',
  timeout: 'Tempo máximo que o cliente espera por uma resposta antes de desistir e tratar o pedido como falha.',
  'load shedding':
    'Recusar deliberadamente o excesso de carga (ex.: com 503 e fila curta) para que o que foi aceito seja atendido a tempo.',
};
