import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconX } from './Icons.tsx';

type Props = {
  open: boolean;
  title: string;
  description?: string;
  onClose(): void;
  children: ReactNode;
  actions?: ReactNode;
  /** Visual size of the panel. */
  size?: 'sm' | 'md' | 'lg';
};

const EXIT_MS = 160;

export function Dialog({ open, title, description, onClose, children, actions, size = 'md' }: Props) {
  const panel = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();
  closeRef.current = onClose;

  // Keep the panel mounted for its exit animation, showing what it showed while open.
  const [mounted, setMounted] = useState(open);
  const snapshot = useRef({ title, description, children, actions });
  if (open) snapshot.current = { title, description, children, actions };
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), EXIT_MS);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusable = () => Array.from(panel.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ) ?? []).filter((el) => el.getAttribute('aria-hidden') !== 'true' && el.getAttribute('aria-disabled') !== 'true');

    // A child that already took focus (React's autoFocus) keeps it; otherwise the first field, then the first control.
    const active = document.activeElement;
    if (!(active instanceof HTMLElement && panel.current?.contains(active))) {
      const items = focusable();
      const first = panel.current?.querySelector<HTMLElement>('[autofocus]')
        ?? items.find((el) => el.matches('input, textarea, select'))
        ?? items.find((el) => !el.classList.contains('modal-close'))
        ?? items[0];
      first?.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); panel.current?.focus(); return; }
      const firstItem = items[0], lastItem = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === firstItem || !panel.current?.contains(document.activeElement))) {
        event.preventDefault(); lastItem.focus();
      } else if (!event.shiftKey && (document.activeElement === lastItem || !panel.current?.contains(document.activeElement))) {
        event.preventDefault(); firstItem.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, [open]);

  if (!open && !mounted) return null;
  const view = open ? { title, description, children, actions } : snapshot.current;
  return createPortal(
    <div className={'modal-backdrop' + (open ? '' : ' closing')} data-state={open ? 'open' : 'closed'}
      onMouseDown={(event) => { if (open && event.target === event.currentTarget) onClose(); }}>
      <section ref={panel} className={'modal-panel modal-' + size} role="dialog" aria-modal="true" aria-labelledby={titleId}
        aria-describedby={view.description ? descriptionId : undefined} tabIndex={-1} inert={!open || undefined}>
        <header className="modal-header">
          <div><h2 id={titleId}>{view.title}</h2>{view.description && <p id={descriptionId}>{view.description}</p>}</div>
          <button type="button" className="icon-btn modal-close" aria-label="Fermer" onClick={onClose}><IconX size={18} /></button>
        </header>
        <div className="modal-content">{view.children}</div>
        {view.actions && <footer className="modal-actions">{view.actions}</footer>}
      </section>
    </div>,
    document.body,
  );
}
