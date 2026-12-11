-- StridePulse PostgreSQL + pgvector Schema
-- Run once on your local PostgreSQL database:
--   psql -U postgres -d stridepulse -f backend-fastapi/schema.sql

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL,
    primary_sport TEXT NOT NULL DEFAULT 'Running',
    fitness_level TEXT NOT NULL DEFAULT 'Intermediate',
    weekly_distance_goal_km DOUBLE PRECISION NOT NULL DEFAULT 35,
    weight_kg DOUBLE PRECISION NOT NULL DEFAULT 70,
    diet_preference TEXT NOT NULL DEFAULT 'Balanced',
    target_event TEXT NOT NULL DEFAULT 'Sub-45 min 10K',
    sample_seeded BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    title TEXT NOT NULL,
    sport TEXT NOT NULL,
    date_iso TEXT NOT NULL,
    distance_km DOUBLE PRECISION NOT NULL DEFAULT 0,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    elevation_gain_m INTEGER NOT NULL DEFAULT 0,
    calories_burned INTEGER NOT NULL DEFAULT 0,
    perceived_effort INTEGER NOT NULL DEFAULT 5,
    avg_heart_rate INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    route_points JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS activities_user_date_idx ON activities (user_id, date_iso);

CREATE TABLE IF NOT EXISTS training_plans (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    plan_title TEXT NOT NULL,
    sport TEXT NOT NULL,
    goal TEXT NOT NULL,
    experience_level TEXT NOT NULL,
    days_per_week INTEGER NOT NULL DEFAULT 5,
    coach_summary TEXT NOT NULL DEFAULT '',
    weekly_target_summary TEXT NOT NULL DEFAULT '',
    sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS training_plans_user_idx ON training_plans (user_id);

CREATE TABLE IF NOT EXISTS meals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    date_iso TEXT NOT NULL,
    name TEXT NOT NULL,
    timing TEXT NOT NULL,
    calories INTEGER NOT NULL DEFAULT 0,
    protein_g INTEGER NOT NULL DEFAULT 0,
    carbs_g INTEGER NOT NULL DEFAULT 0,
    fat_g INTEGER NOT NULL DEFAULT 0,
    hydration_ml INTEGER NOT NULL DEFAULT 0,
    nutrition_note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS meals_user_date_idx ON meals (user_id, date_iso);

CREATE TABLE IF NOT EXISTS recovery_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    date_iso TEXT NOT NULL,
    sleep_hours DOUBLE PRECISION NOT NULL DEFAULT 7,
    resting_hr INTEGER NOT NULL DEFAULT 58,
    soreness INTEGER NOT NULL DEFAULT 4,
    energy INTEGER NOT NULL DEFAULT 7,
    stress INTEGER NOT NULL DEFAULT 4,
    sore_areas JSONB NOT NULL DEFAULT '[]'::jsonb,
    notes TEXT NOT NULL DEFAULT '',
    readiness_status TEXT NOT NULL DEFAULT 'Moderate',
    readiness_score INTEGER NOT NULL DEFAULT 70,
    headline TEXT NOT NULL DEFAULT 'Daily Readiness Assessment',
    load_analysis TEXT NOT NULL DEFAULT '',
    training_modification TEXT NOT NULL DEFAULT '',
    mobility_protocol JSONB NOT NULL DEFAULT '[]'::jsonb,
    sleep_and_hydration_tips JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS recovery_logs_user_date_idx ON recovery_logs (user_id, date_iso);

CREATE TABLE IF NOT EXISTS coach_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    tools_used JSONB NOT NULL DEFAULT '[]'::jsonb,
    retrieved_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS coach_messages_user_idx ON coach_messages (user_id, created_at);

CREATE TABLE IF NOT EXISTS memory_chunks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
    source_type TEXT NOT NULL,
    source_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL DEFAULT 0,
    date_iso TEXT NOT NULL,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    embedding VECTOR(256) NOT NULL,
    embedding_model TEXT NOT NULL DEFAULT 'gemini-embedding-2',
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS memory_chunks_user_source_idx ON memory_chunks (user_id, source_type);
CREATE INDEX IF NOT EXISTS memory_chunks_user_source_id_idx ON memory_chunks (user_id, source_id);
