// Loaded before the page is drawn, so nothing flashes
const device = matchMedia('(prefers-color-scheme: dark)');

// Older versions only kept the theme
const lookNow = () => JSON.parse(localStorage.getItem('look')) ?? { theme: localStorage.getItem('theme') };

function showLook() {
  const root = document.documentElement;
  const { theme, colour = '', size = '', recipes = '' } = lookNow();
  const isDark = theme === 'dark' || (theme !== 'light' && device.matches);
  Object.assign(root.dataset, { theme: isDark ? 'dark' : 'light', colour, size, recipes });
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--page');
}

function setLook(look) {
  localStorage.removeItem('look');
  if (look) {
    localStorage.setItem('look', JSON.stringify(look));
    localStorage.removeItem('theme');
  }
  showLook();
}

device.addEventListener('change', showLook);
showLook();
