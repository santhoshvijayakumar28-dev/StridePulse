import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Content, FunctionDeclaration, GenerateContentResponse, Part } from '@google/genai';
import { requireAuth } from './src/middleware/auth.ts';
import type { AuthRequest } from './src/middleware/auth.ts';
import {
  clearUserCoachHistory,
  countUserMemoryChunks,
  createUserActivity,
  createUserCoachMessage,
  createUserMeal,
  createUserMemoryChunksBatch,
  createUserRecoveryLog,
  createUserTrainingPlan,
  deleteUserActivity,
  deleteUserMeal,
  deleteUserMemoryChunk,
  deleteUserMemoryChunksBySource,
  getOrCreateUserProfile,
  listUserActivities,
  listUserCoachMessages,
  listUserMeals,
  listUserMemoryChunks,
  listUserRecoveryLogs,
  listUserTrainingPlans,
  searchUserMemoryPgVector,
  seedUserSampleSeason,
  updateUserProfile,
  updateUserTrainingPlanSessions,
} from './src/db/repository.ts';
import type { PgVectorCandidate } from './src/db/repository.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';
const FALLBACK_MODEL_NAME = 'gemini-3.1-flash-lite';
const EMBEDDING_MODEL = 'gemini-embedding-2';
const EMBEDDING_DIMS = 256;

const queryEmbeddingCache = new Map<string, number[]>();

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429');
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const is429 = isRateLimitError(err);
      const isRetryable =
        is429 ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('ECONNRESET') ||
        msg.includes('UNAVAILABLE');
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const baseMs = is429 ? 1200 : 400;
      const jitterMs = Math.floor(Math.random() * 350);
      await new Promise((r) => setTimeout(r, baseMs * Math.pow(2, attempt) + jitterMs));
    }
  }
  throw lastError;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  contents: string | Content[],
  config: Record<string, unknown>,
  thinkingLevel: ThinkingLevel = ThinkingLevel.LOW
): Promise<GenerateContentResponse> {
  try {
    return await withRetry(
      () =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents,
          config: {
            ...config,
            thinkingConfig: { thinkingLevel },
          },
        }),
      1
    );
  } catch (err: unknown) {
    if (!isRateLimitError(err)) {
      throw err;
    }
    return await withRetry(
      () =>
        ai.models.generateContent({
          model: FALLBACK_MODEL_NAME,
          contents,
          config,
        }),
      2
    );
  }
}

async function generateStreamWithFallback(
  ai: GoogleGenAI,
  contents: string | Content[],
  config: Record<string, unknown>,
  thinkingLevel: ThinkingLevel = ThinkingLevel.MEDIUM
) {
  try {
    return await withRetry(
      () =>
        ai.models.generateContentStream({
          model: MODEL_NAME,
          contents,
          config: {
            ...config,
            thinkingConfig: { thinkingLevel },
          },
        }),
      1
    );
  } catch (err: unknown) {
    if (!isRateLimitError(err)) {
      throw err;
    }
    return await withRetry(
      () =>
        ai.models.generateContentStream({
          model: FALLBACK_MODEL_NAME,
          contents,
          config,
        }),
      2
    );
  }
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message:
        'Gemini API rate limit reached. Wait ~30 seconds and retry, or select a billing-enabled API key in Settings > Secrets for higher quota.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: `Model endpoint not found: ${raw}`,
    };
  }
  return {
    status: 500,
    message: raw || 'Unexpected server error.',
  };
}

interface ContextActivity {
  title?: string;
  sport?: string;
  dateISO?: string;
  distanceKm?: number;
  durationSec?: number;
  elevationGainM?: number;
  caloriesBurned?: number;
  perceivedEffort?: number;
  avgHeartRate?: number;
  notes?: string;
}

interface ContextMeal {
  name?: string;
  timing?: string;
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  hydrationMl?: number;
}

interface ContextRecovery {
  dateISO?: string;
  sleepHours?: number;
  restingHr?: number;
  soreness?: number;
  energy?: number;
  stress?: number;
  soreAreas?: string[];
  readinessStatus?: string;
  readinessScore?: number;
  trainingModification?: string;
}

interface ContextPlan {
  planTitle?: string;
  sport?: string;
  goal?: string;
  weeklyTargetSummary?: string;
  sessions?: {
    day?: string;
    title?: string;
    sessionType?: string;
    durationMin?: number;
    intensityZone?: string;
    completed?: boolean;
  }[];
}

interface RetrievedSourceSummary {
  chunkId: string;
  title: string;
  sourceType: 'activity' | 'recovery' | 'meal' | 'plan' | 'note';
  dateISO: string;
  similarity: number;
}

interface AthleteContextBody {
  profile?: {
    displayName?: string;
    primarySport?: string;
    fitnessLevel?: string;
    weeklyDistanceGoalKm?: number;
    weightKg?: number;
    dietPreference?: string;
    targetEvent?: string;
  } | null;
  recentActivities?: ContextActivity[];
  todayMeals?: ContextMeal[];
  latestRecovery?: ContextRecovery | null;
  activePlan?: ContextPlan | null;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'your', 'about',
  'what', 'when', 'where', 'which', 'how', 'did', 'was', 'were', 'are', 'can',
  'should', 'into', 'after', 'before', 'during', 'over', 'more', 'most', 'some',
  'very', 'just', 'then', 'than', 'also', 'been', 'being', 'will', 'would', 'could',
]);

function normalizeAndSliceVector(raw: number[], targetDims = EMBEDDING_DIMS): number[] {
  const sliced = raw.slice(0, Math.min(raw.length, targetDims));
  while (sliced.length < targetDims) {
    sliced.push(0);
  }
  let sumSq = 0;
  for (let i = 0; i < sliced.length; i++) {
    const v = Number(sliced[i]) || 0;
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq) || 1;
  return sliced.map((v) => Number(((Number(v) || 0) / norm).toFixed(6)));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

function lexicalOverlapScore(query: string, title: string, content: string): number {
  const qTokens = Array.from(new Set(tokenize(query)));
  if (qTokens.length === 0) return 0;
  const titleSet = new Set(tokenize(title));
  const contentSet = new Set(tokenize(content));
  let weightedHits = 0;
  for (const tok of qTokens) {
    if (titleSet.has(tok)) {
      weightedHits += 1.0;
    } else if (contentSet.has(tok)) {
      weightedHits += 0.7;
    }
  }
  return Math.min(1, weightedHits / qTokens.length);
}

function rerankPgVectorCandidates(
  query: string,
  candidates: PgVectorCandidate[],
  topK: number
) {
  const safeTopK = Math.max(1, Math.min(12, Number(topK) || 5));
  const scored = candidates.map((c) => {
    const cos = Math.max(-1, Math.min(1, Number(c.cosineSimilarity) || 0));
    const lex = lexicalOverlapScore(query, c.title || '', c.content || '');
    const hybrid = 0.8 * Math.max(0, cos) + 0.2 * lex;
    return {
      chunkId: c.id,
      sourceType: c.sourceType,
      sourceId: c.sourceId,
      dateISO: c.dateISO,
      title: c.title,
      content: c.content,
      cosineSimilarity: Number(cos.toFixed(4)),
      lexicalScore: Number(lex.toFixed(4)),
      hybridScore: Number(hybrid.toFixed(4)),
    };
  });

  scored.sort((a, b) => {
    if (Math.abs(b.hybridScore - a.hybridScore) > 0.002) {
      return b.hybridScore - a.hybridScore;
    }
    return (b.dateISO || '').localeCompare(a.dateISO || '');
  });

  return scored.slice(0, safeTopK);
}

async function embedTexts(
  ai: GoogleGenAI,
  texts: string[],
  taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'
): Promise<number[][]> {
  const cleaned = texts.map((t) => t.trim().slice(0, 2000) || 'empty');
  if (taskType === 'RETRIEVAL_QUERY' && cleaned.length === 1) {
    const cacheKey = cleaned[0].toLowerCase();
    const cached = queryEmbeddingCache.get(cacheKey);
    if (cached) {
      return [cached];
    }
  }
  const results: number[][] = [];
  const batchSize = 30;

  for (let i = 0; i < cleaned.length; i += batchSize) {
    const slice = cleaned.slice(i, i + batchSize);
    let resp;
    try {
      resp = await withRetry(() =>
        ai.models.embedContent({
          model: EMBEDDING_MODEL,
          contents: slice,
          config: {
            taskType,
            outputDimensionality: EMBEDDING_DIMS,
          },
        })
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('400') || msg.includes('INVALID_ARGUMENT')) {
        resp = await withRetry(() =>
          ai.models.embedContent({
            model: EMBEDDING_MODEL,
            contents: slice,
          })
        );
      } else {
        throw err;
      }
    }

    const embeddings = resp.embeddings ?? [];
    if (embeddings.length !== slice.length) {
      throw new Error(`Embedding count mismatch: expected ${slice.length}, received ${embeddings.length}.`);
    }
    for (const emb of embeddings) {
      const vals = emb.values ?? [];
      if (vals.length === 0) {
        throw new Error('Gemini returned an empty embedding vector.');
      }
      results.push(normalizeAndSliceVector(vals, EMBEDDING_DIMS));
    }
  }

  if (taskType === 'RETRIEVAL_QUERY' && cleaned.length === 1 && results[0]) {
    if (queryEmbeddingCache.size >= 64) {
      const oldestKey = queryEmbeddingCache.keys().next().value;
      if (oldestKey) queryEmbeddingCache.delete(oldestKey);
    }
    queryEmbeddingCache.set(cleaned[0].toLowerCase(), results[0]);
  }

  return results;
}

const coachToolDeclarations: FunctionDeclaration[] = [
  {
    name: 'getRecentActivitiesSummary',
    description:
      'Query the athlete’s logged workouts to compute total distance, active duration, calories burned, average RPE, elevation gain, and individual recent sessions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sportFilter: {
          type: Type.STRING,
          description: 'Optional sport filter such as Running, Cycling, Football, etc. Omit for all sports.',
        },
        limit: {
          type: Type.INTEGER,
          description: 'Maximum number of recent activities to return (1-15).',
        },
      },
    },
  },
  {
    name: 'getNutritionStatus',
    description:
      'Retrieve today’s logged meals, total calories, protein, carbs, fat, and hydration intake compared against the athlete’s profile and recent workout expenditure.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        includeMeals: {
          type: Type.BOOLEAN,
          description: 'Whether to include the itemized list of meals logged today.',
        },
      },
    },
  },
  {
    name: 'getRecoveryReadiness',
    description:
      'Retrieve the athlete’s latest daily recovery check-in (sleep, resting heart rate, soreness, energy, stress, sore muscle groups) and recent workload strain.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'getActiveTrainingPlan',
    description:
      'Inspect the athlete’s currently active sport-specific weekly training plan, completion progress, and upcoming scheduled workouts.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'searchAthleteMemory',
    description:
      'Run PostgreSQL pgvector semantic search (RAG via gemini-embedding-2) over the athlete’s historical workouts, recovery notes, injury/soreness patterns, logged meals, training plans, and custom physio/journal notes. Use this whenever the athlete asks about past patterns, injuries, specific muscle tightness, past nutrition habits, or custom notes.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Natural-language semantic search query describing the historical context to retrieve.',
        },
        sourceType: {
          type: Type.STRING,
          description: 'Optional filter: "all", "activity", "recovery", "meal", "plan", or "note".',
        },
        topK: {
          type: Type.INTEGER,
          description: 'Number of top relevant memory chunks to retrieve (1-6, default 4).',
        },
      },
      required: ['query'],
    },
  },
];

async function executeCoachTool(
  ai: GoogleGenAI,
  uid: string,
  name: string,
  args: Record<string, unknown>,
  ctx: AthleteContextBody
): Promise<{
  result: Record<string, unknown>;
  label: string;
  retrievedSources?: RetrievedSourceSummary[];
}> {
  const activities = Array.isArray(ctx.recentActivities) ? ctx.recentActivities : [];
  const meals = Array.isArray(ctx.todayMeals) ? ctx.todayMeals : [];

  if (name === 'getRecentActivitiesSummary') {
    const sportFilter = typeof args.sportFilter === 'string' && args.sportFilter.trim() ? args.sportFilter.trim() : null;
    const limitNum = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 15) : 10;
    const filtered = sportFilter
      ? activities.filter((a) => (a.sport ?? '').toLowerCase() === sportFilter.toLowerCase())
      : activities;
    const sliced = filtered.slice(0, limitNum);
    const totalDistanceKm = Number(sliced.reduce((s, a) => s + (Number(a.distanceKm) || 0), 0).toFixed(2));
    const totalDurationMin = Math.round(sliced.reduce((s, a) => s + (Number(a.durationSec) || 0), 0) / 60);
    const totalCalories = Math.round(sliced.reduce((s, a) => s + (Number(a.caloriesBurned) || 0), 0));
    const avgRpe = sliced.length
      ? Number((sliced.reduce((s, a) => s + (Number(a.perceivedEffort) || 5), 0) / sliced.length).toFixed(1))
      : 0;
    return {
      label: sportFilter
        ? `Analyzed ${sliced.length} recent ${sportFilter} sessions`
        : `Analyzed ${sliced.length} recent logged activities`,
      result: {
        count: sliced.length,
        sportFilter: sportFilter ?? 'All',
        totalDistanceKm,
        totalDurationMin,
        totalCalories,
        avgPerceivedEffort: avgRpe,
        weeklyDistanceGoalKm: ctx.profile?.weeklyDistanceGoalKm ?? 30,
        sessions: sliced.map((a) => ({
          date: a.dateISO,
          sport: a.sport,
          title: a.title,
          distanceKm: a.distanceKm,
          durationMin: Math.round((Number(a.durationSec) || 0) / 60),
          elevationGainM: a.elevationGainM,
          rpe: a.perceivedEffort,
          avgHeartRate: a.avgHeartRate,
          notes: a.notes,
        })),
      },
    };
  }

  if (name === 'getNutritionStatus') {
    const totals = meals.reduce<{
      calories: number;
      proteinG: number;
      carbsG: number;
      fatG: number;
      hydrationMl: number;
    }>(
      (acc, m) => ({
        calories: acc.calories + (Number(m.calories) || 0),
        proteinG: acc.proteinG + (Number(m.proteinG) || 0),
        carbsG: acc.carbsG + (Number(m.carbsG) || 0),
        fatG: acc.fatG + (Number(m.fatG) || 0),
        hydrationMl: acc.hydrationMl + (Number(m.hydrationMl) || 0),
      }),
      { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, hydrationMl: 0 }
    );
    const weight = Number(ctx.profile?.weightKg) || 70;
    const recentBurn = activities.slice(0, 3).reduce((s, a) => s + (Number(a.caloriesBurned) || 0), 0) / 3;
    const estimatedTargetCalories = Math.round(weight * 32 + recentBurn);
    return {
      label: `Checked today’s fueling (${meals.length} logged meals)`,
      result: {
        dietPreference: ctx.profile?.dietPreference ?? 'Balanced',
        weightKg: weight,
        estimatedTargetCalories,
        loggedTotals: totals,
        meals: args.includeMeals === false ? undefined : meals,
      },
    };
  }

  if (name === 'getRecoveryReadiness') {
    const rec = ctx.latestRecovery;
    const last7Load = activities.slice(0, 7).reduce((sum, a) => {
      const mins = (Number(a.durationSec) || 0) / 60;
      const rpe = Number(a.perceivedEffort) || 5;
      return sum + Math.round(mins * rpe);
    }, 0);
    return {
      label: rec
        ? `Reviewed recovery readiness (${rec.readinessStatus ?? 'Logged'})`
        : 'Checked recovery log & recent training load',
      result: {
        hasRecoveryLog: Boolean(rec),
        latestRecovery: rec ?? null,
        recentSessionRpeLoad: last7Load,
      },
    };
  }

  if (name === 'getActiveTrainingPlan') {
    const plan = ctx.activePlan;
    const sessions = Array.isArray(plan?.sessions) ? plan.sessions : [];
    const completedCount = sessions.filter((s) => s.completed).length;
    return {
      label: plan ? `Inspected ${plan.sport} plan (${completedCount}/${sessions.length} done)` : 'Checked active training plan',
      result: {
        hasActivePlan: Boolean(plan),
        plan: plan ?? null,
        completedCount,
        totalSessions: sessions.length,
      },
    };
  }

  if (name === 'searchAthleteMemory') {
    const queryText = typeof args.query === 'string' ? args.query.trim() : '';
    const sourceType = typeof args.sourceType === 'string' ? args.sourceType.trim() : 'all';
    const topK = typeof args.topK === 'number' ? Math.max(1, Math.min(6, Math.round(args.topK))) : 4;

    if (!queryText) {
      return {
        label: 'Semantic search skipped (empty query)',
        result: { count: 0, matches: [], note: 'No query provided.' },
      };
    }

    const [queryVec] = await embedTexts(ai, [queryText], 'RETRIEVAL_QUERY');
    const { totalCount, candidates } = await searchUserMemoryPgVector(uid, queryVec, {
      sourceType,
      candidateLimit: 25,
    });

    if (totalCount === 0) {
      return {
        label: 'Checked pgvector memory (0 indexed vectors)',
        result: {
          count: 0,
          indexedVectors: 0,
          matches: [],
          note: 'The athlete has not synced their Notes & Search index yet.',
        },
      };
    }

    const matches = rerankPgVectorCandidates(queryText, candidates, topK);
    const retrievedSources: RetrievedSourceSummary[] = matches.map((m) => ({
      chunkId: m.chunkId,
      title: m.title,
      sourceType: m.sourceType,
      dateISO: m.dateISO,
      similarity: m.cosineSimilarity,
    }));

    return {
      label: `pgvector RAG retrieved ${matches.length} memory matches (${totalCount} vectors)`,
      retrievedSources,
      result: {
        embeddingModel: EMBEDDING_MODEL,
        vectorStore: 'PostgreSQL pgvector',
        query: queryText,
        searchedVectors: totalCount,
        matches: matches.map((m) => ({
          sourceType: m.sourceType,
          dateISO: m.dateISO,
          title: m.title,
          cosineSimilarity: m.cosineSimilarity,
          hybridScore: m.hybridScore,
          excerpt: m.content,
        })),
      },
    };
  }

  return {
    label: `Executed ${name}`,
    result: { error: `Unknown tool ${name}` },
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'stridepulse-api',
      database: 'postgresql-pgvector',
      model: MODEL_NAME,
      embeddingModel: EMBEDDING_MODEL,
      embeddingDims: EMBEDDING_DIMS,
    });
  });

  // =========================================================================
  // AUTHENTICATED POSTGRESQL DATA ROUTES (/api/data/*)
  // =========================================================================

  app.get('/api/data/bootstrap', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const displayName =
        (typeof req.query.displayName === 'string' && req.query.displayName.trim()) ||
        (typeof req.user!.name === 'string' && req.user!.name.trim()) ||
        'Athlete';

      const profile = await getOrCreateUserProfile(uid, email, displayName);
      const [acts, trPlans, mealList, recList, msgs, chunks] = await Promise.all([
        listUserActivities(uid),
        listUserTrainingPlans(uid),
        listUserMeals(uid),
        listUserRecoveryLogs(uid),
        listUserCoachMessages(uid),
        listUserMemoryChunks(uid),
      ]);

      res.json({
        profile,
        activities: acts,
        plans: trPlans,
        meals: mealList,
        recoveryLogs: recList,
        coachMessages: msgs,
        memoryChunks: chunks,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load athlete data.';
      res.status(500).json({ error: msg });
    }
  });

  app.put('/api/data/profile', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const updated = await updateUserProfile(uid, req.body);
      if (!updated) {
        res.status(404).json({ error: 'Profile not found.' });
        return;
      }
      res.json(updated);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update profile.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/seed', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      await getOrCreateUserProfile(uid, req.user!.email ?? '', req.user!.name ?? 'Athlete');
      await seedUserSampleSeason(uid);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to load sample season.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/activities', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const created = await createUserActivity(uid, req.body);
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save activity.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/data/activities/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const activityId = String(req.params.id || '');
      await deleteUserActivity(uid, activityId);
      const removedChunkIds = await deleteUserMemoryChunksBySource(uid, activityId);
      res.json({ ok: true, removedChunkIds });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete activity.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/plans', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const created = await createUserTrainingPlan(uid, req.body);
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save training plan.';
      res.status(500).json({ error: msg });
    }
  });

  app.patch('/api/data/plans/:id/sessions', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const planId = String(req.params.id || '');
      await updateUserTrainingPlanSessions(uid, planId, req.body?.sessions ?? []);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to update plan sessions.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/meals', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const created = await createUserMeal(uid, req.body);
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to log meal.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/data/meals/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const mealId = String(req.params.id || '');
      await deleteUserMeal(uid, mealId);
      const removedChunkIds = await deleteUserMemoryChunksBySource(uid, mealId);
      res.json({ ok: true, removedChunkIds });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete meal.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/recovery', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const created = await createUserRecoveryLog(uid, req.body);
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save recovery log.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/coach-messages', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const { role, content, toolsUsed, retrievedSources } = req.body ?? {};
      const created = await createUserCoachMessage(
        uid,
        role === 'assistant' ? 'assistant' : 'user',
        String(content ?? ''),
        Array.isArray(toolsUsed) ? toolsUsed : [],
        Array.isArray(retrievedSources) ? retrievedSources : []
      );
      res.status(201).json(created);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save message.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/data/coach-messages', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      await clearUserCoachHistory(uid);
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to clear coach history.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/data/memory-chunks/batch', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      const chunks = Array.isArray(req.body?.chunks) ? req.body.chunks : [];
      const created = await createUserMemoryChunksBatch(uid, chunks);
      res.status(201).json({ chunks: created });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to save memory vectors.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/data/memory-chunks/:id', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const uid = req.user!.uid;
      await deleteUserMemoryChunk(uid, String(req.params.id || ''));
      res.json({ ok: true });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Failed to delete memory item.';
      res.status(500).json({ error: msg });
    }
  });

  // =========================================================================
  // AUTHENTICATED GENAI & PGVECTOR RAG ROUTES (/api/ai/*)
  // =========================================================================

  app.post('/api/ai/rag/embed-batch', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const started = Date.now();
      const { items } = req.body as { items?: { id: string; text: string }[] };
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'At least one text item is required for embedding.' });
        return;
      }

      const bounded = items
        .slice(0, 30)
        .filter((item) => item && typeof item.id === 'string' && typeof item.text === 'string' && item.text.trim().length > 0);

      if (bounded.length === 0) {
        res.status(400).json({ error: 'No valid text items provided.' });
        return;
      }

      const ai = getAiClient();
      const vectors = await embedTexts(
        ai,
        bounded.map((b) => b.text),
        'RETRIEVAL_DOCUMENT'
      );

      res.json({
        model: EMBEDDING_MODEL,
        dimensions: vectors[0]?.length ?? EMBEDDING_DIMS,
        latencyMs: Date.now() - started,
        embeddings: bounded.map((item, idx) => ({
          id: item.id,
          embedding: vectors[idx],
        })),
      });
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Hybrid PostgreSQL pgvector Cosine + Lexical Semantic Search
  app.post('/api/ai/rag/search', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const started = Date.now();
      const uid = req.user!.uid;
      const { query, sourceType, topK } = req.body as {
        query?: string;
        sourceType?: string;
        topK?: number;
      };

      if (!query || typeof query !== 'string' || !query.trim()) {
        res.status(400).json({ error: 'Search query cannot be empty.' });
        return;
      }

      const ai = getAiClient();
      const [queryVec] = await embedTexts(ai, [query.trim()], 'RETRIEVAL_QUERY');
      const { totalCount, candidates } = await searchUserMemoryPgVector(uid, queryVec, {
        sourceType,
        candidateLimit: 30,
      });

      const matches = rerankPgVectorCandidates(query.trim(), candidates, topK ?? 5);

      res.json({
        model: EMBEDDING_MODEL,
        queryDimensions: queryVec.length,
        searchedCount: totalCount,
        latencyMs: Date.now() - started,
        matches,
      });
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 1. Streaming AI Performance Coach with Function Calling + PostgreSQL pgvector RAG
  app.post('/api/ai/coach/stream', requireAuth, async (req: AuthRequest, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const uid = req.user!.uid;
      const { message, history, athleteContext } = req.body as {
        message?: string;
        history?: { role: string; content: string }[];
        athleteContext?: AthleteContextBody;
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        sendEvent('error', { message: 'Message cannot be empty.' });
        res.end();
        return;
      }

      const ai = getAiClient();
      const ctx: AthleteContextBody = athleteContext ?? {};
      const indexedCount = await countUserMemoryChunks(uid).catch(() => 0);

      const profileSummary = ctx.profile
        ? `Athlete: ${ctx.profile.displayName || 'Athlete'}, Primary Sport: ${ctx.profile.primarySport || 'Running'}, Level: ${ctx.profile.fitnessLevel || 'Intermediate'}, Weight: ${ctx.profile.weightKg || 70}kg, Weekly Goal: ${ctx.profile.weeklyDistanceGoalKm || 30}km, Target Event: ${ctx.profile.targetEvent || 'General performance'}, Diet: ${ctx.profile.dietPreference || 'Balanced'}.`
        : 'Athlete profile not yet customized.';

      const systemInstruction = [
        'You are StridePulse Coach, an elite sports scientist, strength & conditioning coach, sports dietitian, and recovery specialist.',
        profileSummary,
        `You have ${indexedCount} vector-indexed athlete memory chunks stored in PostgreSQL pgvector available through the searchAthleteMemory RAG tool.`,
        'Always ground your coaching advice in the athlete’s actual data by calling the provided telemetry tools and searchAthleteMemory (when historical context, recurring soreness, injury/physio notes, past workouts, or nutrition patterns are relevant).',
        'When citing retrieved memory chunks, reference their dates and details accurately. Be concise, quantitative, practical, and structured with crisp headings or bullet points. Never invent workouts, notes, or meals the athlete did not log.',
      ].join(' ');

      const conversation: Content[] = [];
      if (Array.isArray(history)) {
        for (const item of history.slice(-10)) {
          if (!item?.content) continue;
          conversation.push({
            role: item.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: String(item.content).slice(0, 3000) }],
          });
        }
      }
      conversation.push({
        role: 'user',
        parts: [{ text: message.trim().slice(0, 2000) }],
      });

      const toolsUsed: string[] = [];
      const collectedSourcesMap = new Map<string, RetrievedSourceSummary>();
      let readyToStreamFinal = false;

      for (let round = 0; round < 2; round++) {
        const turnResp = await generateWithFallback(
          ai,
          conversation,
          {
            systemInstruction,
            tools: [{ functionDeclarations: coachToolDeclarations }],
          },
          ThinkingLevel.LOW
        );

        const calls = turnResp.functionCalls;
        const candidateContent = turnResp.candidates?.[0]?.content;

        if (calls && calls.length > 0 && candidateContent) {
          conversation.push(candidateContent);
          const responseParts: Part[] = [];
          for (const call of calls) {
            const fnName = call.name ?? '';
            const fnArgs = (call.args as Record<string, unknown>) ?? {};
            const { result, label, retrievedSources } = await executeCoachTool(
              ai,
              uid,
              fnName,
              fnArgs,
              ctx
            );
            toolsUsed.push(label);
            sendEvent('tool', { name: fnName, label });
            if (retrievedSources && retrievedSources.length > 0) {
              for (const src of retrievedSources) {
                const existingSrc = collectedSourcesMap.get(src.chunkId);
                if (!existingSrc || src.similarity > existingSrc.similarity) {
                  collectedSourcesMap.set(src.chunkId, src);
                }
              }
              sendEvent('retrieval', {
                sources: Array.from(collectedSourcesMap.values()).slice(0, 6),
              });
            }
            responseParts.push({
              functionResponse: {
                id: call.id,
                name: fnName,
                response: result,
              },
            });
          }
          conversation.push({
            role: 'user',
            parts: responseParts,
          });
          readyToStreamFinal = true;
          continue;
        }

        const directText = turnResp.text ?? '';
        if (directText) {
          const chunkSize = 48;
          for (let i = 0; i < directText.length; i += chunkSize) {
            sendEvent('delta', { text: directText.slice(i, i + chunkSize) });
          }
          sendEvent('done', {
            toolsUsed,
            retrievedSources: Array.from(collectedSourcesMap.values()).slice(0, 6),
          });
          res.end();
          return;
        }
        break;
      }

      if (readyToStreamFinal) {
        const stream = await generateStreamWithFallback(
          ai,
          conversation,
          {
            systemInstruction,
          },
          ThinkingLevel.MEDIUM
        );
        for await (const chunk of stream) {
          if (chunk.text) {
            sendEvent('delta', { text: chunk.text });
          }
        }
      }

      sendEvent('done', {
        toolsUsed,
        retrievedSources: Array.from(collectedSourcesMap.values()).slice(0, 6),
      });
      res.end();
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      sendEvent('error', { message: formatted.message });
      res.end();
    }
  });

  // 2. Sport-Specific Training Plan Architect
  app.post('/api/ai/training-plan', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { sport, goal, experienceLevel, daysPerWeek, targetNotes, athleteContext } = req.body as {
        sport?: string;
        goal?: string;
        experienceLevel?: string;
        daysPerWeek?: number;
        targetNotes?: string;
        athleteContext?: AthleteContextBody;
      };

      if (!sport || !goal) {
        res.status(400).json({ error: 'Sport and training goal are required.' });
        return;
      }

      const ai = getAiClient();
      const recentCount = athleteContext?.recentActivities?.length ?? 0;
      const recentDistance = (athleteContext?.recentActivities ?? []).reduce(
        (s, a) => s + (Number(a.distanceKm) || 0),
        0
      );
      const latestRec = athleteContext?.latestRecovery;

      const prompt = [
        `Design a complete, sport-specific 7-day periodized training microcycle for ${sport}.`,
        `Goal: ${goal}.`,
        `Experience Level: ${experienceLevel || 'Intermediate'}.`,
        `Active Training Days per Week: ${Math.max(2, Math.min(7, Number(daysPerWeek) || 5))} (fill remaining days with active recovery or complete rest).`,
        targetNotes ? `Additional athlete preferences/constraints: ${targetNotes}.` : '',
        `Athlete recent context: ${recentCount} recent logged sessions totaling ${recentDistance.toFixed(1)} km.`,
        latestRec
          ? `Latest recovery check-in: Readiness ${latestRec.readinessStatus}, sleep ${latestRec.sleepHours}h, soreness ${latestRec.soreness}/10.`
          : '',
        'Include authentic drills, interval structures, or sport-specific technical sets (e.g., track repeats for Running, threshold intervals for Cycling, small-sided agility & plyometrics for Football/Basketball/Tennis, progressive overload sets for Strength).',
        'Return exactly 7 sessions covering Monday through Sunday.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(
        ai,
        prompt,
        {
          systemInstruction:
            'You are a certified sport-specific strength, conditioning, and endurance coach. Produce realistic, safe, actionable weekly microcycles.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              planTitle: { type: Type.STRING },
              coachSummary: { type: Type.STRING },
              weeklyTargetSummary: { type: Type.STRING },
              sessions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    day: { type: Type.STRING },
                    title: { type: Type.STRING },
                    sessionType: { type: Type.STRING },
                    durationMin: { type: Type.INTEGER },
                    intensityZone: { type: Type.STRING },
                    focus: { type: Type.STRING },
                    drills: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    recoveryTip: { type: Type.STRING },
                  },
                  required: [
                    'day',
                    'title',
                    'sessionType',
                    'durationMin',
                    'intensityZone',
                    'focus',
                    'drills',
                    'recoveryTip',
                  ],
                },
              },
            },
            required: ['planTitle', 'coachSummary', 'weeklyTargetSummary', 'sessions'],
          },
        },
        ThinkingLevel.LOW
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Natural-Language Meal Parser
  app.post('/api/ai/parse-meal', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { description, timing } = req.body as { description?: string; timing?: string };
      if (!description || !description.trim()) {
        res.status(400).json({ error: 'Please describe the meal to analyze.' });
        return;
      }

      const ai = getAiClient();
      const response = await generateWithFallback(
        ai,
        `Analyze this athlete meal description and estimate realistic nutritional macros and hydration.\nMeal timing: ${timing || 'Main Meal'}\nDescription: ${description.trim()}`,
        {
          systemInstruction:
            'You are a registered sports dietitian. Estimate realistic calories, protein (g), carbs (g), fat (g), hydration (ml), and a concise 1-sentence athletic fueling note.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Clean concise meal title (max 60 chars)' },
              calories: { type: Type.INTEGER },
              proteinG: { type: Type.INTEGER },
              carbsG: { type: Type.INTEGER },
              fatG: { type: Type.INTEGER },
              hydrationMl: { type: Type.INTEGER },
              nutritionNote: { type: Type.STRING },
            },
            required: ['name', 'calories', 'proteinG', 'carbsG', 'fatG', 'hydrationMl', 'nutritionNote'],
          },
        },
        ThinkingLevel.LOW
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Adaptive Sport Diet & Fueling Plan Generator
  app.post('/api/ai/diet-plan', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { dietaryPreference, goalType, athleteContext } = req.body as {
        dietaryPreference?: string;
        goalType?: string;
        athleteContext?: AthleteContextBody;
      };

      const ai = getAiClient();
      const weightKg = athleteContext?.profile?.weightKg ?? 70;
      const sport = athleteContext?.profile?.primarySport ?? 'Running';
      const avgRecentBurn =
        athleteContext?.recentActivities && athleteContext.recentActivities.length > 0
          ? Math.round(
              athleteContext.recentActivities
                .slice(0, 5)
                .reduce((s, a) => s + (Number(a.caloriesBurned) || 0), 0) /
                Math.min(5, athleteContext.recentActivities.length)
            )
          : 450;

      const prompt = [
        `Build a practical 1-day athletic fueling blueprint for a ${weightKg}kg ${sport} athlete.`,
        `Dietary Preference: ${dietaryPreference || 'Balanced'}.`,
        `Nutrition Goal: ${goalType || 'Performance & Recovery'}.`,
        `Average workout burn from recent sessions: ~${avgRecentBurn} kcal/session.`,
        'Provide exact daily targets and 4 realistic meals (Breakfast, Pre/Post Workout Fuel, Lunch, Dinner) matching the dietary preference.',
      ].join('\n');

      const response = await generateWithFallback(
        ai,
        prompt,
        {
          systemInstruction:
            'You are a performance sports nutritionist. Tailor carbohydrate timing, protein recovery, and electrolyte hydration specifically to training expenditure.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              dailyCalories: { type: Type.INTEGER },
              proteinG: { type: Type.INTEGER },
              carbsG: { type: Type.INTEGER },
              fatG: { type: Type.INTEGER },
              hydrationMl: { type: Type.INTEGER },
              rationale: { type: Type.STRING },
              preWorkout: { type: Type.STRING },
              intraWorkout: { type: Type.STRING },
              postWorkout: { type: Type.STRING },
              dailyMeals: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    slot: { type: Type.STRING },
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    calories: { type: Type.INTEGER },
                    proteinG: { type: Type.INTEGER },
                    carbsG: { type: Type.INTEGER },
                    fatG: { type: Type.INTEGER },
                  },
                  required: ['slot', 'title', 'description', 'calories', 'proteinG', 'carbsG', 'fatG'],
                },
              },
            },
            required: [
              'dailyCalories',
              'proteinG',
              'carbsG',
              'fatG',
              'hydrationMl',
              'rationale',
              'preWorkout',
              'intraWorkout',
              'postWorkout',
              'dailyMeals',
            ],
          },
        },
        ThinkingLevel.LOW
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 5. AI Recovery & Readiness Assistant
  app.post('/api/ai/recovery-brief', requireAuth, async (req: AuthRequest, res: Response) => {
    try {
      const { checkIn, athleteContext } = req.body as {
        checkIn?: {
          sleepHours?: number;
          restingHr?: number;
          soreness?: number;
          energy?: number;
          stress?: number;
          soreAreas?: string[];
          notes?: string;
        };
        athleteContext?: AthleteContextBody;
      };

      if (!checkIn) {
        res.status(400).json({ error: 'Recovery check-in metrics are required.' });
        return;
      }

      const ai = getAiClient();
      const recent = (athleteContext?.recentActivities ?? []).slice(0, 7);
      const totalMins = Math.round(recent.reduce((s, a) => s + (Number(a.durationSec) || 0), 0) / 60);
      const avgRpe = recent.length
        ? (recent.reduce((s, a) => s + (Number(a.perceivedEffort) || 5), 0) / recent.length).toFixed(1)
        : 'N/A';

      const prompt = [
        `Evaluate daily athletic readiness and build a targeted recovery protocol for a ${athleteContext?.profile?.primarySport || 'multi-sport'} athlete.`,
        `Check-in biometrics:`,
        `- Sleep: ${checkIn.sleepHours ?? 7} hours`,
        `- Resting HR: ${checkIn.restingHr ?? 58} bpm`,
        `- Muscle Soreness: ${checkIn.soreness ?? 4}/10`,
        `- Energy Level: ${checkIn.energy ?? 7}/10`,
        `- Stress Level: ${checkIn.stress ?? 4}/10`,
        `- Sore Muscle Areas: ${(checkIn.soreAreas ?? []).join(', ') || 'None specified'}`,
        checkIn.notes ? `- Athlete Notes: ${checkIn.notes}` : '',
        `Recent 7-session workload: ${recent.length} sessions, ${totalMins} active minutes, average RPE ${avgRpe}/10.`,
        'Return readinessStatus strictly as one of "Ready", "Moderate", or "Recover", a numeric readinessScore (1-100), loadAnalysis, concrete trainingModification, 4 targeted mobilityProtocol drills addressing the sore areas, and 3 sleepAndHydrationTips.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(
        ai,
        prompt,
        {
          systemInstruction:
            'You are a sports physiotherapist and recovery specialist. Give conservative, evidence-based load adjustments and specific mobility drills.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              readinessStatus: {
                type: Type.STRING,
                enum: ['Ready', 'Moderate', 'Recover'],
              },
              readinessScore: { type: Type.INTEGER },
              headline: { type: Type.STRING },
              loadAnalysis: { type: Type.STRING },
              trainingModification: { type: Type.STRING },
              mobilityProtocol: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    exercise: { type: Type.STRING },
                    duration: { type: Type.STRING },
                    targetArea: { type: Type.STRING },
                    cue: { type: Type.STRING },
                  },
                  required: ['exercise', 'duration', 'targetArea', 'cue'],
                },
              },
              sleepAndHydrationTips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'readinessStatus',
              'readinessScore',
              'headline',
              'loadAnalysis',
              'trainingModification',
              'mobilityProtocol',
              'sleepAndHydrationTips',
            ],
          },
        },
        ThinkingLevel.LOW
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err: unknown) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Mount Vite dev middleware or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`StridePulse server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StridePulse server:', err);
  process.exit(1);
});
