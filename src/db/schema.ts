import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  vector,
} from 'drizzle-orm/pg-core';
import type {
  MobilityExercise,
  RetrievedMemorySource,
  RoutePoint,
  TrainingSession,
} from '../types.ts';

export const users = pgTable('users', {
  uid: text('uid').primaryKey(),
  email: text('email').notNull().default(''),
  displayName: text('display_name').notNull(),
  primarySport: text('primary_sport').notNull().default('Running'),
  fitnessLevel: text('fitness_level').notNull().default('Intermediate'),
  weeklyDistanceGoalKm: doublePrecision('weekly_distance_goal_km').notNull().default(35),
  weightKg: doublePrecision('weight_kg').notNull().default(70),
  dietPreference: text('diet_preference').notNull().default('Balanced'),
  targetEvent: text('target_event').notNull().default('Sub-45 min 10K'),
  sampleSeeded: boolean('sample_seeded').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const activities = pgTable(
  'activities',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    sport: text('sport').notNull(),
    dateISO: text('date_iso').notNull(),
    distanceKm: doublePrecision('distance_km').notNull().default(0),
    durationSec: integer('duration_sec').notNull().default(0),
    elevationGainM: integer('elevation_gain_m').notNull().default(0),
    caloriesBurned: integer('calories_burned').notNull().default(0),
    perceivedEffort: integer('perceived_effort').notNull().default(5),
    avgHeartRate: integer('avg_heart_rate').notNull().default(0),
    notes: text('notes').notNull().default(''),
    routePoints: jsonb('route_points').$type<RoutePoint[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('activities_user_date_idx').on(table.userId, table.dateISO)]
);

export const trainingPlans = pgTable(
  'training_plans',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    planTitle: text('plan_title').notNull(),
    sport: text('sport').notNull(),
    goal: text('goal').notNull(),
    experienceLevel: text('experience_level').notNull(),
    daysPerWeek: integer('days_per_week').notNull().default(5),
    coachSummary: text('coach_summary').notNull().default(''),
    weeklyTargetSummary: text('weekly_target_summary').notNull().default(''),
    sessions: jsonb('sessions').$type<TrainingSession[]>().notNull().default([]),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('training_plans_user_idx').on(table.userId)]
);

export const meals = pgTable(
  'meals',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    dateISO: text('date_iso').notNull(),
    name: text('name').notNull(),
    timing: text('timing').notNull(),
    calories: integer('calories').notNull().default(0),
    proteinG: integer('protein_g').notNull().default(0),
    carbsG: integer('carbs_g').notNull().default(0),
    fatG: integer('fat_g').notNull().default(0),
    hydrationMl: integer('hydration_ml').notNull().default(0),
    nutritionNote: text('nutrition_note').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('meals_user_date_idx').on(table.userId, table.dateISO)]
);

export const recoveryLogs = pgTable(
  'recovery_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    dateISO: text('date_iso').notNull(),
    sleepHours: doublePrecision('sleep_hours').notNull().default(7),
    restingHr: integer('resting_hr').notNull().default(58),
    soreness: integer('soreness').notNull().default(4),
    energy: integer('energy').notNull().default(7),
    stress: integer('stress').notNull().default(4),
    soreAreas: jsonb('sore_areas').$type<string[]>().notNull().default([]),
    notes: text('notes').notNull().default(''),
    readinessStatus: text('readiness_status').notNull().default('Moderate'),
    readinessScore: integer('readiness_score').notNull().default(70),
    headline: text('headline').notNull().default('Daily Readiness Assessment'),
    loadAnalysis: text('load_analysis').notNull().default(''),
    trainingModification: text('training_modification').notNull().default(''),
    mobilityProtocol: jsonb('mobility_protocol').$type<MobilityExercise[]>().notNull().default([]),
    sleepAndHydrationTips: jsonb('sleep_and_hydration_tips').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('recovery_logs_user_date_idx').on(table.userId, table.dateISO)]
);

export const coachMessages = pgTable(
  'coach_messages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    content: text('content').notNull(),
    toolsUsed: jsonb('tools_used').$type<string[]>().notNull().default([]),
    retrievedSources: jsonb('retrieved_sources').$type<RetrievedMemorySource[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('coach_messages_user_idx').on(table.userId, table.createdAt)]
);

export const memoryChunks = pgTable(
  'memory_chunks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.uid, { onDelete: 'cascade' }),
    sourceType: text('source_type').notNull(),
    sourceId: text('source_id').notNull(),
    chunkIndex: integer('chunk_index').notNull().default(0),
    dateISO: text('date_iso').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: 256 }).notNull(),
    embeddingModel: text('embedding_model').notNull().default('gemini-embedding-2'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('memory_chunks_user_source_idx').on(table.userId, table.sourceType),
    index('memory_chunks_user_source_id_idx').on(table.userId, table.sourceId),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  activities: many(activities),
  trainingPlans: many(trainingPlans),
  meals: many(meals),
  recoveryLogs: many(recoveryLogs),
  coachMessages: many(coachMessages),
  memoryChunks: many(memoryChunks),
}));

export const activitiesRelations = relations(activities, ({ one }) => ({
  user: one(users, { fields: [activities.userId], references: [users.uid] }),
}));

export const trainingPlansRelations = relations(trainingPlans, ({ one }) => ({
  user: one(users, { fields: [trainingPlans.userId], references: [users.uid] }),
}));

export const mealsRelations = relations(meals, ({ one }) => ({
  user: one(users, { fields: [meals.userId], references: [users.uid] }),
}));

export const recoveryLogsRelations = relations(recoveryLogs, ({ one }) => ({
  user: one(users, { fields: [recoveryLogs.userId], references: [users.uid] }),
}));

export const coachMessagesRelations = relations(coachMessages, ({ one }) => ({
  user: one(users, { fields: [coachMessages.userId], references: [users.uid] }),
}));

export const memoryChunksRelations = relations(memoryChunks, ({ one }) => ({
  user: one(users, { fields: [memoryChunks.userId], references: [users.uid] }),
}));
