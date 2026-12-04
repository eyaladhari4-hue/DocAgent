import { useEffect, useRef } from 'react';
import { useA11y, useReducedMotion } from '../../lib/a11y/settings';
import { POWER_MODES } from '../../lib/modes';
import { useApp } from '../../store/app';

interface Particle {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  alpha: number;
}

export function Background() {
  const mode = useApp((s) => s.mode);
  const cfg = POWER_MODES[mode];
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorRef = useRef(cfg.color);
  colorRef.current = cfg.color;
  const reduced = useReducedMotion();
  const simple = useA11y((s) => s.settings.simplifiedNavigation || s.settings.highContrast);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || reduced || simple) return;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener('resize', resize);
    const particles: Particle[] = Array.from({ length: 45 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: Math.random() * 1.8 + 0.5,
      vx: (Math.random() - 0.5) * 0.35,
      vy: -Math.random() * 0.45 - 0.1,
      alpha: Math.random() * 0.6 + 0.2,
    }));
    let raf = 0;
    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = colorRef.current;
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.y < 0) p.y = canvas.height;
        if (p.x < 0) p.x = canvas.width;
        if (p.x > canvas.width) p.x = 0;
        ctx.globalAlpha = p.alpha;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(animate);
    };
    animate();
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [reduced, simple]);

  return (
    <div className="fixed inset-0 pointer-events-none z-0" aria-hidden="true">
      <div className="absolute inset-0 bg-cyber-grid" />
      <div id="ambient-orb-1" className="absolute -top-32 -left-32 w-[520px] h-[520px] rounded-full blur-[130px] opacity-25 transition-colors duration-700" style={{ background: cfg.orb1 }} />
      <div id="ambient-orb-2" className="absolute top-1/3 -right-24 w-[480px] h-[480px] rounded-full blur-[140px] opacity-20 transition-colors duration-700" style={{ background: cfg.orb2 }} />
      <canvas id="particles-canvas" ref={canvasRef} className="absolute inset-0 w-full h-full opacity-60" />
    </div>
  );
}
