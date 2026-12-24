// Run before the stylesheet so returning visitors see the saved theme at first paint.
(() => {
  const key = 'fuego-theme';
  const system = matchMedia('(prefers-color-scheme: light)');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let fadeTimer;
  const themeColor = document.querySelector('meta[name="theme-color"]');
  let preference;
  let button;

  function apply(value) {
    preference = value === 'light' || value === 'dark' ? value : null;
    const theme = preference || (system.matches ? 'light' : 'dark');
    document.documentElement.dataset.theme = theme;
    themeColor.content = theme === 'light' ? '#faf9f6' : '#0a0a0b';
    if (button) {
      button.setAttribute('aria-pressed', theme === 'light');
      button.title = theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
    }
  }

  try {
    preference = localStorage.getItem(key);
  } catch {
    // Storage may be unavailable in private browsing.
  }
  apply(preference);
  system.addEventListener('change', () => apply(preference));
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
  document.addEventListener('DOMContentLoaded', () => {
    button = document.getElementById('theme');
    apply(preference);
    button.hidden = false;
    button.addEventListener('click', () => {
      const toggle = () => {
        apply(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
        try {
          localStorage.setItem(key, preference);
        } catch {
          // Keep the choice for this page even if it cannot be saved.
        }
      };
      if (reducedMotion.matches) return toggle();
      if (document.startViewTransition) {
        document.startViewTransition(toggle);
      } else {
        const root = document.documentElement;
        root.classList.add('theme-change');
        clearTimeout(fadeTimer);
        toggle();
        fadeTimer = setTimeout(() => root.classList.remove('theme-change'), 450);
      }
    });
  });
})();
