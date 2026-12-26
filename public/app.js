import { $, browser, text, translate } from './dom.js';
import { findServer, signIn } from './cattr.js';
import { Store } from './store.js';
import { openTimer } from './timer.js';

const APP = 'cattr-timer';

const config = await fetch('config.json').then(
  (response) => response.json(),
  () => ({}),
);

function explain(error) {
  if (error instanceof TypeError) return text.badAddress;
  if (error.code === 'not-cattr') return text.notCattr;
  if (error.kind === 'offline') return text.noServer;
  if (error.code === 'authorization.captcha') return text.captcha;
  if (error.code === 'authorization.unauthorized') return text.wrongPassword;
  return error.kind === 'denied' ? text.blocked : error.reason;
}

/** A page with https cannot reach a server without it, except in the same computer. */
function mixed(address) {
  return (
    location.protocol === 'https:' && /^\s*http:/i.test(address) && !/localhost|127\.0\.0\.1/.test(address)
  );
}

function showSignIn(message) {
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
    try {
      const server = await findServer(form.server.value);
      const session = await signIn(server, form.email.value.trim(), form.password.value);
      browser.set('session', session);
      browser.set('login', { server, email: session.user.email });
      offerToKeep(form.email.value.trim(), form.password.value);
      form.password.value = '';
      form.hidden = true;
      open(session);
    } catch (error) {
      $('.error', form).textContent = mixed(form.server.value) ? text.needsHttps : explain(error);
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
    leave(message) {
      browser.set('session');
      sessionStorage.setItem(APP, message);
      restart();
    },
    reopen: restart,
  });
}

translate();
const session = browser.get('session');
if (session) open(session);
else showSignIn(sessionStorage.getItem(APP));
sessionStorage.removeItem(APP);

// The person signed in or out in another window.
addEventListener('storage', ({ key }) => {
  if (key === `${APP}:session`) restart();
});
