"use client";

import { useState } from "react";
import { cn } from "./ui";

/**
 * Small single-series bar chart: one hue, thin bars rounded at the data end,
 * a 2px gap between bars, a recessive baseline, and a hover tooltip. A hidden
 * table carries the same numbers for screen readers.
 */
export function BarChart({
  data,
  label,
  height = 96,
  valueLabel = (v) => String(v),
  highlightLast,
}: {
  data: { key: string; label: string; value: number }[];
  label: string;
  height?: number;
  valueLabel?: (v: number) => string;
  highlightLast?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((d) => d.value));
  const active = hover !== null ? data[hover] : null;

  if (data.every((d) => d.value === 0)) {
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
            <span className="font-medium text-fg">{valueLabel(active.value)}</span> · {active.label}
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
                "w-full rounded-t-[4px] transition-opacity",
                d.value === 0 ? "bg-transparent" : "bg-accent",
                hover !== null && hover !== i && "opacity-40",
                highlightLast && i !== data.length - 1 && hover === null && "opacity-70",
              )}
              style={{ height: d.value === 0 ? 0 : `${Math.max(4, (d.value / max) * 100)}%` }}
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
                <td>{valueLabel(d.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figcaption>
    </figure>
  );
}
