import { Edges, RoundedBox } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useViewActive } from '../../lib/viewActive';
import { drawRune } from '../../lib/runes';

export type AwakeningStep = 1 | 2 | 3 | 4 | 5;

interface SceneProps {
  step: AwakeningStep;
  docTitle: string;
  docLines: string[];
  keywords: string[];
  cardTitles: string[];
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

function canvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const DOC_ROWS = 13;

function DocumentPage({ title, lines, stepRef, startRef }: { title: string; lines: string[]; stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const texture = useMemo(
    () =>
      canvasTexture(512, 680, (ctx) => {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, 512, 680);
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 26px Inter, sans-serif';
        ctx.fillText(title.slice(0, 34), 36, 62);
        ctx.font = '17px Inter, sans-serif';
        ctx.fillStyle = '#334155';
        const rows = lines.flatMap((l) => wrap(ctx, l, 440)).slice(0, DOC_ROWS);
        rows.forEach((row, i) => ctx.fillText(row, 36, 112 + i * 42));
        ctx.strokeStyle = '#cbd5e1';
        ctx.strokeRect(10, 10, 492, 660);
      }),
    [title, lines],
  );
  const mat = useRef<THREE.MeshStandardMaterial>(null);
  const highlights = useRef<THREE.Mesh[]>([]);
  const group = useRef<THREE.Group>(null);

  useFrame((state) => {
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    if (mat.current) {
      const bright = step === 1 ? 0.15 + smooth(clamp01(t / 1.2)) * 0.45 : 0.6;
      mat.current.emissiveIntensity = bright;
      mat.current.opacity = step >= 4 ? Math.max(0.12, 1 - (step === 4 ? t / 1.4 : 1)) : 1;
    }
    const sweep = step === 3 ? (t % 2.4) / 2.4 : -1;
    highlights.current.forEach((m, i) => {
      const row = i / (DOC_ROWS - 1);
      const lit = step === 3 && sweep >= row ? 1 : 0;
      const material = m.material as THREE.MeshBasicMaterial;
      material.opacity += ((step === 3 ? lit * 0.55 : 0) - material.opacity) * 0.12;
    });
    if (group.current) group.current.position.y = step >= 4 ? -0.05 * Math.min(1, t) : 0;
  });

  return (
    <group ref={group} rotation={[-1.15, 0, 0]} position={[0, 0.02, 0.2]}>
      <mesh receiveShadow>
        <planeGeometry args={[2.1, 2.8]} />
        <meshStandardMaterial ref={mat} map={texture} emissive="#ffffff" emissiveMap={texture} emissiveIntensity={0.15} transparent roughness={0.9} />
      </mesh>
      {Array.from({ length: DOC_ROWS }, (_, i) => (
        <mesh
          key={i}
          ref={(m) => {
            if (m) highlights.current[i] = m;
          }}
          position={[0, 1.4 - (112 + i * 42 - 6) * (2.8 / 680), 0.002]}
        >
          <planeGeometry args={[1.85, 0.07]} />
          <meshBasicMaterial color="#00F0FF" transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function RunicCircle({ stepRef, startRef }: { stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const texture = useMemo(
    () =>
      canvasTexture(1024, 1024, (ctx) => {
        ctx.translate(512, 512);
        ctx.strokeStyle = '#7dd3fc';
        ctx.shadowColor = '#00F0FF';
        ctx.shadowBlur = 18;
        ctx.lineWidth = 6;
        for (const r of [480, 430, 300]) {
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.lineWidth = 5;
        const count = 24;
        for (let i = 0; i < count; i++) {
          ctx.save();
          ctx.rotate((i / count) * Math.PI * 2);
          drawRune(ctx, i, -16, -470, 34);
          ctx.restore();
        }
        ctx.lineWidth = 3;
        for (let i = 0; i < 3; i++) {
          ctx.save();
          ctx.rotate((i / 3) * Math.PI * 2);
          ctx.beginPath();
          ctx.ellipse(0, -110, 110, 190, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }),
    [],
  );
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((state, delta) => {
    const m = mesh.current;
    if (!m) return;
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    m.rotation.z += delta * (step >= 3 ? 0.35 : 0.12);
    const material = m.material as THREE.MeshBasicMaterial;
    const target = step === 1 ? smooth(clamp01(t / 1.1)) : step === 5 && t < 0.35 ? 1.6 : 0.95;
    material.opacity += (target - material.opacity) * 0.15;
  });
  return (
    <mesh ref={mesh} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.32, 0]}>
      <planeGeometry args={[5.2, 5.2]} />
      <meshBasicMaterial map={texture} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} color="#a5f3fc" />
    </mesh>
  );
}

function Hammer({ stepRef, startRef }: { stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const group = useRef<THREE.Group>(null);
  const runeTex = useMemo(
    () =>
      canvasTexture(256, 128, (ctx) => {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, 256, 128);
        ctx.strokeStyle = '#00F0FF';
        ctx.shadowColor = '#00F0FF';
        ctx.shadowBlur = 10;
        ctx.lineWidth = 5;
        [2, 10, 11, 4].forEach((r, i) => drawRune(ctx, r, 30 + i * 56, 26, 76));
      }),
    [],
  );
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    const time = state.clock.elapsedTime;
    let y = 2.35 + Math.sin(time * 2) * 0.08;
    let scale = 1;
    if (step === 1) {
      scale = 0.001;
    } else if (step === 2) {
      scale = smooth(clamp01(t / 0.9));
      y = 3.2 - smooth(clamp01(t / 1.2)) * (3.2 - 2.35);
    } else if (step === 5) {
      y = 2.35 - smooth(clamp01(t / 0.55)) * 1.75;
    }
    g.position.y = y;
    g.scale.setScalar(scale);
    g.rotation.y += step === 5 ? 0.002 : 0.012;
    g.rotation.z = step === 5 ? 0 : Math.sin(time * 1.3) * 0.06;
  });
  return (
    <group ref={group} position={[0, 2.35, 0.2]}>
      <RoundedBox args={[1.15, 0.64, 0.64]} radius={0.07} smoothness={3} castShadow position={[0, 0.55, 0]}>
        <meshStandardMaterial color="#9aa8bb" metalness={0.92} roughness={0.32} emissive="#0e7490" emissiveIntensity={0.18} />
        <Edges color="#00F0FF" threshold={20} />
      </RoundedBox>
      {[0.325, -0.325].map((z) => (
        <mesh key={z} position={[0, 0.55, z]} rotation={[0, z < 0 ? Math.PI : 0, 0]}>
          <planeGeometry args={[0.82, 0.38]} />
          <meshBasicMaterial map={runeTex} toneMapped={false} />
        </mesh>
      ))}
      <mesh position={[0, -0.18, 0]} castShadow>
        <cylinderGeometry args={[0.075, 0.085, 1.0, 20]} />
        <meshStandardMaterial color="#7c2d12" roughness={0.85} />
      </mesh>
      {Array.from({ length: 7 }, (_, i) => (
        <mesh key={i} position={[0, 0.2 - i * 0.12, 0]} rotation={[Math.PI / 2, 0, 0.5]}>
          <torusGeometry args={[0.082, 0.012, 6, 20]} />
          <meshStandardMaterial color="#451a03" roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, -0.72, 0]}>
        <cylinderGeometry args={[0.11, 0.1, 0.1, 20]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.3} />
      </mesh>
      <mesh position={[0, -0.86, 0.02]} rotation={[0.3, 0, 0]}>
        <torusGeometry args={[0.12, 0.018, 8, 24]} />
        <meshStandardMaterial color="#78350f" roughness={0.9} />
      </mesh>
      <pointLight position={[0, -1.05, 0.3]} color="#38bdf8" intensity={6} distance={6} />
    </group>
  );
}

function Lightning({ stepRef, hammerY }: { stepRef: React.RefObject<AwakeningStep>; hammerY: number }) {
  const count = 5;
  const segments = 12;
  const lines = useMemo(
    () =>
      Array.from({ length: count }, () => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(segments * 3), 3));
        const material = new THREE.LineBasicMaterial({ color: '#00F0FF', transparent: true, opacity: 0, blending: THREE.AdditiveBlending });
        return new THREE.Line(geometry, material);
      }),
    [],
  );
  const frame = useRef(0);
  useEffect(() => () => lines.forEach((l) => (l.geometry.dispose(), (l.material as THREE.Material).dispose())), [lines]);
  useFrame(() => {
    const step = stepRef.current;
    frame.current++;
    const on = step === 2 || step === 3;
    lines.forEach((line, li) => {
      const mat = line.material as THREE.LineBasicMaterial;
      mat.opacity = on ? (Math.random() > 0.25 ? 0.95 : 0.2) : 0;
      if (!on || frame.current % 4 !== li % 4) return;
      const pos = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a0 = Math.random() * Math.PI * 2;
      const span = 1 + Math.random() * 1.6;
      for (let i = 0; i < segments; i++) {
        const p = i / (segments - 1);
        const a = a0 + p * span;
        const r = 0.75 + Math.sin(p * Math.PI) * 0.35 + (Math.random() - 0.5) * 0.16;
        pos.setXYZ(i, Math.cos(a) * r, hammerY + 0.5 + (Math.random() - 0.5) * 0.6, Math.sin(a) * r * 0.8 + 0.2);
      }
      pos.needsUpdate = true;
    });
  });
  return (
    <>
      {lines.map((l, i) => (
        <primitive key={i} object={l} />
      ))}
    </>
  );
}

function glowSprite(content: { word: string }, color: string): THREE.SpriteMaterial {
  const tex = canvasTexture(256, 64, (ctx) => {
    ctx.shadowColor = color;
    ctx.shadowBlur = 14;
    ctx.font = 'bold 30px Rajdhani, Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(content.word.slice(0, 16), 128, 32);
  });
  return new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
}

function RisingWords({ keywords, stepRef, startRef }: { keywords: string[]; stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const items = useMemo(() => {
    const words = keywords.length ? keywords : ['savoir'];
    return Array.from({ length: 16 }, (_, i) => ({
      material: glowSprite({ word: words[i % words.length] }, i % 2 ? '#a5f3fc' : '#e0f2fe'),
      phase: (i / 16) * Math.PI * 2,
      delay: (i % 8) * 0.18,
      x0: (Math.random() - 0.5) * 1.6,
    }));
  }, [keywords]);
  const refs = useRef<THREE.Sprite[]>([]);
  useEffect(() => () => items.forEach((it) => (it.material.map?.dispose(), it.material.dispose())), [items]);
  useFrame((state) => {
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    items.forEach((it, i) => {
      const s = refs.current[i];
      if (!s) return;
      if (step < 3 || step === 5) {
        s.material.opacity += (0 - s.material.opacity) * 0.2;
        return;
      }
      const local = step === 3 ? clamp01((t - it.delay) / 1.6) : 1;
      const rise = smooth(local);
      const angle = it.phase + state.clock.elapsedTime * 0.9;
      const radius = 1.35 * rise + 0.2;
      const converge = step === 4 ? smooth(clamp01(t / 1.2)) : 0;
      s.position.set(Math.cos(angle) * radius * (1 - converge) + it.x0 * (1 - rise), 0.1 + rise * 2.7 - converge * 1.2, Math.sin(angle) * radius * 0.7 * (1 - converge) + 0.2);
      s.material.opacity = (step === 3 ? local : 1 - converge) * 0.95;
      s.scale.set(0.9, 0.22, 1);
    });
  });
  return (
    <>
      {items.map((it, i) => (
        <sprite
          key={i}
          ref={(s) => {
            if (s) refs.current[i] = s;
          }}
          material={it.material}
        />
      ))}
    </>
  );
}

function HoloCards({ titles, stepRef, startRef }: { titles: string[]; stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const cards = useMemo(
    () =>
      titles.slice(0, 5).map((title, i, arr) => {
        const tex = canvasTexture(320, 200, (ctx) => {
          ctx.fillStyle = 'rgba(8, 15, 32, 0.85)';
          ctx.fillRect(0, 0, 320, 200);
          ctx.strokeStyle = '#00F0FF';
          ctx.lineWidth = 4;
          ctx.strokeRect(4, 4, 312, 192);
          ctx.fillStyle = '#67e8f9';
          ctx.font = 'bold 26px Rajdhani, Inter, sans-serif';
          ctx.fillText(title.toUpperCase().slice(0, 20), 20, 44);
          ctx.fillStyle = 'rgba(226, 232, 240, 0.6)';
          for (let r = 0; r < 4; r++) ctx.fillRect(20, 76 + r * 26, r === 3 ? 160 : 270, 8);
        });
        const angle = ((i - (arr.length - 1) / 2) / Math.max(1, arr.length - 1)) * 1.6;
        return { tex, position: new THREE.Vector3(Math.sin(angle) * 2.3, 1.25 + Math.cos(angle * 2) * 0.15, -Math.cos(angle) * 0.9 + 0.6), rotationY: -angle * 0.8 };
      }),
    [titles],
  );
  const refs = useRef<THREE.Mesh[]>([]);
  const points = useRef<THREE.Points>(null);
  const particleCount = 420;
  const particleData = useMemo(() => {
    const start = new Float32Array(particleCount * 3);
    const target = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.8 + Math.random() * 0.9;
      start.set([Math.cos(a) * r, 2.2 + (Math.random() - 0.5) * 1.4, Math.sin(a) * r * 0.7], i * 3);
      const card = cards[i % Math.max(1, cards.length)];
      if (card) target.set([card.position.x + (Math.random() - 0.5) * 1.0, card.position.y + (Math.random() - 0.5) * 0.6, card.position.z + (Math.random() - 0.5) * 0.1], i * 3);
    }
    return { start, target, current: new Float32Array(start) };
  }, [cards]);
  useEffect(() => () => cards.forEach((c) => c.tex.dispose()), [cards]);

  useFrame((state) => {
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    const converge = step === 4 ? smooth(clamp01(t / 1.3)) : step === 5 ? 1 : 0;
    cards.forEach((_, i) => {
      const m = refs.current[i];
      if (!m) return;
      const appear = step === 4 ? smooth(clamp01((t - 0.5 - i * 0.15) / 0.6)) : step === 5 ? 1 : 0;
      m.scale.setScalar(Math.max(0.001, appear));
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity = appear * (step === 5 && t < 0.4 ? 1 : 0.88);
    });
    const p = points.current;
    if (!p) return;
    const pos = p.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    for (let i = 0; i < arr.length; i++) arr[i] = particleData.start[i] + (particleData.target[i] - particleData.start[i]) * converge + (step === 4 ? (Math.random() - 0.5) * 0.01 : 0);
    pos.needsUpdate = true;
    (p.material as THREE.PointsMaterial).opacity = step === 4 ? 0.9 * (1 - converge * 0.6) : step === 5 ? Math.max(0, 0.4 - t * 0.4) : 0;
  });

  return (
    <>
      <points ref={points}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[particleData.current, 3]} />
        </bufferGeometry>
        <pointsMaterial color="#7dd3fc" size={0.045} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
      </points>
      {cards.map((c, i) => (
        <mesh
          key={i}
          ref={(m) => {
            if (m) refs.current[i] = m;
          }}
          position={c.position}
          rotation={[0, c.rotationY, 0]}
          scale={0.001}
        >
          <planeGeometry args={[1.25, 0.78]} />
          <meshBasicMaterial map={c.tex} transparent opacity={0} side={THREE.DoubleSide} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}

function Beam({ stepRef, startRef }: { stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const mesh = useRef<THREE.Mesh>(null);
  useFrame((state) => {
    const m = mesh.current;
    if (!m) return;
    const step = stepRef.current;
    const t = (state.clock.elapsedTime * 1000 - startRef.current) / 1000;
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.opacity += ((step === 3 ? 0.16 + Math.random() * 0.12 : 0) - mat.opacity) * 0.25;
    const sweep = (t % 2.4) / 2.4;
    m.position.z = 0.2 + 1.1 - sweep * 2.2;
  });
  return (
    <mesh ref={mesh} position={[0, 1.25, 0.2]}>
      <boxGeometry args={[2.2, 1.6, 0.012]} />
      <meshBasicMaterial color="#38bdf8" transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} />
    </mesh>
  );
}

function Rig({ stepRef, startRef }: { stepRef: React.RefObject<AwakeningStep>; startRef: React.RefObject<number> }) {
  const { camera } = useThree();
  const flash = useRef<THREE.PointLight>(null);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    camera.position.x = Math.sin(t * 0.15) * 0.6;
    camera.lookAt(0, 1.25, 0);
    const step = stepRef.current;
    const local = (t * 1000 - startRef.current) / 1000;
    if (flash.current) flash.current.intensity = step === 5 && local < 0.6 ? 120 * (1 - local / 0.6) : 0;
  });
  return <pointLight ref={flash} position={[0, 1.2, 1.4]} color="#7dd3fc" intensity={0} distance={12} />;
}

function SceneContent(props: SceneProps) {
  const stepRef = useRef<AwakeningStep>(props.step);
  const startRef = useRef(0);
  const clock = useThree((s) => s.clock);
  useEffect(() => {
    stepRef.current = props.step;
    startRef.current = clock.elapsedTime * 1000;
  }, [props.step, clock]);
  return (
    <>
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 6, 4]} intensity={1.2} castShadow />
      <Rig stepRef={stepRef} startRef={startRef} />
      <RunicCircle stepRef={stepRef} startRef={startRef} />
      <DocumentPage title={props.docTitle} lines={props.docLines} stepRef={stepRef} startRef={startRef} />
      <Hammer stepRef={stepRef} startRef={startRef} />
      <Lightning stepRef={stepRef} hammerY={2.35} />
      <Beam stepRef={stepRef} startRef={startRef} />
      <RisingWords keywords={props.keywords} stepRef={stepRef} startRef={startRef} />
      <HoloCards titles={props.cardTitles} stepRef={stepRef} startRef={startRef} />
    </>
  );
}

export function KnowledgeScene(props: SceneProps & { onError: () => void }) {
  const active = useViewActive();
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      shadows
      camera={{ position: [0, 2.7, 7.6], fov: 44 }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: true }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          props.onError();
        });
      }}
    >
      <SceneContent {...props} />
    </Canvas>
  );
}
