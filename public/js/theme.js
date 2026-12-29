// Loaded before the page is drawn, so dark mode doesn't flash white
const device = matchMedia('(prefers-color-scheme: dark)');

function showTheme() {
  const root = document.documentElement;
  const chosen = localStorage.getItem('theme');
  root.dataset.theme = ['light', 'dark'].includes(chosen) ? chosen : device.matches ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--page');
}

// Without a theme it follows the device
function setTheme(theme) {
  if (theme) localStorage.setItem('theme', theme);
  else localStorage.removeItem('theme');
  showTheme();
}

device.addEventListener('change', showTheme);
showTheme();
