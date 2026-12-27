/** Animates a change of results: rows that stay move to their new place, new rows fade in. */
export async function animateSwap(region: HTMLElement, swap: () => void) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return swap();
  const [{ gsap }, { Flip }] = await Promise.all([import('gsap'), import('gsap/Flip')]);
  gsap.registerPlugin(Flip);
  const rows = () => [...region.querySelectorAll<HTMLElement>('[data-flip-id]')].slice(0, 60);
  const state = Flip.getState(rows());
  const before = new Set(rows().map((r) => r.dataset['flipId']));
  swap();
  const now = rows();
  const stay = now.filter((r) => before.has(r.dataset['flipId']));
  const enter = now.filter((r) => !before.has(r.dataset['flipId']));
  if (stay.length) Flip.from(state, { targets: stay, duration: 0.32, ease: 'power2.out', simple: true, clearProps: 'all' });
  if (enter.length) gsap.from(enter, { opacity: 0, duration: 0.25, stagger: 0.012, ease: 'none', clearProps: 'opacity' });
}
