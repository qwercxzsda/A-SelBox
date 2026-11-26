import { VisuallyHidden } from "@mantine/core";
import { useId, type KeyboardEvent, type PointerEvent } from "react";
import { chartPercentage } from "./amount-trend-format.ts";
import type { AmountTrendPoint, AmountTrendSeries } from "./AmountTrendPlot.tsx";

export function AmountTrendPeriod({
  point,
  position,
  series,
  inspected,
  onInspect,
  onSelect,
  onSelectSegment,
  onNavigateKey,
}: {
  point: AmountTrendPoint;
  position: { left: number; width: number };
  series: readonly AmountTrendSeries[];
  inspected: boolean;
  onInspect: (id: string) => void;
  onSelect: (id: string) => void;
  onSelectSegment: (id: string, groupId: string) => void;
  onNavigateKey: (event: KeyboardEvent<HTMLButtonElement>, id: string) => void;
}) {
  const descriptionId = useId();
  const colors = new Map(series.map((entry) => [entry.id, entry.color]));
  function inspectOnHover(event: PointerEvent<HTMLButtonElement>) {
    if (
      event.pointerType !== "touch" &&
      !event.currentTarget.closest(".amount-trend-plot:focus-within")
    )
      onInspect(point.id);
  }
  return (
    <>
      <button
        type="button"
        className="amount-trend-period"
        style={{ left: chartPercentage(position.left), width: chartPercentage(position.width) }}
        data-period={point.id}
        tabIndex={inspected ? 0 : -1}
        aria-haspopup="dialog"
        onKeyDown={(event) => {
          onNavigateKey(event, point.id);
        }}
        aria-label={point.accessibleLabel}
        aria-describedby={descriptionId}
        title={point.description}
        data-inspected={inspected || undefined}
        onFocus={() => {
          onInspect(point.id);
        }}
        onPointerMove={inspectOnHover}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          onSelect(point.id);
        }}
      >
        {point.segments.map((segment, index) => {
          const color = colors.get(segment.familyId);
          if (color === undefined) return null;
          return (
            <span key={segment.id ?? segment.familyId}>
              <VisuallyHidden id={`${descriptionId}-segment-${String(index)}`}>
                {segment.description}
              </VisuallyHidden>
              <span
                className="amount-trend-bar"
                data-family-id={segment.familyId}
                data-part={segment.part}
                title={segment.description}
                style={{
                  top: chartPercentage(segment.top),
                  height: chartPercentage(segment.height),
                  backgroundColor: color,
                }}
                aria-hidden="true"
              />
            </span>
          );
        })}
        {point.lineY !== null ? (
          <span
            className="amount-trend-dot"
            style={{ top: chartPercentage(point.lineY) }}
            aria-hidden="true"
          />
        ) : null}
        <span className="amount-trend-period-label">{point.shortLabel}</span>
        <VisuallyHidden component="span" id={descriptionId}>
          {point.description}
        </VisuallyHidden>
      </button>
      {point.segments.map((segment, index) =>
        segment.height > 0 ? (
          <button
            key={segment.id ?? segment.familyId}
            type="button"
            className="amount-trend-segment-action"
            data-family-id={segment.familyId}
            data-part={segment.part}
            data-period={point.id}
            tabIndex={-1}
            aria-haspopup="dialog"
            aria-describedby={`${descriptionId}-segment-${String(index)}`}
            onKeyDown={(event) => {
              onNavigateKey(event, point.id);
            }}
            aria-label={segment.actionLabel}
            title={segment.description}
            style={{
              left: chartPercentage(position.left + position.width / 2),
              width: `min(24px, ${chartPercentage(position.width * 0.42)})`,
              top: chartPercentage(segment.top),
              height: chartPercentage(segment.height),
            }}
            onFocus={() => {
              onInspect(point.id);
            }}
            onPointerMove={inspectOnHover}
            onClick={() => {
              onSelectSegment(point.id, segment.familyId);
            }}
          />
        ) : null,
      )}
    </>
  );
}
