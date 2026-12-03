export type LightingPresetId = 'daylight' | 'dusk' | 'streetlamp' | 'moonlight';

export type ImpactWeaponId = 'single' | 'shotgun' | 'arterial' | 'melee' | 'blast';

export type RenderPassMode = 'pass03' | 'pass02' | 'split';

export interface StickCityLighting {
  id: LightingPresetId;
  label: string;
  lightDirection: [number, number, number];
  sunWeight: number;
  localWeight: number;
  contrast: number;
  ambientRgb: [number, number, number];
  specularTint: [number, number, number];
  groundTint: string;
  wallTint: string;
  curbTint: string;
  skyGlow: string;
}

export interface BloodTuningConfig {
  sizeVariance: number;      // 0.2 .. 1.8 (droplet & splatter size dispersion)
  density: number;           // 0.4 .. 2.0 (particle & satellite count multiplier)
  gravity: number;           // 180 .. 900 (px/s^2 vertical ballistic gravity)
  dripRate: number;          // 0.0 .. 1.8 (wall & slope drip speed/length)
  wetReflectivity: number;   // 0.0 .. 1.0 (specular wetness & grazing reflection)
  surfaceAdherence: number;  // 0.2 .. 1.0 (capillary asphalt soak & grain grip)
  poolViscosity: number;     // 0.2 .. 1.0 (higher = slower, tighter spread)
  dryingRate: number;        // 0.0 .. 1.0 (coagulation & oxidation speed)
  slopeAngleDeg: number;     // 0 .. 360 (downhill terrain direction)
  slopeStrength: number;     // 0.0 .. 1.0 (terrain incline steepness)
  lightAzimuthDeg: number;   // 0 .. 360 (interactive light direction override)
}

export interface LitBloodPalette {
  soak: string;
  edge: string;
  body: string;
  deepCore: string;
  clot: string;
  specular: string;
  glint: string;
  rimHighlight: string;
  wetnessFactor: number;
  lumaScale: number;
}

export interface PoolRivulet {
  p0: [number, number];
  p1: [number, number];
  p2: [number, number];
  tip: [number, number];
  width: number;
  delay: number;
}

export interface PoolSatellite {
  x: number;
  y: number;
  ang: number;
  len: number;
  wid: number;
  delay: number;
  neckRatio: number;
}

export interface PoolLobe {
  cx: number;
  cy: number;
  delay: number;
  contour: Array<[number, number]>;
}

export interface BloodPoolGeometry {
  seed: number;
  baseRadius: number;
  spread: number;
  aspect: number;
  angle: number;
  coreOffset: [number, number];
  contour: Array<[number, number]>;
  lobes: PoolLobe[]; // Used by Pass 02 comparison; Pass 03 unifies lobes into main contour
  rivulets: PoolRivulet[];
  droplets: PoolSatellite[];
  specArcs: Array<Array<[number, number]>>;
  asphaltPores: Array<{ x: number; y: number; r: number; a: number }>;
  lightDx: number;
  lightDy: number;
}

export interface ActiveBloodPool {
  id: number;
  x: number;
  y: number;
  age: number;
  duration: number;
  hold: number;
  oxidation: number;
  geometry: BloodPoolGeometry;
  baseRgb: [number, number, number];
}

export interface BallisticDroplet {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  radius: number;
  mass: number;
  life: number;
  maxLife: number;
  spawnPoolOnLand: boolean;
}

export interface GroundSpatterDecal {
  id: number;
  x: number;
  y: number;
  ang: number;
  len: number;
  wid: number;
  neckPinch: number;
  opacity: number;
  age: number;
  oxidation: number;
  satellites: Array<{ ox: number; oy: number; r: number; elongated: number; ang: number }>;
  variant: 'streak' | 'burst' | 'fleck';
  isPass02Style?: boolean;
}

export interface WallDrip {
  id: number;
  x: number;
  startY: number;
  currentY: number;
  maxY: number;
  wallBottomY: number;
  impactRadius: number;
  beadRadius: number;
  trailWidth: number;
  velocity: number;
  viscosityDrag: number;
  age: number;
  oxidation: number;
  wobbleSeed: number;
}

export interface BloodSimState {
  nextId: number;
  particles: BallisticDroplet[];
  decals: GroundSpatterDecal[];
  pools: ActiveBloodPool[];
  wallDrips: WallDrip[];
  totalImpacts: number;
}

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime: string;
  size?: string;
  webViewLink?: string;
  source: 'drive' | 'local' | 'attached';
}

export interface LoadedWorkspaceFile {
  meta: DriveFileSummary;
  content: string;
  analysis: StickCityFileAnalysis;
}

export interface StickCityFileAnalysis {
  fileKind: 'player3d' | 'game' | 'handoff' | 'other';
  detectedPass: 'pass00' | 'pass01' | 'pass02' | 'pass03' | 'unknown';
  lineCount: number;
  markersFound: string[];
  canAutoPatch: boolean;
  summary: string;
}
