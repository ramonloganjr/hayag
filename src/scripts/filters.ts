/**
 * Live results. A filter form and its pages work as ordinary links. When this
 * script runs, results are swapped in place and focus and scroll stay put.
 */
const REGION = '[data-results]';
let request: AbortController | null = null;

const announce = (() => {
  const p = document.createElement('p');
  p.className = 'sr-only';
  p.setAttribute('role', 'status');
  document.body.append(p);
  return (text: string) => (p.textContent = text);
})();

async function load(url: string, push: boolean) {
  const here = document.querySelector<HTMLElement>(REGION);
  if (!here) return void (location.href = url);
  request?.abort();
  request = new AbortController();
  here.classList.add('is-loading');
  here.setAttribute('aria-busy', 'true');
  try {
    const res = await fetch(url, { signal: request.signal, headers: { accept: 'text/html' } });
    const next = new DOMParser().parseFromString(await res.text(), 'text/html');
    const fresh = next.querySelector<HTMLElement>(REGION);
    if (!res.ok || !fresh) return void (location.href = url);
    const swap = () => {
      here.replaceChildren(...fresh.childNodes);
      const clear = next.querySelector('[data-filters] a.btn-quiet');
      const bar = document.querySelector('[data-filters] button[type=submit]')?.parentElement;
      bar?.querySelector('a.btn-quiet')?.remove();
      if (clear && bar) bar.append(clear);
    };
    const { animateSwap } = await import('./swap.ts');
    await animateSwap(here, swap);
    document.title = next.title;
    if (push) history.pushState({ live: true }, '', url);
    announce(
      here.dataset['count']
        ? ''
        : (fresh.querySelector('[data-count-line]')?.textContent?.trim() ?? here.querySelector('[data-count-line]')?.textContent?.trim() ?? 'Results updated'),
    );
  } catch (e) {
    if (!(e instanceof DOMException && e.name === 'AbortError')) location.href = url;
  } finally {
    here.classList.remove('is-loading');
    here.removeAttribute('aria-busy');
  }
}

const form = document.querySelector<HTMLFormElement>('[data-filters]');
if (form && document.querySelector(REGION)) {
  const go = () => {
    const q = new URLSearchParams();
    for (const [k, v] of new FormData(form)) if (typeof v === 'string' && v.trim()) q.set(k, v.trim());
    const s = q.toString();
    void load(`${form.action.split('?')[0]}${s ? `?${s}` : ''}`, true);
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    go();
  });
  form.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).matches('select, input[type=checkbox], input[type=radio]')) go();
  });
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('[data-pages] a, a[data-live]');
    if (!a) return;
    e.preventDefault();
    void load(a.href, true).then(() => {
      const top = document.querySelector(REGION);
      if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: 'start' });
    });
  });
  addEventListener('popstate', () => location.reload());
}

export {};
