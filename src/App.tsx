import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Radio, Sliders } from 'lucide-react';
import { INITIAL_PLIST_SETTINGS, PRESET_CONFIGS } from './data/presets';
import {
  DEFAULT_LED_CHASE_SETTINGS,
  DEFAULT_STEP_VELOCITY,
  KNOB_ATTRIBUTES,
  NOCTURN_MIDI,
  PATTERN_PRESETS,
  createInitialTracks,
} from './data/sequencerPresets';
import { drumEngine } from './audio/drumEngine';
import type {
  AutocrapConfig,
  ExpandedControl,
  PlistSettings,
  PresetKey,
  SignalLogEntry,
} from './types/autocrap';
import type {
  CrossfaderTarget,
  KnobAttribute,
  LedChaseSettings,
  SampleTrack,
  SavedPattern,
} from './types/sequencer';
import {
  buildMidiBytes,
  expandConfigMappings,
  formatHexByte,
  getOscOutAddr,
  isMidiInterface,
} from './utils/mappingEngine';
import { StepSequencerTab } from './components/StepSequencerTab';
import { NocturnHardware } from './components/NocturnHardware';
import { SignalMonitor } from './components/SignalMonitor';
import { ConfigEditorTab } from './components/ConfigEditorTab';
import { LaunchDaemonTab } from './components/LaunchDaemonTab';

type TabKey = 'sequencer' | 'controller' | 'config' | 'daemon';

const APP_VERSION = '1.3.0';
const SAVED_PATTERNS_KEY = 'nocturn_saved_patterns_v1';
const CHASE_SETTINGS_KEY = 'nocturn_led_chase_v2';
const MAX_LOGS = 48;

function nowTimeLabel(): string {
  const d = new Date();
  return d.toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

function loadSavedPatterns(): SavedPattern[] {
  try {
    const raw = window.localStorage.getItem(SAVED_PATTERNS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedPattern[]) : [];
  } catch {
    return [];
  }
}

function loadChaseSettings(): LedChaseSettings {
  try {
    const raw = window.localStorage.getItem(CHASE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_LED_CHASE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<LedChaseSettings>;
    return {
      mode:
        parsed.mode === 'invert' ||
        parsed.mode === 'pulseOn' ||
        parsed.mode === 'offOnly' ||
        parsed.mode === 'off'
          ? parsed.mode
          : DEFAULT_LED_CHASE_SETTINGS.mode,
      gatePercent:
        typeof parsed.gatePercent === 'number'
          ? Math.max(15, Math.min(95, parsed.gatePercent))
          : DEFAULT_LED_CHASE_SETTINGS.gatePercent,
      autoSelectOnKnobTurn:
        typeof parsed.autoSelectOnKnobTurn === 'boolean'
          ? parsed.autoSelectOnKnobTurn
          : DEFAULT_LED_CHASE_SETTINGS.autoSelectOnKnobTurn,
      syncOnEveryEvent:
        typeof parsed.syncOnEveryEvent === 'boolean'
          ? parsed.syncOnEveryEvent
          : DEFAULT_LED_CHASE_SETTINGS.syncOnEveryEvent,
      midiOutChannel:
        typeof parsed.midiOutChannel === 'number'
          ? Math.max(1, Math.min(16, Math.round(parsed.midiOutChannel)))
          : DEFAULT_LED_CHASE_SETTINGS.midiOutChannel,
      autoDetectChannel:
        typeof parsed.autoDetectChannel === 'boolean'
          ? parsed.autoDetectChannel
          : DEFAULT_LED_CHASE_SETTINGS.autoDetectChannel,
      ledOnValue: parsed.ledOnValue === 1 ? 1 : 127,
      paceMs:
        typeof parsed.paceMs === 'number'
          ? Math.max(0, Math.min(8, Math.round(parsed.paceMs)))
          : DEFAULT_LED_CHASE_SETTINGS.paceMs,
    };
  } catch {
    return { ...DEFAULT_LED_CHASE_SETTINGS };
  }
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('sequencer');
  const [presetKey, setPresetKey] = useState<PresetKey>('nocturn-midi');
  const [config, setConfig] = useState<AutocrapConfig>(PRESET_CONFIGS['nocturn-midi'].config);
  const [configJson, setConfigJson] = useState<string>(() =>
    JSON.stringify(PRESET_CONFIGS['nocturn-midi'].config, null, 2)
  );
  const [configError, setConfigError] = useState<string | null>(null);

  // Step Sequencer state (8 samples K1-K8, 16 steps B1-B16, 8 Speed Dial attributes)
  const [tracks, setTracks] = useState<SampleTrack[]>(() => createInitialTracks());
  const [selectedSample, setSelectedSample] = useState<number>(0);
  const [selectedAttrIndex, setSelectedAttrIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentStep, setCurrentStep] = useState<number>(-1);
  const [sweepStep, setSweepStep] = useState<number>(-1);
  const [bpm, setBpm] = useState<number>(PATTERN_PRESETS[0].bpm);
  const [swing, setSwing] = useState<number>(PATTERN_PRESETS[0].swing);
  const [patternPresetId, setPatternPresetId] = useState<string>(PATTERN_PRESETS[0].id);
  const [xfaderTarget, setXfaderTarget] = useState<CrossfaderTarget>('swing');
  const [chaseSettings, setChaseSettings] = useState<LedChaseSettings>(() => loadChaseSettings());
  const [savedPatterns, setSavedPatterns] = useState<SavedPattern[]>(() => loadSavedPatterns());

  // Raw Virtual Controller state
  const [knobValues, setKnobValues] = useState<number[]>(() => [24, 48, 64, 90, 110, 52, 76, 32]);
  const [knobTouches, setKnobTouches] = useState<boolean[]>(() => Array(8).fill(false));
  const [buttonStates, setButtonStates] = useState<boolean[]>(() => {
    const arr = Array(16).fill(false);
    arr[0] = true;
    arr[3] = true;
    arr[8] = true;
    return arr;
  });
  const [speedDialValue, setSpeedDialValue] = useState(64);
  const [speedDialTouched, setSpeedDialTouched] = useState(false);
  const [speedDialButton, setSpeedDialButton] = useState(false);
  const [xfaderValue, setXfaderValue] = useState(48);
  const [xfaderTouched, setXfaderTouched] = useState(false);

  // Throttled Signal Monitor logs (prevents UI log updates from starving Web Audio)
  const [logs, setLogs] = useState<SignalLogEntry[]>([]);
  const pendingLogsRef = useRef<SignalLogEntry[]>([]);
  const logFlushTimerRef = useRef<number | null>(null);

  const [plistSettings, setPlistSettings] = useState<PlistSettings>(INITIAL_PLIST_SETTINGS);

  // Web MIDI API state
  const [midiSupported] = useState<boolean>(
    () => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
  );
  const [midiOutputs, setMidiOutputs] = useState<MIDIOutput[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState<string>('');
  const [detectedMidiInfo, setDetectedMidiInfo] = useState<string | null>(null);
  const [midiNotice, setMidiNotice] = useState<string | null>(null);

  const logSeqRef = useRef(0);
  const tracksRef = useRef(tracks);
  const selectedSampleRef = useRef(selectedSample);
  const selectedAttrIndexRef = useRef(selectedAttrIndex);
  const bpmRef = useRef(bpm);
  const swingRef = useRef(swing);
  const isPlayingRef = useRef(isPlaying);
  const midiOutputsRef = useRef(midiOutputs);
  const selectedOutputIdRef = useRef(selectedOutputId);
  const chaseSettingsRef = useRef(chaseSettings);
  const xfaderTargetRef = useRef(xfaderTarget);
  const activeTabRef = useRef(activeTab);

  // Paced LED sync & running light timers
  const ledQueueTimersRef = useRef<number[]>([]);
  const visualTimersRef = useRef<number[]>([]);
  const gateRestoreTimersRef = useRef<number[]>([]);
  const sweepTimerRef = useRef<number | null>(null);
  const xfaderCoarseRef = useRef<number>(0);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => {
    selectedSampleRef.current = selectedSample;
  }, [selectedSample]);
  useEffect(() => {
    selectedAttrIndexRef.current = selectedAttrIndex;
  }, [selectedAttrIndex]);
  useEffect(() => {
    bpmRef.current = bpm;
    drumEngine.setBpm(bpm);
  }, [bpm]);
  useEffect(() => {
    swingRef.current = swing;
  }, [swing]);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  useEffect(() => {
    midiOutputsRef.current = midiOutputs;
  }, [midiOutputs]);
  useEffect(() => {
    selectedOutputIdRef.current = selectedOutputId;
  }, [selectedOutputId]);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  useEffect(() => {
    chaseSettingsRef.current = chaseSettings;
    try {
      window.localStorage.setItem(CHASE_SETTINGS_KEY, JSON.stringify(chaseSettings));
    } catch {
      // Ignore storage quota errors
    }
  }, [chaseSettings]);
  useEffect(() => {
    try {
      window.localStorage.setItem(SAVED_PATTERNS_KEY, JSON.stringify(savedPatterns));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedPatterns]);
  useEffect(() => {
    xfaderTargetRef.current = xfaderTarget;
  }, [xfaderTarget]);

  const clearLedQueue = useCallback(() => {
    for (const id of ledQueueTimersRef.current) window.clearTimeout(id);
    ledQueueTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearLedQueue();
      for (const id of visualTimersRef.current) window.clearTimeout(id);
      for (const id of gateRestoreTimersRef.current) window.clearTimeout(id);
      if (sweepTimerRef.current !== null) window.clearTimeout(sweepTimerRef.current);
      if (logFlushTimerRef.current !== null) window.clearTimeout(logFlushTimerRef.current);
    };
  }, [clearLedQueue]);

  const controls = useMemo(() => expandConfigMappings(config), [config]);
  const interfaceMode: 'Midi' | 'Osc' = isMidiInterface(config) ? 'Midi' : 'Osc';
  const oscOutAddr = getOscOutAddr(config);

  const findControl = useCallback(
    (name: string): ExpandedControl | undefined => controls.find((c) => c.name === name),
    [controls]
  );

  // Batch log flushes (at most once per 90ms) so fast knob drags never stall Web Audio
  const enqueueLog = useCallback((entry: SignalLogEntry) => {
    pendingLogsRef.current.unshift(entry);
    if (pendingLogsRef.current.length > MAX_LOGS) {
      pendingLogsRef.current.length = MAX_LOGS;
    }
    if (logFlushTimerRef.current !== null) return;
    logFlushTimerRef.current = window.setTimeout(() => {
      logFlushTimerRef.current = null;
      const batch = pendingLogsRef.current;
      pendingLogsRef.current = [];
      if (batch.length === 0) return;
      setLogs((prev) => [...batch, ...prev].slice(0, MAX_LOGS));
    }, 90);
  }, []);

  const handleClearLogs = useCallback(() => {
    pendingLogsRef.current = [];
    setLogs([]);
  }, []);

  // Direct MIDI CC write using the exact configured/auto-detected output channel (1..16)
  const sendMidiCc = useCallback((ccNum: number, value: number, channelOverride?: number) => {
    const outId = selectedOutputIdRef.current;
    if (!outId) return;
    const out = midiOutputsRef.current.find((o) => o.id === outId);
    if (!out) return;
    const ch = channelOverride ?? chaseSettingsRef.current.midiOutChannel;
    const bytes = buildMidiBytes(ch, ccNum, Math.max(0, Math.min(127, Math.round(value))));
    try {
      out.send(bytes);
    } catch {
      // Device may have disconnected
    }
  }, []);

  const pushLog = useCallback(
    (
      direction: 'IN' | 'OUT',
      ctrl: ExpandedControl | undefined,
      fallbackName: string,
      value: number,
      rawDelta?: number,
      overrideCcNum?: number,
      channelOverride?: number
    ) => {
      const name = ctrl?.name ?? fallbackName;
      const oscAddr = ctrl?.oscAddr ?? `/${fallbackName}`;
      const endpoint =
        direction === 'IN'
          ? `EP ${formatHexByte(128 + config.in_endpoint)}`
          : `EP ${formatHexByte(config.out_endpoint)}`;

      const midiChannel =
        channelOverride ??
        (direction === 'OUT'
          ? chaseSettingsRef.current.midiOutChannel
          : ctrl?.midiChannel ?? chaseSettingsRef.current.midiOutChannel);
      const midiNum = overrideCcNum ?? ctrl?.midiNum ?? ctrl?.ctrlInNum ?? 0;
      const ccVal =
        ctrl?.logicType === 'EightBitLogic'
          ? value >> 1
          : Math.max(0, Math.min(127, Math.round(value)));
      const [status, d1, d2] = buildMidiBytes(midiChannel, midiNum, ccVal);

      if (direction === 'IN' && activeTabRef.current === 'controller') {
        sendMidiCc(midiNum, ccVal, midiChannel);
      }

      const rawVal = rawDelta !== undefined && ctrl?.mode === 'Raw' ? rawDelta : value;
      const rawPacket = ctrl?.ctrlInSequence
        ? `${endpoint} seq[${ctrl.ctrlInSequence.join(',')}] = ${value}`
        : `${endpoint} #${direction === 'IN' ? ctrl?.ctrlInNum ?? '?' : overrideCcNum ?? ctrl?.ctrlOutNum ?? '?'} = ${rawVal}`;

      const midiSummary = `Ch ${midiChannel} ${ctrl?.midiKind ?? 'Cc'} #${midiNum} = ${ccVal} [${formatHexByte(status)} ${formatHexByte(d1)} ${formatHexByte(d2)}]`;
      const oscSummary =
        ctrl?.logicType === 'EightBitLogic'
          ? `${oscAddr} ${value} (norm ${(value / 255).toFixed(3)}) -> ${oscOutAddr}`
          : `${oscAddr} ${rawVal} -> ${oscOutAddr}`;

      logSeqRef.current += 1;
      enqueueLog({
        id: `${logSeqRef.current}-${name}`,
        timestamp: nowTimeLabel(),
        direction,
        controlName: name,
        oscAddr,
        rawPacket,
        midiSummary,
        oscSummary,
        value: rawVal,
        endpoint,
      });
    },
    [config.in_endpoint, config.out_endpoint, enqueueLog, oscOutAddr, sendMidiCc]
  );

  // Send MIDI OUT immediately to Nocturn AND log it visibly in Signal Monitor
  const sendAndLogMidiOut = useCallback(
    (ccNum: number, value: number, label: string, ctrl?: ExpandedControl) => {
      const clamped = Math.max(0, Math.min(127, Math.round(value)));
      const ch = chaseSettingsRef.current.midiOutChannel;
      sendMidiCc(ccNum, clamped, ch);
      pushLog('OUT', ctrl, label, clamped, undefined, ccNum, ch);
    },
    [pushLog, sendMidiCc]
  );

  /**
   * Reliable hardware Nocturn LED sync:
   * 1) Clear ALL 16 button LEDs (CC 112..127 = 0) so no stale step stays lit.
   * 2) Light ONLY the active steps of the chosen sample lane (ledOnValue = 127 or 1).
   * 3) Update all 8 encoder LED rings (CC 64..71) and Speed Dial ring (CC 80).
   * Uses configurable USB packet pacing (default 2ms) so autocrap EP 0x02 doesn't drop bursts.
   */
  const syncHardwareLeds = useCallback(
    (sampleIdx: number, attrIdx: number, allTracks: SampleTrack[], logSummary = false) => {
      const track = allTracks[sampleIdx];
      if (!track) return;
      const attr = KNOB_ATTRIBUTES[attrIdx];
      const { paceMs, ledOnValue, midiOutChannel } = chaseSettingsRef.current;

      clearLedQueue();

      const messages: Array<[number, number]> = [];
      // Step 1: Turn OFF all 16 button LEDs first
      for (let s = 0; s < 16; s++) {
        messages.push([NOCTURN_MIDI.buttonOutBase + s, 0]);
      }
      // Step 2: Turn ON only active steps for this sample lane
      for (let s = 0; s < 16; s++) {
        if (track.steps[s]) {
          messages.push([NOCTURN_MIDI.buttonOutBase + s, ledOnValue]);
        }
      }
      // Step 3: Update all 8 knob LED rings for current Speed Dial attribute
      for (let k = 0; k < 8; k++) {
        messages.push([NOCTURN_MIDI.knobOutBase + k, allTracks[k].params[attr.key]]);
      }
      // Step 4: Update Speed Dial LED collar
      const dialLed = Math.round((attrIdx / (KNOB_ATTRIBUTES.length - 1)) * 127);
      messages.push([NOCTURN_MIDI.speedDialOut, dialLed]);

      if (paceMs <= 0) {
        for (const [cc, val] of messages) {
          sendMidiCc(cc, val, midiOutChannel);
        }
      } else {
        messages.forEach(([cc, val], i) => {
          const timerId = window.setTimeout(() => {
            sendMidiCc(cc, val, midiOutChannel);
          }, i * paceMs);
          ledQueueTimersRef.current.push(timerId);
        });
      }

      if (logSummary) {
        const activeCount = track.steps.filter(Boolean).length;
        const portName =
          midiOutputsRef.current.find((o) => o.id === selectedOutputIdRef.current)?.name ??
          'no MIDI port';
        pushLog(
          'OUT',
          undefined,
          `Clear+Sync K${sampleIdx + 1} (${activeCount} on → ${portName})`,
          activeCount,
          undefined,
          NOCTURN_MIDI.buttonOutBase,
          midiOutChannel
        );
      }
    },
    [clearLedQueue, pushLog, sendMidiCc]
  );

  // Sample-accurate Web Audio lookahead scheduler (eliminates stuttering during knob drags & MIDI bursts)
  useEffect(() => {
    if (!isPlaying) {
      for (const id of visualTimersRef.current) window.clearTimeout(id);
      visualTimersRef.current = [];
      for (const id of gateRestoreTimersRef.current) window.clearTimeout(id);
      gateRestoreTimersRef.current = [];
      setCurrentStep(-1);
      // Restore active sample's static step LEDs on stop
      if (selectedOutputIdRef.current) {
        const t = tracksRef.current[selectedSampleRef.current];
        const { ledOnValue, midiOutChannel } = chaseSettingsRef.current;
        if (t) {
          for (let s = 0; s < 16; s++) {
            sendMidiCc(NOCTURN_MIDI.buttonOutBase + s, t.steps[s] ? ledOnValue : 0, midiOutChannel);
          }
        }
      }
      return;
    }

    const ctx = drumEngine.unlock();
    drumEngine.setBpm(bpmRef.current);

    let nextNoteTime = ctx.currentTime + 0.04;
    let step = 0;
    const scheduleAheadSec = 0.11;
    const lookaheadMs = 25;

    const scheduleStep = (stepIdx: number, noteTimeSec: number, stepDurSec: number) => {
      const allTracks = tracksRef.current;
      // 1. Schedule Web Audio hits directly on the audio hardware clock
      for (const track of allTracks) {
        if (!track.muted && track.steps[stepIdx]) {
          drumEngine.triggerAt(
            track,
            noteTimeSec,
            track.velocities[stepIdx] ?? DEFAULT_STEP_VELOCITY
          );
        }
      }

      // 2. Schedule synchronized UI playhead + Nocturn hardware running light
      const delayMs = Math.max(0, (noteTimeSec - ctx.currentTime) * 1000);
      const visualId = window.setTimeout(() => {
        if (!isPlayingRef.current) return;
        setCurrentStep(stepIdx);

        const chase = chaseSettingsRef.current;
        const activeTrack = tracksRef.current[selectedSampleRef.current];
        if (chase.mode !== 'off' && selectedOutputIdRef.current && activeTrack) {
          const isCurrentOn = activeTrack.steps[stepIdx];
          const shouldBlink =
            chase.mode === 'invert' ||
            chase.mode === 'pulseOn' ||
            (chase.mode === 'offOnly' && !isCurrentOn);

          if (shouldBlink) {
            const blinkVal =
              chase.mode === 'pulseOn'
                ? chase.ledOnValue
                : isCurrentOn
                  ? 0
                  : chase.ledOnValue;
            sendMidiCc(NOCTURN_MIDI.buttonOutBase + stepIdx, blinkVal, chase.midiOutChannel);

            const gateMs = Math.max(20, stepDurSec * 1000 * (chase.gatePercent / 100));
            const restoreId = window.setTimeout(() => {
              const latestTrack = tracksRef.current[selectedSampleRef.current];
              if (!latestTrack) return;
              const latestChase = chaseSettingsRef.current;
              sendMidiCc(
                NOCTURN_MIDI.buttonOutBase + stepIdx,
                latestTrack.steps[stepIdx] ? latestChase.ledOnValue : 0,
                latestChase.midiOutChannel
              );
            }, gateMs);
            gateRestoreTimersRef.current.push(restoreId);
            if (gateRestoreTimersRef.current.length > 32) {
              gateRestoreTimersRef.current.shift();
            }
          }
        }
      }, delayMs);

      visualTimersRef.current.push(visualId);
      if (visualTimersRef.current.length > 32) {
        visualTimersRef.current.shift();
      }
    };

    const intervalId = window.setInterval(() => {
      while (nextNoteTime < ctx.currentTime + scheduleAheadSec) {
        const sixteenthSec = 60 / Math.max(40, bpmRef.current) / 4;
        const swingRatio = swingRef.current / 100;
        const isEven = step % 2 === 0;
        const stepDurSec = Math.max(
          0.04,
          isEven
            ? sixteenthSec * (1 + swingRatio * 0.5)
            : sixteenthSec * (1 - swingRatio * 0.5)
        );
        scheduleStep(step, nextNoteTime, stepDurSec);
        nextNoteTime += stepDurSec;
        step = (step + 1) % 16;
      }
    }, lookaheadMs);

    return () => {
      window.clearInterval(intervalId);
      for (const id of visualTimersRef.current) window.clearTimeout(id);
      visualTimersRef.current = [];
      for (const id of gateRestoreTimersRef.current) window.clearTimeout(id);
      gateRestoreTimersRef.current = [];
    };
  }, [isPlaying, sendMidiCc]);

  // Spacebar transport shortcut (ignored inside form inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      drumEngine.unlock();
      setIsPlaying((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectSample = useCallback(
    (index: number, triggerSound = false) => {
      if (selectedSampleRef.current !== index) {
        selectedSampleRef.current = index;
        setSelectedSample(index);
      }
      const track = tracksRef.current[index];
      if (track) {
        syncHardwareLeds(index, selectedAttrIndexRef.current, tracksRef.current, true);
        if (triggerSound) {
          drumEngine.trigger(track, 0, 108);
        }
      }
    },
    [syncHardwareLeds]
  );

  const handleTogglePlay = useCallback(() => {
    drumEngine.unlock();
    setIsPlaying((prev) => !prev);
  }, []);

  const handleToggleStep = useCallback(
    (trackIndex: number, stepIndex: number) => {
      const ctrl = findControl(`button${stepIndex}`);
      const nextTracks = tracksRef.current.map((track) => {
        if (track.index !== trackIndex) return track;
        const nextSteps = track.steps.map((val, i) => (i === stepIndex ? !val : val));
        return { ...track, steps: nextSteps };
      });
      tracksRef.current = nextTracks;
      setTracks(nextTracks);

      const isOn = nextTracks[trackIndex]?.steps[stepIndex] ?? false;
      const ledVal = isOn ? chaseSettingsRef.current.ledOnValue : 0;
      pushLog('IN', ctrl, `button${stepIndex}`, ledVal);
      if (trackIndex === selectedSampleRef.current) {
        sendAndLogMidiOut(
          NOCTURN_MIDI.buttonOutBase + stepIndex,
          ledVal,
          `button${stepIndex} LED`,
          ctrl
        );
      }
    },
    [findControl, pushLog, sendAndLogMidiOut]
  );

  const handleVelocityChange = useCallback(
    (trackIndex: number, stepIndex: number, velocity: number) => {
      const clamped = Math.max(12, Math.min(127, Math.round(velocity)));
      setTracks((prev) =>
        prev.map((track) => {
          if (track.index !== trackIndex) return track;
          if (track.velocities[stepIndex] === clamped) return track;
          const nextVelocities = track.velocities.map((v, i) => (i === stepIndex ? clamped : v));
          return { ...track, velocities: nextVelocities };
        })
      );
    },
    []
  );

  // Turning a knob K1..K8 auto-selects its sample lane, clears + reloads Nocturn step LEDs, and sends LED ring feedback
  const handleKnobParamChange = useCallback(
    (trackIndex: number, attr: KnobAttribute, value: number, delta: number) => {
      const clamped = Math.max(0, Math.min(127, value));
      const updatedTracks = tracksRef.current.map((track) =>
        track.index === trackIndex
          ? { ...track, params: { ...track.params, [attr]: clamped } }
          : track
      );
      tracksRef.current = updatedTracks;
      setTracks(updatedTracks);

      const ctrl = findControl(`knob${trackIndex}`);
      sendMidiCc(NOCTURN_MIDI.knobOutBase + trackIndex, clamped);
      pushLog('IN', ctrl, `knob${trackIndex}`, clamped, delta);
      pushLog(
        'OUT',
        ctrl,
        `knob${trackIndex} LED`,
        clamped,
        undefined,
        NOCTURN_MIDI.knobOutBase + trackIndex,
        chaseSettingsRef.current.midiOutChannel
      );

      if (
        chaseSettingsRef.current.autoSelectOnKnobTurn &&
        selectedSampleRef.current !== trackIndex
      ) {
        selectedSampleRef.current = trackIndex;
        setSelectedSample(trackIndex);
        syncHardwareLeds(trackIndex, selectedAttrIndexRef.current, updatedTracks, true);
      }
    },
    [findControl, pushLog, sendMidiCc, syncHardwareLeds]
  );

  const handleSequencerXfader = useCallback(
    (val: number) => {
      const clamped = Math.max(0, Math.min(255, Math.round(val)));
      setXfaderValue(clamped);
      const target = xfaderTargetRef.current;
      if (target === 'swing') {
        setSwing(Math.round((clamped / 255) * 65));
      } else if (target === 'masterVolume') {
        drumEngine.setMasterVolume(clamped / 255);
      } else {
        drumEngine.setFxReturn(clamped / 255);
      }
      pushLog('IN', findControl('xfader'), 'xfader', clamped);
    },
    [findControl, pushLog]
  );

  const handleTestLedSweep = useCallback(() => {
    if (sweepTimerRef.current !== null) {
      window.clearTimeout(sweepTimerRef.current);
      sweepTimerRef.current = null;
    }
    clearLedQueue();

    // Clear all 16 Nocturn LEDs first
    for (let s = 0; s < 16; s++) {
      sendMidiCc(NOCTURN_MIDI.buttonOutBase + s, 0);
    }

    let step = 0;
    const runSweep = () => {
      const chase = chaseSettingsRef.current;
      if (step > 0) {
        sendMidiCc(NOCTURN_MIDI.buttonOutBase + (step - 1), 0, chase.midiOutChannel);
      }
      if (step >= 16) {
        setSweepStep(-1);
        sweepTimerRef.current = null;
        syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, tracksRef.current, true);
        return;
      }

      setSweepStep(step);
      sendAndLogMidiOut(
        NOCTURN_MIDI.buttonOutBase + step,
        chase.ledOnValue,
        `LED sweep step ${step + 1}`,
        findControl(`button${step}`)
      );
      step += 1;
      sweepTimerRef.current = window.setTimeout(runSweep, 80);
    };

    sweepTimerRef.current = window.setTimeout(runSweep, 20);
  }, [clearLedQueue, findControl, sendAndLogMidiOut, sendMidiCc, syncHardwareLeds]);

  const handleSavePattern = useCallback(
    (name: string) => {
      const entry: SavedPattern = {
        id: `pat-${Date.now()}`,
        name,
        savedAt: new Date().toISOString(),
        bpm,
        swing,
        tracks: tracksRef.current.map((t) => ({
          index: t.index,
          muted: t.muted,
          steps: [...t.steps],
          velocities: [...t.velocities],
          params: { ...t.params },
        })),
      };
      setSavedPatterns((prev) => [entry, ...prev]);
      setMidiNotice(`Saved pattern "${name}" locally.`);
    },
    [bpm, swing]
  );

  const handleLoadSavedPattern = useCallback(
    (id: string) => {
      const found = savedPatterns.find((p) => p.id === id);
      if (!found) return;
      setBpm(found.bpm);
      setSwing(found.swing);
      const nextTracks = tracksRef.current.map((track) => {
        const saved = found.tracks.find((st) => st.index === track.index);
        if (!saved) return track;
        return {
          ...track,
          muted: saved.muted,
          steps: [...saved.steps],
          velocities: [...saved.velocities],
          params: { ...saved.params },
        };
      });
      tracksRef.current = nextTracks;
      setTracks(nextTracks);
      syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, nextTracks, true);
      setMidiNotice(`Loaded pattern "${found.name}".`);
    },
    [savedPatterns, syncHardwareLeds]
  );

  const handleDeleteSavedPattern = useCallback((id: string) => {
    setSavedPatterns((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleImportPatterns = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) {
        setMidiNotice('Invalid pattern bank file: expected a JSON array of patterns.');
        return;
      }
      const valid = parsed.filter(
        (item) => item && typeof item.name === 'string' && Array.isArray(item.tracks)
      ) as SavedPattern[];
      if (valid.length === 0) {
        setMidiNotice('No valid patterns found in the selected file.');
        return;
      }
      setSavedPatterns((prev) => [...valid, ...prev]);
      setMidiNotice(`Imported ${valid.length} pattern${valid.length === 1 ? '' : 's'} from "${file.name}".`);
    } catch {
      setMidiNotice(`Could not parse "${file.name}" as JSON.`);
    }
  }, []);

  const handleConnectMidi = async () => {
    if (!midiSupported) {
      setMidiNotice('Web MIDI is unavailable in this browser. The software sequencer and audio engine still work normally.');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      const outputs = Array.from(access.outputs.values());
      setMidiOutputs(outputs);

      // Prefer the port named "autocrap" or "nocturn" automatically
      const preferredOut =
        outputs.find((o) => /autocrap|nocturn/i.test(o.name ?? '')) ?? outputs[0];

      if (preferredOut) {
        selectedOutputIdRef.current = preferredOut.id;
        setSelectedOutputId(preferredOut.id);
        setMidiNotice(null);
        // Push initial LEDs to hardware right after connecting
        syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, tracksRef.current, true);
      } else {
        setMidiNotice('No hardware or virtual MIDI output ports detected. Start autocrap first to expose the virtual "autocrap" port.');
      }

      access.inputs.forEach((input) => {
        input.onmidimessage = (event) => {
          const data = event.data;
          if (!data || data.length < 3) return;
          const [status, num, val] = data;
          const msgType = status & 0xf0;
          if (msgType !== 0xb0) return;

          // Auto-detect exact incoming hardware MIDI channel (0-indexed -> 1-indexed)
          const inCh = (status & 0x0f) + 1;
          setDetectedMidiInfo(`Ch ${inCh} (${formatHexByte(status)}) · CC ${num} = ${val}`);
          if (
            chaseSettingsRef.current.autoDetectChannel &&
            chaseSettingsRef.current.midiOutChannel !== inCh
          ) {
            const nextSettings = { ...chaseSettingsRef.current, midiOutChannel: inCh };
            chaseSettingsRef.current = nextSettings;
            setChaseSettings(nextSettings);
          }

          // Also match output port name if input comes from "autocrap" / "nocturn"
          const matchingOut = midiOutputsRef.current.find(
            (o) => o.name && input.name && o.name === input.name
          );
          if (matchingOut && selectedOutputIdRef.current !== matchingOut.id) {
            selectedOutputIdRef.current = matchingOut.id;
            setSelectedOutputId(matchingOut.id);
          }

          // 1. K1-K8 Encoders (CC 64..71) -> adjust active attribute + auto-select lane + reload Nocturn LEDs
          if (num >= NOCTURN_MIDI.knobInBase && num < NOCTURN_MIDI.knobInBase + 8) {
            const idx = num - NOCTURN_MIDI.knobInBase;
            const attr = KNOB_ATTRIBUTES[selectedAttrIndexRef.current].key;
            const updatedTracks = tracksRef.current.map((track) =>
              track.index === idx
                ? { ...track, params: { ...track.params, [attr]: val } }
                : track
            );
            tracksRef.current = updatedTracks;
            setTracks(updatedTracks);

            const ctrl = findControl(`knob${idx}`);
            pushLog('IN', ctrl, `knob${idx}`, val, undefined, num, inCh);
            sendAndLogMidiOut(NOCTURN_MIDI.knobOutBase + idx, val, `knob${idx} LED`, ctrl);

            if (
              chaseSettingsRef.current.autoSelectOnKnobTurn &&
              selectedSampleRef.current !== idx
            ) {
              selectedSampleRef.current = idx;
              setSelectedSample(idx);
              syncHardwareLeds(idx, selectedAttrIndexRef.current, updatedTracks, true);
            }
            return;
          }

          // 2. K1-K8 Touch sensors (CC 95..102 in nocturn-midi.json)
          if (num >= NOCTURN_MIDI.knobTouchBase && num < NOCTURN_MIDI.knobTouchBase + 8) {
            const idx = num - NOCTURN_MIDI.knobTouchBase;
            const isTouched = val >= 64;
            if (isTouched && selectedSampleRef.current !== idx) {
              selectedSampleRef.current = idx;
              setSelectedSample(idx);
              syncHardwareLeds(idx, selectedAttrIndexRef.current, tracksRef.current, true);
              const t = tracksRef.current[idx];
              if (t && !isPlayingRef.current) drumEngine.trigger(t, 0, 108);
            }
            pushLog('IN', findControl(`knob${idx}Touch`), `knob${idx}Touch`, val, undefined, num, inCh);
            return;
          }

          // 3. 16 Step Buttons B1-B16 (CC 112..127) -> toggle step + echo LED OUT
          if (num >= NOCTURN_MIDI.buttonInBase && num < NOCTURN_MIDI.buttonInBase + 16) {
            const stepIdx = num - NOCTURN_MIDI.buttonInBase;
            const activeSample = selectedSampleRef.current;
            const ctrl = findControl(`button${stepIdx}`);
            let nextLed = 0;

            const updatedTracks = tracksRef.current.map((track) => {
              if (track.index !== activeSample) return track;
              const nextSteps = [...track.steps];
              nextSteps[stepIdx] = !nextSteps[stepIdx];
              nextLed = nextSteps[stepIdx] ? chaseSettingsRef.current.ledOnValue : 0;
              return { ...track, steps: nextSteps };
            });
            tracksRef.current = updatedTracks;
            setTracks(updatedTracks);

            pushLog('IN', ctrl, `button${stepIdx}`, val, undefined, num, inCh);
            sendAndLogMidiOut(
              NOCTURN_MIDI.buttonOutBase + stepIdx,
              nextLed,
              `button${stepIdx} LED`,
              ctrl
            );
            return;
          }

          // 4. Speed Dial Encoder (CC 74) -> Cycle 8 Knob Attributes + echo ring LED CC 80
          if (num === NOCTURN_MIDI.speedDialIn) {
            const attrIdx = Math.min(
              KNOB_ATTRIBUTES.length - 1,
              Math.floor((val / 128) * KNOB_ATTRIBUTES.length)
            );
            const changed = attrIdx !== selectedAttrIndexRef.current;
            selectedAttrIndexRef.current = attrIdx;
            setSelectedAttrIndex(attrIdx);
            setSpeedDialValue(val);
            const ctrl = findControl('speedDial');
            pushLog('IN', ctrl, 'speedDial', val, undefined, num, inCh);
            const dialLed = Math.round((attrIdx / (KNOB_ATTRIBUTES.length - 1)) * 127);
            sendAndLogMidiOut(NOCTURN_MIDI.speedDialOut, dialLed, 'speedDial LED', ctrl);
            if (changed) {
              syncHardwareLeds(selectedSampleRef.current, attrIdx, tracksRef.current, true);
            }
            return;
          }

          // 5. Speed Dial Push Button (CC 81) -> Play / Stop
          if (num === NOCTURN_MIDI.speedDialButtonIn) {
            const pressed = val >= 64;
            setSpeedDialButton(pressed);
            if (pressed) {
              drumEngine.unlock();
              setIsPlaying((prev) => !prev);
            }
            pushLog('IN', findControl('speedDialButton'), 'speedDialButton', val, undefined, num, inCh);
            return;
          }

          // 6. Crossfader 8-bit sequence [72, 73]
          if (num === NOCTURN_MIDI.xfaderCoarseIn) {
            xfaderCoarseRef.current = val;
            handleSequencerXfader(val * 2);
            return;
          }
          if (num === NOCTURN_MIDI.xfaderFineIn) {
            const combined = Math.min(255, xfaderCoarseRef.current * 2 + (val >= 64 ? 1 : 0));
            handleSequencerXfader(combined);
          }
        };
      });
    } catch {
      setMidiNotice('MIDI access permission was blocked by the browser or iframe policy.');
    }
  };

  const handleSelectPreset = useCallback((key: PresetKey) => {
    const nextConfig = PRESET_CONFIGS[key].config;
    setPresetKey(key);
    setConfig(nextConfig);
    setConfigJson(JSON.stringify(nextConfig, null, 2));
    setConfigError(null);
    setPlistSettings((prev) => ({
      ...prev,
      configPath: `/path/to/bin/autocrap/config/${PRESET_CONFIGS[key].filename}`,
    }));
  }, []);

  const handleConfigJsonChange = useCallback((raw: string) => {
    setConfigJson(raw);
    try {
      const parsed = JSON.parse(raw) as AutocrapConfig;
      if (!parsed || !Array.isArray(parsed.mappings) || !parsed.interface) {
        setConfigError('Config must include "interface" and "mappings" array.');
        return;
      }
      setConfig(parsed);
      setConfigError(null);
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Unable to parse JSON.');
    }
  }, []);

  const handleSelectPatternPreset = useCallback(
    (id: string) => {
      const preset = PATTERN_PRESETS.find((p) => p.id === id);
      if (!preset) return;
      setPatternPresetId(id);
      setBpm(preset.bpm);
      setSwing(preset.swing);
      const nextTracks = tracksRef.current.map((track, idx) => {
        const steps = [...(preset.patterns[idx] ?? Array(16).fill(false))];
        const velocities = steps.map((on, sIdx) =>
          preset.velocities?.[idx]?.[sIdx] ?? (on && sIdx % 4 === 0 ? 114 : DEFAULT_STEP_VELOCITY)
        );
        return { ...track, steps, velocities };
      });
      tracksRef.current = nextTracks;
      setTracks(nextTracks);
      syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, nextTracks, true);
    },
    [syncHardwareLeds]
  );

  const handleLoadSampleFile = useCallback(async (trackIndex: number, file: File) => {
    try {
      const loadedName = await drumEngine.loadCustomSample(trackIndex, file);
      setTracks((prev) =>
        prev.map((track) =>
          track.index === trackIndex ? { ...track, customSampleName: loadedName } : track
        )
      );
      setMidiNotice(`Loaded custom sample "${loadedName}" into K${trackIndex + 1}.`);
    } catch {
      setMidiNotice(`Could not decode audio file "${file.name}". Please use WAV, MP3, or OGG.`);
    }
  }, []);

  const handleResetSampleFile = useCallback((trackIndex: number) => {
    drumEngine.clearCustomSample(trackIndex);
    setTracks((prev) =>
      prev.map((track) =>
        track.index === trackIndex ? { ...track, customSampleName: null } : track
      )
    );
  }, []);

  const handleSpeedDialSequencerChange = useCallback(
    (nextVal: number, delta: number) => {
      setSpeedDialValue(nextVal);
      const nextIdx = Math.min(
        KNOB_ATTRIBUTES.length - 1,
        Math.max(0, Math.round((nextVal / 127) * (KNOB_ATTRIBUTES.length - 1)))
      );
      const ctrl = findControl('speedDial');
      pushLog('IN', ctrl, 'speedDial', nextVal, delta);
      const dialLed = Math.round((nextIdx / (KNOB_ATTRIBUTES.length - 1)) * 127);
      sendAndLogMidiOut(NOCTURN_MIDI.speedDialOut, dialLed, 'speedDial LED', ctrl);

      if (nextIdx !== selectedAttrIndexRef.current) {
        selectedAttrIndexRef.current = nextIdx;
        setSelectedAttrIndex(nextIdx);
        syncHardwareLeds(selectedSampleRef.current, nextIdx, tracksRef.current, true);
      }
    },
    [findControl, pushLog, sendAndLogMidiOut, syncHardwareLeds]
  );

  const handleSequencerSpeedDialButton = useCallback(
    (pressed: boolean) => {
      setSpeedDialButton(pressed);
      if (pressed) {
        handleTogglePlay();
      }
      pushLog('IN', findControl('speedDialButton'), 'speedDialButton', pressed ? 127 : 0);
    },
    [findControl, handleTogglePlay, pushLog]
  );

  const handleSelectAttrIndex = useCallback(
    (idx: number) => {
      selectedAttrIndexRef.current = idx;
      setSelectedAttrIndex(idx);
      const dialLed = Math.round((idx / (KNOB_ATTRIBUTES.length - 1)) * 127);
      sendAndLogMidiOut(
        NOCTURN_MIDI.speedDialOut,
        dialLed,
        'speedDial LED',
        findControl('speedDial')
      );
      syncHardwareLeds(selectedSampleRef.current, idx, tracksRef.current, true);
    },
    [findControl, sendAndLogMidiOut, syncHardwareLeds]
  );

  const handleToggleMute = useCallback((idx: number) => {
    setTracks((prev) =>
      prev.map((t) => (t.index === idx ? { ...t, muted: !t.muted } : t))
    );
  }, []);

  const handleClearTrack = useCallback(
    (idx: number) => {
      const nextTracks = tracksRef.current.map((t) =>
        t.index === idx ? { ...t, steps: Array(16).fill(false) } : t
      );
      tracksRef.current = nextTracks;
      setTracks(nextTracks);
      if (idx === selectedSampleRef.current) {
        syncHardwareLeds(idx, selectedAttrIndexRef.current, nextTracks, true);
      }
    },
    [syncHardwareLeds]
  );

  const handleSyncAllLeds = useCallback(() => {
    syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, tracksRef.current, true);
  }, [syncHardwareLeds]);

  const handleAuditionSample = useCallback((idx: number) => {
    const t = tracksRef.current[idx];
    if (t) drumEngine.trigger(t, 0, 108);
  }, []);

  // Handlers for Virtual Controller tab
  const handleKnobChange = useCallback(
    (index: number, nextValue: number, delta: number) => {
      setKnobValues((prev) => prev.map((v, i) => (i === index ? nextValue : v)));
      pushLog('IN', findControl(`knob${index}`), `knob${index}`, nextValue, delta);
    },
    [findControl, pushLog]
  );

  const handleKnobTouch = useCallback(
    (index: number, touched: boolean) => {
      setKnobTouches((prev) => prev.map((t, i) => (i === index ? touched : t)));
      const ctrl = findControl(`knob${index}Touch`) ?? findControl(`knobTouch${index}`);
      pushLog('IN', ctrl, ctrl?.name ?? `knob${index}Touch`, touched ? 127 : 0);
    },
    [findControl, pushLog]
  );

  const handleButtonPress = useCallback(
    (index: number, pressed: boolean) => {
      const ctrl = findControl(`button${index}`);
      if (ctrl?.mode === 'Raw') {
        setButtonStates((prev) => prev.map((s, i) => (i === index ? pressed : s)));
        pushLog('IN', ctrl, `button${index}`, pressed ? 127 : 0);
        return;
      }
      if (!pressed) return;
      setButtonStates((prev) => {
        const next = !prev[index];
        pushLog('IN', ctrl, `button${index}`, next ? 127 : 0);
        return prev.map((s, i) => (i === index ? next : s));
      });
    },
    [findControl, pushLog]
  );

  const handleSpeedDialChange = useCallback(
    (nextValue: number, delta: number) => {
      setSpeedDialValue(nextValue);
      pushLog('IN', findControl('speedDial'), 'speedDial', nextValue, delta);
    },
    [findControl, pushLog]
  );

  const handleSpeedDialTouch = useCallback(
    (touched: boolean) => {
      setSpeedDialTouched(touched);
      const ctrl = findControl('speedDialTouch');
      if (ctrl) {
        pushLog('IN', ctrl, 'speedDialTouch', touched ? 127 : 0);
      }
    },
    [findControl, pushLog]
  );

  const handleSpeedDialButton = useCallback(
    (pressed: boolean) => {
      setSpeedDialButton(pressed);
      pushLog('IN', findControl('speedDialButton'), 'speedDialButton', pressed ? 127 : 0);
    },
    [findControl, pushLog]
  );

  const handleXfaderChange = useCallback(
    (nextValue: number) => {
      setXfaderValue(nextValue);
      pushLog('IN', findControl('xfader'), 'xfader', nextValue);
    },
    [findControl, pushLog]
  );

  const handleXfaderTouch = useCallback(
    (touched: boolean) => {
      setXfaderTouched(touched);
      pushLog('IN', findControl('xfaderTouch'), 'xfaderTouch', touched ? 127 : 0);
    },
    [findControl, pushLog]
  );

  const handleResetAll = useCallback(() => {
    setKnobValues(Array(8).fill(0));
    setButtonStates(Array(16).fill(false));
    setSpeedDialValue(0);
    setXfaderValue(0);
  }, []);

  const handleSimulateFeedback = useCallback(() => {
    const nextKnobs = Array.from({ length: 8 }, () => Math.floor(Math.random() * 128));
    const nextButtons = Array.from({ length: 16 }, () => Math.random() > 0.55);
    const nextSpeed = Math.floor(Math.random() * 128);
    setKnobValues(nextKnobs);
    setButtonStates(nextButtons);
    setSpeedDialValue(nextSpeed);

    pushLog('OUT', findControl('knob0'), 'knob0', nextKnobs[0]);
    pushLog('OUT', findControl('button0'), 'button0', nextButtons[0] ? 127 : 0);
    pushLog('OUT', findControl('speedDial'), 'speedDial', nextSpeed);
  }, [findControl, pushLog]);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-zinc-800 bg-zinc-950/95 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('sequencer')}
            className="text-base font-semibold tracking-tight text-zinc-100 whitespace-nowrap shrink-0 flex items-center gap-2"
          >
            <Sliders className="w-4 h-4 text-amber-400" />
            <span>Novation Nocturn</span>
          </button>

          {/* Zone 2: Navigation Links */}
          <nav className="flex items-center gap-5 overflow-x-auto text-sm font-medium">
            {([
              { id: 'sequencer', label: 'Sequencer' },
              { id: 'controller', label: 'Controller' },
              { id: 'config', label: 'Config' },
              { id: 'daemon', label: 'Daemon' },
            ] as { id: TabKey; label: string }[]).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? 'border-amber-400 text-zinc-100'
                    : 'border-transparent text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {midiOutputs.length > 0 ? (
              <select
                value={selectedOutputId}
                onChange={(e) => {
                  const id = e.target.value;
                  selectedOutputIdRef.current = id;
                  setSelectedOutputId(id);
                  syncHardwareLeds(selectedSampleRef.current, selectedAttrIndexRef.current, tracksRef.current, true);
                }}
                aria-label="MIDI Output Port"
                className="text-xs font-mono bg-zinc-900 border border-amber-400/50 rounded-lg px-3 py-2 text-amber-200 focus:outline-none max-w-[180px] truncate"
              >
                {midiOutputs.map((out) => (
                  <option key={out.id} value={out.id}>
                    {out.name ?? out.id}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={handleConnectMidi}
                className="inline-flex items-center gap-1.5 text-xs font-medium px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 transition-colors whitespace-nowrap shrink-0"
              >
                <Radio className="w-3.5 h-3.5 text-amber-400" />
                Connect MIDI
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl w-full mx-auto px-4 md:px-6 py-5 space-y-5 flex-1">
        {midiNotice && (
          <div className="text-xs px-4 py-2.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 flex items-center justify-between gap-3">
            <span>{midiNotice}</span>
            <button
              type="button"
              onClick={() => setMidiNotice(null)}
              className="text-zinc-400 hover:text-zinc-100 shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'sequencer' && (
          <>
            <StepSequencerTab
              tracks={tracks}
              selectedSample={selectedSample}
              selectedAttrIndex={selectedAttrIndex}
              isPlaying={isPlaying}
              currentStep={currentStep}
              sweepStep={sweepStep}
              bpm={bpm}
              swing={swing}
              xfaderValue={xfaderValue}
              xfaderTarget={xfaderTarget}
              presetId={patternPresetId}
              chaseSettings={chaseSettings}
              savedPatterns={savedPatterns}
              hasMidiOutput={midiOutputs.length > 0}
              detectedMidiInfo={detectedMidiInfo}
              speedDialTouched={speedDialTouched}
              speedDialButton={speedDialButton}
              onTogglePlay={handleTogglePlay}
              onSelectSample={handleSelectSample}
              onSelectAttrIndex={handleSelectAttrIndex}
              onKnobParamChange={handleKnobParamChange}
              onKnobTouchChange={handleKnobTouch}
              onToggleStep={handleToggleStep}
              onVelocityChange={handleVelocityChange}
              onToggleMute={handleToggleMute}
              onClearTrack={handleClearTrack}
              onLoadSampleFile={handleLoadSampleFile}
              onResetSampleFile={handleResetSampleFile}
              onBpmChange={setBpm}
              onSwingChange={setSwing}
              onXfaderChange={handleSequencerXfader}
              onXfaderTargetChange={setXfaderTarget}
              onSelectPreset={handleSelectPatternPreset}
              onChaseSettingsChange={setChaseSettings}
              onSyncAllLeds={handleSyncAllLeds}
              onTestLedSweep={handleTestLedSweep}
              onSavePattern={handleSavePattern}
              onLoadSavedPattern={handleLoadSavedPattern}
              onDeleteSavedPattern={handleDeleteSavedPattern}
              onImportPatterns={handleImportPatterns}
              onSpeedDialChange={handleSpeedDialSequencerChange}
              onSpeedDialTouch={handleSpeedDialTouch}
              onSpeedDialButton={handleSequencerSpeedDialButton}
              onAuditionSample={handleAuditionSample}
            />
            <SignalMonitor
              logs={logs}
              onClear={handleClearLogs}
              interfaceMode={interfaceMode}
            />
          </>
        )}

        {activeTab === 'controller' && (
          <>
            <NocturnHardware
              controls={controls}
              knobValues={knobValues}
              knobTouches={knobTouches}
              buttonStates={buttonStates}
              speedDialValue={speedDialValue}
              speedDialTouched={speedDialTouched}
              speedDialButton={speedDialButton}
              xfaderValue={xfaderValue}
              xfaderTouched={xfaderTouched}
              onKnobChange={handleKnobChange}
              onKnobTouch={handleKnobTouch}
              onButtonPress={handleButtonPress}
              onSpeedDialChange={handleSpeedDialChange}
              onSpeedDialTouch={handleSpeedDialTouch}
              onSpeedDialButton={handleSpeedDialButton}
              onXfaderChange={handleXfaderChange}
              onXfaderTouch={handleXfaderTouch}
              onResetAll={handleResetAll}
              onSimulateFeedback={handleSimulateFeedback}
              interfaceMode={interfaceMode}
            />
            <SignalMonitor
              logs={logs}
              onClear={handleClearLogs}
              interfaceMode={interfaceMode}
            />
          </>
        )}

        {activeTab === 'config' && (
          <ConfigEditorTab
            presetKey={presetKey}
            configJson={configJson}
            configError={configError}
            config={config}
            controls={controls}
            onSelectPreset={handleSelectPreset}
            onConfigJsonChange={handleConfigJsonChange}
            onResetPreset={() => handleSelectPreset(presetKey)}
          />
        )}

        {activeTab === 'daemon' && (
          <LaunchDaemonTab settings={plistSettings} onChange={setPlistSettings} />
        )}
      </main>

      {/* Quiet Version Footer */}
      <footer className="border-t border-zinc-900 px-4 md:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
          <span>Novation Nocturn Autocrap Step Sequencer · v{APP_VERSION}</span>
          <span>Spacebar to play/stop · MIDI Out Ch {chaseSettings.midiOutChannel}</span>
        </div>
      </footer>
    </div>
  );
};

export default App;
