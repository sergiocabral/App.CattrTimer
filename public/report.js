import { notesBetween, readable } from './description.js';
import { MINUTE, SECOND, dayOf } from './time.js';

/** How many pieces a person tells apart in the chart. The smaller ones go together in the last. */
const PIECES = 8;

const sum = (parts) => parts.reduce((total, { minutes }) => total + minutes, 0);

const byTime = (a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name);

/** Whether two tasks had the same time, for a minute at least: to change from one to the other takes some seconds. */
function runTogether(pieces) {
  const sorted = pieces.toSorted((a, b) => a.from - b.from);
  return sorted.some((one, index) => {
    for (let next = index + 1; sorted[next]?.from <= one.to - MINUTE; next += 1) {
      const other = sorted[next];
      if (other.taskId !== one.taskId && Math.min(one.to, other.to) - other.from >= MINUTE) return true;
    }
    return false;
  });
}

/**
 * The time between two moments by project and by task, the longest first, from the `records` and the `tasks` that they
 * are about. Each task has whole minutes and the totals add them, so the sums of who reads are right. `projectIds`
 * leaves only some projects. `together` tells that some tasks ran at the same time.
 */
export function addUp({ from, to, records, tasks }, projectIds) {
  const known = new Map(tasks.map((task) => [task.id, task]));
  const pieces = records
    .map(({ taskId, ...piece }) => ({
      taskId,
      from: Math.max(piece.from, from),
      to: Math.min(piece.to, to),
    }))
    // The mark of a running task is a record of one second.
    .filter((piece) => piece.to - piece.from > SECOND)
    .filter(({ taskId }) => !projectIds || projectIds.includes(known.get(taskId)?.projectId));
  const times = new Map();
  for (const piece of pieces) {
    times.set(piece.taskId, (times.get(piece.taskId) ?? 0) + piece.to - piece.from);
  }
  const projects = new Map();
  for (const [id, time] of times) {
    const minutes = Math.round(time / MINUTE);
    if (!minutes) continue;
    const { name = `#${id}`, project = '', projectId = 0, description = '' } = known.get(id) ?? {};
    const notes = notesBetween(readable(description), dayOf(from), dayOf(to - 1));
    if (!projects.has(projectId)) projects.set(projectId, { id: projectId, name: project, tasks: [] });
    projects.get(projectId).tasks.push({ id, name, minutes, notes });
  }
  const all = [...projects.values()].map((project) => ({
    ...project,
    tasks: project.tasks.sort(byTime),
    minutes: sum(project.tasks),
  }));
  return { projects: all.sort(byTime), minutes: sum(all), together: runTogether(pieces) };
}

/** The part of each one in the whole, in percentages that add up to 100: who loses more with the cut gets the rest. */
function shares(parts) {
  const total = sum(parts);
  const exact = parts.map(({ minutes }) => (100 * minutes) / total);
  const whole = exact.map(Math.floor);
  const missing = 100 - whole.reduce((all, one) => all + one, 0);
  const order = [...exact.keys()].sort((a, b) => exact[b] - whole[b] - (exact[a] - whole[a]));
  for (const index of order.slice(0, missing)) whole[index] += 1;
  return whole;
}

/**
 * What the chart compares: the projects or, if there is only one, its tasks. The smaller ones go together in the last
 * piece, without a name, and `rest` is how many they are. Each piece has its `percent`.
 */
export function piecesOf(projects) {
  const all = projects.length === 1 ? projects[0].tasks : projects;
  const small = all.length > PIECES ? all.slice(PIECES - 1) : [];
  const parts = small.length ? [...all.slice(0, PIECES - 1), { minutes: sum(small) }] : all;
  const percents = shares(parts);
  const pieces = parts.map(({ id, name, minutes }, index) => ({
    id,
    name,
    minutes,
    percent: percents[index],
  }));
  return { pieces, rest: small.length };
}
