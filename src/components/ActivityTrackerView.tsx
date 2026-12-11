import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  Navigation,
  Compass,
  Save,
  Bike,
  Footprints,
  Mountain,
} from 'lucide-react';
import { RouteMap } from './RouteMap';
import { todayISO } from '../lib/apiService';
import type { ActivityRecord, RoutePoint, SportType } from '../types';
import { SPORTS_LIST } from '../types';
import runningEditorialImg from '../assets/images/running_tempo_editorial_1796837395458.jpg';
import cyclingEditorialImg from '../assets/images/cycling_circuit_editorial_1796837393553.jpg';

interface ActivityTrackerViewProps {
  defaultSport: SportType;
  weightKg: number;
  onSaveActivity: (
    data: Omit<ActivityRecord, 'id' | 'userId' | 'createdAt'>
  ) => Promise<void>;
}

interface PresetRoute {
  name: string;
  shortLabel: string;
  sport: SportType;
  surface: string;
  cadenceLabel: string;
  points: RoutePoint[];
  elevPerKm: number;
  speedKmh: number;
  elevationProfile: number[];
}

const SIMULATED_PRESETS: Record<string, PresetRoute> = {
  waterfront: {
    name: 'Waterfront 5K Tempo Loop',
    shortLabel: 'Tempo Run',
    sport: 'Running',
    surface: 'Flat waterfront tarmac',
    cadenceLabel: '176 spm target',
    elevPerKm: 8,
    speedKmh: 12.6,
    elevationProfile: [12, 15, 19, 17, 22, 26, 21, 18, 20, 14, 12],
    points: [
      { lat: 37.7955, lng: -122.3937 },
      { lat: 37.7982, lng: -122.3961 },
      { lat: 37.8014, lng: -122.3992 },
      { lat: 37.8045, lng: -122.4024 },
      { lat: 37.8072, lng: -122.4071 },
      { lat: 37.8079, lng: -122.4128 },
      { lat: 37.8069, lng: -122.4192 },
      { lat: 37.8058, lng: -122.4255 },
      { lat: 37.8046, lng: -122.4212 },
      { lat: 37.8021, lng: -122.4138 },
      { lat: 37.7991, lng: -122.4045 },
      { lat: 37.7959, lng: -122.3958 },
    ],
  },
  parkRide: {
    name: 'Park Endurance Cycling Circuit',
    shortLabel: 'Road Ride',
    sport: 'Cycling',
    surface: 'Fast rolling park asphalt',
    cadenceLabel: '92 rpm aero cadence',
    elevPerKm: 14,
    speedKmh: 28.5,
    elevationProfile: [24, 34, 48, 52, 41, 64, 58, 44, 38, 29, 25],
    points: [
      { lat: 37.7694, lng: -122.4545 },
      { lat: 37.7709, lng: -122.4631 },
      { lat: 37.7713, lng: -122.4738 },
      { lat: 37.7704, lng: -122.4844 },
      { lat: 37.7692, lng: -122.4955 },
      { lat: 37.7669, lng: -122.5062 },
      { lat: 37.7644, lng: -122.4971 },
      { lat: 37.7651, lng: -122.4832 },
      { lat: 37.7666, lng: -122.4694 },
      { lat: 37.7688, lng: -122.4572 },
    ],
  },
  hillClimb: {
    name: 'Presidio Rolling Hills Run',
    shortLabel: 'Hill Run',
    sport: 'Running',
    surface: 'Coastal climb & ridge trail',
    cadenceLabel: '168 spm climb rhythm',
    elevPerKm: 28,
    speedKmh: 10.8,
    elevationProfile: [20, 38, 62, 84, 76, 95, 72, 54, 41, 28, 22],
    points: [
      { lat: 37.7989, lng: -122.4582 },
      { lat: 37.7971, lng: -122.4634 },
      { lat: 37.7945, lng: -122.4689 },
      { lat: 37.7918, lng: -122.4728 },
      { lat: 37.7896, lng: -122.4675 },
      { lat: 37.7924, lng: -122.4611 },
      { lat: 37.7958, lng: -122.4565 },
      { lat: 37.7984, lng: -122.4576 },
    ],
  },
};

function haversineKm(a: RoutePoint, b: RoutePoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sin1 = Math.sin(dLat / 2);
  const sin2 = Math.sin(dLng / 2);
  const c =
    sin1 * sin1 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * sin2 * sin2;
  return 2 * R * Math.atan2(Math.sqrt(c), Math.sqrt(1 - c));
}

function totalRouteDistanceKm(waypoints: RoutePoint[]): number {
  let sum = 0;
  for (let i = 1; i < waypoints.length; i++) {
    sum += haversineKm(waypoints[i - 1], waypoints[i]);
  }
  return sum;
}

function interpolateRoutePoint(waypoints: RoutePoint[], progress: number): RoutePoint {
  if (waypoints.length === 0) return { lat: 37.7955, lng: -122.3937 };
  const clamped = Math.max(0, Math.min(0.9999, progress));
  const scaled = clamped * (waypoints.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  const p1 = waypoints[idx];
  const p2 = waypoints[Math.min(idx + 1, waypoints.length - 1)];
  return {
    lat: p1.lat + (p2.lat - p1.lat) * frac,
    lng: p1.lng + (p2.lng - p1.lng) * frac,
  };
}

function formatTargetPace(sport: SportType, speedKmh: number): string {
  if (sport === 'Cycling') {
    return `${speedKmh.toFixed(1)} km/h`;
  }
  const secPerKm = Math.round(3600 / speedKmh);
  const m = Math.floor(secPerKm / 60);
  const s = secPerKm % 60;
  return `${m}:${String(s).padStart(2, '0')} /km`;
}

function ElevationSparkline({
  values,
  progress,
}: {
  values: number[];
  progress: number;
}) {
  const { linePath, areaPath, markerX, markerY } = useMemo(() => {
    const w = 240;
    const h = 52;
    const padX = 4;
    const padY = 6;
    const maxVal = Math.max(...values, 1);
    const minVal = Math.min(...values, 0);
    const span = Math.max(maxVal - minVal, 10);

    const coords = values.map((v, i) => {
      const x = padX + (i / (values.length - 1)) * (w - padX * 2);
      const y = h - padY - ((v - minVal) / span) * (h - padY * 2);
      return { x, y };
    });

    const line = coords
      .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${h} L${coords[0].x.toFixed(1)},${h} Z`;

    const clamped = Math.max(0, Math.min(1, progress));
    const scaled = clamped * (coords.length - 1);
    const idx = Math.floor(scaled);
    const frac = scaled - idx;
    const c1 = coords[idx];
    const c2 = coords[Math.min(idx + 1, coords.length - 1)];

    return {
      linePath: line,
      areaPath: area,
      markerX: c1.x + (c2.x - c1.x) * frac,
      markerY: c1.y + (c2.y - c1.y) * frac,
    };
  }, [values, progress]);

  return (
    <svg viewBox="0 0 240 52" className="w-full h-12 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id="elevGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#C6F135" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#C6F135" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill="url(#elevGrad)" />
      <path
        d={linePath}
        fill="none"
        stroke="#C6F135"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={markerX}
        cy={markerY}
        r="3.5"
        fill="#C6F135"
        stroke="#09090B"
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function ActivityTrackerView({
  defaultSport,
  weightKg,
  onSaveActivity,
}: ActivityTrackerViewProps) {
  const [mode, setMode] = useState<'live' | 'manual'>('live');
  const [sourceType, setSourceType] = useState<'simulator' | 'gps'>('simulator');
  const [presetKey, setPresetKey] = useState<string>('waterfront');
  const [simSpeed, setSimSpeed] = useState<1 | 10 | 30>(10);
  const [simProgress, setSimProgress] = useState<number>(0);
  const [imgFailed, setImgFailed] = useState(false);

  const [status, setStatus] = useState<'idle' | 'running' | 'paused' | 'finished'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [distanceKm, setDistanceKm] = useState(0);
  const [elevationM, setElevationM] = useState(0);
  const [routePoints, setRoutePoints] = useState<RoutePoint[]>([]);
  const [gpsError, setGpsError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [sport, setSport] = useState<SportType>(defaultSport);
  const [dateISO, setDateISO] = useState(todayISO());
  const [manualDistance, setManualDistance] = useState('5.0');
  const [manualDurationMin, setManualDurationMin] = useState('28');
  const [manualElevation, setManualElevation] = useState('45');
  const [avgHeartRate, setAvgHeartRate] = useState('152');
  const [perceivedEffort, setPerceivedEffort] = useState(6);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const simProgressRef = useRef<number>(0);
  const simDistRef = useRef<number>(0);
  const simElevRef = useRef<number>(0);

  const activePreset = SIMULATED_PRESETS[presetKey] ?? SIMULATED_PRESETS.waterfront;
  const activeSportDisplay: SportType =
    sourceType === 'simulator' ? activePreset.sport : sport;
  const isCyclingVisual = activeSportDisplay === 'Cycling';
  const sportArtwork = isCyclingVisual ? cyclingEditorialImg : runningEditorialImg;

  useEffect(() => {
    setImgFailed(false);
  }, [sportArtwork]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (status !== 'running') return;

    const timer = window.setInterval(() => {
      if (sourceType === 'simulator') {
        const preset = SIMULATED_PRESETS[presetKey] ?? SIMULATED_PRESETS.waterfront;
        const simDeltaSec = simSpeed;
        const routeLenKm = Math.max(0.5, totalRouteDistanceKm(preset.points));
        const stepKm = (preset.speedKmh / 3600) * simDeltaSec;

        simProgressRef.current = (simProgressRef.current + stepKm / routeLenKm) % 1;
        simDistRef.current += stepKm;
        simElevRef.current += stepKm * preset.elevPerKm;

        const nextPt = interpolateRoutePoint(preset.points, simProgressRef.current);

        setSimProgress(simProgressRef.current);
        setElapsedSec((prev) => prev + simDeltaSec);
        setRoutePoints((prev) => [...prev.slice(-119), nextPt]);
        setDistanceKm(Number(simDistRef.current.toFixed(2)));
        setElevationM(Math.round(simElevRef.current));
      } else {
        setElapsedSec((prev) => prev + 1);
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [status, sourceType, presetKey, simSpeed]);

  const handleSelectPreset = (key: string) => {
    if (status === 'running') return;
    setPresetKey(key);
    const chosen = SIMULATED_PRESETS[key];
    if (chosen) {
      setSport(chosen.sport);
      if (status === 'idle') {
        setRoutePoints([]);
        setSimProgress(0);
        simProgressRef.current = 0;
      }
    }
  };

  const startTracking = () => {
    setGpsError(null);
    setSaveFeedback(null);

    if (status === 'idle') {
      simProgressRef.current = 0;
      simDistRef.current = 0;
      simElevRef.current = 0;
      setSimProgress(0);
      setElapsedSec(0);
      setDistanceKm(0);
      setElevationM(0);
      if (sourceType === 'simulator') {
        const preset = SIMULATED_PRESETS[presetKey] ?? SIMULATED_PRESETS.waterfront;
        setSport(preset.sport);
        setTitle(preset.name);
        setRoutePoints([preset.points[0]]);
      } else {
        setRoutePoints([]);
      }
    }

    if (sourceType === 'gps') {
      if (!('geolocation' in navigator)) {
        setGpsError(
          'Browser geolocation is unavailable on this device. Switch to Route Simulator to demo live tracking.'
        );
        return;
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const pt: RoutePoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          };
          setRoutePoints((prev) => {
            if (prev.length > 0) {
              const delta = haversineKm(prev[prev.length - 1], pt);
              if (delta > 0.005 && delta < 0.5) {
                setDistanceKm((d) => Number((d + delta).toFixed(2)));
              }
            }
            return [...prev.slice(-119), pt];
          });
        },
        (err) => {
          setGpsError(
            `GPS permission or signal error (${err.message}). Switch to Route Simulator for instant desktop tracking.`
          );
        },
        { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
      );
    }

    setStatus('running');
  };

  const pauseTracking = () => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setStatus('paused');
  };

  const finishTracking = () => {
    pauseTracking();
    setStatus('finished');
    if (!title.trim()) {
      setTitle(`${sport} Outdoor Session`);
    }
  };

  const resetTracking = () => {
    pauseTracking();
    setStatus('idle');
    setElapsedSec(0);
    setDistanceKm(0);
    setElevationM(0);
    setRoutePoints([]);
    setSimProgress(0);
    simProgressRef.current = 0;
    simDistRef.current = 0;
    simElevRef.current = 0;
    setGpsError(null);
  };

  const estimatedCalories = Math.round(
    (mode === 'live' ? elapsedSec / 60 : Number(manualDurationMin) || 0) *
      (sport === 'Cycling' ? 9.5 : sport === 'Running' ? 11.2 : sport === 'Strength' ? 6.5 : 8.5) *
      (weightKg / 70)
  );

  const livePaceDisplay = (() => {
    if (distanceKm < 0.02 || elapsedSec < 3) return '0:00';
    if (sport === 'Cycling') {
      return `${(distanceKm / (elapsedSec / 3600)).toFixed(1)} km/h`;
    }
    const secPerKm = Math.round(elapsedSec / distanceKm);
    const m = Math.floor(secPerKm / 60);
    const s = secPerKm % 60;
    return `${m}:${String(s).padStart(2, '0')} /km`;
  })();

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveFeedback(null);
    try {
      const finalDist = mode === 'live' ? distanceKm : Number(manualDistance) || 0;
      const finalDur =
        mode === 'live'
          ? Math.max(10, elapsedSec)
          : Math.max(60, Math.round((Number(manualDurationMin) || 30) * 60));
      const finalElev = mode === 'live' ? elevationM : Number(manualElevation) || 0;

      await onSaveActivity({
        title: title.trim() || `${sport} Session`,
        sport,
        dateISO,
        distanceKm: finalDist,
        durationSec: finalDur,
        elevationGainM: finalElev,
        caloriesBurned: Math.max(20, estimatedCalories),
        perceivedEffort,
        avgHeartRate: Number(avgHeartRate) || 0,
        notes: notes.trim(),
        routePoints: mode === 'live' ? routePoints : [],
      });

      setSaveFeedback('Activity saved to your feed and synced with AI Coach.');
      resetTracking();
      setTitle('');
      setNotes('');
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : 'Failed to save activity.');
    } finally {
      setSaving(false);
    }
  };

  const inputCls =
    'w-full px-3 py-2 text-sm bg-[#09090B] text-zinc-100 placeholder:text-zinc-600 border border-white/10 rounded-xl focus:outline-none focus:border-[#C6F135]';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold text-zinc-50">Track Activity</h1>
          <p className="text-sm text-zinc-400 mt-0.5">
            Record live GPS routes, preview running and cycling circuits, or log indoor sessions manually.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#121318] border border-white/[0.08] rounded-xl self-start">
          <button
            type="button"
            onClick={() => setMode('live')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'live' ? 'bg-[#C6F135] text-[#09090B]' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Live GPS & Simulator
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'manual' ? 'bg-[#C6F135] text-[#09090B]' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Manual Workout Log
          </button>
        </div>
      </div>

      {saveFeedback && (
        <div className="bg-emerald-950/60 border border-emerald-500/30 text-emerald-200 text-sm px-4 py-3 rounded-xl">
          {saveFeedback}
        </div>
      )}

      {mode === 'live' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left 8-Column Compact Tracker Grid */}
          <div className="lg:col-span-8 space-y-5">
            {/* Compact 2-Column Map + Running/Cycling Sport Visual Split */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
              {/* Compact Route Map Cell */}
              <div className="md:col-span-7 studio-card rounded-2xl p-4 flex flex-col justify-between gap-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={status === 'running'}
                      onClick={() => setSourceType('simulator')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        sourceType === 'simulator'
                          ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-[#C6F135]'
                          : 'border-white/10 text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      <Compass className="w-3.5 h-3.5" />
                      Simulator
                    </button>
                    <button
                      type="button"
                      disabled={status === 'running'}
                      onClick={() => setSourceType('gps')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                        sourceType === 'gps'
                          ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-[#C6F135]'
                          : 'border-white/10 text-zinc-400 hover:text-zinc-100'
                      }`}
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      Device GPS
                    </button>
                  </div>

                  {sourceType === 'simulator' && (
                    <div
                      className="flex items-center gap-0.5 p-0.5 bg-[#09090B] border border-white/10 rounded-lg"
                      title="Simulation time-lapse speed (keeps pace & distance physically realistic)"
                    >
                      {([1, 10, 30] as const).map((mult) => (
                        <button
                          key={mult}
                          type="button"
                          onClick={() => setSimSpeed(mult)}
                          className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded-md transition-colors cursor-pointer ${
                            simSpeed === mult
                              ? 'bg-[#C6F135] text-[#09090B] font-bold'
                              : 'text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          {mult}x
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {gpsError && (
                  <div className="text-xs bg-amber-950/60 border border-amber-500/30 text-amber-200 px-3 py-2 rounded-xl">
                    {gpsError}
                  </div>
                )}

                <RouteMap
                  points={
                    routePoints.length > 0
                      ? routePoints
                      : [activePreset.points[0] ?? { lat: 37.7955, lng: -122.3937 }]
                  }
                  heightClass="h-[248px]"
                  interactive
                  liveTracking={status === 'running'}
                />

                <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-0.5">
                  <span>Scroll stays locked to page · Use + / − or Pan on map</span>
                  <span className="font-mono tabular-nums text-zinc-300">
                    {routePoints.length > 1 ? `${routePoints.length} pts` : 'Ready'}
                  </span>
                </div>
              </div>

              {/* Running / Cycling Editorial & Elevation Card */}
              <div className="md:col-span-5 studio-card rounded-2xl overflow-hidden flex flex-col justify-between">
                <div className="relative h-44 w-full bg-[#09090B] overflow-hidden">
                  {!imgFailed ? (
                    <img
                      src={sportArtwork}
                      alt={
                        isCyclingVisual
                          ? 'Road cyclist carving a park curve at twilight'
                          : 'Distance runner striding along a waterfront road at dusk'
                      }
                      referrerPolicy="no-referrer"
                      onError={() => setImgFailed(true)}
                      className="w-full h-full object-cover object-center transition-opacity duration-300"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#181B22] via-[#121318] to-[#09090B] flex items-center justify-center">
                      {isCyclingVisual ? (
                        <Bike className="w-12 h-12 text-[#C6F135]/40" />
                      ) : (
                        <Footprints className="w-12 h-12 text-[#C6F135]/40" />
                      )}
                    </div>
                  )}

                  {/* Measured dark contrast scrim + subtle athletic kinetic line graphic */}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#121318] via-[#121318]/45 to-black/15" />
                  <svg
                    viewBox="0 0 280 90"
                    className="absolute top-0 right-0 w-44 h-20 opacity-25 pointer-events-none"
                    aria-hidden="true"
                  >
                    {isCyclingVisual ? (
                      <g fill="none" stroke="#C6F135" strokeWidth="1.2">
                        <circle cx="220" cy="36" r="24" />
                        <circle cx="220" cy="36" r="14" strokeDasharray="3 4" />
                        <path d="M168 58 L220 36 L195 16" />
                      </g>
                    ) : (
                      <g fill="none" stroke="#C6F135" strokeWidth="1.2">
                        <path d="M130 22 C170 22, 195 44, 276 28" />
                        <path d="M148 34 C186 34, 208 54, 276 40" strokeOpacity="0.6" />
                        <path d="M166 46 C200 46, 224 64, 276 52" strokeOpacity="0.35" />
                      </g>
                    )}
                  </svg>

                  <div className="absolute bottom-3 left-4 right-4">
                    <div className="text-[11px] font-medium text-zinc-300 flex items-center gap-1.5">
                      <span className="text-[#C6F135] font-semibold">{activeSportDisplay}</span>
                      <span aria-hidden="true">·</span>
                      <span>{activePreset.surface}</span>
                    </div>
                    <h2 className="font-display text-lg font-bold text-zinc-50 leading-snug mt-0.5">
                      {sourceType === 'simulator' ? activePreset.name : 'Live Outdoor GPS Track'}
                    </h2>
                  </div>
                </div>

                {/* Elevation Profile + Quick Sport Circuit Switcher */}
                <div className="p-4 flex flex-col justify-between gap-3.5 flex-1">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400">
                      <span>Course Elevation Profile</span>
                      <span className="font-mono tabular-nums text-zinc-300">
                        +{activePreset.elevPerKm} m/km ·{' '}
                        {formatTargetPace(activePreset.sport, activePreset.speedKmh)}
                      </span>
                    </div>
                    <ElevationSparkline
                      values={activePreset.elevationProfile}
                      progress={simProgress}
                    />
                    <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                      {activePreset.cadenceLabel}
                    </div>
                  </div>

                  {sourceType === 'simulator' && (
                    <div className="pt-2.5 border-t border-white/[0.07] space-y-1.5">
                      <div className="text-[11px] text-zinc-500">Select Sport Circuit</div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {Object.entries(SIMULATED_PRESETS).map(([k, preset]) => {
                          const selected = presetKey === k;
                          return (
                            <button
                              key={k}
                              type="button"
                              disabled={status === 'running'}
                              onClick={() => handleSelectPreset(k)}
                              className={`flex flex-col items-start gap-1 px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                                selected
                                  ? 'border-[#C6F135]/60 bg-[#C6F135]/10 text-zinc-50'
                                  : 'border-white/[0.08] bg-[#09090B]/60 text-zinc-400 hover:text-zinc-200 hover:border-white/20'
                              }`}
                            >
                              {preset.sport === 'Cycling' ? (
                                <Bike
                                  className={`w-3.5 h-3.5 ${
                                    selected ? 'text-[#C6F135]' : 'text-zinc-500'
                                  }`}
                                />
                              ) : k === 'hillClimb' ? (
                                <Mountain
                                  className={`w-3.5 h-3.5 ${
                                    selected ? 'text-[#C6F135]' : 'text-zinc-500'
                                  }`}
                                />
                              ) : (
                                <Footprints
                                  className={`w-3.5 h-3.5 ${
                                    selected ? 'text-[#C6F135]' : 'text-zinc-500'
                                  }`}
                                />
                              )}
                              <span className="text-[11px] font-semibold leading-tight whitespace-nowrap">
                                {preset.shortLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Live Telemetry Strip & Recorder Controls */}
            <div className="studio-card rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <div className="text-xs text-zinc-500">Elapsed Time</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-50 mt-0.5">
                    {formatTimer(elapsedSec)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Distance</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-[#C6F135] mt-0.5">
                    {distanceKm.toFixed(2)}{' '}
                    <span className="text-sm font-normal text-zinc-400">km</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">
                    {sport === 'Cycling' ? 'Speed' : 'Pace'}
                  </div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-50 mt-0.5">
                    {livePaceDisplay}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Elevation · Est. Cal</div>
                  <div className="font-mono tabular-nums text-2xl font-semibold text-zinc-50 mt-0.5">
                    {elevationM}m
                    <span className="text-xs font-normal text-zinc-400 ml-1.5">
                      · {estimatedCalories} kcal
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
                <div className="flex flex-wrap items-center gap-2.5">
                  {status !== 'running' ? (
                    <button
                      type="button"
                      onClick={startTracking}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-transform active:scale-[0.98] cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-4 h-4 fill-current" />
                      {status === 'paused' ? 'Resume Tracking' : 'Start Activity'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={pauseTracking}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-zinc-100 bg-white/10 hover:bg-white/15 border border-white/10 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Pause className="w-4 h-4" />
                      Pause
                    </button>
                  )}

                  {(status === 'running' || status === 'paused') && (
                    <button
                      type="button"
                      onClick={finishTracking}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-zinc-100 bg-zinc-800 hover:bg-zinc-700 border border-white/10 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Finish Session
                    </button>
                  )}

                  {status !== 'idle' && (
                    <button
                      type="button"
                      onClick={resetTracking}
                      className="inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium text-zinc-400 hover:text-zinc-100 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-4 h-4" />
                      Discard
                    </button>
                  )}
                </div>

                {sourceType === 'simulator' && (
                  <div className="flex items-center gap-2.5 text-xs text-zinc-400 font-mono tabular-nums">
                    <span>Loop {Math.round(simProgress * 100)}%</span>
                    <div className="w-24 h-1.5 bg-white/[0.08] rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#C6F135] rounded-full transition-all duration-300"
                        style={{ width: `${Math.round(simProgress * 100)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right 4-Column Save Session Form */}
          <form onSubmit={handleSave} className="lg:col-span-4 studio-card rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-50">Save Recorded Workout</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {status === 'finished'
                  ? 'Session stopped — review details and save to your training log.'
                  : 'Start and finish a session on the left, then save your route here.'}
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Workout Title</label>
              <input
                type="text"
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Morning Tempo Run"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Sport</label>
                <select
                  value={sport}
                  onChange={(e) => setSport(e.target.value as SportType)}
                  className={inputCls}
                >
                  {SPORTS_LIST.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Avg HR (bpm)</label>
                <input
                  type="number"
                  min={0}
                  max={230}
                  value={avgHeartRate}
                  onChange={(e) => setAvgHeartRate(e.target.value)}
                  className={`${inputCls} font-mono tabular-nums`}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-400">
                <label>Perceived Effort (RPE)</label>
                <span className="font-mono tabular-nums font-semibold text-[#C6F135]">
                  {perceivedEffort} / 10
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={perceivedEffort}
                onChange={(e) => setPerceivedEffort(Number(e.target.value))}
                className="w-full accent-[#C6F135]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Session Notes</label>
              <textarea
                rows={3}
                maxLength={600}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="How did pacing, breathing, or legs feel?"
                className={inputCls}
              />
            </div>

            <button
              type="submit"
              disabled={saving || elapsedSec < 3}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-40"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving Route…' : 'Save Activity'}
            </button>
          </form>
        </div>
      ) : (
        <form onSubmit={handleSave} className="studio-card rounded-2xl p-6 max-w-3xl space-y-5">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-50">Log Manual Session</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Record treadmill runs, gym strength workouts, swimming, or field sport matches.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Title</label>
              <input
                type="text"
                required
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Track 8x400m Intervals"
                className={inputCls}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Sport</label>
              <select
                value={sport}
                onChange={(e) => setSport(e.target.value as SportType)}
                className={inputCls}
              >
                {SPORTS_LIST.map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Date</label>
              <input
                type="date"
                value={dateISO}
                onChange={(e) => setDateISO(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">
                Distance (km — 0 for Strength)
              </label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={400}
                value={manualDistance}
                onChange={(e) => setManualDistance(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Duration (minutes)</label>
              <input
                type="number"
                min={1}
                max={1440}
                value={manualDurationMin}
                onChange={(e) => setManualDurationMin(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Elevation Gain (m)</label>
              <input
                type="number"
                min={0}
                max={10000}
                value={manualElevation}
                onChange={(e) => setManualElevation(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-zinc-400">Average Heart Rate (bpm)</label>
              <input
                type="number"
                min={0}
                max={230}
                value={avgHeartRate}
                onChange={(e) => setAvgHeartRate(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-medium text-zinc-400">
                <label>Perceived Effort (RPE)</label>
                <span className="font-mono tabular-nums font-semibold text-[#C6F135]">
                  {perceivedEffort}/10
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={perceivedEffort}
                onChange={(e) => setPerceivedEffort(Number(e.target.value))}
                className="w-full accent-[#C6F135] mt-2"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-400">Workout Notes</label>
            <textarea
              rows={3}
              maxLength={600}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Splits, drills completed, terrain, or how your body responded..."
              className={inputCls}
            />
          </div>

          <div className="flex items-center justify-between pt-2">
            <span className="text-xs text-zinc-400 font-mono tabular-nums">
              Estimated expenditure: ~{estimatedCalories} kcal
            </span>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-[#09090B] bg-[#C6F135] hover:bg-[#B4E022] rounded-xl transition-colors cursor-pointer disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Saving…' : 'Save Workout'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
