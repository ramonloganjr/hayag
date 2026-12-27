/**
 * Page motion. GSAP is loaded only when the page has something to move and the
 * reader has not asked for less motion. Every element is complete without it.
 */
const wanted = document.querySelector('[data-line], [data-ladder], [data-timeline], [data-count], [data-bars], [data-drift]');

if (wanted && document.documentElement.classList.contains('motion')) {
  const [{ gsap }, { ScrollTrigger }] = await Promise.all([import('gsap'), import('gsap/ScrollTrigger')]);
  gsap.registerPlugin(ScrollTrigger);
  // Keep to the clock on slow devices: skip frames rather than leave a figure half-counted.
  gsap.ticker.lagSmoothing(0);

  const mm = gsap.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    // Opening sequence: lines settle one after another, then ink fills the ladder.
    const lines = gsap.utils.toArray<HTMLElement>('[data-line]');
    const intro = gsap.timeline({ defaults: { ease: 'power3.out' } });
    // On a slow connection the text has already shown itself. Hiding it again would be worse than not moving it.
    const late = lines[0] && getComputedStyle(lines[0]).opacity === '1';
    if (lines.length && !late) gsap.set(lines, { opacity: 0.01, y: '0.4em' });
    // From here on the start styles in the style sheet no longer apply, so clearing the animation leaves plain text.
    document.documentElement.classList.add('motion-ready');
    if (lines.length && !late) {
      intro.to(lines, { opacity: 1, y: 0, duration: 0.6, stagger: 0.07, clearProps: 'transform,opacity' });
    }
    // Pointing at a step moves the ink to that step.
    for (const ladder of gsap.utils.toArray<HTMLElement>('[data-ladder]')) {
      const ink = ladder.querySelector<HTMLElement>('[data-ladder-ink]')!;
      const steps = ladder.querySelectorAll<HTMLElement>('[data-rung]');
      const to = (n: number) => gsap.to(ink, { height: `${(n / steps.length) * 100}%`, duration: 0.45, ease: 'power2.out', overwrite: true });
      intro.fromTo(ink, { height: '0%' }, { height: `${(Number(ladder.dataset['reached']) / steps.length) * 100}%`, duration: 1.4, ease: 'power1.inOut' }, 0.2);
      steps.forEach((s) => s.addEventListener('pointerenter', () => to(Number(s.dataset['rung']))));
      ladder.addEventListener('pointerleave', () => to(Number(ladder.dataset['reached'])));
    }

    // Coverage bars and figures run once, when they come into view.
    for (const group of gsap.utils.toArray<HTMLElement>('[data-bars]'))
      gsap.from(group.querySelectorAll('[data-bar]'), {
        scaleX: 0,
        transformOrigin: '0 50%',
        duration: 0.7,
        stagger: 0.05,
        ease: 'power2.out',
        scrollTrigger: { trigger: group, start: 'top 85%', once: true },
      });
    for (const el of gsap.utils.toArray<HTMLElement>('[data-count]')) {
      const end = Number(el.dataset['count']);
      const shown = el.textContent;
      if (!Number.isFinite(end) || end < 20) continue;
      const box = { v: end * 0.6 };
      gsap.to(box, {
        v: end,
        duration: 0.9,
        ease: 'power2.out',
        scrollTrigger: { trigger: el, start: 'top 90%', once: true },
        onUpdate: () => (el.textContent = Math.round(box.v).toLocaleString('en-PH')),
        onComplete: () => (el.textContent = shown),
      });
    }

    // Case timelines: the line fills with the reader’s scroll and each date is inked in turn.
    for (const list of gsap.utils.toArray<HTMLElement>('[data-timeline]')) {
      gsap.from(list.querySelector('[data-timeline-fill]'), {
        scaleY: 0,
        ease: 'none',
        scrollTrigger: { trigger: list, start: 'top 65%', end: 'bottom 65%', scrub: 0.4 },
      });
      for (const item of list.querySelectorAll<HTMLElement>('[data-timeline-item]'))
        gsap.to(item.querySelector('[data-timeline-dot]'), {
          backgroundColor: 'var(--accent)',
          duration: 0.2,
          scrollTrigger: { trigger: item, start: 'top 65%', toggleActions: 'play none none reverse' },
        });
    }

    // A slight difference in scroll speed for background marks on wide screens.
    if (innerWidth > 1024)
      for (const el of gsap.utils.toArray<HTMLElement>('[data-drift]'))
        gsap.to(el, {
          yPercent: Number(el.dataset['drift'] ?? 12),
          ease: 'none',
          scrollTrigger: { trigger: el.parentElement, start: 'top top', end: 'bottom top', scrub: true },
        });
  });
  // Leaving the page through the back/forward cache must not leave half-finished states behind.
  addEventListener('pagehide', (e) => e.persisted || mm.revert());
} else {
  document.documentElement.classList.remove('motion');
}

export {};
