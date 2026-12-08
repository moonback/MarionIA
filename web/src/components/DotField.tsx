import { useEffect, useRef } from 'react';

type Dot = { x: number; y: number; vx: number; vy: number };

const LINK_DISTANCE = 130;
/** Rayon d'effet autour du curseur, en pixels. */
const HOVER_RADIUS = 150;
const MAX_SPEED = 1.4;

/**
 * Fond décoratif : des points qui dérivent et se relient par des traits.
 * Au passage de la souris, les points proches se colorent, grossissent et s'écartent doucement.
 * Le parent doit être positionné (position: relative). Statique si l'utilisateur réduit les animations,
 * et en pause quand l'onglet est masqué.
 */
export function DotField() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !canvas.parentElement) return;
    const parent = canvas.parentElement;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let dots: Dot[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    // Position du curseur dans le canvas ; hors du fond tant que la souris n'est pas dessus.
    let mouseX = -9999;
    let mouseY = -9999;

    const draw = () => {
      const style = getComputedStyle(canvas);
      const accent = style.getPropertyValue('--accent').trim() || '#3b82f6';
      const highlight = style.getPropertyValue('--accent-2').trim() || '#22d3ee';
      const lineColor = style.getPropertyValue('--muted').trim() || '#888';
      ctx.clearRect(0, 0, width, height);

      // Traits : plus marqués quand ils touchent la zone du curseur.
      ctx.lineWidth = 1;
      for (let i = 0; i < dots.length; i++) {
        const a = dots[i];
        const nearA = Math.hypot(a.x - mouseX, a.y - mouseY) < HOVER_RADIUS;
        for (let j = i + 1; j < dots.length; j++) {
          const b = dots[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d >= LINK_DISTANCE) continue;
          const nearB = Math.hypot(b.x - mouseX, b.y - mouseY) < HOVER_RADIUS;
          const hot = nearA || nearB;
          ctx.strokeStyle = hot ? highlight : lineColor;
          ctx.globalAlpha = (1 - d / LINK_DISTANCE) * (hot ? 0.8 : 0.35);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Points : ceux proches du curseur grossissent et prennent la couleur de survol.
      for (const p of dots) {
        const d = Math.hypot(p.x - mouseX, p.y - mouseY);
        const intensity = Math.max(0, 1 - d / HOVER_RADIUS);
        ctx.globalAlpha = 0.6 + 0.4 * intensity;
        ctx.fillStyle = intensity > 0 ? highlight : accent;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.6 + 1.8 * intensity, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const step = () => {
      for (const p of dots) {
        // Léger écart des points proches du curseur.
        const dx = p.x - mouseX;
        const dy = p.y - mouseY;
        const d = Math.hypot(dx, dy);
        if (d < HOVER_RADIUS && d > 0) {
          const push = (1 - d / HOVER_RADIUS) * 0.05;
          p.vx += (dx / d) * push;
          p.vy += (dy / d) * push;
        }
        const speed = Math.hypot(p.vx, p.vy);
        if (speed > MAX_SPEED) { p.vx = (p.vx / speed) * MAX_SPEED; p.vy = (p.vy / speed) * MAX_SPEED; }
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < 0 || p.x > width) p.vx = -p.vx;
        if (p.y < 0 || p.y > height) p.vy = -p.vy;
        p.x = Math.min(Math.max(p.x, 0), width);
        p.y = Math.min(Math.max(p.y, 0), height);
      }
      draw();
      frame = requestAnimationFrame(step);
    };

    const start = () => {
      if (!reduceMotion && !frame && !document.hidden) frame = requestAnimationFrame(step);
    };
    const stop = () => { cancelAnimationFrame(frame); frame = 0; };

    const resize = () => {
      const rect = parent.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Plus de points sur grande surface ; plafonné pour que les traits restent fluides.
      const count = Math.round(Math.min(140, Math.max(30, (width * height) / 9000)));
      dots = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.45,
      }));
      draw();
    };

    const onPointerMove = (event: PointerEvent) => {
      const rect = parent.getBoundingClientRect();
      mouseX = event.clientX - rect.left;
      mouseY = event.clientY - rect.top;
      // Avec animation, la boucle redessine déjà ; sans animation, on redessine à la demande.
      if (!frame) draw();
    };
    const onPointerLeave = () => {
      mouseX = -9999;
      mouseY = -9999;
      if (!frame) draw();
    };

    const onVisibility = () => { if (document.hidden) stop(); else start(); };
    const onTheme = () => { if (!frame) draw(); };

    const resizeObserver = new ResizeObserver(() => { resize(); });
    resizeObserver.observe(parent);
    // Le thème clair/sombre change les couleurs : on redessine avec les nouvelles variables.
    const themeObserver = new MutationObserver(onTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    parent.addEventListener('pointermove', onPointerMove);
    parent.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    start();

    return () => {
      stop();
      resizeObserver.disconnect();
      themeObserver.disconnect();
      parent.removeEventListener('pointermove', onPointerMove);
      parent.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="dot-field" aria-hidden="true" />;
}
