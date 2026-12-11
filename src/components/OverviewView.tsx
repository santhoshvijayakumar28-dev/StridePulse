import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, Search, Trash2, Sparkles, ArrowUpRight } from 'lucide-react';
import { RouteMap } from './RouteMap';
import type {
  ActivityRecord,
  AthleteProfile,
  RecoveryLogRecord,
  SportType,
  WorkspaceTab,
} from '../types';
import { SPORTS_LIST } from '../types';
import runningEditorialImg from '../assets/images/running_tempo_editorial_1796837395458.jpg';
import cyclingEditorialImg from '../assets/images/cycling_circuit_editorial_1796837393553.jpg';

interface OverviewViewProps {
  profile: AthleteProfile;
  activities: ActivityRecord[];
  latestRecovery: RecoveryLogRecord | null;
  loading: boolean;
  seeding: boolean;
  onSeedSample: () => void;
  onDeleteActivity: (id: string) => void;
  onNavigate: (tab: WorkspaceTab) => void;
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatPaceOrSpeed(sport: SportType, distanceKm: number, durationSec: number): string {
  if (!distanceKm || distanceKm <= 0 || !durationSec) return '—';
  if (sport === 'Cycling') {
    const kmh = distanceKm / (durationSec / 3600);
    return `${kmh.toFixed(1)} km/h`;
  }
  const secPerKm = durationSec / distanceKm;
  const mins = Math.floor(secPerKm / 60);
  const secs = Math.round(secPerKm % 60);
  return `${mins}:${String(secs).padStart(2, '0')} /km`;
}

export function OverviewView({
  profile,
  activities,
  latestRecovery,
  loading,
  seeding,
  onSeedSample,
  onDeleteActivity,
  onNavigate,
}: OverviewViewProps) {
  const [sportFilter, setSportFilter] = useState<'All' | SportType>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const weeklyStats = useMemo(() => {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffStr = cutoff.toISOString().slice(0, 10);

    const recent = activities.filter((a) => a.dateISO >= cutoffStr);
    const distanceKm = recent.reduce((sum, a) => sum + (a.distanceKm || 0), 0);
    const durationSec = recent.reduce((sum, a) => sum + (a.durationSec || 0), 0);
    const load = recent.reduce(
      (sum, a) => sum + Math.round(((a.durationSec || 0) / 60) * (a.perceivedEffort || 5)),
      0
    );
    const calories = recent.reduce((sum, a) => sum + (a.caloriesBurned || 0), 0);
    return {
      count: recent.length,
      distanceKm: Number(distanceKm.toFixed(1)),
      durationSec,
      load,
      calories,
    };
  }, [activities]);

  const chartData = useMemo(() => {
    const days: { label: string; iso: string; distanceKm: number; load: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dayActs = activities.filter((a) => a.dateISO === iso);
      const distanceKm = Number(
        dayActs.reduce((sum, a) => sum + (a.distanceKm || 0), 0).toFixed(1)
      );
      const load = dayActs.reduce(
        (sum, a) => sum + Math.round(((a.durationSec || 0) / 60) * (a.perceivedEffort || 5)),
        0
      );
      days.push({ label, iso, distanceKm, load });
    }
    return days;
  }, [activities]);

  const filteredActivities = useMemo(() => {
    return activities.filter((act) => {
      if (sportFilter !== 'All' && act.sport !== sportFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hit =
          act.title.toLowerCase().includes(q) ||
          act.sport.toLowerCase().includes(q) ||
          act.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [activities, sportFilter, searchQuery]);

  const goalPct =
    profile.weeklyDistanceGoalKm > 0
      ? Math.min(100, Math.round((weeklyStats.distanceKm / profile.weeklyDistanceGoalKm) * 100))
      : 0;

  const readinessTone =
    latestRecovery?.readinessStatus === 'Ready'
      ? 'text-emerald-400'
      : latestRecovery?.readinessStatus === 'Recover'
      ? 'text-rose-400'
      : 'text-amber-400';

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 studio-card rounded-2xl animate-pulse" />
          ))}
        </div>
        <div className="h-64 studio-card rounded-2xl animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Top 4-Column Telemetry Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="studio-card rounded-2xl p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-zinc-400">7-Day Distance</div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-mono tabular-nums text-3xl font-semibold text-zinc-50">
              {weeklyStats.distanceKm}
            </span>
            <span className="text-sm text-zinc-500">km</span>
          </div>
          <div className="mt-4">
            <div className="h-1.5 w-full bg-white/[0.07] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#C6F135] rounded-full transition-all duration-300"
                style={{ width: `${goalPct}%` }}
              />
            </div>
            <div className="mt-2 text-xs text-zinc-400 font-mono tabular-nums">
              {goalPct}% of {profile.weeklyDistanceGoalKm} km target
            </div>
          </div>
        </div>

        <div className="studio-card rounded-2xl p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-zinc-400">Active Moving Time</div>
          <div className="mt-2.5 font-mono tabular-nums text-3xl font-semibold text-zinc-50">
            {formatDuration(weeklyStats.durationSec)}
          </div>
          <div className="mt-4 text-xs text-zinc-400 font-mono tabular-nums">
            {weeklyStats.count} sessions · {weeklyStats.calories.toLocaleString()} kcal
          </div>
        </div>

        <div className="studio-card rounded-2xl p-5 flex flex-col justify-between">
          <div className="text-xs font-medium text-zinc-400">7-Day Session Load</div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-mono tabular-nums text-3xl font-semibold text-zinc-50">
              {weeklyStats.load}
            </span>
            <span className="text-sm text-zinc-500">AU</span>
          </div>
          <div className="mt-4 text-xs text-zinc-400">
            Duration × perceived effort index
          </div>
        </div>

        <div className="studio-card rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-zinc-400">Recovery Readiness</span>
            <button
              type="button"
              onClick={() => onNavigate('recovery')}
              className="text-xs font-semibold text-[#C6F135] hover:text-[#d8fa66] cursor-pointer whitespace-nowrap"
            >
              Check in
            </button>
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className={`font-display text-3xl font-bold ${latestRecovery ? readinessTone : 'text-zinc-500'}`}>
              {latestRecovery ? latestRecovery.readinessStatus : 'Unlogged'}
            </span>
            {latestRecovery && (
              <span className="font-mono tabular-nums text-sm text-zinc-400">
                {latestRecovery.readinessScore}/100
              </span>
            )}
          </div>
          <div className="mt-4 text-xs text-zinc-400 truncate font-mono tabular-nums">
            {latestRecovery
              ? `Sleep ${latestRecovery.sleepHours}h · RHR ${latestRecovery.restingHr} bpm`
              : 'Log biometrics for daily load advice'}
          </div>
        </div>
      </section>

      {/* Weekly Volume Chart + Quick AI Actions */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <div className="lg:col-span-2 studio-card rounded-2xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-50">
                Weekly Distance & Volume
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Daily logged kilometers across the past 7 days
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-zinc-400">
              Primary: {profile.primarySport}
            </span>
          </div>
          <div className="h-56 w-full mt-auto">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#A1A1AA', fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: '#71717A', fontSize: 12, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  contentStyle={{
                    backgroundColor: '#121318',
                    borderColor: 'rgba(255,255,255,0.12)',
                    borderRadius: '10px',
                    fontSize: '12px',
                    fontFamily: 'JetBrains Mono',
                    color: '#FAFAFA',
                  }}
                />
                <Bar dataKey="distanceKm" name="Distance (km)" fill="#C6F135" radius={[6, 6, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="studio-card rounded-2xl p-6 flex flex-col justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">
              AI Performance Suite
            </h2>
            <p className="text-sm text-zinc-400 mt-2 leading-relaxed">
              Coach, fueling, and recovery intelligence stay synced with every session you log.
            </p>
            <div className="mt-5 divide-y divide-white/[0.07] border-t border-b border-white/[0.07]">
              {[
                { tab: 'coach' as WorkspaceTab, label: 'Ask AI Performance Coach' },
                { tab: 'training' as WorkspaceTab, label: 'Build Sport Training Plan' },
                { tab: 'diet' as WorkspaceTab, label: 'Log Meal & Fueling Targets' },
              ].map((item) => (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => onNavigate(item.tab)}
                  className="w-full py-3.5 flex items-center justify-between text-left text-zinc-200 hover:text-[#C6F135] transition-colors cursor-pointer group"
                >
                  <span className="text-sm font-medium">{item.label}</span>
                  <ArrowUpRight className="w-4 h-4 text-zinc-500 group-hover:text-[#C6F135] transition-colors" />
                </button>
              ))}
            </div>
          </div>

          {!profile.sampleSeeded && activities.length === 0 && (
            <button
              type="button"
              onClick={onSeedSample}
              disabled={seeding}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-zinc-100 bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4 text-[#C6F135]" />
              {seeding ? 'Loading Sample Season…' : 'Load Sample Athlete Season'}
            </button>
          )}
        </div>
      </section>

      {/* Activity Feed */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">Activity Feed</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {filteredActivities.length} logged sessions · Switch to Track Activity to record live GPS routes
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search workouts…"
                className="pl-9 pr-3 py-1.5 text-sm bg-[#121318] text-zinc-100 placeholder:text-zinc-500 border border-white/[0.09] rounded-xl focus:outline-none focus:border-[#C6F135] w-52"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#121318] border border-white/[0.08] rounded-xl overflow-x-auto max-w-full">
              {(['All', ...SPORTS_LIST.slice(0, 5)] as const).map((sp) => (
                <button
                  key={sp}
                  type="button"
                  onClick={() => setSportFilter(sp)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sportFilter === sp
                      ? 'bg-[#C6F135] text-[#09090B] font-semibold'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {sp}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredActivities.length === 0 ? (
          <div className="studio-card rounded-2xl p-10 text-center space-y-4">
            <h3 className="font-display text-2xl font-bold text-zinc-50">
              {activities.length === 0 ? 'No activities recorded yet' : 'No matching workouts'}
            </h3>
            <p className="text-sm text-zinc-400 max-w-md mx-auto">
              {activities.length === 0
                ? 'Start a live GPS workout, try the desktop Route Simulator, or load a sample athlete season to preview routes and AI coaching immediately.'
                : 'Try clearing your search term or selecting All sports.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('track')}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                Record First Activity
              </button>
              {!profile.sampleSeeded && activities.length === 0 && (
                <button
                  type="button"
                  onClick={onSeedSample}
                  disabled={seeding}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-zinc-200 bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                >
                  {seeding ? 'Loading Sample Data…' : 'Load Sample Season'}
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {filteredActivities.map((act) => (
              <article
                key={act.id}
                className="studio-card rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-white/[0.15] transition-colors"
              >
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs text-zinc-400 flex items-center gap-1.5">
                        <span className="font-semibold text-[#C6F135]">{act.sport}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{act.dateISO}</span>
                        <span aria-hidden="true">·</span>
                        <span>RPE {act.perceivedEffort}/10</span>
                      </div>
                      <h3 className="text-lg font-semibold text-zinc-50 mt-1">{act.title}</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteActivity(act.id)}
                      title="Delete activity"
                      className="p-1.5 text-zinc-500 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Key Activity Metrics Row */}
                  <div className="grid grid-cols-4 gap-3 pt-3 pb-1 border-t border-white/[0.07]">
                    <div>
                      <div className="text-[11px] text-zinc-500">Distance</div>
                      <div className="font-mono tabular-nums text-sm font-semibold text-zinc-100 mt-0.5">
                        {act.distanceKm > 0 ? `${act.distanceKm.toFixed(1)} km` : 'Indoor'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Time</div>
                      <div className="font-mono tabular-nums text-sm font-semibold text-zinc-100 mt-0.5">
                        {formatDuration(act.durationSec)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">
                        {act.sport === 'Cycling' ? 'Speed' : 'Pace'}
                      </div>
                      <div className="font-mono tabular-nums text-sm font-semibold text-zinc-100 mt-0.5">
                        {formatPaceOrSpeed(act.sport, act.distanceKm, act.durationSec)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-zinc-500">Elev / HR</div>
                      <div className="font-mono tabular-nums text-sm font-semibold text-zinc-100 mt-0.5">
                        {act.elevationGainM > 0
                          ? `${act.elevationGainM}m`
                          : act.avgHeartRate > 0
                          ? `${act.avgHeartRate} bpm`
                          : `${act.caloriesBurned} kcal`}
                      </div>
                    </div>
                  </div>

                  {act.routePoints && act.routePoints.length >= 2 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-stretch">
                      <div className="sm:col-span-7">
                        <RouteMap points={act.routePoints} heightClass="h-32" interactive={false} />
                      </div>
                      <div className="sm:col-span-5 relative h-32 rounded-xl overflow-hidden border border-white/[0.08] bg-[#09090B]">
                        <img
                          src={act.sport === 'Cycling' ? cyclingEditorialImg : runningEditorialImg}
                          alt={
                            act.sport === 'Cycling'
                              ? 'Cycling workout visual'
                              : 'Running workout visual'
                          }
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover object-center opacity-80"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#09090B]/95 via-[#09090B]/45 to-black/15" />
                        <svg
                          viewBox="0 0 120 56"
                          className="absolute top-1 right-1 w-20 h-10 opacity-35 pointer-events-none"
                          aria-hidden="true"
                        >
                          {act.sport === 'Cycling' ? (
                            <g fill="none" stroke="#C6F135" strokeWidth="1.2">
                              <circle cx="94" cy="24" r="14" />
                              <circle cx="94" cy="24" r="7" strokeDasharray="2 3" />
                            </g>
                          ) : (
                            <g fill="none" stroke="#C6F135" strokeWidth="1.2">
                              <path d="M40 16 C64 16, 80 30, 118 20" />
                              <path d="M52 26 C74 26, 88 38, 118 30" strokeOpacity="0.6" />
                            </g>
                          )}
                        </svg>
                        <div className="absolute bottom-2.5 left-3 right-3">
                          <div className="text-[11px] font-medium text-[#C6F135]">
                            {act.sport === 'Cycling' ? 'Road Circuit' : 'Outdoor Track'}
                          </div>
                          <div className="font-mono tabular-nums text-xs text-zinc-200 mt-0.5">
                            {act.caloriesBurned} kcal
                            {act.avgHeartRate > 0 ? ` · ${act.avgHeartRate} bpm` : ''}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="relative h-20 rounded-xl overflow-hidden border border-white/[0.08] bg-[#0E0F14] px-4 flex items-center justify-between">
                      <div>
                        <div className="text-[11px] font-medium text-[#C6F135]">{act.sport} Session</div>
                        <div className="font-mono tabular-nums text-xs text-zinc-300 mt-0.5">
                          {act.caloriesBurned} kcal · Effort {act.perceivedEffort}/10
                        </div>
                      </div>
                      <svg
                        viewBox="0 0 120 48"
                        className="w-24 h-10 opacity-30 pointer-events-none"
                        aria-hidden="true"
                      >
                        <g fill="none" stroke="#C6F135" strokeWidth="1.3">
                          <path d="M6 34 L26 22 L44 28 L66 12 L88 26 L114 14" />
                          <circle cx="66" cy="12" r="2.5" fill="#C6F135" />
                        </g>
                      </svg>
                    </div>
                  )}

                  {act.notes && (
                    <p className="text-sm text-zinc-400 leading-relaxed">{act.notes}</p>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
