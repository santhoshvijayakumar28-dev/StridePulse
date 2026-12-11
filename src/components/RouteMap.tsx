import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { Hand, Lock, Minus, Plus } from 'lucide-react';
import type { RoutePoint } from '../types';

interface RouteMapProps {
  points: RoutePoint[];
  heightClass?: string;
  interactive?: boolean;
  liveTracking?: boolean;
  centerFallback?: RoutePoint;
}

const DEFAULT_CENTER: RoutePoint = { lat: 37.7955, lng: -122.3937 };

interface PolylineHandle {
  setPath: (path: RoutePoint[]) => void;
  setMap: (map: unknown) => void;
}

function PolylineOverlay({
  points,
  pointsKey,
  fitBounds,
}: {
  points: RoutePoint[];
  pointsKey: string;
  fitBounds: boolean;
}) {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const coreLib = useMapsLibrary('core');
  const polylineRef = useRef<PolylineHandle | null>(null);

  useEffect(() => {
    if (!map || !mapsLib) return;

    if (!polylineRef.current) {
      polylineRef.current = new mapsLib.Polyline({
        path: points,
        geodesic: true,
        strokeColor: '#C6F135',
        strokeOpacity: 1,
        strokeWeight: 4,
        map,
      });
    } else {
      polylineRef.current.setPath(points);
      polylineRef.current.setMap(map);
    }

    if (fitBounds && coreLib && points.length >= 2) {
      const bounds = new coreLib.LatLngBounds();
      for (const pt of points) {
        bounds.extend(pt);
      }
      map.fitBounds(bounds, 28);
    } else if (points.length === 1) {
      map.panTo(points[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, mapsLib, coreLib, pointsKey, fitBounds]);

  useEffect(() => {
    return () => {
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
    };
  }, []);

  return null;
}

function MapToolbar({
  panUnlocked,
  onTogglePan,
}: {
  panUnlocked: boolean;
  onTogglePan: () => void;
}) {
  const map = useMap();

  const adjustZoom = (delta: number) => {
    if (!map) return;
    const current = map.getZoom() ?? 13;
    map.setZoom(Math.max(3, Math.min(20, current + delta)));
  };

  return (
    <div className="absolute bottom-2.5 right-2.5 z-10 flex items-center gap-1.5 pointer-events-auto">
      <button
        type="button"
        onClick={onTogglePan}
        title={panUnlocked ? 'Lock map so page scroll stays smooth' : 'Unlock map to drag and pan'}
        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap ${
          panUnlocked
            ? 'bg-[#C6F135] text-[#09090B] border-[#C6F135]'
            : 'bg-[#09090B]/85 text-zinc-200 border-white/15 hover:border-white/30'
        }`}
      >
        {panUnlocked ? <Hand className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
        {panUnlocked ? 'Pan On' : 'Pan'}
      </button>

      <div className="flex items-center bg-[#09090B]/85 border border-white/15 rounded-lg overflow-hidden backdrop-blur-md">
        <button
          type="button"
          onClick={() => adjustZoom(1)}
          aria-label="Zoom in map"
          title="Zoom in"
          className="p-1.5 text-zinc-200 hover:text-[#C6F135] hover:bg-white/10 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-white/15" />
        <button
          type="button"
          onClick={() => adjustZoom(-1)}
          aria-label="Zoom out map"
          title="Zoom out"
          className="p-1.5 text-zinc-200 hover:text-[#C6F135] hover:bg-white/10 transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function SvgRouteFallback({ points, heightClass }: { points: RoutePoint[]; heightClass: string }) {
  const svgPath = useMemo(() => {
    if (points.length < 2) return '';
    const lats = points.map((p) => p.lat);
    const lngs = points.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = maxLat - minLat || 0.001;
    const lngSpan = maxLng - minLng || 0.001;

    return points
      .map((p, i) => {
        const x = 24 + ((p.lng - minLng) / lngSpan) * 272;
        const y = 136 - ((p.lat - minLat) / latSpan) * 112;
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [points]);

  return (
    <div
      className={`w-full ${heightClass} bg-[#0E0F13] border border-white/[0.08] rounded-xl flex items-center justify-center relative overflow-hidden`}
    >
      {points.length >= 2 ? (
        <svg viewBox="0 0 320 160" className="w-full h-full">
          <path
            d={svgPath}
            fill="none"
            stroke="#C6F135"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <span className="text-xs text-zinc-500">Indoor session — no GPS route recorded</span>
      )}
    </div>
  );
}

export function RouteMap({
  points,
  heightClass = 'h-48',
  interactive = true,
  liveTracking = false,
  centerFallback = DEFAULT_CENTER,
}: RouteMapProps) {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
  const [panUnlocked, setPanUnlocked] = useState(false);

  const pointsKey = useMemo(
    () =>
      `${points.length}:${points[0]?.lat ?? ''},${points[0]?.lng ?? ''}:${points[points.length - 1]?.lat ?? ''},${points[points.length - 1]?.lng ?? ''}`,
    [points]
  );

  const initialCenter = useMemo(() => {
    if (points.length === 0) return centerFallback;
    return points[points.length - 1];
  }, [points, centerFallback]);

  if (!apiKey) {
    return <SvgRouteFallback points={points} heightClass={heightClass} />;
  }

  const startPoint = points[0];
  const endPoint = points.length > 1 ? points[points.length - 1] : null;
  const canDragMap = interactive && panUnlocked;

  return (
    <div
      className={`w-full ${heightClass} rounded-xl overflow-hidden border border-white/[0.09] bg-[#0E0F13] relative`}
    >
      <div className={`w-full h-full ${canDragMap ? '' : 'pointer-events-none'}`}>
        <GoogleMap
          mapId="DEMO_MAP_ID"
          colorScheme="DARK"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={initialCenter}
          defaultZoom={liveTracking ? 15 : 13}
          gestureHandling={canDragMap ? 'cooperative' : 'none'}
          disableDefaultUI={true}
          zoomControl={false}
          streetViewControl={false}
          mapTypeControl={false}
          fullscreenControl={false}
          style={{ width: '100%', height: '100%' }}
        >
          <PolylineOverlay points={points} pointsKey={pointsKey} fitBounds={!liveTracking} />
          {startPoint && (
            <AdvancedMarker position={startPoint} title="Start">
              <div className="w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#09090B] shadow-md" />
            </AdvancedMarker>
          )}
          {endPoint && (
            <AdvancedMarker position={endPoint} title={liveTracking ? 'Current Position' : 'Finish'}>
              <div className="w-3.5 h-3.5 rounded-full bg-[#C6F135] border-2 border-[#09090B] shadow-lg" />
            </AdvancedMarker>
          )}
          {interactive && (
            <MapToolbar
              panUnlocked={panUnlocked}
              onTogglePan={() => setPanUnlocked((prev) => !prev)}
            />
          )}
        </GoogleMap>
      </div>
    </div>
  );
}
