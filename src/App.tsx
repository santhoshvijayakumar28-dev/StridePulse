import { useCallback, useEffect, useMemo, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User as FirebaseUser } from 'firebase/auth';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Bot,
  CalendarRange,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Settings,
  Utensils,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OverviewView } from './components/OverviewView';
import { ActivityTrackerView } from './components/ActivityTrackerView';
import { TrainingPlanView } from './components/TrainingPlanView';
import { DietAssistantView } from './components/DietAssistantView';
import { RecoveryAssistantView } from './components/RecoveryAssistantView';
import { SemanticMemoryView } from './components/SemanticMemoryView';
import { CoachChatView } from './components/CoachChatView';
import { embedTextsBatchApi } from './lib/aiClient';
import { auth, googleProvider } from './lib/firebase';
import {
  clearCoachHistory,
  createActivity,
  createMealLog,
  createMemoryChunksBatch,
  createRecoveryLog,
  deleteActivity,
  deleteMealLog,
  deleteMemoryChunk,
  fetchBootstrapData,
  saveCoachMessage,
  saveTrainingPlan,
  seedSampleSeason,
  todayISO,
  toggleTrainingSession,
  updateAthleteProfile,
} from './lib/apiService';
import {
  chunkCustomNote,
  findUnindexedMemoryDrafts,
  serializeActivityToDraft,
  serializeMealToDraft,
  serializePlanToDraft,
  serializeRecoveryToDraft,
} from './lib/ragMemory';
import type { MemoryChunkDraft } from './lib/ragMemory';
import type {
  ActivityRecord,
  AthleteContextSnapshot,
  AthleteProfile,
  CoachMessageRecord,
  DietPreference,
  FitnessLevel,
  MealLogRecord,
  MemoryChunkRecord,
  RecoveryLogRecord,
  RetrievedMemorySource,
  SportType,
  TrainingPlanRecord,
  TrainingSession,
  WorkspaceTab,
} from './types';
import { DIET_PREFERENCES, FITNESS_LEVELS, SPORTS_LIST } from './types';

const HERO_IMG = '/src/assets/images/stride_welcome_runner_1796719779788.jpg';
const AVATAR_IMG = '/src/assets/images/athlete_studio_avatar_1796719780789.jpg';

const NAV_ITEMS: { id: WorkspaceTab; label: string; Icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview & Feed', Icon: LayoutDashboard },
  { id: 'track', label: 'Track Activity', Icon: Activity },
  { id: 'training', label: 'Sport Training', Icon: CalendarRange },
  { id: 'diet', label: 'Diet & Fueling', Icon: Utensils },
  { id: 'recovery', label: 'Recovery', Icon: HeartPulse },
  { id: 'memory', label: 'Notes & Search', Icon: BookOpen },
  { id: 'coach', label: 'AI Coach', Icon: Bot },
];

function StridePulseWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [mapsQuotaHit, setMapsQuotaHit] = useState(false);

  const [profile, setProfile] = useState<AthleteProfile | null>(null);
  const [activities, setActivities] = useState<ActivityRecord[]>([]);
  const [plans, setPlans] = useState<TrainingPlanRecord[]>([]);
  const [meals, setMeals] = useState<MealLogRecord[]>([]);
  const [recoveryLogs, setRecoveryLogs] = useState<RecoveryLogRecord[]>([]);
  const [coachMessages, setCoachMessages] = useState<CoachMessageRecord[]>([]);
  const [memoryChunks, setMemoryChunks] = useState<MemoryChunkRecord[]>([]);
  const [syncingMemory, setSyncingMemory] = useState(false);
  const [memorySyncError, setMemorySyncError] = useState<string | null>(null);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [heroImgErr, setHeroImgErr] = useState(false);

  const [draftName, setDraftName] = useState('');
  const [draftSport, setDraftSport] = useState<SportType>('Running');
  const [draftLevel, setDraftLevel] = useState<FitnessLevel>('Intermediate');
  const [draftGoalKm, setDraftGoalKm] = useState(35);
  const [draftWeight, setDraftWeight] = useState(70);
  const [draftDiet, setDraftDiet] = useState<DietPreference>('Balanced');
  const [draftEvent, setDraftEvent] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  useEffect(() => {
    const onQuota = () => setMapsQuotaHit(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const embedAndPersistDrafts = useCallback(
    async (drafts: MemoryChunkDraft[]): Promise<MemoryChunkRecord[]> => {
      if (drafts.length === 0) return [];
      const createdAll: MemoryChunkRecord[] = [];
      const batchSize = 20;

      for (let i = 0; i < drafts.length; i += batchSize) {
        const slice = drafts.slice(i, i + batchSize);
        const embedRes = await embedTextsBatchApi(
          slice.map((d, idx) => ({ id: `${i + idx}`, text: d.content }))
        );
        const vectorById = new Map(embedRes.embeddings.map((e) => [e.id, e.embedding]));
        const ready = slice
          .map((d, idx) => {
            const vec = vectorById.get(`${i + idx}`);
            if (!vec || vec.length === 0) return null;
            return {
              ...d,
              embedding: vec,
              embeddingModel: embedRes.model,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        if (ready.length > 0) {
          const saved = await createMemoryChunksBatch(ready);
          createdAll.push(...saved);
        }
      }

      if (createdAll.length > 0) {
        setMemoryChunks((prev) => [...createdAll, ...prev]);
      }
      return createdAll;
    },
    []
  );

  const loadAllUserData = useCallback(async (fallbackName: string) => {
    setDataLoading(true);
    setDataError(null);
    try {
      const payload = await fetchBootstrapData(fallbackName);
      if (!payload || !payload.profile) {
        throw new Error('Invalid bootstrap response from backend API.');
      }
      const nextActivities = payload.activities ?? [];
      const nextPlans = payload.plans ?? [];
      const nextMeals = payload.meals ?? [];
      const nextRecovery = payload.recoveryLogs ?? [];
      const nextMessages = payload.coachMessages ?? [];
      const nextChunks = payload.memoryChunks ?? [];

      setProfile(payload.profile);
      setActivities(nextActivities);
      setPlans(nextPlans);
      setMeals(nextMeals);
      setRecoveryLogs(nextRecovery);
      setCoachMessages(nextMessages);
      setMemoryChunks(nextChunks);
      return {
        acts: nextActivities,
        trPlans: nextPlans,
        mealList: nextMeals,
        recList: nextRecovery,
        chunks: nextChunks,
      };
    } catch (err) {
      setDataError(err instanceof Error ? err.message : 'Unable to load your workspace data.');
      return null;
    } finally {
      setDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    void loadAllUserData(user.displayName || 'Athlete');
  }, [authReady, user, loadAllUserData]);

  const unindexedDrafts = useMemo(
    () =>
      findUnindexedMemoryDrafts({
        activities,
        meals,
        recoveryLogs,
        plans,
        existingChunks: memoryChunks,
        todayISO: todayISO(),
      }),
    [activities, meals, recoveryLogs, plans, memoryChunks]
  );

  const handleSyncUnindexedMemory = useCallback(async () => {
    if (!user || syncingMemory || unindexedDrafts.length === 0) return;
    setSyncingMemory(true);
    setMemorySyncError(null);
    try {
      await embedAndPersistDrafts(unindexedDrafts);
    } catch (err) {
      setMemorySyncError(
        err instanceof Error ? err.message : 'Failed to embed athlete history.'
      );
    } finally {
      setSyncingMemory(false);
    }
  }, [user, syncingMemory, unindexedDrafts, embedAndPersistDrafts]);

  const handleAddCustomNote = useCallback(
    async (title: string, body: string, dateISO: string) => {
      if (!user) return;
      const noteSourceId = `note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const drafts = chunkCustomNote(title, body, dateISO, noteSourceId);
      if (drafts.length === 0) return;
      await embedAndPersistDrafts(drafts);
    },
    [user, embedAndPersistDrafts]
  );

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setProfile(null);
    setActivities([]);
    setPlans([]);
    setMeals([]);
    setRecoveryLogs([]);
    setCoachMessages([]);
    setMemoryChunks([]);
    setMemorySyncError(null);
  };

  const openProfileModal = () => {
    if (!profile) return;
    setDraftName(profile.displayName);
    setDraftSport(profile.primarySport);
    setDraftLevel(profile.fitnessLevel);
    setDraftGoalKm(profile.weeklyDistanceGoalKm);
    setDraftWeight(profile.weightKg);
    setDraftDiet(profile.dietPreference);
    setDraftEvent(profile.targetEvent);
    setProfileModalOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setSavingProfile(true);
    try {
      const next = {
        displayName: draftName.trim() || profile.displayName,
        primarySport: draftSport,
        fitnessLevel: draftLevel,
        weeklyDistanceGoalKm: Number(draftGoalKm) || 30,
        weightKg: Number(draftWeight) || 70,
        dietPreference: draftDiet,
        targetEvent: draftEvent.trim(),
      };
      await updateAthleteProfile(next);
      setProfile({ ...profile, ...next });
      setProfileModalOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSeedSample = async () => {
    if (!user) return;
    setSeeding(true);
    try {
      await seedSampleSeason();
      const loaded = await loadAllUserData(user.displayName || 'Athlete');
      if (loaded) {
        const missing = findUnindexedMemoryDrafts({
          activities: loaded.acts,
          meals: loaded.mealList,
          recoveryLogs: loaded.recList,
          plans: loaded.trPlans,
          existingChunks: loaded.chunks,
          todayISO: todayISO(),
        });
        if (missing.length > 0) {
          setSyncingMemory(true);
          try {
            await embedAndPersistDrafts(missing);
          } catch {
            // Non-blocking: user can still trigger manual sync in Notes & Search
          } finally {
            setSyncingMemory(false);
          }
        }
      }
    } finally {
      setSeeding(false);
    }
  };

  const athleteContext: AthleteContextSnapshot = useMemo(() => {
    const today = todayISO();
    const activePlan = plans.find((p) => p.active) || plans[0] || null;
    return {
      profile: profile
        ? {
            uid: profile.uid,
            displayName: profile.displayName,
            primarySport: profile.primarySport,
            fitnessLevel: profile.fitnessLevel,
            weeklyDistanceGoalKm: profile.weeklyDistanceGoalKm,
            weightKg: profile.weightKg,
            dietPreference: profile.dietPreference,
            targetEvent: profile.targetEvent,
            sampleSeeded: profile.sampleSeeded,
          }
        : null,
      recentActivities: activities.slice(0, 12).map(({ routePoints: _rp, createdAt: _ca, ...rest }) => rest),
      todayMeals: meals
        .filter((m) => m.dateISO === today)
        .map(({ createdAt: _ca, ...rest }) => rest),
      latestRecovery: recoveryLogs[0]
        ? (({ createdAt: _ca, ...rest }) => rest)(recoveryLogs[0])
        : null,
      activePlan: activePlan
        ? (({ createdAt: _ca, updatedAt: _ua, ...rest }) => rest)(activePlan)
        : null,
    };
  }, [profile, activities, meals, recoveryLogs, plans]);

  const recentAvgBurn = useMemo(() => {
    if (activities.length === 0) return 450;
    const slice = activities.slice(0, 5);
    return Math.round(slice.reduce((s, a) => s + (a.caloriesBurned || 0), 0) / slice.length);
  }, [activities]);

  const currentTabLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label ?? 'Overview';

  const quotaBanner = mapsQuotaHit ? (
    <div className="bg-amber-950/90 border-b border-amber-500/30 text-amber-200 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50">
      <span>
        Google Maps Platform quota reached. If you are the app owner, visit{' '}
        <a
          href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
          target="_blank"
          rel="noopener noreferrer"
          className="underline font-semibold text-amber-100 hover:text-white"
        >
          maps developer site
        </a>{' '}
        for instructions to update your account.
      </span>
    </div>
  ) : null;

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#09090B] flex items-center justify-center">
        <div className="text-sm font-mono text-zinc-400">Loading StridePulse…</div>
      </div>
    );
  }

  // Unauthenticated Editorial Dark Landing Screen
  if (!user) {
    return (
      <div className="min-h-screen bg-[#09090B] text-zinc-50 flex flex-col">
        {quotaBanner}
        <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8 border-b border-white/[0.08]">
          <span className="font-display text-2xl font-extrabold tracking-tight text-zinc-50 whitespace-nowrap shrink-0">
            Stride<span className="text-[#C6F135]">Pulse</span>
          </span>
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-400">
            <a href="#features" className="hover:text-zinc-50 transition-colors whitespace-nowrap shrink-0">
              GPS Routes
            </a>
            <a href="#features" className="hover:text-zinc-50 transition-colors whitespace-nowrap shrink-0">
              Sport Plans
            </a>
            <a href="#features" className="hover:text-zinc-50 transition-colors whitespace-nowrap shrink-0">
              Diet & Recovery
            </a>
            <a href="#features" className="hover:text-zinc-50 transition-colors whitespace-nowrap shrink-0">
              AI Coach
            </a>
          </nav>
          <button
            type="button"
            disabled={signingIn}
            onClick={handleSignIn}
            className="px-4 py-2 text-xs font-semibold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            {signingIn ? 'Signing in…' : 'Sign in with Google'}
          </button>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-12 lg:py-16 flex flex-col justify-center gap-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6 flex flex-col justify-center space-y-7"
            >
              <div className="space-y-4">
                <p className="text-xs font-mono text-[#C6F135] tracking-wider">
                  Athletic Telemetry · Adaptive AI Coaching
                </p>
                <h1 className="font-display text-5xl sm:text-6xl font-extrabold text-zinc-50 leading-[1.02] tracking-tight">
                  Train harder. Recover smarter. Move with precision.
                </h1>
                <p className="text-base text-zinc-400 leading-relaxed max-w-xl">
                  StridePulse pairs live GPS route mapping and workload analytics with a streaming tool-calling AI Coach, sport-specific microcycles, natural-language nutrition logging, and daily readiness intelligence.
                </p>
              </div>

              {authError && (
                <div className="text-xs bg-rose-950/70 border border-rose-500/30 text-rose-200 px-3.5 py-2.5 rounded-xl">
                  {authError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <button
                  type="button"
                  disabled={signingIn}
                  onClick={handleSignIn}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-transform active:scale-[0.98] whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {signingIn ? 'Connecting Account…' : 'Continue with Google'}
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <span className="text-xs text-zinc-500">
                  Cloud-synced account · Includes instant sample season
                </span>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6"
            >
              <div className="relative w-full h-80 lg:h-full min-h-[380px] rounded-2xl overflow-hidden border border-white/10 bg-[#121318]">
                {!heroImgErr ? (
                  <>
                    <img
                      src={HERO_IMG}
                      alt="Endurance athlete running along a coastal path at sunrise"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgErr(true)}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#09090B]/90 via-[#09090B]/20 to-transparent" />
                    <div className="absolute bottom-5 left-5 right-5 flex items-end justify-between gap-4">
                      <div>
                        <div className="text-xs font-mono text-[#C6F135]">Coastal Threshold Block</div>
                        <div className="font-display text-2xl font-bold text-white mt-0.5">
                          10.4 km · 4:31 /km · 168 bpm
                        </div>
                      </div>
                      <span className="text-xs font-mono text-zinc-300">GPS + AI Synced</span>
                    </div>
                  </>
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-zinc-500 text-sm">
                    StridePulse Performance Telemetry
                  </div>
                )}
              </div>
            </motion.div>
          </div>

          <section id="features" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 pt-8 border-t border-white/[0.08]">
            {[
              {
                num: '01.',
                title: 'Live GPS & Route Maps',
                desc: 'Record real outdoor GPS tracks on dark-styled Google Maps or test live routing indoors with the pace simulator.',
              },
              {
                num: '02.',
                title: 'Sport-Specific Plans',
                desc: 'Structured 7-day microcycles for Running, Cycling, Triathlon, Football, Basketball, Tennis, and Strength.',
              },
              {
                num: '03.',
                title: 'Diet & Recovery Engine',
                desc: 'Natural-language meal macro parsing paired with biometric readiness scoring and mobility protocols.',
              },
              {
                num: '04.',
                title: 'AI Performance Coach',
                desc: 'Real-time coaching that searches your full workout history, meals, recovery logs, and personal notes before answering.',
              },
            ].map((item) => (
              <div key={item.title} className="space-y-2">
                <div className="text-xs font-mono text-[#C6F135]">{item.num}</div>
                <h2 className="font-display text-xl font-bold text-zinc-50">{item.title}</h2>
                <p className="text-sm text-zinc-400 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </section>
        </main>
      </div>
    );
  }

  // Authenticated Obsidian Workspace Shell
  return (
    <div className="min-h-screen bg-[#09090B] text-zinc-50 flex flex-col">
      {quotaBanner}

      <div className="flex-1 flex min-h-0">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 bg-[#0C0D10] border-r border-white/[0.08] flex-col justify-between sticky top-0 h-screen">
          <div>
            <div className="h-16 px-6 flex items-center border-b border-white/[0.08]">
              <span className="font-display text-2xl font-extrabold tracking-tight text-zinc-50 whitespace-nowrap">
                Stride<span className="text-[#C6F135]">Pulse</span>
              </span>
            </div>

            <nav className="p-3 space-y-1">
              {NAV_ITEMS.map(({ id, label, Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveTab(id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-[#C6F135] text-[#09090B] font-semibold'
                        : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="p-4 border-t border-white/[0.08] space-y-3">
            <div className="flex items-center gap-3">
              <img
                src={user.photoURL || AVATAR_IMG}
                alt={profile?.displayName || 'Athlete avatar'}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-white/15 shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-zinc-100 truncate">
                  {profile?.displayName || user.displayName || 'Athlete'}
                </div>
                <div className="text-xs text-zinc-500 truncate">
                  {profile ? `${profile.primarySport} · ${profile.fitnessLevel}` : 'Loading profile…'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openProfileModal}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-zinc-300 bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.06] rounded-lg transition-colors cursor-pointer"
              >
                <Settings className="w-3.5 h-3.5" />
                Profile
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-medium text-zinc-400 hover:text-rose-400 bg-white/[0.05] hover:bg-rose-500/10 border border-white/[0.06] rounded-lg transition-colors cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </aside>

        {/* Mobile Slide-Over Sidebar */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/70 backdrop-blur-xs"
              onClick={() => setMobileNavOpen(false)}
            />
            <div className="relative w-64 max-w-[80vw] bg-[#0C0D10] border-r border-white/10 h-full flex flex-col justify-between p-4 shadow-2xl">
              <div className="space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-white/[0.08]">
                  <span className="font-display text-2xl font-extrabold text-zinc-50">
                    Stride<span className="text-[#C6F135]">Pulse</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    className="p-1.5 text-zinc-400 hover:text-zinc-100"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <nav className="space-y-1">
                  {NAV_ITEMS.map(({ id, label, Icon }) => {
                    const active = activeTab === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setActiveTab(id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors ${
                          active
                            ? 'bg-[#C6F135] text-[#09090B] font-semibold'
                            : 'text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className="pt-3 border-t border-white/[0.08] flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileNavOpen(false);
                    openProfileModal();
                  }}
                  className="flex-1 py-2 text-xs font-medium bg-white/[0.06] rounded-lg text-zinc-200"
                >
                  Profile Settings
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="px-3 py-2 text-xs font-medium bg-white/[0.06] rounded-lg text-rose-400"
                >
                  Sign Out
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Main Content Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Top Header Bar */}
          <header className="h-16 sticky top-0 z-30 bg-[#09090B]/85 backdrop-blur-md border-b border-white/[0.08] px-5 lg:px-8 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                className="lg:hidden p-2 -ml-2 text-zinc-400 hover:text-zinc-100"
                aria-label="Open navigation"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm truncate">
                <span className="text-zinc-500 hidden sm:inline">StridePulse</span>
                <span className="text-zinc-700 hidden sm:inline">/</span>
                <span className="font-semibold text-zinc-100 truncate">{currentTabLabel}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('track')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-transform active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              Record Activity
            </button>
          </header>

          <main className="flex-1 p-5 lg:p-8 max-w-6xl w-full mx-auto">
            {dataError && (
              <div className="mb-5 flex items-center justify-between gap-3 text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-4 py-3 rounded-xl">
                <span>{dataError}</span>
                <button
                  type="button"
                  onClick={() => void loadAllUserData(user.displayName || 'Athlete')}
                  className="px-2.5 py-1 text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 rounded-lg cursor-pointer shrink-0"
                >
                  Retry
                </button>
              </div>
            )}
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              >
                {profile && activeTab === 'overview' && (
                  <OverviewView
                    profile={profile}
                    activities={activities}
                    latestRecovery={recoveryLogs[0] ?? null}
                    loading={dataLoading}
                    seeding={seeding}
                    onSeedSample={handleSeedSample}
                    onDeleteActivity={async (id) => {
                      const res = await deleteActivity(id);
                      setActivities((prev) => prev.filter((a) => a.id !== id));
                      if (res.removedChunkIds.length > 0) {
                        const removedSet = new Set(res.removedChunkIds);
                        setMemoryChunks((prev) => prev.filter((c) => !removedSet.has(c.id)));
                      }
                    }}
                    onNavigate={setActiveTab}
                  />
                )}

                {profile && activeTab === 'track' && (
                  <ActivityTrackerView
                    defaultSport={profile.primarySport}
                    weightKg={profile.weightKg}
                    onSaveActivity={async (data) => {
                      const created = await createActivity(data);
                      setActivities((prev) => [created, ...prev]);
                      void embedAndPersistDrafts([serializeActivityToDraft(created)]).catch(() => {});
                    }}
                  />
                )}

                {profile && activeTab === 'training' && (
                  <TrainingPlanView
                    defaultSport={profile.primarySport}
                    defaultLevel={profile.fitnessLevel}
                    defaultGoal={profile.targetEvent}
                    plans={plans}
                    athleteContext={athleteContext}
                    onSavePlan={async (planInput) => {
                      const created = await saveTrainingPlan(planInput);
                      setPlans((prev) => [
                        created,
                        ...prev.map((p) => ({ ...p, active: false })),
                      ]);
                      void embedAndPersistDrafts([
                        serializePlanToDraft(created, todayISO()),
                      ]).catch(() => {});
                    }}
                    onToggleSession={async (planId, sessions: TrainingSession[]) => {
                      await toggleTrainingSession(planId, sessions);
                      setPlans((prev) =>
                        prev.map((p) => (p.id === planId ? { ...p, sessions } : p))
                      );
                    }}
                  />
                )}

                {profile && activeTab === 'diet' && (
                  <DietAssistantView
                    profile={profile}
                    meals={meals}
                    recentAvgBurn={recentAvgBurn}
                    athleteContext={athleteContext}
                    onLogMeal={async (meal) => {
                      const created = await createMealLog(meal);
                      setMeals((prev) => [created, ...prev]);
                      void embedAndPersistDrafts([serializeMealToDraft(created)]).catch(() => {});
                    }}
                    onDeleteMeal={async (id) => {
                      const res = await deleteMealLog(id);
                      setMeals((prev) => prev.filter((m) => m.id !== id));
                      if (res.removedChunkIds.length > 0) {
                        const removedSet = new Set(res.removedChunkIds);
                        setMemoryChunks((prev) => prev.filter((c) => !removedSet.has(c.id)));
                      }
                    }}
                  />
                )}

                {profile && activeTab === 'recovery' && (
                  <RecoveryAssistantView
                    recoveryLogs={recoveryLogs}
                    athleteContext={athleteContext}
                    onSaveRecovery={async (data) => {
                      const created = await createRecoveryLog(data);
                      setRecoveryLogs((prev) => [created, ...prev]);
                      void embedAndPersistDrafts([serializeRecoveryToDraft(created)]).catch(() => {});
                    }}
                  />
                )}

                {profile && activeTab === 'memory' && (
                  <SemanticMemoryView
                    memoryChunks={memoryChunks}
                    unindexedCount={unindexedDrafts.length}
                    syncing={syncingMemory}
                    syncError={memorySyncError}
                    onSyncUnindexed={handleSyncUnindexedMemory}
                    onAddCustomNote={handleAddCustomNote}
                    onDeleteChunk={async (chunkId) => {
                      await deleteMemoryChunk(chunkId);
                      setMemoryChunks((prev) => prev.filter((c) => c.id !== chunkId));
                    }}
                    onNavigate={setActiveTab}
                  />
                )}

                {profile && activeTab === 'coach' && (
                  <CoachChatView
                    messages={coachMessages}
                    athleteContext={athleteContext}
                    memoryChunks={memoryChunks}
                    unindexedCount={unindexedDrafts.length}
                    onPersistMessage={async (
                      role,
                      content,
                      toolsUsed = [],
                      retrievedSources: RetrievedMemorySource[] = []
                    ) => {
                      const created = await saveCoachMessage(
                        role,
                        content,
                        toolsUsed,
                        retrievedSources
                      );
                      setCoachMessages((prev) => [...prev, created]);
                    }}
                    onClearHistory={async () => {
                      await clearCoachHistory();
                      setCoachMessages([]);
                    }}
                    onNavigate={setActiveTab}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>

      {/* Athlete Profile Settings Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProfile}
            className="bg-[#121318] border border-white/10 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-zinc-50">Athlete Profile</h2>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="p-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Display Name</label>
              <input
                type="text"
                required
                maxLength={80}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Primary Sport</label>
                <select
                  value={draftSport}
                  onChange={(e) => setDraftSport(e.target.value as SportType)}
                  className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
                >
                  {SPORTS_LIST.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Fitness Level</label>
                <select
                  value={draftLevel}
                  onChange={(e) => setDraftLevel(e.target.value as FitnessLevel)}
                  className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
                >
                  {FITNESS_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Weekly Goal (km)</label>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={draftGoalKm}
                  onChange={(e) => setDraftGoalKm(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Body Weight (kg)</label>
                <input
                  type="number"
                  min={30}
                  max={250}
                  value={draftWeight}
                  onChange={(e) => setDraftWeight(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Dietary Preference</label>
              <select
                value={draftDiet}
                onChange={(e) => setDraftDiet(e.target.value as DietPreference)}
                className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              >
                {DIET_PREFERENCES.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Target Event / Goal</label>
              <input
                type="text"
                maxLength={120}
                value={draftEvent}
                onChange={(e) => setDraftEvent(e.target.value)}
                placeholder="e.g. Sub-45 min 10K"
                className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-zinc-400 hover:text-zinc-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="px-4 py-2 text-xs font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-60"
              >
                {savingProfile ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const mapsApiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';

  return (
    <ErrorBoundary>
      {mapsApiKey ? (
        <APIProvider apiKey={mapsApiKey}>
          <StridePulseWorkspace />
        </APIProvider>
      ) : (
        <StridePulseWorkspace />
      )}
    </ErrorBoundary>
  );
}
