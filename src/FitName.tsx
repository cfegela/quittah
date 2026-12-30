import { useLayoutEffect, useRef, useState } from "react";

/**
 * A player name on one line, never wrapped or truncated. If the full name is wider than the space
 * it has, the text shrinks just enough to fit.
 */
export function FitName({ name }: { name: string }) {
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const scaleRef = useRef(1);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const fit = () => {
      const available = o.clientWidth;
      const natural = i.offsetWidth / scaleRef.current;
      if (!available || !natural) return;
      // Round down a little so font rendering differences never push it past the edge.
      const next = Math.min(1, Math.floor((available / natural) * 0.98 * 100) / 100);
      if (next !== scaleRef.current) {
        scaleRef.current = next;
        setScale(next);
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(o);
    ro.observe(i); // Catches web fonts loading after the first measure.
    return () => ro.disconnect();
  }, [name]);

  return (
    <span ref={outer} className="fit-name" title={name}>
      <span ref={inner} className="fit-name-text" style={scale < 1 ? { fontSize: `${scale}em` } : undefined}>
        {name}
      </span>
    </span>
  );
}
