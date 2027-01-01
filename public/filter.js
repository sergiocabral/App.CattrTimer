import { $, compare, text } from './dom.js';

/** What tells the value of a group from the one of a project. */
const GROUP = 'group-';

/** The ids of a group and of the ones inside it. Cattr gives each group after the one that it is in. */
function family(groups, id) {
  const ids = new Set([id]);
  for (const group of groups) if (ids.has(group.parent)) ids.add(group.id);
  return ids;
}

function part(label, options) {
  const element = document.createElement('optgroup');
  element.label = label;
  element.append(...options);
  return element;
}

/**
 * The projects as the options of a list, each one under the name of its group. A group inside another one has the two
 * names. With `whole`, the first option of a group is everything in it.
 */
export function projectOptions(projects, groups, { whole = false } = {}) {
  const sorted = projects.toSorted((a, b) => compare(a.name, b.name));
  const options = (some) => some.map(({ id, name }) => new Option(name, id));
  const names = new Map();
  for (const { id, name, parent } of groups) {
    names.set(id, names.has(parent) ? `${names.get(parent)} › ${name}` : name);
  }
  const parts = groups
    .toSorted((a, b) => compare(names.get(a.id), names.get(b.id)))
    .map(({ id, name }) => {
      const inside = family(groups, id);
      const all = whole && sorted.some(({ group }) => inside.has(group));
      const own = options(sorted.filter(({ group }) => group === id));
      return part(names.get(id), [...(all ? [new Option(text.wholeGroup(name), GROUP + id)] : []), ...own]);
    })
    .filter((element) => element.children.length);
  const alone = options(sorted.filter(({ group }) => !names.has(group)));
  return parts.length && alone.length ? [...parts, part(text.noGroup, alone)] : [...parts, ...alone];
}

/**
 * The choice of what to see: everything, one project or one group with all that is inside it. It is the same in every
 * view. `change` shows what was chosen.
 */
export function projectFilter({ tracker, store, closed, change }) {
  const select = $('#task-filter');
  let shown;

  /** `{ id, name }` of a project or, with `group`, of a group. Nothing means everything. */
  const chosen = () => store.get('task-filter');

  /** The projects that the person can create tasks in, and the ones of the tasks that they already have. */
  function known(choice) {
    const projects = new Map();
    for (const { projectId: id, project: name } of [...tracker.tasks, ...tracker.others, ...closed.tasks]) {
      if (id) projects.set(id, { id, name });
    }
    if (choice && !choice.group) projects.set(choice.id, { id: choice.id, name: choice.name });
    for (const project of tracker.projects) projects.set(project.id, project);
    return [...projects.values()];
  }

  function choose(choice) {
    store.set('task-filter', choice);
    change();
  }

  select.onchange = () => {
    const { value } = select;
    if (!value) return choose(undefined);
    const group = value.startsWith(GROUP);
    const id = Number(value.replace(GROUP, ''));
    const { name } = (group ? tracker.groups : known(chosen())).find((one) => one.id === id);
    choose({ id, name, ...(group && { group }) });
  };

  return {
    /** The ids of the projects to show, or nothing if it is all of them. */
    get projectIds() {
      const choice = chosen();
      if (!choice?.group) return choice && [choice.id];
      const inside = family(tracker.groups, choice.id);
      return tracker.projects.filter(({ group }) => inside.has(group)).map(({ id }) => id);
    },

    /** What was chosen, if it is not everything. */
    get name() {
      return chosen()?.name;
    },

    clear: () => choose(undefined),

    show() {
      const choice = chosen();
      const projects = known(choice);
      const signature = JSON.stringify([projects, tracker.groups, choice]);
      if (shown === signature) return;
      shown = signature;
      const options = projectOptions(projects, tracker.groups, { whole: true });
      const value = choice ? `${choice.group ? GROUP : ''}${choice.id}` : '';
      select.replaceChildren(new Option(text.allProjects, ''), ...options);
      select.value = value;
      if (select.value !== value) {
        // A group that left the panel. The choice stays in sight until the person changes it.
        select.add(new Option(text.wholeGroup(choice.name), value));
        select.value = value;
      }
      select.parentElement.classList.toggle('chosen', Boolean(choice));
    },
  };
}
