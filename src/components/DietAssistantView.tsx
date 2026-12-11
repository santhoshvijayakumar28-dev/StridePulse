import { useMemo, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2, Utensils } from 'lucide-react';
import { generateDietPlanApi, parseMealApi } from '../lib/aiClient';
import type { ParsedMealResponse } from '../lib/aiClient';
import { todayISO } from '../lib/apiService';
import type {
  AthleteContextSnapshot,
  AthleteProfile,
  DietPlanSuggestion,
  DietPreference,
  MealLogRecord,
  MealTiming,
} from '../types';
import { DIET_PREFERENCES } from '../types';

const FUEL_BOWL_IMG = '/src/assets/images/athlete_fuel_bowl_1796719780037.jpg';

interface DietAssistantViewProps {
  profile: AthleteProfile;
  meals: MealLogRecord[];
  recentAvgBurn: number;
  athleteContext: AthleteContextSnapshot;
  onLogMeal: (meal: Omit<MealLogRecord, 'id' | 'userId' | 'createdAt'>) => Promise<void>;
  onDeleteMeal: (id: string) => Promise<void>;
}

const MEAL_TIMINGS: MealTiming[] = ['Pre-Workout', 'Post-Workout', 'Main Meal', 'Snack'];

export function DietAssistantView({
  profile,
  meals,
  recentAvgBurn,
  athleteContext,
  onLogMeal,
  onDeleteMeal,
}: DietAssistantViewProps) {
  const today = todayISO();
  const todayMeals = useMemo(() => meals.filter((m) => m.dateISO === today), [meals, today]);

  const [mealInput, setMealInput] = useState('');
  const [timing, setTiming] = useState<MealTiming>('Post-Workout');
  const [parsing, setParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<ParsedMealResponse | null>(null);
  const [loggingMeal, setLoggingMeal] = useState(false);

  const [dietPref, setDietPref] = useState<DietPreference>(profile.dietPreference);
  const [goalType, setGoalType] = useState('Performance & Glycogen Recovery');
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [dietPlan, setDietPlan] = useState<DietPlanSuggestion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const targets = useMemo(() => {
    if (dietPlan) {
      return {
        calories: dietPlan.dailyCalories,
        proteinG: dietPlan.proteinG,
        carbsG: dietPlan.carbsG,
        fatG: dietPlan.fatG,
        hydrationMl: dietPlan.hydrationMl,
      };
    }
    const baseCals = Math.round(profile.weightKg * 31 + recentAvgBurn);
    return {
      calories: baseCals,
      proteinG: Math.round(profile.weightKg * 1.8),
      carbsG: Math.round((baseCals * 0.5) / 4),
      fatG: Math.round((baseCals * 0.25) / 9),
      hydrationMl: Math.round(profile.weightKg * 38 + 600),
    };
  }, [dietPlan, profile.weightKg, recentAvgBurn]);

  const totals = useMemo(() => {
    return todayMeals.reduce(
      (acc, m) => ({
        calories: acc.calories + m.calories,
        proteinG: acc.proteinG + m.proteinG,
        carbsG: acc.carbsG + m.carbsG,
        fatG: acc.fatG + m.fatG,
        hydrationMl: acc.hydrationMl + m.hydrationMl,
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, hydrationMl: 0 }
    );
  }, [todayMeals]);

  const handleAnalyzeMeal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mealInput.trim()) return;
    setParsing(true);
    setError(null);
    try {
      const result = await parseMealApi({ description: mealInput.trim(), timing });
      setParsedPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse meal nutrition.');
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmMeal = async () => {
    if (!parsedPreview) return;
    setLoggingMeal(true);
    setError(null);
    try {
      await onLogMeal({
        dateISO: today,
        name: parsedPreview.name,
        timing,
        calories: parsedPreview.calories,
        proteinG: parsedPreview.proteinG,
        carbsG: parsedPreview.carbsG,
        fatG: parsedPreview.fatG,
        hydrationMl: parsedPreview.hydrationMl,
        nutritionNote: parsedPreview.nutritionNote,
      });
      setParsedPreview(null);
      setMealInput('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save meal.');
    } finally {
      setLoggingMeal(false);
    }
  };

  const handleGeneratePlan = async () => {
    setGeneratingPlan(true);
    setError(null);
    try {
      const plan = await generateDietPlanApi({
        dietaryPreference: dietPref,
        goalType,
        athleteContext,
      });
      setDietPlan(plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build diet blueprint.');
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleQuickLogRecommended = async (meal: DietPlanSuggestion['dailyMeals'][number]) => {
    setLoggingMeal(true);
    try {
      const mappedTiming: MealTiming = meal.slot.toLowerCase().includes('pre')
        ? 'Pre-Workout'
        : meal.slot.toLowerCase().includes('post')
        ? 'Post-Workout'
        : 'Main Meal';
      await onLogMeal({
        dateISO: today,
        name: meal.title,
        timing: mappedTiming,
        calories: meal.calories,
        proteinG: meal.proteinG,
        carbsG: meal.carbsG,
        fatG: meal.fatG,
        hydrationMl: 450,
        nutritionNote: meal.description.slice(0, 280),
      });
    } finally {
      setLoggingMeal(false);
    }
  };

  const pct = (val: number, max: number) => Math.min(100, Math.round((val / Math.max(1, max)) * 100));

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-zinc-50">
          AI Diet & Fueling Assistant
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Caloric and macro targets dynamically calibrated to your {profile.primarySport} training load (~{recentAvgBurn} kcal avg burn).
        </p>
      </div>

      {error && (
        <div className="bg-rose-950/60 border border-rose-500/30 text-rose-200 text-sm px-4 py-3 rounded-xl">
          {error}
        </div>
      )}

      {/* Daily Macro Targets + Editorial Spotlight */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 studio-card rounded-2xl p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-50">Today’s Fueling Balance</h2>
              <p className="text-xs text-zinc-400 mt-0.5 font-mono tabular-nums">
                {today} · {profile.weightKg} kg athlete · {dietPref}
              </p>
            </div>
            <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-50">
              {totals.calories}{' '}
              <span className="text-sm font-normal text-zinc-400">/ {targets.calories} kcal</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              { label: 'Carbohydrates', val: totals.carbsG, max: targets.carbsG, unit: 'g', color: 'bg-[#C6F135]' },
              { label: 'Protein', val: totals.proteinG, max: targets.proteinG, unit: 'g', color: 'bg-zinc-100' },
              { label: 'Healthy Fats', val: totals.fatG, max: targets.fatG, unit: 'g', color: 'bg-amber-400' },
              { label: 'Hydration', val: totals.hydrationMl, max: targets.hydrationMl, unit: 'ml', color: 'bg-sky-400' },
            ].map((item) => (
              <div key={item.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-300">{item.label}</span>
                  <span className="font-mono tabular-nums text-zinc-400">
                    {item.val} / {item.max} {item.unit}
                  </span>
                </div>
                <div className="h-2 w-full bg-white/[0.07] rounded-full overflow-hidden">
                  <div
                    className={`h-full ${item.color} rounded-full transition-all duration-300`}
                    style={{ width: `${pct(item.val, item.max)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-4 studio-card rounded-2xl overflow-hidden flex flex-col">
          {!imgFailed ? (
            <img
              src={FUEL_BOWL_IMG}
              alt="Balanced athletic recovery meal bowl"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-44 lg:h-full object-cover"
            />
          ) : (
            <div className="w-full h-44 lg:h-full bg-[#121318] flex flex-col items-center justify-center p-6 text-zinc-400 gap-2">
              <Utensils className="w-6 h-6 text-[#C6F135]" />
              <span className="text-xs font-medium">Sport Performance Nutrition</span>
            </div>
          )}
        </div>
      </section>

      {/* Natural Language Meal Logger + Today's Meal Ledger */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 studio-card rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">
              AI Natural-Language Meal Logger
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Describe what you ate in plain English; Gemini estimates macros for one-click logging.
            </p>
          </div>

          <form onSubmit={handleAnalyzeMeal} className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {MEAL_TIMINGS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTiming(t)}
                  className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    timing === t
                      ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-[#C6F135]'
                      : 'border-white/[0.08] text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              value={mealInput}
              onChange={(e) => setMealInput(e.target.value)}
              placeholder="e.g. Two scrambled eggs, toasted sourdough with peanut butter, one banana, and 500ml electrolyte water"
              className="w-full px-3 py-2.5 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
            />

            <button
              type="submit"
              disabled={parsing || !mealInput.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-zinc-100 bg-white/[0.08] hover:bg-white/[0.13] border border-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-40"
            >
              {parsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#C6F135]" />
                  Estimating Macros…
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-[#C6F135]" />
                  Analyze Meal with AI
                </>
              )}
            </button>
          </form>

          {parsedPreview && (
            <div className="pt-4 border-t border-white/[0.08] space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#C6F135]">Parsed Estimate · {timing}</div>
                  <div className="text-sm font-semibold text-zinc-100 mt-0.5">{parsedPreview.name}</div>
                </div>
                <span className="font-mono tabular-nums text-sm font-semibold text-zinc-50">
                  {parsedPreview.calories} kcal
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center bg-[#09090B] border border-white/[0.08] rounded-xl p-2.5">
                <div>
                  <div className="text-[11px] text-zinc-500">Protein</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-zinc-100">
                    {parsedPreview.proteinG}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Carbs</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-zinc-100">
                    {parsedPreview.carbsG}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Fat</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-zinc-100">
                    {parsedPreview.fatG}g
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-zinc-500">Fluid</div>
                  <div className="font-mono tabular-nums text-xs font-semibold text-zinc-100">
                    {parsedPreview.hydrationMl}ml
                  </div>
                </div>
              </div>

              <p className="text-xs text-zinc-400">{parsedPreview.nutritionNote}</p>

              <button
                type="button"
                disabled={loggingMeal}
                onClick={handleConfirmMeal}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                {loggingMeal ? 'Saving Meal…' : 'Confirm & Log Meal'}
              </button>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 studio-card rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
            <h2 className="font-display text-2xl font-bold text-zinc-50">Today’s Meal Log</h2>
            <span className="text-xs font-mono tabular-nums text-zinc-400">
              {todayMeals.length} entries
            </span>
          </div>

          {todayMeals.length === 0 ? (
            <div className="p-8 text-center text-sm text-zinc-400">
              No meals logged today yet. Describe a meal on the left or generate a fueling blueprint below.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {todayMeals.map((m) => (
                <div key={m.id} className="px-5 py-4 flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-[#C6F135]">{m.timing}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{m.calories} kcal</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        P {m.proteinG}g / C {m.carbsG}g / F {m.fatG}g
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-zinc-100">{m.name}</div>
                    {m.nutritionNote && (
                      <p className="text-xs text-zinc-400 leading-relaxed">{m.nutritionNote}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteMeal(m.id)}
                    title="Remove meal"
                    className="p-1.5 text-zinc-500 hover:text-rose-400 transition-colors cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* AI Training-Day Fueling Blueprint */}
      <section className="studio-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">
              AI Training-Day Fueling Blueprint
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Generate pre-workout, intra-workout, and recovery meals tailored to your sport and dietary style.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={dietPref}
              onChange={(e) => setDietPref(e.target.value as DietPreference)}
              className="px-3 py-2 text-xs font-medium bg-[#09090B] text-zinc-200 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
            >
              {DIET_PREFERENCES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={goalType}
              onChange={(e) => setGoalType(e.target.value)}
              className="px-3 py-2 text-xs font-medium bg-[#09090B] text-zinc-200 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
            >
              <option value="Performance & Glycogen Recovery">Performance & Glycogen Recovery</option>
              <option value="Lean Muscle & Power Gain">Lean Muscle & Power Gain</option>
              <option value="Race-Week Carb Loading">Race-Week Carb Loading</option>
              <option value="Body Recomposition (Mild Deficit)">Body Recomposition</option>
            </select>

            <button
              type="button"
              disabled={generatingPlan}
              onClick={handleGeneratePlan}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {generatingPlan ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Generating Plan…
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate Fueling Plan
                </>
              )}
            </button>
          </div>
        </div>

        {dietPlan && (
          <div className="space-y-5 pt-4 border-t border-white/[0.08]">
            <p className="text-sm text-zinc-300 leading-relaxed">{dietPlan.rationale}</p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[
                { title: 'Pre-Workout Fuel', body: dietPlan.preWorkout },
                { title: 'Intra-Workout Hydration', body: dietPlan.intraWorkout },
                { title: 'Post-Workout Recovery', body: dietPlan.postWorkout },
              ].map((block) => (
                <div
                  key={block.title}
                  className="bg-[#09090B] border border-white/[0.08] rounded-xl p-4 space-y-1"
                >
                  <div className="text-xs font-semibold text-[#C6F135]">{block.title}</div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{block.body}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {dietPlan.dailyMeals.map((m, i) => (
                <div
                  key={`${m.slot}-${i}`}
                  className="bg-[#09090B] border border-white/[0.08] rounded-xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span className="font-semibold text-[#C6F135]">{m.slot}</span>
                      <span className="font-mono tabular-nums font-semibold text-zinc-100">
                        {m.calories} kcal
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold text-zinc-50">{m.title}</h4>
                    <p className="text-xs text-zinc-400 leading-relaxed">{m.description}</p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.07]">
                    <span className="font-mono tabular-nums text-[11px] text-zinc-400">
                      P {m.proteinG}g · C {m.carbsG}g · F {m.fatG}g
                    </span>
                    <button
                      type="button"
                      disabled={loggingMeal}
                      onClick={() => handleQuickLogRecommended(m)}
                      className="text-xs font-semibold text-[#C6F135] hover:text-[#d8fa66] cursor-pointer"
                    >
                      + Log Meal
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
