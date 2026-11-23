import { useEffect, useRef, type ReactNode } from "react";

/**
 * Modal for the detail behind a summary: closes on Escape, on the close button
 * or on a click outside, and returns focus to whatever opened it.
 */
export default function DetailsDialog({ title, onClose, children, wide = true }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); opener?.focus?.(); };
  }, [onClose]);
  return <div className="kpi-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`kpi-dialog ${wide ? "" : "is-narrow"}`} role="dialog" aria-modal="true" aria-label={title}>
      <button ref={closeButton} type="button" className="kpi-close" onClick={onClose} aria-label="Close details">×</button>
      {children}
    </div>
  </div>;
}
