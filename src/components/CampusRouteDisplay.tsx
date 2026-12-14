import {useEffect, useMemo, useRef} from 'react';
import {AdvancedMarker, useMap, useMapsLibrary} from '@vis.gl/react-google-maps';
import {
  getCompassBearing,
  haversineMeters,
} from '../types/emergency';
import type {DispatchOriginId, LatLngPoint} from '../types/emergency';
import {computeInternalCampusRoute} from '../utils/campusRouting';
import type {
  CampusWaypoint,
  RouteStepInstruction,
} from '../utils/campusRouting';

export type {RouteStepInstruction};

export interface RouteSummary {
  distanceMeters: number;
  durationMillis: number;
  path: LatLngPoint[];
  waypoints: CampusWaypoint[];
  steps: RouteStepInstruction[];
  isInternalCampusRoute: boolean;
}

interface CampusRouteDisplayProps {
  campusCenter: LatLngPoint | null;
  originBaseId: DispatchOriginId;
  origin: LatLngPoint | null;
  destination: LatLngPoint | null;
  premiseId?: string;
  originName?: string;
  destinationName?: string;
  floorRoom?: string;
  travelMode: 'DRIVING' | 'WALKING';
  responderLocation?: LatLngPoint | null;
  routeProgressPct?: number;
  showWaypoints?: boolean;
  onRouteSummary?: (summary: RouteSummary | null, error: string | null) => void;
}

type ComputeRoutesPromise = ReturnType<
  typeof google.maps.routes.Route.computeRoutes
>;

function serializePoint(pt: LatLngPoint | null): string {
  if (!pt) return '';
  return `${pt.lat.toFixed(6)},${pt.lng.toFixed(6)}`;
}

function toLatLngPoint(
  val: google.maps.LatLng | google.maps.LatLngLiteral
): LatLngPoint {
  if (typeof (val as google.maps.LatLng).lat === 'function') {
    const ll = val as google.maps.LatLng;
    return {lat: ll.lat(), lng: ll.lng()};
  }
  const lit = val as google.maps.LatLngLiteral;
  return {lat: lit.lat, lng: lit.lng};
}

function slicePathToProgress(
  path: LatLngPoint[],
  progressPct: number,
  responderLocation?: LatLngPoint | null
): LatLngPoint[] {
  if (!path || path.length === 0) return [];
  const clamped = Math.max(0, Math.min(100, progressPct));
  const maxIndex = Math.max(
    1,
    Math.floor(((path.length - 1) * clamped) / 100)
  );
  const sliced = path.slice(0, maxIndex + 1);
  if (responderLocation) {
    sliced.push(responderLocation);
  }
  return sliced;
}

export function CampusRouteDisplay({
  campusCenter,
  originBaseId,
  origin,
  destination,
  premiseId,
  originName = 'Dispatch Base',
  destinationName = 'Emergency Location',
  floorRoom = '',
  travelMode,
  responderLocation,
  routeProgressPct = 0,
  showWaypoints = true,
  onRouteSummary,
}: CampusRouteDisplayProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');

  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const progressPolylineRef = useRef<google.maps.Polyline | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ComputeRoutesPromise;
  } | null>(null);
  const activePathRef = useRef<LatLngPoint[]>([]);

  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const originNameRef = useRef(originName);
  const destinationNameRef = useRef(destinationName);
  const onRouteSummaryRef = useRef(onRouteSummary);

  useEffect(() => {
    originRef.current = origin;
    destinationRef.current = destination;
    originNameRef.current = originName;
    destinationNameRef.current = destinationName;
    onRouteSummaryRef.current = onRouteSummary;
  });

  const campusKey = serializePoint(campusCenter);
  const originKey = serializePoint(origin);
  const destinationKey = serializePoint(destination);
  const responderKey = serializePoint(responderLocation ?? null);

  const isInsideCampus = useMemo(() => {
    if (!campusCenter || !destination) return false;
    return haversineMeters(campusCenter, destination) <= 450;
  }, [campusKey, destinationKey]);

  const internalRoute = useMemo(() => {
    if (!isInsideCampus || !campusCenter || !destination) return null;
    return computeInternalCampusRoute({
      campusCenter,
      originBaseId,
      destination,
      premiseId,
      premiseName: destinationName,
      floorRoom,
      travelMode,
    });
  }, [
    isInsideCampus,
    campusKey,
    originBaseId,
    destinationKey,
    premiseId,
    destinationName,
    floorRoom,
    travelMode,
  ]);

  useEffect(() => {
    // Cleanup previous polylines
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    if (!originKey || !destinationKey || !map) {
      activePathRef.current = [];
      onRouteSummaryRef.current?.(null, null);
      return;
    }

    // 1. Inside GIST campus: draw exact internal campus driveway/walkway route with directional arrows
    if (internalRoute) {
      activePathRef.current = internalRoute.path;

      const campusPoly = new google.maps.Polyline({
        path: internalRoute.path,
        strokeColor: '#dc2626',
        strokeOpacity: 0.92,
        strokeWeight: 5,
        icons: [
          {
            icon: {
              path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
              scale: 3.2,
              strokeColor: '#ffffff',
              fillColor: '#dc2626',
              fillOpacity: 1,
              strokeWeight: 1.2,
            },
            offset: '24px',
            repeat: '52px',
          },
        ],
        zIndex: 5,
        map,
      });

      polylinesRef.current = [campusPoly];

      const bounds = new google.maps.LatLngBounds();
      internalRoute.path.forEach((pt) => bounds.extend(pt));
      map.fitBounds(bounds, 75);

      onRouteSummaryRef.current?.(
        {
          distanceMeters: internalRoute.distanceMeters,
          durationMillis: internalRoute.durationMillis,
          path: internalRoute.path,
          waypoints: internalRoute.waypoints,
          steps: internalRoute.steps,
          isInternalCampusRoute: true,
        },
        null
      );
      return;
    }

    // 2. Off-campus destination: compute via Google Maps Routes API
    if (!routesLib) return;

    const requestKey = `${originKey}->${destinationKey}:${travelMode}`;
    let cancelled = false;
    const reusesInFlight = inFlightRef.current?.key === requestKey;
    let activePromise: ComputeRoutesPromise;

    if (reusesInFlight && inFlightRef.current) {
      activePromise = inFlightRef.current.promise;
    } else {
      const currentOrigin = originRef.current!;
      const currentDest = destinationRef.current!;
      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: {lat: currentOrigin.lat, lng: currentOrigin.lng},
        destination: {lat: currentDest.lat, lng: currentDest.lng},
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
      };
      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = {key: requestKey, promise: activePromise};
    }

    activePromise
      .then(({routes}) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const currentOrigin = originRef.current!;
        const currentDest = destinationRef.current!;

        if (!routes || routes.length === 0) {
          const directDist = haversineMeters(currentOrigin, currentDest);
          const bearing = getCompassBearing(currentOrigin, currentDest);
          const directPath = [currentOrigin, currentDest];
          activePathRef.current = directPath;
          const fallbackPoly = new google.maps.Polyline({
            path: directPath,
            strokeColor: '#dc2626',
            strokeOpacity: 0.9,
            strokeWeight: 5,
            map,
          });
          polylinesRef.current = [fallbackPoly];
          onRouteSummaryRef.current?.(
            {
              distanceMeters: directDist,
              durationMillis: Math.max(60000, Math.round((directDist / 1.4) * 1000)),
              path: directPath,
              waypoints: [],
              steps: [
                {
                  instruction: `Proceed ${bearing} from ${originNameRef.current} toward ${destinationNameRef.current}.`,
                  distanceMeters: directDist,
                  distanceText: `${directDist} m`,
                  waypointIndex: 0,
                  waypoint: currentDest,
                },
              ],
              isInternalCampusRoute: false,
            },
            null
          );
          return;
        }

        const primaryRoute = routes[0];
        const rawPath = (primaryRoute.path ?? []).map(toLatLngPoint);
        activePathRef.current =
          rawPath.length > 0 ? rawPath : [currentOrigin, currentDest];

        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#dc2626',
            strokeOpacity: 0.9,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 65);
        }

        const legSteps: RouteStepInstruction[] = [];
        for (const leg of primaryRoute.legs ?? []) {
          for (const step of leg.steps ?? []) {
            const dist = step.distanceMeters ?? 0;
            const text = step.instructions?.trim();
            if (text) {
              legSteps.push({
                instruction: text,
                distanceMeters: dist,
                distanceText:
                  step.localizedValues?.distance ??
                  (dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`),
                waypointIndex: legSteps.length,
              });
            }
          }
        }

        onRouteSummaryRef.current?.(
          {
            distanceMeters: primaryRoute.distanceMeters ?? 0,
            durationMillis: primaryRoute.durationMillis ?? 60000,
            path: activePathRef.current,
            waypoints: [],
            steps: legSteps,
            isInternalCampusRoute: false,
          },
          null
        );
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        const msg =
          err instanceof Error ? err.message : 'Unable to calculate route.';
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onRouteSummaryRef.current?.(null, msg);
      });

    return () => {
      cancelled = true;
    };
  }, [
    routesLib,
    map,
    internalRoute,
    originKey,
    destinationKey,
    travelMode,
  ]);

  // Draw completed emerald progress trail along the campus route up to responderLocation
  useEffect(() => {
    if (progressPolylineRef.current) {
      progressPolylineRef.current.setMap(null);
      progressPolylineRef.current = null;
    }
    if (!map || !origin || !responderLocation) return;

    const trailPath =
      activePathRef.current.length > 2 && routeProgressPct > 0
        ? slicePathToProgress(
            activePathRef.current,
            routeProgressPct,
            responderLocation
          )
        : [origin, responderLocation];

    progressPolylineRef.current = new google.maps.Polyline({
      path: trailPath,
      strokeColor: '#16a34a',
      strokeOpacity: 0.95,
      strokeWeight: 6,
      zIndex: 10,
      map,
    });

    return () => {
      if (progressPolylineRef.current) {
        progressPolylineRef.current.setMap(null);
        progressPolylineRef.current = null;
      }
    };
  }, [map, originKey, responderKey, routeProgressPct]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      if (progressPolylineRef.current) {
        progressPolylineRef.current.setMap(null);
        progressPolylineRef.current = null;
      }
    };
  }, []);

  // Render numbered turn/junction markers along internal campus path
  if (!showWaypoints || !internalRoute || internalRoute.waypoints.length <= 2) {
    return null;
  }

  // Intermediate turn waypoints (skip origin index 0 and final destination if close)
  const intermediateWaypoints = internalRoute.waypoints.slice(1, -1);

  return (
    <>
      {intermediateWaypoints.map((wp, idx) => (
        <AdvancedMarker
          key={`${wp.id}-${idx}`}
          position={wp.point}
          title={`Step ${idx + 1}: ${wp.label}`}
        >
          <div className="w-6 h-6 rounded-full bg-slate-900 text-white border-2 border-white shadow-md flex items-center justify-center text-[11px] font-mono font-bold">
            {idx + 1}
          </div>
        </AdvancedMarker>
      ))}
    </>
  );
}
