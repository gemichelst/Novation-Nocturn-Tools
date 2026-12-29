import React, { memo, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Play,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { KNOB_ATTRIBUTES, NOCTURN_MIDI, PATTERN_PRESETS } from '../data/sequencerPresets';
import type {
  CrossfaderTarget,
  KnobAttribute,
  LedChaseMode,
  LedChaseSettings,
  SampleTrack,
  SavedPattern,
} from '../types/sequencer';
import { RotaryEncoder } from './RotaryEncoder';
import { downloadTextFile, formatHexByte } from '../utils/mappingEngine';
import { PRESET_CONFIGS } from '../data/presets';

interface StepSequencerTabProps {
  tracks: SampleTrack[];
  selectedSample: number;
  selectedAttrIndex: number;
  isPlaying: boolean;
  currentStep: number; // -1 when stopped, 0..15 while running
  sweepStep: number; // -1 idle, 0..15 during Test LED Sweep
  bpm: number;
  swing: number;
  xfaderValue: number; // 0..255
  xfaderTarget: CrossfaderTarget;
  presetId: string;
  chaseSettings: LedChaseSettings;
  savedPatterns: SavedPattern[];
  hasMidiOutput: boolean;
  detectedMidiInfo: string | null;
  speedDialTouched: boolean;
  speedDialButton: boolean;
  onTogglePlay: () => void;
  onSelectSample: (index: number, triggerSound?: boolean) => void;
  onSelectAttrIndex: (index: number) => void;
  onKnobParamChange: (trackIndex: number, attr: KnobAttribute, value: number, delta: number) => void;
  onKnobTouchChange: (trackIndex: number, touched: boolean) => void;
  onToggleStep: (trackIndex: number, stepIndex: number) => void;
  onVelocityChange: (trackIndex: number, stepIndex: number, velocity: number) => void;
  onToggleMute: (trackIndex: number) => void;
  onClearTrack: (trackIndex: number) => void;
  onLoadSampleFile: (trackIndex: number, file: File) => void;
  onResetSampleFile: (trackIndex: number) => void;
  onBpmChange: (bpm: number) => void;
  onSwingChange: (swing: number) => void;
  onXfaderChange: (value: number) => void;
  onXfaderTargetChange: (target: CrossfaderTarget) => void;
  onSelectPreset: (presetId: string) => void;
  onChaseSettingsChange: (next: LedChaseSettings) => void;
  onSyncAllLeds: () => void;
  onTestLedSweep: () => void;
  onSavePattern: (name: string) => void;
  onLoadSavedPattern: (id: string) => void;
  onDeleteSavedPattern: (id: string) => void;
  onImportPatterns: (file: File) => void;
  onSpeedDialChange: (nextValue: number, delta: number) => void;
  onSpeedDialTouch: (touched: boolean) => void;
  onSpeedDialButton: (pressed: boolean) => void;
  onAuditionSample: (trackIndex: number) => void;
}

const BEAT_GROUPS = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [8, 9, 10, 11],
  [12, 13, 14, 15],
];

const CHASE_MODES: Array<{ id: LedChaseMode; label: string }> = [
  { id: 'pulseOn', label: 'Running Light (Pulse On)' },
  { id: 'invert', label: 'TR Invert' },
  { id: 'offOnly', label: 'Empty Steps Only' },
  { id: 'off', label: 'Off' },
];

const StepSequencerTabInner: React.FC<StepSequencerTabProps> = ({
  tracks,
  selectedSample,
  selectedAttrIndex,
  isPlaying,
  currentStep,
  sweepStep,
  bpm,
  swing,
  xfaderValue,
  xfaderTarget,
  presetId,
  chaseSettings,
  savedPatterns,
  hasMidiOutput,
  detectedMidiInfo,
  speedDialTouched,
  speedDialButton,
  onTogglePlay,
  onSelectSample,
  onSelectAttrIndex,
  onKnobParamChange,
  onKnobTouchChange,
  onToggleStep,
  onVelocityChange,
  onToggleMute,
  onClearTrack,
  onLoadSampleFile,
  onResetSampleFile,
  onBpmChange,
  onSwingChange,
  onXfaderChange,
  onXfaderTargetChange,
  onSelectPreset,
  onChaseSettingsChange,
  onSyncAllLeds,
  onTestLedSweep,
  onSavePattern,
  onLoadSavedPattern,
  onDeleteSavedPattern,
  onImportPatterns,
  onSpeedDialChange,
  onSpeedDialTouch,
  onSpeedDialButton,
  onAuditionSample,
}) => {
  const fileInputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [showVelocityLane, setShowVelocityLane] = useState<boolean>(true);
  const [patternName, setPatternName] = useState<string>('');
  const [draggingVelStep, setDraggingVelStep] = useState<number | null>(null);

  const activeTrack = tracks[selectedSample];
  const activeAttr = KNOB_ATTRIBUTES[selectedAttrIndex];
  const speedDialLedValue = Math.round((selectedAttrIndex / (KNOB_ATTRIBUTES.length - 1)) * 127);
  const visiblePlayhead = sweepStep >= 0 ? sweepStep : isPlaying ? currentStep : -1;
  const outStatusHex = formatHexByte(0xb0 | Math.max(0, Math.min(15, chaseSettings.midiOutChannel - 1)));

  const exportSequencerConfig = () => {
    const base = PRESET_CONFIGS['nocturn-midi'].config;
    downloadTextFile(
      'nocturn-sequencer-midi.json',
      JSON.stringify(base, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const exportSavedPatterns = () => {
    downloadTextFile(
      'nocturn-saved-patterns.json',
      JSON.stringify(savedPatterns, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const handleSaveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = patternName.trim();
    const fallbackName = `Pattern ${savedPatterns.length + 1} (${bpm} BPM)`;
    onSavePattern(trimmed || fallbackName);
    setPatternName('');
  };

  const updateVelocityFromPointer = (stepIdx: number, e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = 1 - (e.clientY - rect.top) / rect.height;
    const clamped = Math.max(12, Math.min(127, Math.round(ratio * 127)));
    onVelocityChange(selectedSample, stepIdx, clamped);
  };

  return (
    <div className="space-y-5">
      {/* Transport & Pattern Bar */}
      <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onTogglePlay}
            className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
              isPlaying
                ? 'bg-rose-500 hover:bg-rose-400 text-zinc-950'
                : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
            }`}
          >
            {isPlaying ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            {isPlaying ? 'Stop' : 'Play'}
          </button>

          <div className="px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 font-mono tabular-nums text-sm text-zinc-100 whitespace-nowrap shrink-0">
            Step {visiblePlayhead >= 0 ? String(visiblePlayhead + 1).padStart(2, '0') : '--'} / 16
          </div>

          <label className="flex items-center gap-2 text-xs text-zinc-300 whitespace-nowrap shrink-0">
            <span>BPM</span>
            <input
              type="range"
              min={60}
              max={200}
              value={bpm}
              onChange={(e) => onBpmChange(Number(e.target.value))}
              aria-label="Tempo BPM"
              className="w-24 accent-amber-400 cursor-pointer"
            />
            <span className="font-mono tabular-nums text-zinc-100 w-8 text-right">{bpm}</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-300 whitespace-nowrap shrink-0">
            <span>Swing</span>
            <input
              type="range"
              min={0}
              max={65}
              value={swing}
              onChange={(e) => onSwingChange(Number(e.target.value))}
              aria-label="Swing percentage"
              className="w-20 accent-amber-400 cursor-pointer"
            />
            <span className="font-mono tabular-nums text-zinc-100 w-9 text-right">{swing}%</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={presetId}
            onChange={(e) => onSelectPreset(e.target.value)}
            aria-label="Starter drum pattern"
            className="text-xs font-medium bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-400"
          >
            {PATTERN_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                Preset: {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={exportSequencerConfig}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            MIDI Config
          </button>
        </div>
      </div>

      {/* Saved Pattern Bank (localStorage + Export/Import) */}
      <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-zinc-100">Saved Patterns</h3>
            <p className="text-xs text-zinc-400">
              Saves all 8 tracks, steps, velocities, ADSR/FX settings, BPM, and swing locally in your browser.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleSaveSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={patternName}
                onChange={(e) => setPatternName(e.target.value)}
                placeholder="Pattern name..."
                aria-label="Pattern name"
                className="w-40 sm:w-48 px-3 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                Save Pattern
              </button>
            </form>

            <button
              type="button"
              onClick={exportSavedPatterns}
              disabled={savedPatterns.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-zinc-300 border border-zinc-800 text-xs whitespace-nowrap shrink-0"
              title="Export saved pattern bank as JSON"
            >
              <Download className="w-3.5 h-3.5" />
              Export
            </button>

            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-xs whitespace-nowrap shrink-0"
              title="Import pattern bank JSON"
            >
              <Upload className="w-3.5 h-3.5" />
              Import
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onImportPatterns(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {savedPatterns.length === 0 ? (
          <div className="text-xs text-zinc-500 pt-1">
            No custom patterns saved yet. Enter a name above and click Save Pattern to store your current groove.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 pt-1">
            {savedPatterns.map((pat) => (
              <div
                key={pat.id}
                className="flex items-center gap-2 rounded-lg bg-zinc-950 border border-zinc-800 px-3 py-1.5 text-xs"
              >
                <button
                  type="button"
                  onClick={() => onLoadSavedPattern(pat.id)}
                  className="inline-flex items-center gap-1.5 text-zinc-100 hover:text-amber-300 font-medium whitespace-nowrap"
                  title={`Load "${pat.name}" (${pat.bpm} BPM, ${pat.swing}% swing)`}
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>{pat.name}</span>
                </button>
                <span className="font-mono tabular-nums text-[11px] text-zinc-500">
                  {pat.bpm} BPM
                </span>
                <button
                  type="button"
                  onClick={() => onDeleteSavedPattern(pat.id)}
                  aria-label={`Delete pattern ${pat.name}`}
                  className="text-zinc-500 hover:text-rose-400 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Hardware Surface: Speed Dial + 8 Sample Knobs + 16 Steps + Velocity */}
      <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 md:p-6 space-y-6">
        {/* Selected Sample + Speed Dial Attribute Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-zinc-800">
          <div className="space-y-1">
            <div className="text-xs text-zinc-400">
              MIDI Out Ch {chaseSettings.midiOutChannel} ({outStatusHex})
              {detectedMidiInfo ? ` · Last hardware input: ${detectedMidiInfo}` : ''}
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-xl font-semibold text-zinc-100 tracking-tight">
                K{activeTrack.index + 1} · {activeTrack.customSampleName ?? activeTrack.name}
              </h2>
              <span className="text-sm font-mono tabular-nums text-amber-400">
                {activeAttr.label}: {activeAttr.formatValue(activeTrack.params[activeAttr.key])}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onSyncAllLeds}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors whitespace-nowrap shrink-0"
              title="Clear all 16 Nocturn button LEDs, then light active steps + sync knob rings"
            >
              Sync LEDs
            </button>
            <button
              type="button"
              onClick={() => onAuditionSample(selectedSample)}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition-colors whitespace-nowrap shrink-0"
            >
              Trigger Hit
            </button>
            <button
              type="button"
              onClick={() => onClearTrack(selectedSample)}
              className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Lane
            </button>
          </div>
        </div>

        {/* Speed Dial 8-Attribute Bar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
            <span>Speed Dial Knob Attribute (CC {NOCTURN_MIDI.speedDialIn} / LED Ring CC {NOCTURN_MIDI.speedDialOut})</span>
            <span className="text-zinc-500">{activeAttr.description}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5">
            {KNOB_ATTRIBUTES.map((attr, idx) => {
              const active = idx === selectedAttrIndex;
              return (
                <button
                  key={attr.key}
                  type="button"
                  onClick={() => onSelectAttrIndex(idx)}
                  className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-amber-500/15 border-amber-400 text-amber-200'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                  }`}
                >
                  {attr.shortLabel} · {attr.label.replace('ADSR ', '').replace('FX ', '').replace(' Cutoff', '')}
                </button>
              );
            })}
          </div>
        </div>

        {/* Encoders + Speed Dial Grid */}
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_210px] gap-6 items-stretch">
          {/* K1–K8 Sample Encoders */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
            {tracks.map((track) => {
              const isSelected = track.index === selectedSample;
              const midiVal = track.params[activeAttr.key];
              return (
                <div
                  key={track.index}
                  className={`rounded-xl p-2.5 flex flex-col items-center justify-between gap-2 transition-colors border ${
                    isSelected
                      ? 'bg-zinc-800/80 border-amber-400'
                      : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSample(track.index, true)}
                    className={`w-full text-center text-xs font-semibold truncate px-1 py-0.5 rounded transition-colors ${
                      isSelected ? 'text-amber-300' : 'text-zinc-300 hover:text-zinc-100'
                    }`}
                    title={`Select K${track.index + 1} (${track.customSampleName ?? track.name}) — clears & updates Nocturn LEDs`}
                  >
                    K{track.index + 1} · {track.customSampleName ? track.customSampleName.replace(/\.[^.]+$/, '') : track.name}
                  </button>

                  <RotaryEncoder
                    label={activeAttr.shortLabel}
                    sublabel={activeAttr.formatValue(midiVal)}
                    value={midiVal}
                    touched={isSelected}
                    onChange={(nextVal, delta) => {
                      onKnobParamChange(track.index, activeAttr.key, nextVal, delta);
                    }}
                    onTouchChange={(touched) => {
                      if (touched) onSelectSample(track.index, false);
                      onKnobTouchChange(track.index, touched);
                    }}
                    accentColor={isSelected ? 'amber' : 'cyan'}
                  />

                  <div className="flex items-center justify-center gap-1 w-full pt-1 border-t border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => onToggleMute(track.index)}
                      aria-label={track.muted ? `Unmute ${track.name}` : `Mute ${track.name}`}
                      className={`p-1.5 rounded transition-colors ${
                        track.muted
                          ? 'bg-rose-500/20 text-rose-300'
                          : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                      }`}
                      title={track.muted ? 'Unmute track' : 'Mute track'}
                    >
                      {track.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputsRef.current[track.index]?.click()}
                      className="p-1.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
                      title="Load custom WAV/MP3/OGG sample"
                    >
                      <Upload className="w-3.5 h-3.5" />
                    </button>
                    {track.customSampleName && (
                      <button
                        type="button"
                        onClick={() => onResetSampleFile(track.index)}
                        className="p-1.5 rounded text-zinc-400 hover:text-amber-300 hover:bg-zinc-800 transition-colors"
                        title="Revert to built-in synth voice"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <input
                      ref={(el) => {
                        fileInputsRef.current[track.index] = el;
                      }}
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) onLoadSampleFile(track.index, file);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Speed Dial Column */}
          <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-4 flex flex-col items-center justify-between gap-3">
            <div className="text-xs font-medium text-zinc-300 text-center">
              Speed Dial · {selectedAttrIndex + 1} / {KNOB_ATTRIBUTES.length}
            </div>

            <RotaryEncoder
              label={activeAttr.shortLabel}
              sublabel={`CC ${NOCTURN_MIDI.speedDialIn} / Out ${NOCTURN_MIDI.speedDialOut}`}
              value={speedDialLedValue}
              touched={speedDialTouched}
              onChange={onSpeedDialChange}
              onTouchChange={onSpeedDialTouch}
              size="lg"
              accentColor="cyan"
            />

            <button
              type="button"
              onPointerDown={() => onSpeedDialButton(true)}
              onPointerUp={() => onSpeedDialButton(false)}
              onPointerLeave={() => {
                if (speedDialButton) onSpeedDialButton(false);
              }}
              className={`w-full py-2 px-3 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                speedDialButton
                  ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:border-zinc-500'
              }`}
            >
              Push: {isPlaying ? 'Stop' : 'Play'} (CC {NOCTURN_MIDI.speedDialButtonIn})
            </button>
          </div>
        </div>

        {/* 16 Step Buttons (B1–B16) */}
        <div className="space-y-3 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-zinc-400">
              16 Step Buttons for <strong className="text-zinc-100">K{activeTrack.index + 1} {activeTrack.customSampleName ?? activeTrack.name}</strong>{' '}
              (CC {NOCTURN_MIDI.buttonInBase}–{NOCTURN_MIDI.buttonInBase + 15})
            </span>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowVelocityLane((v) => !v)}
                className="px-2.5 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-xs whitespace-nowrap"
              >
                {showVelocityLane ? 'Hide Velocity' : 'Show Velocity'}
              </button>

              <span className="font-mono tabular-nums text-zinc-500">
                {activeTrack.steps.filter(Boolean).length} active steps
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            {BEAT_GROUPS.map((group, groupIdx) => (
              <div key={groupIdx} className="grid grid-cols-4 gap-2">
                {group.map((stepIdx) => {
                  const isOn = activeTrack.steps[stepIdx];
                  const velocity = activeTrack.velocities[stepIdx] ?? 96;
                  const isCurrent = visiblePlayhead === stepIdx;
                  const isQuarter = stepIdx % 4 === 0;

                  const chaseOffOnlySkip = chaseSettings.mode === 'offOnly' && isOn;
                  const showChase = isCurrent && chaseSettings.mode !== 'off' && !chaseOffOnlySkip;

                  let btnStyle = 'bg-zinc-950 border-zinc-800 text-zinc-500 hover:border-zinc-600';
                  let ledStyle = 'bg-zinc-800';

                  if (isOn && showChase) {
                    if (chaseSettings.mode === 'invert') {
                      btnStyle = 'bg-zinc-900 border-white text-zinc-100';
                      ledStyle = 'bg-zinc-600';
                    } else {
                      btnStyle = 'bg-amber-300 border-white text-zinc-950';
                      ledStyle = 'bg-white';
                    }
                  } else if (isOn) {
                    btnStyle = 'bg-amber-500/20 border-amber-400 text-amber-100';
                    ledStyle = 'bg-amber-400';
                  } else if (showChase) {
                    btnStyle = 'bg-zinc-700 border-zinc-200 text-white';
                    ledStyle = 'bg-zinc-100';
                  }

                  return (
                    <button
                      key={stepIdx}
                      type="button"
                      onClick={() => onToggleStep(selectedSample, stepIdx)}
                      aria-label={`Step ${stepIdx + 1} ${isOn ? 'on' : 'off'}`}
                      aria-pressed={isOn}
                      className={`min-h-[84px] rounded-xl border flex flex-col items-center justify-between py-2 px-1 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${btnStyle}`}
                    >
                      <span className={`w-6 h-1.5 rounded-full ${ledStyle}`} />
                      <div className="flex flex-col items-center leading-tight">
                        <span className="font-mono tabular-nums text-sm font-semibold">
                          {stepIdx + 1}
                        </span>
                        {isOn && (
                          <span className="font-mono tabular-nums text-[10px] opacity-85">
                            {velocity}
                          </span>
                        )}
                      </div>
                      <div className="w-full px-1.5 space-y-1">
                        <div className="w-full h-1 rounded-full bg-black/40 overflow-hidden">
                          <div
                            className={`h-full ${isOn ? 'bg-amber-400' : 'bg-zinc-700'}`}
                            style={{ width: `${Math.round((velocity / 127) * 100)}%` }}
                          />
                        </div>
                        <div className={`text-[9px] font-mono text-center ${isQuarter ? 'opacity-90' : 'opacity-60'}`}>
                          {isQuarter ? `Beat ${groupIdx + 1}` : `CC ${NOCTURN_MIDI.buttonInBase + stepIdx}`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Per-Step Velocity Lane */}
          {showVelocityLane && (
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                <span>Per-Step Velocity (drag bars to set 12–127)</span>
                <span className="font-mono text-[11px] text-zinc-500">
                  Arrow Up / Down adjusts focused bar
                </span>
              </div>

              <div className="grid gap-1.5" style={{ gridTemplateColumns: 'repeat(16, minmax(0, 1fr))' }}>
                {activeTrack.steps.map((isOn, stepIdx) => {
                  const vel = activeTrack.velocities[stepIdx] ?? 96;
                  const pct = Math.round((vel / 127) * 100);
                  return (
                    <div key={stepIdx} className="flex flex-col items-center gap-1 select-none min-w-0">
                      <div
                        role="slider"
                        tabIndex={0}
                        aria-label={`Step ${stepIdx + 1} velocity`}
                        aria-valuemin={12}
                        aria-valuemax={127}
                        aria-valuenow={vel}
                        onPointerDown={(e) => {
                          e.currentTarget.setPointerCapture(e.pointerId);
                          setDraggingVelStep(stepIdx);
                          updateVelocityFromPointer(stepIdx, e);
                        }}
                        onPointerMove={(e) => {
                          if (draggingVelStep === stepIdx) {
                            updateVelocityFromPointer(stepIdx, e);
                          }
                        }}
                        onPointerUp={(e) => {
                          if (draggingVelStep === stepIdx) {
                            try {
                              e.currentTarget.releasePointerCapture(e.pointerId);
                            } catch {
                              // Ignore release error
                            }
                            setDraggingVelStep(null);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowUp') {
                            e.preventDefault();
                            onVelocityChange(selectedSample, stepIdx, Math.min(127, vel + 6));
                          } else if (e.key === 'ArrowDown') {
                            e.preventDefault();
                            onVelocityChange(selectedSample, stepIdx, Math.max(12, vel - 6));
                          }
                        }}
                        className="w-full h-14 rounded-md bg-zinc-900 border border-zinc-800 relative flex items-end cursor-ns-resize overflow-hidden focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400"
                        title={`Step ${stepIdx + 1}: velocity ${vel}`}
                      >
                        <div
                          className={`w-full ${isOn ? 'bg-amber-500' : 'bg-zinc-700/70'}`}
                          style={{ height: `${pct}%` }}
                        />
                        <span className="absolute inset-x-0 top-0.5 text-center font-mono tabular-nums text-[9px] text-zinc-300 pointer-events-none">
                          {vel}
                        </span>
                      </div>
                      <span className="text-[9px] font-mono text-zinc-500">{stepIdx + 1}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Real Nocturn MIDI OUT & Running Light Controls */}
        <div className="pt-4 border-t border-zinc-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-zinc-300 whitespace-nowrap">
                <span>Running Light</span>
                <select
                  value={chaseSettings.mode}
                  onChange={(e) =>
                    onChaseSettingsChange({
                      ...chaseSettings,
                      mode: e.target.value as LedChaseMode,
                    })
                  }
                  aria-label="Nocturn LED chase mode"
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-amber-400"
                >
                  {CHASE_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-zinc-300 whitespace-nowrap">
                <span>MIDI Out Ch</span>
                <select
                  value={chaseSettings.midiOutChannel}
                  onChange={(e) =>
                    onChaseSettingsChange({
                      ...chaseSettings,
                      midiOutChannel: Number(e.target.value),
                    })
                  }
                  aria-label="MIDI Output Channel"
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2.5 py-1.5 font-mono text-zinc-200 focus:outline-none focus:border-amber-400"
                >
                  {Array.from({ length: 16 }, (_, idx) => idx + 1).map((ch) => (
                    <option key={ch} value={ch}>
                      Ch {ch} ({formatHexByte(0xb0 | (ch - 1))})
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-zinc-300 whitespace-nowrap">
                <span>LED ON Val</span>
                <select
                  value={chaseSettings.ledOnValue}
                  onChange={(e) =>
                    onChaseSettingsChange({
                      ...chaseSettings,
                      ledOnValue: Number(e.target.value),
                    })
                  }
                  aria-label="LED ON CC value"
                  className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 font-mono text-zinc-200 focus:outline-none focus:border-amber-400"
                >
                  <option value={127}>127</option>
                  <option value={1}>1</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-zinc-300 whitespace-nowrap">
                <span>Blink Gate</span>
                <input
                  type="range"
                  min={15}
                  max={95}
                  value={chaseSettings.gatePercent}
                  onChange={(e) =>
                    onChaseSettingsChange({
                      ...chaseSettings,
                      gatePercent: Number(e.target.value),
                    })
                  }
                  aria-label="LED chase blink gate width"
                  className="w-20 accent-amber-400 cursor-pointer"
                />
                <span className="font-mono tabular-nums text-zinc-100 w-9">{chaseSettings.gatePercent}%</span>
              </label>

              <label className="flex items-center gap-2 text-zinc-300 whitespace-nowrap" title="Delay between sequential LED CC writes on lane switch so autocrap USB doesn't drop packets">
                <span>USB Pace</span>
                <input
                  type="range"
                  min={0}
                  max={8}
                  value={chaseSettings.paceMs}
                  onChange={(e) =>
                    onChaseSettingsChange({
                      ...chaseSettings,
                      paceMs: Number(e.target.value),
                    })
                  }
                  aria-label="USB MIDI LED packet spacing in milliseconds"
                  className="w-16 accent-amber-400 cursor-pointer"
                />
                <span className="font-mono tabular-nums text-zinc-100 w-7">{chaseSettings.paceMs}ms</span>
              </label>
            </div>

            <button
              type="button"
              onClick={onTestLedSweep}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-200 text-xs font-medium whitespace-nowrap shrink-0"
              title={
                hasMidiOutput
                  ? 'Clear all LEDs and sweep 1 through 16 on the connected Nocturn'
                  : 'Run a visual 1–16 chase sweep and log all MIDI OUT packets'
              }
            >
              <Zap className="w-3.5 h-3.5" />
              Test LED Sweep
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-300">
            <label className="inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={chaseSettings.autoSelectOnKnobTurn}
                onChange={(e) =>
                  onChaseSettingsChange({
                    ...chaseSettings,
                    autoSelectOnKnobTurn: e.target.checked,
                  })
                }
                className="rounded border-zinc-600 bg-zinc-950 accent-amber-400"
              />
              <span>Auto-select lane &amp; reload Nocturn LEDs on K1–K8 turn</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={chaseSettings.autoDetectChannel}
                onChange={(e) =>
                  onChaseSettingsChange({
                    ...chaseSettings,
                    autoDetectChannel: e.target.checked,
                  })
                }
                className="rounded border-zinc-600 bg-zinc-950 accent-amber-400"
              />
              <span>Auto-match incoming Nocturn MIDI channel (fixes 0-idx 13 → Ch 14 / 0xBD)</span>
            </label>
          </div>
        </div>

        {/* Crossfader Bar (8-bit, seq [72, 73]) */}
        <div className="pt-4 border-t border-zinc-800 flex flex-col md:flex-row md:items-center gap-4">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-medium text-zinc-300 whitespace-nowrap">Crossfader</span>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-950 border border-zinc-800">
              {([
                { id: 'swing', label: 'Swing' },
                { id: 'masterVolume', label: 'Master' },
                { id: 'fxMix', label: 'FX Return' },
              ] as { id: CrossfaderTarget; label: string }[]).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onXfaderTargetChange(opt.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    xfaderTarget === opt.id
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={255}
            value={xfaderValue}
            onChange={(e) => onXfaderChange(Number(e.target.value))}
            aria-label="Crossfader"
            className="flex-1 h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-400"
          />

          <div className="font-mono tabular-nums text-xs text-zinc-400 whitespace-nowrap shrink-0">
            seq [72, 73] · {xfaderValue} / 255
          </div>
        </div>
      </div>

      {/* Full 8 x 16 Pattern Matrix Overview */}
      <div className="rounded-xl bg-zinc-900 border border-zinc-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-zinc-100">All 8 Sample Lanes</h3>
          <span className="text-xs text-zinc-400">
            Click any lane to select it and push its 16 steps to the Nocturn LEDs.
          </span>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[780px] p-3 space-y-1.5">
            {tracks.map((track) => {
              const isSelected = track.index === selectedSample;
              return (
                <div
                  key={track.index}
                  className={`grid grid-cols-[170px_repeat(16,minmax(0,1fr))] gap-1 items-center rounded-lg p-1 ${
                    isSelected ? 'bg-zinc-800/70' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSample(track.index, true)}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-md text-left text-xs ${
                      isSelected
                        ? 'text-amber-200 font-semibold'
                        : track.muted
                          ? 'text-zinc-500 line-through'
                          : 'text-zinc-300 hover:text-zinc-100'
                    }`}
                  >
                    <span className="truncate">
                      K{track.index + 1} · {track.customSampleName ? track.customSampleName.replace(/\.[^.]+$/, '') : track.name}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] text-zinc-500 ml-1 shrink-0">
                      {activeAttr.formatValue(track.params[activeAttr.key])}
                    </span>
                  </button>

                  {track.steps.map((isOn, stepIdx) => {
                    const isCurrent = visiblePlayhead === stepIdx;
                    const velPct = Math.max(25, Math.round(((track.velocities[stepIdx] ?? 96) / 127) * 100));
                    const quarterDivider = stepIdx > 0 && stepIdx % 4 === 0 ? 'ml-1' : '';
                    return (
                      <button
                        key={stepIdx}
                        type="button"
                        onClick={() => onToggleStep(track.index, stepIdx)}
                        aria-label={`${track.name} step ${stepIdx + 1}`}
                        className={`h-7 rounded relative overflow-hidden ${quarterDivider} ${
                          isOn && isCurrent
                            ? 'bg-amber-200'
                            : isOn
                              ? track.muted
                                ? 'bg-zinc-700'
                                : 'bg-zinc-900 border border-amber-500/60 hover:border-amber-300'
                              : isCurrent
                                ? 'bg-zinc-600'
                                : stepIdx % 4 === 0
                                  ? 'bg-zinc-800 hover:bg-zinc-700'
                                  : 'bg-zinc-950 hover:bg-zinc-800 border border-zinc-800/80'
                        }`}
                      >
                        {isOn && !isCurrent && (
                          <div
                            className={`absolute inset-x-0 bottom-0 ${
                              track.muted ? 'bg-zinc-500' : 'bg-amber-500/85'
                            }`}
                            style={{ height: `${velPct}%` }}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Exact autocrap Hardware MIDI Map Footer Reference */}
      <div className="px-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-zinc-500">
        <span>Out Ch {chaseSettings.midiOutChannel} ({outStatusHex})</span>
        <span>K1–K8: CC 64–71 (In/LED)</span>
        <span>Touch: CC 95–102</span>
        <span>Steps B1–B16: CC 112–127 (In/LED)</span>
        <span>Speed Dial: CC 74 / LED 80</span>
        <span>Push: CC 81</span>
        <span>XFader: seq [72, 73]</span>
      </div>
    </div>
  );
};

export const StepSequencerTab = memo(StepSequencerTabInner);
