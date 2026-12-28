// Loaded before the page is drawn, so dark mode doesn't flash white
const device = matchMedia('(prefers-color-scheme: dark)');

function showTheme() {
  const root = document.documentElement;
  root.dataset.theme = localStorage.getItem('theme') ?? (device.matches ? 'dark' : 'light');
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
