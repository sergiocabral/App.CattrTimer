import { $, language, text } from './dom.js';

const compare = new Intl.Collator(language, { numeric: true, sensitivity: 'base' }).compare;

/** The form of a new task, in a project that already exists in Cattr. `done` receives its id and what to do next. */
export function newTaskForm({ tracker, store, done }) {
  const dialog = $('#new-task');
  const form = $('form', dialog);
  const { task: name, project, description } = form.elements;
  const say = (message) => ($('.error', form).textContent = message);

  function explain(error) {
    if (error.kind === 'offline') return text.notCreated;
    return error.code === 'authorization.forbidden' ? text.mayNotCreate : error.reason;
  }

  function showProjects(projects, empty) {
    const chosen = project.value || String(store.get('project') ?? '');
    const options = projects
      .toSorted((a, b) => compare(a.name, b.name))
      .map(({ id, name }) => new Option(name, id));
    if (options.length !== 1) options.unshift(new Option(options.length ? text.chooseProject : empty, ''));
    project.replaceChildren(...options);
    project.value = options.some(({ value }) => value === chosen) ? chosen : options[0].value;
  }

  async function open(words = '') {
    say('');
    if (words) name.value = words;
    showProjects(tracker.projects, text.loadingProjects);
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
      const id = await tracker.create(task);
      store.set('project', task.projectId);
      form.reset();
      dialog.close();
      done(id, start);
    } catch (error) {
      say(explain(error));
    } finally {
      for (const control of controls) control.disabled = false;
    }
  };

  $('.close', dialog).onclick = () => dialog.close();

  return { open };
}
