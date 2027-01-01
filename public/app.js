import { $, browser, text, translate } from './dom.js';
import { findServer, isPrivate, serverAddress, signIn } from './cattr.js';
import { Store } from './store.js';
import { SECOND } from './time.js';
import { openTimer } from './timer.js';

const APP = 'cattr-timer';

// The app opens without it too: it may not come, or a page of a proxy may come in its place.
const asked = fetch('config.json', { signal: AbortSignal.timeout(5 * SECOND) });
const config = (await asked.then((response) => response.json()).catch(() => {})) ?? {};

const REFUSALS = {
  'not-cattr': text.notCattr,
  'too-old': text.tooOld,
  unavailable: text.serverTrouble,
  'authorization.unauthorized': text.wrongPassword,
  'authorization.captcha': text.captcha,
  'authorization.banned': text.banned,
  'authorization.user_disabled': text.blocked,
  too_many_requests: text.tooMany,
};

/** Texts and links to show, one after the other. */
async function explain(error, typed) {
  if (error instanceof TypeError) return text.badAddress;
  if (error.code in REFUSALS) return REFUSALS[error.code];
  if (error.kind === 'offline') return whyNoAnswer(serverAddress(typed));
  if (error.kind === 'failed') return text.serverTrouble;
  return error.kind === 'denied' ? text.blocked : error.reason;
}

/** Opening the address tells more: a wrong name, a certificate that the browser does not trust, a VPN that is off. */
async function whyNoAnswer(address) {
  const link = Object.assign(document.createElement('a'), {
    href: address,
    target: '_blank',
    textContent: address,
  });
  const [before, after] = text.noServer.split('#');
  const reason = [before, link, after];
  // What the browser may have to do with it. Only a page with https has these limits.
  if (location.protocol !== 'https:' || /\/\/(localhost|\[::1\]|127\.)/.test(address)) return reason;
  const [network, chrome] = await Promise.all(['local-network', 'local-network-access'].map(permission));
  const near = isPrivate(address) || new URL(address).hostname.endsWith('.local');
  // Only Chrome and Edge, which know the second name too, let the page reach a local server without https.
  if (address.startsWith('http:') && !(chrome && near)) return text.needsHttps;
  const allowed = (network ?? chrome ?? 'granted') === 'granted';
  return allowed ? reason : [...reason, ` ${text.localNetwork}`];
}

/** What the person answered about something that the browser asks, or nothing if this browser does not know it. */
async function permission(name) {
  try {
    return (await navigator.permissions.query({ name })).state;
  } catch {
    return undefined;
  }
}

/** Without access, the names of the tasks and the hours do not stay here. The clicks that Cattr does not have yet do. */
function forgetTasks() {
  const names = /:(tasks|others|projects|groups|task-filter|recent|reading|simultaneous|last)$/;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(`${APP}:`) && names.test(key)) localStorage.removeItem(key);
  }
}

function showSignIn(message) {
  forgetTasks();
  const form = $('#sign-in');
  const last = browser.get('login');
  const submit = $('button.primary', form);
  const show = $('#show-password');
  const error = $('.error', form);
  form.server.value = last?.server ?? config.server ?? '';
  form.email.value = last?.email ?? '';
  form.hidden = false;
  show.onclick = () => {
    const hidden = form.password.type === 'password';
    form.password.type = hidden ? 'text' : 'password';
    show.ariaPressed = String(hidden);
  };
  /** In a short window the form scrolls, and the message has to be in sight. */
  const say = (...words) => {
    error.replaceChildren(...words);
    for (const part of [submit, error]) part.scrollIntoView({ block: 'nearest' });
  };
  [form.server, form.email, form.password].find((field) => !field.value)?.focus();
  if (message) say(message);

  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = text.signingIn;
    error.textContent = '';
    let wrong = form.server;
    try {
      const server = await findServer(form.server.value);
      wrong = form.password;
      const session = await signIn(server, form.email.value.trim(), form.password.value);
      browser.set('message');
      browser.set('session', session);
      browser.set('login', { server, email: session.user.email });
      offerToKeep(form.email.value.trim(), form.password.value);
      form.password.value = '';
      form.hidden = true;
      open(session);
    } catch (failure) {
      const reason = await explain(failure, form.server.value);
      wrong.focus();
      if (wrong === form.password) wrong.select();
      say(...[reason].flat());
    } finally {
      submit.disabled = false;
      submit.textContent = text.signIn;
    }
  };
}

/** The password only goes to the password manager of the browser, if the person accepts it. */
function offerToKeep(id, password) {
  if (!globalThis.PasswordCredential) return;
  navigator.credentials.store(new PasswordCredential({ id, password, name: id })).catch(() => {});
}

/** The clicks that did not reach Cattr go after the next sign-in, so there is nothing to ask before leaving. */
function restart() {
  onbeforeunload = null;
  location.reload();
}

function open(session) {
  openTimer({
    session,
    version: config.version,
    store: new Store(localStorage, `${APP}:${session.server}|${session.user.id}`),
    async leave(message, farewell) {
      // Another window may have signed out before, or even in again.
      if (browser.get('session')?.token === session.token) {
        browser.set('message', message || undefined); // For all the windows.
        browser.set('session');
      }
      await farewell;
      restart();
    },
    reopen: restart,
  });
}

translate();
const session = browser.get('session');
if (session) open(session);
else showSignIn(browser.get('message'));

// The person signed in or out in another window.
addEventListener('storage', ({ key }) => {
  if (key === `${APP}:session`) restart();
});
