/**
 * Tap a chart, or drag along it, to read its value there: a line, a dot on
 * each curve and a small label. Lies over the plot, inside a positioned
 * wrapper of the same size; the chart says what each place reads.
 */
import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";

export interface ChartReading {
  /** Where the line goes, 0..1 across; the chart may snap to a day. */
  x: number;
  when: string;
  values: { text: string; /** 0..1 down the plot. */ y: number; color?: string | undefined }[];
}

/** Sideways by this much is reading along the chart, not a shaky tap, px. */
const DRAG_PX = 6;

// Spec: BODY-27
export default function ChartProbe({ read }: { read: (share: number) => ChartReading | null }) {
  const box = useRef<HTMLDivElement>(null);
  const downAt = useRef<number | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const open = share != null;

  // Touching anything else puts it away.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) setShare(null);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const show = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    if (r && r.width > 0) setShare(Math.min(1, Math.max(0, (clientX - r.left) / r.width)));
  };
  const onMove = (e: PointerEvent) => {
    // Scrolling the page past a chart isn't reading it (touch-action: pan-y
    // leaves that to the browser, which then cancels the pointer).
    const dragging = downAt.current != null && Math.abs(e.clientX - downAt.current) > DRAG_PX;
    if (e.pointerType === "mouse" || dragging) show(e.clientX);
  };
  const reading = share == null ? null : read(share);
  return (
    <div
      ref={box}
      className="probe"
      onPointerDown={(e) => {
        downAt.current = e.clientX;
      }}
      onPointerMove={onMove}
      onPointerUp={() => {
        downAt.current = null;
      }}
      onPointerCancel={() => {
        downAt.current = null;
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setShare(null);
      }}
      onClick={(e) => show(e.clientX)}
    >
      {reading && (
        <>
          <i className="probe-line" style={{ left: `${reading.x * 100}%` }} />
          {reading.values.map((v, i) => (
            <i
              key={i}
              className="probe-dot"
              style={{ left: `${reading.x * 100}%`, top: `${v.y * 100}%`, borderColor: v.color }}
            />
          ))}
          {/* Shifted by its own place across, so it never leaves the card. */}
          <div className="probe-label" role="status" style={{ left: `${reading.x * 100}%`, transform: `translateX(${-reading.x * 100}%)` }}>
            {reading.values.map((v, i) => (
              <b key={i}>
                {reading.values.length > 1 && <i style={{ background: v.color }} />}
                {v.text}
              </b>
            ))}
            <span>{reading.when}</span>
          </div>
        </>
      )}
    </div>
  );
}
