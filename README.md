# Novation Nocturn Autocrap — Step Sequencer & MIDI Workbench

**Current Version:** `1.3.0`

Turn the classic **Novation Nocturn** USB MIDI controller (via the `autocrap` driver bridge) into a **16-step drum machine & sample sequencer**, alongside a virtual hardware debugger, JSON mapping editor, and macOS LaunchDaemon generator.

## Features (v1.3.0)

### Nocturn Step Sequencer
- **Fixed Hardware MIDI OUT & Auto-Channel Matching**:
  - Rust `autocrap` configs use **0-indexed** MIDI channels (`"channel": 13` = status byte `0xBD`, i.e. MIDI **Channel 14** in 1-indexed notation). The sequencer now defaults to **Channel 14 (`0xBD`)**, auto-matches whatever channel arrives from your real Nocturn, and lets you manually choose `Ch 1–16` and `LED ON Val` (`127` or `1`).
  - Automatically prefers any Web MIDI output port matching `autocrap` or `nocturn`.
- **Reliable Clear-Then-Set LED Sync & Running Light**:
  - Switching sample lanes (`K1`–`K8`) or pressing **Sync LEDs** always turns **OFF all 16 button LEDs (`CC 112–127 = 0`) first**, then lights **only the active steps** of that sample lane, plus syncs all 8 knob LED rings (`CC 64–71`) and the Speed Dial ring (`CC 80`).
  - Configurable **USB Pace** (`0–8 ms`, default `2 ms`) prevents packet drops on `autocrap` USB endpoint `0x02` during bulk LED refreshes.
  - **Running Light** defaults to *Pulse On* (sweeps a crisp bright playhead LED across the Nocturn buttons and restores the true step state cleanly using the **Blink Gate** slider).
- **Zero-Stutter Web Audio Engine**:
  - Upgraded from JS `setTimeout` ticks to a **sample-accurate Web Audio lookahead scheduler** (`audioContext.currentTime` scheduled ahead every `25 ms`), keeping timing rock solid while turning knobs or pushing buttons.
  - Removed expensive CSS `drop-shadow` SVG filters from all 9 rotary encoders and throttled Signal Monitor log updates so dragging knobs never stalls audio.
- **Auto-Select Sample Lane on Knob Turn (`K1`–`K8`)**: Turning any encoder (`K1`–`K8`) automatically selects that sample lane and reloads its 16 steps onto the Nocturn button LEDs.
- **Per-Step Velocity (`12–127`)**: Clean velocity bars under the 16 step buttons (with Accent removed as requested).
- **Saving Patterns (`localStorage` + JSON Export/Import)**: Save, load, delete, export, and import full 8-track patterns (steps, velocities, mutes, ADSR/FX settings, BPM, swing).
- **8 Loadable Sample Lanes (`K1`–`K8`) & Speed Dial Attributes (`CC 74 / 80`)**: Built-in Web Audio drum kit + custom audio file upload (`WAV`/`MP3`/`OGG`) with *Volume, ADSR Attack, ADSR Decay, ADSR Sustain, ADSR Release, Filter Cutoff, FX Reverb, FX Delay*.

### Autocrap MIDI / OSC Workbench
- **Virtual Controller & Signal Monitor**: Inspect raw USB interrupt packets, MIDI CC hex bytes, and OSC addresses.
- **Config & Mappings Editor**: Includes the original repository configs (`nocturn-midi.json`, `nocturn-osc.json`, `nocturn-osc-raw.json`), expanded mapping table, startup trace, and JSON download.
- **macOS LaunchDaemon Generator**: Customize and download `com.doerd.novationnocturn.plist` and the `novationNocturn` wrapper script, plus simulate the 10-file log rotation rule.

## Hardware MIDI Map (`nocturn-midi.json`)

| Control | Direction | CC / Sequence | Sequencer Function |
| --- | --- | --- | --- |
| `K1`–`K8` Encoders | In / Out (LED Ring) | `CC 64–71` | Edit active attribute, auto-select sample lane, clear & load 16-step LEDs |
| `K1`–`K8` Touch | In | `CC 95–102` | Select active sample lane & refresh step LEDs |
| `B1`–`B16` Buttons | In / Out (LED) | `CC 112–127` | Toggle steps 1–16 with instant MIDI OUT & running light playhead |
| `speedDial` | In / Out (LED Ring) | `CC 74` / `CC 80` | Cycle knob attribute (8 parameters) & sync rings |
| `speedDialButton` | In | `CC 81` | Play / Stop transport |
| `speedDialTouch` | In | `CC 82` | Tracked in signal monitor |
| `xfader` | In | `[72, 73]` (8-bit) | Control Swing, Master Volume, or FX Return |

## Changelog

### `1.3.0` — 2026-12-29
- **Fixed**: Nocturn MIDI OUT LED feedback and **Sync LEDs** — defaulted output channel to `Ch 14 (0xBD)` to match Rust `autocrap`'s 0-indexed `"channel": 13`, added auto-detect channel matching from incoming hardware MIDI messages, auto-selected `autocrap`/`nocturn` output ports, added manual `MIDI Out Ch` and `LED ON Val` (`127`/`1`) controls, and implemented paced **clear-all (`0`) → light-active** 16-LED sync with configurable `USB Pace` (`0–8 ms`).
- **Fixed**: Eliminated audio stuttering/latency when turning knobs or pressing steps by switching to a sample-accurate Web Audio lookahead scheduler (`audioContext.currentTime`), removing heavy SVG `drop-shadow` filters across all 9 encoders, memoizing components, and batch-throttling Signal Monitor log updates.
- **Removed**: Per-step **Accent** mode, buttons, and filter/gain boost per user feedback (clean per-step **Velocity** bars retained).
- **Updated**: Defaulted Running Light chase mode to **Running Light (Pulse On)** and bumped version to `1.3.0`.

### `1.2.0` — 2026-12-29
- **Added**: Per-step velocity bars (`12–127`) and TR-8S accent flags (accent later removed in `1.3.0`).
- **Added**: Local `localStorage` **Saved Patterns** bank with JSON Export/Import.
- **Added**: Auto-select sample lane on `K1`–`K8` turn, instant MIDI OUT logging, and adjustable LED Chase / Test LED Sweep controls.

### `1.1.0` — 2026-12-29
- **Added**: Standalone Web Audio **Novation Nocturn Step Sequencer** prototype using the `autocrap` MIDI protocol.
- **Added**: 8 sample lanes (`K1`–`K8`) with built-in TR synth kit, custom audio upload, and Speed Dial 8-attribute switching.

### `1.0.0` — 2026-12-29
- **Added**: Migrated legacy macOS `novationNocturnAutocrapOSX` repository into a React + TypeScript + Vite web application.

## Original Credits
Forked from https://github.com/ahihi/autocrap — thanks to [ahihi](https://github.com/ahihi) for the original `autocrap` driver.
