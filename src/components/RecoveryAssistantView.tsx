import { useState } from 'react';
import { HeartPulse, Loader2, Sparkles, CheckCircle2, AlertCircle, ShieldAlert } from 'lucide-react';
import { generateRecoveryBriefApi } from '../lib/aiClient';
import { todayISO } from '../lib/apiService';
import type { AthleteContextSnapshot, RecoveryLogRecord } from '../types';
import { SORE_MUSCLE_AREAS } from '../types';

interface RecoveryAssistantViewProps {
  recoveryLogs: RecoveryLogRecord[];
  athleteContext: AthleteContextSnapshot;
  onSaveRecovery: (
    data: Omit<RecoveryLogRecord, 'id' | 'userId' | 'createdAt'>
  ) => Promise<void>;
}

export function RecoveryAssistantView({
  recoveryLogs,
  athleteContext,
  onSaveRecovery,
}: RecoveryAssistantViewProps) {
  const [sleepHours, setSleepHours] = useState(7.5);
  const [restingHr, setRestingHr] = useState(55);
  const [soreness, setSoreness] = useState(4);
  const [energy, setEnergy] = useState(7);
  const [stress, setStress] = useState(4);
  const [soreAreas, setSoreAreas] = useState<string[]>(['Calves']);
  const [notes, setNotes] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latest = recoveryLogs[0] || null;

  const toggleArea = (area: string) => {
    setSoreAreas((prev) =>
      prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAnalyzing(true);
    setError(null);
    try {
      const brief = await generateRecoveryBriefApi({
        checkIn: {
          sleepHours,
          restingHr,
          soreness,
          energy,
          stress,
          soreAreas,
          notes: notes.trim(),
        },
        athleteContext,
      });

      await onSaveRecovery({
        dateISO: todayISO(),
        sleepHours,
        restingHr,
        soreness,
        energy,
        stress,
        soreAreas,
        notes: notes.trim(),
        readinessStatus: brief.readinessStatus,
        readinessScore: brief.readinessScore,
        headline: brief.headline,
        loadAnalysis: brief.loadAnalysis,
        trainingModification: brief.trainingModification,
        mobilityProtocol: brief.mobilityProtocol,
        sleepAndHydrationTips: brief.sleepAndHydrationTips,
      });
      setNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate recovery protocol.');
    } finally {
      setAnalyzing(false);
    }
  };

  const statusMeta = (status: RecoveryLogRecord['readinessStatus']) => {
    if (status === 'Ready') {
      return {
        color: 'text-emerald-400',
        bg: 'bg-emerald-950/60 border-emerald-500/30',
        Icon: CheckCircle2,
      };
    }
    if (status === 'Recover') {
      return {
        color: 'text-rose-400',
        bg: 'bg-rose-950/60 border-rose-500/30',
        Icon: ShieldAlert,
      };
    }
    return {
      color: 'text-amber-400',
      bg: 'bg-amber-950/60 border-amber-500/30',
      Icon: AlertCircle,
    };
  };

  const inputCls =
    'w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]';

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-zinc-50">
          AI Recovery & Readiness Assistant
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Combine sleep, resting heart rate, and muscle soreness with your recent training workload for safe load adjustments and targeted mobility routines.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleSubmit} className="lg:col-span-5 studio-card rounded-2xl p-5 space-y-5">
          <h2 className="font-display text-2xl font-bold text-zinc-50">Daily Biometric Check-In</h2>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Sleep (hours)</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={16}
                value={sleepHours}
                onChange={(e) => setSleepHours(Number(e.target.value))}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Resting HR (bpm)</label>
              <input
                type="number"
                min={35}
                max={140}
                value={restingHr}
                onChange={(e) => setRestingHr(Number(e.target.value))}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>
          </div>

          <div className="space-y-3">
            {[
              { label: 'Muscle Soreness', val: soreness, set: setSoreness, hint: '1 Fresh — 10 Severe' },
              { label: 'Energy Level', val: energy, set: setEnergy, hint: '1 Depleted — 10 Peak' },
              { label: 'Daily Stress', val: stress, set: setStress, hint: '1 Calm — 10 High' },
            ].map((slider) => (
              <div key={slider.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-300">{slider.label}</span>
                  <span className="font-mono tabular-nums font-semibold text-[#C6F135]">
                    {slider.val}/10
                  </span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={slider.val}
                  onChange={(e) => slider.set(Number(e.target.value))}
                  className="w-full accent-[#C6F135]"
                />
                <div className="text-[11px] text-zinc-500">{slider.hint}</div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-400">Sore or Tight Muscle Areas</label>
            <div className="flex flex-wrap gap-1.5">
              {SORE_MUSCLE_AREAS.map((area) => {
                const active = soreAreas.includes(area);
                return (
                  <button
                    key={area}
                    type="button"
                    onClick={() => toggleArea(area)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                      active
                        ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-[#C6F135]'
                        : 'border-white/[0.08] bg-[#09090B]/60 text-zinc-400 hover:border-white/20 hover:text-zinc-100'
                    }`}
                  >
                    {area}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Notes (Optional)</label>
            <textarea
              rows={2}
              maxLength={400}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Heavy legs after yesterday’s intervals, slight hamstring tightness"
              className={inputCls}
            />
          </div>

          {error && (
            <div className="text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-3 py-2.5 rounded-xl">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={analyzing}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-60"
          >
            {analyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Evaluating Readiness…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Run AI Recovery Analysis
              </>
            )}
          </button>
        </form>

        <div className="lg:col-span-7 space-y-6">
          {!latest ? (
            <div className="studio-card rounded-2xl p-10 text-center space-y-3">
              <HeartPulse className="w-8 h-8 text-zinc-500 mx-auto" />
              <h3 className="font-display text-2xl font-bold text-zinc-50">
                No recovery check-in logged yet
              </h3>
              <p className="text-sm text-zinc-400 max-w-md mx-auto">
                Submit your sleep, resting heart rate, and soreness on the left to receive a customized mobility routine and training load recommendation.
              </p>
            </div>
          ) : (
            (() => {
              const meta = statusMeta(latest.readinessStatus);
              const StatusIcon = meta.Icon;
              return (
                <div className="studio-card rounded-2xl p-6 space-y-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-white/[0.08]">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-xs text-zinc-400 flex-wrap">
                        <span className={`inline-flex items-center gap-1 font-semibold ${meta.color}`}>
                          <StatusIcon className="w-3.5 h-3.5" />
                          {latest.readinessStatus}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{latest.dateISO}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Sleep {latest.sleepHours}h / RHR {latest.restingHr} bpm
                        </span>
                      </div>
                      <h2 className="font-display text-3xl font-extrabold text-zinc-50">
                        {latest.headline}
                      </h2>
                    </div>

                    <div className={`px-4 py-2 rounded-xl border text-right ${meta.bg}`}>
                      <div className="text-[11px] font-medium text-zinc-300">Readiness Score</div>
                      <div className={`font-mono tabular-nums text-2xl font-bold ${meta.color}`}>
                        {latest.readinessScore}/100
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold text-zinc-200">Workload & Biometric Analysis</h3>
                      <p className="text-sm text-zinc-400 leading-relaxed">{latest.loadAnalysis}</p>
                    </div>
                    <div className="space-y-1.5">
                      <h3 className="text-xs font-semibold text-zinc-200">Recommended Load Modification</h3>
                      <p className="text-sm text-zinc-200 leading-relaxed font-medium">
                        {latest.trainingModification}
                      </p>
                    </div>
                  </div>

                  {latest.mobilityProtocol.length > 0 && (
                    <div className="space-y-3 pt-3 border-t border-white/[0.07]">
                      <h3 className="font-display text-xl font-bold text-zinc-50">
                        Targeted Mobility & Stretching Protocol
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {latest.mobilityProtocol.map((item, idx) => (
                          <div
                            key={idx}
                            className="bg-[#09090B] border border-white/[0.08] rounded-xl p-3.5 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-[#C6F135]">{item.targetArea}</span>
                              <span className="font-mono tabular-nums text-zinc-400">{item.duration}</span>
                            </div>
                            <div className="text-sm font-semibold text-zinc-100">{item.exercise}</div>
                            <p className="text-xs text-zinc-400 leading-relaxed">{item.cue}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {latest.sleepAndHydrationTips.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-white/[0.07]">
                      <h3 className="text-xs font-semibold text-zinc-200">
                        Sleep & Recovery Checklist
                      </h3>
                      <ul className="space-y-1.5">
                        {latest.sleepAndHydrationTips.map((tip, idx) => (
                          <li key={idx} className="text-sm text-zinc-400 flex items-start gap-2">
                            <span className="text-emerald-400 font-mono">•</span>
                            <span>{tip}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()
          )}

          {recoveryLogs.length > 1 && (
            <div className="studio-card rounded-2xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-white/[0.08]">
                <h3 className="font-display text-xl font-bold text-zinc-50">Recent Check-In History</h3>
              </div>
              <div className="divide-y divide-white/[0.07]">
                {recoveryLogs.slice(1, 6).map((log) => (
                  <div
                    key={log.id}
                    className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-center gap-2 text-zinc-400 min-w-0">
                      <span className="font-mono tabular-nums text-zinc-200 font-semibold">
                        {log.dateISO}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{log.headline}</span>
                    </div>
                    <div className="font-mono tabular-nums text-zinc-300 shrink-0">
                      {log.readinessStatus} ({log.readinessScore})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
