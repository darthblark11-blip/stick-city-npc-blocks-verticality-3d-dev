import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2, Sparkles, Crosshair } from 'lucide-react';
import {
  BloodSimState,
  BloodTuningConfig,
  ImpactWeaponId,
  LightingPresetId,
  RenderPassMode,
} from '../types/blood';
import {
  DEFAULT_BLOOD_CONFIG,
  LIGHTING_PRESETS,
  emitBloodImpact,
  resolveLightVector,
  seedDemoScene,
  stepBloodSimulation,
} from '../engine/bloodEngine';
import { computeSceneGeometry, renderBloodScene } from '../engine/bloodRenderer';

interface BloodSandboxViewProps {
  config: BloodTuningConfig;
  onConfigChange: (next: BloodTuningConfig) => void;
  lightingId: LightingPresetId;
  onLightingChange: (id: LightingPresetId) => void;
  onJumpToPatch: () => void;
}

const WEAPON_OPTIONS: Array<{ id: ImpactWeaponId; label: string }> = [
  { id: 'single', label: 'Single Shot' },
  { id: 'shotgun', label: 'Shotgun' },
  { id: 'arterial', label: 'Arterial' },
  { id: 'melee', label: 'Slash' },
  { id: 'blast', label: 'Blast' },
];

const LIGHTING_ORDER: LightingPresetId[] = ['daylight', 'dusk', 'streetlamp', 'moonlight'];

export const BloodSandboxView: React.FC<BloodSandboxViewProps> = ({
  config,
  onConfigChange,
  lightingId,
  onLightingChange,
  onJumpToPatch,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<BloodSimState | null>(null);
  const configRef = useRef<BloodTuningConfig>(config);
  const lightingRef = useRef<LightingPresetId>(lightingId);
  const passModeRef = useRef<RenderPassMode>('pass03');
  const splitRatioRef = useRef<number>(0.5);
  const weaponRef = useRef<ImpactWeaponId>('shotgun');
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [weapon, setWeapon] = useState<ImpactWeaponId>('shotgun');
  const [passMode, setPassMode] = useState<RenderPassMode>('pass03');
  const [splitRatio, setSplitRatio] = useState<number>(0.5);
  const [simCounts, setSimCounts] = useState({ pools: 0, decals: 0, drips: 0, impacts: 0 });

  const wakeLoopRef = useRef<(() => void) | null>(null);
  const lastActivityRef = useRef<number>(0);

  const syncCounts = (sim: BloodSimState) => {
    setSimCounts({
      pools: sim.pools.length,
      decals: sim.decals.length,
      drips: sim.wallDrips.length,
      impacts: sim.totalImpacts,
    });
  };

  useEffect(() => {
    configRef.current = config;
    wakeLoopRef.current?.();
  }, [config]);

  useEffect(() => {
    lightingRef.current = lightingId;
    wakeLoopRef.current?.();
  }, [lightingId]);

  useEffect(() => {
    passModeRef.current = passMode;
    wakeLoopRef.current?.();
  }, [passMode]);

  useEffect(() => {
    splitRatioRef.current = splitRatio;
    wakeLoopRef.current?.();
  }, [splitRatio]);

  useEffect(() => {
    weaponRef.current = weapon;
  }, [weapon]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 920;
    const height = 560;
    canvas.width = width;
    canvas.height = height;
    const scene = computeSceneGeometry(width, height);

    if (!simRef.current) {
      const preset = LIGHTING_PRESETS[lightingRef.current];
      const lightDir = resolveLightVector(preset, configRef.current.lightAzimuthDeg);
      simRef.current = seedDemoScene(
        configRef.current,
        lightDir,
        width,
        height,
        scene.wallBottomY,
        scene.curbY
      );
      syncCounts(simRef.current);
    }

    let timerId = 0;
    let running = false;
    let disposed = false;
    let lastTime = performance.now();
    let hudTick = 0;
    lastActivityRef.current = lastTime;

    const isSimMoving = (sim: BloodSimState, now: number) => {
      if (sim.particles.length > 0) return true;
      if (sim.pools.some((p) => p.age < p.duration)) return true;
      if (sim.wallDrips.some((d) => d.currentY < d.maxY - 0.2)) return true;
      return now - lastActivityRef.current < 1400;
    };

    const drawFrame = (dt: number) => {
      const preset = LIGHTING_PRESETS[lightingRef.current];
      const lightDir = resolveLightVector(preset, configRef.current.lightAzimuthDeg);
      const sim = simRef.current!;
      if (dt > 0) {
        stepBloodSimulation(sim, dt, configRef.current, lightDir, scene.wallBottomY, scene.curbY);
      }
      renderBloodScene(
        ctx,
        sim,
        scene,
        preset,
        lightDir,
        configRef.current,
        passModeRef.current,
        splitRatioRef.current
      );
    };

    const stepLoop = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.04, Math.max(0.008, (now - lastTime) / 1000));
      lastTime = now;

      drawFrame(dt);

      hudTick += dt;
      if (hudTick >= 0.2 && simRef.current) {
        hudTick = 0;
        syncCounts(simRef.current);
      }

      if (simRef.current && isSimMoving(simRef.current, now)) {
        timerId = window.setTimeout(stepLoop, 24);
      } else {
        running = false;
        if (simRef.current) syncCounts(simRef.current);
      }
    };

    const wake = () => {
      if (disposed) return;
      lastActivityRef.current = performance.now();
      drawFrame(0);
      if (!running) {
        running = true;
        lastTime = performance.now();
        timerId = window.setTimeout(stepLoop, 24);
      }
    };

    wakeLoopRef.current = wake;
    // Render immediate first paint frame cleanly
    drawFrame(0);
    // Run brief settle animation for active drips/pools
    running = true;
    timerId = window.setTimeout(stepLoop, 24);

    return () => {
      disposed = true;
      wakeLoopRef.current = null;
      window.clearTimeout(timerId);
    };
  }, []);

  const toCanvasCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 460, y: 280 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragStartRef.current = toCanvasCoords(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;

    const end = toCanvasCoords(e.clientX, e.clientY);
    const start = dragStartRef.current || end;
    dragStartRef.current = null;

    const scene = computeSceneGeometry(canvas.width, canvas.height);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dist = Math.hypot(dx, dy);

    // If clicked directly on the wall facade, shoot slightly upward into the wall so drips form
    const aimAngle =
      dist > 10
        ? Math.atan2(dy, dx)
        : start.y <= scene.wallBottomY + 26
        ? -Math.PI * 0.52 + (Math.random() - 0.5) * 0.35
        : (Math.random() - 0.5) * Math.PI * 2;

    const startY = Math.max(scene.wallBottomY + 8, start.y);
    const startZ = start.y <= scene.wallBottomY ? Math.max(24, (scene.wallBottomY - start.y) * 1.1) : 34;
    const preset = LIGHTING_PRESETS[lightingRef.current];
    const lightDir = resolveLightVector(preset, configRef.current.lightAzimuthDeg);

    emitBloodImpact(sim, start.x, startY, startZ, aimAngle, weaponRef.current, configRef.current, lightDir);
    syncCounts(sim);
    wakeLoopRef.current?.();
  };

  const handleFireWallSpray = () => {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;
    const scene = computeSceneGeometry(canvas.width, canvas.height);
    const preset = LIGHTING_PRESETS[lightingRef.current];
    const lightDir = resolveLightVector(preset, configRef.current.lightAzimuthDeg);
    const targetX = canvas.width * (0.28 + Math.random() * 0.48);
    emitBloodImpact(
      sim,
      targetX,
      scene.wallBottomY + 28,
      58,
      -Math.PI * 0.5 + (Math.random() - 0.5) * 0.32,
      weaponRef.current,
      configRef.current,
      lightDir
    );
    syncCounts(sim);
    wakeLoopRef.current?.();
  };

  const handleClearCanvas = () => {
    simRef.current = {
      nextId: (simRef.current?.nextId ?? 1) + 1,
      particles: [],
      decals: [],
      pools: [],
      wallDrips: [],
      totalImpacts: 0,
    };
    setSimCounts({ pools: 0, decals: 0, drips: 0, impacts: 0 });
    wakeLoopRef.current?.();
  };

  const handleResetDemo = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scene = computeSceneGeometry(canvas.width, canvas.height);
    const preset = LIGHTING_PRESETS[lightingRef.current];
    const lightDir = resolveLightVector(preset, configRef.current.lightAzimuthDeg);
    simRef.current = seedDemoScene(
      configRef.current,
      lightDir,
      canvas.width,
      canvas.height,
      scene.wallBottomY,
      scene.curbY
    );
    syncCounts(simRef.current);
    wakeLoopRef.current?.();
  };

  const handleResetParams = () => {
    onConfigChange({ ...DEFAULT_BLOOD_CONFIG });
  };

  const updateField = <K extends keyof BloodTuningConfig>(key: K, value: BloodTuningConfig[K]) => {
    onConfigChange({ ...config, [key]: value });
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      {/* Left: Dominant Interactive 3D-Oblique Blood Viewport */}
      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#252D3D] pb-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-slate-100">
              Blood Physics & Lighting Viewport
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Click or drag on street, curb, or wall to emit directional spray</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-300">
                {simCounts.pools} pools / {simCounts.decals} spatters / {simCounts.drips} drips
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div
              className="flex items-center rounded-md border border-[#252D3D] bg-[#11161F] p-0.5"
              role="group"
              aria-label="Render pass comparison"
            >
              {(
                [
                  { id: 'pass03', label: 'Pass 03' },
                  { id: 'split', label: 'Split Compare' },
                  { id: 'pass02', label: 'Pass 02' },
                ] as Array<{ id: RenderPassMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPassMode(m.id)}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    passMode === m.id
                      ? 'bg-[#C81E2B] text-white'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Canvas Container */}
        <div className="relative overflow-hidden rounded-lg border border-[#252D3D] bg-[#0A0D13]">
          <canvas
            ref={canvasRef}
            data-testid="blood-sandbox-canvas"
            data-pass-mode={passMode}
            data-lighting={lightingId}
            data-impacts={simCounts.impacts}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            className="block aspect-[920/560] w-full cursor-crosshair touch-none"
          />

          {passMode === 'split' && (
            <div className="flex items-center gap-3 border-t border-[#252D3D] bg-[#11161F] px-4 py-2">
              <label htmlFor="split-wipe-slider" className="text-xs text-slate-400 whitespace-nowrap">
                Compare Wipe
              </label>
              <input
                id="split-wipe-slider"
                type="range"
                min={0.15}
                max={0.85}
                step={0.01}
                value={splitRatio}
                onChange={(e) => setSplitRatio(Number(e.target.value))}
                className="studio-slider"
              />
              <span className="font-mono text-xs tabular-nums text-slate-300">
                {Math.round(splitRatio * 100)}%
              </span>
            </div>
          )}
        </div>

        {/* Bottom Viewport Action Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#252D3D] bg-[#161C27] px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Impact emitter type">
            {WEAPON_OPTIONS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWeapon(w.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  weapon === w.id
                    ? 'bg-[#252D3D] text-white'
                    : 'text-slate-400 hover:bg-[#1E2534] hover:text-slate-200'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleFireWallSpray}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3548] bg-[#1B2230] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#252E40] whitespace-nowrap shrink-0"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              Test Wall Drip
            </button>
            <button
              type="button"
              onClick={handleResetDemo}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3548] bg-transparent px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1E2534] hover:text-white whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reseed Scene
            </button>
            <button
              type="button"
              onClick={handleClearCanvas}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3548] bg-transparent px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-[#1E2534] hover:text-white whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          </div>
        </div>
      </section>

      {/* Right: Tuning Inspector Sidebar */}
      <aside className="flex flex-col gap-3.5 rounded-lg border border-[#252D3D] bg-[#161C27] p-4">
        <div className="flex items-center justify-between border-b border-[#252D3D] pb-2.5">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Pass 03 Refinement Controls
          </h2>
          <button
            type="button"
            onClick={handleResetParams}
            className="text-xs font-medium text-slate-400 transition-colors hover:text-slate-100 whitespace-nowrap shrink-0"
          >
            Reset defaults
          </button>
        </div>

        {/* Lighting Condition Preset Selector */}
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">Scene Lighting Condition</span>
            <span className="font-mono text-xs tabular-nums text-slate-400">
              contrast {LIGHTING_PRESETS[lightingId].contrast.toFixed(2)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Lighting preset">
            {LIGHTING_ORDER.map((id) => {
              const preset = LIGHTING_PRESETS[id];
              const active = lightingId === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onLightingChange(id)}
                  className={`rounded-md border px-3 py-1.5 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#C81E2B] bg-[#C81E2B]/15 text-white'
                      : 'border-[#252D3D] bg-[#11161F] text-slate-400 hover:border-[#344058] hover:text-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Physics & Spread Group */}
        <div className="space-y-2.5 border-t border-[#252D3D] pt-3">
          <div className="text-xs font-semibold text-slate-200">Ballistics & Splatter Variation</div>

          <SliderRow
            id="slider-size-variance"
            label="Splatter Size Variance"
            value={config.sizeVariance}
            min={0.4}
            max={1.8}
            step={0.05}
            display={`${config.sizeVariance.toFixed(2)}x`}
            onChange={(v) => updateField('sizeVariance', v)}
          />
          <SliderRow
            id="slider-density"
            label="Droplet Density"
            value={config.density}
            min={0.4}
            max={2.0}
            step={0.05}
            display={`${config.density.toFixed(2)}x`}
            onChange={(v) => updateField('density', v)}
          />
          <SliderRow
            id="slider-gravity"
            label="Ballistic Gravity"
            value={config.gravity}
            min={180}
            max={900}
            step={20}
            display={`${Math.round(config.gravity)} px/s²`}
            onChange={(v) => updateField('gravity', v)}
          />
          <SliderRow
            id="slider-drip-rate"
            label="Wall & Slope Drip Rate"
            value={config.dripRate}
            min={0.0}
            max={1.8}
            step={0.05}
            display={`${config.dripRate.toFixed(2)}x`}
            onChange={(v) => updateField('dripRate', v)}
          />
        </div>

        {/* Material & Surface Adherence Group */}
        <div className="space-y-2.5 border-t border-[#252D3D] pt-3">
          <div className="text-xs font-semibold text-slate-200">Wet Material & Surface Adherence</div>

          <SliderRow
            id="slider-wetness"
            label="Wet Reflectivity"
            value={config.wetReflectivity}
            min={0.0}
            max={1.0}
            step={0.02}
            display={`${Math.round(config.wetReflectivity * 100)}%`}
            onChange={(v) => updateField('wetReflectivity', v)}
          />
          <SliderRow
            id="slider-adherence"
            label="Asphalt Capillary Soak"
            value={config.surfaceAdherence}
            min={0.2}
            max={1.0}
            step={0.02}
            display={`${Math.round(config.surfaceAdherence * 100)}%`}
            onChange={(v) => updateField('surfaceAdherence', v)}
          />
          <SliderRow
            id="slider-viscosity"
            label="Pool Viscosity"
            value={config.poolViscosity}
            min={0.2}
            max={1.0}
            step={0.02}
            display={`${Math.round(config.poolViscosity * 100)}%`}
            onChange={(v) => updateField('poolViscosity', v)}
          />
          <SliderRow
            id="slider-drying"
            label="Oxidation / Drying"
            value={config.dryingRate}
            min={0.0}
            max={1.0}
            step={0.05}
            display={`${Math.round(config.dryingRate * 100)}%`}
            onChange={(v) => updateField('dryingRate', v)}
          />
        </div>

        {/* Environment Geometry Group */}
        <div className="grid grid-cols-2 gap-3 border-t border-[#252D3D] pt-3">
          <SliderRow
            id="slider-slope-strength"
            label="Slope Pull"
            value={config.slopeStrength}
            min={0.0}
            max={1.0}
            step={0.04}
            display={`${Math.round(config.slopeStrength * 100)}%`}
            onChange={(v) => updateField('slopeStrength', v)}
          />
          <SliderRow
            id="slider-light-azimuth"
            label="Light Angle"
            value={config.lightAzimuthDeg}
            min={0}
            max={360}
            step={5}
            display={`${Math.round(config.lightAzimuthDeg)}°`}
            onChange={(v) => updateField('lightAzimuthDeg', v)}
          />
        </div>

        <button
          type="button"
          onClick={onJumpToPatch}
          className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-md bg-[#C81E2B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#B01824] whitespace-nowrap"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          Export Tuned Pass 03 Patch
        </button>
      </aside>
    </div>
  );
};

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  id,
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}) => (
  <div>
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <label htmlFor={id} className="text-xs text-slate-300">
        {label}
      </label>
      <span className="font-mono text-xs tabular-nums text-slate-300">{display}</span>
    </div>
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="studio-slider"
    />
  </div>
);
