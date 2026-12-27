/** Every text of the screen, in each language. A test checks that none is missing. */

const plural = (count, one, many) => (count === 1 ? one : many.replace('#', count));

const en = {
  tagline: 'Sign in with the address, the e-mail and the password of your Cattr panel.',
  signIn: 'Sign in',
  signingIn: 'Signing in…',
  server: 'Server address',
  email: 'E-mail',
  password: 'Password',
  showPassword: 'Show the password',
  privacy: 'Your browser talks directly to your Cattr, and the password is not kept.',
  sourceCode: 'Source code',
  badAddress: 'This address is not valid.',
  noServer: 'No answer from #. Check that it opens your Cattr panel in this browser.',
  localNetwork:
    'Is your Cattr in a local network or behind a VPN? Then the browser has to let this page reach it: look at the permissions of the site.',
  notCattr: 'This address answers, but it is not a Cattr server.',
  tooOld: 'This Cattr is too old for the app, which needs version 4.1 or later.',
  needsHttps: 'This page uses https, so the browser only lets it talk to a Cattr that uses https too.',
  wrongPassword: 'Wrong e-mail or password.',
  captcha: 'Too many attempts. Sign in to the Cattr panel once and then try again here.',
  banned: 'Cattr blocked you for a while, after too many attempts. Try again later.',
  tooMany: 'Cattr is receiving too many requests. Wait a minute and try again.',
  serverTrouble: 'Cattr answered with an error. Try again in a while.',
  blocked: 'Cattr is not letting this user in. Talk to whoever manages it.',
  expired: 'Cattr no longer accepts the access of this browser. Sign in again.',
  leftRunning: (count) =>
    plural(
      count,
      'You left 1 task running. It goes on until you stop it.',
      'You left # tasks running. They go on until you stop them.',
    ),
  waiting: (count) =>
    plural(
      count,
      '1 click has not reached Cattr yet. It goes when you sign in again.',
      '# clicks have not reached Cattr yet. They go when you sign in again.',
    ),

  search: 'Search…',
  newTask: 'New task',
  window: 'Open in a small window',
  settings: 'Settings',
  refresh: 'Refresh',
  close: 'Close',
  which: 'Which tasks to show',
  tabAll: 'All',
  tabToday: 'Today',
  tabRunning: 'Running',
  star: (task) => `Keep ${task} at the top`,
  start: (task) => `Start ${task}`,
  stop: (task) => `Stop ${task}`,
  since: (time) => `since ${time}`,
  spent: (hours, minutes) => `${hours} h ${minutes} min today`,
  noTasks: 'You have no open task in Cattr.',
  nothingToday: 'No time today yet.',
  notFound: (words) => `No task with “${words}”.`,
  seeAll: 'See all the tasks',
  createThis: (name) => `Create “${name}”`,
  stopAll: 'Stop all',
  today: 'today',
  sum: 'The time of all the tasks today, added up',
  running: (count) => (count ? plural(count, '1 task running', '# tasks running') : 'Nothing running'),
  offline: 'No answer from Cattr',
  clicks: (count) => plural(count, '1 click waiting', '# clicks waiting'),

  taskName: 'Name',
  project: 'Project',
  description: 'Description (optional)',
  createAndStart: 'Create and start',
  createOnly: 'Only create',
  chooseProject: 'Choose a project',
  loadingProjects: 'Loading the projects…',
  noProjects:
    'You are not in any project yet. Create one in the Cattr panel, or ask to be added to one, and come back.',
  mayNotCreate: 'You are not allowed to create tasks in this project. Talk to whoever manages it.',
  notCreated: 'No answer from Cattr, and the task was not created. Check your connection and try again.',

  refusedStart: (task, reason) => `Cattr refused to start ${task}. ${reason}`,
  refusedStop: (task, reason) => `Cattr refused to stop ${task}, which is still running. ${reason}`,
  forbidden: 'You are not allowed to record time in it.',
  timeZone:
    'The server is answering with times of another time zone. Whoever manages it has to restart Cattr.',
  drop: 'Stop without recording',
  deleted: (task, time) =>
    `${task} is not running anymore, and Cattr has no record of its time since ${time}. It may have been deleted in the panel.`,
  overlap: (task, from, to) =>
    `The time of ${task} from ${from} to ${to} was not recorded: this server runs one task at a time, and another one has a record there.`,
  stoppedAll: (count) => plural(count, '1 task stopped.', '# tasks stopped.'),
  startAgain: 'Start again',
  oneAtATime: 'This server runs one task at a time: starting one stops the other.',
  runSeveral: 'How to run several',
  soundLocked: 'Click anywhere to let the beeps sound.',
  noSound:
    'This browser found nowhere to play the beeps. Without them no task stops by itself: the app asks you when you come back.',
  presenceIntro: (minutes) =>
    `After ${plural(minutes, '1 minute', '# minutes')} without a sign of you, the app beeps and stops the tasks.`,
  presenceMouse: 'Moving the mouse over this window is a sign.',
  computerOffer: 'Let the browser notice you in other programs.',
  computerAllow: 'Allow',
  change: 'Change',
  gotIt: 'Got it',
  dismiss: 'Dismiss',

  appearance: 'Appearance',
  theme: 'Theme',
  themeAuto: 'Auto',
  themeLight: 'Light',
  themeDark: 'Dark',
  language: 'Language',
  languageAuto: 'Same as the browser',
  presence: 'Are you there?',
  presenceOn: 'Check that I am here',
  presenceMinutes: 'Minutes without a sign before the first beep',
  presenceHelp:
    'A soft note plays during two minutes: once, then twice, three and four times. After that, the tasks started in this browser stop. The line over the bottom bar shows how long is left, and moving the mouse over this window fills it again.',
  testBeeps: 'Hear the beeps',
  computerGranted: 'Using any program of the computer is also a sign.',
  computerPrompt: 'With your permission, using any program of the computer is also a sign.',
  computerDenied:
    'You blocked the detection of computer use. To change it, use the site permissions of the browser.',
  computerMissing:
    'This browser does not tell when you are using other programs. Chrome and Edge do, over https.',
  account: 'Account',
  overlapYes: 'This server accepts tasks at the same time.',
  overlapUnknown: 'When you start a task, the app finds out if this server accepts several at the same time.',
  stillRunning: (count) =>
    plural(
      count,
      'Signing out does not stop the running task.',
      'Signing out does not stop the # running tasks.',
    ),
  signOut: 'Sign out',
  signingOut: 'Signing out…',

  areYouThere: 'Are you there?',
  countdown: (count) =>
    `Without a sign, ${plural(count, '1 task stops', '# tasks stop')}. Move the mouse over this window.`,
  here: 'I am here',
  away: 'Were you working?',
  question: (count, time) =>
    `There was no sign of you, and the beeps could not play. ${plural(count, '1 task', '# tasks')} would have stopped at ${time}.`,
  stopAt: (time) => `Stop at ${time}`,
  keep: 'Keep counting',
  stoppedTitle: (count) => plural(count, '1 task stopped', '# tasks stopped'),
  stopped: (count, time) => `There was no sign of you, so ${plural(count, 'it', 'they')} stopped at ${time}.`,
  goOn: (count) => plural(count, '1 task started elsewhere goes on.', '# tasks started elsewhere go on.'),
  countSince: (time) => `Count since ${time}`,
};

const pt = {
  tagline: 'Entre com o endereço, o e-mail e a senha do seu painel do Cattr.',
  signIn: 'Entrar',
  signingIn: 'Entrando…',
  server: 'Endereço do servidor',
  email: 'E-mail',
  password: 'Senha',
  showPassword: 'Mostrar a senha',
  privacy: 'Seu navegador fala direto com o seu Cattr, e a senha não fica guardada.',
  sourceCode: 'Código-fonte',
  badAddress: 'Esse endereço não é válido.',
  noServer: '# não respondeu. Confira se esse endereço abre o painel do Cattr neste navegador.',
  localNetwork:
    'O seu Cattr fica numa rede local ou atrás de uma VPN? Então o navegador precisa deixar esta página chegar a ele: veja as permissões do site.',
  notCattr: 'Esse endereço responde, mas não é um servidor Cattr.',
  tooOld: 'Esse Cattr é antigo demais para o app, que precisa da versão 4.1 ou mais nova.',
  needsHttps:
    'Esta página usa https. Por isso, o navegador só a deixa falar com um Cattr que também use https.',
  wrongPassword: 'E-mail ou senha incorretos.',
  captcha: 'Foram tentativas demais. Entre uma vez no painel do Cattr e tente aqui de novo.',
  banned: 'O Cattr bloqueou você por um tempo, depois de tentativas demais. Tente mais tarde.',
  tooMany: 'O Cattr está recebendo requisições demais. Espere um minuto e tente de novo.',
  serverTrouble: 'O Cattr respondeu com um erro. Tente de novo daqui a pouco.',
  blocked: 'O Cattr não está deixando este usuário entrar. Fale com quem o administra.',
  expired: 'O Cattr não aceita mais o acesso deste navegador. Entre de novo.',
  leftRunning: (count) =>
    plural(
      count,
      'Você deixou 1 tarefa rodando. Ela continua até você parar.',
      'Você deixou # tarefas rodando. Elas continuam até você parar.',
    ),
  waiting: (count) =>
    plural(
      count,
      '1 clique ainda não chegou ao Cattr. Ele vai quando você entrar de novo.',
      '# cliques ainda não chegaram ao Cattr. Eles vão quando você entrar de novo.',
    ),

  search: 'Buscar…',
  newTask: 'Nova tarefa',
  window: 'Abrir numa janela pequena',
  settings: 'Configurações',
  refresh: 'Atualizar',
  close: 'Fechar',
  which: 'Quais tarefas mostrar',
  tabAll: 'Todas',
  tabToday: 'Hoje',
  tabRunning: 'Rodando',
  star: (task) => `Manter ${task} no topo`,
  start: (task) => `Iniciar ${task}`,
  stop: (task) => `Parar ${task}`,
  since: (time) => `desde ${time}`,
  spent: (hours, minutes) => `${hours} h ${minutes} min hoje`,
  noTasks: 'Você não tem tarefa aberta no Cattr.',
  nothingToday: 'Ainda não há tempo hoje.',
  notFound: (words) => `Nenhuma tarefa com “${words}”.`,
  seeAll: 'Ver todas as tarefas',
  createThis: (name) => `Criar “${name}”`,
  stopAll: 'Parar todas',
  today: 'hoje',
  sum: 'O tempo de todas as tarefas de hoje, somado',
  running: (count) => (count ? plural(count, '1 tarefa rodando', '# tarefas rodando') : 'Nada rodando'),
  offline: 'Sem resposta do Cattr',
  clicks: (count) => plural(count, '1 clique esperando', '# cliques esperando'),

  taskName: 'Nome',
  project: 'Projeto',
  description: 'Descrição (opcional)',
  createAndStart: 'Criar e iniciar',
  createOnly: 'Só criar',
  chooseProject: 'Escolha um projeto',
  loadingProjects: 'Carregando os projetos…',
  noProjects:
    'Você ainda não participa de nenhum projeto. Crie um no painel do Cattr, ou peça para entrar em um, e volte aqui.',
  mayNotCreate: 'Você não tem permissão para criar tarefas neste projeto. Fale com quem o administra.',
  notCreated: 'O Cattr não respondeu, e a tarefa não foi criada. Confira a sua conexão e tente de novo.',

  refusedStart: (task, reason) => `O Cattr recusou iniciar ${task}. ${reason}`,
  refusedStop: (task, reason) => `O Cattr recusou parar ${task}, que continua rodando. ${reason}`,
  forbidden: 'Você não tem permissão para gravar tempo nela.',
  timeZone:
    'O servidor está respondendo com horários de outro fuso. Quem o administra precisa reiniciar o Cattr.',
  drop: 'Parar sem gravar',
  deleted: (task, time) =>
    `${task} não está mais rodando, e o Cattr não tem registro do tempo dela desde ${time}. Ele pode ter sido apagado no painel.`,
  overlap: (task, from, to) =>
    `O tempo de ${task} entre ${from} e ${to} não foi gravado: este servidor roda uma tarefa por vez, e outra já tem registro nesse horário.`,
  stoppedAll: (count) => plural(count, '1 tarefa parada.', '# tarefas paradas.'),
  startAgain: 'Iniciar de novo',
  oneAtATime: 'Este servidor roda uma tarefa por vez: ao iniciar uma, a outra para.',
  runSeveral: 'Como rodar várias',
  soundLocked: 'Clique em qualquer lugar para liberar o som dos bips.',
  noSound:
    'Este navegador não encontrou onde tocar os bips. Sem eles, nenhuma tarefa para sozinha: o app pergunta quando você voltar.',
  presenceIntro: (minutes) =>
    `Após ${plural(minutes, '1 minuto', '# minutos')} sem um sinal seu, o app toca bips e para as tarefas.`,
  presenceMouse: 'Passar o mouse sobre esta janela é um sinal.',
  computerOffer: 'Deixe o navegador notar você em outros programas.',
  computerAllow: 'Permitir',
  change: 'Mudar',
  gotIt: 'Entendi',
  dismiss: 'Dispensar',

  appearance: 'Aparência',
  theme: 'Tema',
  themeAuto: 'Auto',
  themeLight: 'Claro',
  themeDark: 'Escuro',
  language: 'Idioma',
  languageAuto: 'O mesmo do navegador',
  presence: 'Você está aí?',
  presenceOn: 'Conferir se eu estou aqui',
  presenceMinutes: 'Minutos sem sinal até o primeiro bip',
  presenceHelp:
    'Uma nota suave toca durante dois minutos: uma vez, depois duas, três e quatro. Então param as tarefas iniciadas neste navegador. A linha sobre a barra de baixo mostra quanto tempo falta, e passar o mouse sobre esta janela a enche de novo.',
  testBeeps: 'Ouvir os bips',
  computerGranted: 'Usar qualquer programa do computador também é um sinal.',
  computerPrompt: 'Com a sua permissão, usar qualquer programa do computador também é um sinal.',
  computerDenied:
    'Você bloqueou a detecção de uso do computador. Para mudar, use as permissões do site no navegador.',
  computerMissing:
    'Este navegador não avisa quando você usa outros programas. O Chrome e o Edge avisam, com https.',
  account: 'Conta',
  overlapYes: 'Este servidor aceita tarefas simultâneas.',
  overlapUnknown:
    'Quando você iniciar uma tarefa, o app descobre se este servidor aceita várias ao mesmo tempo.',
  stillRunning: (count) =>
    plural(
      count,
      'Sair não para a tarefa que está rodando.',
      'Sair não para as # tarefas que estão rodando.',
    ),
  signOut: 'Sair',
  signingOut: 'Saindo…',

  areYouThere: 'Você está aí?',
  countdown: (count) =>
    `Sem um sinal, ${plural(count, '1 tarefa para', '# tarefas param')}. Passe o mouse sobre esta janela.`,
  here: 'Estou aqui',
  away: 'Você estava trabalhando?',
  question: (count, time) =>
    `Não houve sinal seu, e os bips não puderam tocar. ${plural(count, '1 tarefa teria parado', '# tarefas teriam parado')} às ${time}.`,
  stopAt: (time) => `Parar às ${time}`,
  keep: 'Manter a contagem',
  stoppedTitle: (count) => plural(count, '1 tarefa parou', '# tarefas pararam'),
  stopped: (count, time) =>
    `Não houve sinal seu, e ${plural(count, 'ela parou', 'elas pararam')} às ${time}.`,
  goOn: (count) =>
    plural(
      count,
      'Continua 1 tarefa iniciada em outro lugar.',
      'Continuam # tarefas iniciadas em outro lugar.',
    ),
  countSince: (time) => `Contar desde ${time}`,
};

export const languages = { en, pt };

/** The first language of the list that has a translation. */
export function pick(preferred) {
  return preferred.map((tag) => tag.slice(0, 2).toLowerCase()).find((code) => code in languages) ?? 'en';
}
