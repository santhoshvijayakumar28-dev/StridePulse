import { getAuthHeaders } from './firebase';
import type {
  ActivityRecord,
  AthleteProfile,
  CoachMessageRecord,
  DietPreference,
  FitnessLevel,
  MealLogRecord,
  MemoryChunkRecord,
  MemorySourceType,
  RecoveryLogRecord,
  RetrievedMemorySource,
  RoutePoint,
  SportType,
  TrainingPlanRecord,
  TrainingSession,
} from '../types';

export function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function downsampleRoute(points: RoutePoint[], maxPoints = 120): RoutePoint[] {
  if (!Array.isArray(points) || points.length === 0) return [];
  const valid = points
    .filter((p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
    .map((p) => ({
      lat: Number(p.lat.toFixed(6)),
      lng: Number(p.lng.toFixed(6)),
    }));
  if (valid.length <= maxPoints) return valid;
  const step = (valid.length - 1) / (maxPoints - 1);
  const sampled: RoutePoint[] = [];
  for (let i = 0; i < maxPoints; i++) {
    sampled.push(valid[Math.round(i * step)]);
  }
  return sampled;
}

async function apiRequest<T>(
  url: string,
  options: { method?: string; body?: unknown } = {}
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(url, {
    method: options.method ?? 'GET',
    headers: {
      ...authHeaders,
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!res.ok) {
    const errData = isJson ? await res.json().catch(() => ({})) : {};
    throw new Error(
      errData.error || errData.detail || `Request failed (${res.status})`
    );
  }

  if (!isJson) {
    throw new Error(
      'Backend API is unreachable (received non-JSON response). Ensure the API server and Vite proxy are running.'
    );
  }

  return (await res.json()) as T;
}

export interface BootstrapPayload {
  profile: AthleteProfile;
  activities: ActivityRecord[];
  plans: TrainingPlanRecord[];
  meals: MealLogRecord[];
  recoveryLogs: RecoveryLogRecord[];
  coachMessages: CoachMessageRecord[];
  memoryChunks: MemoryChunkRecord[];
}

export function fetchBootstrapData(fallbackDisplayName: string): Promise<BootstrapPayload> {
  const qs = new URLSearchParams({ displayName: fallbackDisplayName || 'Athlete' });
  return apiRequest<BootstrapPayload>(`/api/data/bootstrap?${qs.toString()}`);
}

export function updateAthleteProfile(updates: {
  displayName: string;
  primarySport: SportType;
  fitnessLevel: FitnessLevel;
  weeklyDistanceGoalKm: number;
  weightKg: number;
  dietPreference: DietPreference;
  targetEvent: string;
}): Promise<AthleteProfile> {
  return apiRequest<AthleteProfile>('/api/data/profile', {
    method: 'PUT',
    body: updates,
  });
}

export function seedSampleSeason(): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/data/seed', {
    method: 'POST',
  });
}

export function createActivity(
  input: Omit<ActivityRecord, 'id' | 'userId' | 'createdAt'>
): Promise<ActivityRecord> {
  return apiRequest<ActivityRecord>('/api/data/activities', {
    method: 'POST',
    body: {
      ...input,
      routePoints: downsampleRoute(input.routePoints, 120),
    },
  });
}

export function deleteActivity(
  activityId: string
): Promise<{ ok: boolean; removedChunkIds: string[] }> {
  return apiRequest<{ ok: boolean; removedChunkIds: string[] }>(
    `/api/data/activities/${encodeURIComponent(activityId)}`,
    { method: 'DELETE' }
  );
}

export function saveTrainingPlan(
  input: Omit<TrainingPlanRecord, 'id' | 'userId' | 'active' | 'createdAt' | 'updatedAt'>
): Promise<TrainingPlanRecord> {
  return apiRequest<TrainingPlanRecord>('/api/data/plans', {
    method: 'POST',
    body: input,
  });
}

export function toggleTrainingSession(
  planId: string,
  sessions: TrainingSession[]
): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(
    `/api/data/plans/${encodeURIComponent(planId)}/sessions`,
    {
      method: 'PATCH',
      body: { sessions },
    }
  );
}

export function createMealLog(
  input: Omit<MealLogRecord, 'id' | 'userId' | 'createdAt'>
): Promise<MealLogRecord> {
  return apiRequest<MealLogRecord>('/api/data/meals', {
    method: 'POST',
    body: input,
  });
}

export function deleteMealLog(
  mealId: string
): Promise<{ ok: boolean; removedChunkIds: string[] }> {
  return apiRequest<{ ok: boolean; removedChunkIds: string[] }>(
    `/api/data/meals/${encodeURIComponent(mealId)}`,
    { method: 'DELETE' }
  );
}

export function createRecoveryLog(
  input: Omit<RecoveryLogRecord, 'id' | 'userId' | 'createdAt'>
): Promise<RecoveryLogRecord> {
  return apiRequest<RecoveryLogRecord>('/api/data/recovery', {
    method: 'POST',
    body: input,
  });
}

export function saveCoachMessage(
  role: 'user' | 'assistant',
  content: string,
  toolsUsed: string[] = [],
  retrievedSources: RetrievedMemorySource[] = []
): Promise<CoachMessageRecord> {
  return apiRequest<CoachMessageRecord>('/api/data/coach-messages', {
    method: 'POST',
    body: { role, content, toolsUsed, retrievedSources },
  });
}

export function clearCoachHistory(): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/data/coach-messages', {
    method: 'DELETE',
  });
}

export async function createMemoryChunksBatch(
  chunks: {
    sourceType: MemorySourceType;
    sourceId: string;
    chunkIndex: number;
    dateISO: string;
    title: string;
    content: string;
    embedding: number[];
    embeddingModel: string;
  }[]
): Promise<MemoryChunkRecord[]> {
  if (chunks.length === 0) return [];
  const res = await apiRequest<{ chunks: MemoryChunkRecord[] }>(
    '/api/data/memory-chunks/batch',
    {
      method: 'POST',
      body: { chunks },
    }
  );
  return res.chunks ?? [];
}

export function deleteMemoryChunk(chunkId: string): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>(
    `/api/data/memory-chunks/${encodeURIComponent(chunkId)}`,
    { method: 'DELETE' }
  );
}
