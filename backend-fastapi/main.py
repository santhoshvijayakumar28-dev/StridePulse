import json
import os
import time
from pathlib import Path
from typing import Any, Generator

import firebase_admin
import requests
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from firebase_admin import auth as firebase_auth
from google.auth.exceptions import DefaultCredentialsError
from google.auth.transport import requests as google_requests
from google.genai import types
from google.oauth2 import id_token as google_id_token

# Load .env before importing local modules that read os.getenv() at import time
load_dotenv(Path(__file__).resolve().parent / ".env")

import db
from rag import (
    EMBEDDING_DIMS,
    EMBEDDING_MODEL,
    MODEL_NAME,
    embed_texts,
    get_genai_client,
    rerank_pgvector_candidates,
)
from schemas import (
    ActivityCreateRequest,
    CoachMessageCreateRequest,
    CoachStreamRequest,
    DietPlanAiRequest,
    EmbedBatchRequest,
    MealCreateRequest,
    MemoryChunkBatchRequest,
    ParseMealAiRequest,
    ProfileUpdateRequest,
    RagSearchRequest,
    RecoveryBriefAiRequest,
    RecoveryCreateRequest,
    TrainingPlanAiRequest,
    TrainingPlanCreateRequest,
    TrainingPlanSessionsPatch,
)

# Initialize Firebase Admin using projectId from root firebase-applet-config.json
_cfg_path = Path(__file__).resolve().parent.parent / "firebase-applet-config.json"
_firebase_project_id = os.getenv("FIREBASE_PROJECT_ID")
if not _firebase_project_id and _cfg_path.exists():
    _firebase_project_id = json.loads(_cfg_path.read_text(encoding="utf-8")).get("projectId")

if not firebase_admin._apps:
    firebase_admin.initialize_app(options={"projectId": _firebase_project_id} if _firebase_project_id else None)

_google_auth_request = google_requests.Request(session=requests.Session())
_use_public_jwt_verifier = not bool(os.getenv("GOOGLE_APPLICATION_CREDENTIALS"))

app = FastAPI(
    title="StridePulse API",
    description="Python + FastAPI + PostgreSQL (pgvector) + Gemini RAG Backend for StridePulse",
    version="1.0.0",
)

allowed_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:3000").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def require_auth(authorization: str = Header(default="")) -> dict[str, Any]:
    global _use_public_jwt_verifier
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Unauthorized: Missing Bearer token.")
    token = authorization[len("Bearer ") :].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Unauthorized: Empty token.")
    try:
        if not _use_public_jwt_verifier:
            try:
                return firebase_auth.verify_id_token(token)
            except DefaultCredentialsError:
                _use_public_jwt_verifier = True
        decoded = google_id_token.verify_firebase_token(
            token,
            _google_auth_request,
            audience=_firebase_project_id,
        )
        decoded.setdefault("uid", decoded["sub"])
        return decoded
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Unauthorized: Invalid token.") from exc


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "stridepulse-fastapi",
        "database": "postgresql-pgvector",
        "model": MODEL_NAME,
        "embeddingModel": EMBEDDING_MODEL,
        "embeddingDims": EMBEDDING_DIMS,
    }


# =============================================================================
# POSTGRESQL CRUD ENDPOINTS (/api/data/*)
# =============================================================================


@app.get("/api/data/bootstrap")
def bootstrap(
    displayName: str = Query(default="Athlete"),
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    uid = user["uid"]
    profile = db.get_or_create_profile(uid, user.get("email", ""), displayName or user.get("name", "Athlete"))
    return {
        "profile": profile,
        "activities": db.list_activities(uid),
        "plans": db.list_training_plans(uid),
        "meals": db.list_meals(uid),
        "recoveryLogs": db.list_recovery_logs(uid),
        "coachMessages": db.list_coach_messages(uid),
        "memoryChunks": db.list_memory_chunks(uid),
    }


@app.put("/api/data/profile")
def update_profile_route(
    payload: ProfileUpdateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    updated = db.update_profile(user["uid"], payload.model_dump())
    if not updated:
        raise HTTPException(status_code=404, detail="Profile not found.")
    return updated


@app.post("/api/data/seed")
def seed_route(user: dict[str, Any] = Depends(require_auth)) -> dict[str, bool]:
    uid = user["uid"]
    db.get_or_create_profile(uid, user.get("email", ""), user.get("name", "Athlete"))
    db.seed_sample_season(uid)
    return {"ok": True}


@app.post("/api/data/activities", status_code=201)
def create_activity_route(
    payload: ActivityCreateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    return db.create_activity(user["uid"], payload.model_dump())


@app.delete("/api/data/activities/{activity_id}")
def delete_activity_route(
    activity_id: str,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    removed = db.delete_activity(user["uid"], activity_id)
    return {"ok": True, "removedChunkIds": removed}


@app.post("/api/data/plans", status_code=201)
def create_plan_route(
    payload: TrainingPlanCreateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    return db.create_training_plan(user["uid"], payload.model_dump())


@app.patch("/api/data/plans/{plan_id}/sessions")
def patch_plan_sessions_route(
    plan_id: str,
    payload: TrainingPlanSessionsPatch,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, bool]:
    db.update_training_plan_sessions(
        user["uid"], plan_id, [s.model_dump() for s in payload.sessions]
    )
    return {"ok": True}


@app.post("/api/data/meals", status_code=201)
def create_meal_route(
    payload: MealCreateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    return db.create_meal(user["uid"], payload.model_dump())


@app.delete("/api/data/meals/{meal_id}")
def delete_meal_route(
    meal_id: str,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    removed = db.delete_meal(user["uid"], meal_id)
    return {"ok": True, "removedChunkIds": removed}


@app.post("/api/data/recovery", status_code=201)
def create_recovery_route(
    payload: RecoveryCreateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    return db.create_recovery_log(user["uid"], payload.model_dump())


@app.post("/api/data/coach-messages", status_code=201)
def create_coach_message_route(
    payload: CoachMessageCreateRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    return db.create_coach_message(user["uid"], payload.model_dump())


@app.delete("/api/data/coach-messages")
def clear_coach_messages_route(user: dict[str, Any] = Depends(require_auth)) -> dict[str, bool]:
    db.clear_coach_messages(user["uid"])
    return {"ok": True}


@app.post("/api/data/memory-chunks/batch", status_code=201)
def create_memory_chunks_route(
    payload: MemoryChunkBatchRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    saved = db.create_memory_chunks_batch(
        user["uid"], [c.model_dump() for c in payload.chunks]
    )
    return {"chunks": saved}


@app.delete("/api/data/memory-chunks/{chunk_id}")
def delete_memory_chunk_route(
    chunk_id: str,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, bool]:
    db.delete_memory_chunk(user["uid"], chunk_id)
    return {"ok": True}


# =============================================================================
# GENAI & POSTGRESQL PGVECTOR RAG ENDPOINTS (/api/ai/*)
# =============================================================================


@app.post("/api/ai/rag/embed-batch")
def embed_batch_route(
    payload: EmbedBatchRequest,
    _user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    started = time.perf_counter()
    bounded = [item for item in payload.items[:30] if item.text.strip()]
    if not bounded:
        raise HTTPException(status_code=400, detail="No valid text items provided.")

    client = get_genai_client()
    vectors = embed_texts(client, [i.text for i in bounded], task_type="RETRIEVAL_DOCUMENT")
    return {
        "model": EMBEDDING_MODEL,
        "dimensions": len(vectors[0]) if vectors else EMBEDDING_DIMS,
        "latencyMs": int((time.perf_counter() - started) * 1000),
        "embeddings": [
            {"id": item.id, "embedding": vectors[idx]} for idx, item in enumerate(bounded)
        ],
    }


@app.post("/api/ai/rag/search")
def rag_search_route(
    payload: RagSearchRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    started = time.perf_counter()
    client = get_genai_client()
    query_vec = embed_texts(client, [payload.query.strip()], task_type="RETRIEVAL_QUERY")[0]
    total_count, candidates = db.search_memory_pgvector(
        user["uid"], query_vec, source_type=payload.sourceType, candidate_limit=30
    )
    matches = rerank_pgvector_candidates(payload.query.strip(), candidates, top_k=payload.topK)
    return {
        "model": EMBEDDING_MODEL,
        "queryDimensions": len(query_vec),
        "searchedCount": total_count,
        "latencyMs": int((time.perf_counter() - started) * 1000),
        "matches": matches,
    }


def _sse(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


@app.post("/api/ai/coach/stream")
def coach_stream_route(
    payload: CoachStreamRequest,
    user: dict[str, Any] = Depends(require_auth),
) -> StreamingResponse:
    uid = user["uid"]

    def event_stream() -> Generator[str, None, None]:
        try:
            client = get_genai_client()
            ctx = payload.athleteContext or {}
            indexed_count = db.count_memory_chunks(uid)
            retrieved_sources: list[dict[str, Any]] = []
            tools_used: list[str] = []

            # Run semantic RAG retrieval directly against PostgreSQL pgvector
            if indexed_count > 0:
                query_vec = embed_texts(client, [payload.message.strip()], task_type="RETRIEVAL_QUERY")[0]
                total_count, candidates = db.search_memory_pgvector(uid, query_vec, candidate_limit=20)
                top_matches = rerank_pgvector_candidates(payload.message.strip(), candidates, top_k=4)
                if top_matches:
                    label = f"pgvector RAG retrieved {len(top_matches)} memory matches ({total_count} vectors)"
                    tools_used.append(label)
                    yield _sse("tool", {"name": "searchAthleteMemory", "label": label})
                    retrieved_sources = [
                        {
                            "chunkId": m["chunkId"],
                            "title": m["title"],
                            "sourceType": m["sourceType"],
                            "dateISO": m["dateISO"],
                            "similarity": m["cosineSimilarity"],
                        }
                        for m in top_matches
                    ]
                    yield _sse("retrieval", {"sources": retrieved_sources})
                    memory_context = "\n".join(
                        f"- [{m['sourceType']} | {m['dateISO']}] {m['title']}: {m['content']}"
                        for m in top_matches
                    )
                else:
                    memory_context = "No relevant historical records matched."
            else:
                memory_context = "No synced memory records yet."

            system_instruction = (
                "You are StridePulse Coach, an elite sports scientist, strength coach, "
                "sports dietitian, and recovery specialist. Ground every answer in the athlete's "
                "actual PostgreSQL training context and retrieved pgvector memories. "
                f"\n\nAthlete Snapshot:\n{json.dumps(ctx)[:3500]}"
                f"\n\nRetrieved Memory Chunks (pgvector RAG):\n{memory_context}"
            )

            contents = []
            for item in payload.history[-10:]:
                text = str(item.get("content", "")).strip()
                if not text:
                    continue
                role = "model" if item.get("role") == "assistant" else "user"
                contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text[:3000])]))
            contents.append(types.Content(role="user", parts=[types.Part.from_text(text=payload.message.strip())]))

            stream = client.models.generate_content_stream(
                model=MODEL_NAME,
                contents=contents,
                config=types.GenerateContentConfig(system_instruction=system_instruction),
            )
            for chunk in stream:
                if chunk.text:
                    yield _sse("delta", {"text": chunk.text})

            yield _sse("done", {"toolsUsed": tools_used, "retrievedSources": retrieved_sources})
        except Exception as exc:
            yield _sse("error", {"message": str(exc)})

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.post("/api/ai/training-plan")
def training_plan_ai_route(
    payload: TrainingPlanAiRequest,
    _user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    client = get_genai_client()
    prompt = (
        f"Design a 7-day periodized {payload.sport} training microcycle. "
        f"Goal: {payload.goal}. Level: {payload.experienceLevel}. "
        f"Training days/week: {payload.daysPerWeek}. Notes: {payload.targetNotes}. "
        "Return strict JSON matching keys: planTitle, coachSummary, weeklyTargetSummary, "
        "sessions (list of 7 objects with day, title, sessionType, durationMin, intensityZone, focus, drills, recoveryTip)."
    )
    resp = client.models.generate_content(
        model=MODEL_NAME,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads((resp.text or "{}").strip())


@app.post("/api/ai/parse-meal")
def parse_meal_ai_route(
    payload: ParseMealAiRequest,
    _user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    client = get_genai_client()
    prompt = (
        f"Analyze this athlete meal ({payload.timing}): {payload.description}. "
        "Return strict JSON with keys: name, calories, proteinG, carbsG, fatG, hydrationMl, nutritionNote."
    )
    resp = client.models.generate_content(
        model=MODEL_NAME,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads((resp.text or "{}").strip())


@app.post("/api/ai/diet-plan")
def diet_plan_ai_route(
    payload: DietPlanAiRequest,
    _user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    client = get_genai_client()
    prompt = (
        f"Create a 1-day athletic fueling plan. Preference: {payload.dietaryPreference}. "
        f"Goal: {payload.goalType}. Context: {json.dumps(payload.athleteContext)[:1500]}. "
        "Return strict JSON with keys: dailyCalories, proteinG, carbsG, fatG, hydrationMl, "
        "rationale, preWorkout, intraWorkout, postWorkout, dailyMeals (4 meals with slot, title, description, calories, proteinG, carbsG, fatG)."
    )
    resp = client.models.generate_content(
        model=MODEL_NAME,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads((resp.text or "{}").strip())


@app.post("/api/ai/recovery-brief")
def recovery_brief_ai_route(
    payload: RecoveryBriefAiRequest,
    _user: dict[str, Any] = Depends(require_auth),
) -> dict[str, Any]:
    client = get_genai_client()
    prompt = (
        f"Evaluate athlete recovery biometrics: {json.dumps(payload.checkIn)}. "
        f"Context: {json.dumps(payload.athleteContext)[:1500]}. "
        'Return strict JSON with keys: readinessStatus ("Ready"|"Moderate"|"Recover"), '
        "readinessScore (1-100), headline, loadAnalysis, trainingModification, "
        "mobilityProtocol (list of {exercise, duration, targetArea, cue}), sleepAndHydrationTips (list of strings)."
    )
    resp = client.models.generate_content(
        model=MODEL_NAME,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads((resp.text or "{}").strip())
