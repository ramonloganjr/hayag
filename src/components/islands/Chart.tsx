import { useEffect, useRef, useState } from 'react';
import type { EChartsType } from 'echarts/core';
import { formatInt, formatPeso, formatPesoShort } from '../../lib/format.ts';
import { reducedMotion, token, useTheme } from './theme.ts';

export type ChartSpec = {
  /** `row` is horizontal bars, `column` is vertical bars, `stack` is stacked columns. */
  kind: 'row' | 'column' | 'stack';
  categories: string[];
  series: { name: string; values: (number | null)[]; color?: number }[];
  unit: 'peso' | 'count';
  /** Address to open when a bar is chosen, by category. */
  links?: (string | null)[];
  height?: number;
};

const axisText = (unit: ChartSpec['unit']) => (v: number) => {
  if (unit === 'count') return v >= 1000 ? `${formatInt(v / 1000)}k` : formatInt(v);
  if (v === 0) return '₱0';
  return v >= 1e12 ? `₱${+(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `₱${+(v / 1e9).toFixed(0)}B` : v >= 1e6 ? `₱${+(v / 1e6).toFixed(0)}M` : `₱${formatInt(v)}`;
};

export default function Chart({ spec, label }: { spec: ChartSpec; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<EChartsType | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [narrow, setNarrow] = useState(false);
  const theme = useTheme();
  const height = spec.height ?? (spec.kind === 'row' ? Math.max(180, spec.categories.length * 30 + 44) : 340);

  useEffect(() => {
    let live = true;
    let observer: ResizeObserver | undefined;
    void (async () => {
      try {
        const [core, { BarChart }, { GridComponent, TooltipComponent, AriaComponent }, { SVGRenderer }] = await Promise.all([
          import('echarts/core'),
          import('echarts/charts'),
          import('echarts/components'),
          import('echarts/renderers'),
        ]);
        if (!live || !box.current) return;
        core.use([BarChart, GridComponent, TooltipComponent, AriaComponent, SVGRenderer]);
        chart.current = core.init(box.current, null, { renderer: 'svg' });
        chart.current.on('click', (p) => {
          const href = spec.links?.[p.dataIndex as number];
          if (href) location.href = href;
        });
        observer = new ResizeObserver(([entry]) => {
          chart.current?.resize();
          setNarrow(entry!.contentRect.width < 480);
        });
        observer.observe(box.current);
        setState('ready');
      } catch {
        if (live) setState('failed');
      }
    })();
    return () => {
      live = false;
      observer?.disconnect();
      chart.current?.dispose();
      chart.current = null;
    };
  }, [spec]);

  useEffect(() => {
    const c = chart.current;
    if (state !== 'ready' || !c) return;
    const ink = token('ink');
    const ink2 = token('ink-2');
    const line = token('line');
    const paper = token('paper');
    const horizontal = spec.kind === 'row';
    const many = spec.series.length > 1;
    const show = (v: number | null | undefined) => (v === null || v === undefined ? 'Not stated' : spec.unit === 'peso' ? formatPesoShort(v) : formatInt(v));
    const category = {
      type: 'category' as const,
      data: spec.categories,
      inverse: horizontal,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: token('line-strong') } },
      axisLabel: {
        color: ink2,
        fontSize: 13,
        ...(horizontal
          ? {
              width: narrow ? 104 : 178,
              overflow: 'break' as const,
              lineHeight: 15,
            }
          : { hideOverlap: true }),
      },
    };
    const value = {
      type: 'value' as const,
      splitNumber: horizontal && narrow ? 2 : 4,
      axisLabel: {
        color: ink2,
        fontSize: 12,
        formatter: axisText(spec.unit),
        hideOverlap: true,
      },
      splitLine: { lineStyle: { color: line } },
    };
    c.setOption(
      {
        animation: !reducedMotion(),
        animationDuration: 450,
        animationEasing: 'cubicOut',
        textStyle: {
          fontFamily: 'Archivo, Helvetica, Arial, sans-serif',
          color: ink,
        },
        grid: {
          left: 4,
          right: horizontal ? 62 : 8,
          top: 12,
          bottom: 4,
          outerBoundsMode: 'same',
          outerBoundsContain: 'axisLabel',
        },
        tooltip: {
          trigger: 'axis',
          axisPointer: {
            type: 'shadow',
            shadowStyle: { color: token('ink'), opacity: 0.05 },
          },
          backgroundColor: paper,
          borderColor: token('line-strong'),
          borderWidth: 1,
          padding: [8, 12],
          extraCssText: 'box-shadow:0 4px 16px rgb(0 0 0 / .14);border-radius:5px;max-width:20rem;white-space:normal',
          textStyle: { color: ink, fontSize: 13 },
          valueFormatter: (v: unknown) => show(v as number | null),
        },
        xAxis: horizontal ? value : category,
        yAxis: horizontal ? category : value,
        series: spec.series.map((s, i) => {
          const last = i === spec.series.length - 1;
          return {
            name: s.name,
            type: 'bar',
            data: s.values,
            ...(spec.kind === 'stack' ? { stack: 'all' } : {}),
            barMaxWidth: horizontal ? 18 : 24,
            barCategoryGap: horizontal ? '38%' : '28%',
            cursor: spec.links ? 'pointer' : 'default',
            itemStyle: {
              color: token(`chart-${s.color ?? i + 1}`),
              borderColor: paper,
              borderWidth: many ? 1 : 0,
              borderRadius: horizontal ? [0, 4, 4, 0] : !many || last ? [4, 4, 0, 0] : 0,
            },
            emphasis: { focus: many ? 'series' : 'none' },
            ...(horizontal && !many
              ? {
                  label: {
                    show: true,
                    position: 'right',
                    color: ink2,
                    fontSize: 12,
                    formatter: (p: { value: unknown }) => show(Number(p.value)),
                  },
                }
              : {}),
          };
        }),
      },
      { notMerge: true },
    );
  }, [state, theme, spec, narrow]);

  return (
    <div>
      {spec.series.length > 1 && (
        <ul className="mb-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-2">
          {spec.series.map((s, i) => (
            <li key={s.name} className="flex items-center gap-2">
              <span className="size-3 rounded-sm" style={{ background: `var(--chart-${s.color ?? i + 1})` }} aria-hidden="true" />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <div ref={box} role="img" aria-label={`${label}. The same numbers are in the table below.`} style={{ height }} />
        {state === 'loading' && <p className="absolute inset-0 grid place-items-center text-sm text-ink-3">Drawing the chart</p>}
        {state === 'failed' && (
          <p className="absolute inset-0 grid place-items-center text-sm text-ink-2">The chart did not load. Open the table below for the numbers.</p>
        )}
      </div>
    </div>
  );
}

export const describePeso = (v: number) => formatPeso(v, true);
