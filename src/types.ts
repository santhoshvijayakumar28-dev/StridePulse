export type SportType =
  | 'Running'
  | 'Cycling'
  | 'Triathlon'
  | 'Swimming'
  | 'Football'
  | 'Basketball'
  | 'Tennis'
  | 'Strength';

export type FitnessLevel = 'Beginner' | 'Intermediate' | 'Advanced' | 'Competitive';

export type DietPreference =
  | 'Balanced'
  | 'High-Carb Endurance'
  | 'High-Protein'
  | 'Vegetarian'
  | 'Vegan'
  | 'Mediterranean';

export type MealTiming = 'Pre-Workout' | 'Post-Workout' | 'Main Meal' | 'Snack';

export type ReadinessStatus = 'Ready' | 'Moderate' | 'Recover';

export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface AthleteProfile {
  uid: string;
  displayName: string;
  primarySport: SportType;
  fitnessLevel: FitnessLevel;
  weeklyDistanceGoalKm: number;
  weightKg: number;
  dietPreference: DietPreference;
  targetEvent: string;
  sampleSeeded: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityRecord {
  id: string;
  userId: string;
  title: string;
  sport: SportType;
  dateISO: string; // YYYY-MM-DD
  distanceKm: number;
  durationSec: number;
  elevationGainM: number;
  caloriesBurned: number;
  perceivedEffort: number; // 1-10
  avgHeartRate: number;
  notes: string;
  routePoints: RoutePoint[];
  createdAt?: unknown;
}

export interface TrainingSession {
  day: string;
  title: string;
  sessionType: string;
  durationMin: number;
  intensityZone: string;
  focus: string;
  drills: string[];
  recoveryTip: string;
  completed: boolean;
}

export interface TrainingPlanRecord {
  id: string;
  userId: string;
  planTitle: string;
  sport: SportType;
  goal: string;
  experienceLevel: FitnessLevel;
  daysPerWeek: number;
  coachSummary: string;
  weeklyTargetSummary: string;
  sessions: TrainingSession[];
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MealLogRecord {
  id: string;
  userId: string;
  dateISO: string;
  name: string;
  timing: MealTiming;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  hydrationMl: number;
  nutritionNote: string;
  createdAt?: unknown;
}

export interface DietPlanSuggestion {
  dailyCalories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  hydrationMl: number;
  rationale: string;
  preWorkout: string;
  intraWorkout: string;
  postWorkout: string;
  dailyMeals: {
    slot: string;
    title: string;
    description: string;
    calories: number;
    proteinG: number;
    carbsG: number;
    fatG: number;
  }[];
}

export interface MobilityExercise {
  exercise: string;
  duration: string;
  targetArea: string;
  cue: string;
}

export interface RecoveryLogRecord {
  id: string;
  userId: string;
  dateISO: string;
  sleepHours: number;
  restingHr: number;
  soreness: number; // 1-10
  energy: number; // 1-10
  stress: number; // 1-10
  soreAreas: string[];
  notes: string;
  readinessStatus: ReadinessStatus;
  readinessScore: number; // 1-100
  headline: string;
  loadAnalysis: string;
  trainingModification: string;
  mobilityProtocol: MobilityExercise[];
  sleepAndHydrationTips: string[];
  createdAt?: unknown;
}

export type MemorySourceType = 'activity' | 'recovery' | 'meal' | 'plan' | 'note';

export interface MemoryChunkRecord {
  id: string;
  userId: string;
  sourceType: MemorySourceType;
  sourceId: string;
  chunkIndex: number;
  dateISO: string;
  title: string;
  content: string;
  embedding: number[];
  embeddingModel: string;
  createdAt?: unknown;
}

export interface RetrievedMemorySource {
  chunkId: string;
  title: string;
  sourceType: MemorySourceType;
  dateISO: string;
  similarity: number;
}

export interface RagSearchMatch {
  chunkId: string;
  sourceType: MemorySourceType;
  sourceId: string;
  dateISO: string;
  title: string;
  content: string;
  cosineSimilarity: number;
  lexicalScore: number;
  hybridScore: number;
}

export interface CoachMessageRecord {
  id: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed: string[];
  retrievedSources?: RetrievedMemorySource[];
  createdAt?: unknown;
}

export interface AthleteContextSnapshot {
  profile: Omit<AthleteProfile, 'createdAt' | 'updatedAt'> | null;
  recentActivities: Omit<ActivityRecord, 'routePoints' | 'createdAt'>[];
  todayMeals: Omit<MealLogRecord, 'createdAt'>[];
  latestRecovery: Omit<RecoveryLogRecord, 'createdAt'> | null;
  activePlan: Omit<TrainingPlanRecord, 'createdAt' | 'updatedAt'> | null;
}

export type WorkspaceTab =
  | 'overview'
  | 'track'
  | 'training'
  | 'diet'
  | 'recovery'
  | 'memory'
  | 'coach';

export const SPORTS_LIST: SportType[] = [
  'Running',
  'Cycling',
  'Triathlon',
  'Swimming',
  'Football',
  'Basketball',
  'Tennis',
  'Strength',
];

export const FITNESS_LEVELS: FitnessLevel[] = [
  'Beginner',
  'Intermediate',
  'Advanced',
  'Competitive',
];

export const DIET_PREFERENCES: DietPreference[] = [
  'Balanced',
  'High-Carb Endurance',
  'High-Protein',
  'Vegetarian',
  'Vegan',
  'Mediterranean',
];

export const SORE_MUSCLE_AREAS: string[] = [
  'Calves',
  'Hamstrings',
  'Quadriceps',
  'Glutes',
  'Lower Back',
  'Shoulders',
  'Core',
  'Knees / Joints',
];
