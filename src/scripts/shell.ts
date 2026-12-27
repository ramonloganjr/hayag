/** Theme choice, menu and quick search. Everything here has a plain link or form behind it. */

const root = document.documentElement;
const media = matchMedia('(prefers-color-scheme: dark)');

/* ---- Theme ---- */
const choice = () => root.dataset['themeChoice'] ?? 'system';
function paint() {
  const c = choice();
  root.dataset['theme'] = c === 'dark' || (c === 'system' && media.matches) ? 'dark' : 'light';
  for (const el of document.querySelectorAll<HTMLInputElement>('[data-theme-picker] input')) el.checked = el.value === c;
  for (const el of document.querySelectorAll<HTMLSelectElement>('[data-theme-select]')) el.value = c;
  dispatchEvent(new CustomEvent('hayag:theme'));
}
function choose(value: string) {
  root.dataset['themeChoice'] = value;
  try {
    if (value === 'system') localStorage.removeItem('hayag-theme');
    else localStorage.setItem('hayag-theme', value);
  } catch {
    // Storage can be off. The choice then lasts for this page only.
  }
  paint();
}
document.querySelector('[data-theme-picker]')?.addEventListener('change', (e) => choose((e.target as HTMLInputElement).value));
document.querySelector('[data-theme-select]')?.addEventListener('change', (e) => choose((e.target as HTMLSelectElement).value));
media.addEventListener('change', paint);
addEventListener('storage', (e) => {
  if (e.key !== 'hayag-theme') return;
  root.dataset['themeChoice'] = e.newValue ?? 'system';
  paint();
});
paint();

/* ---- Menu ---- */
const menu = document.querySelector<HTMLDialogElement>('[data-menu]');
document.querySelector('[data-menu-open]')?.addEventListener('click', () => menu?.showModal());
menu?.querySelector('[data-menu-close]')?.addEventListener('click', () => menu.close());
menu?.addEventListener('click', (e) => e.target === menu && menu.close());

/* ---- Quick search ---- */
type Hit = { label: string; detail: string; href: string };
const dialog = document.querySelector<HTMLDialogElement>('[data-search]');
const input = dialog?.querySelector<HTMLInputElement>('input[name=q]');
const list = dialog?.querySelector<HTMLElement>('[data-search-results]');
const status = dialog?.querySelector<HTMLElement>('[data-search-status]');
let active = -1;
let pending: AbortController | null = null;
let timer = 0;

const options = () => [...(list?.querySelectorAll<HTMLAnchorElement>('[role=option]') ?? [])];
function mark(next: number) {
  const all = options();
  active = all.length ? (next + all.length) % all.length : -1;
  all.forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
  const on = all[active];
  if (on) {
    input?.setAttribute('aria-activedescendant', on.id);
    on.scrollIntoView({ block: 'nearest' });
  } else input?.removeAttribute('aria-activedescendant');
}

function show(groups: { title: string; hits: Hit[] }[], q: string) {
  if (!list || !status) return;
  list.replaceChildren();
  let n = 0;
  for (const g of groups) {
    if (!g.hits.length) continue;
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', g.title);
    const title = document.createElement('p');
    title.className = 'px-3 pt-3 pb-1 text-sm font-semibold text-ink-2';
    title.textContent = g.title;
    group.append(title);
    for (const h of g.hits) {
      const a = document.createElement('a');
      a.href = h.href;
      a.id = `quick-${n++}`;
      a.setAttribute('role', 'option');
      a.setAttribute('aria-selected', 'false');
      a.tabIndex = -1;
      a.className = 'block rounded-sm px-3 py-2 text-ink no-underline hover:bg-wash aria-selected:bg-accent-wash';
      const label = document.createElement('span');
      label.className = 'block font-medium';
      label.textContent = h.label;
      const detail = document.createElement('span');
      detail.className = 'block truncate text-sm text-ink-2';
      detail.textContent = h.detail;
      a.append(label, detail);
      group.append(a);
    }
    list.append(group);
  }
  if (!n) {
    const p = document.createElement('p');
    p.className = 'px-3 py-4 text-ink-2';
    p.textContent = `Nothing matches “${q}”. Try a last name or fewer words.`;
    list.append(p);
  }
  status.textContent = n ? `${n} suggestions` : 'No suggestions';
  input?.setAttribute('aria-expanded', String(n > 0));
  mark(-1);
  active = -1;
}

async function suggest(q: string) {
  pending?.abort();
  if (q.length < 2) {
    list?.replaceChildren();
    input?.setAttribute('aria-expanded', 'false');
    return;
  }
  pending = new AbortController();
  try {
    const res = await fetch(`/api/v1/search?q=${encodeURIComponent(q)}&view=suggest`, { signal: pending.signal });
    if (res.ok) show(((await res.json()) as { data: { title: string; hits: Hit[] }[] }).data, q);
  } catch (e) {
    if (!(e instanceof DOMException)) list?.replaceChildren();
  }
}

function openSearch() {
  if (!dialog || dialog.open) return;
  dialog.showModal();
  input?.focus();
  input?.select();
}
document.querySelector('[data-search-open]')?.addEventListener('click', (e) => {
  if ((e as MouseEvent).metaKey || (e as MouseEvent).ctrlKey) return;
  e.preventDefault();
  openSearch();
});
dialog?.querySelector('[data-search-close]')?.addEventListener('click', () => dialog.close());
dialog?.addEventListener('click', (e) => e.target === dialog && dialog.close());
// A search field uses the first Escape to clear itself. One press should close the box.
dialog?.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  dialog.close();
});
input?.addEventListener('input', () => {
  clearTimeout(timer);
  timer = window.setTimeout(() => void suggest(input.value.trim()), 180);
});
input?.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const n = options().length;
    mark(e.key === 'ArrowDown' ? active + 1 : active < 0 ? n - 1 : active - 1);
  } else if (e.key === 'Enter' && active >= 0) {
    e.preventDefault();
    options()[active]?.click();
  }
});
addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  const typing = el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    openSearch();
  }
});

/* ---- Confirmations for actions that are hard to undo ---- */
document.addEventListener('submit', (e) => {
  const ask = (e as SubmitEvent).submitter?.dataset['confirm'] ?? (e.target as HTMLElement).dataset?.['confirm'];
  if (ask && !confirm(ask)) e.preventDefault();
});

export {};

/* ---- Select all ---- */
const all = document.querySelector<HTMLElement>('[data-batch-all]');
const allBox = all?.querySelector('input');
if (all && allBox) {
  const boxes = [...document.querySelectorAll<HTMLInputElement>('[data-batch] input[name=item]')];
  all.hidden = false;
  allBox.addEventListener('change', () => boxes.forEach((b) => (b.checked = allBox.checked)));
  document.querySelector('[data-batch]')?.addEventListener('change', () => {
    const on = boxes.filter((b) => b.checked).length;
    allBox.checked = on === boxes.length;
    allBox.indeterminate = on > 0 && on < boxes.length;
  });
}
