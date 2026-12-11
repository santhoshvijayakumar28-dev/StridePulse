import { getAuthHeaders } from './firebase';
import type {
  AthleteContextSnapshot,
  DietPlanSuggestion,
  DietPreference,
  FitnessLevel,
  MealTiming,
  MemoryChunkRecord,
  MemorySourceType,
  MobilityExercise,
  RagSearchMatch,
  ReadinessStatus,
  RetrievedMemorySource,
  SportType,
  TrainingSession,
} from '../types';

export interface GeneratedTrainingPlanResponse {
  planTitle: string;
  coachSummary: string;
  weeklyTargetSummary: string;
  sessions: Omit<TrainingSession, 'completed'>[];
}

export interface ParsedMealResponse {
  name: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  hydrationMl: number;
  nutritionNote: string;
}

export interface RecoveryBriefResponse {
  readinessStatus: ReadinessStatus;
  readinessScore: number;
  headline: string;
  loadAnalysis: string;
  trainingModification: string;
  mobilityProtocol: MobilityExercise[];
  sleepAndHydrationTips: string[];
}

export interface EmbedBatchResponse {
  model: string;
  dimensions: number;
  latencyMs: number;
  embeddings: { id: string; embedding: number[] }[];
}

export interface RagSearchResponse {
  model: string;
  queryDimensions: number;
  searchedCount: number;
  latencyMs: number;
  matches: RagSearchMatch[];
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(body),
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

export function embedTextsBatchApi(
  items: { id: string; text: string }[]
): Promise<EmbedBatchResponse> {
  return postJson<EmbedBatchResponse>('/api/ai/rag/embed-batch', { items });
}

export function searchAthleteMemoryApi(params: {
  query: string;
  chunks?: MemoryChunkRecord[];
  sourceType?: MemorySourceType | 'all';
  topK?: number;
}): Promise<RagSearchResponse> {
  return postJson<RagSearchResponse>('/api/ai/rag/search', {
    query: params.query,
    sourceType: params.sourceType ?? 'all',
    topK: params.topK ?? 5,
  });
}

export function generateTrainingPlanApi(params: {
  sport: SportType;
  goal: string;
  experienceLevel: FitnessLevel;
  daysPerWeek: number;
  targetNotes: string;
  athleteContext: AthleteContextSnapshot;
}): Promise<GeneratedTrainingPlanResponse> {
  return postJson<GeneratedTrainingPlanResponse>('/api/ai/training-plan', params);
}

export function parseMealApi(params: {
  description: string;
  timing: MealTiming;
}): Promise<ParsedMealResponse> {
  return postJson<ParsedMealResponse>('/api/ai/parse-meal', params);
}

export function generateDietPlanApi(params: {
  dietaryPreference: DietPreference;
  goalType: string;
  athleteContext: AthleteContextSnapshot;
}): Promise<DietPlanSuggestion> {
  return postJson<DietPlanSuggestion>('/api/ai/diet-plan', params);
}

export function generateRecoveryBriefApi(params: {
  checkIn: {
    sleepHours: number;
    restingHr: number;
    soreness: number;
    energy: number;
    stress: number;
    soreAreas: string[];
    notes: string;
  };
  athleteContext: AthleteContextSnapshot;
}): Promise<RecoveryBriefResponse> {
  return postJson<RecoveryBriefResponse>('/api/ai/recovery-brief', params);
}

export async function streamCoachResponse(params: {
  message: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  athleteContext: AthleteContextSnapshot;
  memoryChunks?: MemoryChunkRecord[];
  onTool: (label: string) => void;
  onRetrieval: (sources: RetrievedMemorySource[]) => void;
  onDelta: (chunk: string) => void;
  onDone: (toolsUsed: string[], retrievedSources: RetrievedMemorySource[]) => void;
  onError: (message: string) => void;
}): Promise<void> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/ai/coach/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify({
      message: params.message,
      history: params.history,
      athleteContext: params.athleteContext,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => '');
    params.onError(errText || `Coach request failed (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const processBlock = (block: string) => {
    const lines = block.split('\n');
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (!dataLine) return;
    try {
      const parsed = JSON.parse(dataLine);
      if (eventName === 'tool' && parsed.label) {
        params.onTool(String(parsed.label));
      } else if (eventName === 'retrieval' && Array.isArray(parsed.sources)) {
        params.onRetrieval(parsed.sources as RetrievedMemorySource[]);
      } else if (eventName === 'delta' && typeof parsed.text === 'string') {
        params.onDelta(parsed.text);
      } else if (eventName === 'done') {
        params.onDone(
          Array.isArray(parsed.toolsUsed) ? parsed.toolsUsed : [],
          Array.isArray(parsed.retrievedSources)
            ? (parsed.retrievedSources as RetrievedMemorySource[])
            : []
        );
      } else if (eventName === 'error') {
        params.onError(parsed.message || 'Coach stream encountered an error.');
      }
    } catch {
      // ignore malformed keepalive chunk
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let splitIdx = buffer.indexOf('\n\n');
    while (splitIdx !== -1) {
      const block = buffer.slice(0, splitIdx).trim();
      buffer = buffer.slice(splitIdx + 2);
      if (block) processBlock(block);
      splitIdx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    processBlock(buffer.trim());
  }
}
