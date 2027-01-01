import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import * as playwright from 'playwright';
import { createApp } from '../../src/server.js';
import { dayOf, startOfDay, timeAt } from '../../public/time.js';
import { startCattr } from '../cattr-server.js';

const MINUTE = 60_000;
// Without the transitions, a color is the final one as soon as it changes.
const DESKTOP = { viewport: { width: 460, height: 620 }, reducedMotion: 'reduce' };
const PHONE = { viewport: { width: 360, height: 700 }, reducedMotion: 'reduce', hasTouch: true };
/** Scrollbars take room in the browser of a person, and in a test they hide. Only this one can show them. */
const WITH_SCROLLBARS = { chromium: { ignoreDefaultArgs: ['--hide-scrollbars'] } };

/** The whole app in a real browser, against the small Cattr of the tests. */
export function suite(engine) {
  describe(engine, { concurrency: 4, timeout: 5 * MINUTE }, () => {
    let browser;
    let app;
    let address;

    before(async () => {
      browser = await playwright[engine].launch(WITH_SCROLLBARS[engine]);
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
      async function device(settings = DESKTOP, prepare = () => {}, { broken = false } = {}) {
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
          if (!broken) t.after(() => assert.deepEqual(errors, []));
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
        await page.click('#sign-in .primary');
      };
      await enter('http://127.0.0.1:9', 'secret');
      await error.filter({ hasText: 'No answer' }).waitFor();
      await enter(address, 'secret');
      await error.filter({ hasText: 'not a Cattr server' }).waitFor();
      await enter('no address', 'secret');
      await error.filter({ hasText: 'not valid' }).waitFor();
      await enter(cattr.address, 'wrong');
      await error.filter({ hasText: 'Wrong e-mail or password' }).waitFor();
      await page.getByRole('button', { name: 'Show the password' }).click();
      assert.equal(await page.getAttribute('[name=password]', 'type'), 'text');
      await enter(`${cattr.address}/dashboard`, 'secret');
      await ready(page);

      const second = await open();
      await ready(second);
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.click('#open-settings');
      await page.click('#sign-out');
      for (const window of [page, second]) {
        await window.getByText('You left 1 task running').waitFor();
        assert.equal(await window.inputValue('[name=server]'), cattr.address);
        assert.equal(await window.inputValue('[name=email]'), 'ana@example.org');
        assert.equal(await window.inputValue('[name=password]'), '');
      }
      assert.equal(cattr.tokens.size, 0, 'the access ended in Cattr too');
      const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
      assert.doesNotMatch(stored, /secret|token|Read the server logs|Internal tools/);
    });

    test('the sign-in tells the refusals of Cattr apart, and goes to what is wrong', async (t) => {
      const { cattr, device } = await setup(t);
      const { page } = await device();
      const field = () => page.evaluate(() => document.activeElement.name);
      for (const [path, answer, words, wrong] of [
        ['status', [401, 'something'], 'not a Cattr server', 'server'],
        ['status', 'page', 'answered with an error', 'server'],
        ['auth/login', [429, 'authorization.captcha'], 'Sign in to the Cattr panel once', 'password'],
        ['auth/login', [423, 'authorization.banned'], 'blocked you for a while', 'password'],
        ['auth/login', [429, 'too_many_requests'], 'Wait a minute', 'password'],
        ['auth/login', [403, 'authorization.user_disabled'], 'not letting this user in', 'password'],
        ['auth/login', 500, 'answered with an error', 'password'],
        ['auth/login', [401, 'authorization.unauthorized'], 'Wrong e-mail or password', 'password'],
      ]) {
        cattr.trouble = (asked) => (asked === path ? answer : undefined);
        await enter(page, cattr);
        await page.locator('#sign-in .error').filter({ hasText: words }).waitFor();
        await page.waitForFunction(() => document.activeElement !== document.body);
        assert.equal(await field(), wrong, words);
      }
    });

    test('in a short window the sign-in scrolls, and what went wrong is in sight', async (t) => {
      const { cattr, device } = await setup(t);
      const { page } = await device();
      const isInSight = (selector) =>
        page.locator(selector).evaluate((element) => {
          const { top, bottom } = element.getBoundingClientRect();
          return top >= 0 && bottom <= innerHeight;
        });
      for (const [width, height] of [
        [250, 260],
        [460, 420],
        [640, 360],
        [844, 390],
      ]) {
        const size = `${width} × ${height}`;
        await page.setViewportSize({ width, height });
        await page.reload();
        await page.locator('#sign-in').waitFor();
        await page.mouse.move(width / 2, height / 2);
        for (const [distance, place] of [
          [2000, '#sign-in small'],
          [-2000, '#sign-in h1'],
        ]) {
          await page.mouse.wheel(0, distance);
          await page.waitForTimeout(300);
          assert.equal(await isInSight(place), true, `${place} in ${size}`);
        }
        await enter(page, cattr, 'wrong');
        await page.getByText('Wrong e-mail or password').waitFor();
        assert.equal(await isInSight('#sign-in .error'), true, `the message in ${size}`);
      }
    });

    test('a page with https explains why a server without it does not answer', async (t) => {
      const { device } = await setup(t);
      const { page } = await device(DESKTOP, (page) => elsewhere(page, { 'timer.example.org': address }));
      await page.goto('https://timer.example.org/');
      for (const [server, words] of [
        ['http://cattr.example.org', 'This page uses https'],
        ['https://cattr.example.org', 'Is your Cattr in a local network or behind a VPN?'],
        // Only Chrome and Edge make an exception for the local network, if the person allows it.
        ['192.168.0.10', engine === 'chromium' ? 'Is your Cattr in a local network' : 'This page uses https'],
        ['127.0.0.1:9', /^No answer from http:\/\/127\.0\.0\.1:9\. .*in this browser\.$/],
      ]) {
        await enter(page, { address: server });
        await page.locator('#sign-in .error').filter({ hasText: words }).waitFor();
      }
      await page.locator('#sign-in .error a[href="http://127.0.0.1:9"][target=_blank]').waitFor();
    });

    test('without https, two windows do each click once too', async (t) => {
      const { cattr, device } = await setup(t);
      const places = { 'timer.example.org': address, 'cattr.example.org': `${cattr.address}/` };
      const { page, open } = await device(DESKTOP, (page) => elsewhere(page, places));
      await page.goto('http://timer.example.org/');
      assert.equal(await page.evaluate(() => navigator.locks), undefined, 'the browser does not help here');
      await signIn(page, { address: 'http://cattr.example.org' });
      const other = await open();
      await other.goto('http://timer.example.org/');
      await ready(other);
      await Promise.all([
        time(page, 'Read the server logs').click(),
        time(other, 'Fix the mobile menu').click(),
      ]);
      for (const window of [page, other]) {
        await window.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      }
      await page.waitForFunction(() => document.querySelector('#total').textContent >= '00:00:06');
      await other.click('#stop-all');
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await settled(other);
      const tasks = cattr.history(0).map(([task]) => task);
      assert.deepEqual(tasks.sort(), [3, 5]);
      assert.equal(cattr.records.length, 4, 'one mark and one record of each');
    });

    test('tasks run together, and the colors and the bottom button follow', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      const names = page.locator('#tasks .name');
      assert.deepEqual(
        await names.allTextContents(),
        [
          'Read the server logs',
          'Update the deploy script',
          'Fix the mobile menu',
          'Review the checkout flow',
          'Write the API tests',
        ],
        'the ones of a project together',
      );
      const all = page.locator('#stop-all');
      assert.equal(await all.getAttribute('aria-disabled'), 'true');

      const [menu, logs] = [time(page, 'Fix the mobile menu'), time(page, 'Read the server logs')];
      assert.equal(await color(menu), 'rgb(234, 243, 255)');
      await menu.hover();
      assert.equal(await color(menu), 'rgb(23, 105, 209)');
      await menu.click();
      await logs.click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      await page.waitForFunction(() => document.title === '(2) Cattr Timer');
      assert.equal(await color(menu), 'rgb(42, 134, 30)');
      assert.equal(await color(logs), 'rgb(134, 212, 108)', 'under the mouse, a lighter green');
      assert.equal(await color(all), 'rgb(42, 134, 30)');
      await all.hover();
      assert.equal(await color(all), 'rgb(207, 58, 53)');
      await page.waitForFunction(() => document.querySelector('#total').textContent >= '00:00:04');

      await menu.click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await all.click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await page.locator('#stop-all[aria-disabled=true]').waitFor();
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
        'Update the deploy script',
      ]);
      await page.fill('#search', 'WEBSITE thé');
      assert.deepEqual(await names(), [
        'Write the API tests',
        'Fix the mobile menu',
        'Review the checkout flow',
      ]);
      await page.fill('#search', 'nothing like this');
      await page.getByRole('status').getByText('No task with “nothing like this”.').waitFor();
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
      await page.waitForFunction(
        () => !document.querySelector('#status').textContent,
        {},
        { timeout: 15_000 },
      );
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
      const notice = page.locator('#notices').getByText('This server runs one task at a time');
      await notice.waitFor();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await page.getByRole('button', { name: 'Stop Fix the mobile menu' }).waitFor();
      await page.getByRole('button', { name: 'Got it' }).first().click();
      await notice.waitFor({ state: 'hidden' });
      await page.reload();
      await ready(page);
      assert.equal(await notice.isVisible(), false, 'once is enough');
      await page.click('#open-settings');
      await page.locator('#overlap').getByText('starting one stops the other').waitFor();
    });

    test('an access that ended asks for the password again, in every window', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page, open } = await signedIn();
      const other = await open();
      await ready(other);
      cattr.tokens.clear();
      await time(page, 'Read the server logs').click();
      for (const window of [page, other]) {
        await window.getByText('Sign in again').waitFor();
        await window.getByText('1 click has not reached Cattr yet').waitFor();
      }
      await page.fill('[name=password]', 'secret');
      await page.click('#sign-in .primary');
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await settled(page);
      assert.equal(cattr.records.length, 1);
    });

    test('to sign out in the middle of a reading is not an access that ended', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      let release;
      cattr.hold = (path) => path === 'auth/logout' && new Promise((resolve) => (release = resolve));
      await page.click('#open-settings');
      await page.click('#sign-out');
      while (!release) await page.waitForTimeout(50);
      await page.evaluate(() => dispatchEvent(new Event('focus'))); // Another reading, now without access.
      await page.waitForTimeout(500);
      release();
      await page.locator('#sign-in').waitFor();
      assert.equal(await page.locator('#sign-in .error').textContent(), '');
    });

    test('the page speaks Portuguese, and the person can choose another language', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn({ ...DESKTOP, locale: 'pt-BR' });
      await page.getByText('Nada rodando').waitFor();
      assert.equal(await page.getAttribute('html', 'lang'), 'pt');
      assert.equal(await page.getAttribute('#search', 'placeholder'), 'Buscar…');
      await page.click('#open-settings');
      await page.getByLabel('Idioma').selectOption('English');
      await page.getByText('Nothing running').waitFor();
      await page.reload();
      await page.getByText('Nothing running').waitFor();
      assert.equal(await page.getAttribute('html', 'lang'), 'en');
    });

    test('the tabs show what was in use and what is running', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      const names = () => page.locator('#tasks .name').allTextContents();
      const tab = (name) => page.getByRole('radio', { name });
      await time(page, 'Read the server logs').click();
      await time(page, 'Fix the mobile menu').click();
      await page.waitForFunction(() => document.querySelector('#total').textContent >= '00:00:04');
      await time(page, 'Fix the mobile menu').click();
      await tab('Recent').check();
      assert.deepEqual(await names(), ['Read the server logs', 'Fix the mobile menu']);
      await tab('Running').check();
      assert.deepEqual(await names(), ['Read the server logs']);

      // The search looks everywhere, and without it the tab comes back.
      await page.fill('#search', 'api');
      assert.deepEqual([await names(), await tab('All').isChecked()], [['Write the API tests'], true]);
      await page.fill('#search', '');
      assert.deepEqual([await names(), await tab('Running').isChecked()], [['Read the server logs'], true]);
      await page.reload();
      await ready(page);
      assert.equal(await tab('Running').isChecked(), true);

      // A task that stops does not leave from under the mouse right away.
      await time(page, 'Read the server logs').click();
      await page.getByRole('button', { name: 'Start Read the server logs' }).waitFor();
      await page.waitForTimeout(1500);
      assert.deepEqual(await names(), ['Read the server logs']);
      await page.locator('#empty').getByText('Nothing running').waitFor();
      await page.getByRole('button', { name: 'See all the tasks' }).click();
      assert.equal((await names()).length, 5);
    });

    test('the recent tab has the last five open tasks and all of the last day, the last one in use first', async (t) => {
      const { cattr, device } = await setup(t);
      cattr.tasks.push({ id: 7, name: 'Draw the logo', project: 1, open: true, users: [2] });
      cattr.tasks.push({ id: 8, name: 'Pay the domain', project: 2, open: true, users: [2] });
      const ago = (task_id, hours) => {
        const from = Math.floor(Date.now() / 1000) * 1000 - hours * 60 * MINUTE;
        cattr.records.push({ id: cattr.records.length + 1, task_id, user_id: 2, from, to: from + MINUTE });
      };
      // The record that came last is not the one of the last use: some are added by hand.
      for (const [task, hours] of [
        [5, 30],
        [6, 20],
        [1, 240],
        [2, 200],
        [3, 72],
        [4, 50],
        [7, 700],
        [8, 500],
        [5, 800],
      ]) {
        ago(task, hours);
      }
      const { page } = await device(DESKTOP, (opened) =>
        opened.addInitScript(() => {
          // What the version before this one remembers.
          const key = Object.keys(localStorage).find((name) => name.endsWith(':tab'));
          if (key && !sessionStorage.seen) localStorage.setItem(key, '"today"');
          sessionStorage.seen = true;
        }),
      );
      await signIn(page, cattr);
      const names = () => page.locator('#tasks .name').allTextContents();
      await page.getByRole('radio', { name: 'Running' }).check();
      await page.evaluate(() => sessionStorage.clear());
      await page.reload();
      await ready(page);
      assert.equal(await page.getByRole('radio', { name: 'Recent' }).isChecked(), true);
      const week = ['Update the deploy script', 'Fix the mobile menu', 'Write the API tests'];
      assert.deepEqual(await names(), [
        'Old closed task',
        'Read the server logs',
        ...week,
        'Review the checkout flow',
      ]);
      await page.getByRole('radio', { name: 'All' }).check();
      await time(page, 'Pay the domain').click();
      await page.getByRole('radio', { name: 'Recent' }).check();
      const now = ['Pay the domain', 'Old closed task', 'Read the server logs', ...week];
      assert.deepEqual(await names(), now);
      await page.waitForTimeout(1100); // A shorter run leaves no record.
      await time(page, 'Pay the domain').click();
      await settled(page);
      await page.reload();
      await ready(page);
      assert.deepEqual(await names(), now, 'a task that stopped was the last one in use');
    });

    test('a task closed in the panel keeps its time of today in sight', async (t) => {
      const { cattr, device } = await setup(t);
      const from = startOfDay(Date.now());
      cattr.records.push({ id: 1, task_id: 6, user_id: 2, from, to: from + MINUTE });
      const { page } = await device();
      await signIn(page, cattr);
      const names = () => page.locator('#tasks .name').allTextContents();
      assert.equal((await names()).length, 5);
      await page.getByRole('radio', { name: 'Recent' }).check();
      assert.deepEqual(await names(), ['Old closed task']);
      await page.fill('#search', 'closed');
      assert.deepEqual(await names(), ['Old closed task'], 'the search finds it too');
    });

    test('a task created in the panel is there when the person comes back', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const created = { id: 7, name: 'Answer the new tickets', project: 1, open: true, users: [2] };
      cattr.tasks.push(created);
      await page.clock.fastForward(15_000);
      await page.waitForTimeout(1200);
      assert.equal(await page.getByText(created.name).isVisible(), false);
      await page.evaluate(() => dispatchEvent(new Event('focus')));
      await page.getByText(created.name).waitFor({ timeout: 3000 });
    });

    test('while the first tasks do not come, the list shows its shape', async (t) => {
      const { cattr, device } = await setup(t);
      let release;
      const held = new Promise((resolve) => (release = resolve));
      cattr.hold = (path) => path === 'tasks/list' && held;
      const { page } = await device();
      await enter(page, cattr);
      await page.locator('#timer.loading').waitFor();
      const shape = await page.locator('#tasks').evaluate((list) => {
        const { backgroundImage } = getComputedStyle(list);
        return [backgroundImage.includes('gradient'), list.clientHeight > 100];
      });
      assert.deepEqual(shape, [true, true]);
      assert.equal(await page.locator('#empty').isVisible(), false);
      cattr.hold = () => undefined;
      release();
      await ready(page);
      assert.equal(await page.locator('#timer.loading').count(), 0);
    });

    test('until the tasks come, the app does not say that there are none', async (t) => {
      const { cattr, device } = await setup(t);
      cattr.trouble = (path) => (['status', 'auth/login'].includes(path) ? undefined : 'drop');
      const { page } = await device();
      await enter(page, cattr);
      await page.locator('#status').getByText('No answer from Cattr').waitFor();
      await page.waitForTimeout(1500);
      assert.equal(await page.getByText('You have no open task').isVisible(), false);
      assert.equal(await page.locator('#timer.loading').count(), 1);
      cattr.trouble = () => undefined;
      await page.locator('#tasks li').first().waitFor({ timeout: 15_000 });
    });

    test('with a server that takes long to answer, the app opens and counts', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page, open } = await signedIn();
      await page.close();
      cattr.hold = () => new Promise(() => {});
      const again = await open();
      await time(again, 'Read the server logs').click();
      const counts = () => document.querySelector('#total').textContent >= '00:00:02';
      await again.waitForFunction(counts, {}, { timeout: 5000 });
      cattr.hold = () => undefined;
    });

    test('a list of tasks that does not come is told', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      cattr.trouble = (path) => (path === 'tasks/list' ? 500 : undefined);
      await page.click('#refresh-all');
      await page.locator('#status').getByText('No answer from Cattr').waitFor();
      cattr.trouble = () => undefined;
      await page.click('#refresh-all');
      await page.waitForFunction(() => !document.querySelector('#status').textContent);
    });

    test('a browser that keeps nothing says what is missing', async (t) => {
      const { device } = await setup(t);
      const { page } = await device(DESKTOP, (page) => page.addInitScript(withoutMemory), { broken: true });
      await page.getByText('Allow cookies and site data').waitFor();
    });

    test('a server that does not answer does not hold the sign-out', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      cattr.hold = () => new Promise(() => {});
      await page.click('#open-settings');
      await page.click('#sign-out');
      assert.equal(
        await page.evaluate(() => localStorage.getItem('cattr-timer:session')),
        null,
        'right away',
      );
      await page.locator('#sign-in').waitFor({ timeout: 10_000 }); // The patience of a request is longer.
    });

    test('the app opens and counts even if part of it does not come', async (t) => {
      const { signedIn } = await setup(t);
      const bodies = ['<p>Sign in to the proxy', 'null'].values();
      const { page } = await signedIn(DESKTOP, async (page) => {
        await page.route('**/clock.js', (route) => route.abort());
        await page.route('**/config.json', (route) => route.fulfill({ body: bodies.next().value }));
      });
      await time(page, 'Read the server logs').click();
      await page.waitForFunction(() => document.querySelector('#total').textContent >= '00:00:02');
      await settled(page);
      await page.reload();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
    });

    test('a refusal that comes again can be dismissed again', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      cattr.trouble = (path) =>
        path === 'time-intervals/create' ? [403, 'authorization.forbidden'] : undefined;
      await time(page, 'Read the server logs').click();
      const notice = page.getByText('Cattr refused to start “Read the server logs”');
      await notice.waitFor();
      // Another window dismissed it, and the same refusal came before this one looked.
      await page.evaluate(() => {
        const key = Object.keys(localStorage).find((name) => name.includes(':notices.'));
        localStorage.setItem(`${key}-again`, localStorage.getItem(key));
        localStorage.removeItem(key);
      });
      await page.waitForTimeout(1500);
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await notice.waitFor({ state: 'hidden' });
    });

    test('a task that Cattr refuses to stop can be stopped without a record', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.waitForTimeout(1100);
      cattr.trouble = refuseRecords;
      await time(page, 'Read the server logs').click();
      const notice = page.locator('#notices section').filter({ hasText: 'refused to stop' });
      await notice.getByText('“Read the server logs” (Internal tools), which is still running').waitFor();
      await notice.getByText('You are not allowed to record time in it').waitFor();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await notice.getByRole('button', { name: 'Stop without recording' }).click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await notice.waitFor({ state: 'hidden' });
      await settled(page);
      assert.deepEqual(cattr.history(0), []);
    });

    test('a task whose record was deleted in the panel can go on', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.clock.fastForward(5 * MINUTE);
      await page.waitForTimeout(1500);
      cattr.records[0].removed = true;
      await page.clock.fastForward(10_000);
      const notice = page.locator('#notices section').filter({ hasText: 'deleted in the panel' });
      await notice.getByText('“Read the server logs” (Internal tools) is not running anymore').waitFor();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await notice.getByRole('button', { name: /^Count since 12:00/ }).click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await notice.waitFor({ state: 'hidden' });
      assert.match(await time(page, 'Read the server logs').textContent(), /00:05:\d\d/);
    });

    test('a task that does not exist yet is created in a project and starts', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page, context } = await signedIn();
      const form = page.locator('#new-task');
      await page.getByRole('radio', { name: 'Recent' }).check();
      await page.locator('#empty').getByText('Nothing used yet.').waitFor();
      await page.fill('#search', 'Answer the customer');
      await page.getByRole('button', { name: 'Create “Answer the customer”' }).waitFor();
      await page.keyboard.press('Enter'); // The same as the click.
      assert.equal(await form.getByLabel('Name').inputValue(), 'Answer the customer');
      await form.getByLabel('Project').selectOption('Internal tools');
      await form.getByLabel('Description').fill('By phone');
      await form.getByRole('button', { name: 'Create and start' }).click();
      await page.getByRole('button', { name: 'Stop Answer the customer' }).waitFor();
      assert.deepEqual([await form.isVisible(), await page.inputValue('#search')], [false, '']);
      const recent = page.getByRole('radio', { name: 'Recent' });
      assert.equal(await recent.isChecked(), true, 'the task is there too');
      await settled(page);
      const { id, ...task } = cattr.tasks.at(-1);
      assert.deepEqual(task, {
        name: 'Answer the customer',
        project: 2,
        open: true,
        status: 1,
        priority: 1,
        changed: 1,
        users: [2],
        description: 'By phone',
      });
      assert.equal(cattr.records.at(-1).task_id, id);

      // What went wrong is told, and what was written stays.
      await go(page, 'tasks');
      await page.getByRole('button', { name: 'New task' }).click();
      assert.equal(await form.getByLabel('Project').inputValue(), '2', 'the same project as before');
      await form.getByLabel('Name').fill('Send the report');
      cattr.closedProjects = [2];
      await form.getByRole('button', { name: 'Only create' }).click();
      await form.getByText('You are not allowed to create tasks in this project').waitFor();
      cattr.closedProjects = [];
      await context.setOffline(true);
      await form.getByRole('button', { name: 'Only create' }).click();
      await form.getByText('No answer from Cattr').waitFor();
      await context.setOffline(false);
      await form.getByRole('button', { name: 'Only create' }).click();
      await page.getByRole('button', { name: 'Close Send the report' }).waitFor();
      assert.equal(await form.isVisible(), false, 'who only creates goes on looking after the tasks');
      await go(page, 'timer');
      assert.equal(await recent.isChecked(), true);
      await page.getByRole('radio', { name: 'All' }).check();
      await page.getByRole('button', { name: 'Start Send the report' }).waitFor();
    });

    test('the switch leads to each view, which has its tabs', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      const shown = (selector) => page.locator(selector).isVisible();
      const tabs = async () =>
        Promise.all(['#tabs', '#task-tabs', '#report-tabs', '#search', '.filter', 'footer'].map(shown));
      const here = () => page.locator('#views [aria-current=true]').getAttribute('aria-label');
      assert.equal(await here(), 'Start and stop the tasks');
      assert.deepEqual(await tabs(), [true, false, false, true, true, true]);
      await time(page, 'Read the server logs').click();
      await page.getByRole('button', { name: 'See the hours in a report' }).click();
      assert.equal(await here(), 'See the hours in a report');
      assert.deepEqual(await tabs(), [false, false, true, false, true, false]);
      await page.keyboard.press('Escape');
      assert.deepEqual(await tabs(), [true, false, false, true, true, true]);
      await page.getByRole('button', { name: 'Close, reopen and create tasks' }).click();
      assert.equal(await here(), 'Close, reopen and create tasks');
      assert.deepEqual(await tabs(), [false, true, false, true, true, true]);
      assert.deepEqual(await page.locator('#managed li').allInnerTexts().then(lines), [
        'New task',
        'Read the server logs | Internal tools | running | Close',
        'Update the deploy script | Internal tools | Close',
        'Fix the mobile menu | Website | Close',
        'Review the checkout flow | Website | Close',
        'Write the API tests | Website | Close',
      ]);
      assert.equal(
        await page.locator('#stop-all').getAttribute('aria-disabled'),
        'false',
        'the bottom bar is the same',
      );
      await page.getByRole('radio', { name: 'Closed' }).check();
      await page.getByRole('button', { name: 'Reopen Old closed task' }).waitFor();
      assert.equal(await page.locator('#managed li').count(), 1);
      // The words of the search look in the two kinds, and Esc goes back by steps.
      await page.keyboard.type('the');
      await page.getByRole('button', { name: 'Create “the”' }).waitFor();
      assert.equal(await page.locator('#managed li[data-id]').count(), 5);
      assert.equal(await page.locator('#task-tabs input:checked').count(), 0);
      await page.keyboard.press('Escape');
      assert.deepEqual([await page.inputValue('#search'), await shown('#task-tabs')], ['', true]);
      await page.keyboard.press('Escape');
      assert.deepEqual([await shown('#tabs'), await shown('#task-tabs')], [true, false]);
      assert.equal(await page.evaluate(() => document.activeElement.value), 'timer');

      // In a tiny window there is only the button of the next view, and the keyboard stays in the switch.
      await page.setViewportSize({ width: 280, height: 320 });
      for (const view of ['tasks', 'report', 'timer', 'tasks']) {
        const button = page.locator('#views button:visible');
        assert.equal(await button.getAttribute('value'), view);
        await button.click();
        await page.locator(`#timer[data-view=${view}]`).waitFor();
        assert.equal(await page.evaluate(() => document.activeElement.parentElement.id), 'views');
      }
      await page.setViewportSize(DESKTOP.viewport);
      await page.reload();
      await ready(page);
      assert.equal(await shown('#tabs'), true, 'it always opens in the timer');
    });

    test('the report adds up the hours of a period by project and by task', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const at = (month, day, hour, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
      const record = (task_id, from, to) =>
        cattr.records.push({ id: cattr.records.length + 1, task_id, user_id: 2, from, to });
      record(1, at(4, 30, 9), at(4, 30, 11));
      record(6, at(4, 30, 10), at(4, 30, 10, 30));
      record(3, at(5, 4, 9), at(5, 4, 10, 30));
      record(2, at(5, 4, 11), at(5, 4, 11, 20));
      record(5, at(5, 20, 8), at(5, 20, 8, 50));
      cattr.tasks[0].description = 'The whole flow\n- 2026-04-30: The cards\n- 2026-05-20: The receipt';
      cattr.tasks[2].description =
        '<p>For the <strong>phones</strong></p><ul><li>2026-05-04: The icon</li><li>Still the same</li></ul>';
      const { page } = await signedIn(DESKTOP, (page) => page.clock.install({ time: at(5, 20, 12) }));
      const report = page.locator('#report');
      const state = page.locator('#report-state');
      const period = async (name, title) => {
        await page.locator('#report-tabs').getByRole('radio', { name }).check();
        await report.locator('h2').filter({ hasText: title }).waitFor();
      };
      const table = async () =>
        (await report.locator('tr').allInnerTexts()).map((row) => row.split(/[\n\t]+/).join(' | '));
      const words = (selector) => report.locator(selector).allInnerTexts().then(lines);
      const pieces = () =>
        report.locator('.donut g > *').evaluateAll((all) => all.map(({ dataset }) => dataset.tag));

      await go(page, 'report');
      await period('This month', 'May 2026');
      assert.deepEqual(await table(), [
        'Website | 1 h 50 min | 69%',
        'Internal tools | 50 min | 31%',
        'Total | 2 h 40 min | 100%',
      ]);
      assert.deepEqual(await words('.donut p'), ['2 h | 40 min']);
      assert.match((await words('.heading p'))[1], /^Ana Souza · until May 20, 2026(,| at) 12:00\sPM$/);
      assert.deepEqual(await words('h3'), ['Website | 1 h 50 min', 'Internal tools | 50 min']);
      assert.deepEqual(await words('.entry'), [
        'Fix the mobile menu | 1 h 30 min | For the phones | 05/04 The icon | Still the same',
        'Write the API tests | 20 min',
        'Read the server logs | 50 min',
      ]);
      assert.equal(await report.getByText('at the same time').count(), 0);
      assert.deepEqual(await pieces(), ['1', '2'], 'the colors of the projects are the ones of the list');

      // The closed task is there too, and it ran together with the other one.
      await period('Last month', 'April 2026');
      assert.deepEqual(await table(), [
        'Website | 2 h | 80%',
        'Internal tools | 30 min | 20%',
        'Total | 2 h 30 min | 100%',
      ]);
      assert.deepEqual(await words('.heading p'), ['Report of hours', 'Ana Souza']);
      assert.deepEqual(await words('.entry'), [
        'Review the checkout flow | 2 h | The whole flow | 04/30 The cards',
        'Old closed task | 30 min',
      ]);
      await report.getByText('Some tasks ran at the same time.').waitFor();

      // With one project, the chart has its tasks.
      await page.selectOption('#task-filter', 'Website');
      assert.deepEqual(await table(), ['Review the checkout flow | 2 h | 100%', 'Total | 2 h | 100%']);
      assert.deepEqual(await words('.heading p'), ['Report of hours', 'Ana Souza · Website']);
      assert.equal(await report.getByText('at the same time').count(), 0);
      await period('This month', 'May 2026');
      assert.deepEqual(await table(), [
        'Fix the mobile menu | 1 h 30 min | 82%',
        'Write the API tests | 20 min | 18%',
        'Total | 1 h 50 min | 100%',
      ]);
      assert.equal(new Set(await pieces()).size, 2);
      await page.locator('#report-tabs').getByRole('radio', { name: 'Today' }).check();
      await state.getByText('No time in this period with this filter.').waitFor();
      assert.equal(await report.isVisible(), false);
      await state.getByRole('button', { name: 'All the projects' }).click();
      await report.locator('h2').filter({ hasText: 'Wednesday, May 20, 2026' }).waitFor();
      assert.deepEqual(await table(), ['Read the server logs | 50 min | 100%', 'Total | 50 min | 100%']);
      assert.equal(await page.evaluate(() => document.activeElement.value), 'today', 'the button left');

      // The days of the person begin as the ones on the screen.
      await period('Custom', 'Wednesday, May 20, 2026');
      const [from, to] = ['From', 'To'].map((name) => page.getByLabel(name, { exact: true }));
      assert.deepEqual([await from.inputValue(), await to.inputValue()], ['2026-05-20', '2026-05-20']);
      await from.fill('2026-04-30');
      await report
        .locator('h2')
        .filter({ hasText: /^April 30\s–\sMay 20, 2026$/ })
        .waitFor();
      assert.equal((await table()).at(-1), 'Total | 5 h 10 min | 100%');
      await to.fill('2026-04-01');
      await state.getByText('The end comes before the start.').waitFor();
      assert.equal(await report.isVisible(), false);
      await to.fill('');
      await state.getByText('Which day?').waitFor();
      await to.fill('2026-04-30');
      await report.locator('h2').filter({ hasText: 'Thursday, April 30, 2026' }).waitFor();
      await period('Last month', 'April 2026');
      await period('Custom', 'Thursday, April 30, 2026');
      await page.reload();
      await ready(page);
      await go(page, 'report');
      await report.locator('h2').filter({ hasText: 'Thursday, April 30, 2026' }).waitFor();
      assert.equal((await table()).at(-1), 'Total | 2 h 30 min | 100%');
    });

    test('the report goes until now, and stays when Cattr does not answer', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const report = page.locator('#report');
      const state = page.locator('#report-state');
      const total = report.locator('.donut strong');
      const period = (name) => page.locator('#report-tabs').getByRole('radio', { name }).check();
      await go(page, 'report');
      await period('Today');
      await state.getByText('No time in this period.').waitFor();
      await go(page, 'timer');
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.clock.fastForward(3 * MINUTE);
      await go(page, 'report');
      await total.filter({ hasText: '3 min' }).waitFor();

      cattr.trouble = () => 'drop';
      await page.click('#refresh-all');
      await state.getByText('No answer from Cattr.').waitFor();
      assert.equal(await total.innerText(), '3 min');
      await period('Last month');
      await report.waitFor({ state: 'hidden' });
      await state.getByText('No answer from Cattr.').waitFor();
      await period('Today');
      await report.waitFor();
      cattr.trouble = () => undefined;
      await page.clock.fastForward(2 * MINUTE);
      await page.click('#refresh-all');
      await total.filter({ hasText: '5 min' }).waitFor();
      assert.equal(await state.innerText(), '');

      // Until the other hours come, it is clear that these ones are not them.
      let answer;
      cattr.hold = (path, body) =>
        path === 'time-intervals/list' && body.where.end_at
          ? new Promise((resolve) => (answer = resolve))
          : undefined;
      await period('This month');
      await page.locator('#report[aria-busy=true]').waitFor();
      assert.equal(await page.locator('#print-report').isEnabled(), false);
      await until(() => Boolean(answer), true);
      cattr.hold = () => undefined;
      answer();
      await page.locator('#report[aria-busy=false]').waitFor();
      assert.equal(await page.locator('#print-report').isEnabled(), true);
    });

    test('the page of the report scrolls whole, and only the report goes to the paper', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const nine = startOfDay(Date.now()) + 9 * 60 * MINUTE;
      for (let id = 1; id <= 12; id += 1) {
        cattr.projects[10 + id] = `Project ${id}`;
        cattr.tasks.push({ id: 10 + id, name: `Work ${id}`, project: 10 + id, open: true, users: [2] });
        cattr.records.push({ id, task_id: 10 + id, user_id: 2, from: nine, to: nine + (40 - id) * MINUTE });
      }
      const { page } = await signedIn({ ...DESKTOP, colorScheme: 'dark' }, async (page) => {
        await fromNoon(page);
        await page.addInitScript(() => (window.print = () => (window.printed = document.title)));
      });
      await time(page, 'Read the server logs').click();
      await go(page, 'report');
      const report = page.locator('#report');
      await report.getByText('Other 5 projects', { exact: true }).waitFor();
      assert.equal(await report.locator('.donut g > *').count(), 8);
      assert.equal(await report.locator('h3').count(), 12, 'and the list has all of them');
      await page.getByText('Remark').click();
      const remark = page.getByLabel('What the reader has to know');
      await remark.fill('With a team.\nAll of it counted.');
      assert.equal(await report.locator('.remark').innerText(), 'With a team.\nAll of it counted.');
      for (const colorScheme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme });
        await page.locator(`html[data-theme=${colorScheme}]`).waitFor();
        assert.deepEqual(await page.evaluate(faintTexts), [], colorScheme);
      }
      const scrolled = () =>
        page.evaluate(() => {
          const { top } = document.querySelector('#view > header').getBoundingClientRect();
          return [
            document.scrollingElement.scrollTop > 0,
            top < 0,
            document.querySelector('#view').scrollTop,
          ];
        });
      await page.mouse.move(200, 300);
      await page.mouse.wheel(0, 600);
      await page.waitForFunction(() => scrollY > 0);
      assert.deepEqual(await scrolled(), [true, true, 0], 'nothing stays over the report');

      // In the paper, Firefox has no dark theme to tell.
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.locator('html[data-theme=dark]').waitFor();
      await page.emulateMedia({ media: 'print' });
      const seen = (selector) => page.locator(selector).isVisible();
      assert.deepEqual(
        [await seen('#view > header'), await seen('footer'), await seen('#report')],
        [false, false, true],
      );
      assert.equal(await report.evaluate((element) => getComputedStyle(element).color), 'rgb(26, 34, 48)');
      const around = await report.evaluate((element) =>
        ['#view', '#timer', 'main']
          .map((parent) => getComputedStyle(element.closest(parent)))
          .map(({ display, overflow }) => `${display} ${overflow}`),
      );
      assert.deepEqual(around, Array(3).fill('block visible'), 'no page loses the end of the report');
      assert.deepEqual(await page.evaluate(faintTexts), []);
      await page.emulateMedia({ media: 'screen' });
      const name = await page.evaluate(() => (dispatchEvent(new Event('beforeprint')), document.title));
      assert.match(name, /^Report of hours - \w+ \d{4}$/);
      await page.click('#print-report');
      assert.ok(await page.evaluate(() => window.printed));

      await page.keyboard.press('Escape');
      await page.locator('#stop-all').waitFor();
      assert.equal(await page.evaluate(() => scrollY), 0);
      await page.reload();
      await ready(page);
      await go(page, 'report');
      assert.equal(await report.locator('.remark').innerText(), 'With a team.\nAll of it counted.');
      await page.getByText('Remark').click();
      await remark.fill('');
      assert.equal(await report.locator('.remark').count(), 0);
    });

    test('a task closes and opens again, and each step can be taken back', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      Object.assign(cattr.tasks[4], { priority: 3, due: '2031-05-20' });
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.clock.install();
      await go(page, 'tasks');
      await page.getByRole('button', { name: 'Stop and close Read the server logs' }).click();
      const notice = page.locator('#notices section');
      await notice.filter({ hasText: '“Read the server logs” (Internal tools) is closed.' }).waitFor();
      await settled(page);
      assert.deepEqual([cattr.tasks[4].open, cattr.records.at(-1).task_id], [false, 5]);
      assert.equal(await page.locator('#count').innerText(), 'Nothing running');
      // The row stays where it was, and says what became of the task.
      const row = page.locator('#managed li').filter({ hasText: 'Read the server logs' });
      assert.match(await row.innerText(), /closed\s+Reopen/);
      await notice.getByRole('button', { name: 'Undo' }).click();
      await row.getByRole('button', { name: 'Close Read the server logs' }).waitFor();
      const { open, status, priority, due } = cattr.tasks[4];
      assert.deepEqual([open, status, priority, due], [true, 1, 3, '2031-05-20']);
      assert.equal(await notice.count(), 0);

      await page.getByRole('radio', { name: 'Closed' }).check();
      await page.getByRole('button', { name: 'Reopen Old closed task' }).click();
      await notice.filter({ hasText: '“Old closed task” (Internal tools) is open again.' }).waitFor();
      assert.equal(cattr.tasks[5].open, true);
      await notice.getByRole('button', { name: 'Start' }).click();
      await page.getByRole('button', { name: 'Stop Old closed task' }).waitFor();
      assert.equal(await page.locator('#tabs').isVisible(), true, 'and the timer shows it running');

      // A message of these goes away by itself.
      await go(page, 'tasks');
      await page.getByRole('radio', { name: 'Open' }).check();
      await page.getByRole('button', { name: 'Close Fix the mobile menu' }).click();
      await notice.filter({ hasText: 'is closed' }).waitFor();
      await page.clock.fastForward(21_000);
      await notice.filter({ hasText: 'is closed' }).waitFor({ state: 'detached' });
      // Without an answer nothing changes, and the person hears of it.
      cattr.trouble = (path) => (path === 'tasks/edit' ? 500 : undefined);
      await page.getByRole('button', { name: 'Close Write the API tests' }).click();
      await notice
        .filter({ hasText: 'No answer from Cattr, and “Write the API tests” (Website) did not change' })
        .waitFor();
      assert.equal(cattr.tasks[1].open, true);
    });

    test('the name, the project and the description of a task change in its form', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      Object.assign(cattr.tasks[0], { priority: 3, due: '2031-05-20', description: 'As it was' });
      const form = page.locator('#new-task');
      await go(page, 'tasks');
      await page.getByRole('button', { name: 'Edit Review the checkout flow' }).click();
      await form.getByRole('heading', { name: 'Edit the task' }).waitFor();
      await page.waitForFunction(() => document.querySelector('#task-description').value === 'As it was');
      assert.equal(await form.getByLabel('Name').inputValue(), 'Review the checkout flow');
      assert.equal(await form.getByLabel('Project').inputValue(), '1');
      assert.deepEqual(await form.locator('.actions button:visible').allInnerTexts(), ['Save']);
      await form.getByLabel('Description').fill('');
      await form.getByRole('button', { name: 'Save' }).click();
      await form.getByText('Cattr does not take the description away').waitFor();
      await form.getByLabel('Name').fill('Review the whole checkout');
      await form.getByLabel('Project').selectOption('Internal tools');
      await form.getByLabel('Description').fill('Another text');
      await form.getByRole('button', { name: 'Save' }).click();
      await page.getByRole('button', { name: 'Close Review the whole checkout' }).waitFor();
      const { name, project, description, priority, due, open } = cattr.tasks[0];
      assert.deepEqual(
        [name, project, description, priority, due, open],
        ['Review the whole checkout', 2, 'Another text', 3, '2031-05-20', true],
      );
      // The form of a new task comes back clean.
      await page.getByRole('button', { name: 'New task' }).click();
      await form.getByRole('heading', { name: 'New task' }).waitFor();
      assert.equal(await form.getByLabel('Name').inputValue(), '');
      assert.deepEqual(await form.locator('.actions button:visible').allInnerTexts(), [
        'Create and start',
        'Only create',
      ]);
    });

    test('the form shows the description as text and keeps the format of the panel', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      const written =
        '<p>Try <strong>all</strong> the cards</p><ul><li>2026-12-30: The expired one</li></ul>';
      cattr.tasks[0].description = written;
      const form = page.locator('#new-task');
      const description = form.getByLabel('Description');
      const warning = form.getByText('it loses the bold');
      const edit = async (name) => {
        await page.getByRole('button', { name: `Edit ${name}` }).click();
        await page.waitForFunction(() => !document.querySelector('#task-description').disabled);
      };
      await go(page, 'tasks');
      await edit('Fix the mobile menu');
      // The browser tells that a window closed a moment later, when it may be there again.
      await page.evaluate(() => {
        document.querySelector('#new-task .close').click();
        document.querySelector('[title="Edit Review the checkout flow"]').click();
      });
      await page.waitForFunction(() => !document.querySelector('#task-description').disabled);
      assert.equal(await description.inputValue(), 'Try all the cards\n- 2026-12-30: The expired one');
      assert.equal(await warning.isVisible(), true);
      await form.getByLabel('Name').fill('Review the checkout');
      await form.getByRole('button', { name: 'Save' }).click();
      await page.getByRole('button', { name: 'Close Review the checkout' }).waitFor();
      assert.equal(cattr.tasks[0].description, written, 'what did not change stays as it was');

      await edit('Review the checkout');
      await description.fill('Try all the cards\n\n- 2026-12-30: The <expired> one\n- And a new one');
      await form.getByRole('button', { name: 'Save' }).click();
      await form.waitFor({ state: 'hidden' });
      assert.equal(
        cattr.tasks[0].description,
        '<p>Try all the cards</p><p><br></p>' +
          '<ul><li>2026-12-30: The &lt;expired&gt; one</li><li>And a new one</li></ul>',
      );
      await edit('Review the checkout');
      assert.equal(await warning.isVisible(), false, 'nothing is left to lose');
    });

    test('a note goes to the end of the description with one key, and can be taken back', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const [menu, api] = [cattr.tasks[2], cattr.tasks[1]];
      menu.description = 'The button does not open it';
      api.description = '<p>As the <em>panel</em> writes</p>';
      const note = page.locator('#note');
      const words = note.getByLabel('What did you do?');
      const notice = page.locator('#notices section').filter({ hasText: 'Noted in' });
      const open = async (name, before) => {
        await page.getByRole('button', { name: `Add a note to ${name}` }).press('Enter');
        await page.locator('#noted').getByText(before).waitFor();
      };
      const day = dayOf(Date.now());

      await open('Fix the mobile menu', 'The button does not open it');
      assert.deepEqual(lines([await note.locator('.about').innerText()]), ['Fix the mobile menu | Website']);
      await page.keyboard.press('Enter');
      assert.equal(await note.isVisible(), true, 'there is nothing to note');
      await page.keyboard.type('Reading the styles');
      await page.keyboard.press('Enter');
      await notice.filter({ hasText: '“Fix the mobile menu” (Website).' }).waitFor();
      assert.equal(await note.isVisible(), false);
      assert.equal(menu.description, `The button does not open it\n- ${day}: Reading the styles`);
      const focused = () => page.evaluate(() => document.activeElement.title);
      assert.equal(await focused(), 'Add a note to Fix the mobile menu');

      // The keyboard of a phone does not always say which key it was, and the first answer got lost.
      await open('Fix the mobile menu', `- ${day}: Reading the styles`);
      await words.fill('Moving the icon');
      const enter = () =>
        words.evaluate((element) => {
          const init = { inputType: 'insertLineBreak', bubbles: true, cancelable: true };
          element.dispatchEvent(new InputEvent('beforeinput', init));
        });
      cattr.trouble = (path) => (path === 'tasks/edit' ? 'lose' : undefined);
      await enter();
      await note.getByText('No answer from Cattr').waitFor();
      assert.equal(await words.inputValue(), 'Moving the icon');
      cattr.trouble = () => undefined;
      await enter();
      await note.waitFor({ state: 'hidden' });
      const all = ['The button does not open it', 'Reading the styles', 'Moving the icon'];
      const withDay = all.map((line, index) => (index ? `- ${day}: ${line}` : line));
      assert.equal(menu.description, withDay.join('\n'), 'once');
      await notice.getByRole('button', { name: 'Undo' }).click();
      await until(() => menu.description, withDay.slice(0, 2).join('\n'));
      assert.equal(await notice.count(), 0);

      // What was being written waits for its task, and the panel finds its own format.
      await open('Fix the mobile menu', 'Reading the styles');
      await words.fill('Half of a phra');
      await page.evaluate(() => {
        document.querySelector('#note .close').click();
        document.querySelector('[title="Add a note to Write the API tests"]').click();
      });
      await page.locator('#noted').getByText('As the panel writes').waitFor();
      assert.equal(await words.inputValue(), '');
      await words.pressSequentially('The sign-in');
      await words.press('Shift+Enter');
      await words.pressSequentially('The sign-out');
      await note.getByRole('button', { name: 'Save' }).click();
      await notice.filter({ hasText: '“Write the API tests”' }).waitFor();
      assert.equal(
        api.description,
        `<p>As the <em>panel</em> writes</p><ul><li>${day}: The sign-in</li><li>${day}: The sign-out</li></ul>`,
      );
      await open('Fix the mobile menu', 'Reading the styles');
      assert.equal(await words.inputValue(), 'Half of a phra');
      await page.keyboard.press('Escape');
      await open('Read the server logs', 'This task has no description yet.');
    });

    test('time that nobody counted goes in with a few clicks, and can be taken back', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const today = startOfDay(Date.now());
      const yesterday = startOfDay(today, -1);
      const form = page.locator('#add-time');
      const [start, end] = ['Start', 'End'].map((name) => form.getByLabel(name, { exact: true }));
      const seen = page.locator('#time-seen');
      const press = (name) => form.getByRole('button', { name, exact: true }).click();
      const open = (name) => page.getByRole('button', { name: `Add time to ${name}` }).click();
      const notice = page.locator('#notices section').filter({ hasText: 'added to' });
      const undo = async () => {
        await notice.getByRole('button', { name: 'Undo' }).click();
        await until(() => cattr.history(0), []);
      };

      // A meeting of yesterday, at 13:00, for half an hour.
      await open('Fix the mobile menu');
      await seen.getByText('When did it start?').waitFor();
      assert.equal(await form.locator('.primary').getAttribute('aria-disabled'), 'true');
      await form.getByRole('radio', { name: 'Yesterday' }).check();
      await press('+30 min');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'time-start');
      await start.fill('13:00');
      await press('+30 min');
      assert.match(await seen.innerText(), /^30 min, yesterday, from 1:00\sPM to 1:30\sPM\.$/);
      await start.fill('14:15');
      assert.equal(await end.inputValue(), '14:45', 'the end goes with the start');
      await press('+1 h');
      await press('−15 min');
      assert.match(await seen.innerText(), /^1 h 15 min, yesterday, from 2:15\sPM to 3:30\sPM\.$/);
      await press('Add');
      await notice.filter({ hasText: '1 h 15 min added to “Fix the mobile menu” (Website).' }).waitFor();
      const meeting = [3, 855 * 60, 930 * 60];
      assert.deepEqual([cattr.history(yesterday), cattr.records[0].is_manual], [[meeting], true]);
      assert.equal(await page.locator('#total').innerText(), '00:00:00');
      await undo();

      // Without a start, the minutes go back from now, or from the end.
      await open('Read the server logs');
      assert.deepEqual([await start.inputValue(), await end.inputValue()], ['', '']);
      await press('+15 min');
      await press('+30 min');
      assert.match(await seen.innerText(), /^45 min, today, from 11:15\sAM to 12:00\sPM\.$/);
      await page.keyboard.press('Escape');
      await open('Read the server logs');
      await end.fill('10:00');
      await press('+30 min');
      assert.match(await seen.innerText(), /^30 min, today, from 9:30\sAM to 10:00\sAM\.$/);
      await press('Until now');
      assert.match(await seen.innerText(), /^2 h 30 min, today, from 9:30\sAM to 12:00\sPM\.$/);
      await start.press('Enter');
      await page.locator('#total').filter({ hasText: '02:30:00' }).waitFor();
      await undo();
      await page.locator('#total').filter({ hasText: '00:00:00' }).waitFor();

      // What has not come yet, and what ends in the next day.
      await open('Read the server logs');
      await start.fill('11:30');
      await seen.getByText('When did it end?').waitFor();
      await press('+1 h');
      await seen.getByText('This time has not come yet.').waitFor();
      await form.locator('.primary').click({ force: true });
      assert.equal(await form.isVisible(), true);
      await end.fill('11:00');
      await seen.getByText('The end comes before the start.').waitFor();
      await form.getByRole('radio', { name: 'Yesterday' }).check();
      await start.fill('23:30');
      await end.fill('00:15');
      assert.match(await seen.innerText(), /^45 min, yesterday, from 11:30\sPM to 12:15\sAM \(today\)\.$/);
      await press('Add');
      await notice.waitFor();
      assert.deepEqual(cattr.history(today).toSorted(), [
        [5, -30 * 60, -1],
        [5, 0, 15 * 60],
      ]);
      await undo();

      // Any other day. The shortcuts and the calendar always agree, and the rest of the window stays where it is.
      await open('Read the server logs');
      const date = form.locator('[name=date]');
      const chosen = async () => [
        await date.inputValue(),
        ...(await form.locator('[name=day]:checked').evaluateAll((all) => all.map(({ value }) => value))),
      ];
      const hours = await form.locator('.pair').boundingBox();
      assert.deepEqual(await chosen(), [dayOf(today), 'today']);
      await form.getByRole('radio', { name: 'Yesterday' }).check();
      assert.deepEqual(await chosen(), [dayOf(yesterday), 'yesterday']);
      await date.fill(dayOf(today));
      assert.deepEqual(await chosen(), [dayOf(today), 'today']);
      await press('+15 min');
      await date.fill(dayOf(yesterday));
      await press('+15 min');
      assert.match(await seen.innerText(), /^30 min, yesterday, from 11:45\sAM to 12:15\sPM\.$/);
      for (const unfinished of ['', '0202-03-05']) {
        await date.fill(unfinished);
        await seen.getByText('Which day?').waitFor();
        assert.deepEqual(await chosen(), [unfinished]);
      }
      await start.fill('08:00');
      await start.press('Enter');
      assert.equal(await page.evaluate(() => document.activeElement.name), 'date');
      await end.fill('09:00');
      await date.fill('2026-03-05');
      assert.deepEqual(await chosen(), ['2026-03-05']);
      assert.deepEqual(await form.locator('.pair').boundingBox(), hours);
      assert.match(await seen.innerText(), /^1 h, Thu, Mar 5.*, from 8:00\sAM to 9:00\sAM\.$/);
      await press('Add');
      await notice.waitFor();
      assert.deepEqual(cattr.history(new Date(2026, 2, 5).getTime()), [[5, 8 * 3600, 9 * 3600]]);
    });

    test('the time added by hand goes around what the task has, and asks about the other ones', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const yesterday = startOfDay(Date.now(), -1);
      const at = (hours, minutes) => timeAt(yesterday, hours * 60 + minutes);
      const record = (task_id, from, to) =>
        cattr.records.push({ id: cattr.records.length + 1, task_id, user_id: 2, from, to });
      record(3, at(13, 10), at(13, 20));
      record(6, at(13, 25), at(13, 40));
      const before = cattr.history(0).length;
      const added = () =>
        cattr
          .history(0)
          .slice(before)
          .map(([task, from, to]) => [
            task,
            ...[from, to].map((time) => new Date(time * 1000).toLocaleTimeString('en-GB')),
          ]);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const form = page.locator('#add-time');
      const ask = async () => {
        await page.getByRole('button', { name: 'Add time to Fix the mobile menu' }).click();
        await form.getByRole('radio', { name: 'Yesterday' }).check();
        await form.getByLabel('Start', { exact: true }).fill('13:00');
        await form.getByRole('button', { name: '+30 min' }).click();
      };
      const seen = page.locator('#time-seen');
      const actions = () => form.locator('.actions button:visible').allInnerTexts();
      const notice = page.locator('#notices section').filter({ hasText: 'added to' });

      await ask();
      await page.locator('#clash').getByText('Another task has time there:').waitFor();
      assert.match(
        await seen.innerText(),
        /^20 min, yesterday, in parts: 1:00\sPM–1:10\sPM and 1:20\sPM–1:30\sPM\. This task already has the rest\.$/,
      );
      assert.deepEqual(await page.locator('#clash li').allInnerTexts(), [
        '“Old closed task” (Internal tools): 5 min',
      ]);
      assert.deepEqual(await actions(), ['Count in both', 'Only the free time (15 min)']);
      for (const colorScheme of ['dark', 'light']) {
        await page.emulateMedia({ colorScheme });
        await page.locator(`html[data-theme=${colorScheme}]`).waitFor();
        assert.deepEqual(await page.evaluate(faintTexts), [], colorScheme);
      }
      await form.getByRole('button', { name: 'Only the free time' }).click();
      await notice.filter({ hasText: '15 min added to “Fix the mobile menu”' }).waitFor();
      assert.deepEqual(added(), [
        [3, '13:00:00', '13:09:59'],
        [3, '13:20:01', '13:24:59'],
      ]);
      await notice.getByRole('button', { name: 'Undo' }).click();
      await until(added, []);

      await ask();
      await form.getByRole('button', { name: 'Count in both' }).click();
      await notice.filter({ hasText: '20 min added to' }).waitFor();
      assert.deepEqual(added(), [
        [3, '13:00:00', '13:09:59'],
        [3, '13:20:01', '13:30:00'],
      ]);
      await ask();
      await seen.getByText('This task already has this time.').waitFor();
      assert.deepEqual(await actions(), ['Add']);
      assert.equal(await form.locator('.primary').getAttribute('aria-disabled'), 'true');
    });

    test('a server that runs one task at a time only takes the free time', async (t) => {
      const { cattr, signedIn } = await setup(t, { simultaneous: false });
      const yesterday = startOfDay(Date.now(), -1);
      const [from, to] = [780, 800].map((minutes) => timeAt(yesterday, minutes));
      cattr.records.push({ id: 1, task_id: 5, user_id: 2, from, to });
      const { page } = await signedIn(DESKTOP, fromNoon);
      await time(page, 'Read the server logs').click();
      await settled(page);
      await time(page, 'Write the API tests').click();
      await page.getByRole('button', { name: 'Got it' }).first().click();
      const form = page.locator('#add-time');
      await page.getByRole('button', { name: 'Add time to Fix the mobile menu' }).click();
      await form.getByRole('radio', { name: 'Yesterday' }).check();
      await form.getByLabel('Start', { exact: true }).fill('13:00');
      await form.getByRole('button', { name: '+15 min' }).click();
      const seen = page.locator('#time-seen');
      await seen.getByText('runs one task at a time, and nothing is free there').waitFor();
      await form.getByRole('button', { name: '+15 min' }).click();
      assert.match(
        await seen.innerText(),
        /^10 min, yesterday, from 1:20\sPM to 1:30\sPM\. This server runs one task at a time/,
      );
      assert.deepEqual(await form.locator('.actions button:visible').allInnerTexts(), ['Add']);
      await form.getByRole('button', { name: 'Add', exact: true }).click();
      await page.locator('#notices section').filter({ hasText: '10 min added to' }).waitFor();
    });

    test('who may not write in a task or add time by hand hears why', async (t) => {
      const { cattr, signedIn } = await setup(t);
      cattr.managers = [];
      cattr.byHand = [];
      const { page } = await signedIn();
      const pencil = page.getByRole('button', { name: /^Add a note to Fix the mobile menu/ });
      assert.equal(await pencil.getAttribute('aria-disabled'), 'true');
      await pencil.click({ force: true });
      await page.locator('#notices .problem').getByText('only who manages the project').waitFor();
      assert.equal(await page.locator('#note').isVisible(), false);

      const form = page.locator('#add-time');
      await page.getByRole('button', { name: 'Add time to Fix the mobile menu' }).click();
      await form.getByRole('radio', { name: 'Yesterday' }).check();
      await form.getByLabel('Start', { exact: true }).fill('13:00');
      await form.getByRole('button', { name: '+30 min' }).click();
      await form.getByRole('button', { name: 'Add', exact: true }).click();
      await form.getByText('Your user may not add time by hand.').waitFor();
      assert.equal(cattr.records.length, 0);
    });

    test('a search of the timer offers the closed task before another one with its name', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn();
      await page.fill('#search', 'old closed');
      await page.getByText('No open task with “old closed”. These are closed:').waitFor();
      await page.getByRole('button', { name: 'Create “old closed”' }).waitFor();
      await page.getByRole('button', { name: 'Reopen Old closed task' }).click();
      await page.getByRole('button', { name: 'Start Old closed task' }).waitFor();
      assert.deepEqual([cattr.tasks[5].open, await page.inputValue('#search')], [true, '']);
      await page.locator('#notices').getByText('is open again').waitFor();

      // Who creates one with the name of a closed one gets that one back.
      cattr.tasks[5].open = false;
      await page.reload();
      await ready(page);
      await page.fill('#search', 'OLD  closed task');
      await page.getByRole('button', { name: 'Create “OLD closed task”' }).click();
      const form = page.locator('#new-task');
      await form.getByLabel('Project').selectOption('Internal tools');
      await form.getByRole('button', { name: 'Create and start' }).click();
      await page.getByRole('button', { name: 'Stop Old closed task' }).waitFor();
      await page.locator('#notices').getByText('already existed, closed. It is open again.').waitFor();
      assert.deepEqual([cattr.tasks.length, cattr.tasks[5].open], [6, true]);
    });

    test('who may not change the tasks sees why, and the filter shows one project', async (t) => {
      const { cattr, signedIn } = await setup(t);
      cattr.managers = [];
      for (let number = 1; number <= 60; number++) {
        cattr.tasks.push({
          id: 100 + number,
          name: `Past work ${number}`,
          project: 1,
          open: false,
          users: [2],
          changed: number,
        });
      }
      const { page } = await signedIn();
      await go(page, 'tasks');
      const close = page.getByRole('button', { name: 'Close Fix the mobile menu' });
      assert.equal(await close.getAttribute('aria-disabled'), 'true');
      assert.match(await close.getAttribute('title'), /only who manages the project/);
      await close.click({ force: true });
      await page.locator('#notices .problem').getByText('only who manages the project').waitFor();
      assert.equal(cattr.tasks[2].open, true);

      await page.selectOption('#task-filter', 'Internal tools');
      assert.equal(await page.locator('#managed li[data-id]').count(), 2);
      await page.getByRole('radio', { name: 'Closed' }).check();
      await page.getByRole('button', { name: /Reopen Old closed task/ }).waitFor();
      assert.equal(await page.locator('#managed li[data-id]').count(), 1);
      await page.selectOption('#task-filter', 'Website');
      await page.getByRole('button', { name: /Reopen Past work 60\b/ }).waitFor();
      assert.equal(await page.locator('#managed li[data-id]').count(), 50);
      await page.getByRole('button', { name: 'Show more' }).click();
      await page.getByRole('button', { name: /Reopen Past work 1\b/ }).waitFor();
      assert.equal(await page.locator('#managed li[data-id]').count(), 60);
      assert.equal(await page.getByRole('button', { name: 'Show more' }).count(), 0);
      await page.reload();
      await ready(page);
      await go(page, 'tasks');
      assert.equal(await page.locator('#task-filter').inputValue(), '1', 'the browser remembers the project');
    });

    test('one filter serves every view, by group or by project, and what runs stays in sight', async (t) => {
      const { cattr, signedIn } = await setup(t);
      cattr.projects = { ...cattr.projects, 3: 'App of the store', 4: 'Garden' };
      cattr.groups = [
        { id: 1, name: 'Customers' },
        { id: 2, name: 'Abroad', parent: 1 },
        { id: 3, name: 'Empty' },
      ];
      cattr.groupOf = { 1: 1, 3: 2, 2: 3 };
      cattr.groups.push({ id: 4, name: 'Nothing in it' });
      cattr.tasks.push({ id: 7, name: 'Ship the app', project: 3, open: true, users: [2] });
      const { page } = await signedIn();
      const filter = page.locator('#task-filter');
      const names = (list = '#tasks') => page.locator(`${list} .name`).allTextContents();
      assert.deepEqual(
        await filter.evaluate((select) =>
          [...select.children].map((item) => [
            item.label,
            ...[...item.children].map((option) => option.label),
          ]),
        ),
        [
          ['All the projects'],
          ['Customers', 'Customers (all)', 'Website'],
          ['Customers › Abroad', 'Abroad (all)', 'App of the store'],
          ['Empty', 'Empty (all)', 'Internal tools'],
          ['Without a group', 'Garden'],
        ],
      );
      await time(page, 'Read the server logs').click();
      await filter.selectOption({ label: 'Customers (all)' });
      const customers = [
        'Ship the app',
        'Fix the mobile menu',
        'Review the checkout flow',
        'Write the API tests',
      ];
      assert.deepEqual(await names(), ['Ship the app', 'Read the server logs', ...customers.slice(1)]);
      await go(page, 'tasks');
      assert.equal(await filter.locator('option:checked').textContent(), 'Customers (all)');
      assert.deepEqual(await names('#managed'), customers);

      // A new task goes to the project that the person is looking at, and is seen wherever it goes.
      await filter.selectOption({ label: 'App of the store' });
      await page.getByRole('button', { name: 'New task' }).click();
      const form = page.locator('#new-task');
      assert.equal(await form.getByLabel('Project').inputValue(), '3');
      await page.click('#new-task .close');
      await go(page, 'timer');
      assert.deepEqual(await names(), ['Ship the app', 'Read the server logs']);
      await page.fill('#search', 'menu');
      await page.locator('#empty').getByText('No task with “menu”.').waitFor();
      await page.getByRole('button', { name: 'All the projects' }).click();
      assert.deepEqual([await names(), await filter.inputValue()], [['Fix the mobile menu'], '']);

      // A project without open tasks, and a group that left the panel.
      await page.fill('#search', '');
      await filter.selectOption({ label: 'Garden' });
      assert.deepEqual(await names(), ['Read the server logs']);
      await time(page, 'Read the server logs').click();
      await page.reload();
      await ready(page).catch(() => {});
      await page.locator('#empty').getByText('No open task with this filter.').waitFor();
      await page.getByRole('button', { name: 'All the projects' }).click();
      await filter.selectOption({ label: 'Abroad (all)' });
      cattr.groups = cattr.groups.filter(({ id }) => id !== 2);
      cattr.groupOf = { 1: 1, 2: 3 };
      await page.click('#refresh-all');
      await page.locator('#empty').getByText('No open task with this filter.').waitFor();
      assert.equal(await filter.locator('option:checked').textContent(), 'Abroad (all)');
      await filter.selectOption({ label: 'All the projects' });
      assert.equal((await names()).length, 6);
    });

    test('"Stop all" can be undone', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      await time(page, 'Read the server logs').click();
      await time(page, 'Fix the mobile menu').click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      await page.click('#stop-all');
      await page.getByText('2 tasks stopped.').waitFor();
      await page.getByRole('button', { name: 'Start again' }).click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      assert.equal(await page.getByText('2 tasks stopped.').isVisible(), false);

      // Who starts another thing does not want the old ones back.
      await page.click('#stop-all');
      await page.getByText('2 tasks stopped.').waitFor();
      await time(page, 'Write the API tests').click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await time(page, 'Write the API tests').click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      assert.equal(await page.getByText('2 tasks stopped.').isVisible(), false);
    });

    test('the keyboard is enough', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      const focused = () => page.evaluate(() => document.activeElement.title || document.activeElement.id);
      await page.locator('#count').click();
      await page.keyboard.type('api');
      assert.equal(await page.inputValue('#search'), 'api', 'the first letter already goes to the search');
      await page.keyboard.press('Enter');
      assert.equal(await focused(), 'Start Write the API tests');
      await page.keyboard.press('Enter');
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await page.keyboard.press('Escape');
      assert.deepEqual([await page.inputValue('#search'), await focused()], ['', 'search']);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      assert.equal(await focused(), 'Start Update the deploy script');

      // A key held down is one click, and not one after the other.
      await page.fill('#search', 'mobile');
      for (let count = 0; count < 5; count += 1) await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      assert.equal(await focused(), 'Start Fix the mobile menu');
      for (let count = 0; count < 4; count += 1) await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      assert.equal(await focused(), 'Stop Fix the mobile menu');
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();

      // The key that closes a window does not touch what is behind it.
      await page.fill('#search', 'api');
      await page.click('#open-settings');
      await page.locator('#presence h3').click();
      await page.keyboard.type('x');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#preferences').isVisible(), false);
      assert.equal(await page.inputValue('#search'), 'api');
      await page.fill('#search', '');

      const star = page.getByRole('button', { name: 'Keep Write the API tests at the top' });
      await star.focus();
      await page.keyboard.press('Space');
      assert.equal((await page.locator('#tasks .name').allTextContents())[0], 'Write the API tests');
      assert.equal(await focused(), 'Keep Write the API tests at the top', 'the focus goes with the task');
      for (const label of ['Add a note to', 'Add time to']) {
        await page.getByRole('button', { name: `${label} Write the API tests` }).focus();
        await page.keyboard.press('ArrowDown');
        assert.equal(await focused(), `${label} Read the server logs`);
      }
    });

    test('a button that leaves or that has nothing else to do does not take the keyboard away', async (t) => {
      const { signedIn } = await setup(t, { simultaneous: false });
      const { page } = await signedIn();
      const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.value);
      await time(page, 'Read the server logs').click();
      await page.getByRole('button', { name: 'Got it' }).first().press('Enter');
      assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
      await page.locator('#stop-all').press('Enter');
      await page.locator('#stop-all[aria-disabled=true]').waitFor();
      assert.equal(await focused(), 'stop-all');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Start again' }).press('Enter');
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await page.waitForTimeout(100);
      assert.notEqual(await page.evaluate(() => document.activeElement.tagName), 'BODY');
    });

    test('the theme follows the system until the person chooses one', async (t) => {
      const { signedIn } = await setup(t);
      const { page, open } = await signedIn({ ...DESKTOP, colorScheme: 'dark' });
      const theme = (window = page) => window.getAttribute('html', 'data-theme');
      const other = await open();
      await time(page, 'Read the server logs').click();
      assert.equal(await theme(), 'dark');
      assert.deepEqual(await page.evaluate(faintTexts), []);
      await page.click('#open-settings');
      assert.deepEqual(await page.evaluate(faintTexts), []);
      await page.getByRole('radio', { name: 'Light' }).check();
      assert.equal(await theme(), 'light');
      assert.deepEqual(await page.evaluate(faintTexts), []);
      await other.locator('html[data-theme=light]').waitFor();
      await page.reload();
      assert.equal(await theme(), 'light');
      await ready(page);
      assert.deepEqual(await page.evaluate(faintTexts), []);
      await page.click('#open-settings');
      await page.getByRole('radio', { name: 'Auto' }).check();
      assert.equal(await theme(), 'dark');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.locator('html[data-theme=light]').waitFor();
    });

    for (const [width, height] of [
      [250, 260],
      [320, 480],
      [460, 620],
      [800, 300],
      [1280, 800],
    ]) {
      const size = `${width} × ${height}`;
      test(`everything fits in a window of ${size}`, async (t) => {
        const { cattr, signedIn } = await setup(t);
        cattr.projects[1] = 'A customer with a long name > An even longer project';
        cattr.tasks[2].name = 'AMenuWithoutASingleSpaceInItsNameThatNobodyWouldReadButSomebodyWillWrite';
        const nine = startOfDay(Date.now()) + 9 * 60 * MINUTE;
        for (const id of [1, 3, 5]) {
          cattr.records.push({ id, task_id: id, user_id: 2, from: nine, to: nine + id * 20 * MINUTE });
        }
        const { page } = await signedIn(DESKTOP, fromNoon);
        await time(page, 'Read the server logs').click();
        const fits = () =>
          page.evaluate(() =>
            ['html', '#timer', '#view']
              .map((place) => document.querySelector(place))
              .every(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth),
          );
        /** The filter beside the tabs or under them, in the window. */
        const isApart = (place) =>
          page.evaluate((place) => {
            const [tabs, filter] = [place, '#task-filter'].map((one) =>
              document.querySelector(one).getBoundingClientRect(),
            );
            const inside = filter.left >= 0 && filter.right <= innerWidth;
            return inside && (tabs.right <= filter.left || tabs.bottom <= filter.top + 1);
          }, place);
        await page.setViewportSize({ width, height });
        assert.equal(await fits(), true, size);
        for (const choice of ['1', '']) {
          await page.selectOption('#task-filter', choice);
          assert.equal(await isApart('#tabs'), true, `the filter is not over the tabs at ${size}`);
        }
        for (const place of [
          '#stop-all',
          '#tasks li:last-child button:visible',
          '#tasks li:first-child button:visible',
        ]) {
          for (const button of await page.locator(place).all()) await button.click({ trial: true });
        }
        for (const [button, dialog] of [
          ['#tasks .note >> nth=0', '#note'],
          ['#tasks .add >> nth=0', '#add-time'],
          ['#managed .offer button', '#new-task'],
          ['#managed .edit >> nth=0', '#new-task'],
          ['#open-settings', '#preferences'],
        ]) {
          if (dialog === '#new-task') {
            await go(page, 'tasks');
            assert.equal(await isApart('#task-tabs'), true, `nor over the ones of the tasks at ${size}`);
            const faint = await page.evaluate(() => {
              const { color } = getComputedStyle(document.querySelector('#task-filter option'));
              return color === 'rgba(0, 0, 0, 0)' || color === 'transparent';
            });
            assert.equal(faint, false, `the projects of the filter can be read at ${size}`);
            for (const place of ['#task-filter', '#refresh-all', '#managed li:last-child .act']) {
              await page.locator(place).click({ trial: true });
            }
          }
          if (button.includes('.edit') && width < 300) {
            await go(page, 'timer');
            continue;
          }
          await page.click(button);
          // What adds the time only answers when there is some.
          if (dialog === '#add-time') await page.getByRole('button', { name: '+15 min' }).click();
          for (const control of await page
            .locator(`${dialog} :is(button, select, a, textarea, input):visible`)
            .all()) {
            await control.click({ trial: true });
          }
          const wide = await page
            .locator(`${dialog} .body`)
            .evaluate((body) => body.scrollWidth - body.clientWidth);
          assert.equal(wide, 0, `nothing is out of ${dialog} at ${size}`);
          await page.click(`${dialog} .close`);
          if (dialog === '#new-task') await go(page, 'timer');
        }
        await go(page, 'report');
        await page.locator('#report-tabs').getByRole('radio', { name: 'Custom' }).check();
        await page.locator('#report[aria-busy=false]').waitFor();
        for (const choice of ['1', '']) {
          await page.selectOption('#task-filter', choice);
          assert.equal(await fits(), true, `the report at ${size}`);
          assert.equal(await isApart('#report-tabs'), true, `nor over the ones of the report at ${size}`);
        }
        for (const control of await page
          .locator('#view > header :is(button, select, input, summary):visible')
          .all()) {
          await control.click({ trial: true });
        }
      });
    }

    test('the three views are in the same place, whatever the scrollbars take', async (t) => {
      const { cattr, signedIn } = await setup(t);
      for (let id = 7; id < 30; id += 1) {
        cattr.tasks.push({ id, name: `Task ${id}`, project: 1, open: true, users: [2] });
      }
      const from = startOfDay(Date.now()) + 9 * 60 * MINUTE;
      cattr.records.push({ id: 1, task_id: 5, user_id: 2, from, to: from + 60 * MINUTE });
      const { page } = await signedIn(DESKTOP, fromNoon);
      for (const [width, height] of [
        [460, 620],
        [800, 500],
        [1280, 800],
      ]) {
        await page.setViewportSize({ width, height });
        const seen = {};
        for (const view of ['timer', 'tasks', 'report']) {
          await go(page, view);
          if (view === 'report') await page.locator('#report[aria-busy=false]').waitFor();
          // In a small window, the scrollbar of the page is where the one of the lists was: inside the card.
          seen[view] = await page.evaluate(
            (places) =>
              places.map((place) => {
                const { left, right } = document.querySelector(place).getBoundingClientRect();
                return [place, left, right];
              }),
            ['#views', '#open-settings', '#refresh-all', ...(width > 700 ? ['#timer'] : [])],
          );
        }
        assert.deepEqual(seen.tasks, seen.timer, `the tasks at ${width} × ${height}`);
        assert.deepEqual(seen.report, seen.timer, `the report at ${width} × ${height}`);
        await go(page, 'timer');
      }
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
      const { page } = await signedIn(DESKTOP, fromNoon);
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
        await fromNoon(page);
        await page.addInitScript(soundFollowsClock);
      });
      await time(page, 'Read the server logs').click();
      await time(page, 'Fix the mobile menu').click();
      await page.clock.fastForward(10 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await alert.getByText('2 tasks stopped').waitFor();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
      await settled(page);
      const lengths = cattr.history(0).map(([, from, to]) => to - from);
      assert.equal(lengths.length, 2);
      assert.ok(
        lengths.every((length) => length >= 720 && length < 730),
        String(lengths),
      );
      assert.equal(await page.title(), '2 tasks stopped');
      await alert.getByRole('button', { name: 'Start over' }).click();
      await page.locator('#count').filter({ hasText: '2 tasks running' }).waitFor();
      assert.equal(await alert.isVisible(), false);

      await page.clock.fastForward(10 * MINUTE);
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await alert.getByText('2 tasks stopped').waitFor();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false, 'the news can be closed');
    });

    test('who was there all the time does not lose what the stop took', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, async (page) => {
        await fromNoon(page);
        await page.addInitScript(soundFollowsClock);
      });
      await time(page, 'Read the server logs').click();
      await page.clock.fastForward(10 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await alert.getByText('1 task stopped').waitFor();
      await settled(page);
      await page.clock.fastForward(30 * MINUTE);
      await alert.getByRole('button', { name: 'Continue' }).click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await settled(page);
      await page.click('#stop-all');
      await settled(page);
      const minutes = cattr.history(0).reduce((sum, [, from, to]) => sum + (to - from) / 60, 0);
      assert.ok(minutes > 41.9 && minutes < 42.5, String(minutes));
    });

    test('the check says how many tasks it is about, and that the ones of the phone go on', async (t) => {
      const { signedIn } = await setup(t);
      const { page: phone } = await signedIn(PHONE, fromNoon);
      await time(phone, 'Write the API tests').click();
      await settled(phone);
      const { page } = await signedIn(DESKTOP, fromNoon);
      await time(page, 'Read the server logs').click();
      await time(page, 'Fix the mobile menu').click();
      await settled(page);
      await page.clock.fastForward(60 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText(/2 tasks would have stopped at .* 1 task started elsewhere goes on\.$/).waitFor();
      await alert.getByRole('button', { name: /^Stop at/ }).click();
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
    });

    test('if Cattr refuses to stop the tasks, the app does not say that they stopped', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, async (page) => {
        await fromNoon(page);
        await page.addInitScript(soundFollowsClock);
      });
      await time(page, 'Read the server logs').click();
      await settled(page);
      cattr.trouble = refuseRecords;
      await page.clock.fastForward(10 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Are you there?').waitFor();
      await page.clock.fastForward(2 * MINUTE);
      await page.locator('#notices').getByText('refused to stop').waitFor();
      await page.waitForTimeout(1500);
      assert.equal(await alert.isVisible(), false);
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
    });

    test('what was on its way to the list does not answer the window that shows up', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.clock.fastForward(60 * MINUTE);
      const alert = page.locator('#alert');
      await alert.getByText('Were you working?').waitFor();
      // The first moment of the window goes on for as long as the test needs.
      const actions = alert.locator('.actions');
      await actions.evaluate((element) => {
        element.style.animation = 'none';
        element.getAnimations();
        element.style.animation = '';
        element.getAnimations()[0].pause();
      });
      const stop = alert.getByRole('button', { name: /^Stop at/ });
      const { x, y, width, height } = await stop.boundingBox();
      const click = () => page.mouse.click(x + width / 2, y + height / 2);
      await click();
      for (const key of ['Enter', 'Space']) await page.keyboard.press(key);
      await page.waitForTimeout(1000);
      assert.equal(await alert.isVisible(), true);
      await actions.evaluate((element) => element.getAnimations()[0].finish());
      await click();
      await page.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
    });

    test('if the beeps could not play, it asks', async (t) => {
      const { cattr, signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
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

    test('a computer without sound is told apart from a page that waits for a click', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, (page) => page.addInitScript(withoutSound));
      await time(page, 'Read the server logs').click();
      const notices = page.locator('#notices');
      await notices.getByText('nowhere to play the beeps').waitFor();
      assert.equal(await notices.getByText('Click anywhere').isVisible(), false);
      await notices.locator('section').filter({ hasText: 'nowhere' }).getByRole('button').click();
      await notices.getByText('nowhere to play the beeps').waitFor({ state: 'hidden' });
    });

    test('closed for an hour, it asks when it opens again', async (t) => {
      const { signedIn } = await setup(t);
      let clock; // The same for every window, and it goes on while there is none.
      const { page, open } = await signedIn(DESKTOP, (page) => (clock ??= fromNoon(page)));
      await time(page, 'Read the server logs').click();
      await settled(page);
      await page.close();
      await page.context().clock.fastForward(60 * MINUTE);
      const again = await open();
      await again.locator('#alert').getByText('Were you working?').waitFor();
      await again.getByRole('button', { name: /^Stop at/ }).click();
      await again.locator('#count').filter({ hasText: 'Nothing running' }).waitFor();
    });

    test('with two windows, only one beeps, and the mouse over any of them is enough', async (t) => {
      const { signedIn } = await setup(t);
      const { page, open } = await signedIn(DESKTOP, async (page) => {
        await fromNoon(page);
        await page.addInitScript(soundFollowsClock);
        await page.addInitScript(followTones);
      });
      const other = await open();
      await ready(other);
      await other.click('#count');
      await time(page, 'Read the server logs').click();
      await other.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await page.clock.fastForward(10 * MINUTE); // The clock belongs to both windows.
      const alerts = [page, other].map((window) => window.locator('#alert'));
      await Promise.all(alerts.map((alert) => alert.getByText('Are you there?').waitFor()));
      await page.waitForTimeout(1500);
      const tones = await Promise.all([page, other].map((window) => window.evaluate(() => window.tones())));
      assert.deepEqual(tones.sort(), ['0 begun, 0 ahead', '0 begun, 10 ahead']);
      await moveMouse(other);
      for (const alert of alerts) await alert.waitFor({ state: 'hidden' });
    });

    test('turned off in the settings, it never checks', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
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
      const check = page.getByLabel('Check that I am here');
      assert.equal(await check.isChecked(), false);

      // The minutes always end up as something that the app does.
      await check.check();
      const minutes = page.getByLabel('Minutes without a sign');
      for (const [asked, given] of [
        ['25', '25'],
        ['0', '1'],
        ['999', '240'],
        ['', '240'],
      ]) {
        await minutes.fill(asked);
        await minutes.blur();
        assert.equal(await minutes.inputValue(), given);
      }
    });

    const onlyChromium = { skip: engine !== 'chromium' && 'only Chrome and Edge tell it' };
    test('using any other program is a sign, when the person allows it', onlyChromium, async (t) => {
      const { signedIn } = await setup(t);
      let use;
      const { page } = await signedIn(DESKTOP, async (page) => {
        await fromNoon(page);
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

    test('who blocks the computer use hears what counts as a sign', onlyChromium, async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn();
      await time(page, 'Read the server logs').click();
      const notices = page.locator('#notices');
      await notices.getByRole('button', { name: 'Allow' }).waitFor();
      const whole = await browser.newBrowserCDPSession();
      const session = await page.context().newCDPSession(page);
      const { browserContextId } = (await session.send('Target.getTargetInfo')).targetInfo;
      const permission = { name: 'idle-detection' };
      await whole.send('Browser.setPermission', { permission, setting: 'denied', browserContextId });
      await notices.getByText('Moving the mouse over this window is a sign.').waitFor();
      assert.equal(await notices.getByRole('button', { name: 'Allow' }).isVisible(), false);
    });

    test('the button that plays the beeps begins again if pressed again', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, async (page) => {
        await fromNoon(page);
        await page.addInitScript(soundFollowsClock, 200);
        await page.addInitScript(followTones);
      });
      const tones = () => page.evaluate(() => window.tones());
      await page.click('#open-settings');
      // From here on, the time only goes by when the test says so: a slow computer would play more notes in between.
      await page.clock.pauseAt(await page.evaluate((minute) => Date.now() + minute, MINUTE));
      await page.dblclick('#test-beeps');
      await page.clock.runFor(600);
      assert.equal(await tones(), '0 begun, 10 ahead');
      await page.click('#test-beeps');
      await page.clock.runFor(600);
      // The note that was sounding ends by itself, and none of the others that were waiting plays.
      assert.equal(await tones(), '1 begun, 10 ahead');
    });

    test('every warning plays the same soft note, once more than the one before', async (t) => {
      const { device } = await setup(t);
      const { page } = await device();
      const beeps = await page.evaluate(measureBeeps);
      assert.deepEqual(
        beeps.map(({ at, notes }) => [at, notes.length]),
        [
          [0, 1],
          [60, 2],
          [90, 3],
          [110, 4],
        ],
      );
      const notes = beeps.flatMap((beep) => beep.notes);
      const [first] = notes;
      assert.ok(first.peak > 0.1 && first.peak < 0.25, `soft, and loud enough to be heard: ${first.peak}`);
      for (const { peak, frequency } of notes) {
        assert.ok(Math.abs(peak - first.peak) < 0.15 * first.peak, `never louder: ${peak}`);
        assert.ok(Math.abs(frequency - first.frequency) < 15, `never higher: ${frequency}`);
      }
      for (const [index, { lasts, edge }] of beeps.entries()) {
        assert.ok(
          Math.abs(lasts - (0.5 + 0.26 * index)) < 0.03,
          `then, silence until the next one: ${lasts}`,
        );
        assert.ok(edge < 0.01, `no click when it begins or ends: ${edge}`);
      }
      t.diagnostic(`${Math.round(first.frequency)} Hz, peak ${first.peak.toFixed(3)}`);
    });

    test('a line over the bottom bar shows how long is left, and a sign fills it again', async (t) => {
      const { signedIn } = await setup(t);
      const { page } = await signedIn(DESKTOP, fromNoon);
      const line = page.locator('#wait');
      const left = () => line.locator('i').evaluate((bar) => Number(bar.style.transform.slice(7, -1)));
      const between = (low, high) =>
        page.waitForFunction(
          ([low, high]) => {
            const size = Number(document.querySelector('#wait i').style.transform.slice(7, -1));
            return size > low && size <= high;
          },
          [low, high],
        );
      const stage = (beeps) => page.locator(`html[data-beeps="${beeps}"]`).waitFor();
      const colors = () =>
        page.evaluate(() => [
          getComputedStyle(document.querySelector('#wait i')).backgroundColor,
          getComputedStyle(document.querySelector('#alert')).borderTopColor,
        ]);
      assert.equal(await line.isVisible(), false, 'nothing is running');
      await time(page, 'Read the server logs').click();
      await line.waitFor();
      assert.ok((await left()) > 0.98);
      const [green] = await colors();
      await page.clock.fastForward(5 * MINUTE);
      await between(0.6, 0.63);
      await stage(0);
      await page.clock.fastForward(5 * MINUTE);
      await page.locator('#alert').getByText('Are you there?').waitFor();
      await between(0.23, 0.25);
      await stage(1);
      const [amber, border] = await colors();
      assert.notEqual(amber, green);
      assert.equal(border, amber, 'the countdown has the color of the line');
      await page.clock.fastForward(MINUTE);
      await between(0.1, 0.125);
      await stage(2);
      const [orange] = await colors();
      await page.clock.fastForward(MINUTE / 2);
      await stage(3);
      const [red] = await colors();
      assert.equal(new Set([green, amber, orange, red]).size, 4, 'each stage has its own color');
      await moveMouse(page);
      await page.locator('#alert').waitFor({ state: 'hidden' });
      await between(0.98, 1);
      await stage(0);
      assert.deepEqual(await colors().then(([bar]) => bar), green);
      await time(page, 'Read the server logs').click();
      await line.waitFor({ state: 'hidden' });
    });

    test('there is no line of the wait in a phone, or with the check turned off', async (t) => {
      const { signedIn } = await setup(t);
      const phone = await signedIn(PHONE);
      await time(phone.page, 'Read the server logs').click();
      await phone.page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      const { page } = await signedIn(DESKTOP);
      await page.locator('#count').filter({ hasText: '1 task running' }).waitFor();
      await time(page, 'Fix the mobile menu').click();
      await page.locator('#wait').waitFor();
      assert.equal(await phone.page.locator('#wait').isVisible(), false);
      await page.click('#open-settings');
      await page.getByLabel('Check that I am here').uncheck();
      await page.click('#close-settings');
      await page.locator('#wait').waitFor({ state: 'hidden' });
      await page.click('#open-settings');
      await page.getByLabel('Check that I am here').check();
      await page.click('#close-settings');
      await page.locator('#wait').waitFor();
    });
  });
}

const time = (page, task) => page.locator('#tasks li').filter({ hasText: task }).locator('.time');
/** The texts of some rows, each one in a line. */
const lines = (rows) =>
  rows.map((row) =>
    row
      .split(/\n+/)
      .map((piece) => piece.trim())
      .filter(Boolean)
      .join(' | '),
  );
const color = (locator) => locator.evaluate((element) => getComputedStyle(element).backgroundColor);

/** Waits until the app has read everything. To open it is a sign of the person, and it counts at that moment. */
const ready = (page) => page.locator('main:has(#tasks li) #refresh-all:not(.busy)').waitFor();

async function enter(page, cattr, password = 'secret') {
  await page.fill('[name=server]', cattr.address);
  await page.fill('[name=email]', 'ana@example.org');
  await page.fill('[name=password]', password);
  await page.click('#sign-in .primary');
}

/** Goes to another view. In a tiny window, the switch only has the next one. */
async function go(page, view) {
  const button = page.locator(`#views [value=${view}]`);
  while (!(await button.isVisible())) await page.click('#views button:visible');
  await button.click();
}

async function signIn(page, cattr) {
  await enter(page, cattr);
  await ready(page);
}

/** Other addresses that end up in these ones. The others do not answer. */
const elsewhere = (page, places) =>
  page.route(/^https?:..(?!127)/, async (route) => {
    const { hostname, pathname, search } = new URL(route.request().url());
    if (!places[hostname]) return route.abort();
    await route.fulfill({
      response: await route.fetch({ url: places[hostname] + pathname.slice(1) + search }),
    });
  });

/** The clock of the page goes on from noon, and the test moves it forward without crossing midnight by chance. */
const fromNoon = (page) => page.clock.install({ time: startOfDay(Date.now()) + 12 * 60 * MINUTE });

/** The browser joins the movements of the same frame in one. */
async function moveMouse(page) {
  for (const place of [200, 220, 240]) {
    await page.mouse.move(place, place);
    await page.waitForTimeout(100);
  }
}

/** Accepts the marks and refuses what a stop records. */
const refuseRecords = (path, body) =>
  path === 'time-intervals/create' && !body.mouse_fill ? [403, 'authorization.forbidden'] : undefined;

/** Waits until something in Cattr is as expected. */
async function until(read, expected) {
  for (let count = 0; count < 60 && !isDeepStrictEqual(read(), expected); count += 1) await setTimeout(50);
  assert.deepEqual(read(), expected);
}

/** Waits until every click has reached Cattr. */
const settled = (page) =>
  page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.includes(':outbox.')));

// These functions run inside the page.

/** The texts whose color is too close to the one behind them. 4.5 to 1 is what the accessibility rules ask for. */
function faintTexts() {
  const parts = (color) => color.match(/[\d.]+/g).map(Number);
  const light = (color) => {
    const [r, g, b] = parts(color).map((part) => {
      const value = part / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (element) => {
    const { backgroundColor } = getComputedStyle(element);
    return parts(backgroundColor)[3] === 0 ? behind(element.parentElement) : backgroundColor;
  };
  return [...document.querySelectorAll('body *')]
    .filter((element) => [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim()))
    .filter(
      (element) => element.checkVisibility() && !element.closest(':disabled, .unseen, option, template'),
    )
    .map((element) => {
      const [a, b] = [light(getComputedStyle(element).color), light(behind(element))].sort((x, y) => y - x);
      return [(a + 0.05) / (b + 0.05), element.textContent.trim()];
    })
    .filter(([contrast]) => contrast < 4.5);
}

function withoutMouse() {
  const original = window.matchMedia.bind(window);
  window.matchMedia = (query) => (query.includes('any-hover') ? { matches: false } : original(query));
}

/** A sound card whose time follows the clock of the page, which the test moves forward. Some systems have none. */
function soundFollowsClock(delay = 0) {
  const start = Date.now();
  const ready = () => new Promise((resolve) => (delay ? setTimeout(resolve, delay) : resolve()));
  Object.defineProperties(AudioContext.prototype, {
    state: { get: () => 'running' },
    currentTime: { get: () => (Date.now() - start) / 1000 },
    resume: { value: ready },
    suspend: { value: ready },
  });
}

/** What a browser does when the person blocks the cookies and the data of the sites. */
function withoutMemory() {
  Object.defineProperty(window, 'localStorage', {
    get() {
      throw new DOMException('Access is denied', 'SecurityError');
    },
  });
}

/** What Firefox does in a computer with nowhere to play: the sound never starts. */
function withoutSound() {
  AudioContext.prototype.resume = () => new Promise(() => {});
}

/**
 * Follows the notes that the app puts in the sound card. `tones()` tells how many had begun and how many were still
 * ahead when the app last touched the sound. A window that gives way to another cancels its own before the first.
 */
function followTones() {
  const tones = [];
  let touched = 0;
  window.OscillatorNode = class extends OscillatorNode {
    start(when) {
      super.start(when);
      tones.push(this);
      this.from = when;
      touched = this.context.currentTime;
    }

    stop(when) {
      super.stop(when);
      if (when !== undefined) return;
      this.cancelled = true;
      touched = this.context.currentTime;
    }
  };
  window.tones = () => {
    const left = tones.filter(({ cancelled }) => !cancelled);
    const ahead = left.filter(({ from }) => from > touched).length;
    return `${left.length - ahead} begun, ${ahead} ahead`;
  };
}

/** Plays the warnings into a recording and tells of each one: its notes, the silence after it and any click. */
async function measureBeeps() {
  const { BEEPS, schedule } = await import('/beeper.js');
  const rate = 8000;
  const context = new OfflineAudioContext(1, 115 * rate, rate);
  schedule(context, 0);
  const sound = (await context.startRendering()).getChannelData(0);
  const part = (from, to) => sound.slice(Math.round(from * rate), Math.round(to * rate));
  const peak = (samples) => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const loudest = peak(sound);
  return BEEPS.map(({ at }, index) => {
    const until = BEEPS[index + 1]?.at ?? 115;
    // A note begins where the sound, in pieces of 20 ms, goes from less than half to most of its strength.
    const pieces = Array.from({ length: Math.min(until - at, 5) * 50 }, (_, piece) =>
      peak(part(at + piece / 50, at + (piece + 1) / 50)),
    );
    const begins = pieces.flatMap((level, piece) =>
      level > 0.75 * loudest && (pieces[piece - 1] ?? 0) < 0.5 * loudest ? [at + piece / 50] : [],
    );
    const notes = begins.map((from) => {
      const start = part(from, from + 0.1);
      let crossings = 0;
      for (let i = 1; i < start.length; i += 1) if (start[i - 1] < 0 && start[i] >= 0) crossings += 1;
      return { peak: peak(start), frequency: (crossings * rate) / start.length };
    });
    // A sound that begins or ends away from zero is heard as a click.
    const heard = [...part(at, until)].map(Math.abs).map((level) => level > 1e-6);
    const [begin, end] = [heard.indexOf(true), heard.lastIndexOf(true)];
    const edge = Math.max(Math.abs(sound[at * rate + begin]), Math.abs(sound[at * rate + end]));
    return { at, notes, edge, lasts: (end - begin) / rate };
  });
}
