import { Edges } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import type { Mesh, MeshPhysicalMaterial } from 'three';
import { webglAvailable } from '../../lib/hooks';
import { useViewActive } from '../../lib/viewActive';

function Crystal({ scanning }: { scanning: boolean }) {
  const mesh = useRef<Mesh>(null);
  const material = useRef<MeshPhysicalMaterial>(null);
  useFrame((state, delta) => {
    const m = mesh.current;
    if (!m) return;
    const speed = scanning ? 1.7 : 0.45;
    m.rotation.y += delta * speed;
    m.rotation.x = Math.sin(state.clock.elapsedTime * 0.6) * 0.25;
    const pulse = scanning ? 1 + Math.sin(state.clock.elapsedTime * 5) * 0.06 : 1;
    m.scale.setScalar(pulse);
    if (material.current) material.current.emissiveIntensity = scanning ? 0.55 + Math.sin(state.clock.elapsedTime * 5) * 0.35 : 0.25;
  });
  return (
    <mesh ref={mesh} castShadow>
      <octahedronGeometry args={[1.05, 0]} />
      <meshPhysicalMaterial ref={material} color="#c4b5fd" emissive="#7c3aed" emissiveIntensity={0.25} roughness={0.08} metalness={0.15} transmission={0.55} thickness={1.2} clearcoat={1} flatShading />
      <Edges color={scanning ? '#00F0FF' : '#E9D5FF'} threshold={15} />
    </mesh>
  );
}

export function AICrystal3D({ scanning }: { scanning: boolean }) {
  const gl = useMemo(() => webglAvailable(), []);
  const active = useViewActive();
  if (!gl) {
    return (
      <div className="h-36 flex items-center justify-center" aria-hidden="true">
        <div className={`w-14 h-14 rotate-45 rounded-md border border-violet-300/70 bg-gradient-to-br from-violet-300/60 to-cyan-300/40 shadow-[0_0_30px_rgba(168,85,247,0.6)] ${scanning ? 'animate-spin' : 'animate-pulse'}`} />
      </div>
    );
  }
  return (
    <div className="h-36" aria-hidden="true">
      <Canvas frameloop={active ? 'always' : 'never'} camera={{ position: [0, 0, 4.2], fov: 38 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <ambientLight intensity={0.5} />
        <pointLight position={[3, 3, 3]} intensity={40} color="#a855f7" />
        <pointLight position={[-3, -2, 2]} intensity={28} color="#00f0ff" />
        <Crystal scanning={scanning} />
      </Canvas>
    </div>
  );
}
