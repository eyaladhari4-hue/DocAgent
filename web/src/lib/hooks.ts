import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { errorText, useApp } from '../store/app';
import type { DocumentFull } from '../types';
import { useReducedMotion } from './a11y/settings';

export function useAnalysis(documentId: string | null) {
  const payload = useApp((s) => (documentId ? s.analyses[documentId] : undefined));
  const refresh = useApp((s) => s.refreshAnalysis);
  const running = payload?.analysis.status === 'running';

  useEffect(() => {
    if (documentId && !payload) void refresh(documentId);
  }, [documentId, payload, refresh]);

  useEffect(() => {
    if (!documentId || !running) return;
    const timer = setInterval(() => void refresh(documentId), 900);
    return () => clearInterval(timer);
  }, [documentId, running, refresh]);

  return payload;
}

export function useFullDocument(documentId: string | null): { doc: DocumentFull | null; error: string | null } {
  const doc = useApp((s) => (documentId ? (s.fullDocs[documentId] ?? null) : null));
  const load = useApp((s) => s.loadFullDocument);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    if (documentId && !doc) load(documentId).catch((e) => setError(errorText(e)));
  }, [documentId, doc, load]);
  return { doc, error };
}

export function useAnimationFrame(callback: (time: number, dt: number) => void, active = true): void {
  const ref = useRef(callback);
  ref.current = callback;
  const reduced = useReducedMotion();
  useEffect(() => {
    if (!active || reduced) return;
    let id = 0;
    let last = performance.now();
    const loop = (t: number) => {
      ref.current(t, Math.min(64, t - last));
      last = t;
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [active, reduced]);
}


export function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export const formatBytes = (n: number): string => (n < 1024 ? `${n} o` : n < 1048576 ? `${(n / 1024).toFixed(1)} Ko` : `${(n / 1048576).toFixed(1)} Mo`);

export function useTaskRunner(documentId: string | null) {
  const setAnalysis = useApp((s) => s.setAnalysis);
  const notify = useApp((s) => s.notify);
  const [launching, setLaunching] = useState(false);
  const run = async (body: Parameters<typeof api.runTasks>[1]): Promise<boolean> => {
    if (!documentId) return false;
    setLaunching(true);
    try {
      setAnalysis(documentId, await api.runTasks(documentId, body));
      return true;
    } catch (e) {
      notify('error', errorText(e));
      return false;
    } finally {
      setLaunching(false);
    }
  };
  return { run, launching };
}

export function useInterval(callback: () => void, ms: number, active = true): void {
  const ref = useRef(callback);
  ref.current = callback;
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => ref.current(), ms);
    return () => clearInterval(id);
  }, [ms, active]);
}
