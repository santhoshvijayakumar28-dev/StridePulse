from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


SportType = Literal[
    "Running",
    "Cycling",
    "Triathlon",
    "Swimming",
    "Football",
    "Basketball",
    "Tennis",
    "Strength",
]
FitnessLevel = Literal["Beginner", "Intermediate", "Advanced", "Competitive"]
DietPreference = Literal[
    "Balanced",
    "High-Carb Endurance",
    "High-Protein",
    "Vegetarian",
    "Vegan",
    "Mediterranean",
]
MealTiming = Literal["Pre-Workout", "Post-Workout", "Main Meal", "Snack"]
ReadinessStatus = Literal["Ready", "Moderate", "Recover"]
MemorySourceType = Literal["activity", "recovery", "meal", "plan", "note"]


class RoutePoint(BaseModel):
    lat: float
    lng: float


class ProfileUpdateRequest(BaseModel):
    displayName: str = Field(..., min_length=1, max_length=80)
    primarySport: SportType
    fitnessLevel: FitnessLevel
    weeklyDistanceGoalKm: float = Field(ge=0, le=1000)
    weightKg: float = Field(ge=25, le=300)
    dietPreference: DietPreference
    targetEvent: str = Field(default="", max_length=120)


class ActivityCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)
    sport: SportType
    dateISO: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    distanceKm: float = Field(ge=0, le=500)
    durationSec: int = Field(ge=1, le=172800)
    elevationGainM: int = Field(default=0, ge=0, le=20000)
    caloriesBurned: int = Field(default=0, ge=0, le=25000)
    perceivedEffort: int = Field(default=5, ge=1, le=10)
    avgHeartRate: int = Field(default=0, ge=0, le=240)
    notes: str = Field(default="", max_length=600)
    routePoints: list[RoutePoint] = Field(default_factory=list)


class TrainingSessionSchema(BaseModel):
    day: str = Field(..., max_length=20)
    title: str = Field(..., max_length=100)
    sessionType: str = Field(..., max_length=40)
    durationMin: int = Field(ge=0, le=480)
    intensityZone: str = Field(..., max_length=50)
    focus: str = Field(default="", max_length=200)
    drills: list[str] = Field(default_factory=list)
    recoveryTip: str = Field(default="", max_length=200)
    completed: bool = False
    
    @field_validator("drills", mode="before")
    @classmethod
    def coerce_drills(cls, v: Any) -> list[str]:
        if v is None:
            return []
        if isinstance(v, str):
            trimmed = v.strip()
            if not trimmed or trimmed.lower() in {"none", "none.", "n/a", "-"}:
                return []
            return [s.strip() for s in trimmed.split(",") if s.strip()]
        if isinstance(v, list):
            return [str(item).strip() for item in v if str(item).strip()]
        return [str(v)]


class TrainingPlanCreateRequest(BaseModel):
    planTitle: str = Field(..., max_length=120)
    sport: SportType
    goal: str = Field(..., max_length=160)
    experienceLevel: FitnessLevel
    daysPerWeek: int = Field(ge=1, le=7)
    coachSummary: str = Field(default="", max_length=800)
    weeklyTargetSummary: str = Field(default="", max_length=240)
    sessions: list[TrainingSessionSchema] = Field(default_factory=list)


class TrainingPlanSessionsPatch(BaseModel):
    sessions: list[TrainingSessionSchema]


class MealCreateRequest(BaseModel):
    dateISO: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    name: str = Field(..., min_length=1, max_length=100)
    timing: MealTiming = "Main Meal"
    calories: int = Field(ge=0, le=6000)
    proteinG: int = Field(ge=0, le=400)
    carbsG: int = Field(ge=0, le=800)
    fatG: int = Field(ge=0, le=300)
    hydrationMl: int = Field(default=0, ge=0, le=5000)
    nutritionNote: str = Field(default="", max_length=300)


class MobilityExerciseSchema(BaseModel):
    exercise: str
    duration: str
    targetArea: str
    cue: str


class RecoveryCreateRequest(BaseModel):
    dateISO: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    sleepHours: float = Field(ge=0, le=24)
    restingHr: int = Field(ge=30, le=200)
    soreness: int = Field(ge=1, le=10)
    energy: int = Field(ge=1, le=10)
    stress: int = Field(ge=1, le=10)
    soreAreas: list[str] = Field(default_factory=list)
    notes: str = Field(default="", max_length=400)
    readinessStatus: ReadinessStatus = "Moderate"
    readinessScore: int = Field(ge=0, le=100)
    headline: str = Field(default="Daily Readiness Assessment", max_length=140)
    loadAnalysis: str = Field(default="", max_length=600)
    trainingModification: str = Field(default="", max_length=600)
    mobilityProtocol: list[MobilityExerciseSchema] = Field(default_factory=list)
    sleepAndHydrationTips: list[str] = Field(default_factory=list)


class RetrievedMemorySourceSchema(BaseModel):
    chunkId: str
    title: str
    sourceType: MemorySourceType
    dateISO: str
    similarity: float


class CoachMessageCreateRequest(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=6000)
    toolsUsed: list[str] = Field(default_factory=list)
    retrievedSources: list[RetrievedMemorySourceSchema] = Field(default_factory=list)


class MemoryChunkInput(BaseModel):
    sourceType: MemorySourceType
    sourceId: str = Field(..., max_length=128)
    chunkIndex: int = Field(default=0, ge=0, le=50)
    dateISO: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    title: str = Field(..., max_length=120)
    content: str = Field(..., max_length=1500)
    embedding: list[float]
    embeddingModel: str = Field(default="gemini-embedding-2", max_length=64)


class MemoryChunkBatchRequest(BaseModel):
    chunks: list[MemoryChunkInput]


class EmbedItem(BaseModel):
    id: str
    text: str


class EmbedBatchRequest(BaseModel):
    items: list[EmbedItem]


class RagSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=1000)
    sourceType: str = "all"
    topK: int = Field(default=5, ge=1, le=12)


class CoachStreamRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    history: list[dict[str, Any]] = Field(default_factory=list)
    athleteContext: dict[str, Any] = Field(default_factory=dict)


class TrainingPlanAiRequest(BaseModel):
    sport: SportType
    goal: str = Field(..., min_length=1, max_length=200)
    experienceLevel: str = "Intermediate"
    daysPerWeek: int = Field(default=5, ge=2, le=7)
    targetNotes: str = ""
    athleteContext: dict[str, Any] = Field(default_factory=dict)


class ParseMealAiRequest(BaseModel):
    description: str = Field(..., min_length=1, max_length=600)
    timing: str = "Main Meal"


class DietPlanAiRequest(BaseModel):
    dietaryPreference: str = "Balanced"
    goalType: str = "Performance & Recovery"
    athleteContext: dict[str, Any] = Field(default_factory=dict)


class RecoveryBriefAiRequest(BaseModel):
    checkIn: dict[str, Any]
    athleteContext: dict[str, Any] = Field(default_factory=dict)
