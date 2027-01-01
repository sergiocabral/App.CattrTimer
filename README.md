# App.CattrTimer

A web timer for [Cattr](https://cattr.app) that runs several tasks at the same time. It opens in the browser of the computer and of the phone, talks directly to any Cattr server and keeps nothing of its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/screenshot-dark.png">
  <img src="./docs/screenshot.png" width="440" alt="A list of tasks with two of them running in green, and a button that stops them all">
</picture>

## Quick start

You need Git, Node.js 22 or later and a Cattr 4.1 or later. There is nothing to install or build.

```sh
git clone https://github.com/sergiocabral/App.CattrTimer.git
cd App.CattrTimer
npm start
```

Open [http://localhost:3000](http://localhost:3000) and sign in with the address, the e-mail and the password of your Cattr panel.

- Click on the time of a task to start it, and again to stop it. The others go on.
- The button at the bottom stops them all, and for 20 seconds one click starts them again.
- The tabs show all the tasks, the recent ones or only what is running. The recent ones are the last five open tasks that you used and everything from the last 24 hours. The search looks in all of them.
- The filter leaves one project, or a group of projects with all that is inside it, and goes with you from one view to the other. What is running stays in sight anyway.
- The switch at the top goes from the timer to the tasks, where you close, reopen, edit and create them, and to the report of your hours. `Esc` goes back to the timer.
- The star keeps a task at the top of the list. The others come by project and by name.
- Beside the star, one button writes a note in the task and the other adds time that nobody counted.
- The button with the arrow opens the app in a small window. Chrome and Edge can also install it.
- The settings have a light and a dark theme, and English and Portuguese.
- What you do in one device shows up in the others within 10 seconds.

With the keyboard, type to search, go through the tasks with the arrows and press Enter to start or stop one.

| Variable    | What it sets                                                   |
| ----------- | -------------------------------------------------------------- |
| `PORT`      | The port of the app. Without it, 3000.                         |
| `CATTR_URL` | The Cattr address that the sign-in suggests. Without it, none. |

```sh
PORT=8080 CATTR_URL=https://cattr.example.org npm start
```

In PowerShell:

```powershell
$env:PORT = 8080; $env:CATTR_URL = 'https://cattr.example.org'; npm start
```

## Several tasks at the same time

Cattr accepts one record at a time for each person. On such a server the app says so and runs one task at a time: starting one stops the other. It finds this out by itself.

To run several, whoever manages the server has to change one validation rule. In Cattr 4.5 it is `app/Rules/TimeIntervalDoesNotExist.php`, inside `/opt/cattr/app` in the official Docker image. It refuses a record if the person already has another one at that time.

1. Make the search of the rule also compare the task, so that a record only conflicts with records of the same task. The class receives the request, with its `task_id`, if it implements the `DataAwareRule` interface of Laravel.
2. Put your version of the file in the place of the original one and restart Cattr.
3. Review the change at every update of Cattr.

**From then on, never run `php artisan cattr:intervals:dedupe`.** It deletes the records of a person that have the same start and the same end, even if they belong to different tasks.

## Notes and time by hand

**A note** says what you did. It goes to the end of the description of the task, with the day, as in `- 2027-01-31: Creating the containers`. Enter saves it. The window shows what is already there, and the pencil in the view of the tasks changes all of it.

**To add time**, say the day, the start and the end. The buttons move the end by some minutes, and without a start they go back from now. Before you save, the window shows what goes in, and it never goes over other records:

- What the task already has there stays as it is. Only the free time goes in, in as many parts as it takes.
- If another task has time there, the window tells which one and asks whether to count in both or only the free time. On a server that runs one task at a time, only the free time goes in.

For 20 seconds one click takes out the note or the time. After that, correct the description with the pencil, and the time in the Cattr panel, which shows the one added by hand in another color.

Cattr only lets who manages the project write in its tasks. It lets administrators add time by hand, and the users with the option “Manual Time”.

## Looking after the tasks

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/tasks-dark.png">
  <img src="./docs/tasks.png" width="440" alt="The view of the tasks: the tabs Open and Closed, a filter by project, and a pencil and a button Close in each task">
</picture>

The view of the tasks has the open ones, by project and by name, and the closed ones, the last one to change first. The search looks in the two kinds at once.

- **Close** takes a task out of the timer. If it is running, it stops and its time is recorded. For 20 seconds one click undoes it.
- **Reopen** brings a closed task back, and one click starts it.
- The pencil changes the name, the project and the description. The priority, the due date and the people of the task stay as they are in Cattr. The form has no bold, colors or links: changing a description that has them takes them out, and the form warns you. A note leaves them there.
- **New task** creates one in a project that already exists, the one of the filter if there is one. It is open and belongs to you, and Cattr decides in which projects you may do it. In the timer, writing a name in the search and pressing Enter does the same.

The app does not repeat a task. If you already have one with the same name in the project, it uses that one, and reopens it if it is closed. A search of the timer that finds no open task shows the closed ones with those words.

Cattr only lets who manages the project, or the whole server, close and edit its tasks. For the others the buttons say so. To create a project, or to delete or share a task, use the Cattr panel: there, deleting a task deletes its time too.

## The report of your hours

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/report-dark.png">
  <img src="./docs/report.png" width="440" alt="The report of a month: a chart with the hours of each project, and under it each task with its hours and its notes">
</picture>

The third view adds up your hours today, in this month, in the last one or between the days that you choose, for you to send to who has to see them. The chart compares the projects or, with only one project, its tasks. Under it there is each task, closed or not, with its time and its description. The filter leaves one project or one group.

- The minutes are rounded in each task, and the totals add up what is there.
- What is running counts until the last reading, and the report tells until when it goes.
- A note with a day is only in the reports that have that day. The rest of the description is always there.
- Each task counts its own time. If some of them ran at the same time, the report says it, because then a day may have more than 24 hours.
- The remark is a text of yours that goes in the report, such as who worked in these hours. The browser keeps it for the next ones.

To send it, take a picture of the whole page, which scrolls with nothing over it. The button prints it or saves it as a PDF, and only the report goes there.

## How it works

- **Starting** a task stores a mark in Cattr: a record of one second, right before the click, with 100% of mouse and keyboard and no overall activity. A task with a mark is running. That is how your devices see each other without another server between them.
- **Stopping** stores a record with the whole time and deletes the mark. A run that crosses midnight becomes one record per day, because Cattr only counts in a day the records that fit in it.
- **Without connection**, each click keeps its time and goes when Cattr answers again.
- **To know what the server accepts**, the app sends a record of a task that does not exist, which Cattr always refuses, and reads the reasons. Nothing is stored.

## Are you there?

On a computer, the app checks that you did not leave the tasks running. After 10 minutes without a sign it plays a soft note, and plays it again after 1 minute, 30 seconds and 20 seconds: twice, three and four times in a row, never louder. Ten seconds after the last warning, the tasks stop with the time up to that moment. When you return, one click starts them again, from then on or without losing the time in between.

A thin line over the bottom bar shows how long is left. It shrinks as the time goes by and every sign fills it again. Its last quarter is the two minutes of the warnings, when it turns amber, orange and red.

- Moving the mouse over the window, clicking, scrolling or typing in it is a sign, and cancels the beeps.
- In Chrome and Edge, with your permission, using any other program is a sign too. The browser only offers this on `localhost` and on pages with https.
- Each browser only looks after the tasks that were started in it.
- If the beeps could not play, because the computer was asleep or the app was closed, nothing stops by itself. When you return, the app asks whether to stop at that time or to keep counting. If you leave again without an answer, it only asks about the last time.

The settings change the minutes, play the beeps and turn the check off. Then the tasks only stop when you stop them. Phones do not have the check, because they suspend the page when the screen goes off.

## What it keeps

| What                                                          | Where                                                           |
| ------------------------------------------------------------- | --------------------------------------------------------------- |
| Server address, e-mail, settings and the remark of the report | In your browser                                                 |
| Access to Cattr, received at the sign-in                      | In your browser, until you sign out                             |
| A copy of your tasks and of recent hours                      | In your browser, until you sign out                             |
| Clicks that Cattr has not received yet                        | In your browser, until it does                                  |
| Password                                                      | In the password manager of the browser, if you accept its offer |
| Running tasks and records                                     | In Cattr                                                        |
| Anything on the server that runs this app                     | Nothing. It only delivers the pages.                            |

## Limits

1. While a task runs, the Cattr panel only shows the second of the mark. Whoever deletes the mark there cancels the run. The next time the app reads Cattr, up to a day later, it tells you and offers to count since the start again.
2. Closing the app or signing out does not stop the tasks.
3. Browsers may suspend a page that stays hidden for long, and then the beeps do not play. Prefer the small window or the installed app.
4. Browsers only let a page make sounds after a click in it. Starting a task is enough.
5. A task started in the official desktop app does not show as running here. Its time shows up after that app sends it. If the server accepts one record at a time, use only one of the two apps at a time: Cattr refuses what the other one sends about the same moment.
6. A page with https only talks to a Cattr with https. A page from `localhost` talks to any.
7. If your Cattr is in a local network or behind a VPN and the page is not, the browser may ask for your permission to reach it.
8. Each click is worth the time of the device where you gave it. Keep their clocks right.
9. After changing the time zone of the company in the panel, restart Cattr. Until then it answers with the wrong times, and the app does not start tasks.
10. The page needs its server to open. Once open, it goes on without it.
11. To correct a record, use the Cattr panel. Here you can only add time, and undo it right after.

## Serving other people

The app listens on every network interface, and the same address serves any number of people, each one with their own Cattr. Put a proxy with https in front of it: without https, browsers do not install the app nor tell when other programs are in use. Each person's browser has to reach Cattr by itself. Give the app an address of its own: any other page of the same address can read what it keeps in the browser.

## Development

```sh
npm install
npm run verify
npx playwright install
npm run test:browser
```

`verify` checks the format and runs the tests against a small Cattr that lives in memory. `test:browser` runs the whole app in Chromium, Firefox and, outside Windows, WebKit. The code of the browser is in `public/`, without dependencies or build step, and `src/` delivers it.

To check that the small Cattr behaves like a real one, run the contract tests against a server made for tests, with a user who has two open tasks. With a user who manages the project they also close, reopen and edit tasks. They remove the records that they create, and the tasks that they create stay, closed when they can be.

```sh
CATTR_TEST_SERVER=http://localhost:8080 CATTR_TEST_EMAIL=ana@example.org CATTR_TEST_PASSWORD=secret node --test test/contract.test.js
```

Tested with Cattr 4.1.0, 4.4.1 and 4.5.0, on MariaDB, MySQL and Percona. This project is not affiliated with Cattr.

[MIT License](./LICENSE)
