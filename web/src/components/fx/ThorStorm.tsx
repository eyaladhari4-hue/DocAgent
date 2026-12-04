import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';

interface StormState {
  active: boolean;
  originX: number;
  originY: number;
  status: string;
  calm: boolean;
  start: (x: number, y: number, status: string, calm?: boolean) => void;
  setStatus: (status: string) => void;
  stop: () => void;
}

export const useStorm = create<StormState>((set) => ({
  active: false,
  originX: 0,
  originY: 0,
  status: '',
  calm: false,
  start: (originX, originY, status, calm = false) => set({ active: true, originX, originY, status, calm }),
  setStatus: (status) => set({ status }),
  stop: () => set({ active: false }),
}));

interface Sheet {
  x: number;
  y: number;
  heightRatio: number;
  verticalSpeed: number;
  w: number;
  h: number;
  orbitAngle: number;
  orbitSpeed: number;
  angle: number;
  spin: number;
  flutterPhase: number;
  flutterSpeed: number;
  zDepth: number;
}

interface Dust {
  x: number;
  y: number;
  heightRatio: number;
  orbitAngle: number;
  orbitSpeed: number;
  radiusSpread: number;
  size: number;
  alpha: number;
  isCyanSpark: boolean;
}

interface Bolt {
  segments: { x1: number; y1: number; x2: number; y2: number }[];
  alpha: number;
}

function runStorm(canvas: HTMLCanvasElement, originX: number, originY: number): () => void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => undefined;
  const resize = () => {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  const COUNT = 55;
  const sheets: Sheet[] = Array.from({ length: COUNT }, (_, i) => {
    const heightRatio = (i / COUNT) * 0.92 + Math.random() * 0.08;
    const scale = (0.55 + heightRatio * 0.65) * (Math.random() * 0.3 + 0.85);
    return {
      x: originX,
      y: originY,
      heightRatio,
      verticalSpeed: (Math.random() * 0.004 + 0.002) * (Math.random() > 0.5 ? 1 : -1),
      w: 78 * scale,
      h: 108 * scale,
      orbitAngle: (i / COUNT) * Math.PI * 6 + Math.random() * 0.5,
      orbitSpeed: (0.11 - heightRatio * 0.04) * (Math.random() * 0.35 + 0.85),
      angle: (Math.random() - 0.5) * 1.4,
      spin: (Math.random() - 0.5) * 0.14,
      flutterPhase: Math.random() * Math.PI * 2,
      flutterSpeed: Math.random() * 0.18 + 0.08,
      zDepth: 0,
    };
  });

  const dust: Dust[] = Array.from({ length: 280 }, () => {
    const hRatio = Math.random();
    return {
      x: originX + (Math.random() - 0.5) * 240,
      y: originY + (Math.random() - 0.5) * 240,
      heightRatio: hRatio,
      orbitAngle: Math.random() * Math.PI * 2,
      orbitSpeed: (0.09 - hRatio * 0.035) * (Math.random() * 0.5 + 0.75),
      radiusSpread: 0.35 + Math.random() * 0.95,
      size: Math.random() * 5.2 + 1.4,
      alpha: Math.random() * 0.55 + 0.18,
      isCyanSpark: Math.random() > 0.84,
    };
  });

  const bands = Array.from({ length: 18 }, (_, i) => ({
    heightRatio: i / 17,
    phase: Math.random() * Math.PI * 2,
    speed: 0.06 + (1 - i / 17) * 0.05,
    thickness: 14 + (i / 17) * 26,
    opacity: 0.06 + Math.random() * 0.07,
  }));

  let bolts: Bolt[] = [];
  let frame = 0;
  let raf = 0;

  const spawnBolt = () => {
    const targetAngle = Math.random() * Math.PI * 2;
    const maxDist = Math.max(canvas.width, canvas.height) * 0.85;
    const endX = originX + Math.cos(targetAngle) * maxDist;
    const endY = originY + Math.sin(targetAngle) * maxDist;
    const segments: Bolt['segments'] = [];
    let cx = originX;
    let cy = originY;
    const steps = 14;
    for (let i = 1; i <= steps; i++) {
      const p = i / steps;
      const jitter = (1 - p * 0.3) * 65;
      const nx = originX + (endX - originX) * p + (Math.random() - 0.5) * jitter;
      const ny = originY + (endY - originY) * p + (Math.random() - 0.5) * jitter;
      segments.push({ x1: cx, y1: cy, x2: nx, y2: ny });
      cx = nx;
      cy = ny;
    }
    bolts.push({ segments, alpha: 1 });
  };

  const render = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    frame++;
    const cx = canvas.width / 2;
    const topY = canvas.height * 0.08;
    const bottomY = canvas.height * 0.92;
    const sway = Math.sin(frame * 0.04) * 35;

    const mist = ctx.createRadialGradient(cx + sway * 0.5, canvas.height * 0.5, 30, cx + sway * 0.5, canvas.height * 0.5, Math.max(canvas.width, canvas.height) * 0.72);
    mist.addColorStop(0, 'rgba(148, 163, 184, 0.24)');
    mist.addColorStop(0.45, 'rgba(100, 116, 139, 0.14)');
    mist.addColorStop(0.75, 'rgba(56, 189, 248, 0.08)');
    mist.addColorStop(1, 'rgba(4, 7, 17, 0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const band of bands) {
      band.phase += band.speed;
      const radius = (55 + Math.pow(band.heightRatio, 1.25) * (canvas.width * 0.44)) * 0.82;
      const bx = cx + sway * band.heightRatio;
      const by = bottomY - band.heightRatio * (bottomY - topY);
      ctx.save();
      ctx.strokeStyle = `rgba(203, 213, 225, ${band.opacity})`;
      ctx.lineWidth = band.thickness;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.ellipse(bx, by, radius, radius * 0.16, Math.sin(band.phase) * 0.06, band.phase, band.phase + Math.PI * 1.45);
      ctx.stroke();
      ctx.restore();
    }

    for (const p of dust) {
      p.orbitAngle += p.orbitSpeed;
      const funnel = (55 + Math.pow(p.heightRatio, 1.25) * (canvas.width * 0.46)) * p.radiusSpread;
      const centerX = cx + sway * p.heightRatio;
      const tx = centerX + Math.cos(p.orbitAngle) * funnel;
      const ty = bottomY - p.heightRatio * (bottomY - topY) + Math.sin(p.orbitAngle) * (funnel * 0.18);
      p.x += (tx - p.x) * 0.14;
      p.y += (ty - p.y) * 0.14;
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      if (p.isCyanSpark) {
        ctx.fillStyle = `rgba(0, 240, 255, ${p.alpha + 0.15})`;
        ctx.shadowColor = '#00F0FF';
        ctx.shadowBlur = 8;
      } else {
        ctx.fillStyle = `rgba(226, 232, 240, ${p.alpha})`;
      }
      ctx.fill();
      ctx.restore();
    }

    if (frame <= 3 || frame % 5 === 0) {
      spawnBolt();
      if (Math.random() > 0.35) spawnBolt();
    }
    for (const bolt of bolts) {
      ctx.save();
      ctx.strokeStyle = `rgba(0, 240, 255, ${bolt.alpha})`;
      ctx.shadowColor = '#00F0FF';
      ctx.shadowBlur = 28;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      bolt.segments.forEach((seg, i) => {
        if (i === 0) ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
      });
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 255, ${bolt.alpha})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
      bolt.alpha -= 0.075;
    }
    bolts = bolts.filter((b) => b.alpha > 0);

    const pulse = 45 + Math.sin(frame * 0.4) * 15;
    const aura = ctx.createRadialGradient(originX, originY, 4, originX, originY, pulse);
    aura.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
    aura.addColorStop(0.4, 'rgba(0, 240, 255, 0.65)');
    aura.addColorStop(1, 'rgba(0, 240, 255, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(originX, originY, pulse, 0, Math.PI * 2);
    ctx.fill();

    for (const s of sheets) {
      s.orbitAngle += s.orbitSpeed;
      s.angle += s.spin;
      s.flutterPhase += s.flutterSpeed;
      s.heightRatio += s.verticalSpeed;
      if (s.heightRatio > 1) {
        s.heightRatio = 1;
        s.verticalSpeed *= -1;
      }
      if (s.heightRatio < 0.04) {
        s.heightRatio = 0.04;
        s.verticalSpeed *= -1;
      }
      const funnel = 65 + Math.pow(s.heightRatio, 1.3) * (canvas.width * 0.44);
      const centerX = cx + sway * s.heightRatio;
      s.zDepth = Math.sin(s.orbitAngle);
      const tx = centerX + Math.cos(s.orbitAngle) * funnel;
      const ty = bottomY - s.heightRatio * (bottomY - topY) + s.zDepth * (funnel * 0.22);
      s.x += (tx - s.x) * 0.12;
      s.y += (ty - s.y) * 0.12;
    }

    for (const s of [...sheets].sort((a, b) => a.zDepth - b.zDepth)) {
      const depthScale = 0.78 + (s.zDepth + 1) * 0.18;
      const bend = 0.62 + Math.abs(Math.sin(s.flutterPhase)) * 0.38;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.scale(depthScale, depthScale * bend);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetX = 6;
      ctx.shadowOffsetY = 10;
      const grad = ctx.createLinearGradient(-s.w / 2, -s.h / 2, s.w / 2, s.h / 2);
      if (s.zDepth < 0) {
        grad.addColorStop(0, '#E2E8F0');
        grad.addColorStop(1, '#CBD5E1');
      } else {
        grad.addColorStop(0, '#FFFFFF');
        grad.addColorStop(0.65, '#F8FAFC');
        grad.addColorStop(1, '#E2E8F0');
      }
      ctx.fillStyle = grad;
      const fold = 14;
      ctx.beginPath();
      ctx.moveTo(-s.w / 2, -s.h / 2);
      ctx.lineTo(s.w / 2 - fold, -s.h / 2);
      ctx.lineTo(s.w / 2, -s.h / 2 + fold);
      ctx.lineTo(s.w / 2, s.h / 2);
      ctx.lineTo(-s.w / 2, s.h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(s.w / 2 - fold, -s.h / 2);
      ctx.lineTo(s.w / 2 - fold, -s.h / 2 + fold);
      ctx.lineTo(s.w / 2, -s.h / 2 + fold);
      ctx.closePath();
      ctx.fill();
      const marginX = -s.w / 2 + 11;
      const lineW = s.w - 24;
      ctx.fillStyle = '#334155';
      ctx.fillRect(marginX, -s.h / 2 + 14, lineW * 0.65, 3.5);
      ctx.fillStyle = '#94A3B8';
      for (let row = 0; row < 6; row++) {
        const factor = row === 5 ? 0.55 : row % 2 === 0 ? 1 : 0.88;
        ctx.fillRect(marginX, -s.h / 2 + 26 + row * 11, lineW * factor, 2.2);
      }
      ctx.restore();
    }

    raf = requestAnimationFrame(render);
  };
  render();

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('resize', resize);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}

function stormHost(): HTMLElement {
  const existing = document.getElementById('thor-storm-host');
  if (existing) return existing;
  const host = document.createElement('div');
  host.id = 'thor-storm-host';
  document.documentElement.appendChild(host);
  return host;
}

export function ThorStorm() {
  const { active, originX, originY, status, calm } = useStorm();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!active || calm || !canvasRef.current) return;
    return runStorm(canvasRef.current, originX, originY);
  }, [active, calm, originX, originY]);

  return createPortal(
    <div id="fullscreen-thor-storm" className={`${active ? '' : 'hidden'} fixed inset-0 z-[100] pointer-events-none overflow-hidden`} aria-hidden={!active}>
      <div id="storm-backdrop" className={`absolute inset-0 bg-[#040711]/55 backdrop-blur-[2px] transition-opacity duration-300 ${active ? 'opacity-100' : 'opacity-0'}`} />
      <canvas id="thor-storm-canvas" ref={canvasRef} className="fixed inset-0 w-full h-full pointer-events-none" />
      <div id="storm-hud-banner" className="relative z-20 mt-24 mx-auto w-fit px-6 py-3 rounded-2xl bg-[#040711]/90 border border-cyan-400/60 shadow-[0_0_30px_rgba(0,240,255,0.45)] text-center">
        <div className="inline-flex items-center gap-2 text-cyan-300 font-tech text-xs uppercase tracking-[0.2em]">
          {!calm && <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />}
          Puissance de Mjölnir Activée
        </div>
        <p id="thor-status-text" role="status" className="font-display font-bold text-sm sm:text-base uppercase tracking-wider text-white mt-0.5">
          {status}
        </p>
      </div>
    </div>,
    stormHost(),
  );
}
