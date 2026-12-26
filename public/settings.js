import { $, browser, hasMouse, text } from './dom.js';

/** The page of the settings. What belongs to the browser is the same for every account. */
export function settingsPage({
  session,
  version,
  tracker,
  presence,
  beeper,
  computer,
  change,
  reopen,
  leave,
}) {
  const dialog = $('#preferences');
  const [on, minutes] = [$('[name=on]', dialog), $('[name=minutes]', dialog)];

  function show() {
    const { settings } = presence;
    const { simultaneous } = tracker;
    const running = tracker.state().running.size;
    $(`#theme [value=${browser.get('theme') ?? 'auto'}]`).checked = true;
    $('#language').value = browser.get('language') ?? '';

    $('#presence').hidden = !hasMouse();
    on.checked = settings.on;
    minutes.value = settings.minutes;
    minutes.disabled = !settings.on;
    $('#computer').textContent =
      {
        granted: text.computerGranted,
        prompt: text.computerPrompt,
        denied: text.computerDenied,
      }[computer.state] ?? text.computerMissing;
    $('#allow-computer').hidden = computer.state !== 'prompt';

    $('#account').textContent = session.user.name;
    $('#panel').textContent = session.server;
    $('#panel').href = session.server;
    $('#overlap').textContent =
      simultaneous === undefined ? text.overlapUnknown : simultaneous ? text.overlapYes : text.oneAtATime;
    $('#still-running').textContent = text.stillRunning(running);
    $('#still-running').hidden = !running;
    $('#version').textContent = `Cattr Timer ${version ?? ''}`;
  }

  $('#theme').onchange = ({ target }) => {
    browser.set('theme', target.value === 'auto' ? undefined : target.value);
    paint(); // In theme.js.
  };
  $('#language').onchange = ({ target }) => {
    browser.set('language', target.value || undefined);
    reopen();
  };
  $('#presence').onchange = () => {
    const { min, max, valueAsNumber } = minutes;
    const asked = Number.isNaN(valueAsNumber) ? presence.settings.minutes : Math.round(valueAsNumber);
    presence.settings = { on: on.checked, minutes: Math.min(Math.max(asked, min), max) };
    show();
    change();
  };
  $('#test-beeps').onclick = () => beeper.test();
  $('#allow-computer').onclick = () => computer.ask().then(() => (show(), change()));
  $('#close-settings').onclick = () => dialog.close();
  $('#sign-out').onclick = ({ target }) => {
    target.disabled = true;
    target.textContent = text.signingOut;
    leave();
  };

  return {
    open() {
      show();
      dialog.showModal();
      $('.body', dialog).scrollTop = 0;
    },
  };
}
