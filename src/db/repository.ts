import crypto from 'crypto';
import { and, asc, cosineDistance, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  activities,
  coachMessages,
  meals,
  memoryChunks,
  recoveryLogs,
  trainingPlans,
  users,
} from './schema.ts';
import type {
  ActivityRecord,
  AthleteProfile,
  CoachMessageRecord,
  DietPreference,
  FitnessLevel,
  MealLogRecord,
  MealTiming,
  MemoryChunkRecord,
  MemorySourceType,
  MobilityExercise,
  ReadinessStatus,
  RecoveryLogRecord,
  RetrievedMemorySource,
  RoutePoint,
  SportType,
  TrainingPlanRecord,
  TrainingSession,
} from '../types.ts';

function clampStr(val: string | undefined, max: number, fallback = ''): string {
  const clean = (val ?? fallback).trim();
  return clean.length > max ? clean.slice(0, max) : clean;
}

function clampNum(val: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function downsampleRoute(points: RoutePoint[], maxPoints = 120): RoutePoint[] {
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

function wrapDbError(context: string, error: unknown): never {
  console.error(`PostgreSQL error (${context}):`, error);
  throw new Error('Database request failed. Please try again later.', { cause: error });
}

// 1. Users / Athlete Profile (safe concurrent upsert)
export async function getOrCreateUserProfile(
  uid: string,
  email: string,
  fallbackDisplayName: string
): Promise<AthleteProfile> {
  try {
    const safeName = clampStr(fallbackDisplayName || 'Athlete', 80, 'Athlete');
    const safeEmail = clampStr(email || '', 160, '');

    await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
        primarySport: 'Running',
        fitnessLevel: 'Intermediate',
        weeklyDistanceGoalKm: 35,
        weightKg: 70,
        dietPreference: 'Balanced',
        targetEvent: 'Sub-45 min 10K',
        sampleSeeded: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail || undefined,
          updatedAt: new Date(),
        },
      });

    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    const row = rows[0];
    return {
      uid: row.uid,
      displayName: row.displayName,
      primarySport: row.primarySport as SportType,
      fitnessLevel: row.fitnessLevel as FitnessLevel,
      weeklyDistanceGoalKm: row.weeklyDistanceGoalKm,
      weightKg: row.weightKg,
      dietPreference: row.dietPreference as DietPreference,
      targetEvent: row.targetEvent,
      sampleSeeded: row.sampleSeeded,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('getOrCreateUserProfile', error);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: {
    displayName: string;
    primarySport: SportType;
    fitnessLevel: FitnessLevel;
    weeklyDistanceGoalKm: number;
    weightKg: number;
    dietPreference: DietPreference;
    targetEvent: string;
  }
): Promise<AthleteProfile | null> {
  try {
    const rows = await db
      .update(users)
      .set({
        displayName: clampStr(updates.displayName, 80, 'Athlete'),
        primarySport: updates.primarySport,
        fitnessLevel: updates.fitnessLevel,
        weeklyDistanceGoalKm: clampNum(updates.weeklyDistanceGoalKm, 0, 1000),
        weightKg: clampNum(updates.weightKg, 25, 300),
        dietPreference: updates.dietPreference,
        targetEvent: clampStr(updates.targetEvent, 120, ''),
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid))
      .returning();

    const row = rows[0];
    if (!row) return null;
    return {
      uid: row.uid,
      displayName: row.displayName,
      primarySport: row.primarySport as SportType,
      fitnessLevel: row.fitnessLevel as FitnessLevel,
      weeklyDistanceGoalKm: row.weeklyDistanceGoalKm,
      weightKg: row.weightKg,
      dietPreference: row.dietPreference as DietPreference,
      targetEvent: row.targetEvent,
      sampleSeeded: row.sampleSeeded,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('updateUserProfile', error);
  }
}

// 2. Activities
export async function listUserActivities(uid: string): Promise<ActivityRecord[]> {
  try {
    const rows = await db
      .select()
      .from(activities)
      .where(eq(activities.userId, uid))
      .orderBy(desc(activities.dateISO), desc(activities.createdAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      title: r.title,
      sport: r.sport as SportType,
      dateISO: r.dateISO,
      distanceKm: r.distanceKm,
      durationSec: r.durationSec,
      elevationGainM: r.elevationGainM,
      caloriesBurned: r.caloriesBurned,
      perceivedEffort: r.perceivedEffort,
      avgHeartRate: r.avgHeartRate,
      notes: r.notes,
      routePoints: Array.isArray(r.routePoints) ? r.routePoints : [],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserActivities', error);
  }
}

export async function createUserActivity(
  uid: string,
  input: Omit<ActivityRecord, 'id' | 'userId' | 'createdAt'>
): Promise<ActivityRecord> {
  try {
    const id = crypto.randomUUID();
    const values = {
      id,
      userId: uid,
      title: clampStr(input.title, 100, `${input.sport} Session`),
      sport: input.sport,
      dateISO: /^\d{4}-\d{2}-\d{2}$/.test(input.dateISO) ? input.dateISO : todayISO(),
      distanceKm: clampNum(Number((Number(input.distanceKm) || 0).toFixed(2)), 0, 500),
      durationSec: clampNum(Math.round(Number(input.durationSec) || 60), 1, 172800),
      elevationGainM: clampNum(Math.round(Number(input.elevationGainM) || 0), 0, 20000),
      caloriesBurned: clampNum(Math.round(Number(input.caloriesBurned) || 0), 0, 25000),
      perceivedEffort: clampNum(Math.round(Number(input.perceivedEffort) || 5), 1, 10),
      avgHeartRate: clampNum(Math.round(Number(input.avgHeartRate) || 0), 0, 240),
      notes: clampStr(input.notes, 600, ''),
      routePoints: downsampleRoute(input.routePoints, 120),
    };

    const [row] = await db.insert(activities).values(values).returning();
    return {
      ...values,
      sport: row.sport as SportType,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('createUserActivity', error);
  }
}

export async function deleteUserActivity(uid: string, activityId: string): Promise<void> {
  try {
    await db
      .delete(activities)
      .where(and(eq(activities.id, activityId), eq(activities.userId, uid)));
  } catch (error) {
    wrapDbError('deleteUserActivity', error);
  }
}

// 3. Training Plans
export async function listUserTrainingPlans(uid: string): Promise<TrainingPlanRecord[]> {
  try {
    const rows = await db
      .select()
      .from(trainingPlans)
      .where(eq(trainingPlans.userId, uid))
      .orderBy(desc(trainingPlans.createdAt))
      .limit(15);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      planTitle: r.planTitle,
      sport: r.sport as SportType,
      goal: r.goal,
      experienceLevel: r.experienceLevel as FitnessLevel,
      daysPerWeek: r.daysPerWeek,
      coachSummary: r.coachSummary,
      weeklyTargetSummary: r.weeklyTargetSummary,
      sessions: Array.isArray(r.sessions) ? r.sessions : [],
      active: r.active,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserTrainingPlans', error);
  }
}

export async function createUserTrainingPlan(
  uid: string,
  input: Omit<TrainingPlanRecord, 'id' | 'userId' | 'active' | 'createdAt' | 'updatedAt'>
): Promise<TrainingPlanRecord> {
  try {
    const cleanSessions: TrainingSession[] = (Array.isArray(input.sessions) ? input.sessions : [])
      .slice(0, 7)
      .map((s) => ({
        day: clampStr(s.day, 20, 'Day'),
        title: clampStr(s.title, 100, 'Training Session'),
        sessionType: clampStr(s.sessionType, 40, 'Workout'),
        durationMin: clampNum(Math.round(Number(s.durationMin) || 0), 0, 480),
        intensityZone: clampStr(s.intensityZone, 50, 'Zone 2'),
        focus: clampStr(s.focus, 200, ''),
        drills: Array.isArray(s.drills) ? s.drills.slice(0, 6).map((d) => clampStr(d, 160)) : [],
        recoveryTip: clampStr(s.recoveryTip, 200, ''),
        completed: Boolean(s.completed),
      }));

    await db
      .update(trainingPlans)
      .set({ active: false, updatedAt: new Date() })
      .where(and(eq(trainingPlans.userId, uid), eq(trainingPlans.active, true)));

    const id = crypto.randomUUID();
    const values = {
      id,
      userId: uid,
      planTitle: clampStr(input.planTitle, 120, `${input.sport} Microcycle`),
      sport: input.sport,
      goal: clampStr(input.goal, 160, 'Improve performance'),
      experienceLevel: input.experienceLevel,
      daysPerWeek: clampNum(Math.round(Number(input.daysPerWeek) || 5), 1, 7),
      coachSummary: clampStr(input.coachSummary, 800, ''),
      weeklyTargetSummary: clampStr(input.weeklyTargetSummary, 240, ''),
      sessions: cleanSessions,
      active: true,
    };

    const [row] = await db.insert(trainingPlans).values(values).returning();
    return {
      ...values,
      sport: row.sport as SportType,
      experienceLevel: row.experienceLevel as FitnessLevel,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('createUserTrainingPlan', error);
  }
}

export async function updateUserTrainingPlanSessions(
  uid: string,
  planId: string,
  sessions: TrainingSession[]
): Promise<void> {
  try {
    const cleanSessions: TrainingSession[] = (Array.isArray(sessions) ? sessions : [])
      .slice(0, 7)
      .map((s) => ({
        day: clampStr(s.day, 20, 'Day'),
        title: clampStr(s.title, 100, 'Training Session'),
        sessionType: clampStr(s.sessionType, 40, 'Workout'),
        durationMin: clampNum(Math.round(Number(s.durationMin) || 0), 0, 480),
        intensityZone: clampStr(s.intensityZone, 50, 'Zone 2'),
        focus: clampStr(s.focus, 200, ''),
        drills: Array.isArray(s.drills) ? s.drills.slice(0, 6).map((d) => clampStr(d, 160)) : [],
        recoveryTip: clampStr(s.recoveryTip, 200, ''),
        completed: Boolean(s.completed),
      }));

    await db
      .update(trainingPlans)
      .set({ sessions: cleanSessions, updatedAt: new Date() })
      .where(and(eq(trainingPlans.id, planId), eq(trainingPlans.userId, uid)));
  } catch (error) {
    wrapDbError('updateUserTrainingPlanSessions', error);
  }
}

// 4. Meals
export async function listUserMeals(uid: string): Promise<MealLogRecord[]> {
  try {
    const rows = await db
      .select()
      .from(meals)
      .where(eq(meals.userId, uid))
      .orderBy(desc(meals.createdAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      dateISO: r.dateISO,
      name: r.name,
      timing: r.timing as MealTiming,
      calories: r.calories,
      proteinG: r.proteinG,
      carbsG: r.carbsG,
      fatG: r.fatG,
      hydrationMl: r.hydrationMl,
      nutritionNote: r.nutritionNote,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserMeals', error);
  }
}

export async function createUserMeal(
  uid: string,
  input: Omit<MealLogRecord, 'id' | 'userId' | 'createdAt'>
): Promise<MealLogRecord> {
  try {
    const validTimings: MealTiming[] = ['Pre-Workout', 'Post-Workout', 'Main Meal', 'Snack'];
    const timing: MealTiming = validTimings.includes(input.timing) ? input.timing : 'Main Meal';
    const id = crypto.randomUUID();
    const values = {
      id,
      userId: uid,
      dateISO: /^\d{4}-\d{2}-\d{2}$/.test(input.dateISO) ? input.dateISO : todayISO(),
      name: clampStr(input.name, 100, 'Logged Meal'),
      timing,
      calories: clampNum(Math.round(Number(input.calories) || 0), 0, 6000),
      proteinG: clampNum(Math.round(Number(input.proteinG) || 0), 0, 400),
      carbsG: clampNum(Math.round(Number(input.carbsG) || 0), 0, 800),
      fatG: clampNum(Math.round(Number(input.fatG) || 0), 0, 300),
      hydrationMl: clampNum(Math.round(Number(input.hydrationMl) || 0), 0, 5000),
      nutritionNote: clampStr(input.nutritionNote, 300, ''),
    };
    const [row] = await db.insert(meals).values(values).returning();
    return {
      ...values,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('createUserMeal', error);
  }
}

export async function deleteUserMeal(uid: string, mealId: string): Promise<void> {
  try {
    await db.delete(meals).where(and(eq(meals.id, mealId), eq(meals.userId, uid)));
  } catch (error) {
    wrapDbError('deleteUserMeal', error);
  }
}

// 5. Recovery Logs
export async function listUserRecoveryLogs(uid: string): Promise<RecoveryLogRecord[]> {
  try {
    const rows = await db
      .select()
      .from(recoveryLogs)
      .where(eq(recoveryLogs.userId, uid))
      .orderBy(desc(recoveryLogs.createdAt))
      .limit(20);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      dateISO: r.dateISO,
      sleepHours: r.sleepHours,
      restingHr: r.restingHr,
      soreness: r.soreness,
      energy: r.energy,
      stress: r.stress,
      soreAreas: Array.isArray(r.soreAreas) ? r.soreAreas : [],
      notes: r.notes,
      readinessStatus: r.readinessStatus as ReadinessStatus,
      readinessScore: r.readinessScore,
      headline: r.headline,
      loadAnalysis: r.loadAnalysis,
      trainingModification: r.trainingModification,
      mobilityProtocol: Array.isArray(r.mobilityProtocol) ? r.mobilityProtocol : [],
      sleepAndHydrationTips: Array.isArray(r.sleepAndHydrationTips) ? r.sleepAndHydrationTips : [],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserRecoveryLogs', error);
  }
}

export async function createUserRecoveryLog(
  uid: string,
  input: Omit<RecoveryLogRecord, 'id' | 'userId' | 'createdAt'>
): Promise<RecoveryLogRecord> {
  try {
    const validStatuses: ReadinessStatus[] = ['Ready', 'Moderate', 'Recover'];
    const readinessStatus: ReadinessStatus = validStatuses.includes(input.readinessStatus)
      ? input.readinessStatus
      : 'Moderate';

    const id = crypto.randomUUID();
    const values = {
      id,
      userId: uid,
      dateISO: /^\d{4}-\d{2}-\d{2}$/.test(input.dateISO) ? input.dateISO : todayISO(),
      sleepHours: clampNum(Number((Number(input.sleepHours) || 7).toFixed(1)), 0, 24),
      restingHr: clampNum(Math.round(Number(input.restingHr) || 58), 30, 200),
      soreness: clampNum(Math.round(Number(input.soreness) || 4), 1, 10),
      energy: clampNum(Math.round(Number(input.energy) || 7), 1, 10),
      stress: clampNum(Math.round(Number(input.stress) || 4), 1, 10),
      soreAreas: Array.isArray(input.soreAreas)
        ? input.soreAreas.slice(0, 12).map((s) => clampStr(s, 40)).filter(Boolean)
        : [],
      notes: clampStr(input.notes, 400, ''),
      readinessStatus,
      readinessScore: clampNum(Math.round(Number(input.readinessScore) || 70), 0, 100),
      headline: clampStr(input.headline, 140, 'Daily Readiness Assessment'),
      loadAnalysis: clampStr(input.loadAnalysis, 600, ''),
      trainingModification: clampStr(input.trainingModification, 600, ''),
      mobilityProtocol: (Array.isArray(input.mobilityProtocol)
        ? input.mobilityProtocol.slice(0, 10).map((m) => ({
            exercise: clampStr(m.exercise, 80),
            duration: clampStr(m.duration, 40),
            targetArea: clampStr(m.targetArea, 50),
            cue: clampStr(m.cue, 180),
          }))
        : []) as MobilityExercise[],
      sleepAndHydrationTips: Array.isArray(input.sleepAndHydrationTips)
        ? input.sleepAndHydrationTips.slice(0, 8).map((t) => clampStr(t, 240)).filter(Boolean)
        : [],
    };

    const [row] = await db.insert(recoveryLogs).values(values).returning();
    return {
      ...values,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('createUserRecoveryLog', error);
  }
}

// 6. Coach Messages
export async function listUserCoachMessages(uid: string): Promise<CoachMessageRecord[]> {
  try {
    const rows = await db
      .select()
      .from(coachMessages)
      .where(eq(coachMessages.userId, uid))
      .orderBy(asc(coachMessages.createdAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      role: r.role as 'user' | 'assistant',
      content: r.content,
      toolsUsed: Array.isArray(r.toolsUsed) ? r.toolsUsed : [],
      retrievedSources: Array.isArray(r.retrievedSources) ? r.retrievedSources : [],
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserCoachMessages', error);
  }
}

export async function createUserCoachMessage(
  uid: string,
  role: 'user' | 'assistant',
  content: string,
  toolsUsed: string[] = [],
  retrievedSources: RetrievedMemorySource[] = []
): Promise<CoachMessageRecord> {
  try {
    const validSourceTypes: MemorySourceType[] = ['activity', 'recovery', 'meal', 'plan', 'note'];
    const cleanSources: RetrievedMemorySource[] = (Array.isArray(retrievedSources) ? retrievedSources : [])
      .slice(0, 8)
      .map((s) => ({
        chunkId: clampStr(s.chunkId, 128, 'chunk'),
        title: clampStr(s.title, 120, 'Memory Source'),
        sourceType: validSourceTypes.includes(s.sourceType) ? s.sourceType : 'note',
        dateISO: /^\d{4}-\d{2}-\d{2}$/.test(s.dateISO) ? s.dateISO : todayISO(),
        similarity: clampNum(Number(Number(s.similarity).toFixed(4)), -1, 1),
      }));

    const id = crypto.randomUUID();
    const safeRole: 'user' | 'assistant' = role === 'assistant' ? 'assistant' : 'user';
    const values = {
      id,
      userId: uid,
      role: safeRole,
      content: clampStr(content, 6000, '...'),
      toolsUsed: (Array.isArray(toolsUsed) ? toolsUsed : [])
        .slice(0, 10)
        .map((t) => clampStr(t, 120))
        .filter(Boolean),
      retrievedSources: cleanSources,
    };

    const [row] = await db.insert(coachMessages).values(values).returning();
    return {
      ...values,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('createUserCoachMessage', error);
  }
}

export async function clearUserCoachHistory(uid: string): Promise<void> {
  try {
    await db.delete(coachMessages).where(eq(coachMessages.userId, uid));
  } catch (error) {
    wrapDbError('clearUserCoachHistory', error);
  }
}

// 7. Semantic Memory Vector Chunks (PostgreSQL + pgvector)
export async function listUserMemoryChunks(uid: string): Promise<MemoryChunkRecord[]> {
  try {
    const rows = await db
      .select()
      .from(memoryChunks)
      .where(eq(memoryChunks.userId, uid))
      .orderBy(desc(memoryChunks.dateISO), desc(memoryChunks.createdAt))
      .limit(150);

    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      sourceType: r.sourceType as MemorySourceType,
      sourceId: r.sourceId,
      chunkIndex: r.chunkIndex,
      dateISO: r.dateISO,
      title: r.title,
      content: r.content,
      embedding: Array.isArray(r.embedding) ? r.embedding : [],
      embeddingModel: r.embeddingModel,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listUserMemoryChunks', error);
  }
}

export async function createUserMemoryChunksBatch(
  uid: string,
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
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  try {
    const validTypes: MemorySourceType[] = ['activity', 'recovery', 'meal', 'plan', 'note'];
    const prepared = chunks
      .slice(0, 30)
      .map((item) => {
        const safeVec = Array.isArray(item.embedding)
          ? item.embedding.slice(0, 256).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0))
          : [];
        if (safeVec.length !== 256) return null;
        return {
          id: crypto.randomUUID(),
          userId: uid,
          sourceType: validTypes.includes(item.sourceType) ? item.sourceType : 'note',
          sourceId: item.sourceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'src',
          chunkIndex: clampNum(Math.round(Number(item.chunkIndex) || 0), 0, 50),
          dateISO: /^\d{4}-\d{2}-\d{2}$/.test(item.dateISO) ? item.dateISO : todayISO(),
          title: clampStr(item.title, 120, 'Memory Chunk'),
          content: clampStr(item.content, 1500, '...'),
          embedding: safeVec,
          embeddingModel: clampStr(item.embeddingModel, 64, 'gemini-embedding-2'),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    if (prepared.length === 0) return [];

    const rows = await db.insert(memoryChunks).values(prepared).returning();
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      sourceType: r.sourceType as MemorySourceType,
      sourceId: r.sourceId,
      chunkIndex: r.chunkIndex,
      dateISO: r.dateISO,
      title: r.title,
      content: r.content,
      embedding: Array.isArray(r.embedding) ? r.embedding : [],
      embeddingModel: r.embeddingModel,
      createdAt: r.createdAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('createUserMemoryChunksBatch', error);
  }
}

export async function deleteUserMemoryChunk(uid: string, chunkId: string): Promise<void> {
  try {
    await db
      .delete(memoryChunks)
      .where(and(eq(memoryChunks.id, chunkId), eq(memoryChunks.userId, uid)));
  } catch (error) {
    wrapDbError('deleteUserMemoryChunk', error);
  }
}

export async function deleteUserMemoryChunksBySource(
  uid: string,
  sourceId: string
): Promise<string[]> {
  try {
    const deleted = await db
      .delete(memoryChunks)
      .where(and(eq(memoryChunks.userId, uid), eq(memoryChunks.sourceId, sourceId)))
      .returning({ id: memoryChunks.id });
    return deleted.map((d) => d.id);
  } catch (error) {
    wrapDbError('deleteUserMemoryChunksBySource', error);
  }
}

export interface PgVectorCandidate {
  id: string;
  sourceType: MemorySourceType;
  sourceId: string;
  dateISO: string;
  title: string;
  content: string;
  cosineSimilarity: number;
}

export async function searchUserMemoryPgVector(
  uid: string,
  queryEmbedding: number[],
  options: { sourceType?: string; candidateLimit?: number }
): Promise<{ totalCount: number; candidates: PgVectorCandidate[] }> {
  try {
    const validTypes = new Set(['activity', 'recovery', 'meal', 'plan', 'note']);
    const normalizedFilter =
      options.sourceType && validTypes.has(options.sourceType.toLowerCase())
        ? options.sourceType.toLowerCase()
        : null;

    const whereClause = normalizedFilter
      ? and(eq(memoryChunks.userId, uid), eq(memoryChunks.sourceType, normalizedFilter))
      : eq(memoryChunks.userId, uid);

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(memoryChunks)
      .where(whereClause);

    if (!count || count === 0) {
      return { totalCount: 0, candidates: [] };
    }

    const similarityExpr = sql<number>`1 - (${cosineDistance(memoryChunks.embedding, queryEmbedding)})`;
    const limitVal = Math.max(1, Math.min(40, options.candidateLimit ?? 25));

    const rows = await db
      .select({
        id: memoryChunks.id,
        sourceType: memoryChunks.sourceType,
        sourceId: memoryChunks.sourceId,
        dateISO: memoryChunks.dateISO,
        title: memoryChunks.title,
        content: memoryChunks.content,
        cosineSimilarity: similarityExpr,
      })
      .from(memoryChunks)
      .where(whereClause)
      .orderBy(desc(similarityExpr))
      .limit(limitVal);

    return {
      totalCount: count,
      candidates: rows.map((r) => ({
        id: r.id,
        sourceType: r.sourceType as MemorySourceType,
        sourceId: r.sourceId,
        dateISO: r.dateISO,
        title: r.title,
        content: r.content,
        cosineSimilarity: Math.max(-1, Math.min(1, Number(r.cosineSimilarity) || 0)),
      })),
    };
  } catch (error) {
    wrapDbError('searchUserMemoryPgVector', error);
  }
}

export async function countUserMemoryChunks(uid: string): Promise<number> {
  try {
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(memoryChunks)
      .where(eq(memoryChunks.userId, uid));
    return Number(count) || 0;
  } catch (error) {
    wrapDbError('countUserMemoryChunks', error);
  }
}

// 8. Guarded Sample Season Seeder (PostgreSQL transaction)
export async function seedUserSampleSeason(uid: string): Promise<void> {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing[0]?.sampleSeeded) return;

    const embarcaderoRun: RoutePoint[] = [
      { lat: 37.7955, lng: -122.3937 },
      { lat: 37.7998, lng: -122.3976 },
      { lat: 37.8044, lng: -122.4018 },
      { lat: 37.8079, lng: -122.4098 },
      { lat: 37.8068, lng: -122.4215 },
      { lat: 37.8054, lng: -122.4328 },
      { lat: 37.8049, lng: -122.4445 },
      { lat: 37.8042, lng: -122.4562 },
    ];

    const parkCycle: RoutePoint[] = [
      { lat: 37.7694, lng: -122.4545 },
      { lat: 37.7712, lng: -122.4682 },
      { lat: 37.7706, lng: -122.4825 },
      { lat: 37.7689, lng: -122.4968 },
      { lat: 37.7662, lng: -122.5092 },
      { lat: 37.7641, lng: -122.4911 },
      { lat: 37.7654, lng: -122.4735 },
      { lat: 37.7685, lng: -122.4561 },
    ];

    const hillTempo: RoutePoint[] = [
      { lat: 37.7749, lng: -122.4312 },
      { lat: 37.7775, lng: -122.4375 },
      { lat: 37.7801, lng: -122.4422 },
      { lat: 37.7782, lng: -122.4481 },
      { lat: 37.7745, lng: -122.4445 },
      { lat: 37.7731, lng: -122.4368 },
    ];

    await db.transaction(async (tx) => {
      await tx.insert(activities).values([
        {
          id: crypto.randomUUID(),
          userId: uid,
          title: 'Waterfront Threshold Tempo',
          sport: 'Running',
          dateISO: daysAgoISO(1),
          distanceKm: 10.4,
          durationSec: 2820,
          elevationGainM: 84,
          caloriesBurned: 690,
          perceivedEffort: 8,
          avgHeartRate: 168,
          notes: 'Held 4:31/km through middle 6 km block. Strong negative split into headwind.',
          routePoints: embarcaderoRun,
        },
        {
          id: crypto.randomUUID(),
          userId: uid,
          title: 'Park Loop Endurance Ride',
          sport: 'Cycling',
          dateISO: daysAgoISO(2),
          distanceKm: 28.6,
          durationSec: 3690,
          elevationGainM: 310,
          caloriesBurned: 820,
          perceivedEffort: 6,
          avgHeartRate: 146,
          notes: 'Steady Zone 2 aerobic cadence around 88 rpm. Felt fresh on climbs.',
          routePoints: parkCycle,
        },
        {
          id: crypto.randomUUID(),
          userId: uid,
          title: 'Midweek Hill Strides & Progression',
          sport: 'Running',
          dateISO: daysAgoISO(4),
          distanceKm: 7.8,
          durationSec: 2340,
          elevationGainM: 142,
          caloriesBurned: 540,
          perceivedEffort: 7,
          avgHeartRate: 159,
          notes: '6x20s steep hill sprints after 5 km easy warmup. Slight calf tightness late.',
          routePoints: hillTempo,
        },
        {
          id: crypto.randomUUID(),
          userId: uid,
          title: 'Lower Body Power & Core Stability',
          sport: 'Strength',
          dateISO: daysAgoISO(5),
          distanceKm: 0,
          durationSec: 2700,
          elevationGainM: 0,
          caloriesBurned: 340,
          perceivedEffort: 7,
          avgHeartRate: 124,
          notes: 'Trap bar deadlifts 4x5, Bulgarian split squats 3x8, single-leg calf raises.',
          routePoints: [],
        },
      ]);

      await tx.insert(meals).values([
        {
          id: crypto.randomUUID(),
          userId: uid,
          dateISO: todayISO(),
          name: 'Oats, Banana, Whey & Chia Bowl',
          timing: 'Pre-Workout',
          calories: 520,
          proteinG: 34,
          carbsG: 74,
          fatG: 10,
          hydrationMl: 500,
          nutritionNote: 'Fast-digesting glycogen preload paired with 34g lean protein.',
        },
        {
          id: crypto.randomUUID(),
          userId: uid,
          dateISO: todayISO(),
          name: 'Grilled Chicken, Brown Rice & Avocado Bowl',
          timing: 'Post-Workout',
          calories: 680,
          proteinG: 48,
          carbsG: 72,
          fatG: 21,
          hydrationMl: 750,
          nutritionNote: 'Balanced 3:2 carb-to-protein ratio supporting muscle glycogen replenishment.',
        },
      ]);

      await tx.insert(recoveryLogs).values({
        id: crypto.randomUUID(),
        userId: uid,
        dateISO: todayISO(),
        sleepHours: 7.4,
        restingHr: 54,
        soreness: 5,
        energy: 7,
        stress: 4,
        soreAreas: ['Calves', 'Hamstrings'],
        notes: 'Mild calf tightness after yesterday’s threshold tempo; sleep quality was solid.',
        readinessStatus: 'Moderate',
        readinessScore: 76,
        headline: 'Aerobic Readiness Good — Keep Intensity Controlled Today',
        loadAnalysis:
          'Your last 4 sessions combined threshold running, hills, and lower-body strength. Resting HR (54 bpm) is stable, but localized calf fatigue suggests avoiding max-velocity sprints today.',
        trainingModification:
          'Keep today’s workout in Zone 1–2 aerobic effort (35–45 min) or swap to low-impact cycling/mobility before tomorrow’s quality session.',
        mobilityProtocol: [
          {
            exercise: 'Bent-Knee Soleus Wall Stretch',
            duration: '2 x 45s per side',
            targetArea: 'Calves',
            cue: 'Keep back heel pressed down while driving knee gently forward over toes.',
          },
          {
            exercise: 'Active Straight-Leg Hamstring Floss',
            duration: '2 x 12 reps per side',
            targetArea: 'Hamstrings',
            cue: 'Flex foot at top of range without rounding lower back.',
          },
          {
            exercise: 'Foam Roll Gastrocnemius & Achilles',
            duration: '90s per leg',
            targetArea: 'Calves',
            cue: 'Pause 15s on tender spots and point/flex ankle slowly.',
          },
        ],
        sleepAndHydrationTips: [
          'Aim for 8+ hours sleep tonight with a 15-minute screen-free wind-down.',
          'Add 500–750mg sodium electrolytes to post-run water to ease calf cramping.',
          'Hit 30g slow-digesting protein before bed to aid overnight tissue repair.',
        ],
      });

      await tx
        .update(users)
        .set({ sampleSeeded: true, updatedAt: new Date() })
        .where(eq(users.uid, uid));
    });
  } catch (error) {
    wrapDbError('seedUserSampleSeason', error);
  }
}
