import { useState } from 'react';
import { Check, Loader2, Sparkles, Clock, Target } from 'lucide-react';
import { generateTrainingPlanApi } from '../lib/aiClient';
import type {
  AthleteContextSnapshot,
  FitnessLevel,
  SportType,
  TrainingPlanRecord,
  TrainingSession,
} from '../types';
import { FITNESS_LEVELS, SPORTS_LIST } from '../types';

interface TrainingPlanViewProps {
  defaultSport: SportType;
  defaultLevel: FitnessLevel;
  defaultGoal: string;
  plans: TrainingPlanRecord[];
  athleteContext: AthleteContextSnapshot;
  onSavePlan: (
    plan: Omit<TrainingPlanRecord, 'id' | 'userId' | 'active' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  onToggleSession: (planId: string, sessions: TrainingSession[]) => Promise<void>;
}

const SPORT_GOAL_PRESETS: Record<SportType, string[]> = {
  Running: ['Sub-45 min 10K', 'Half Marathon Build', '5K Speed & VO2 Max'],
  Cycling: ['100 km Gran Fondo', 'Raise FTP by 15W', 'Climbing Endurance'],
  Triathlon: ['Olympic Distance Prep', 'Sprint Triathlon First-Timer', 'Brick Efficiency'],
  Swimming: ['1500m Open Water Pace', 'Freestyle Threshold Sets', 'Aerobic Technique'],
  Football: ['90-Min Match Conditioning', 'Repeat Sprint Speed & Agility', 'Pre-Season Base'],
  Basketball: ['Vertical Power & Court Agility', '4th-Quarter Stamina', 'Defensive Footwork'],
  Tennis: ['3-Set Match Endurance', 'Explosive Lateral First Step', 'Serve & Core Power'],
  Strength: ['Athletic Hypertrophy & Power', 'Runner Injury-Proof Strength', 'Full-Body Conditioning'],
};

export function TrainingPlanView({
  defaultSport,
  defaultLevel,
  defaultGoal,
  plans,
  athleteContext,
  onSavePlan,
  onToggleSession,
}: TrainingPlanViewProps) {
  const [sport, setSport] = useState<SportType>(defaultSport);
  const [experienceLevel, setExperienceLevel] = useState<FitnessLevel>(defaultLevel);
  const [goal, setGoal] = useState(defaultGoal || SPORT_GOAL_PRESETS[defaultSport][0]);
  const [daysPerWeek, setDaysPerWeek] = useState(5);
  const [targetNotes, setTargetNotes] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);

  const activePlan =
    plans.find((p) => p.id === selectedPlanId) ||
    plans.find((p) => p.active) ||
    plans[0] ||
    null;

  const handleSportChange = (nextSport: SportType) => {
    setSport(nextSport);
    setGoal(SPORT_GOAL_PRESETS[nextSport][0]);
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goal.trim()) return;
    setGenerating(true);
    setError(null);
    try {
      const generated = await generateTrainingPlanApi({
        sport,
        goal: goal.trim(),
        experienceLevel,
        daysPerWeek,
        targetNotes: targetNotes.trim(),
        athleteContext,
      });

      await onSavePlan({
        planTitle: generated.planTitle,
        sport,
        goal: goal.trim(),
        experienceLevel,
        daysPerWeek,
        coachSummary: generated.coachSummary,
        weeklyTargetSummary: generated.weeklyTargetSummary,
        sessions: (generated.sessions ?? []).map((s) => ({
          ...s,
          drills: Array.isArray(s.drills)
            ? s.drills.map((d) => String(d).trim()).filter(Boolean)
            : typeof s.drills === 'string' &&
              s.drills &&
              !['none', 'none.', 'n/a', '-'].includes((s.drills as string).trim().toLowerCase())
            ? (s.drills as string).split(',').map((d) => d.trim()).filter(Boolean)
            : [],
          completed: false,
        })),
      });
      setSelectedPlanId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate training plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSessionCheck = async (idx: number) => {
    if (!activePlan) return;
    const updated = activePlan.sessions.map((s, i) =>
      i === idx ? { ...s, completed: !s.completed } : s
    );
    await onToggleSession(activePlan.id, updated);
  };

  const completedCount = activePlan
    ? activePlan.sessions.filter((s) => s.completed).length
    : 0;
  const totalSessions = activePlan ? activePlan.sessions.length : 0;

  const inputCls =
    'w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]';

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-zinc-50">
          Sport-Specific Training Architect
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Generate structured, periodized 7-day microcycles tailored to your sport, target event, and recent recovery load.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleGenerate} className="lg:col-span-4 studio-card rounded-2xl p-5 space-y-4">
          <h2 className="font-display text-2xl font-bold text-zinc-50">Configure Microcycle</h2>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Target Sport</label>
            <div className="grid grid-cols-2 gap-1.5">
              {SPORTS_LIST.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => handleSportChange(sp)}
                  className={`px-3 py-2 text-xs font-semibold rounded-xl border text-left transition-colors cursor-pointer ${
                    sport === sp
                      ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-[#C6F135]'
                      : 'border-white/[0.08] bg-[#09090B]/60 text-zinc-400 hover:border-white/20 hover:text-zinc-100'
                  }`}
                >
                  {sp}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Primary Performance Goal</label>
            <input
              type="text"
              required
              maxLength={160}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="e.g. Sub-45 min 10K"
              className={inputCls}
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {SPORT_GOAL_PRESETS[sport].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setGoal(preset)}
                  className="text-[11px] font-medium text-zinc-400 hover:text-[#C6F135] bg-white/[0.05] hover:bg-white/[0.09] px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Experience Level</label>
              <select
                value={experienceLevel}
                onChange={(e) => setExperienceLevel(e.target.value as FitnessLevel)}
                className={inputCls}
              >
                {FITNESS_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Active Days / Week</label>
              <select
                value={daysPerWeek}
                onChange={(e) => setDaysPerWeek(Number(e.target.value))}
                className={`${inputCls} font-mono`}
              >
                {[3, 4, 5, 6, 7].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">
              Schedule Notes or Constraints (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={240}
              value={targetNotes}
              onChange={(e) => setTargetNotes(e.target.value)}
              placeholder="e.g. Long session on Sunday, gym access Tue/Thu"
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
            disabled={generating}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-60"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Building Periodized Plan…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Generate 7-Day Plan
              </>
            )}
          </button>
        </form>

        <div className="lg:col-span-8 space-y-5">
          {plans.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <span className="text-xs font-medium text-zinc-500 whitespace-nowrap">Saved Plans:</span>
              {plans.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPlanId(p.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-xl border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activePlan?.id === p.id
                      ? 'border-[#C6F135] bg-[#C6F135] text-[#09090B]'
                      : 'border-white/10 bg-[#121318] text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {p.sport} — {p.goal.slice(0, 24)}
                </button>
              ))}
            </div>
          )}

          {!activePlan ? (
            <div className="studio-card rounded-2xl p-10 text-center space-y-3">
              <Target className="w-8 h-8 text-zinc-500 mx-auto" />
              <h3 className="font-display text-2xl font-bold text-zinc-50">
                No training plan generated yet
              </h3>
              <p className="text-sm text-zinc-400 max-w-md mx-auto">
                Choose a sport and goal on the left to generate a structured 7-day schedule with exact intervals, drills, intensity zones, and recovery tips.
              </p>
            </div>
          ) : (
            <div className="studio-card rounded-2xl overflow-hidden">
              <div className="p-6 border-b border-white/[0.08] space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="text-xs text-zinc-400 flex items-center gap-1.5">
                      <span className="font-semibold text-[#C6F135]">{activePlan.sport}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activePlan.experienceLevel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activePlan.daysPerWeek} active days/wk</span>
                    </div>
                    <h2 className="font-display text-3xl font-extrabold text-zinc-50 mt-1">
                      {activePlan.planTitle}
                    </h2>
                  </div>

                  <div className="text-right">
                    <div className="text-xs text-zinc-500">Weekly Completion</div>
                    <div className="font-mono tabular-nums text-xl font-semibold text-[#C6F135] mt-0.5">
                      {completedCount}/{totalSessions}
                    </div>
                  </div>
                </div>

                <p className="text-sm text-zinc-300 leading-relaxed">{activePlan.coachSummary}</p>
                <div className="text-xs font-mono text-zinc-300 bg-white/[0.04] border border-white/[0.08] rounded-xl px-3.5 py-2.5">
                  Target Volume: {activePlan.weeklyTargetSummary}
                </div>
              </div>

              <div className="divide-y divide-white/[0.07]">
                {activePlan.sessions.map((session, idx) => (
                  <div
                    key={`${session.day}-${idx}`}
                    className={`p-5 transition-colors ${session.completed ? 'bg-white/[0.02]' : ''}`}
                  >
                    <div className="flex items-start gap-4">
                      <button
                        type="button"
                        onClick={() => handleSessionCheck(idx)}
                        aria-label={`Mark ${session.day} session complete`}
                        className={`mt-0.5 w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                          session.completed
                            ? 'bg-emerald-400 border-emerald-400 text-[#09090B]'
                            : 'border-white/20 bg-[#09090B] hover:border-[#C6F135]'
                        }`}
                      >
                        {session.completed && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </button>

                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs text-zinc-400">
                            <span className="font-semibold text-zinc-100">{session.day}</span>
                            <span aria-hidden="true">·</span>
                            <span>{session.sessionType}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-[#C6F135]">{session.intensityZone}</span>
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-zinc-400">
                            <Clock className="w-3.5 h-3.5 text-zinc-500" />
                            {session.durationMin} min
                          </span>
                        </div>

                        <h3
                          className={`text-base font-semibold ${
                            session.completed ? 'line-through text-zinc-500' : 'text-zinc-50'
                          }`}
                        >
                          {session.title}
                        </h3>

                        <p className="text-sm text-zinc-400">{session.focus}</p>

                        {session.drills && session.drills.length > 0 && (
                          <ul className="space-y-1 pt-1">
                            {session.drills.map((drill, dIdx) => (
                              <li key={dIdx} className="text-xs text-zinc-300 flex items-start gap-2">
                                <span className="text-[#C6F135] font-mono mt-0.5">•</span>
                                <span>{drill}</span>
                              </li>
                            ))}
                          </ul>
                        )}

                        {session.recoveryTip && (
                          <p className="text-xs text-zinc-500 pt-1">
                            <span className="font-semibold text-zinc-300">Recovery note:</span>{' '}
                            {session.recoveryTip}
                          </p>
                        )}
                      </div>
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
