import React, { useMemo, useState } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import { BloodTuningConfig, LoadedWorkspaceFile } from '../types/blood';
import {
  applyPass03ToSource,
  generateGameJsPass03Snippet,
  generatePass03HandoffMarkdown,
  generatePlayer3DPass03Snippet,
} from '../engine/patchGenerator';

type PatchTabId = 'player3d' | 'game' | 'handoff' | 'patched';

// Drive saving removed: this build has no Google sign-in. Copy or Download.
interface Pass03PatchViewProps {
  config: BloodTuningConfig;
  activeFile: LoadedWorkspaceFile | null;
}

export const Pass03PatchView: React.FC<Pass03PatchViewProps> = ({ config, activeFile }) => {
  const [tab, setTab] = useState<PatchTabId>('player3d');
  const [copied, setCopied] = useState(false);

  const player3dCode = useMemo(() => generatePlayer3DPass03Snippet(config), [config]);
  const gameJsCode = useMemo(() => generateGameJsPass03Snippet(config), [config]);
  const handoffMd = useMemo(() => generatePass03HandoffMarkdown(config), [config]);

  const patchedTarget = useMemo(() => {
    if (!activeFile) return null;
    return applyPass03ToSource(activeFile.meta.name, activeFile.content, config);
  }, [activeFile, config]);

  const currentPayload = useMemo(() => {
    if (tab === 'player3d') {
      return {
        fileName: 'player3d-refinement-pass03.js',
        mimeType: 'application/javascript',
        content: player3dCode,
      };
    }
    if (tab === 'game') {
      return {
        fileName: 'game-blood-pass03.js',
        mimeType: 'application/javascript',
        content: gameJsCode,
      };
    }
    if (tab === 'patched' && activeFile && patchedTarget) {
      return {
        fileName: activeFile.meta.name,
        mimeType: activeFile.meta.name.endsWith('.js') ? 'application/javascript' : 'text/markdown',
        content: patchedTarget.patched,
      };
    }
    return {
      fileName: 'stick-city-ai-studio-handoff-03.md',
      mimeType: 'text/markdown',
      content: handoffMd,
    };
  }, [tab, player3dCode, gameJsCode, handoffMd, activeFile, patchedTarget]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentPayload.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownload = () => {
    const blob = new Blob([currentPayload.content], { type: currentPayload.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = currentPayload.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <section className="flex flex-col gap-5">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#252D3D] pb-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-slate-100">
            Pass 03 Drop-In Patch Generator
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span>Live-synced with your Sandbox tuning sliders</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-300">
              gravity {Math.round(config.gravity)} / drip {config.dripRate.toFixed(2)}x / wet{' '}
              {Math.round(config.wetReflectivity * 100)}% / density {config.density.toFixed(2)}x
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3548] bg-[#161C27] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1F2737] whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3548] bg-[#161C27] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1F2737] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download
          </button>

        </div>
      </div>

      {/* Code Target Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1 rounded-md border border-[#252D3D] bg-[#11161F] p-1"
          role="tablist"
          aria-label="Patch output files"
        >
          {(
            [
              { id: 'player3d', label: 'player3d-refinement.js' },
              { id: 'game', label: 'game.js' },
              { id: 'handoff', label: 'handoff-03.md' },
              ...(activeFile?.analysis.canAutoPatch
                ? [{ id: 'patched' as PatchTabId, label: `Patched ${activeFile.meta.name}` }]
                : []),
            ] as Array<{ id: PatchTabId; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={`rounded px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'bg-[#252D3D] text-white'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="text-xs text-slate-400">
          Output file: <span className="font-mono text-slate-200">{currentPayload.fileName}</span>
        </div>
      </div>

      {/* Code Display */}
      <div className="overflow-hidden rounded-lg border border-[#252D3D] bg-[#0B0E14]">
        <div className="flex items-center justify-between border-b border-[#252D3D] bg-[#161C27] px-4 py-2.5 text-xs text-slate-400">
          <span>Pass 03 Vanilla JS / GLSL-Compatible Output</span>
          <span className="font-mono tabular-nums">
            {currentPayload.content.split(/\r?\n/).length} lines
          </span>
        </div>
        <pre
          data-testid="patch-code-output"
          className="max-h-[540px] overflow-auto p-5 font-mono text-xs leading-relaxed text-slate-200"
        >
          {currentPayload.content}
        </pre>
      </div>
    </section>
  );
};
