import type React from 'react';
import {useMemo} from 'react';
import {
  CAMPUS_PREMISES,
  offsetLatLngByMeters,
} from '../types/emergency';
import type {LatLngPoint} from '../types/emergency';
import type {CampusWaypoint} from '../utils/campusRouting';

interface CampusFallbackMapProps {
  campusCenter: LatLngPoint;
  selectedPremiseId?: string;
  targetLocation?: LatLngPoint | null;
  dispatchOrigin?: LatLngPoint | null;
  dispatchOriginLabel?: string;
  responderLocation?: LatLngPoint | null;
  responderLabel?: string;
  routePath?: LatLngPoint[];
  routeProgressPct?: number;
  waypoints?: CampusWaypoint[];
  interactive?: boolean;
  onSelectPremise?: (premiseId: string) => void;
  onSelectLocation?: (location: LatLngPoint) => void;
}

const SVG_WIDTH = 760;
const SVG_HEIGHT = 560;
const CENTER_X = 380;
const CENTER_Y = 300;
const PIXELS_PER_METER = 2.15;

function metersToSvg(northMeters: number, eastMeters: number) {
  return {
    x: Number((CENTER_X + eastMeters * PIXELS_PER_METER).toFixed(1)),
    y: Number((CENTER_Y - northMeters * PIXELS_PER_METER).toFixed(1)),
  };
}

function latLngToMeters(origin: LatLngPoint, point: LatLngPoint) {
  const earthRadius = 6378137;
  const dLat = ((point.lat - origin.lat) * Math.PI) / 180;
  const dLng = ((point.lng - origin.lng) * Math.PI) / 180;
  const northMeters = dLat * earthRadius;
  const eastMeters =
    dLng * earthRadius * Math.cos((origin.lat * Math.PI) / 180);
  return {northMeters, eastMeters};
}

function latLngToSvg(origin: LatLngPoint, point: LatLngPoint) {
  const {northMeters, eastMeters} = latLngToMeters(origin, point);
  const pos = metersToSvg(northMeters, eastMeters);
  return {
    x: Math.max(24, Math.min(SVG_WIDTH - 24, pos.x)),
    y: Math.max(24, Math.min(SVG_HEIGHT - 24, pos.y)),
  };
}

const ROAD_SEGMENTS: Array<[number, number, number, number, boolean]> = [
  // [north1, east1, north2, east2, isDriveway]
  [-95, -40, -32, -12, true], // Main gate to roundabout
  [-32, -12, 0, 0, true], // Roundabout to medical dispensary
  [-32, -12, 52, 78, true], // Roundabout to east driveway
  [-32, -12, -38, 74, true], // Roundabout to workshops
  [-32, -12, -62, -82, true], // Roundabout to sports ground
  [0, 0, 52, 78, true], // Dispensary to east driveway
  [52, 78, 82, 42, true], // East driveway to hostel junction
  [82, 42, 105, 85, true], // Hostel junction to boys hostel
  [82, 42, 98, -88, true], // Hostel junction to girls hostel
  [24, -65, 98, -88, true], // Library to girls hostel west road
  [0, 0, 22, 8, false], // Dispensary foyer to courtyard
  [22, 8, 48, -25, false], // Courtyard to Sarabhai block
  [22, 8, 32, 68, false], // Courtyard to Nayudamma block
  [22, 8, 24, -65, false], // Courtyard to Library
  [32, 68, 52, 78, false], // Nayudamma East exit to service road
  [48, -25, 82, 42, false], // Sarabhai north walkway to hostel junction
];

const BUILDING_BOXES: Record<
  string,
  {w: number; h: number; shortLabel: string; subLabel: string}
> = {
  'medical-bay': {
    w: 96,
    h: 42,
    shortLabel: 'Admin & Medical',
    subLabel: 'Dispensary Base',
  },
  'main-gate': {
    w: 92,
    h: 34,
    shortLabel: 'Main Gate',
    subLabel: 'Ambulance Bay',
  },
  'academic-block': {
    w: 94,
    h: 46,
    shortLabel: 'Sarabhai Block',
    subLabel: 'Academic Wing',
  },
  'labs-block': {
    w: 98,
    h: 46,
    shortLabel: 'Nayudamma Block',
    subLabel: 'Engg Labs',
  },
  workshop: {
    w: 96,
    h: 42,
    shortLabel: 'Workshops',
    subLabel: 'Mech & Civil',
  },
  'library-seminar': {
    w: 92,
    h: 42,
    shortLabel: 'Central Library',
    subLabel: '& Auditorium',
  },
  'boys-hostel': {
    w: 100,
    h: 44,
    shortLabel: 'Boys Hostel',
    subLabel: 'Residential',
  },
  'girls-hostel': {
    w: 100,
    h: 44,
    shortLabel: 'Girls Hostel',
    subLabel: 'Residential',
  },
  'sports-canteen': {
    w: 106,
    h: 46,
    shortLabel: 'Sports & Canteen',
    subLabel: 'South-West',
  },
};

export function CampusFallbackMap({
  campusCenter,
  selectedPremiseId,
  targetLocation,
  dispatchOrigin,
  dispatchOriginLabel = 'Medical Base',
  responderLocation,
  responderLabel = 'Responder',
  routePath,
  routeProgressPct = 0,
  waypoints = [],
  interactive = false,
  onSelectPremise,
  onSelectLocation,
}: CampusFallbackMapProps) {
  const handleSvgClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (!interactive || !onSelectLocation) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const viewX = ((event.clientX - rect.left) / rect.width) * SVG_WIDTH;
    const viewY = ((event.clientY - rect.top) / rect.height) * SVG_HEIGHT;
    const eastMeters = (viewX - CENTER_X) / PIXELS_PER_METER;
    const northMeters = (CENTER_Y - viewY) / PIXELS_PER_METER;
    const point = offsetLatLngByMeters(campusCenter, northMeters, eastMeters);
    onSelectLocation(point);
  };

  const targetSvg = useMemo(() => {
    if (!targetLocation) return null;
    return latLngToSvg(campusCenter, targetLocation);
  }, [campusCenter, targetLocation]);

  const originSvg = useMemo(() => {
    if (!dispatchOrigin) return null;
    return latLngToSvg(campusCenter, dispatchOrigin);
  }, [campusCenter, dispatchOrigin]);

  const responderSvg = useMemo(() => {
    if (!responderLocation) return null;
    return latLngToSvg(campusCenter, responderLocation);
  }, [campusCenter, responderLocation]);

  const routeSvgPoints = useMemo(() => {
    if (!routePath || routePath.length === 0) return [];
    return routePath.map((pt) => latLngToSvg(campusCenter, pt));
  }, [campusCenter, routePath]);

  const completedSvgPoints = useMemo(() => {
    if (routeSvgPoints.length < 2 || routeProgressPct <= 0) return [];
    const maxIdx = Math.max(
      1,
      Math.floor(((routeSvgPoints.length - 1) * routeProgressPct) / 100)
    );
    const slice = routeSvgPoints.slice(0, maxIdx + 1);
    if (responderSvg) {
      slice.push(responderSvg);
    }
    return slice;
  }, [routeSvgPoints, routeProgressPct, responderSvg]);

  const roundaboutSvg = metersToSvg(-32, -12);
  const courtyardSvg = metersToSvg(34, 18);

  return (
    <div className="relative w-full h-full bg-[#eef2ed] select-none overflow-hidden">
      <svg
        viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
        preserveAspectRatio="xMidYMid meet"
        onClick={handleSvgClick}
        className={`w-full h-full ${interactive ? 'cursor-crosshair' : 'cursor-default'}`}
        role="img"
        aria-label="Interactive Geethanjali Institute of Science and Technology campus navigation map"
      >
        <defs>
          <pattern
            id="gist-grid"
            width="38"
            height="38"
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 38 0 L 0 0 0 38"
              fill="none"
              stroke="#dbe3da"
              strokeWidth="0.8"
            />
          </pattern>
          <marker
            id="route-arrow"
            viewBox="0 0 10 10"
            refX="6"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#dc2626" />
          </marker>
        </defs>

        {/* Campus grounds background */}
        <rect width={SVG_WIDTH} height={SVG_HEIGHT} fill="url(#gist-grid)" />

        {/* Campus perimeter boundary */}
        <rect
          x="36"
          y="26"
          width={SVG_WIDTH - 72}
          height={SVG_HEIGHT - 52}
          rx="18"
          fill="#f6f8f5"
          fillOpacity="0.65"
          stroke="#cbd5e1"
          strokeWidth="1.5"
          strokeDasharray="6 4"
        />

        {/* Central Academic Courtyard Lawn */}
        <ellipse
          cx={courtyardSvg.x}
          cy={courtyardSvg.y}
          rx="58"
          ry="34"
          fill="#dcfce7"
          stroke="#86efac"
          strokeWidth="1.5"
        />
        <text
          x={courtyardSvg.x}
          y={courtyardSvg.y + 3}
          textAnchor="middle"
          className="fill-emerald-900 font-semibold"
          style={{fontSize: '9.5px'}}
        >
          Academic Lawn
        </text>

        {/* Campus Ambulance Roads & Walkways */}
        {ROAD_SEGMENTS.map(([n1, e1, n2, e2, isDriveway], idx) => {
          const p1 = metersToSvg(n1, e1);
          const p2 = metersToSvg(n2, e2);
          return (
            <g key={idx}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isDriveway ? '#cbd5e1' : '#e2e8f0'}
                strokeWidth={isDriveway ? 12 : 7}
                strokeLinecap="round"
              />
              {isDriveway ? (
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#94a3b8"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
              ) : null}
            </g>
          );
        })}

        {/* Front Entrance Roundabout */}
        <circle
          cx={roundaboutSvg.x}
          cy={roundaboutSvg.y}
          r="15"
          fill="#dcfce7"
          stroke="#64748b"
          strokeWidth="4"
        />

        {/* Campus Buildings / Premises */}
        {CAMPUS_PREMISES.map((premise) => {
          const pos = metersToSvg(premise.northMeters, premise.eastMeters);
          const box = BUILDING_BOXES[premise.id] ?? {
            w: 90,
            h: 40,
            shortLabel: premise.name,
            subLabel: premise.zone,
          };
          const isSelected = selectedPremiseId === premise.id;
          const isMedical = Boolean(premise.isMedicalBase);

          return (
            <g
              key={premise.id}
              onClick={(e) => {
                if (onSelectPremise) {
                  e.stopPropagation();
                  onSelectPremise(premise.id);
                }
              }}
              className={onSelectPremise ? 'cursor-pointer' : 'cursor-default'}
            >
              <rect
                x={pos.x - box.w / 2}
                y={pos.y - box.h / 2}
                width={box.w}
                height={box.h}
                rx="6"
                fill={
                  isSelected
                    ? '#fef2f2'
                    : isMedical
                      ? '#f0fdfa'
                      : '#ffffff'
                }
                stroke={
                  isSelected
                    ? '#dc2626'
                    : isMedical
                      ? '#0f766e'
                      : '#64748b'
                }
                strokeWidth={isSelected ? 2.4 : 1.5}
              />
              <text
                x={pos.x}
                y={pos.y - 3}
                textAnchor="middle"
                className="font-bold fill-slate-900"
                style={{fontSize: '10.5px'}}
              >
                {box.shortLabel}
              </text>
              <text
                x={pos.x}
                y={pos.y + 10}
                textAnchor="middle"
                className="fill-slate-500"
                style={{fontSize: '8.5px'}}
              >
                {box.subLabel}
              </text>
            </g>
          );
        })}

        {/* Planned Route Polyline */}
        {routeSvgPoints.length > 1 ? (
          <polyline
            fill="none"
            stroke="#dc2626"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
            markerMid="url(#route-arrow)"
            points={routeSvgPoints.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null}

        {/* Completed Progress Trail */}
        {completedSvgPoints.length > 1 ? (
          <polyline
            fill="none"
            stroke="#16a34a"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={completedSvgPoints.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        ) : null}

        {/* Waypoint Badges */}
        {waypoints.length > 2
          ? waypoints.slice(1, -1).map((wp, idx) => {
              const p = latLngToSvg(campusCenter, wp.point);
              return (
                <g key={`${wp.id}-${idx}`}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r="9.5"
                    fill="#0f172a"
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                  <text
                    x={p.x}
                    y={p.y + 3.5}
                    textAnchor="middle"
                    className="fill-white font-mono font-bold"
                    style={{fontSize: '9px'}}
                  >
                    {idx + 1}
                  </text>
                </g>
              );
            })
          : null}

        {/* Dispatch Origin Pin (Teal) */}
        {originSvg ? (
          <g>
            <circle
              cx={originSvg.x}
              cy={originSvg.y}
              r="8"
              fill="#0f766e"
              stroke="#ffffff"
              strokeWidth="2.2"
            />
            <rect
              x={originSvg.x - 42}
              y={originSvg.y + 12}
              width="84"
              height="16"
              rx="4"
              fill="#0f766e"
            />
            <text
              x={originSvg.x}
              y={originSvg.y + 23}
              textAnchor="middle"
              className="fill-white font-semibold"
              style={{fontSize: '8.5px'}}
            >
              {dispatchOriginLabel.slice(0, 16)}
            </text>
          </g>
        ) : null}

        {/* Target / Victim Emergency Pin (Red) */}
        {targetSvg ? (
          <g>
            <circle
              cx={targetSvg.x}
              cy={targetSvg.y}
              r="18"
              fill="#dc2626"
              fillOpacity="0.16"
            />
            <circle
              cx={targetSvg.x}
              cy={targetSvg.y}
              r="8.5"
              fill="#dc2626"
              stroke="#ffffff"
              strokeWidth="2.5"
            />
            <rect
              x={targetSvg.x - 38}
              y={targetSvg.y - 29}
              width="76"
              height="17"
              rx="4"
              fill="#dc2626"
            />
            <text
              x={targetSvg.x}
              y={targetSvg.y - 17}
              textAnchor="middle"
              className="fill-white font-bold"
              style={{fontSize: '9px'}}
            >
              Emergency Pin
            </text>
          </g>
        ) : null}

        {/* Live Responder Pin (Blue) */}
        {responderSvg ? (
          <g>
            <circle
              cx={responderSvg.x}
              cy={responderSvg.y}
              r="14"
              fill="#0284c7"
              fillOpacity="0.2"
            />
            <circle
              cx={responderSvg.x}
              cy={responderSvg.y}
              r="8"
              fill="#0284c7"
              stroke="#ffffff"
              strokeWidth="2.5"
            />
            <rect
              x={responderSvg.x - 40}
              y={responderSvg.y - 28}
              width="80"
              height="16"
              rx="4"
              fill="#0284c7"
            />
            <text
              x={responderSvg.x}
              y={responderSvg.y - 17}
              textAnchor="middle"
              className="fill-white font-bold"
              style={{fontSize: '8.5px'}}
            >
              {responderLabel.slice(0, 16)}
            </text>
          </g>
        ) : null}

        {/* Compass North Indicator */}
        <g transform="translate(708, 52)">
          <circle r="18" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.2" />
          <polygon points="0,-11 -4.5,3 0,0 4.5,3" fill="#dc2626" />
          <text
            x="0"
            y="12"
            textAnchor="middle"
            className="fill-slate-700 font-bold"
            style={{fontSize: '8.5px'}}
          >
            N
          </text>
        </g>

        {/* Scale bar (50m) */}
        <g transform="translate(52, 526)">
          <line
            x1="0"
            y1="0"
            x2={50 * PIXELS_PER_METER}
            y2="0"
            stroke="#334155"
            strokeWidth="2"
          />
          <line x1="0" y1="-4" x2="0" y2="4" stroke="#334155" strokeWidth="2" />
          <line
            x1={50 * PIXELS_PER_METER}
            y1="-4"
            x2={50 * PIXELS_PER_METER}
            y2="4"
            stroke="#334155"
            strokeWidth="2"
          />
          <text
            x={(50 * PIXELS_PER_METER) / 2}
            y="-6"
            textAnchor="middle"
            className="fill-slate-700 font-mono font-semibold"
            style={{fontSize: '9px'}}
          >
            50 m scale
          </text>
        </g>
      </svg>

      <div className="absolute top-3 left-3 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-lg px-3 py-1.5 text-[11px] text-slate-700 font-medium shadow-sm">
        GIST Internal Campus Navigation Map ·{' '}
        {interactive
          ? 'Tap any building or spot to set exact pin'
          : 'Live Dijkstra campus turn-by-turn tracking'}
      </div>
    </div>
  );
}
