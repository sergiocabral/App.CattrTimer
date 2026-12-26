/**
 * The theme that the person chose, or the one of the system. The page waits for this file, which is not a module, so
 * that it never shows up in one theme and then changes to the other.
 */
const systemIsDark = matchMedia('(prefers-color-scheme: dark)');

function paint() {
  let choice;
  try {
    choice = JSON.parse(localStorage.getItem('cattr-timer:theme'));
  } catch {
    // Without its memory the app does not even start.
    addEventListener('DOMContentLoaded', () => (document.querySelector('#no-memory').hidden = false));
  }
  const theme = choice ?? (systemIsDark.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#151a21' : '#ffffff';
}

paint();
systemIsDark.addEventListener('change', paint);
addEventListener('storage', paint); // The other windows follow.
