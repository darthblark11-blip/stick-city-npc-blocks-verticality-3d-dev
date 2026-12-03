import React, { useState } from 'react';
import { BloodTuningConfig, LightingPresetId } from './types/blood';
import { BloodSandboxView } from './components/BloodSandboxView';
import { Pass03PatchView } from './components/Pass03PatchView';

// The Stick City Blood FX studio from AI Studio, without the Google sign-in
// and Drive panels: the Blood Sandbox and the Pass 03 patch generator only.

type WorkspaceTab = 'sandbox' | 'patch';

// Where the sliders were left on Nov 23 (the "Claude" album screenshots).
export const NOV23_TUNING: BloodTuningConfig = {
  sizeVariance: 1.8,
  density: 2.0,
  gravity: 900,
  dripRate: 1.8,
  wetReflectivity: 1.0,
  surfaceAdherence: 0.9,
  poolViscosity: 1.0,
  dryingRate: 0.0,
  slopeAngleDeg: 132,
  slopeStrength: 0.08,
  lightAzimuthDeg: 200,
};

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('sandbox');
  const [config, setConfig] = useState<BloodTuningConfig>(NOV23_TUNING);
  const [lightingId, setLightingId] = useState<LightingPresetId>('moonlight');

  return (
    <div className="min-h-screen bg-[#0B0E14] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-[#252D3D] bg-[#0B0E14]/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-4 py-3.5 sm:px-6">
          <a
            href="#sandbox"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('sandbox');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            Stick City Studio
          </a>
          <nav className="flex items-center gap-5 overflow-x-auto" aria-label="Workspace navigation">
            {(
              [
                { id: 'sandbox', label: 'Blood Sandbox' },
                { id: 'patch', label: 'Pass 03 Patch' },
              ] as Array<{ id: WorkspaceTab; label: string }>
            ).map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`border-b-2 pb-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#C81E2B] text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
        {activeTab === 'sandbox' && (
          <BloodSandboxView
            config={config}
            onConfigChange={setConfig}
            lightingId={lightingId}
            onLightingChange={setLightingId}
            onJumpToPatch={() => setActiveTab('patch')}
          />
        )}
        {activeTab === 'patch' && <Pass03PatchView config={config} activeFile={null} />}
      </main>
    </div>
  );
}
