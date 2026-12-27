import { useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MapLibre, ExpressionSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { formatInt, formatPesoShort } from '../../lib/format.ts';
import { reducedMotion, token, useTheme } from './theme.ts';

export type MapDatum = { code: string; name: string; value: number | null; detail: string; href: string };
type Props = { data: MapDatum[]; unit: 'peso' | 'count'; label: string };

/** Five steps with equal numbers of regions in each, so one very large value does not flatten the rest. */
function quintiles(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return [0.2, 0.4, 0.6, 0.8].map((q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]!).filter((v, i, a) => i === 0 || v > a[i - 1]!);
}

export default function RegionMap({ data, unit, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [hover, setHover] = useState<string | null>(null);
  const theme = useTheme();
  const known = useMemo(() => data.filter((d) => d.value !== null), [data]);
  const steps = useMemo(() => quintiles(known.map((d) => d.value!)), [known]);
  const show = (v: number | null) => (v === null ? 'No records' : unit === 'peso' ? formatPesoShort(v) : formatInt(v));
  const bucket = (v: number | null) => (v === null ? 0 : 1 + steps.filter((s) => v >= s).length);
  const current = data.find((d) => d.code === hover) ?? null;

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [maplibre, geo] = await Promise.all([import('maplibre-gl'), fetch('/geo/regions.json').then((r) => r.json())]);
        if (!live || !box.current) return;
        maplibre.setWorkerUrl(workerUrl);
        const m = new maplibre.Map({
          container: box.current,
          style: { version: 8, sources: {}, layers: [{ id: 'sea', type: 'background', paint: { 'background-color': token('paper') } }] },
          bounds: [
            [116.6, 4.5],
            [127, 21.2],
          ],
          fitBoundsOptions: { padding: 12 },
          minZoom: 3.4,
          maxZoom: 9,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          cooperativeGestures: true,
          fadeDuration: 0,
        });
        m.touchZoomRotate.disableRotation();
        m.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right');
        await m.once('load');
        if (!live) return m.remove();
        m.addSource('regions', { type: 'geojson', data: geo, promoteId: 'code' });
        m.addLayer({ id: 'fill', type: 'fill', source: 'regions', paint: { 'fill-color': '#ccc' } });
        m.addLayer({ id: 'edge', type: 'line', source: 'regions', paint: { 'line-color': '#fff', 'line-width': 1 } });
        m.addLayer({ id: 'on', type: 'line', source: 'regions', paint: { 'line-color': '#000', 'line-width': 2.5 }, filter: ['==', ['get', 'code'], ''] });
        m.on('mousemove', 'fill', (e) => {
          m.getCanvas().style.cursor = 'pointer';
          setHover((e.features?.[0]?.properties?.['code'] as string | undefined) ?? null);
        });
        m.on('mouseleave', 'fill', () => {
          m.getCanvas().style.cursor = '';
          setHover(null);
        });
        m.on('click', 'fill', (e) => {
          const code = e.features?.[0]?.properties?.['code'];
          const d = data.find((x) => x.code === code);
          if (d) location.href = d.href;
        });
        m.getCanvas().setAttribute('aria-hidden', 'true');
        m.getCanvas().tabIndex = -1;
        map.current = m;
        // Regions are drawn by a worker. If it cannot start, say so instead of showing an empty frame.
        m.on('error', () => live && setState('failed'));
        setState('ready');
      } catch {
        if (live) setState('failed');
      }
    })();
    return () => {
      live = false;
      map.current?.remove();
      map.current = null;
    };
  }, [data]);

  useEffect(() => {
    const m = map.current;
    if (state !== 'ready' || !m) return;
    const color: unknown[] = ['match', ['get', 'code']];
    for (const d of data) color.push(d.code, token(`map-${bucket(d.value)}`));
    color.push(token('map-0'));
    m.setPaintProperty('sea', 'background-color', token('paper'));
    m.setPaintProperty('fill', 'fill-color', color as unknown as ExpressionSpecification);
    m.setPaintProperty('edge', 'line-color', token('paper'));
    m.setPaintProperty('on', 'line-color', token('ink'));
  }, [state, theme, data]);

  useEffect(() => {
    if (state === 'ready') map.current?.setFilter('on', ['==', ['get', 'code'], hover ?? '']);
  }, [hover, state]);

  useEffect(() => {
    if (state !== 'ready' || reducedMotion() || !box.current) return;
    let kill = () => {};
    void import('gsap').then(({ gsap }) => {
      const ctx = gsap.context(() => gsap.from(box.current, { opacity: 0, duration: 0.4 }));
      kill = () => ctx.revert();
    });
    return () => kill();
  }, [state]);

  const legend = [
    { i: 0, text: 'No records' },
    ...[0, ...steps].map((from, i, a) => ({
      i: i + 1,
      text:
        a[i + 1] === undefined
          ? `${show(from)} or more`
          : i === 0
            ? `Under ${show(a[i + 1]!)}`
            : unit === 'count'
              ? a[i + 1]! - 1 > from
                ? `${show(from)} to ${show(a[i + 1]! - 1)}`
                : show(from)
              : `${show(from)} to under ${show(a[i + 1]!)}`,
    })),
  ];

  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="relative h-[26rem] border border-line md:h-[34rem]" role="img" aria-label={`${label}. The list beside the map has the same numbers.`}>
        <div ref={box} className="h-full w-full" />
        {state === 'loading' && <p className="absolute inset-0 grid place-items-center text-sm text-ink-3">Loading the map</p>}
        {state === 'failed' && (
          <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-ink-2">
            This browser cannot draw the map. The list has the same numbers.
          </p>
        )}
        <div className="pointer-events-none absolute bottom-2 left-2 max-w-[15rem] rounded-sm border border-line bg-paper px-3 py-2 text-sm" aria-hidden="true">
          {current ? (
            <>
              <p className="font-semibold">{current.name}</p>
              <p>{show(current.value)}</p>
              <p className="text-ink-2">{current.detail}</p>
            </>
          ) : (
            <ul className="grid gap-0.5">
              {legend.map((l) => (
                <li key={l.i} className="flex items-center gap-2 text-xs">
                  <span className="size-3 rounded-sm" style={{ background: `var(--map-${l.i})` }} />
                  {l.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <ol className="self-start text-[0.9375rem]">
        {[...data]
          .sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
          .map((d) => (
            <li key={d.code} className="border-b border-line last:border-0">
              <a
                href={d.href}
                className="flex min-h-7 items-center gap-2.5 py-1 text-ink no-underline hover:text-accent"
                onMouseEnter={() => setHover(d.code)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(d.code)}
                onBlur={() => setHover(null)}
              >
                <span className="size-3 shrink-0 rounded-sm" style={{ background: `var(--map-${bucket(d.value)})` }} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                <span className="tabular-nums text-ink-2">{show(d.value)}</span>
              </a>
            </li>
          ))}
      </ol>
    </div>
  );
}
