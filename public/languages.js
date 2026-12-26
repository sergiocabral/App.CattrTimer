/** Every text of the screen, in each language. A test checks that none is missing. */

const plural = (count, one, many) => (count === 1 ? one : many.replace('#', count));

const en = {
  signIn: 'Sign in',
  signingIn: 'Signing in…',
  signInHelp: 'Use the address, the e-mail and the password of your Cattr panel.',
  server: 'Server address',
  email: 'E-mail',
  password: 'Password',
  badAddress: 'This address is not valid.',
  noServer: 'No answer from this address. Check the address and your connection.',
  notCattr: 'This address answers, but it is not a Cattr server.',
  needsHttps: 'This page uses https, so the browser only lets it talk to a Cattr that uses https too.',
  wrongPassword: 'Wrong e-mail or password.',
  captcha: 'Too many attempts. Sign in to the Cattr panel once and then try again here.',
  blocked: 'Cattr is not letting this user in. Talk to whoever manages it.',
  expired: 'Cattr no longer accepts the access of this browser. Sign in again.',
  waiting: (count) =>
    plural(
      count,
      '1 click has not reached Cattr yet. It goes when you sign in again.',
      '# clicks have not reached Cattr yet. They go when you sign in again.',
    ),

  search: 'Search…',
  refresh: 'Refresh',
  window: 'Open in a small window',
  settings: 'Settings',
  star: (task) => `Keep ${task} at the top`,
  start: (task) => `Start ${task}`,
  stop: (task) => `Stop ${task}`,
  stopAll: 'Stop all',
  noTasks: 'You have no open task in Cattr. Create one in the panel, or ask to be added to one.',
  notFound: 'No task found.',
  running: (count) => (count ? plural(count, '1 task running', '# tasks running') : 'Nothing running'),
  today: 'Time of today',
  oneAtATime: 'This server runs one task at a time',
  offline: 'No answer from Cattr',
  clicks: (count) => plural(count, '1 click waiting', '# clicks waiting'),

  refusedStart: (task, reason) => `Cattr refused to start ${task}. ${reason}`,
  refusedStop: (task, reason) => `Cattr refused to stop ${task}, which is still running. ${reason}`,
  timeZone: 'The server is answering with times of another time zone. Restart Cattr and try again.',
  overlap: (task, from, to) =>
    `The time of ${task} from ${from} to ${to} was not recorded: this server runs one task at a time, and another one has a record there.`,
  soundLocked: 'Click anywhere to let the beeps sound.',
  computerOffer: 'If the browser tells when you are using the computer, it only beeps after you leave.',
  computerAllow: 'Allow',
  notNow: 'Not now',
  dismiss: 'Dismiss',

  presenceOn: 'Check that I am here',
  presenceHelp:
    'Without a sign, four beeps play during two minutes, each one louder. Then the tasks started in this browser stop. Moving the mouse over this window is a sign.',
  presenceMinutes: 'Minutes without a sign before the first beep',
  testBeeps: 'Hear the beeps',
  computerGranted: 'Using any program of the computer is also a sign.',
  computerPrompt: 'With your permission, using any program of the computer is also a sign.',
  computerDenied:
    'You blocked the detection of computer use. To change it, use the site permissions of the browser.',
  computerMissing:
    'This browser does not tell when you are using other programs. Chrome and Edge do, over https.',
  account: (name, server) => `${name} at ${server}`,
  overlapYes: 'This server accepts tasks at the same time.',
  overlapNo: 'This server accepts one task at a time: starting one stops the other.',
  overlapUnknown:
    'Whether this server accepts tasks at the same time is checked when you start the second one.',
  signOut: 'Sign out',
  close: 'Close',

  areYouThere: 'Are you there?',
  countdown: (time) => `Without a sign, the tasks stop in ${time}. Move the mouse over this window.`,
  here: 'I am here',
  away: 'Were you working?',
  question: (time) =>
    `There was no sign of you, and the beeps could not play. The tasks would have stopped at ${time}.`,
  stopAt: (time) => `Stop at ${time}`,
  keep: 'Keep counting',
  stoppedTitle: 'The tasks stopped',
  stopped: (time) => `There was no sign of you, so they stopped at ${time}.`,
  restart: 'Start them again',
};

const pt = {
  signIn: 'Entrar',
  signingIn: 'Entrando…',
  signInHelp: 'Use o endereço, o e-mail e a senha do seu painel do Cattr.',
  server: 'Endereço do servidor',
  email: 'E-mail',
  password: 'Senha',
  badAddress: 'Esse endereço não é válido.',
  noServer: 'Esse endereço não respondeu. Confira o endereço e a sua conexão.',
  notCattr: 'Esse endereço responde, mas não é um servidor Cattr.',
  needsHttps:
    'Esta página usa https. Por isso, o navegador só a deixa falar com um Cattr que também use https.',
  wrongPassword: 'E-mail ou senha incorretos.',
  captcha: 'Foram tentativas demais. Entre uma vez no painel do Cattr e tente aqui de novo.',
  blocked: 'O Cattr não está deixando este usuário entrar. Fale com quem o administra.',
  expired: 'O Cattr não aceita mais o acesso deste navegador. Entre de novo.',
  waiting: (count) =>
    plural(
      count,
      '1 clique ainda não chegou ao Cattr. Ele vai quando você entrar de novo.',
      '# cliques ainda não chegaram ao Cattr. Eles vão quando você entrar de novo.',
    ),

  search: 'Buscar…',
  refresh: 'Atualizar',
  window: 'Abrir numa janela pequena',
  settings: 'Configurações',
  star: (task) => `Manter ${task} no topo`,
  start: (task) => `Iniciar ${task}`,
  stop: (task) => `Parar ${task}`,
  stopAll: 'Parar todas',
  noTasks: 'Você não tem tarefa aberta no Cattr. Crie uma no painel ou peça para entrar em uma.',
  notFound: 'Nenhuma tarefa encontrada.',
  running: (count) => (count ? plural(count, '1 tarefa rodando', '# tarefas rodando') : 'Nada rodando'),
  today: 'Tempo de hoje',
  oneAtATime: 'Este servidor roda uma tarefa por vez',
  offline: 'Sem resposta do Cattr',
  clicks: (count) => plural(count, '1 clique esperando', '# cliques esperando'),

  refusedStart: (task, reason) => `O Cattr recusou iniciar ${task}. ${reason}`,
  refusedStop: (task, reason) => `O Cattr recusou parar ${task}, que continua rodando. ${reason}`,
  timeZone: 'O servidor está respondendo com horários de outro fuso. Reinicie o Cattr e tente de novo.',
  overlap: (task, from, to) =>
    `O tempo de ${task} entre ${from} e ${to} não foi gravado: este servidor roda uma tarefa por vez, e outra já tem registro nesse horário.`,
  soundLocked: 'Clique em qualquer lugar para liberar o som dos bips.',
  computerOffer:
    'Se o navegador avisar quando você está usando o computador, o bip só toca depois que você sair.',
  computerAllow: 'Permitir',
  notNow: 'Agora não',
  dismiss: 'Dispensar',

  presenceOn: 'Conferir se eu estou aqui',
  presenceHelp:
    'Sem um sinal seu, quatro bips tocam durante dois minutos, cada um mais forte. Depois, param as tarefas iniciadas neste navegador. Passar o mouse sobre esta janela já é um sinal.',
  presenceMinutes: 'Minutos sem sinal até o primeiro bip',
  testBeeps: 'Ouvir os bips',
  computerGranted: 'Usar qualquer programa do computador também é um sinal.',
  computerPrompt: 'Com a sua permissão, usar qualquer programa do computador também é um sinal.',
  computerDenied:
    'Você bloqueou a detecção de uso do computador. Para mudar, use as permissões do site no navegador.',
  computerMissing:
    'Este navegador não avisa quando você usa outros programas. O Chrome e o Edge avisam, com https.',
  account: (name, server) => `${name} em ${server}`,
  overlapYes: 'Este servidor aceita tarefas simultâneas.',
  overlapNo: 'Este servidor aceita uma tarefa por vez: iniciar uma para a outra.',
  overlapUnknown:
    'Se este servidor aceita tarefas simultâneas, a conferência é feita quando você iniciar a segunda.',
  signOut: 'Sair',
  close: 'Fechar',

  areYouThere: 'Você está aí?',
  countdown: (time) => `Sem um sinal, as tarefas param em ${time}. Passe o mouse sobre esta janela.`,
  here: 'Estou aqui',
  away: 'Você estava trabalhando?',
  question: (time) =>
    `Não houve sinal seu, e os bips não puderam tocar. As tarefas teriam parado às ${time}.`,
  stopAt: (time) => `Parar às ${time}`,
  keep: 'Manter a contagem',
  stoppedTitle: 'As tarefas pararam',
  stopped: (time) => `Não houve sinal seu, e elas pararam às ${time}.`,
  restart: 'Iniciar de novo',
};

export const languages = { en, pt };

/** The first language of the browser that has a translation. */
export function pick(preferred) {
  return preferred.map((tag) => tag.slice(0, 2).toLowerCase()).find((code) => code in languages) ?? 'en';
}
