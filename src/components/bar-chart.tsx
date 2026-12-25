"use client";

import { useState } from "react";
import { cn } from "./ui";

/**
 * Small single-series bar chart: one hue, thin bars rounded at the data end,
 * a 2px gap between bars, a recessive baseline, and a hover tooltip. A hidden
 * table carries the same numbers for screen readers. A `null` value means there
 * is nothing to measure, which is not the same as zero.
 */
export function BarChart({
  data,
  label,
  height = 96,
  max: scale,
  valueLabel = (v) => String(v),
  highlightLast,
}: {
  data: { key: string; label: string; value: number | null; valueLabel?: string }[];
  label: string;
  height?: number;
  /** Value of a full-height bar. The largest value if left out. */
  max?: number;
  valueLabel?: (v: number) => string;
  highlightLast?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = scale ?? Math.max(1, ...data.map((d) => d.value ?? 0));
  const text = (d: (typeof data)[number]) => d.valueLabel ?? valueLabel(d.value ?? 0);
  const barHeight = (value: number | null) => {
    if (value) return `${Math.max(4, (value / max) * 100)}%`;
    // On a fixed scale a measured zero is a result, so it leaves a sliver.
    return value === 0 && scale !== undefined ? 2 : 0;
  };
  const active = hover !== null ? data[hover] : null;

  if (data.every((d) => (scale === undefined ? !d.value : d.value === null))) {
    return (
      <div className="flex items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted" style={{ height: height + 24 }}>
        Nothing yet
      </div>
    );
  }

  return (
    <figure className="w-full">
      <div className="mb-1 h-5 text-xs text-muted" aria-hidden="true">
        {active ? (
          <span>
            <span className="font-medium text-fg">{text(active)}</span> · {active.label}
          </span>
        ) : null}
      </div>
      <div
        className="flex items-end gap-[2px] border-b border-border"
        style={{ height }}
        onMouseLeave={() => setHover(null)}
        aria-hidden="true"
      >
        {data.map((d, i) => (
          <div
            key={d.key}
            className="group flex h-full flex-1 cursor-default items-end"
            onMouseEnter={() => setHover(i)}
          >
            <div
              className={cn(
                "mx-auto w-full max-w-8 rounded-t-[4px] transition-opacity",
                barHeight(d.value) ? "bg-accent" : "bg-transparent",
                hover !== null && hover !== i && "opacity-40",
                highlightLast && i !== data.length - 1 && hover === null && "opacity-70",
              )}
              style={{ height: barHeight(d.value) }}
            />
          </div>
        ))}
      </div>
      <figcaption className="sr-only">
        <table>
          <caption>{label}</caption>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <th scope="row">{d.label}</th>
                <td>{text(d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}
