import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Code2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { searchAthleteMemoryApi } from '../lib/aiClient';
import { todayISO } from '../lib/apiService';
import type {
  MemoryChunkRecord,
  MemorySourceType,
  RagSearchMatch,
  WorkspaceTab,
} from '../types';

interface SemanticMemoryViewProps {
  memoryChunks: MemoryChunkRecord[];
  unindexedCount: number;
  syncing: boolean;
  syncError: string | null;
  onSyncUnindexed: () => Promise<void>;
  onAddCustomNote: (title: string, body: string, dateISO: string) => Promise<void>;
  onDeleteChunk: (chunkId: string) => Promise<void>;
  onNavigate: (tab: WorkspaceTab) => void;
}

const SOURCE_FILTERS: { id: MemorySourceType | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'activity', label: 'Activities' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'meal', label: 'Nutrition' },
  { id: 'plan', label: 'Plans' },
  { id: 'note', label: 'Notes' },
];

const SOURCE_LABELS: Record<MemorySourceType, string> = {
  activity: 'Activity',
  recovery: 'Recovery',
  meal: 'Nutrition',
  plan: 'Training Plan',
  note: 'Personal Note',
};

const SAMPLE_QUERIES = [
  'When did my calves feel tight after hill sprints or tempo runs?',
  'High-protein meals logged after intense workouts',
  'Aerobic Zone 2 rides and lower body strength work',
  'Sleep quality and resting heart rate trends',
];

const SAMPLE_PHYSIO_NOTE = {
  title: 'Physio Assessment — Soleus Load & 10K Taper Rules',
  body: 'Right soleus and Achilles tend to tighten 24 hours after consecutive high-intensity hill sprints or tempo sessions above 165 bpm. Maintain 48 hours between steep hill work and threshold blocks. Prioritize bent-knee soleus isometric holds (3x30s) and add 600mg sodium electrolytes after runs longer than 60 minutes. During 10K race week, cut total volume by 35% while keeping short 100m strides for neuromuscular sharpness.',
};

function relevanceLabel(score: number): { text: string; tone: string } {
  if (score >= 0.68) return { text: 'Strong match', tone: 'text-[#C6F135]' };
  if (score >= 0.48) return { text: 'Relevant', tone: 'text-emerald-400' };
  return { text: 'Related', tone: 'text-zinc-400' };
}

export function SemanticMemoryView({
  memoryChunks,
  unindexedCount,
  syncing,
  syncError,
  onSyncUnindexed,
  onAddCustomNote,
  onDeleteChunk,
  onNavigate,
}: SemanticMemoryViewProps) {
  const [inspectorOpen, setInspectorOpen] = useState(false);

  const [queryText, setQueryText] = useState('');
  const [sourceFilter, setSourceFilter] = useState<MemorySourceType | 'all'>('all');
  const [topK, setTopK] = useState<number>(5);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [matches, setMatches] = useState<RagSearchMatch[] | null>(null);
  const [lastSearchMeta, setLastSearchMeta] = useState<{
    model: string;
    searchedCount: number;
    latencyMs: number;
    queryDimensions: number;
  } | null>(null);

  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [noteDate, setNoteDate] = useState(todayISO());
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [noteSuccess, setNoteSuccess] = useState<string | null>(null);

  const [explorerFilter, setExplorerFilter] = useState<MemorySourceType | 'all'>('all');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const breakdown = useMemo(() => {
    const counts: Record<MemorySourceType, number> = {
      activity: 0,
      recovery: 0,
      meal: 0,
      plan: 0,
      note: 0,
    };
    for (const chunk of memoryChunks) {
      if (chunk.sourceType in counts) {
        counts[chunk.sourceType] += 1;
      }
    }
    return counts;
  }, [memoryChunks]);

  const activeDims = memoryChunks[0]?.embedding?.length ?? 256;
  const activeModel = memoryChunks[0]?.embeddingModel ?? 'gemini-embedding-2';

  const filteredChunks = useMemo(() => {
    if (explorerFilter === 'all') return memoryChunks;
    return memoryChunks.filter((c) => c.sourceType === explorerFilter);
  }, [memoryChunks, explorerFilter]);

  const runSearch = async (textOverride?: string) => {
    const clean = (textOverride ?? queryText).trim();
    if (!clean || searching) return;
    if (textOverride) setQueryText(textOverride);

    setSearching(true);
    setSearchError(null);
    try {
      const res = await searchAthleteMemoryApi({
        query: clean,
        chunks: memoryChunks,
        sourceType: sourceFilter,
        topK,
      });
      setMatches(res.matches);
      setLastSearchMeta({
        model: res.model,
        searchedCount: res.searchedCount,
        latencyMs: res.latencyMs,
        queryDimensions: res.queryDimensions,
      });
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteBody.trim() || savingNote) return;
    setSavingNote(true);
    setNoteError(null);
    setNoteSuccess(null);
    try {
      await onAddCustomNote(noteTitle.trim(), noteBody.trim(), noteDate);
      setNoteTitle('');
      setNoteBody('');
      setNoteSuccess(
        inspectorOpen
          ? 'Note chunked, embedded via gemini-embedding-2, and saved to PostgreSQL pgvector.'
          : 'Note saved to your athletic journal and available to your AI Coach.'
      );
    } catch (err) {
      setNoteError(err instanceof Error ? err.message : 'Failed to save note.');
    } finally {
      setSavingNote(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteChunk(id);
      setMatches((prev) => (prev ? prev.filter((m) => m.chunkId !== id) : prev));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-zinc-50 tracking-tight">
            Athlete Notes & Search
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            {inspectorOpen
              ? `RAG Inspector active · Persistent PostgreSQL pgvector store (${activeModel}, ${activeDims}-dim L2 unit norm) with 80/20 hybrid cosine + lexical ranking.`
              : 'Search your workouts, meals, recovery logs, and personal notes in plain English—and record context for your AI Coach.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setInspectorOpen((v) => !v)}
            aria-pressed={inspectorOpen}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inspectorOpen
                ? 'bg-[#C6F135]/15 text-[#C6F135] border-[#C6F135]/40'
                : 'text-zinc-400 hover:text-zinc-100 bg-white/[0.04] hover:bg-white/[0.08] border-white/10'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            RAG Inspector
          </button>

          <button
            type="button"
            onClick={() => onNavigate('coach')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-zinc-200 bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ask AI Coach
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>

          {unindexedCount > 0 && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => void onSyncUnindexed()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45"
            >
              {syncing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {syncing
                ? inspectorOpen
                  ? 'Embedding…'
                  : 'Syncing…'
                : `Sync ${unindexedCount} New`}
            </button>
          )}
        </div>
      </div>

      {syncError && (
        <div className="text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-4 py-3 rounded-xl">
          {syncError}
        </div>
      )}

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="studio-card rounded-2xl p-5">
          <div className="text-xs text-zinc-400">
            {inspectorOpen ? 'Indexed Vectors' : 'Searchable History'}
          </div>
          <div className="font-display text-3xl font-extrabold text-zinc-50 font-mono tabular-nums mt-1.5">
            {memoryChunks.length}
          </div>
          <div className="text-xs text-zinc-500 mt-1 font-mono tabular-nums">
            {unindexedCount > 0
              ? `${unindexedCount} pending sync`
              : inspectorOpen
                ? '100% synced in PostgreSQL'
                : 'All logs up to date'}
          </div>
        </div>

        {inspectorOpen ? (
          <div className="studio-card rounded-2xl p-5">
            <div className="text-xs text-zinc-400">Embedding Space</div>
            <div className="font-display text-3xl font-extrabold text-[#C6F135] font-mono tabular-nums mt-1.5">
              {activeDims}-dim
            </div>
            <div className="text-xs text-zinc-500 mt-1 font-mono truncate">
              {activeModel} · L2 unit norm
            </div>
          </div>
        ) : (
          <div className="studio-card rounded-2xl p-5">
            <div className="text-xs text-zinc-400">Personal Notes</div>
            <div className="font-display text-3xl font-extrabold text-[#C6F135] font-mono tabular-nums mt-1.5">
              {breakdown.note}
            </div>
            <div className="text-xs text-zinc-500 mt-1">
              Physio, injury & pacing logs
            </div>
          </div>
        )}

        <div className="studio-card rounded-2xl p-5">
          <div className="text-xs text-zinc-400">Workouts & Plans</div>
          <div className="font-display text-3xl font-extrabold text-zinc-50 font-mono tabular-nums mt-1.5">
            {breakdown.activity + breakdown.plan}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {breakdown.activity} activities · {breakdown.plan} plans
          </div>
        </div>

        <div className="studio-card rounded-2xl p-5">
          <div className="text-xs text-zinc-400">Recovery & Meals</div>
          <div className="font-display text-3xl font-extrabold text-zinc-50 font-mono tabular-nums mt-1.5">
            {breakdown.recovery + breakdown.meal}
          </div>
          <div className="text-xs text-zinc-500 mt-1">
            {breakdown.recovery} check-ins · {breakdown.meal} meals
          </div>
        </div>
      </div>

      {/* Main Split: History Search (7 cols) + Add Athlete Note (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 studio-card rounded-2xl p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">
              {inspectorOpen ? 'Hybrid Semantic Search Playground' : 'Search Your Athletic History'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {inspectorOpen
                ? 'Embeds your query in real time via gemini-embedding-2 and ranks stored vectors using 80% cosine similarity + 20% lexical term overlap.'
                : 'Ask in plain English to find past workouts, recurring soreness patterns, meals, or notes.'}
            </p>
          </div>

          <form onSubmit={handleSearchSubmit} className="space-y-3.5">
            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="e.g. When did my calves tighten up after hill workouts?"
                className="flex-1 px-3.5 py-2.5 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              />
              <button
                type="submit"
                disabled={searching || !queryText.trim() || memoryChunks.length === 0}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
              >
                {searching ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Search className="w-4 h-4" />
                )}
                {inspectorOpen ? 'Retrieve' : 'Search'}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-[#09090B] border border-white/[0.08] rounded-xl">
                {SOURCE_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSourceFilter(f.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      sourceFilter === f.id
                        ? 'bg-[#C6F135] text-[#09090B] font-semibold'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {inspectorOpen && (
                <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <span>Top-K</span>
                  <div className="flex items-center gap-1 p-1 bg-[#09090B] border border-white/[0.08] rounded-lg">
                    {[3, 5, 8].map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setTopK(k)}
                        className={`px-2 py-0.5 font-mono tabular-nums text-xs rounded transition-colors cursor-pointer ${
                          topK === k
                            ? 'bg-white/15 text-zinc-50 font-semibold'
                            : 'text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {k}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </form>

          {memoryChunks.length === 0 ? (
            <div className="py-10 text-center space-y-3 border-t border-white/[0.07]">
              <BookOpen className="w-7 h-7 text-zinc-600 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-zinc-200">
                  No searchable history yet
                </p>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  {unindexedCount > 0
                    ? `You have ${unindexedCount} logged records ready to sync for smart search and AI Coach memory.`
                    : 'Log an activity, recovery check-in, meal, or save a personal note on the right to make your history searchable.'}
                </p>
              </div>
              {unindexedCount > 0 && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void onSyncUnindexed()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl cursor-pointer disabled:opacity-50"
                >
                  {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  Sync {unindexedCount} Records Now
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {!matches && !searching && (
                <div className="pt-2 border-t border-white/[0.07] space-y-2.5">
                  <div className="text-xs font-medium text-zinc-400">Try asking</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {SAMPLE_QUERIES.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void runSearch(q)}
                        className="text-left p-3 text-xs text-zinc-300 bg-[#09090B] hover:border-[#C6F135]/40 hover:text-zinc-50 border border-white/[0.08] rounded-xl transition-colors cursor-pointer leading-relaxed"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {searchError && (
                <div className="text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-3.5 py-2.5 rounded-xl">
                  {searchError}
                </div>
              )}

              {matches && lastSearchMeta && (
                <div className="pt-3 border-t border-white/[0.07] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                    <span className="font-mono tabular-nums">
                      {matches.length} matching {matches.length === 1 ? 'record' : 'records'}
                      {inspectorOpen ? ` · ${lastSearchMeta.searchedCount} vectors scanned` : ''}
                    </span>
                    {inspectorOpen && (
                      <span className="font-mono tabular-nums text-zinc-500">
                        {lastSearchMeta.model} · {lastSearchMeta.queryDimensions}d · {lastSearchMeta.latencyMs} ms
                      </span>
                    )}
                  </div>

                  {matches.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-4">
                      No matching entries in this category. Try switching the filter to All.
                    </p>
                  ) : (
                    <div className="divide-y divide-white/[0.07]">
                      {matches.map((m, idx) => {
                        const cosPct = Math.max(0, Math.min(100, Math.round(m.cosineSimilarity * 100)));
                        const hybPct = Math.max(0, Math.min(100, Math.round(m.hybridScore * 100)));
                        const rel = relevanceLabel(m.hybridScore);
                        const barColor =
                          m.hybridScore >= 0.68
                            ? 'bg-[#C6F135]'
                            : m.hybridScore >= 0.48
                              ? 'bg-emerald-400'
                              : 'bg-zinc-500';
                        return (
                          <div key={m.chunkId} className="py-4 first:pt-1 last:pb-0 space-y-2">
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0">
                                <div className="text-xs text-zinc-400 flex items-center gap-1.5 flex-wrap">
                                  {inspectorOpen && (
                                    <span className="font-mono text-[#C6F135]">0{idx + 1}.</span>
                                  )}
                                  <span>{SOURCE_LABELS[m.sourceType]}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">{m.dateISO}</span>
                                </div>
                                <h3 className="text-sm font-semibold text-zinc-100 mt-0.5 truncate">
                                  {m.title}
                                </h3>
                              </div>

                              {inspectorOpen ? (
                                <div className="text-right shrink-0 font-mono tabular-nums">
                                  <div className="text-sm font-bold text-[#C6F135]">
                                    {hybPct}% match
                                  </div>
                                  <div className="text-[11px] text-zinc-500">
                                    cos {m.cosineSimilarity.toFixed(2)} · lex {m.lexicalScore.toFixed(2)}
                                  </div>
                                </div>
                              ) : (
                                <span className={`text-xs font-medium shrink-0 ${rel.tone}`}>
                                  {rel.text}
                                </span>
                              )}
                            </div>

                            {inspectorOpen && (
                              <div className="h-1 w-full bg-white/[0.06] rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${barColor} rounded-full transition-all duration-300`}
                                  style={{ width: `${Math.max(6, cosPct)}%` }}
                                />
                              </div>
                            )}

                            <p className="text-xs text-zinc-300 leading-relaxed">
                              {m.content}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Add Personal Athlete Note */}
        <section className="lg:col-span-5 studio-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-50">
                Add Athlete Note
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {inspectorOpen
                  ? 'Long notes are split with sentence-aware overlapping chunks (~460 chars, 80 overlap) and embedded via gemini-embedding-2.'
                  : 'Save physio advice, injury history, or race pacing rules so your AI Coach remembers them automatically.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setNoteTitle(SAMPLE_PHYSIO_NOTE.title);
                setNoteBody(SAMPLE_PHYSIO_NOTE.body);
                setNoteSuccess(null);
              }}
              className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:text-zinc-50 bg-white/[0.05] hover:bg-white/[0.09] border border-white/10 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              Fill Sample
            </button>
          </div>

          <form onSubmit={handleAddNote} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Title</label>
              <input
                type="text"
                required
                maxLength={110}
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="e.g. Physio Notes — Right Soleus & Hill Load"
                className="w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Date</label>
              <input
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#09090B] text-zinc-100 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <label className="font-medium">Note Details</label>
                {inspectorOpen && (
                  <span className="font-mono tabular-nums text-zinc-500">
                    {noteBody.length} chars · ~{Math.max(1, Math.ceil(noteBody.trim().length / 380))} chunk{Math.ceil(noteBody.trim().length / 380) > 1 ? 's' : ''}
                  </span>
                )}
              </div>
              <textarea
                required
                rows={5}
                maxLength={3500}
                value={noteBody}
                onChange={(e) => setNoteBody(e.target.value)}
                placeholder="Write down injury notes, coach feedback, race fueling strategy, or strength benchmarks…"
                className="w-full px-3 py-2.5 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135] resize-y"
              />
            </div>

            {noteError && (
              <div className="text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-3 py-2 rounded-xl">
                {noteError}
              </div>
            )}

            {noteSuccess && (
              <div className="text-xs bg-emerald-950/50 border border-emerald-500/30 text-emerald-200 px-3 py-2 rounded-xl">
                {noteSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={savingNote || !noteTitle.trim() || !noteBody.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-40"
            >
              {savingNote ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4 stroke-[2.5]" />
              )}
              {savingNote
                ? inspectorOpen
                  ? 'Chunking & Embedding…'
                  : 'Saving Note…'
                : inspectorOpen
                  ? 'Embed & Save to Vector Memory'
                  : 'Save Note'}
            </button>
          </form>
        </section>
      </div>

      {/* Saved Notes & History Explorer */}
      <section className="studio-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">
              {inspectorOpen ? 'Indexed Vector Store' : 'Saved Notes & Memory'}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {inspectorOpen
                ? 'All persisted PostgreSQL pgvector chunks currently searchable by the Agentic RAG pipeline.'
                : 'Everything your AI Coach can reference when answering questions about your training.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#09090B] border border-white/[0.08] rounded-xl">
            {SOURCE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setExplorerFilter(f.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  explorerFilter === f.id
                    ? 'bg-white/15 text-zinc-50 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredChunks.length === 0 ? (
          <p className="text-xs text-zinc-500 py-6 text-center border-t border-white/[0.07]">
            No entries saved in this category yet.
          </p>
        ) : (
          <div className="divide-y divide-white/[0.07] border-t border-white/[0.07]">
            {filteredChunks.map((chunk) => (
              <div
                key={chunk.id}
                className="py-3.5 flex items-start justify-between gap-4 hover:bg-white/[0.02] -mx-2 px-2 rounded-lg transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-zinc-400 flex-wrap">
                    <span className="font-medium text-zinc-300">
                      {SOURCE_LABELS[chunk.sourceType]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{chunk.dateISO}</span>
                    {inspectorOpen && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-zinc-500">
                          {chunk.embedding.length}d · chunk #{chunk.chunkIndex}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="text-sm font-semibold text-zinc-100 truncate">
                    {chunk.title}
                  </div>
                  <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">
                    {chunk.content}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={deletingId === chunk.id}
                  onClick={() => void handleDelete(chunk.id)}
                  title="Remove from saved memory"
                  className="p-2 text-zinc-500 hover:text-rose-400 rounded-lg transition-colors shrink-0 cursor-pointer disabled:opacity-40"
                >
                  {deletingId === chunk.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
