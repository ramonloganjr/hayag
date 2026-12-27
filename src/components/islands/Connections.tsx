import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EVIDENCE, RELATIONSHIP_BASIS } from '../../domain/vocab.ts';
import type { Graph, GraphEdge, GraphNode, NodeKind } from '../../server/queries/relationships.ts';
import { reducedMotion } from './theme.ts';

const KIND: Record<NodeKind, string> = {
  person: 'Official',
  organization: 'Organization',
  case: 'Case',
  contractor: 'Contractor',
  office: 'Office',
};
const DASH = { documented: undefined, alleged: '7 5', analytical: '1.5 5' } as const;
const useIsoLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect;

type Link = { node: GraphNode; edges: GraphEdge[] };
type Line = { id: string; d: string; dash: string | undefined; on: boolean };

/**
 * One subject in the middle and everything one documented step away on either
 * side. Choosing a neighbor makes it the new middle. The list form of the same
 * data is always on the page below.
 */
export default function Connections({ initial }: { initial: Graph }) {
  const [graph, setGraph] = useState(initial);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const frame = useRef<HTMLDivElement>(null);
  const flip = useRef<{ state: unknown; run: (state: unknown, root: HTMLElement) => void } | null>(null);

  const focus = graph.nodes.find((n) => n.id === graph.focus)!;
  const links = useMemo<Link[]>(() => {
    const by = new Map<string, GraphEdge[]>();
    for (const e of graph.edges) {
      const other = e.from === graph.focus ? e.to : e.from;
      by.set(other, [...(by.get(other) ?? []), e]);
    }
    return [...by].map(([id, edges]) => ({ node: graph.nodes.find((n) => n.id === id)!, edges })).filter((l) => l.node);
  }, [graph]);
  const half = Math.ceil(links.length / 2);
  const sides = [links.slice(0, half), links.slice(half)] as const;
  const shown = links.find((l) => l.node.id === picked) ?? null;

  const measure = useCallback(() => {
    const root = frame.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const mid = root.querySelector<HTMLElement>('[data-focus]')?.getBoundingClientRect();
    if (!mid || getComputedStyle(root).display !== 'grid' || box.width < 640) return setLines([]);
    setLines(
      links.flatMap(({ node, edges }) => {
        const el = root.querySelector<HTMLElement>(`[data-node="${CSS.escape(node.id)}"]`)?.getBoundingClientRect();
        if (!el) return [];
        const left = el.left < mid.left;
        const x1 = (left ? mid.left : mid.right) - box.left;
        const x2 = (left ? el.right : el.left) - box.left;
        const y1 = mid.top + mid.height / 2 - box.top;
        const y2 = el.top + el.height / 2 - box.top;
        const c = (x1 + x2) / 2;
        const basis = edges.some((e) => e.basis === 'documented') ? 'documented' : edges[0]!.basis;
        return [{ id: node.id, d: `M${x1} ${y1}C${c} ${y1} ${c} ${y2} ${x2} ${y2}`, dash: DASH[basis], on: node.id === picked }];
      }),
    );
  }, [links, picked]);

  useIsoLayout(() => {
    if (flip.current && frame.current) flip.current.run(flip.current.state, frame.current);
    flip.current = null;
    measure();
  }, [measure]);
  useEffect(() => {
    const ro = new ResizeObserver(measure);
    if (frame.current) ro.observe(frame.current);
    void document.fonts?.ready.then(measure);
    return () => ro.disconnect();
  }, [measure]);

  async function refocus(id: string, push = true) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/connections?focus=${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error();
      const next = ((await res.json()) as { data: Graph }).data;
      if (!reducedMotion() && frame.current) {
        const [{ gsap }, { Flip }] = await Promise.all([import('gsap'), import('gsap/Flip')]);
        gsap.registerPlugin(Flip);
        const old = new Set([...frame.current.querySelectorAll<HTMLElement>('[data-flip-id]')].map((e) => e.dataset['flipId']));
        flip.current = {
          state: Flip.getState(frame.current.querySelectorAll('[data-flip-id]')),
          run: (state, root) => {
            const all = [...root.querySelectorAll<HTMLElement>('[data-flip-id]')];
            const stay = all.filter((e) => old.has(e.dataset['flipId']));
            Flip.from(state as Flip.FlipState, { targets: stay, duration: 0.45, ease: 'power2.inOut', simple: true, clearProps: 'all' });
            gsap.from(
              all.filter((e) => !old.has(e.dataset['flipId'])),
              { opacity: 0, duration: 0.3, delay: 0.25, stagger: 0.015, clearProps: 'opacity' },
            );
            gsap.from(root.querySelectorAll('svg path'), { opacity: 0, duration: 0.3, delay: 0.4 });
          },
        };
      }
      setPicked(null);
      setGraph(next);
      if (push) history.pushState({ focus: id }, '', `/connections?focus=${encodeURIComponent(next.focus)}`);
      dispatchEvent(new CustomEvent('hayag:focus', { detail: next.focus }));
    } catch {
      setError('Those connections could not be loaded. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const back = () => void refocus(new URL(location.href).searchParams.get('focus') ?? initial.focus, false);
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  });

  const Node = ({ link }: { link: Link }) => (
    <li>
      <button
        type="button"
        data-node={link.node.id}
        data-flip-id={link.node.id}
        aria-pressed={picked === link.node.id}
        onClick={() => setPicked(picked === link.node.id ? null : link.node.id)}
        className="block w-full rounded-md border border-line-strong bg-paper px-3 py-2 text-left hover:border-accent aria-pressed:border-accent aria-pressed:bg-accent-wash"
      >
        <span className="block text-[0.9375rem] leading-snug font-medium">{link.node.label}</span>
        <span className="block text-xs text-ink-2">
          {link.edges[0]!.label}
          {link.edges.length > 1 && ` and ${link.edges.length - 1} more`}
        </span>
      </button>
    </li>
  );

  return (
    <div aria-busy={busy}>
      <div ref={frame} className="relative grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(12rem,15rem)_minmax(0,1fr)] md:items-center md:gap-x-24">
        <svg className="pointer-events-none absolute inset-0 hidden size-full md:block" aria-hidden="true">
          {lines.map((l) => (
            <path
              key={l.id}
              d={l.d}
              fill="none"
              stroke={l.on ? 'var(--accent)' : 'var(--line-strong)'}
              strokeWidth={l.on ? 2.5 : 1.25}
              strokeDasharray={l.dash}
            />
          ))}
        </svg>
        <ul className="relative order-2 grid gap-2.5 md:order-1">
          {sides[0].map((l) => (
            <Node key={l.node.id} link={l} />
          ))}
        </ul>
        <div data-focus data-flip-id={focus.id} className="relative order-1 rounded-md bg-accent px-4 py-3.5 text-on-accent md:order-2">
          <p className="text-sm">{KIND[focus.kind]}</p>
          <p className="text-lg leading-snug font-semibold">{focus.label}</p>
          {focus.href && (
            <a href={focus.href} className="mt-1 inline-block text-sm text-on-accent">
              Open record
            </a>
          )}
        </div>
        <ul className="relative order-3 grid gap-2.5">
          {sides[1].map((l) => (
            <Node key={l.node.id} link={l} />
          ))}
        </ul>
      </div>
      {error && (
        <p className="field-error mt-4" role="alert">
          {error}
        </p>
      )}
      <div className="mt-6 min-h-28 border-t border-line pt-4" aria-live="polite">
        {shown ? (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <h2 className="text-lg">{shown.node.label}</h2>
              <button type="button" className="btn btn-sm" onClick={() => void refocus(shown.node.id)} disabled={busy}>
                {busy ? 'Loading' : 'Show its connections'}
              </button>
              {shown.node.href && <a href={shown.node.href}>Open record</a>}
            </div>
            <ul className="mt-3 grid gap-3">
              {shown.edges.slice(0, 8).map((e) => (
                <li key={e.id} className="max-w-[70ch]">
                  <p>{e.statement}</p>
                  <p className="text-sm text-ink-2">
                    {RELATIONSHIP_BASIS[e.basis].label}. {EVIDENCE[e.evidence].label}. <a href={e.sourceHref}>{e.source}</a>
                  </p>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-ink-2">
            {links.length ? 'Choose a box to see what connects it and where that is documented.' : 'No published connections yet for this record.'}
            {graph.hidden > 0 && ` ${graph.hidden} more are not drawn. Open the record to see all of them.`}
          </p>
        )}
      </div>
    </div>
  );
}
