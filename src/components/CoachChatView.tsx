import { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Send,
  Loader2,
  Trash2,
  Wrench,
  Bot,
  User,
  BookOpen,
  Code2,
  ArrowUpRight,
} from 'lucide-react';
import { streamCoachResponse } from '../lib/aiClient';
import type {
  AthleteContextSnapshot,
  CoachMessageRecord,
  MemoryChunkRecord,
  MemorySourceType,
  RetrievedMemorySource,
  WorkspaceTab,
} from '../types';

interface CoachChatViewProps {
  messages: CoachMessageRecord[];
  athleteContext: AthleteContextSnapshot;
  memoryChunks: MemoryChunkRecord[];
  unindexedCount: number;
  onPersistMessage: (
    role: 'user' | 'assistant',
    content: string,
    toolsUsed?: string[],
    retrievedSources?: RetrievedMemorySource[]
  ) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onNavigate: (tab: WorkspaceTab) => void;
}

const SOURCE_LABELS: Record<MemorySourceType, string> = {
  activity: 'Activity',
  recovery: 'Recovery',
  meal: 'Nutrition',
  plan: 'Plan',
  note: 'Note',
};

const QUICK_PROMPTS = [
  'Search my athletic history and notes for any recurring calf tightness or fatigue patterns.',
  'Analyze my recent logged activities and flag any overtraining signs.',
  'How should I adjust my carbs and protein today based on my logged meals and training?',
  'Check my recovery readiness and tell me how hard I should push in my next session.',
];

function RetrievedSourcesBlock({
  sources,
  showScores,
}: {
  sources: RetrievedMemorySource[];
  showScores: boolean;
}) {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="mt-3 pt-2.5 border-t border-white/[0.08] space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
        <BookOpen className="w-3 h-3 text-[#C6F135] shrink-0" />
        <span>
          {showScores
            ? `Retrieved Memory Sources (${sources.length})`
            : `Referenced from your history (${sources.length})`}
        </span>
      </div>
      <div className="divide-y divide-white/[0.06]">
        {sources.map((src) => {
          const pct = Math.max(0, Math.min(100, Math.round(src.similarity * 100)));
          return (
            <div
              key={`${src.chunkId}-${src.title}`}
              className="py-1.5 flex items-center justify-between gap-3 text-xs"
            >
              <div className="min-w-0 truncate text-zinc-300">
                <span className="text-zinc-500">{SOURCE_LABELS[src.sourceType]}</span>
                <span className="mx-1.5 text-zinc-600" aria-hidden="true">·</span>
                <span className="font-medium text-zinc-200">{src.title}</span>
                <span className="mx-1.5 text-zinc-600" aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-zinc-500">{src.dateISO}</span>
              </div>
              {showScores && (
                <span className="font-mono tabular-nums text-[11px] font-semibold text-[#C6F135] shrink-0">
                  {pct}% cos
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CoachChatView({
  messages,
  athleteContext,
  memoryChunks,
  unindexedCount,
  onPersistMessage,
  onClearHistory,
  onNavigate,
}: CoachChatViewProps) {
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [activeTools, setActiveTools] = useState<string[]>([]);
  const [activeSources, setActiveSources] = useState<RetrievedMemorySource[]>([]);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingText, activeTools.length, activeSources.length]);

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || streaming) return;

    setInput('');
    setError(null);
    setStreaming(true);
    setStreamingText('');
    setActiveTools([]);
    setActiveSources([]);

    try {
      const historyForApi = messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      await onPersistMessage('user', clean, [], []);

      let fullAssistantText = '';
      let finalTools: string[] = [];
      let finalSources: RetrievedMemorySource[] = [];

      await streamCoachResponse({
        message: clean,
        history: historyForApi,
        athleteContext,
        memoryChunks,
        onTool: (label) => {
          setActiveTools((prev) => (prev.includes(label) ? prev : [...prev, label]));
        },
        onRetrieval: (sources) => {
          finalSources = sources;
          setActiveSources(sources);
        },
        onDelta: (chunk) => {
          fullAssistantText += chunk;
          setStreamingText(fullAssistantText);
        },
        onDone: (toolsUsed, retrievedSources) => {
          finalTools = toolsUsed;
          if (retrievedSources.length > 0) {
            finalSources = retrievedSources;
          }
        },
        onError: (msg) => {
          setError(msg);
        },
      });

      if (fullAssistantText.trim()) {
        await onPersistMessage(
          'assistant',
          fullAssistantText.trim(),
          finalTools,
          finalSources
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reach AI Coach.');
    } finally {
      setStreaming(false);
      setStreamingText('');
      setActiveTools([]);
      setActiveSources([]);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-8 studio-card rounded-2xl flex flex-col h-[calc(100vh-11rem)] min-h-[540px]">
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-extrabold text-zinc-50">
              AI Performance Coach
            </h1>
            <p className="text-xs text-zinc-400">
              {inspectorOpen
                ? 'RAG Inspector active · Showing live agentic tool calls and vector cosine similarity citations.'
                : 'Personalized coaching grounded in your workouts, meals, recovery logs, and personal notes.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              aria-pressed={inspectorOpen}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                inspectorOpen
                  ? 'bg-[#C6F135]/15 text-[#C6F135] border-[#C6F135]/40'
                  : 'text-zinc-400 hover:text-zinc-100 border-white/10'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              RAG Inspector
            </button>

            {messages.length > 0 && (
              <button
                type="button"
                disabled={streaming}
                onClick={onClearHistory}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-rose-400 border border-white/10 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {messages.length === 0 && !streaming && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-lg mx-auto space-y-5">
              <div className="space-y-1.5">
                <h2 className="font-display text-2xl font-bold text-zinc-50">
                  Ask anything about your training, history, diet, or recovery
                </h2>
                <p className="text-sm text-zinc-400">
                  StridePulse Coach reviews your workouts, meals, recovery check-ins, and personal notes before tailoring advice.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full text-left">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendPrompt(q)}
                    className="p-3.5 text-xs font-medium text-zinc-300 bg-[#09090B] hover:border-[#C6F135]/50 hover:text-zinc-50 border border-white/[0.08] rounded-xl transition-colors cursor-pointer leading-relaxed"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex items-start gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'assistant' && (
                <div className="w-8 h-8 rounded-xl bg-[#C6F135]/15 border border-[#C6F135]/30 text-[#C6F135] flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                  msg.role === 'user'
                    ? 'bg-[#C6F135] text-[#09090B] font-medium'
                    : 'bg-[#09090B] border border-white/[0.08] text-zinc-200'
                }`}
              >
                {inspectorOpen &&
                  msg.role === 'assistant' &&
                  msg.toolsUsed &&
                  msg.toolsUsed.length > 0 && (
                    <div className="mb-2.5 pb-2 border-b border-white/[0.08] flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 flex-wrap">
                      <Wrench className="w-3 h-3 text-[#C6F135] shrink-0" />
                      <span>{msg.toolsUsed.join(' · ')}</span>
                    </div>
                  )}

                {msg.role === 'assistant' ? (
                  <div className="coach-prose">
                    <ReactMarkdown>{msg.content}</ReactMarkdown>
                  </div>
                ) : (
                  <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                )}

                {msg.role === 'assistant' && msg.retrievedSources && msg.retrievedSources.length > 0 && (
                  <RetrievedSourcesBlock
                    sources={msg.retrievedSources}
                    showScores={inspectorOpen}
                  />
                )}
              </div>

              {msg.role === 'user' && (
                <div className="w-8 h-8 rounded-xl bg-white/10 text-zinc-200 flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))}

          {streaming && (
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-[#C6F135]/15 border border-[#C6F135]/30 text-[#C6F135] flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-4 h-4" />
              </div>
              <div className="max-w-[85%] rounded-2xl px-4 py-3 text-sm bg-[#09090B] border border-white/[0.08] text-zinc-200 space-y-2">
                {inspectorOpen && activeTools.length > 0 && (
                  <div className="pb-2 border-b border-white/[0.08] flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 flex-wrap">
                    <Wrench className="w-3 h-3 text-[#C6F135] shrink-0" />
                    <span>{activeTools.join(' · ')}</span>
                  </div>
                )}

                {streamingText ? (
                  <div className="coach-prose">
                    <ReactMarkdown>{streamingText}</ReactMarkdown>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6F135]" />
                    {inspectorOpen
                      ? 'Executing telemetry tools & vector RAG retrieval…'
                      : 'Reviewing your training history & drafting coaching advice…'}
                  </div>
                )}

                {activeSources.length > 0 && (
                  <RetrievedSourcesBlock
                    sources={activeSources}
                    showScores={inspectorOpen}
                  />
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="text-xs bg-rose-950/60 border border-rose-500/30 text-rose-200 px-3.5 py-2.5 rounded-xl">
              {error}
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form onSubmit={handleSubmit} className="p-4 border-t border-white/[0.08] flex items-center gap-2.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={streaming}
            placeholder="Ask your coach about pacing, history patterns, meals, or recovery…"
            className="flex-1 px-3.5 py-2.5 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135] disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </form>
      </div>

      <aside className="lg:col-span-4 studio-card rounded-2xl p-5 space-y-5">
        <div>
          <h2 className="font-display text-2xl font-bold text-zinc-50">
            {inspectorOpen ? 'Connected Tools & RAG' : 'Connected Athlete Data'}
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            {inspectorOpen
              ? 'Live telemetry functions plus gemini-embedding-2 vector retrieval.'
              : 'Your AI Coach automatically draws from your logged training and notes.'}
          </p>
        </div>

        <div className="divide-y divide-white/[0.07] text-sm">
          <div className="py-3 flex items-center justify-between gap-2">
            <span className="text-zinc-400">
              {inspectorOpen ? 'Vector Memory (RAG)' : 'Notes & History'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('memory')}
              className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-[#C6F135] hover:underline cursor-pointer"
            >
              {memoryChunks.length} {inspectorOpen ? 'vectors' : 'items'}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {unindexedCount > 0 && (
            <div className="py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="text-amber-300">
                {unindexedCount} new logs ready to sync
              </span>
              <button
                type="button"
                onClick={() => onNavigate('memory')}
                className="font-semibold text-zinc-200 hover:text-[#C6F135] underline cursor-pointer"
              >
                Sync Now
              </button>
            </div>
          )}
          <div className="py-3 flex items-center justify-between">
            <span className="text-zinc-400">Logged Activities</span>
            <span className="font-mono tabular-nums font-semibold text-zinc-100">
              {athleteContext.recentActivities.length} sessions
            </span>
          </div>
          <div className="py-3 flex items-center justify-between">
            <span className="text-zinc-400">Today’s Nutrition</span>
            <span className="font-mono tabular-nums font-semibold text-zinc-100">
              {athleteContext.todayMeals.length} meals
            </span>
          </div>
          <div className="py-3 flex items-center justify-between">
            <span className="text-zinc-400">Recovery Check-In</span>
            <span className="font-mono tabular-nums font-semibold text-[#C6F135]">
              {athleteContext.latestRecovery
                ? `${athleteContext.latestRecovery.readinessStatus} (${athleteContext.latestRecovery.readinessScore})`
                : 'None yet'}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between">
            <span className="text-zinc-400">Active Sport Plan</span>
            <span className="font-mono tabular-nums font-semibold text-zinc-100 truncate max-w-[150px]">
              {athleteContext.activePlan ? athleteContext.activePlan.sport : 'Not set'}
            </span>
          </div>
        </div>

        <div className="pt-2 space-y-2">
          <div className="text-xs font-semibold text-zinc-300">Quick Coaching Prompts</div>
          <div className="space-y-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={streaming}
                onClick={() => void sendPrompt(q)}
                className="w-full text-left px-3 py-2.5 text-xs text-zinc-400 hover:text-zinc-100 bg-[#09090B] hover:border-white/15 border border-white/[0.06] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
