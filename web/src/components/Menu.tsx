import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';

export type MenuItem = { label: string; icon?: ReactNode; onSelect(): void; danger?: boolean; hint?: string } | 'separator';

type Props = {
  /** Accessible name of the trigger. */
  label: string;
  trigger: ReactNode;
  items: MenuItem[];
  triggerClassName?: string;
  /** Which side of the trigger the menu opens on. */
  placement?: 'bottom-end' | 'bottom-start' | 'top-start' | 'top-end';
  header?: ReactNode;
  className?: string;
};

/** Accessible dropdown menu (keyboard: arrows, Home/End, Escape), with an origin-aware entrance. */
export function Menu({ label, trigger, items, triggerClassName = 'icon-btn', placement = 'bottom-end', header, className }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [pos, setPos] = useState<CSSProperties>({});
  const [side, setSide] = useState<string>(placement);

  // The menu is portaled to <body> (never clipped by a scrolling list) and placed next to its trigger.
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const place = () => {
      const r = button.current!.getBoundingClientRect();
      const height = list.current?.offsetHeight ?? 0;
      let [v, h] = placement.split('-');
      // Flip vertically when the preferred side has no room.
      if (v === 'bottom' && r.bottom + height + 12 > window.innerHeight && r.top - height - 12 > 0) v = 'top';
      else if (v === 'top' && r.top - height - 12 < 0 && r.bottom + height + 12 < window.innerHeight) v = 'bottom';
      setSide(v + '-' + h);
      const style: CSSProperties = {};
      if (v === 'bottom') style.top = r.bottom + 6; else style.bottom = window.innerHeight - r.top + 6;
      if (h === 'end') style.right = Math.max(8, window.innerWidth - r.right); else style.left = Math.max(8, r.left);
      setPos(style);
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLButtonElement>('[role=menuitem]')?.focus();
    const outside = (e: PointerEvent) => { if (e.target instanceof Node && !root.current?.contains(e.target) && !list.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = (focus = true) => { setOpen(false); if (focus) button.current?.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const els = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]') ?? []);
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); els.at(-1)?.focus(); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <div className={'menu-root' + (className ? ' ' + className : '')} ref={root}>
      <button ref={button} type="button" className={triggerClassName} aria-label={label} title={label}
        aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{trigger}</button>
      {open && createPortal(
        <div ref={list} id={id} role="menu" aria-label={label} className={'menu-pop ' + side} style={pos} onKeyDown={onKey}>
          {header}
          {items.map((it, i) => it === 'separator'
            ? <div key={i} className="menu-sep" role="separator" />
            : (
              <button key={i} type="button" role="menuitem" tabIndex={-1} className={'menu-item' + (it.danger ? ' danger' : '')}
                style={{ '--i': i } as CSSProperties}
                onClick={() => { close(false); it.onSelect(); }}>
                {it.icon && <span className="menu-icon">{it.icon}</span>}<span>{it.label}</span>
                {it.hint && <kbd>{it.hint}</kbd>}
              </button>
            ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
