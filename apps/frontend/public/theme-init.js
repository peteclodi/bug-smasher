(() => {
  try {
    const mode = typeof localStorage !== 'undefined' ? localStorage.getItem('bs_theme_mode') : null;
    const prefersDark =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : true;
    const isDark = mode === 'dark' ? true : mode === 'light' ? false : prefersDark;
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute(
        'content',
        mode === 'light' ? 'light' : mode === 'dark' ? 'dark' : 'light dark',
      );
    }
  } catch {
    // Ignore storage/DOM access errors before Angular bootstraps.
  }
})();
