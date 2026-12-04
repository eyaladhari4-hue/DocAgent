import { api } from '../api/client';
import { useApp } from '../store/app';

export function pendingWork(): string[] {
  const state = useApp.getState();
  const reasons: string[] = [];
  if (Object.values(state.analyses).some((a) => a.analysis.status === 'running')) reasons.push('un traitement de document est en cours');
  if (Object.values(state.analyses).some((a) => a.analysis.targetedEdits.some((e) => e.status === 'pending'))) reasons.push('des modifications proposées attendent votre décision');
  return reasons;
}

export async function performLogout(onTransition?: () => void): Promise<void> {
  await api.logout().catch(() => undefined);
  onTransition?.();
  window.setTimeout(() => {
    window.location.hash = '#/connexion';
    window.location.reload();
  }, onTransition ? 650 : 0);
}
