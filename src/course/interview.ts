/**
 * Trilha "Entrevista de system design" (ADR 0018): as 56 lições e as 10 missões do Laboratório
 * reorganizadas em 14 dias, na ordem em que uma entrevista cobra: requisitos e números primeiro,
 * blocos de construção, dados, assíncrono, falhas e, por fim, casos de ponta a ponta.
 * `interview.test.ts` confere que toda lição e toda missão aparecem, cada lição uma vez só.
 */
type Text = { pt: string; en: string };

export interface InterviewDay {
  /** 1 a 14 */
  day: number;
  title: Text;
  /** O que o dia treina, em uma frase. */
  focus: Text;
  /** Slugs das lições, na ordem de estudo do dia. */
  lessons: string[];
  /** Missões do Laboratório para fixar (a primeira é a principal). */
  missions: string[];
  /** Pergunta de entrevista para responder em voz alta no fim do dia. */
  drill: Text;
}

export const INTERVIEW_DAYS: InterviewDay[] = [
  {
    day: 1,
    title: { pt: 'Requisitos e estimativas', en: 'Requirements and estimates' },
    focus: {
      pt: 'Os primeiros 5 minutos da entrevista: perguntar, estimar carga e achar o recurso que acaba primeiro.',
      en: 'The first 5 minutes of the interview: ask, estimate load and find the resource that runs out first.',
    },
    lessons: ['requisitos', 'latencia-e-vazao', 'gargalo', 'complexidade'],
    missions: ['maquina-certa'],
    drill: {
      pt: 'Quantos servidores um serviço com 10 milhões de usuários ativos por dia precisa? Mostre a conta.',
      en: 'How many servers does a service with 10 million daily active users need? Show the math.',
    },
  },
  {
    day: 2,
    title: { pt: 'A requisição e a API', en: 'The request and the API' },
    focus: {
      pt: 'Desenhar a API antes das caixas: contratos, autenticação e o que fazer com quem abusa.',
      en: 'Design the API before the boxes: contracts, authentication and what to do about abusers.',
    },
    lessons: ['requisicao', 'apis', 'autenticacao', 'rate-limiting'],
    missions: ['cliente-abusivo'],
    drill: {
      pt: 'Desenhe a API de um encurtador de links e diga onde entra o rate limit.',
      en: 'Design the API of a URL shortener and say where rate limiting goes.',
    },
  },
  {
    day: 3,
    title: { pt: 'Escalar sem estado', en: 'Scaling stateless tiers' },
    focus: {
      pt: 'Mais máquinas, balanceador na frente e autoscaling: a resposta padrão para "e se o tráfego decuplicar?".',
      en: 'More machines, a load balancer in front and autoscaling: the default answer to "what if traffic grows 10x?".',
    },
    lessons: ['escala-vertical-horizontal', 'balanceamento-de-carga', 'autoscaling'],
    missions: ['mil-rps'],
    drill: {
      pt: 'Por que escalar na horizontal exige que o servidor não guarde estado? Onde vai a sessão?',
      en: 'Why does horizontal scaling require stateless servers? Where does the session go?',
    },
  },
  {
    day: 4,
    title: { pt: 'Cache e borda', en: 'Caching and the edge' },
    focus: {
      pt: 'Tirar leitura do banco: cache na aplicação, CDN e arquivos em object storage.',
      en: 'Take reads off the database: application cache, CDN and files in object storage.',
    },
    lessons: ['cache', 'cdn', 'object-storage'],
    missions: ['banco-no-limite'],
    drill: {
      pt: 'Seu cache caiu e o banco recebeu tudo de uma vez. O que aconteceu e como evitar?',
      en: 'Your cache went down and the database got everything at once. What happened and how do you prevent it?',
    },
  },
  {
    day: 5,
    title: { pt: 'Modelar e replicar dados', en: 'Modeling and replicating data' },
    focus: {
      pt: 'Escolher o modelo, criar réplicas de leitura e explicar o que o usuário vê quando elas atrasam.',
      en: 'Pick the model, add read replicas and explain what users see when they lag.',
    },
    lessons: ['modelagem', 'replicacao', 'consistencia', 'pool-de-conexoes'],
    missions: ['banco-no-limite'],
    drill: {
      pt: 'O usuário editou o perfil e, ao recarregar, viu o dado antigo. Explique e conserte.',
      en: 'A user edited their profile and saw the old data after reloading. Explain and fix it.',
    },
  },
  {
    day: 6,
    title: { pt: 'Particionar e coordenar', en: 'Partitioning and coordination' },
    focus: {
      pt: 'Quando um banco não cabe: shards, quórum, eleição de líder e por que relógios mentem.',
      en: 'When one database does not fit: shards, quorums, leader election and why clocks lie.',
    },
    lessons: ['sharding', 'quorum', 'lider', 'relogios'],
    missions: ['sobreviva-a-queda'],
    drill: {
      pt: 'Escolha a chave de shard para uma tabela de pedidos e diga o que acontece com um cliente gigante.',
      en: 'Pick the shard key for an orders table and say what happens with one huge customer.',
    },
  },
  {
    day: 7,
    title: { pt: 'Revisão: o primeiro caso completo', en: 'Review: the first full case' },
    focus: {
      pt: 'Juntar a semana num projeto de ponta a ponta, com busca e backup, e treinar a entrevista inteira.',
      en: 'Put the week together in an end-to-end design, with search and backup, and rehearse a full interview.',
    },
    lessons: ['encurtador', 'busca', 'backup'],
    missions: ['mil-rps', 'banco-no-limite'],
    drill: {
      pt: 'Simulado de 45 minutos: projete um encurtador de links para 100 mil leituras por segundo.',
      en: '45-minute mock: design a URL shortener for 100k reads per second.',
    },
  },
  {
    day: 8,
    title: { pt: 'Trabalho assíncrono', en: 'Asynchronous work' },
    focus: {
      pt: 'Filas para o que pode esperar, idempotência para o que repete e travas para o que concorre.',
      en: 'Queues for what can wait, idempotency for what repeats and locks for what races.',
    },
    lessons: ['filas', 'idempotencia', 'pub-sub', 'concorrencia'],
    missions: ['trabalho-pesado'],
    drill: {
      pt: 'O cliente clicou "pagar" duas vezes. Como garantir uma cobrança só?',
      en: 'The customer clicked "pay" twice. How do you guarantee a single charge?',
    },
  },
  {
    day: 9,
    title: { pt: 'Eventos confiáveis', en: 'Reliable events' },
    focus: {
      pt: 'Publicar sem perder nem duplicar: outbox, logs particionados, sagas e leitura separada da escrita.',
      en: 'Publish without losing or duplicating: outbox, partitioned logs, sagas and separate read models.',
    },
    lessons: ['outbox', 'particoes', 'sagas', 'cqrs'],
    missions: ['trabalho-pesado'],
    drill: {
      pt: 'Um pedido precisa reservar estoque, cobrar e emitir nota em três serviços. Desenhe a saga e as compensações.',
      en: 'An order must reserve stock, charge and issue an invoice across three services. Design the saga and compensations.',
    },
  },
  {
    day: 10,
    title: { pt: 'Arquitetura e regiões', en: 'Architecture and regions' },
    focus: {
      pt: 'Monólito ou serviços, serverless, células e várias regiões: quanto isolamento cada escolha compra.',
      en: 'Monolith or services, serverless, cells and multiple regions: how much isolation each choice buys.',
    },
    lessons: ['monolito', 'serverless', 'celulas', 'multi-regiao'],
    missions: ['sobreviva-a-queda'],
    drill: {
      pt: 'Uma região inteira caiu. O que seu sistema faz nos primeiros 60 segundos?',
      en: 'A whole region went down. What does your system do in the first 60 seconds?',
    },
  },
  {
    day: 11,
    title: { pt: 'Falhas em cascata', en: 'Cascading failures' },
    focus: {
      pt: 'Timeouts, retries com espera, circuit breaker, bulkhead e descarte de carga: o que impede uma falha pequena de virar apagão.',
      en: 'Timeouts, retries with backoff, circuit breakers, bulkheads and load shedding: what stops a small failure from becoming an outage.',
    },
    lessons: ['timeouts-e-retries', 'circuit-breaker', 'bulkhead', 'load-shedding', 'cauda-em-escala'],
    missions: ['tempestade-de-retries', 'frete-travado'],
    drill: {
      pt: 'Uma dependência ficou lenta e seu serviço inteiro caiu junto. Conte o porquê e as três defesas.',
      en: 'A dependency got slow and took your whole service down. Explain why and name three defenses.',
    },
  },
  {
    day: 12,
    title: { pt: 'Operar e medir', en: 'Operating and measuring' },
    focus: {
      pt: 'SLOs, observabilidade, deploy seguro e teste de carga: como provar que o desenho aguenta.',
      en: 'SLOs, observability, safe deploys and load testing: how to prove the design holds.',
    },
    lessons: ['slo', 'observabilidade', 'deploy', 'testes-de-carga'],
    missions: ['pico-no-orcamento'],
    drill: {
      pt: 'Defina o SLO de um checkout e diga o que fazer quando o orçamento de erro acabar.',
      en: 'Define the SLO for a checkout and say what to do when the error budget runs out.',
    },
  },
  {
    day: 13,
    title: { pt: 'Casos clássicos', en: 'Classic cases' },
    focus: {
      pt: 'Os quatro enunciados que mais caem: feed, chat, notificações e streaming de vídeo.',
      en: 'The four prompts that come up the most: news feed, chat, notifications and video streaming.',
    },
    lessons: ['feed', 'chat', 'notificacoes', 'streaming'],
    missions: ['black-friday'],
    drill: {
      pt: 'Simulado de 45 minutos: projete o feed de uma rede social. Fan-out na escrita ou na leitura?',
      en: '45-minute mock: design a social news feed. Fan-out on write or on read?',
    },
  },
  {
    day: 14,
    title: { pt: 'Negócio, IA e o simulado final', en: 'Business, AI and the final mock' },
    focus: {
      pt: 'Pagamentos, reservas e sistemas com modelos de IA, para fechar com uma entrevista completa cronometrada.',
      en: 'Payments, bookings and systems with AI models, closing with a full timed interview.',
    },
    lessons: ['pagamentos', 'reservas', 'servindo-modelos', 'rag', 'tokens', 'assistente'],
    missions: ['black-friday', 'pico-no-orcamento'],
    drill: {
      pt: 'Simulado final: projete um sistema de reservas de ingressos para um show que esgota em 2 minutos.',
      en: 'Final mock: design a ticket booking system for a concert that sells out in 2 minutes.',
    },
  },
];

/** Perguntas frequentes da página pública (também viram FAQPage no JSON-LD). */
export const INTERVIEW_FAQ: { q: Text; a: Text }[] = [
  {
    q: { pt: 'Preciso de quanto tempo por dia?', en: 'How much time do I need per day?' },
    a: {
      pt: 'Entre 1 e 2 horas: as lições de um dia somam de 40 a 90 minutos, mais a missão do Laboratório e a pergunta para responder em voz alta.',
      en: 'Between 1 and 2 hours: each day’s lessons add up to 40 to 90 minutes, plus the Lab mission and the question to answer out loud.',
    },
  },
  {
    q: { pt: 'Serve para entrevista de qual nível?', en: 'Which interview level is it for?' },
    a: {
      pt: 'Pleno e sênior. Quem nunca fez system design começa pelo dia 1 sem pular; quem já tem base pode ir direto para os dias 7, 11, 13 e 14.',
      en: 'Mid-level and senior. If you have never done system design, start at day 1 and skip nothing; with some background, jump to days 7, 11, 13 and 14.',
    },
  },
  {
    q: { pt: 'Por que simular em vez de ler?', en: 'Why simulate instead of reading?' },
    a: {
      pt: 'Porque o entrevistador pergunta "e se?". Cada lição deixa você mudar a carga, derrubar um servidor e ver o p95 e os erros reagirem, então você responde com números, não com diagramas decorados.',
      en: 'Because the interviewer asks "what if?". Every lesson lets you change the load, kill a server and watch p95 and errors react, so you answer with numbers, not memorized diagrams.',
    },
  },
];
