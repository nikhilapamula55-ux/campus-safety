import {
  getCompassBearing,
  haversineMeters,
  offsetLatLngByMeters,
} from '../types/emergency';
import type {DispatchOriginId, LatLngPoint} from '../types/emergency';

export interface CampusWaypoint {
  id: string;
  label: string;
  point: LatLngPoint;
}

export interface RouteStepInstruction {
  instruction: string;
  distanceMeters: number;
  distanceText: string;
  waypointIndex: number;
  waypoint?: LatLngPoint;
  isIndoorStep?: boolean;
}

export interface CampusRouteResult {
  distanceMeters: number;
  durationMillis: number;
  path: LatLngPoint[];
  waypoints: CampusWaypoint[];
  steps: RouteStepInstruction[];
}

interface CampusGraphNode {
  id: string;
  label: string;
  northMeters: number;
  eastMeters: number;
}

interface CampusGraphEdge {
  from: string;
  to: string;
  ambulanceOk: boolean;
  forwardHint: string;
  reverseHint: string;
}

const CAMPUS_NODES: Record<string, CampusGraphNode> = {
  'main-gate': {
    id: 'main-gate',
    label: 'Main Gate & Ambulance Bay',
    northMeters: -95,
    eastMeters: -40,
  },
  roundabout: {
    id: 'roundabout',
    label: 'Front Entrance Roundabout',
    northMeters: -32,
    eastMeters: -12,
  },
  'medical-bay': {
    id: 'medical-bay',
    label: 'Admin Block & Medical Dispensary',
    northMeters: 0,
    eastMeters: 0,
  },
  'courtyard-south': {
    id: 'courtyard-south',
    label: 'Academic Courtyard Entrance',
    northMeters: 22,
    eastMeters: 8,
  },
  'academic-block': {
    id: 'academic-block',
    label: 'Sarabhai Block (Academic Wing)',
    northMeters: 48,
    eastMeters: -25,
  },
  'labs-block': {
    id: 'labs-block',
    label: 'Nayudamma Block & Labs',
    northMeters: 32,
    eastMeters: 68,
  },
  'east-driveway': {
    id: 'east-driveway',
    label: 'East Campus Service Road',
    northMeters: 52,
    eastMeters: 78,
  },
  'hostel-junction': {
    id: 'hostel-junction',
    label: 'Hostel Residential Junction',
    northMeters: 82,
    eastMeters: 42,
  },
  'boys-hostel': {
    id: 'boys-hostel',
    label: 'Boys Hostel Entrance',
    northMeters: 105,
    eastMeters: 85,
  },
  'girls-hostel': {
    id: 'girls-hostel',
    label: 'Girls Hostel Entrance',
    northMeters: 98,
    eastMeters: -88,
  },
  'library-seminar': {
    id: 'library-seminar',
    label: 'Central Library & Auditorium',
    northMeters: 24,
    eastMeters: -65,
  },
  workshop: {
    id: 'workshop',
    label: 'Mechanical & Civil Workshops',
    northMeters: -38,
    eastMeters: 74,
  },
  'sports-canteen': {
    id: 'sports-canteen',
    label: 'Sports Ground & Canteen',
    northMeters: -62,
    eastMeters: -82,
  },
};

const CAMPUS_EDGES: CampusGraphEdge[] = [
  {
    from: 'main-gate',
    to: 'roundabout',
    ambulanceOk: true,
    forwardHint:
      'Enter Main Gate and proceed straight to the Front Entrance Roundabout.',
    reverseHint:
      'Drive South from the Front Entrance Roundabout to the Main Gate Ambulance Bay.',
  },
  {
    from: 'roundabout',
    to: 'medical-bay',
    ambulanceOk: true,
    forwardHint:
      'Circle the palm lawn roundabout to the Admin Block & Medical Dispensary.',
    reverseHint:
      'Exit Admin Block & Medical Dispensary onto the Front Entrance Roundabout.',
  },
  {
    from: 'roundabout',
    to: 'east-driveway',
    ambulanceOk: true,
    forwardHint:
      'Turn right (North-East) around the roundabout onto the East Campus Service Road.',
    reverseHint:
      'Head South-West along the East Campus Service Road back to the Front Roundabout.',
  },
  {
    from: 'roundabout',
    to: 'workshop',
    ambulanceOk: true,
    forwardHint:
      'Take the South-East driveway past the roundabout to Mechanical & Civil Workshops.',
    reverseHint:
      'Return North-West from the Workshops to the Front Entrance Roundabout.',
  },
  {
    from: 'roundabout',
    to: 'sports-canteen',
    ambulanceOk: true,
    forwardHint:
      'Follow the South-West campus road from the roundabout to Sports Ground & Canteen.',
    reverseHint:
      'Head North-East from Sports Ground & Canteen to the Front Entrance Roundabout.',
  },
  {
    from: 'medical-bay',
    to: 'courtyard-south',
    ambulanceOk: false,
    forwardHint:
      'Walk straight through the Admin ground foyer into the Central Academic Courtyard.',
    reverseHint:
      'Walk South out of the Central Academic Courtyard to the Medical Dispensary.',
  },
  {
    from: 'medical-bay',
    to: 'east-driveway',
    ambulanceOk: true,
    forwardHint:
      'Take the paved road east past the Admin wing onto the East Campus Service Road.',
    reverseHint:
      'Turn West off the East Campus Service Road toward the Medical Dispensary.',
  },
  {
    from: 'courtyard-south',
    to: 'academic-block',
    ambulanceOk: false,
    forwardHint:
      'Cross the central lawn left (North-West) to Sarabhai Block stairs and corridor.',
    reverseHint:
      'Walk South-East from Sarabhai Block across the central courtyard lawn.',
  },
  {
    from: 'courtyard-south',
    to: 'labs-block',
    ambulanceOk: false,
    forwardHint:
      'Cross the central lawn right (East) toward Nayudamma Block & Engineering Labs.',
    reverseHint:
      'Walk West from Nayudamma Block into the Central Academic Courtyard.',
  },
  {
    from: 'courtyard-south',
    to: 'library-seminar',
    ambulanceOk: false,
    forwardHint:
      'Take the West courtyard passage to the Central Library & Auditorium.',
    reverseHint:
      'Walk East from the Central Library back into the Academic Courtyard.',
  },
  {
    from: 'labs-block',
    to: 'east-driveway',
    ambulanceOk: false,
    forwardHint:
      'Step out the East exit beside Nayudamma Labs onto the East Campus Service Road.',
    reverseHint:
      'Enter the East corridor beside the service road into Nayudamma Block.',
  },
  {
    from: 'east-driveway',
    to: 'hostel-junction',
    ambulanceOk: true,
    forwardHint:
      'Continue North-West along the campus road to the Hostel Residential Junction.',
    reverseHint:
      'Head South-East from the Hostel Junction onto the East Campus Service Road.',
  },
  {
    from: 'hostel-junction',
    to: 'boys-hostel',
    ambulanceOk: true,
    forwardHint:
      'Turn right (North-East) at the Hostel Junction straight to the Boys Hostel Main Porch.',
    reverseHint:
      'Exit Boys Hostel Main Porch South-West toward the Hostel Residential Junction.',
  },
  {
    from: 'hostel-junction',
    to: 'girls-hostel',
    ambulanceOk: true,
    forwardHint:
      'Turn left (West) at the Hostel Junction along the residential lane to Girls Hostel Gate.',
    reverseHint:
      'Follow the residential lane East from Girls Hostel to the Hostel Junction.',
  },
  {
    from: 'academic-block',
    to: 'hostel-junction',
    ambulanceOk: false,
    forwardHint:
      'Take the North walkway behind Sarabhai Block directly to the Hostel Residential Junction.',
    reverseHint:
      'Walk South from the Hostel Junction to Sarabhai Block North entrance.',
  },
  {
    from: 'library-seminar',
    to: 'girls-hostel',
    ambulanceOk: true,
    forwardHint:
      'Follow the West perimeter driveway North from the Library to the Girls Hostel Gate.',
    reverseHint:
      'Head South along the West perimeter road from Girls Hostel to the Library.',
  },
];

function getNodePoint(
  campusCenter: LatLngPoint,
  nodeId: string
): LatLngPoint | null {
  const node = CAMPUS_NODES[nodeId];
  if (!node) return null;
  return offsetLatLngByMeters(
    campusCenter,
    node.northMeters,
    node.eastMeters
  );
}

function findClosestNodeId(
  campusCenter: LatLngPoint,
  target: LatLngPoint
): string {
  let bestId = 'medical-bay';
  let bestDist = Infinity;
  for (const nodeId of Object.keys(CAMPUS_NODES)) {
    const pt = getNodePoint(campusCenter, nodeId);
    if (!pt) continue;
    const d = haversineMeters(pt, target);
    if (d < bestDist) {
      bestDist = d;
      bestId = nodeId;
    }
  }
  return bestId;
}

function buildFloorInstruction(
  premiseName: string,
  floorRoom: string
): string | null {
  const clean = floorRoom.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (
    lower.includes('1st') ||
    lower.includes('first') ||
    lower.includes('2nd') ||
    lower.includes('second') ||
    lower.includes('3rd') ||
    lower.includes('third') ||
    lower.includes('floor')
  ) {
    return `Enter ${premiseName} ground entrance, take the main staircase or ramp up to ${clean}, and proceed down the corridor to reach the sufferer.`;
  }
  return `Enter ${premiseName} main entrance and proceed directly to ${clean} to reach the sufferer.`;
}

function interpolateSegment(
  a: LatLngPoint,
  b: LatLngPoint,
  steps = 6
): LatLngPoint[] {
  const out: LatLngPoint[] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    out.push({
      lat: Number((a.lat + (b.lat - a.lat) * t).toFixed(6)),
      lng: Number((a.lng + (b.lng - a.lng) * t).toFixed(6)),
    });
  }
  return out;
}

export function computeInternalCampusRoute(params: {
  campusCenter: LatLngPoint;
  originBaseId: DispatchOriginId;
  destination: LatLngPoint;
  premiseId?: string;
  premiseName: string;
  floorRoom?: string;
  travelMode: 'DRIVING' | 'WALKING';
}): CampusRouteResult {
  const {
    campusCenter,
    originBaseId,
    destination,
    premiseId,
    premiseName,
    floorRoom = '',
    travelMode,
  } = params;

  const startId = CAMPUS_NODES[originBaseId] ? originBaseId : 'medical-bay';
  const endId =
    premiseId && CAMPUS_NODES[premiseId]
      ? premiseId
      : findClosestNodeId(campusCenter, destination);

  // Dijkstra shortest path over campus graph using plain Record objects
  const dist: Record<string, number> = {};
  const prevNode: Record<string, string | null> = {};
  const prevEdgeHint: Record<string, string> = {};
  const visited: Record<string, boolean> = {};

  const nodeIds = Object.keys(CAMPUS_NODES);
  for (const id of nodeIds) {
    dist[id] = Infinity;
    prevNode[id] = null;
  }
  dist[startId] = 0;

  while (true) {
    let u: string | null = null;
    let minD = Infinity;
    for (const id of nodeIds) {
      if (!visited[id] && dist[id] < minD) {
        minD = dist[id];
        u = id;
      }
    }
    if (!u || u === endId) break;
    visited[u] = true;

    const uPt = getNodePoint(campusCenter, u)!;
    for (const edge of CAMPUS_EDGES) {
      let neighbor: string | null = null;
      let hint = '';
      if (edge.from === u) {
        neighbor = edge.to;
        hint = edge.forwardHint;
      } else if (edge.to === u) {
        neighbor = edge.from;
        hint = edge.reverseHint;
      }
      if (!neighbor || visited[neighbor]) continue;

      const nPt = getNodePoint(campusCenter, neighbor)!;
      const baseMeters = haversineMeters(uPt, nPt);
      // For driving, penalize pedestrian-only indoor courtyard paths heavily so ambulance uses driveways
      const weight =
        travelMode === 'DRIVING' && !edge.ambulanceOk
          ? baseMeters + 1200
          : baseMeters;

      const alt = dist[u] + weight;
      if (alt < dist[neighbor]) {
        dist[neighbor] = alt;
        prevNode[neighbor] = u;
        prevEdgeHint[neighbor] = hint;
      }
    }
  }

  // Reconstruct node sequence
  const nodeChain: string[] = [];
  let cursor: string | null = endId;
  while (cursor) {
    nodeChain.unshift(cursor);
    cursor = prevNode[cursor] ?? null;
  }
  if (nodeChain[0] !== startId) {
    nodeChain.splice(0, nodeChain.length, startId, endId);
  }

  const waypoints: CampusWaypoint[] = [];
  const steps: RouteStepInstruction[] = [];
  const fullPath: LatLngPoint[] = [];
  let totalMeters = 0;

  for (let i = 0; i < nodeChain.length; i++) {
    const id = nodeChain[i];
    const node = CAMPUS_NODES[id];
    const pt = getNodePoint(campusCenter, id)!;
    waypoints.push({
      id,
      label: node.label,
      point: pt,
    });

    if (i > 0) {
      const prevId = nodeChain[i - 1];
      const prevPt = getNodePoint(campusCenter, prevId)!;
      const segMeters = haversineMeters(prevPt, pt);
      totalMeters += segMeters;
      fullPath.push(...interpolateSegment(prevPt, pt, 8));

      const hint =
        prevEdgeHint[id] ||
        `Head ${getCompassBearing(prevPt, pt)} toward ${node.label}.`;

      steps.push({
        instruction: hint,
        distanceMeters: segMeters,
        distanceText: `${segMeters} m`,
        waypointIndex: i,
        waypoint: pt,
      });
    }
  }

  const endNodePt = getNodePoint(campusCenter, endId)!;
  const finalOffsetMeters = haversineMeters(endNodePt, destination);
  if (finalOffsetMeters > 4) {
    totalMeters += finalOffsetMeters;
    fullPath.push(...interpolateSegment(endNodePt, destination, 6));
    const finalBearing = getCompassBearing(endNodePt, destination);
    steps.push({
      instruction: `Continue ${finalBearing} to the exact reported pin at ${premiseName}.`,
      distanceMeters: finalOffsetMeters,
      distanceText: `${finalOffsetMeters} m`,
      waypointIndex: waypoints.length,
      waypoint: destination,
    });
  }

  fullPath.push(destination);

  const indoorInstruction = buildFloorInstruction(premiseName, floorRoom);
  if (indoorInstruction) {
    steps.push({
      instruction: indoorInstruction,
      distanceMeters: 0,
      distanceText: floorRoom.trim(),
      waypointIndex: waypoints.length,
      waypoint: destination,
      isIndoorStep: true,
    });
  }

  if (steps.length === 0) {
    const fallbackDist = haversineMeters(
      getNodePoint(campusCenter, startId)!,
      destination
    );
    totalMeters = fallbackDist;
    steps.push({
      instruction: `Proceed directly to ${premiseName}${floorRoom ? ` (${floorRoom})` : ''}.`,
      distanceMeters: fallbackDist,
      distanceText: `${fallbackDist} m`,
      waypointIndex: 0,
      waypoint: destination,
    });
  }

  // Walking ~1.3 m/s, campus ambulance ~4.5 m/s + 25s indoor stair/gate clearance
  const speedMetersPerSec = travelMode === 'DRIVING' ? 4.2 : 1.3;
  const indoorBufferMs = floorRoom.trim() ? 35000 : 15000;
  const durationMillis = Math.max(
    45000,
    Math.round((totalMeters / speedMetersPerSec) * 1000) + indoorBufferMs
  );

  return {
    distanceMeters: totalMeters,
    durationMillis,
    path: fullPath,
    waypoints,
    steps,
  };
}
