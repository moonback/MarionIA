import { useEffect, useRef } from 'react';

type Dot = { x: number; y: number; vx: number; vy: number };

const LINK_DISTANCE = 130;

/**
 * Fond décoratif : des points qui dérivent lentement et se relient par des traits.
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

    const draw = () => {
      const style = getComputedStyle(canvas);
      const dotColor = style.getPropertyValue('--accent').trim() || '#3b82f6';
      const lineColor = style.getPropertyValue('--muted').trim() || '#888';
      ctx.clearRect(0, 0, width, height);
      ctx.lineWidth = 1;
      ctx.strokeStyle = lineColor;
      for (let i = 0; i < dots.length; i++) {
        for (let j = i + 1; j < dots.length; j++) {
          const d = Math.hypot(dots[i].x - dots[j].x, dots[i].y - dots[j].y);
          if (d >= LINK_DISTANCE) continue;
          ctx.globalAlpha = (1 - d / LINK_DISTANCE) * 0.35;
          ctx.beginPath();
          ctx.moveTo(dots[i].x, dots[i].y);
          ctx.lineTo(dots[j].x, dots[j].y);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = dotColor;
      for (const p of dots) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const step = () => {
      for (const p of dots) {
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
        vx: (Math.random() - 0.5) * 0.3,
        vy: (Math.random() - 0.5) * 0.3,
      }));
      draw();
    };

    const onVisibility = () => { if (document.hidden) stop(); else start(); };
    const onTheme = () => { if (!frame) draw(); };

    const resizeObserver = new ResizeObserver(() => { resize(); });
    resizeObserver.observe(parent);
    // Le thème clair/sombre change les couleurs : on redessine avec les nouvelles variables.
    const themeObserver = new MutationObserver(onTheme);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    document.addEventListener('visibilitychange', onVisibility);
    start();

    return () => {
      stop();
      resizeObserver.disconnect();
      themeObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return <canvas ref={ref} className="dot-field" aria-hidden="true" />;
}
