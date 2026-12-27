(function (r) {
  var t;
  try {
    t = localStorage.getItem('hayag-theme');
  } catch (e) {}
  var d = t === 'dark' || (t !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  r.dataset.theme = d ? 'dark' : 'light';
  r.dataset.themeChoice = t || 'system';
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) r.classList.add('motion');
})(document.documentElement);
