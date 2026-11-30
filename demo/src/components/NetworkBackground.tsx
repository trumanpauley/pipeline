import { useEffect, useRef } from 'react';

/**
 * Drifting connected nodes, adapted from the experiment site's landing background
 * (same colors and motion). Canvas only; pauses when hidden; still with reduced motion.
 */
const C = {
  node: '#E8EAF0',
  accent: '#8FB5FF',
  areaPerNode: 9000,
  speed: 7,
  wander: 0.25,
  link: 175,
  maxDpr: 1.75,
};

type N = { x: number; y: number; a: number; v: number; r: number; o: number; accent: boolean };
const rand = (a: number, b: number) => a + Math.random() * (b - a);

export function NetworkBackground({ dim = 1 }: { dim?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let w = 0, h = 0, dpr = 1, raf = 0, last = performance.now();
    const start = last;
    let nodes: N[] = [];

    const make = () => {
      const count = Math.max(22, Math.min(w < 600 ? 34 : 52, Math.round((w * h) / C.areaPerNode)));
      nodes = Array.from({ length: count }, (_, i) => ({
        x: rand(0, w), y: rand(0, h), a: rand(0, Math.PI * 2), v: C.speed * rand(0.6, 1.4),
        r: rand(0.8, 2.1), o: rand(0.15, 0.35), accent: i < 3,
      }));
    };
    const resize = () => {
      w = window.innerWidth; h = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, C.maxDpr);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      if (!nodes.length) make();
      if (still) draw(performance.now());
    };
    const draw = (now: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const link = Math.min(C.link, Math.max(90, w * 0.38));
      ctx.lineWidth = 0.6; ctx.strokeStyle = C.node;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i], b = nodes[j];
          const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
          if (d > link) continue;
          const t = 1 - d / link;
          ctx.globalAlpha = (0.04 + 0.08 * t) * Math.min(1, t * 4) * dim;
          const bend = 0.12 * ((i + j) % 2 ? 1 : -1);
          ctx.beginPath(); ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo((a.x + b.x) / 2 - dy * bend, (a.y + b.y) / 2 + dx * bend, b.x, b.y);
          ctx.stroke();
        }
      }
      for (const n of nodes) {
        const breathe = 1 - 0.125 * (1 + Math.sin(now / 1100 + n.x));
        ctx.globalAlpha = (n.accent ? 0.55 : n.o) * breathe * dim;
        ctx.fillStyle = n.accent ? C.accent : C.node;
        ctx.beginPath(); ctx.arc(n.x, n.y, n.accent ? 2.2 : n.r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    };
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      for (const n of nodes) {
        n.a += (Math.random() - 0.5) * 2 * C.wander * dt;
        n.x += Math.cos(n.a) * n.v * dt; n.y += Math.sin(n.a) * n.v * dt;
        if (n.x < -40 || n.x > w + 40) n.a = Math.PI - n.a;
        if (n.y < -40 || n.y > h + 40) n.a = -n.a;
      }
      draw(now);
      canvas.style.opacity = String(Math.min(1, (now - start) / 1800));
      raf = requestAnimationFrame(step);
    };
    const vis = () => {
      cancelAnimationFrame(raf);
      if (document.visibilityState === 'visible' && !still) { last = performance.now(); raf = requestAnimationFrame(step); }
    };
    resize();
    if (still) canvas.style.opacity = '1'; else { canvas.style.opacity = '0'; raf = requestAnimationFrame(step); }
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [dim]);

  return <canvas ref={ref} className="network-canvas" aria-hidden="true" />;
}
