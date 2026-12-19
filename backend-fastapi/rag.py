import os
import re
from typing import Any
import numpy as np
from dotenv import load_dotenv
from google import genai
from google.genai import types

load_dotenv()

MODEL_NAME = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
EMBEDDING_MODEL = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
EMBEDDING_DIMS = 256
STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "have", "your", "about",
    "what", "when", "where", "which", "how", "did", "was", "were", "are", "can",
    "should", "into", "after", "before", "during", "over", "more", "most", "some",
    "very", "just", "then", "than", "also", "been", "being", "will", "would", "could",
}


def get_genai_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in environment.")
    return genai.Client(api_key=api_key)


def normalize_vector(raw: list[float], target_dims: int = EMBEDDING_DIMS) -> list[float]:
    arr = np.asarray(raw[:target_dims], dtype=np.float64)
    if arr.shape[0] < target_dims:
        arr = np.pad(arr, (0, target_dims - arr.shape[0]), mode="constant")
    norm = float(np.linalg.norm(arr))
    if norm > 0:
        arr = arr / norm
    return [round(float(x), 6) for x in arr.tolist()]


def tokenize(text: str) -> list[str]:
    clean = re.sub(r"[^a-z0-9\s]", " ", text.lower())
    return [tok for tok in clean.split() if len(tok) >= 2 and tok not in STOPWORDS]


def lexical_overlap_score(query: str, title: str, content: str) -> float:
    q_tokens = list(dict.fromkeys(tokenize(query)))
    if not q_tokens:
        return 0.0
    title_set = set(tokenize(title))
    content_set = set(tokenize(content))
    hits = 0.0
    for tok in q_tokens:
        if tok in title_set:
            hits += 1.0
        elif tok in content_set:
            hits += 0.7
    return min(1.0, hits / len(q_tokens))


def embed_texts(
    client: genai.Client,
    texts: list[str],
    task_type: str = "RETRIEVAL_DOCUMENT",
) -> list[list[float]]:
    cleaned = [(t.strip()[:2000] or "empty") for t in texts]
    vectors: list[list[float]] = []
    batch_size = 16

    for i in range(0, len(cleaned), batch_size):
        batch = cleaned[i : i + batch_size]
        resp = client.models.embed_content(
            model=EMBEDDING_MODEL,
            contents=batch,
            config=types.EmbedContentConfig(
                task_type=task_type,
                output_dimensionality=EMBEDDING_DIMS,
            ),
        )
        for emb in resp.embeddings or []:
            values = list(emb.values or [])
            if not values:
                raise RuntimeError("Gemini returned an empty embedding vector.")
            vectors.append(normalize_vector(values, EMBEDDING_DIMS))

    return vectors


def rerank_pgvector_candidates(
    query: str,
    candidates: list[dict[str, Any]],
    top_k: int = 5,
) -> list[dict[str, Any]]:
    scored: list[dict[str, Any]] = []
    for c in candidates:
        cos = max(-1.0, min(1.0, float(c.get("cosineSimilarity", 0.0))))
        lex = lexical_overlap_score(query, c.get("title", ""), c.get("content", ""))
        hybrid = 0.8 * max(0.0, cos) + 0.2 * lex
        scored.append(
            {
                "chunkId": c["id"],
                "sourceType": c["sourceType"],
                "sourceId": c["sourceId"],
                "dateISO": c["dateISO"],
                "title": c["title"],
                "content": c["content"],
                "cosineSimilarity": round(cos, 4),
                "lexicalScore": round(lex, 4),
                "hybridScore": round(hybrid, 4),
            }
        )

    scored.sort(key=lambda item: (item["hybridScore"], item["dateISO"]), reverse=True)
    return scored[: max(1, min(12, top_k))]
