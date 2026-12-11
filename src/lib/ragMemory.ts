import type {
  ActivityRecord,
  MealLogRecord,
  MemoryChunkRecord,
  MemorySourceType,
  RecoveryLogRecord,
  TrainingPlanRecord,
} from '../types';

export interface MemoryChunkDraft {
  sourceType: MemorySourceType;
  sourceId: string;
  chunkIndex: number;
  dateISO: string;
  title: string;
  content: string;
}

function formatDuration(sec: number): string {
  const totalMin = Math.max(1, Math.round(sec / 60));
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return hrs > 0 ? `${hrs}h ${mins}m` : `${mins} min`;
}

function formatPace(distanceKm: number, durationSec: number): string | null {
  if (distanceKm <= 0.1 || durationSec <= 0) return null;
  const paceSec = Math.round(durationSec / distanceKm);
  const mins = Math.floor(paceSec / 60);
  const secs = String(paceSec % 60).padStart(2, '0');
  return `${mins}:${secs}/km`;
}

export function serializeActivityToDraft(a: ActivityRecord): MemoryChunkDraft {
  const pace = formatPace(a.distanceKm, a.durationSec);
  const lines = [
    `Workout Activity (${a.sport}) on ${a.dateISO}: ${a.title}.`,
    a.distanceKm > 0
      ? `Distance: ${a.distanceKm} km in ${formatDuration(a.durationSec)}${pace ? ` (avg pace ${pace})` : ''}, Elevation gain: ${a.elevationGainM} m.`
      : `Duration: ${formatDuration(a.durationSec)}.`,
    `Effort & Biometrics: RPE ${a.perceivedEffort}/10, Avg HR ${a.avgHeartRate} bpm, Calories burned: ${a.caloriesBurned} kcal.`,
    a.notes?.trim() ? `Athlete notes: ${a.notes.trim()}` : '',
  ].filter(Boolean);

  return {
    sourceType: 'activity',
    sourceId: a.id,
    chunkIndex: 0,
    dateISO: a.dateISO,
    title: `${a.sport}: ${a.title}`.slice(0, 120),
    content: lines.join(' ').slice(0, 1450),
  };
}

export function serializeMealToDraft(m: MealLogRecord): MemoryChunkDraft {
  const lines = [
    `Nutrition Log (${m.timing}) on ${m.dateISO}: ${m.name}.`,
    `Macros: ${m.calories} kcal, ${m.proteinG}g protein, ${m.carbsG}g carbs, ${m.fatG}g fat, ${m.hydrationMl} ml hydration.`,
    m.nutritionNote?.trim() ? `Dietitian note: ${m.nutritionNote.trim()}` : '',
  ].filter(Boolean);

  return {
    sourceType: 'meal',
    sourceId: m.id,
    chunkIndex: 0,
    dateISO: m.dateISO,
    title: `${m.timing}: ${m.name}`.slice(0, 120),
    content: lines.join(' ').slice(0, 1450),
  };
}

export function serializeRecoveryToDraft(r: RecoveryLogRecord): MemoryChunkDraft {
  const soreText = r.soreAreas.length > 0 ? r.soreAreas.join(', ') : 'None reported';
  const drills = r.mobilityProtocol.map((d) => `${d.exercise} (${d.targetArea})`).join('; ');
  const lines = [
    `Recovery Check-In on ${r.dateISO}: Readiness ${r.readinessStatus} (${r.readinessScore}/100) — ${r.headline}.`,
    `Biometrics: Sleep ${r.sleepHours}h, Resting HR ${r.restingHr} bpm, Soreness ${r.soreness}/10, Energy ${r.energy}/10, Stress ${r.stress}/10.`,
    `Sore areas: ${soreText}.`,
    r.notes?.trim() ? `Athlete symptoms & notes: ${r.notes.trim()}` : '',
    r.trainingModification?.trim() ? `Training adjustment: ${r.trainingModification.trim()}` : '',
    drills ? `Mobility protocol: ${drills}.` : '',
  ].filter(Boolean);

  return {
    sourceType: 'recovery',
    sourceId: r.id,
    chunkIndex: 0,
    dateISO: r.dateISO,
    title: `Recovery ${r.readinessStatus} (${r.readinessScore}/100)`.slice(0, 120),
    content: lines.join(' ').slice(0, 1450),
  };
}

export function serializePlanToDraft(p: TrainingPlanRecord, fallbackDateISO: string): MemoryChunkDraft {
  const sessionSummary = p.sessions
    .map((s) => `${s.day}: ${s.title} (${s.durationMin}m, ${s.intensityZone}${s.completed ? ', completed' : ''})`)
    .join(' | ');
  const lines = [
    `Sport Training Plan (${p.sport}, ${p.experienceLevel}): ${p.planTitle}.`,
    `Goal: ${p.goal}. Weekly target: ${p.weeklyTargetSummary}.`,
    p.coachSummary ? `Coach summary: ${p.coachSummary}` : '',
    sessionSummary ? `Schedule: ${sessionSummary}` : '',
  ].filter(Boolean);

  return {
    sourceType: 'plan',
    sourceId: p.id,
    chunkIndex: 0,
    dateISO: fallbackDateISO,
    title: `${p.sport} Plan: ${p.planTitle}`.slice(0, 120),
    content: lines.join(' ').slice(0, 1450),
  };
}

// Sentence-aware overlapping chunker for long athlete notes / physio documents
export function chunkCustomNote(
  title: string,
  body: string,
  dateISO: string,
  sourceId: string,
  chunkSize = 460,
  overlap = 80
): MemoryChunkDraft[] {
  const cleanTitle = title.trim().slice(0, 120);
  const cleanBody = body.replace(/\s+/g, ' ').trim();
  if (!cleanBody) return [];

  if (cleanBody.length <= chunkSize) {
    return [
      {
        sourceType: 'note',
        sourceId,
        chunkIndex: 0,
        dateISO,
        title: cleanTitle,
        content: `Athlete Note (${dateISO}) — ${cleanTitle}: ${cleanBody}`.slice(0, 1450),
      },
    ];
  }

  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < cleanBody.length && chunks.length < 12) {
    let end = Math.min(cleanBody.length, cursor + chunkSize);
    if (end < cleanBody.length) {
      const sentenceCut = Math.max(
        cleanBody.lastIndexOf('. ', end),
        cleanBody.lastIndexOf('! ', end),
        cleanBody.lastIndexOf('? ', end)
      );
      if (sentenceCut > cursor + chunkSize * 0.55) {
        end = sentenceCut + 1;
      } else {
        const spaceCut = cleanBody.lastIndexOf(' ', end);
        if (spaceCut > cursor + chunkSize * 0.6) {
          end = spaceCut;
        }
      }
    }
    const piece = cleanBody.slice(cursor, end).trim();
    if (piece) chunks.push(piece);
    if (end >= cleanBody.length) break;
    cursor = Math.max(end - overlap, cursor + 1);
  }

  return chunks.map((text, idx) => ({
    sourceType: 'note',
    sourceId,
    chunkIndex: idx,
    dateISO,
    title: chunks.length > 1 ? `${cleanTitle} (Part ${idx + 1}/${chunks.length})`.slice(0, 120) : cleanTitle,
    content: `Athlete Note (${dateISO}) — ${cleanTitle}: ${text}`.slice(0, 1450),
  }));
}

export function findUnindexedMemoryDrafts(params: {
  activities: ActivityRecord[];
  meals: MealLogRecord[];
  recoveryLogs: RecoveryLogRecord[];
  plans: TrainingPlanRecord[];
  existingChunks: MemoryChunkRecord[];
  todayISO: string;
}): MemoryChunkDraft[] {
  const indexedKeys = new Set(
    params.existingChunks.map((c) => `${c.sourceType}:${c.sourceId}`)
  );

  const missing: MemoryChunkDraft[] = [];

  for (const act of params.activities) {
    if (!indexedKeys.has(`activity:${act.id}`)) {
      missing.push(serializeActivityToDraft(act));
    }
  }
  for (const rec of params.recoveryLogs) {
    if (!indexedKeys.has(`recovery:${rec.id}`)) {
      missing.push(serializeRecoveryToDraft(rec));
    }
  }
  for (const meal of params.meals) {
    if (!indexedKeys.has(`meal:${meal.id}`)) {
      missing.push(serializeMealToDraft(meal));
    }
  }
  for (const plan of params.plans) {
    if (!indexedKeys.has(`plan:${plan.id}`)) {
      missing.push(serializePlanToDraft(plan, params.todayISO));
    }
  }

  return missing;
}
