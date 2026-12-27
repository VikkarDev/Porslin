// Loaded before the page is drawn, so dark mode doesn't flash white
const device = matchMedia('(prefers-color-scheme: dark)');

function showTheme() {
  const root = document.documentElement;
  root.dataset.theme = localStorage.getItem('theme') ?? (device.matches ? 'dark' : 'light');
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--page');
  const toggle = document.getElementById('dark');
  if (toggle) toggle.checked = root.dataset.theme === 'dark';
}

// Follows the device again when both are the same
function setDark(dark) {
  if (dark === device.matches) localStorage.removeItem('theme');
  else localStorage.setItem('theme', dark ? 'dark' : 'light');
  showTheme();
}

device.addEventListener('change', showTheme);
showTheme();
