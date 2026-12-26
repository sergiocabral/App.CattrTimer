import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, describe, test } from 'node:test';
import * as playwright from 'playwright';
import { createApp } from '../../src/server.js';
import { startCattr } from '../cattr-server.js';

const MINUTE = 60_000;
const DESKTOP = { viewport: { width: 460, height: 620 } };
const PHONE = { viewport: { width: 360, height: 700 }, hasTouch: true };

/** The whole app in a real browser, against the small Cattr of the tests. */
export function suite(engine) {
  describe(engine, { concurrency: 4, timeout: 3 * MINUTE }, () => {
    let browser;
    let app;
    let address;

    before(async () => {
      browser = await playwright[engine].launch();
      app = createApp().listen(0, '127.0.0.1');
      await once(app, 'listening');
      address = `http://127.0.0.1:${app.address().port}/`;
    });

    after(async () => {
      await browser.close();
      app.close();
    });

    async function setup(t, options) {
      const cattr = await startCattr(options);
      const contexts = [];
      t.after(async () => {
        for (const context of contexts) await context.close();
        await cattr.close();
      });

      /** Another browser, with the memory of its own. */
      async function device(settings = DESKTOP, prepare = () => {}) {
        // Firefox has no mobile emulation, and none of them hides the mouse without it.
        const mobile = settings === PHONE && engine !== 'firefox' ? { isMobile: true } : {};
        const context = await browser.newContext({ locale: 'en-US', ...settings, ...mobile });
        contexts.push(context);
        if (settings === PHONE) await context.addInitScript(withoutMouse);
        const open = async () => {
          const page = await context.newPage();
          page.setDefaultTimeout(10_000);
          const errors = [];
          page.on('pageerror', (error) => errors.push(error));
          t.after(() => assert.deepEqual(errors, []));
          await prepare(page);
          await page.goto(address);
          return page;
        };
        return { context, open, page: await open() };
      }

      async function signedIn(settings, prepare) {
        const opened = await device(settings, prepare);
        await signIn(opened.page, cattr);
        return opened;
      }

      return { cattr, device, signedIn };
    }

    test('the sign-in explains what went wrong and remembers what it can', async (t) => {
      const { cattr, device } = await setup(t);
      const { page, open } = await device();
      const error = page.locator('#sign-in .error');
      const enter = async (server, password) => {
        await page.fill('[name=server]', server);
        await page.fill('[name=email]', 'ana@example.org');
        await page.fill('[name=password]', password);
        await page.click('#sign-in button');
      };
      await enter('http://127.0.0.1:9', 'secret');
      await error.filter({ hasText: 'No answer' }).waitFor();
      await enter(address, 'secret');
      await error.filter({ hasText: 'not a Cattr server' }).waitFor();
      await enter('no address', 'secret');
      await error.filter({ hasText: 'not valid' }).waitFor();
      await enter(cattr.address, 'wrong');
      await error.filter({ hasText: 'Wrong e-mail or password' }).waitFor();
      await enter(`${cattr.address}/dashboard`, 'secret');
      await ready(page);

      const second = await open();
      await ready(second);
      await page.click('#open-settings');
      await page.click('#sign-out');
      for (const window of [page, second]) {
        await window.locator('#sign-in').waitFor();
        assert.equal(await window.inputValue('[name=server]'), cattr.address);
        assert.equal(await window.inputValue('[name=email]'), 'ana@example.org');
        assert.equal(await window.inputValue('[name=password]'), '');
      }
      assert.equal(cattr.tokens.size, 0, 'the access ended in Cattr too');
      const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      assert.doesNotMatch(stored, /secret/);
    });

    test('tasks run together, and the colors and the bottom button follow', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      const names = page.locator('#tasks .name');
      assert.deepEqual(await names.allTextContents(), [
        'Fix the mobile menu',
        'Read the server logs',
        'Review the checkout flow',
        'Update the deploy script',
        'Write the API tests',
      ]);
      const all = page.locator('#stop-all');
      assert.equal(await all.isDisabled(), true);

      const [menu, logs] = [time(page, 'Fix the mobile menu'), time(page, 'Read the server logs')];
      assert.equal(await color(menu), 'rgb(236, 245, 255)');
      await menu.hover();
      assert.equal(await color(menu), 'rgb(31, 122, 224)');
      await menu.click();
      await logs.click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      await page.waitForFunction(() => document.title === '(2) Cattr Timer');
      assert.equal(await color(menu), 'rgb(70, 150, 43)');
      assert.equal(await color(logs), 'rgb(104, 184, 76)', 'under the mouse, a lighter green');
      assert.equal(await color(all), 'rgb(70, 150, 43)');
      await all.hover();
      assert.equal(await color(all), 'rgb(217, 65, 60)');
      await page.waitForFunction(() => document.querySelector('#total').textContent >= '00:00:04');

      await menu.click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await all.click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await page.waitForFunction(() => document.querySelector('#stop-all').disabled);
      await settled(page);
      const history = cattr.history(0);
      assert.deepEqual(
        history.map(([task]) => task),
        [3, 5],
      );
      assert.ok(history.every(([, from, to]) => to - from >= 1 && to - from < 30));
    });

    test('the search and the stars organize the list', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      const names = () => page.locator('#tasks .name').allTextContents();
      await page.getByRole('button', { name: 'Keep Write the API tests at the top' }).click();
      await page.getByRole('button', { name: 'Keep Read the server logs at the top' }).click();
      assert.deepEqual((await names()).slice(0, 3), [
        'Write the API tests',
        'Read the server logs',
        'Fix the mobile menu',
      ]);
      await page.fill('#search', 'WEBSITE thé');
      assert.deepEqual(await names(), [
        'Write the API tests',
        'Fix the mobile menu',
        'Review the checkout flow',
      ]);
      await page.fill('#search', 'nothing like this');
      await page.getByText('No task found.').waitFor();
      await page.reload();
      await ready(page);
      assert.equal((await names())[0], 'Write the API tests');
    });

    test('the phone and the computer show the same, and only the computer checks the presence', async (t) => {
      const { signedIn } = await setup(t);
      const [computer, phone] = [await signedIn(), await signedIn(PHONE)];
      await time(computer.page, 'Read the server logs').click();
      await phone.page.locator('#count').filter({ hasText: '1 task running' }).waitFor({ timeout: 15_000 });
      await time(phone.page, 'Read the server logs').tap();
      await settled(phone.page);
      // Coming back to the window does not wait for the next turn.
      await computer.page.evaluate(() => dispatchEvent(new Event('focus')));
      await computer.page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor({ timeout: 2000 });

      for (const { page, checks } of [{ ...computer, checks: true }, phone]) {
        await page.click('#open-settings');
        assert.equal(await page.locator('#presence').isVisible(), Boolean(checks));
        assert.equal(await page.evaluate(() => document.body.scrollWidth <= innerWidth), true);
        await page.click('#close-settings');
      }
    });

    test('a click without connection goes later', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page, context } = await signedIn();
      await context.setOffline(true);
      await time(page, 'Read the server logs').click();
      await page.getByText('No answer from Cattr, 1 click waiting').waitFor();
      assert.equal(cattr.records.length, 0);

      // Closing now would leave the click behind, and the browser asks first.
      const asked = page.waitForEvent('dialog');
      await page.close({ runBeforeUnload: true });
      const question = await asked;
      assert.equal(question.type(), 'beforeunload');
      await question.dismiss();

      await context.setOffline(false);
      await page.locator('#status').filter({ hasText: 'Time of today' }).waitFor({ timeout: 15_000 });
      assert.equal(cattr.records.length, 1);
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      const closed = page.waitForEvent('close', { timeout: 5000 });
      await page.close({ runBeforeUnload: true });
      await closed;
    });

    test('a server that runs one task at a time is noticed', async (t) => {
      const { signedIn } = await setup(t, { simultaneous: false });
      const { page } = await signedIn();
      await time(page, 'Read the server logs').click();
      await page.waitForTimeout(1100);
      await time(page, 'Fix the mobile menu').click();
      await page.getByText('This server runs one task at a time').waitFor();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      assert.equal(await time(page, 'Fix the mobile menu').getAttribute('aria-pressed'), 'true');
      await page.click('#open-settings');
      await page.getByText('starting one stops the other').waitFor();
    });

    test('an access that ended asks for the password again', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      cattr.tokens.clear();
      await time(page, 'Read the server logs').click();
      await page.getByText('Sign in again').waitFor();
      await page.getByText('1 click has not reached Cattr yet').waitFor();
      await page.fill('[name=password]', 'secret');
      await page.click('#sign-in button');
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await settled(page);
      assert.equal(cattr.records.length, 1);
    });

    test('the page speaks Portuguese', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn({ ...DESKTOP, locale: 'pt-BR' });
      await page.getByText('Nada rodando').waitFor();
      assert.equal(await page.getAttribute('html', 'lang'), 'pt');
      assert.equal(await page.getAttribute('#search', 'placeholder'), 'Buscar…');
    });

    test('the small window opens signed in, with the same tasks', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      await time(page, 'Read the server logs').click();
      const [small] = await Promise.all([page.waitForEvent('popup'), page.click('#open-window')]);
      await small.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      assert.equal(await small.locator('#open-window').isVisible(), false);
      await time(small, 'Fix the mobile menu').click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor({ timeout: 2000 });
    });

    test('without a sign the countdown starts, and only a real movement of the mouse ends it', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, (page) => page.clock.install());
      await time(page, 'Read the server logs').click();
      const alert = page.locator('#alert');
      await page.clock.fastForward(9.5 * MINUTE);
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false);
      await page.clock.fastForward(0.5 * MINUTE);
      await alert.getByText('Are you there?').waitFor();
      // The window that shows up changes what is under the mouse, which stays where it was.
      await page.waitForTimeout(2500);
      assert.equal(await alert.isVisible(), true);
      assert.match(await page.title(), /^01:5\d · Are you there\?$/);
      await moveMouse(page);
      await alert.waitFor({ state: 'hidden' });
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
    });

    test('without an answer to the beeps the tasks stop, and one click starts them again', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, async (page) => {
        await page.clock.install();
        await page.addInitScript(soundFollowsClock);
      });
      await time(page, 'Read the server logs').click();
      await time(page, 'Fix the mobile menu').click();
      await page.clock.fastForward(10 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await alert.getByText('The tasks stopped').waitFor();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await settled(page);
      const lengths = cattr.history(0).map(([, from, to]) => to - from);
      assert.equal(lengths.length, 2);
      assert.ok(
        lengths.every((length) => length >= 720 && length < 730),
        String(lengths),
      );
      await alert.getByRole('button', { name: 'Start them again' }).click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      assert.equal(await alert.isVisible(), false);

      await page.clock.fastForward(10 * MINUTE);
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await alert.getByText('The tasks stopped').waitFor();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false, 'the news can be closed');
    });

    test('if the beeps could not play, it asks', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, (page) => page.clock.install());
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.clock.fastForward(60 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Were you working?').waitFor();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), true, 'the question needs an answer');
      await alert.getByRole('button', { name: 'Keep counting' }).click();
      await alert.waitFor({ state: 'hidden' });
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false);
      await page.clock.fastForward(60 * MINUTE);
      await alert.getByRole('button', { name: /^Stop at/ }).click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await settled(page);
      const [[, from, to]] = cattr.history(0);
      assert.ok(Math.abs(to - from - 72 * 60) < 30, `72 minutes, and not ${(to - from) / 60}`);
    });

    test('closed for an hour, it asks when it opens again', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page, open } = await signedIn();
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.close();
      // An hour ago, in the memory of the browser and in Cattr.
      cattr.records[0].from -= 60 * MINUTE;
      cattr.records[0].to -= 60 * MINUTE;
      const helper = await open();
      await helper.evaluate((hour) => {
        const key = Object.keys(localStorage).find((name) => name.endsWith(':seen'));
        localStorage.setItem(key, Number(localStorage.getItem(key)) - hour);
      }, 60 * MINUTE);
      await helper.close();
      const again = await open();
      await again.locator('#alert').getByText('Were you working?').waitFor();
    });

    test('with two windows, only one beeps, and the mouse over any of them is enough', async (t) => {
      const { signedIn } = await setup(t);
      const { page, open } = await signedIn(DESKTOP, async (page) => {
        await page.clock.install();
        await page.addInitScript(soundFollowsClock);
        await page.addInitScript(countTones);
      });
      const other = await open();
      await ready(other);
      await other.click('#count');
      await time(page, 'Read the server logs').click();
      await other.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await page.clock.fastForward(10 * MINUTE); // The clock belongs to both windows.
      await Promise.all([page, other].map((window) => window.getByText('Are you there?').waitFor()));
      await page.waitForTimeout(1500);
      const tones = await Promise.all([page, other].map((window) => window.evaluate(() => window.tones)));
      assert.deepEqual(tones.sort(), [0, 4]);
      await moveMouse(other);
      for (const window of [page, other]) await window.locator('#alert').waitFor({ state: 'hidden' });
    });

    test('turned off in the settings, it never checks', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, (page) => page.clock.install());
      await page.click('#open-settings');
      await page.getByLabel('Check that I am here').uncheck();
      await page.click('#close-settings');
      await time(page, 'Read the server logs').click();
      await page.clock.fastForward(180 * MINUTE);
      await page.waitForTimeout(1500);
      assert.equal(await page.locator('#alert').isVisible(), false);
      await page.reload();
      await ready(page);
      await page.click('#open-settings');
      assert.equal(await page.getByLabel('Check that I am here').isChecked(), false);
    });

    const onlyChromium = { skip: engine !== 'chromium' && 'only Chrome and Edge tell it' };
    test('using any other program is a sign, when the person allows it', onlyChromium, async (t) => {
      const { signedIn } = await setup(t);
      let use;
      const { page } = await signedIn(DESKTOP, async (page) => {
        await page.clock.install();
        const session = await page.context().newCDPSession(page);
        const { targetInfo } = await session.send('Target.getTargetInfo');
        const permissions = ['idleDetection'];
        const { browserContextId } = targetInfo;
        const whole = await browser.newBrowserCDPSession();
        await whole.send('Browser.grantPermissions', { permissions, browserContextId });
        use = (active) =>
          session.send('Emulation.setIdleOverride', { isUserActive: active, isScreenUnlocked: true });
      });
      await use(true);
      await time(page, 'Read the server logs').click();
      const alert = page.locator('#alert');
      // A single jump would look like a computer that was asleep.
      for (let turn = 0; turn < 3; turn += 1) {
        await page.clock.fastForward(9 * MINUTE);
        await page.waitForTimeout(1500);
        assert.equal(await alert.isVisible(), false);
      }

      // The browser tells it after a minute, which is part of the ten.
      await use(false);
      await page.waitForTimeout(1500);
      await page.clock.fastForward(8.5 * MINUTE);
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false);
      await page.clock.fastForward(0.5 * MINUTE);
      await alert.getByText('Are you there?').waitFor();
      await use(true);
      await alert.waitFor({ state: 'hidden' });
    });

    test('each beep sounds higher and louder than the one before', async (t) => {
      const { device } = await setup(t);
      const { page } = await device();
      const beeps = await page.evaluate(measureBeeps);
      assert.deepEqual(
        beeps.map(({ at }) => at),
        [0, 60, 90, 110],
      );
      for (const [index, beep] of beeps.entries()) {
        assert.ok(beep.rest < 1e-4, 'silence before the next one');
        assert.ok(beep.loudness > 0.05, 'loud enough to be heard');
        if (!index) continue;
        assert.ok(beep.loudness > 1.4 * beeps[index - 1].loudness, 'louder');
        assert.ok(beep.frequency > 1.2 * beeps[index - 1].frequency, 'higher');
      }
      t.diagnostic(beeps.map((b) => `${Math.round(b.frequency)} Hz ${b.loudness.toFixed(2)}`).join(', '));
    });
  });
}

const time = (page, task) => page.locator('#tasks li').filter({ hasText: task }).locator('.time');
const color = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);

/** Waits until the app has read everything. To open it is a sign of the person, and it counts at that moment. */
const ready = (page) => page.locator('main:has(#tasks li) #refresh-all:not(.busy)').waitFor();

async function signIn(page, cattr) {
  await page.fill('[name=server]', cattr.address);
  await page.fill('[name=email]', 'ana@example.org');
  await page.fill('[name=password]', 'secret');
  await page.click('#sign-in button');
  await ready(page);
}

/** The browser joins the movements of the same frame in one. */
async function moveMouse(page) {
  for (const place of [200, 220, 240]) {
    await page.mouse.move(place, place);
    await page.waitForTimeout(100);
  }
}

/** Waits until every click has reached Cattr. */
const settled = (page) =>
  page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.includes(':outbox.')));

// These functions run inside the page.

function withoutMouse() {
  const original = window.matchMedia.bind(window);
  window.matchMedia = (query) => (query.includes('any-hover') ? { matches: false } : original(query));
}

/** A sound card whose time follows the clock of the page, which the test moves forward. Some systems have none. */
function soundFollowsClock() {
  const start = Date.now();
  const ready = () => Promise.resolve();
  Object.defineProperties(AudioContext.prototype, {
    state: { get: () => 'running' },
    currentTime: { get: () => (Date.now() - start) / 1000 },
    resume: { value: ready },
    suspend: { value: ready },
  });
}

/** The beeps that are going to sound. With two windows, the one that gives way cancels its own before the first. */
function countTones() {
  window.tones = 0;
  window.OscillatorNode = class extends OscillatorNode {
    constructor(...options) {
      super(...options);
      window.tones += 1;
    }

    stop(when) {
      super.stop(when);
      if (when === undefined) window.tones -= 1;
    }
  };
}

async function measureBeeps() {
  const { BEEPS, schedule } = await import('/beeper.js');
  const rate = 8000;
  const context = new OfflineAudioContext(1, 115 * rate, rate);
  schedule(context, 0);
  const sound = (await context.startRendering()).getChannelData(0);
  const part = (from, to) => sound.slice(from * rate, to * rate);
  const loudness = (samples) =>
    Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
  return BEEPS.map(({ at, length }, index) => {
    const beep = part(at + 0.05, at + length - 0.05);
    let crossings = 0;
    for (let i = 1; i < beep.length; i += 1) if (beep[i - 1] < 0 && beep[i] >= 0) crossings += 1;
    const rest = part(at + length, BEEPS[index + 1]?.at ?? 115);
    return {
      at,
      loudness: loudness(beep),
      frequency: (crossings * rate) / beep.length,
      rest: loudness(rest),
    };
  });
}
