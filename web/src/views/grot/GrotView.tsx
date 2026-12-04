import { Check, Languages, Mic, MicOff, ShieldAlert, Sprout, Volume2, VolumeX, Wand2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { ChatPanel, type ChatHandle } from '../../components/chat/ChatPanel';
import { PageHeader } from '../../components/layout/PageHeader';
import { detectLang, GROT_HELP, IMPORTANT, parseGrotCommand, resolveTarget, type GrotIntent, type GrotLang } from '../../lib/grotCommands';
import { charDiff, finalBlocks, OPERATION_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, TargetedEdit } from '../../types';
import { GrotAvatar } from './GrotAvatar';
import { useSpeech } from './useSpeech';

const describe = (intent: GrotIntent, target: string, lang: GrotLang): string => {
  const en = lang === 'en';
  switch (intent.kind) {
    case 'run_task':
      return en ? `run the “${intent.label}” task on “${target}”` : `lancer la tâche « ${intent.label} » sur « ${target} »`;
    case 'report':
      return en ? `generate a report from ${target}` : `générer un rapport à partir de ${target}`;
    case 'export':
      return en ? `export “${target}” as ${intent.format.toUpperCase()}` : `exporter « ${target} » au format ${intent.format.toUpperCase()}`;
    case 'bulk':
      return en ? `${intent.action === 'accept_all' ? 'accept' : 'reject'} every pending correction of “${target}”` : `${intent.action === 'accept_all' ? 'accepter' : 'rejeter'} toutes les corrections en attente de « ${target} »`;
    default:
      return en ? 'run this operation' : 'exécuter cette opération';
  }
};

interface Proposal {
  docId: string;
  filename: string;
  label: string;
  edit: TargetedEdit;
  lang: GrotLang;
}

function ProposalCard({ proposal, onDecide, busy }: { proposal: Proposal; onDecide: (action: 'accept' | 'reject') => void; busy: boolean }) {
  const segments = charDiff(proposal.edit.before, proposal.edit.after);
  return (
    <div role="region" aria-label="Proposition de modification" className="w-full rounded-2xl border border-violet-400/50 bg-violet-500/10 p-4 space-y-2">
      <p className="flex items-center gap-2 text-xs font-tech font-bold uppercase tracking-wider text-violet-200">
        <Wand2 className="w-3.5 h-3.5" /> {OPERATION_LABEL[proposal.edit.operation]} · {proposal.label}
      </p>
      <p className="text-[11px] text-slate-400 truncate">{proposal.filename}</p>
      <p className="text-sm leading-relaxed max-h-48 overflow-y-auto">
        {segments.map((seg, i) => (
          <span key={i} className={seg.op === 'equal' ? 'text-slate-200' : seg.op === 'delete' ? 'diff-del rounded px-0.5' : 'diff-ins rounded px-0.5'}>
            {seg.text}
          </span>
        ))}
      </p>
      <p className="text-[11px] text-slate-400">Rien n’est appliqué tant que vous n’avez pas accepté.</p>
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => onDecide('accept')} className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-emerald-400 text-slate-950 font-tech font-bold text-xs uppercase disabled:opacity-50">
          <Check className="w-3.5 h-3.5" /> Appliquer
        </button>
        <button type="button" disabled={busy} onClick={() => onDecide('reject')} className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-white/20 text-slate-200 font-tech font-bold text-xs uppercase disabled:opacity-50">
          <X className="w-3.5 h-3.5" /> Rejeter
        </button>
      </div>
    </div>
  );
}

export function GrotView() {
  const { documents, chatDocIds, setView, openIntelligence, setAnalysis, refreshAnalysis, notify } = useApp();
  const [muted, setMuted] = useState(false);
  const [lang, setLang] = useState<GrotLang>('fr');
  const [, setFrame] = useState(0);
  const [pending, setPending] = useState<{ intent: GrotIntent; text: string; lang: GrotLang } | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [deciding, setDeciding] = useState(false);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const chatRef = useRef<ChatHandle>(null);
  const [replies, setReplies] = useState(0);
  const speech = useSpeech(lang === 'fr' ? 'fr-FR' : 'en-US', () => window.dispatchEvent(new Event('docuhero:grot-voice-start')));

  useEffect(() => {
    if (!speech.speaking && !speech.listening) return;
    const t = setInterval(() => setFrame((f) => f + 1), 90);
    return () => clearInterval(t);
  }, [speech.speaking, speech.listening]);

  const suggestions = useMemo(() => {
    const selected = documents.filter((d) => chatDocIds.includes(d.id));
    const base = lang === 'fr' ? ['Quel est l’objectif principal du document ?', 'Quelles sont les dates clés ?', 'Simplifie la conclusion', 'Montre les résultats', 'Aide'] : ['What is the main goal of the document?', 'What are the key dates?', 'Simplify the conclusion', 'Show results', 'Help'];
    const heading = selected[0]?.headings.find((h) => h.level >= 2)?.text;
    if (heading) base.splice(2, 0, lang === 'fr' ? `Que dit la section « ${heading} » ?` : `What does the “${heading}” section say?`);
    return base;
  }, [documents, chatDocIds, lang]);

  const selection = () => documents.filter((d) => chatDocIds.includes(d.id));

  const execute = async (intent: GrotIntent, l: GrotLang): Promise<string> => {
    const en = l === 'en';
    const docs = selection();
    const doc = docs[0];
    try {
      switch (intent.kind) {
        case 'run_task': {
          setAnalysis(doc.id, await api.runTasks(doc.id, { tasks: [intent.task] }));
          return en ? `Started: the “${intent.label}” task is running on “${doc.filename}”. Follow it in Intelligence documentaire.` : `C’est parti : la tâche « ${intent.label} » s’exécute sur « ${doc.filename} ». Suivez sa progression dans Intelligence documentaire.`;
        }
        case 'report': {
          const report = await api.createReport(docs.map((d) => d.id), '', '');
          return en ? `Drafting of the report “${report.title}” started. Find it in Génération de rapports.` : `Rédaction du rapport « ${report.title} » lancée. Retrouvez-le dans la section Génération de rapports.`;
        }
        case 'export': {
          const { filename } = await api.exportDocument(doc.id, intent.format);
          return en ? `Export done: “${filename}” was downloaded from your validated decisions.` : `Export terminé : « ${filename} » a été téléchargé à partir de vos décisions validées.`;
        }
        case 'bulk': {
          const res = await api.bulk(doc.id, intent.action);
          setAnalysis(doc.id, res);
          if (en) return `${intent.action === 'accept_all' ? 'Every pending correction was accepted' : 'Every pending correction was rejected'} for “${doc.filename}”.`;
          return `${intent.action === 'accept_all' ? 'Toutes les corrections en attente ont été acceptées' : 'Toutes les corrections en attente ont été rejetées'} pour « ${doc.filename} ».`;
        }
        default:
          return en ? 'Unknown operation.' : 'Opération inconnue.';
      }
    } catch (e) {
      return en ? `I could not finish the operation: ${errorText(e)}` : `Je n’ai pas pu terminer l’opération : ${errorText(e)}`;
    }
  };

  const decide = async (action: 'accept' | 'reject') => {
    if (!proposal) return;
    setDeciding(true);
    try {
      setAnalysis(proposal.docId, await api.decideTargetedEdit(proposal.docId, proposal.edit.id, action));
      notify(action === 'accept' ? 'success' : 'info', action === 'accept' ? `Modification appliquée (${proposal.label}) dans « ${proposal.filename} ».` : 'Proposition rejetée : le texte reste inchangé.');
      setProposal(null);
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setDeciding(false);
    }
  };

  const summarize = (payload: AnalysisPayload, filename: string, en: boolean): string => {
    const a = payload.analysis;
    const done = Object.values(a.tasks).filter((r) => r.status === 'done').length;
    if (en) {
      return [
        `Results for “${filename}”:`,
        `• ${done} task(s) completed${a.status === 'running' ? ', one task is still running' : ''}`,
        `• ${payload.counts.total} correction(s): ${payload.counts.pending} pending, ${payload.counts.accepted + payload.counts.manually_edited} applied, ${payload.counts.rejected} rejected`,
        `• ${a.issues.length} inconsistency(ies), ${a.issues.filter((i) => i.status === 'open').length} open`,
        `• Summary: ${a.summary ? 'available' : 'not generated'} · Diagnosis: ${a.comprehension ? a.comprehension.documentType : 'not run'}`,
      ].join('\n');
    }
    return [
      `Résultats pour « ${filename} » :`,
      `• ${done} tâche(s) terminée(s)${a.status === 'running' ? ', une tâche est encore en cours' : ''}`,
      `• ${payload.counts.total} correction(s) : ${payload.counts.pending} en attente, ${payload.counts.accepted + payload.counts.manually_edited} appliquée(s), ${payload.counts.rejected} rejetée(s)`,
      `• ${a.issues.length} incohérence(s), dont ${a.issues.filter((i) => i.status === 'open').length} ouverte(s)`,
      `• Résumé : ${a.summary ? 'disponible' : 'non généré'} · Diagnostic : ${a.comprehension ? a.comprehension.documentType : 'non réalisé'}`,
    ].join('\n');
  };

  const interceptor = async (question: string): Promise<string | null> => {
    const intent = parseGrotCommand(question);
    const current = pendingRef.current;
    const l = intent && (intent.kind === 'confirm' || intent.kind === 'cancel') && current ? current.lang : detectLang(question);
    const en = l === 'en';
    if (!intent) {
      if (current) setPending(null);
      return null;
    }
    if (intent.kind === 'confirm') {
      if (!current) return en ? 'No operation is waiting for confirmation.' : 'Aucune opération n’attend de confirmation.';
      setPending(null);
      return execute(current.intent, current.lang);
    }
    if (intent.kind === 'cancel') {
      if (!current) return en ? 'There is nothing to cancel.' : 'Il n’y a rien à annuler.';
      setPending(null);
      return en ? 'Operation cancelled, nothing was changed.' : 'Opération annulée, rien n’a été modifié.';
    }
    if (intent.kind === 'help') return GROT_HELP[l];
    if (intent.kind === 'navigate') {
      window.setTimeout(() => (intent.mode ? openIntelligence(intent.mode) : setView(intent.view)), 1400);
      return en ? `Opening “${intent.label}”.` : `J’ouvre la section « ${intent.label} ».`;
    }

    const docs = selection();
    if (docs.length === 0) return en ? 'First select the document in the sources above: I only act on an explicitly chosen document.' : 'Sélectionnez d’abord le document concerné dans les sources ci-dessus : je n’agis que sur un document choisi explicitement.';
    if (intent.kind !== 'report' && docs.length > 1) return en ? 'Several documents are selected: keep only one in the sources so I know which one to act on.' : 'Plusieurs documents sont sélectionnés : gardez-en un seul dans les sources pour que je sache sur lequel agir.';
    const doc = docs[0];

    if (intent.kind === 'results') {
      const payload = await refreshAnalysis(doc.id);
      if (!payload) return en ? 'Unable to read the results of this document.' : 'Impossible de lire les résultats de ce document.';
      return summarize(payload, doc.filename, en);
    }

    if (intent.kind === 'targeted') {
      const payload = await refreshAnalysis(doc.id);
      if (!payload) return en ? 'Unable to load this document.' : 'Impossible de charger ce document.';
      const resolved = resolveTarget(finalBlocks(payload), intent.target);
      if (!resolved) return en ? 'I could not find that passage in the document. Name a paragraph number or an existing section title.' : 'Je ne trouve pas ce passage dans le document. Indiquez un numéro de paragraphe ou le titre d’une section existante.';
      try {
        const res = await api.proposeTargetedEdit(doc.id, { blockId: resolved.block.id, instruction: intent.instruction, operation: intent.operation });
        setAnalysis(doc.id, res);
        setProposal({ docId: doc.id, filename: doc.filename, label: resolved.label, edit: res.edit, lang: l });
        return en ? `“${OPERATION_LABEL[intent.operation]}” proposal ready for: ${resolved.label}. Nothing is applied yet: review it next to the avatar, then apply or reject it.` : `Proposition « ${OPERATION_LABEL[intent.operation]} » prête pour : ${resolved.label}. Rien n’est appliqué : relisez-la à côté de l’avatar, puis appliquez-la ou rejetez-la.`;
      } catch (e) {
        return en ? `I could not prepare the proposal: ${errorText(e)}` : `Je n’ai pas pu préparer la proposition : ${errorText(e)}`;
      }
    }

    if (IMPORTANT.includes(intent.kind)) {
      const target = intent.kind === 'report' ? (en ? `${docs.length} document(s)` : `${docs.length} document(s)`) : doc.filename;
      const text = describe(intent, target, l);
      setPending({ intent, text, lang: l });
      return en ? `Important operation: do you really want to ${text}? Say “yes” to confirm or “no” to cancel.` : `Opération importante : voulez-vous vraiment ${text} ? Dites « oui » pour confirmer ou « non » pour annuler.`;
    }
    return null;
  };

  return (
    <main id="page-grot" className="relative z-10 flex-grow">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 space-y-6">
        <PageHeader kicker="Section 6 · Studio vocal" title="Assistant" accent="GROT" icon={<Sprout className="w-3.5 h-3.5" />} description="Posez vos questions par écrit ou à la voix, en français ou en anglais : GROT répond uniquement à partir des documents sélectionnés, avec leurs sources. Il peut aussi naviguer, lancer des tâches, consulter les résultats et proposer des modifications ciblées, toujours affichées avant application ; les opérations importantes demandent votre confirmation." />

        <div className="grid lg:grid-cols-[360px_1fr] gap-6 items-start">
          <div className="rounded-3xl bg-[#0B1121]/90 border border-emerald-400/30 p-6 flex flex-col items-center gap-4">
            <GrotAvatar speaking={speech.speaking} listening={speech.listening} level={speech.level} replyKey={replies} />
            <div className="text-center min-h-[40px]">
              <div className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-emerald-200">{speech.listening ? (lang === 'fr' ? 'J’écoute…' : 'Listening…') : speech.speaking ? 'GROT parle' : 'Prêt'}</div>
              {speech.interim && <p className="text-sm text-slate-300 italic mt-1">« {speech.interim} »</p>}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => (speech.listening ? speech.stopListening() : speech.listen((text) => void chatRef.current?.ask(text)))}
                disabled={!speech.supported.recognition}
                aria-pressed={speech.listening}
                className={`inline-flex items-center gap-2 px-5 py-3 rounded-2xl font-tech font-bold text-sm uppercase tracking-wider transition-all disabled:opacity-40 ${speech.listening ? 'bg-rose-500 text-white shadow-[0_0_25px_rgba(244,63,94,0.5)]' : 'bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950'}`}
              >
                {speech.listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                {speech.listening ? 'Arrêter' : 'Parler'}
              </button>
              <button type="button" onClick={() => setLang((x) => (x === 'fr' ? 'en' : 'fr'))} className="inline-flex items-center gap-1.5 px-3 py-3 rounded-2xl border border-white/15 text-slate-300 hover:text-white font-tech font-bold text-xs uppercase" title="Langue de la reconnaissance et de la voix de GROT" aria-label={`${lang.toUpperCase()} — langue vocale : ${lang === 'fr' ? 'français' : 'anglais'}`}>
                <Languages className="w-5 h-5" /> {lang.toUpperCase()}
              </button>
              <button type="button" onClick={() => (muted ? setMuted(false) : (speech.stopSpeaking(), setMuted(true)))} aria-pressed={muted} className="inline-flex items-center gap-1.5 px-3 py-3 rounded-2xl border border-white/15 text-slate-300 hover:text-white" title={muted ? 'Activer la voix' : 'Couper la voix'} aria-label={muted ? 'Activer la voix' : 'Couper la voix'}>
                {muted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
            </div>
            {!speech.supported.recognition && <p className="text-xs text-amber-200 text-center">Reconnaissance vocale indisponible dans ce navigateur : utilisez la saisie texte, toutes les commandes y fonctionnent aussi.</p>}
            {speech.error && (
              <p className="text-xs text-rose-300 text-center" role="alert">
                {speech.error}
              </p>
            )}
            {proposal && <ProposalCard proposal={proposal} busy={deciding} onDecide={(a) => void decide(a)} />}
            {pending && (
              <div role="alertdialog" aria-label="Confirmation requise" className="w-full rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4 space-y-2">
                <p className="flex items-start gap-2 text-sm text-amber-100">
                  <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" /> Confirmer : {pending.text} ?
                </p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => void chatRef.current?.ask(pending.lang === 'en' ? 'yes' : 'oui')} className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-tech font-bold text-xs uppercase">
                    <Check className="w-3.5 h-3.5" /> Confirmer
                  </button>
                  <button type="button" onClick={() => void chatRef.current?.ask(pending.lang === 'en' ? 'no' : 'non')} className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-white/20 text-slate-200 font-tech font-bold text-xs uppercase">
                    <X className="w-3.5 h-3.5" /> Annuler
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-3xl bg-[#0B1121]/90 border border-white/10 p-6 h-[640px] flex flex-col">
            <ChatPanel ref={chatRef} suggestions={suggestions} interceptor={interceptor} onAssistant={(m) => {
              setReplies((n) => n + 1);
              if (!muted && speech.supported.synthesis) speech.speak(m.content);
            }} placeholder="Question ou commande, en français ou en anglais (« aide », « help »)…" />
          </div>
        </div>
      </div>
    </main>
  );
}
