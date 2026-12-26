import { $, browser, text, translate } from './dom.js';
import { findServer, serverAddress, signIn } from './cattr.js';
import { Store } from './store.js';
import { openTimer } from './timer.js';

const APP = 'cattr-timer';

// The app opens without it too: it may not come, or a page of a proxy may come in its place.
const config = await fetch('config.json')
  .then((response) => response.json())
  .catch(() => ({}));

const REFUSALS = {
  'not-cattr': text.notCattr,
  'authorization.unauthorized': text.wrongPassword,
  'authorization.captcha': text.captcha,
  'authorization.banned': text.banned,
  'authorization.user_disabled': text.blocked,
  too_many_requests: text.tooMany,
};

function explain(error, address) {
  if (error instanceof TypeError) return text.badAddress;
  if (error.code in REFUSALS) return REFUSALS[error.code];
  if (error.kind === 'offline') return mixed(address) ? text.needsHttps : text.noServer;
  if (error.kind === 'failed') return text.serverTrouble;
  return error.kind === 'denied' ? text.blocked : error.reason;
}

/** Most browsers do not let a page with https reach a server without it. The same computer is an exception. */
function mixed(address) {
  const { protocol, hostname } = new URL(serverAddress(address));
  const sameComputer = /^(localhost|\[::1\]|127\.)/.test(hostname);
  return location.protocol === 'https:' && protocol === 'http:' && !sameComputer;
}

function showSignIn(message) {
  forgetTasks();
  const form = $('#sign-in');
  const last = browser.get('login');
  const submit = $('button.primary', form);
  const show = $('#show-password');
  form.server.value = last?.server ?? config.server ?? '';
  form.email.value = last?.email ?? '';
  $('.error', form).textContent = message ?? '';
  form.hidden = false;
  show.onclick = () => {
    const hidden = form.password.type === 'password';
    form.password.type = hidden ? 'text' : 'password';
    show.ariaPressed = String(hidden);
  };
  [form.server, form.email, form.password].find((field) => !field.value)?.focus();

  form.onsubmit = async (event) => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = text.signingIn;
    $('.error', form).textContent = '';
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
    } catch (error) {
      $('.error', form).textContent = explain(error, form.server.value);
      wrong.focus();
      if (wrong === form.password) wrong.select();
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
