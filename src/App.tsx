import React, { useCallback, useMemo, useRef, useState } from 'react';
import { FileJson, Radio, Settings2, Sliders } from 'lucide-react';
import { INITIAL_PLIST_SETTINGS, PRESET_CONFIGS } from './data/presets';
import type {
  AutocrapConfig,
  ExpandedControl,
  PlistSettings,
  PresetKey,
  SignalLogEntry,
} from './types/autocrap';
import {
  buildMidiBytes,
  expandConfigMappings,
  formatHexByte,
  getOscOutAddr,
  isMidiInterface,
} from './utils/mappingEngine';
import { NocturnHardware } from './components/NocturnHardware';
import { SignalMonitor } from './components/SignalMonitor';
import { ConfigEditorTab } from './components/ConfigEditorTab';
import { LaunchDaemonTab } from './components/LaunchDaemonTab';

type TabKey = 'controller' | 'config' | 'daemon';

function nowTimeLabel(): string {
  const d = new Date();
  return d.toLocaleTimeString('en-GB', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('controller');
  const [presetKey, setPresetKey] = useState<PresetKey>('nocturn-midi');
  const [config, setConfig] = useState<AutocrapConfig>(PRESET_CONFIGS['nocturn-midi'].config);
  const [configJson, setConfigJson] = useState<string>(() =>
    JSON.stringify(PRESET_CONFIGS['nocturn-midi'].config, null, 2)
  );
  const [configError, setConfigError] = useState<string | null>(null);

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
  const [xfaderValue, setXfaderValue] = useState(128);
  const [xfaderTouched, setXfaderTouched] = useState(false);

  const [logs, setLogs] = useState<SignalLogEntry[]>([]);
  const [plistSettings, setPlistSettings] = useState<PlistSettings>(INITIAL_PLIST_SETTINGS);

  // Optional Web MIDI API state
  const [midiSupported] = useState<boolean>(
    () => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
  );
  const [midiOutputs, setMidiOutputs] = useState<MIDIOutput[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState<string>('');
  const [midiNotice, setMidiNotice] = useState<string | null>(null);
  const logSeqRef = useRef(0);

  const controls = useMemo(() => expandConfigMappings(config), [config]);
  const interfaceMode: 'Midi' | 'Osc' = isMidiInterface(config) ? 'Midi' : 'Osc';
  const oscOutAddr = getOscOutAddr(config);

  const findControl = useCallback(
    (name: string): ExpandedControl | undefined => controls.find((c) => c.name === name),
    [controls]
  );

  const pushLog = useCallback(
    (
      direction: 'IN' | 'OUT',
      ctrl: ExpandedControl | undefined,
      fallbackName: string,
      value: number,
      rawDelta?: number
    ) => {
      const name = ctrl?.name ?? fallbackName;
      const oscAddr = ctrl?.oscAddr ?? `/${fallbackName}`;
      const endpoint =
        direction === 'IN'
          ? `EP ${formatHexByte(128 + config.in_endpoint)}`
          : `EP ${formatHexByte(config.out_endpoint)}`;

      const midiChannel = ctrl?.midiChannel ?? 13;
      const midiNum = ctrl?.midiNum ?? ctrl?.ctrlInNum ?? 0;
      const ccVal = ctrl?.logicType === 'EightBitLogic' ? value >> 1 : Math.max(0, Math.min(127, value));
      const [status, d1, d2] = buildMidiBytes(midiChannel, midiNum, ccVal);

      if (direction === 'IN' && selectedOutputId) {
        const out = midiOutputs.find((o) => o.id === selectedOutputId);
        if (out) {
          try {
            out.send([status, d1, d2]);
          } catch {
            // Device may have disconnected
          }
        }
      }

      const rawVal = rawDelta !== undefined && ctrl?.mode === 'Raw' ? rawDelta : value;
      const rawPacket = ctrl?.ctrlInSequence
        ? `${endpoint} seq[${ctrl.ctrlInSequence.join(',')}] = ${value}`
        : `${endpoint} #${direction === 'IN' ? ctrl?.ctrlInNum ?? '?' : ctrl?.ctrlOutNum ?? '?'} = ${rawVal}`;

      const midiSummary = `Ch ${midiChannel} ${ctrl?.midiKind ?? 'Cc'} #${midiNum} = ${ccVal} [${formatHexByte(status)} ${formatHexByte(d1)} ${formatHexByte(d2)}]`;
      const oscSummary =
        ctrl?.logicType === 'EightBitLogic'
          ? `${oscAddr} ${value} (norm ${(value / 255).toFixed(3)}) -> ${oscOutAddr}`
          : `${oscAddr} ${rawVal} -> ${oscOutAddr}`;

      logSeqRef.current += 1;
      const entry: SignalLogEntry = {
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
      };
      setLogs((prev) => [entry, ...prev].slice(0, 120));
    },
    [config.in_endpoint, config.out_endpoint, midiOutputs, oscOutAddr, selectedOutputId]
  );

  const handleConnectMidi = async () => {
    if (!midiSupported) {
      setMidiNotice('Web MIDI is unavailable in this browser. Virtual signal monitor remains active.');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      const outputs = Array.from(access.outputs.values());
      setMidiOutputs(outputs);
      if (outputs.length > 0) {
        setSelectedOutputId(outputs[0].id);
        setMidiNotice(null);
      } else {
        setMidiNotice('No hardware or virtual MIDI output ports detected.');
      }

      access.inputs.forEach((input) => {
        input.onmidimessage = (event) => {
          const data = event.data;
          if (!data || data.length < 3) return;
          const [status, num, val] = data;
          const msgType = status & 0xf0;
          if (msgType !== 0xb0) return;

          const matched = controls.find((c) => c.midiNum === num);
          if (!matched) return;

          if (matched.name.startsWith('knob') && !matched.name.includes('Touch')) {
            const idx = Number(matched.name.replace('knob', ''));
            if (!Number.isNaN(idx) && idx >= 0 && idx < 8) {
              setKnobValues((prev) => prev.map((v, i) => (i === idx ? val : v)));
            }
          } else if (matched.name.startsWith('button')) {
            const idx = Number(matched.name.replace('button', ''));
            if (!Number.isNaN(idx) && idx >= 0 && idx < 16) {
              setButtonStates((prev) => prev.map((v, i) => (i === idx ? val >= 64 : v)));
            }
          } else if (matched.name === 'speedDial') {
            setSpeedDialValue(val);
          }
          pushLog('OUT', matched, matched.name, val);
        };
      });
    } catch {
      setMidiNotice('MIDI access permission was blocked by the browser or iframe policy.');
    }
  };

  const handleSelectPreset = (key: PresetKey) => {
    const nextConfig = PRESET_CONFIGS[key].config;
    setPresetKey(key);
    setConfig(nextConfig);
    setConfigJson(JSON.stringify(nextConfig, null, 2));
    setConfigError(null);
    setPlistSettings((prev) => ({
      ...prev,
      configPath: `/path/to/bin/autocrap/config/${PRESET_CONFIGS[key].filename}`,
    }));
  };

  const handleConfigJsonChange = (raw: string) => {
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
  };

  const handleResetPreset = () => {
    handleSelectPreset(presetKey);
  };

  const handleKnobChange = (index: number, nextValue: number, delta: number) => {
    setKnobValues((prev) => prev.map((v, i) => (i === index ? nextValue : v)));
    pushLog('IN', findControl(`knob${index}`), `knob${index}`, nextValue, delta);
  };

  const handleKnobTouch = (index: number, touched: boolean) => {
    setKnobTouches((prev) => prev.map((t, i) => (i === index ? touched : t)));
    const ctrl = findControl(`knob${index}Touch`) ?? findControl(`knobTouch${index}`);
    pushLog('IN', ctrl, ctrl?.name ?? `knob${index}Touch`, touched ? 127 : 0);
  };

  const handleButtonPress = (index: number, pressed: boolean) => {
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
  };

  const handleSpeedDialChange = (nextValue: number, delta: number) => {
    setSpeedDialValue(nextValue);
    pushLog('IN', findControl('speedDial'), 'speedDial', nextValue, delta);
  };

  const handleSpeedDialTouch = (touched: boolean) => {
    setSpeedDialTouched(touched);
    const ctrl = findControl('speedDialTouch');
    if (ctrl) {
      pushLog('IN', ctrl, 'speedDialTouch', touched ? 127 : 0);
    }
  };

  const handleSpeedDialButton = (pressed: boolean) => {
    setSpeedDialButton(pressed);
    pushLog('IN', findControl('speedDialButton'), 'speedDialButton', pressed ? 127 : 0);
  };

  const handleXfaderChange = (nextValue: number) => {
    setXfaderValue(nextValue);
    pushLog('IN', findControl('xfader'), 'xfader', nextValue);
  };

  const handleXfaderTouch = (touched: boolean) => {
    setXfaderTouched(touched);
    pushLog('IN', findControl('xfaderTouch'), 'xfaderTouch', touched ? 127 : 0);
  };

  const handleResetAll = () => {
    setKnobValues(Array(8).fill(0));
    setButtonStates(Array(16).fill(false));
    setSpeedDialValue(0);
    setXfaderValue(0);
  };

  const handleSimulateFeedback = () => {
    const nextKnobs = knobValues.map(() => Math.floor(Math.random() * 128));
    const nextButtons = buttonStates.map(() => Math.random() > 0.55);
    const nextSpeed = Math.floor(Math.random() * 128);
    setKnobValues(nextKnobs);
    setButtonStates(nextButtons);
    setSpeedDialValue(nextSpeed);

    pushLog('OUT', findControl('knob0'), 'knob0', nextKnobs[0]);
    pushLog('OUT', findControl('button0'), 'button0', nextButtons[0] ? 127 : 0);
    pushLog('OUT', findControl('speedDial'), 'speedDial', nextSpeed);
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Header */}
      <header className="border-b border-zinc-800 bg-zinc-950/90 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-400/40 flex items-center justify-center">
              <Sliders className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <h1 className="text-sm font-semibold text-zinc-100 leading-tight">
                Novation Nocturn Autocrap
              </h1>
              <p className="text-[11px] text-zinc-400 leading-tight">
                Web controller &amp; mapping workbench
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Quick Preset Selector */}
            <select
              value={presetKey}
              onChange={(e) => handleSelectPreset(e.target.value as PresetKey)}
              aria-label="Mapping preset"
              className="text-xs font-mono bg-zinc-900 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none focus:border-amber-400"
            >
              {(Object.keys(PRESET_CONFIGS) as PresetKey[]).map((key) => (
                <option key={key} value={key}>
                  {PRESET_CONFIGS[key].filename}
                </option>
              ))}
            </select>

            {/* Optional Web MIDI Output */}
            {midiOutputs.length > 0 ? (
              <select
                value={selectedOutputId}
                onChange={(e) => setSelectedOutputId(e.target.value)}
                aria-label="MIDI Output Port"
                className="text-xs font-mono bg-zinc-900 border border-emerald-500/50 rounded-lg px-2.5 py-1.5 text-emerald-300 focus:outline-none"
              >
                {midiOutputs.map((out) => (
                  <option key={out.id} value={out.id}>
                    MIDI: {out.name ?? out.id}
                  </option>
                ))}
              </select>
            ) : (
              <button
                type="button"
                onClick={handleConnectMidi}
                className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 transition-colors"
              >
                <Radio className="w-3.5 h-3.5 text-emerald-400" />
                Connect Web MIDI
              </button>
            )}
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-6xl mx-auto px-4 md:px-6 flex gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('controller')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'controller'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Virtual Controller
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('config')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'config'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            Config &amp; Mappings
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('daemon')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'daemon'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            macOS LaunchDaemon
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl mx-auto px-4 md:px-6 py-5 space-y-5">
        {midiNotice && (
          <div className="text-xs px-3.5 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-300 flex items-center justify-between gap-2">
            <span>{midiNotice}</span>
            <button
              type="button"
              onClick={() => setMidiNotice(null)}
              className="text-zinc-400 hover:text-zinc-100"
            >
              Dismiss
            </button>
          </div>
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
              onClear={() => setLogs([])}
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
            onResetPreset={handleResetPreset}
          />
        )}

        {activeTab === 'daemon' && (
          <LaunchDaemonTab settings={plistSettings} onChange={setPlistSettings} />
        )}
      </main>
    </div>
  );
};

export default App;
