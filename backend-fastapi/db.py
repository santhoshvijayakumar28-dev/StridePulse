import json
import os
import uuid
from datetime import date, timedelta
from typing import Any, Optional

from pgvector.psycopg import register_vector
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


def _configure_connection(conn) -> None:
    register_vector(conn)


_pool: Optional[ConnectionPool] = None


def get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(
            kwargs={
                "host": os.getenv("SQL_HOST", "localhost"),
                "port": int(os.getenv("SQL_PORT", "5432")),
                "dbname": os.getenv("SQL_DB_NAME", "stridepulse"),
                "user": os.getenv("SQL_USER", "postgres"),
                "password": os.getenv("SQL_PASSWORD", ""),
                "row_factory": dict_row,
            },
            min_size=1,
            max_size=10,
            configure=_configure_connection,
        )
    return _pool


def _iso(val: Any) -> Optional[str]:
    if val is None:
        return None
    return val.isoformat() if hasattr(val, "isoformat") else str(val)


def get_or_create_profile(uid: str, email: str, display_name: str) -> dict[str, Any]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO users (uid, email, display_name)
            VALUES (%s, %s, %s)
            ON CONFLICT (uid) DO UPDATE
            SET email = COALESCE(NULLIF(EXCLUDED.email, ''), users.email),
                updated_at = NOW()
            RETURNING *
            """,
            (uid, email[:160], (display_name or "Athlete")[:80]),
        )
        r = cur.fetchone()
    return {
        "uid": r["uid"],
        "displayName": r["display_name"],
        "primarySport": r["primary_sport"],
        "fitnessLevel": r["fitness_level"],
        "weeklyDistanceGoalKm": r["weekly_distance_goal_km"],
        "weightKg": r["weight_kg"],
        "dietPreference": r["diet_preference"],
        "targetEvent": r["target_event"],
        "sampleSeeded": r["sample_seeded"],
        "createdAt": _iso(r["created_at"]),
        "updatedAt": _iso(r["updated_at"]),
    }


def update_profile(uid: str, data: dict[str, Any]) -> Optional[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE users
            SET display_name = %s,
                primary_sport = %s,
                fitness_level = %s,
                weekly_distance_goal_km = %s,
                weight_kg = %s,
                diet_preference = %s,
                target_event = %s,
                updated_at = NOW()
            WHERE uid = %s
            RETURNING *
            """,
            (
                data["displayName"],
                data["primarySport"],
                data["fitnessLevel"],
                data["weeklyDistanceGoalKm"],
                data["weightKg"],
                data["dietPreference"],
                data["targetEvent"],
                uid,
            ),
        )
        r = cur.fetchone()
    if not r:
        return None
    return {
        "uid": r["uid"],
        "displayName": r["display_name"],
        "primarySport": r["primary_sport"],
        "fitnessLevel": r["fitness_level"],
        "weeklyDistanceGoalKm": r["weekly_distance_goal_km"],
        "weightKg": r["weight_kg"],
        "dietPreference": r["diet_preference"],
        "targetEvent": r["target_event"],
        "sampleSeeded": r["sample_seeded"],
        "createdAt": _iso(r["created_at"]),
        "updatedAt": _iso(r["updated_at"]),
    }


def list_activities(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT * FROM activities
            WHERE user_id = %s
            ORDER BY date_iso DESC, created_at DESC
            LIMIT 50
            """,
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "title": r["title"],
            "sport": r["sport"],
            "dateISO": r["date_iso"],
            "distanceKm": r["distance_km"],
            "durationSec": r["duration_sec"],
            "elevationGainM": r["elevation_gain_m"],
            "caloriesBurned": r["calories_burned"],
            "perceivedEffort": r["perceived_effort"],
            "avgHeartRate": r["avg_heart_rate"],
            "notes": r["notes"],
            "routePoints": r["route_points"] or [],
            "createdAt": _iso(r["created_at"]),
        }
        for r in rows
    ]


def create_activity(uid: str, data: dict[str, Any]) -> dict[str, Any]:
    act_id = str(uuid.uuid4())
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO activities (
                id, user_id, title, sport, date_iso, distance_km, duration_sec,
                elevation_gain_m, calories_burned, perceived_effort, avg_heart_rate,
                notes, route_points
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            RETURNING *
            """,
            (
                act_id,
                uid,
                data["title"],
                data["sport"],
                data["dateISO"],
                round(float(data["distanceKm"]), 2),
                int(data["durationSec"]),
                int(data["elevationGainM"]),
                int(data["caloriesBurned"]),
                int(data["perceivedEffort"]),
                int(data["avgHeartRate"]),
                data["notes"],
                json.dumps(data.get("routePoints", [])[:120]),
            ),
        )
        r = cur.fetchone()
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "title": r["title"],
        "sport": r["sport"],
        "dateISO": r["date_iso"],
        "distanceKm": r["distance_km"],
        "durationSec": r["duration_sec"],
        "elevationGainM": r["elevation_gain_m"],
        "caloriesBurned": r["calories_burned"],
        "perceivedEffort": r["perceived_effort"],
        "avgHeartRate": r["avg_heart_rate"],
        "notes": r["notes"],
        "routePoints": r["route_points"] or [],
        "createdAt": _iso(r["created_at"]),
    }


def delete_activity(uid: str, activity_id: str) -> list[str]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM activities WHERE id = %s AND user_id = %s", (activity_id, uid))
        cur.execute(
            "DELETE FROM memory_chunks WHERE user_id = %s AND source_id = %s RETURNING id",
            (uid, activity_id),
        )
        return [row["id"] for row in cur.fetchall()]


def list_training_plans(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM training_plans WHERE user_id = %s ORDER BY created_at DESC LIMIT 15",
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "planTitle": r["plan_title"],
            "sport": r["sport"],
            "goal": r["goal"],
            "experienceLevel": r["experience_level"],
            "daysPerWeek": r["days_per_week"],
            "coachSummary": r["coach_summary"],
            "weeklyTargetSummary": r["weekly_target_summary"],
            "sessions": r["sessions"] or [],
            "active": r["active"],
            "createdAt": _iso(r["created_at"]),
            "updatedAt": _iso(r["updated_at"]),
        }
        for r in rows
    ]


def create_training_plan(uid: str, data: dict[str, Any]) -> dict[str, Any]:
    plan_id = str(uuid.uuid4())
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "UPDATE training_plans SET active = FALSE, updated_at = NOW() WHERE user_id = %s AND active = TRUE",
            (uid,),
        )
        cur.execute(
            """
            INSERT INTO training_plans (
                id, user_id, plan_title, sport, goal, experience_level,
                days_per_week, coach_summary, weekly_target_summary, sessions, active
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, TRUE)
            RETURNING *
            """,
            (
                plan_id,
                uid,
                data["planTitle"],
                data["sport"],
                data["goal"],
                data["experienceLevel"],
                int(data["daysPerWeek"]),
                data["coachSummary"],
                data["weeklyTargetSummary"],
                json.dumps(data.get("sessions", [])[:7]),
            ),
        )
        r = cur.fetchone()
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "planTitle": r["plan_title"],
        "sport": r["sport"],
        "goal": r["goal"],
        "experienceLevel": r["experience_level"],
        "daysPerWeek": r["days_per_week"],
        "coachSummary": r["coach_summary"],
        "weeklyTargetSummary": r["weekly_target_summary"],
        "sessions": r["sessions"] or [],
        "active": r["active"],
        "createdAt": _iso(r["created_at"]),
        "updatedAt": _iso(r["updated_at"]),
    }


def update_training_plan_sessions(uid: str, plan_id: str, sessions: list[dict[str, Any]]) -> None:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "UPDATE training_plans SET sessions = %s::jsonb, updated_at = NOW() WHERE id = %s AND user_id = %s",
            (json.dumps(sessions[:7]), plan_id, uid),
        )


def list_meals(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM meals WHERE user_id = %s ORDER BY created_at DESC LIMIT 50",
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "dateISO": r["date_iso"],
            "name": r["name"],
            "timing": r["timing"],
            "calories": r["calories"],
            "proteinG": r["protein_g"],
            "carbsG": r["carbs_g"],
            "fatG": r["fat_g"],
            "hydrationMl": r["hydration_ml"],
            "nutritionNote": r["nutrition_note"],
            "createdAt": _iso(r["created_at"]),
        }
        for r in rows
    ]


def create_meal(uid: str, data: dict[str, Any]) -> dict[str, Any]:
    meal_id = str(uuid.uuid4())
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO meals (
                id, user_id, date_iso, name, timing, calories,
                protein_g, carbs_g, fat_g, hydration_ml, nutrition_note
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                meal_id,
                uid,
                data["dateISO"],
                data["name"],
                data["timing"],
                int(data["calories"]),
                int(data["proteinG"]),
                int(data["carbsG"]),
                int(data["fatG"]),
                int(data["hydrationMl"]),
                data["nutritionNote"],
            ),
        )
        r = cur.fetchone()
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "dateISO": r["date_iso"],
        "name": r["name"],
        "timing": r["timing"],
        "calories": r["calories"],
        "proteinG": r["protein_g"],
        "carbsG": r["carbs_g"],
        "fatG": r["fat_g"],
        "hydrationMl": r["hydration_ml"],
        "nutritionNote": r["nutrition_note"],
        "createdAt": _iso(r["created_at"]),
    }


def delete_meal(uid: str, meal_id: str) -> list[str]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM meals WHERE id = %s AND user_id = %s", (meal_id, uid))
        cur.execute(
            "DELETE FROM memory_chunks WHERE user_id = %s AND source_id = %s RETURNING id",
            (uid, meal_id),
        )
        return [row["id"] for row in cur.fetchall()]


def list_recovery_logs(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM recovery_logs WHERE user_id = %s ORDER BY created_at DESC LIMIT 20",
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "dateISO": r["date_iso"],
            "sleepHours": r["sleep_hours"],
            "restingHr": r["resting_hr"],
            "soreness": r["soreness"],
            "energy": r["energy"],
            "stress": r["stress"],
            "soreAreas": r["sore_areas"] or [],
            "notes": r["notes"],
            "readinessStatus": r["readiness_status"],
            "readinessScore": r["readiness_score"],
            "headline": r["headline"],
            "loadAnalysis": r["load_analysis"],
            "trainingModification": r["training_modification"],
            "mobilityProtocol": r["mobility_protocol"] or [],
            "sleepAndHydrationTips": r["sleep_and_hydration_tips"] or [],
            "createdAt": _iso(r["created_at"]),
        }
        for r in rows
    ]


def create_recovery_log(uid: str, data: dict[str, Any]) -> dict[str, Any]:
    rec_id = str(uuid.uuid4())
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO recovery_logs (
                id, user_id, date_iso, sleep_hours, resting_hr, soreness, energy, stress,
                sore_areas, notes, readiness_status, readiness_score, headline,
                load_analysis, training_modification, mobility_protocol, sleep_and_hydration_tips
            )
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)
            RETURNING *
            """,
            (
                rec_id,
                uid,
                data["dateISO"],
                float(data["sleepHours"]),
                int(data["restingHr"]),
                int(data["soreness"]),
                int(data["energy"]),
                int(data["stress"]),
                json.dumps(data.get("soreAreas", [])),
                data["notes"],
                data["readinessStatus"],
                int(data["readinessScore"]),
                data["headline"],
                data["loadAnalysis"],
                data["trainingModification"],
                json.dumps(data.get("mobilityProtocol", [])),
                json.dumps(data.get("sleepAndHydrationTips", [])),
            ),
        )
        r = cur.fetchone()
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "dateISO": r["date_iso"],
        "sleepHours": r["sleep_hours"],
        "restingHr": r["resting_hr"],
        "soreness": r["soreness"],
        "energy": r["energy"],
        "stress": r["stress"],
        "soreAreas": r["sore_areas"] or [],
        "notes": r["notes"],
        "readinessStatus": r["readiness_status"],
        "readinessScore": r["readiness_score"],
        "headline": r["headline"],
        "loadAnalysis": r["load_analysis"],
        "trainingModification": r["training_modification"],
        "mobilityProtocol": r["mobility_protocol"] or [],
        "sleepAndHydrationTips": r["sleep_and_hydration_tips"] or [],
        "createdAt": _iso(r["created_at"]),
    }


def list_coach_messages(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM coach_messages WHERE user_id = %s ORDER BY created_at ASC LIMIT 50",
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "role": r["role"],
            "content": r["content"],
            "toolsUsed": r["tools_used"] or [],
            "retrievedSources": r["retrieved_sources"] or [],
            "createdAt": _iso(r["created_at"]),
        }
        for r in rows
    ]


def create_coach_message(uid: str, data: dict[str, Any]) -> dict[str, Any]:
    msg_id = str(uuid.uuid4())
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO coach_messages (id, user_id, role, content, tools_used, retrieved_sources)
            VALUES (%s, %s, %s, %s, %s::jsonb, %s::jsonb)
            RETURNING *
            """,
            (
                msg_id,
                uid,
                data["role"],
                data["content"],
                json.dumps(data.get("toolsUsed", [])),
                json.dumps(data.get("retrievedSources", [])),
            ),
        )
        r = cur.fetchone()
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "role": r["role"],
        "content": r["content"],
        "toolsUsed": r["tools_used"] or [],
        "retrievedSources": r["retrieved_sources"] or [],
        "createdAt": _iso(r["created_at"]),
    }


def clear_coach_messages(uid: str) -> None:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM coach_messages WHERE user_id = %s", (uid,))


def list_memory_chunks(uid: str) -> list[dict[str, Any]]:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT * FROM memory_chunks
            WHERE user_id = %s
            ORDER BY date_iso DESC, created_at DESC
            LIMIT 150
            """,
            (uid,),
        )
        rows = cur.fetchall()
    return [
        {
            "id": r["id"],
            "userId": r["user_id"],
            "sourceType": r["source_type"],
            "sourceId": r["source_id"],
            "chunkIndex": r["chunk_index"],
            "dateISO": r["date_iso"],
            "title": r["title"],
            "content": r["content"],
            "embedding": [float(v) for v in r["embedding"]],
            "embeddingModel": r["embedding_model"],
            "createdAt": _iso(r["created_at"]),
        }
        for r in rows
    ]


def create_memory_chunks_batch(uid: str, chunks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    created: list[dict[str, Any]] = []
    with get_pool().connection() as conn, conn.cursor() as cur:
        for item in chunks[:30]:
            vec = item.get("embedding", [])
            if len(vec) != 256:
                continue
            chunk_id = str(uuid.uuid4())
            cur.execute(
                """
                INSERT INTO memory_chunks (
                    id, user_id, source_type, source_id, chunk_index,
                    date_iso, title, content, embedding, embedding_model
                )
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::vector, %s)
                RETURNING *
                """,
                (
                    chunk_id,
                    uid,
                    item["sourceType"],
                    item["sourceId"],
                    int(item.get("chunkIndex", 0)),
                    item["dateISO"],
                    item["title"],
                    item["content"],
                    vec,
                    item.get("embeddingModel", "gemini-embedding-2"),
                ),
            )
            r = cur.fetchone()
            created.append(
                {
                    "id": r["id"],
                    "userId": r["user_id"],
                    "sourceType": r["source_type"],
                    "sourceId": r["source_id"],
                    "chunkIndex": r["chunk_index"],
                    "dateISO": r["date_iso"],
                    "title": r["title"],
                    "content": r["content"],
                    "embedding": [float(v) for v in r["embedding"]],
                    "embeddingModel": r["embedding_model"],
                    "createdAt": _iso(r["created_at"]),
                }
            )
    return created


def delete_memory_chunk(uid: str, chunk_id: str) -> None:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM memory_chunks WHERE id = %s AND user_id = %s", (chunk_id, uid))


def search_memory_pgvector(
    uid: str,
    query_embedding: list[float],
    source_type: str = "all",
    candidate_limit: int = 30,
) -> tuple[int, list[dict[str, Any]]]:
    valid_types = {"activity", "recovery", "meal", "plan", "note"}
    src_filter = source_type.lower() if source_type and source_type.lower() in valid_types else None

    with get_pool().connection() as conn, conn.cursor() as cur:
        if src_filter:
            cur.execute(
                "SELECT COUNT(*)::int AS cnt FROM memory_chunks WHERE user_id = %s AND source_type = %s",
                (uid, src_filter),
            )
        else:
            cur.execute("SELECT COUNT(*)::int AS cnt FROM memory_chunks WHERE user_id = %s", (uid,))
        total = int(cur.fetchone()["cnt"])
        if total == 0:
            return 0, []

        if src_filter:
            cur.execute(
                """
                SELECT id, source_type, source_id, date_iso, title, content,
                       1 - (embedding <=> %s::vector) AS cosine_similarity
                FROM memory_chunks
                WHERE user_id = %s AND source_type = %s
                ORDER BY embedding <=> %s::vector ASC
                LIMIT %s
                """,
                (query_embedding, uid, src_filter, query_embedding, candidate_limit),
            )
        else:
            cur.execute(
                """
                SELECT id, source_type, source_id, date_iso, title, content,
                       1 - (embedding <=> %s::vector) AS cosine_similarity
                FROM memory_chunks
                WHERE user_id = %s
                ORDER BY embedding <=> %s::vector ASC
                LIMIT %s
                """,
                (query_embedding, uid, query_embedding, candidate_limit),
            )
        rows = cur.fetchall()

    candidates = [
        {
            "id": r["id"],
            "sourceType": r["source_type"],
            "sourceId": r["source_id"],
            "dateISO": r["date_iso"],
            "title": r["title"],
            "content": r["content"],
            "cosineSimilarity": float(r["cosine_similarity"] or 0.0),
        }
        for r in rows
    ]
    return total, candidates


def count_memory_chunks(uid: str) -> int:
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT COUNT(*)::int AS cnt FROM memory_chunks WHERE user_id = %s", (uid,))
        return int(cur.fetchone()["cnt"])


def seed_sample_season(uid: str) -> None:
    today = date.today()
    with get_pool().connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT sample_seeded FROM users WHERE uid = %s", (uid,))
        row = cur.fetchone()
        if row and row["sample_seeded"]:
            return

        sample_acts = [
            (
                str(uuid.uuid4()),
                uid,
                "Waterfront Threshold Tempo",
                "Running",
                (today - timedelta(days=1)).isoformat(),
                10.4,
                2820,
                84,
                690,
                8,
                168,
                "Held 4:31/km through middle 6 km block. Strong negative split into headwind.",
                json.dumps([
                    {"lat": 37.7955, "lng": -122.3937},
                    {"lat": 37.8044, "lng": -122.4018},
                    {"lat": 37.8068, "lng": -122.4215},
                    {"lat": 37.8042, "lng": -122.4562},
                ]),
            ),
            (
                str(uuid.uuid4()),
                uid,
                "Park Loop Endurance Ride",
                "Cycling",
                (today - timedelta(days=2)).isoformat(),
                28.6,
                3690,
                310,
                820,
                6,
                146,
                "Steady Zone 2 aerobic cadence around 88 rpm. Felt fresh on climbs.",
                json.dumps([
                    {"lat": 37.7694, "lng": -122.4545},
                    {"lat": 37.7706, "lng": -122.4825},
                    {"lat": 37.7662, "lng": -122.5092},
                    {"lat": 37.7685, "lng": -122.4561},
                ]),
            ),
            (
                str(uuid.uuid4()),
                uid,
                "Midweek Hill Strides & Progression",
                "Running",
                (today - timedelta(days=4)).isoformat(),
                7.8,
                2340,
                142,
                540,
                7,
                159,
                "6x20s steep hill sprints after 5 km easy warmup. Slight calf tightness late.",
                json.dumps([
                    {"lat": 37.7749, "lng": -122.4312},
                    {"lat": 37.7801, "lng": -122.4422},
                    {"lat": 37.7731, "lng": -122.4368},
                ]),
            ),
            (
                str(uuid.uuid4()),
                uid,
                "Lower Body Power & Core Stability",
                "Strength",
                (today - timedelta(days=5)).isoformat(),
                0.0,
                2700,
                0,
                340,
                7,
                124,
                "Trap bar deadlifts 4x5, Bulgarian split squats 3x8, single-leg calf raises.",
                json.dumps([]),
            ),
        ]
        cur.executemany(
            """
            INSERT INTO activities (
                id, user_id, title, sport, date_iso, distance_km, duration_sec,
                elevation_gain_m, calories_burned, perceived_effort, avg_heart_rate,
                notes, route_points
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
            """,
            sample_acts,
        )

        cur.executemany(
            """
            INSERT INTO meals (
                id, user_id, date_iso, name, timing, calories,
                protein_g, carbs_g, fat_g, hydration_ml, nutrition_note
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            [
                (
                    str(uuid.uuid4()),
                    uid,
                    today.isoformat(),
                    "Oats, Banana, Whey & Chia Bowl",
                    "Pre-Workout",
                    520,
                    34,
                    74,
                    10,
                    500,
                    "Fast-digesting glycogen preload paired with 34g lean protein.",
                ),
                (
                    str(uuid.uuid4()),
                    uid,
                    today.isoformat(),
                    "Grilled Chicken, Brown Rice & Avocado Bowl",
                    "Post-Workout",
                    680,
                    48,
                    72,
                    21,
                    750,
                    "Balanced 3:2 carb-to-protein ratio supporting muscle glycogen replenishment.",
                ),
            ],
        )

        cur.execute(
            """
            INSERT INTO recovery_logs (
                id, user_id, date_iso, sleep_hours, resting_hr, soreness, energy, stress,
                sore_areas, notes, readiness_status, readiness_score, headline,
                load_analysis, training_modification, mobility_protocol, sleep_and_hydration_tips
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s, %s, %s, %s, %s::jsonb, %s::jsonb)
            """,
            (
                str(uuid.uuid4()),
                uid,
                today.isoformat(),
                7.4,
                54,
                5,
                7,
                4,
                json.dumps(["Calves", "Hamstrings"]),
                "Mild calf tightness after yesterday's threshold tempo; sleep quality was solid.",
                "Moderate",
                76,
                "Aerobic Readiness Good — Keep Intensity Controlled Today",
                "Your last 4 sessions combined threshold running, hills, and lower-body strength.",
                "Keep today's workout in Zone 1-2 aerobic effort (35-45 min) or swap to cycling/mobility.",
                json.dumps([
                    {
                        "exercise": "Bent-Knee Soleus Wall Stretch",
                        "duration": "2 x 45s per side",
                        "targetArea": "Calves",
                        "cue": "Keep back heel pressed down while driving knee gently forward.",
                    }
                ]),
                json.dumps([
                    "Aim for 8+ hours sleep tonight.",
                    "Add 500-750mg sodium electrolytes to post-run water.",
                ]),
            ),
        )

        cur.execute("UPDATE users SET sample_seeded = TRUE, updated_at = NOW() WHERE uid = %s", (uid,))
