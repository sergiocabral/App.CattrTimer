import { inFormatOf, isRich, readable } from './description.js';
import { $, refusal, text } from './dom.js';
import { projectOptions } from './filter.js';

/**
 * The form of a task: a new one, in a project that already exists in Cattr and that the `filter` shows, or one to
 * change. `done` receives the id of the new one, whether to start it and whether it is a closed one that opened
 * again. `changed` receives the task as it became.
 */
export function newTaskForm({ tracker, store, filter, done, changed }) {
  const dialog = $('#new-task');
  const form = $('form', dialog);
  const { task: name, project, description } = form.elements;
  const say = (message) => ($('.error', form).textContent = message);
  const warning = $('#task-format');
  /** The task that the form changes, as Cattr has it, and what was being written for a new one. */
  let editing;
  let draft;

  function explain(error) {
    if (error.kind !== 'refused') return editing ? text.notSaved : text.notCreated;
    return !editing && error.code === 'authorization.forbidden' ? text.mayNotCreate : refusal(error);
  }

  /** The description may have a note for each day, and all of it has to be at hand. */
  const fit = () => (description.rows = Math.min(Math.max(2, description.value.split('\n').length), 12));

  function dress() {
    $('h2', dialog).textContent = editing ? text.editTask : text.newTask;
    for (const button of form.querySelectorAll('.actions button')) {
      button.hidden = (button.value === 'save') !== Boolean(editing);
    }
    description.disabled = false;
    description.placeholder = '';
    warning.hidden = true;
    fit();
  }

  function showProjects(projects, empty, own = project.value || usual()) {
    const options = projectOptions(projects, tracker.groups);
    if (projects.length !== 1) options.unshift(new Option(projects.length ? text.chooseProject : empty, ''));
    project.replaceChildren(...options);
    project.value = projects.some(({ id }) => id === Number(own)) ? own : project.options[0].value;
  }

  /** The project that was chosen before, if it is among the ones that the person is looking at. */
  function usual() {
    const { projectIds } = filter;
    const before = [Number(project.value), store.get('project')].filter(Boolean);
    if (!projectIds) return before[0] ?? '';
    return before.find((id) => projectIds.includes(id)) ?? (projectIds.length === 1 ? projectIds[0] : '');
  }

  /** What was being written for a new task comes back when the change of another one ends. */
  function finish() {
    if (!editing) return;
    editing = undefined;
    form.reset();
    dress();
    [name.value, , description.value] = draft;
  }

  /** Changes the name, the project and the description of a task. The rest of it stays as it is in Cattr. */
  async function edit(task) {
    finish();
    draft = [name.value, project.value, description.value];
    editing = { ...task };
    say('');
    dress();
    const own = { id: task.projectId, name: task.project };
    const projects = () =>
      tracker.projects.some(({ id }) => id === own.id) ? tracker.projects : [own, ...tracker.projects];
    name.value = task.name;
    showProjects(projects(), '', own.id);
    description.value = '';
    description.disabled = true;
    description.placeholder = text.loading;
    dialog.showModal();
    name.focus();
    tracker.loadProjects().then(
      () => editing?.id === task.id && showProjects(projects(), '', project.value),
      () => {},
    );
    try {
      const now = await tracker.describe(task.id);
      if (editing?.id !== task.id) return;
      editing.stored = now.description;
      editing.description = readable(now.description);
      description.value = editing.description;
      description.disabled = false;
      description.placeholder = '';
      warning.hidden = !isRich(now.description);
      fit();
    } catch (error) {
      if (editing?.id === task.id) say(error.kind === 'refused' ? explain(error) : text.notRead);
    }
  }

  async function save(task) {
    const change = {};
    if (task.name !== editing.name) change.name = task.name;
    if (task.projectId !== editing.projectId)
      Object.assign(change, { projectId: task.projectId, project: task.project });
    if (!description.disabled && task.description !== editing.description) {
      if (!task.description) {
        say(text.emptyDescription);
        return description.focus();
      }
      change.description = inFormatOf(editing.stored, task.description);
    }
    const mine = editing;
    const now = Object.keys(change).length ? await tracker.edit(mine, change) : mine;
    if (editing === mine) dialog.close(); // And not another one, which the person opened meanwhile.
    changed(now);
  }

  async function open(words = '') {
    finish();
    say('');
    dress();
    if (words) name.value = words;
    showProjects(tracker.projects, text.loadingProjects, usual());
    dialog.showModal();
    (name.value && !project.value ? project : name).focus();
    try {
      const projects = await tracker.loadProjects();
      showProjects(projects, text.chooseProject);
      if (!projects.length) say(text.noProjects);
    } catch (error) {
      if (!tracker.projects.length) say(explain(error));
    }
  }

  form.onsubmit = async (event) => {
    event.preventDefault();
    const task = {
      name: name.value.trim(),
      projectId: Number(project.value),
      project: project.selectedOptions[0].text,
      description: description.value.trim(),
    };
    if (!task.name) return name.focus();
    const start = event.submitter?.value === 'start';
    const controls = form.querySelectorAll('.actions button');
    for (const control of controls) control.disabled = true;
    say('');
    try {
      if (editing) return await save(task);
      const { id, reused } = await tracker.create(task);
      store.set('project', task.projectId);
      form.reset();
      dialog.close();
      done(id, start, reused);
    } catch (error) {
      say(explain(error));
    } finally {
      for (const control of controls) control.disabled = false;
    }
  };

  $('.close', dialog).onclick = () => dialog.close();
  // The browser tells it a moment later, and the window may be there again for another task.
  dialog.addEventListener('close', () => dialog.open || finish());

  return { open, edit };
}
