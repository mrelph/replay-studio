# Narration release 2 (record one take) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A coach presses `Shift+N` (or a Record take button) once, plays, pauses, steps forward and draws while talking, and the take is saved as a chain of voice pieces that replay in the app and export to MP4 with continuous speech.

**Architecture:** A take is one audio recording plus a chain of `VoiceClip` pieces that point into it (`take: { id, offset, hold? }`); the recording is stored once under the take id. During the take a controller logs every stop (frame, arrival and leave moments on the recording's audio clock); when the take ends a pure function turns the log into pieces whose lengths come from the export's output timeline, so holds absorb every timing difference. In the app, take audio is decoded once and played by range through Web Audio, and a piece that follows the one already sounding carries on without a restart. For export, pieces that are contiguous in both the recording and the output are joined into one run, so an unedited take is one ffmpeg track.

**Tech Stack:** Electron 44, React 18, Zustand, TypeScript, Vitest (jsdom), ffmpeg-static 6, `MediaRecorder`, Web Audio (`AudioContext`, `decodeAudioData`, `AudioBufferSourceNode`). No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-26-narration-take-design.md` (release 1: `docs/superpowers/specs/2026-11-26-narration-design.md`)

## Global Constraints

- No new npm dependencies. No network use. Audio never leaves the machine.
- A project with no take must behave as 1.10.0: release 1 clips record, replay, save and export the same. With no voice at all the ffmpeg argv is unchanged. For a mix made only of release 1 clips the ffmpeg filter text per track is unchanged (`asetpts=PTS-STARTPTS,atrim=duration=…,adelay=delays=<ms>:all=1`). Existing tests pass unchanged except where a signature this plan changes forces an edit.
- The only two intended release 1 behaviour changes: (a) a recording is refused when the playback speed control is not 1x; (b) in the app a playing clip whose start is at or after a hold's time on that hold's frame sounds after the hold (the export already does this).
- An IPC channel touches `electron/main.ts`, `electron/preload.cjs` (live, CommonJS) and `src/types/electron.d.ts`; `dist-electron/preload.cjs` is a tracked identical copy. This plan adds no channel. Never edit `electron/preload.ts`.
- Theme colours come from tokens (`src/theme/tokens.css`); Tailwind alpha modifiers on token colours emit no CSS.
- Do not surface the hidden features (player tracker / YOLO, audience view, laser pointer).
- Exact values: shortcut action `video.voiceTake`, default `Shift+N`; take limit 600 s; a stop counts only when its hold is ≥ 0.2 s (`MIN_TAKE_HOLD_SECONDS`); a take with < 0.3 s of audio saves nothing; export caps 40 recordings and 400 pieces per exported clip, 400 duck windows, 64 MB of voice audio per encode job; project version `'1.6'`; in-app seam tolerance 0.25 s; export run fade 0.005 s; export sample rate 48000.
- Take pieces are exempt from `MIN_VOICE_SECONDS`, `MAX_VOICE_SECONDS` and the export's 0.05 s drop.
- Tests: run only the focused files for your task (`npx vitest run <files> --no-file-parallelism`). Never run the whole suite (25 minutes on this share) and never two vitest processes at once: check with `ps -axo command | grep '^node .*vitest' | grep -v grep`. Then `npm run typecheck` and `npx eslint <changed files>`.
- Electron cannot launch from `/Volumes/CodingProjects`. Anything run in Electron runs from a copy or worktree on local disk, with `--user-data-dir` in a scratch folder and `REPLAY_E2E_EXPORT_DIR` in a scratch folder; never the user's real profile or Downloads.
- Conventional commits; end each message with the `Co-Authored-By` line for your own model. No comments, docstrings or types added to code you did not change.

## Review Focus

1. The take ends without a clean stop (mic unplugged, 10-minute limit, video reaching its end): what was recorded up to then is saved as pieces, the indicator clears, no piece is left without audio. (Task 4)
2. A held step key or a pause shorter than 0.2 s: no hold, no lost or doubled audio; the pieces still tile the recording exactly. (Task 3)
3. One piece of a take deleted, then undo, redo and save/load: the other pieces still play from the right offsets and the recording is written once. (Tasks 2, 6)
4. A take partly outside the exported clip's in/out range, or running past the export's end: pieces outside are left out, the last one is cut, never an ffmpeg error. (Task 7)
5. A freeze or drawing added inside a take afterwards: later pieces stay on their pictures in the app and in the export; only the one playing piece the edit falls in is out of step. (Tasks 5, 7, 9)

---

### Task 1: Prove offset playback and the audio clock

The design requires this before anything else. It decides whether Tasks 4 and 5 can be built as written.

**Files:**
- Create: `src/voice/takeAudio.ts`, `src/voice/takeAudio.test.ts`, `scripts/spike-take-audio/` (spike page and Electron launcher; kept in the repo as the proof, not shipped)

**Interfaces:**
- Produces:
  - `startTakeRecorder(deps?: VoiceRecorderDeps & { createContext?: () => AudioContext }): Promise<TakeRecorder>` where `interface TakeRecorder extends VoiceRecorder { now(): number }`. The microphone stream is routed `MediaStreamAudioSourceNode → MediaStreamAudioDestinationNode → MediaRecorder`, so the recording is clocked by the context; `now()` is seconds on that clock since the recorder's `start` event (0 before it). `stop()` and `cancel()` also close the context. Reuse `startVoiceRecorder` from `./recorder` for everything else (pass it a `getUserMedia` that returns the destination stream, and release the real microphone tracks on stop/cancel/ended).
  - `decodeTakeAudio(key: string, blob: Blob): Promise<AudioBuffer | null>`: decoded once per key and cached; null when decoding fails. `clearTakeAudio(): void` drops the cache and stops every source.
  - `playTakeRange(key: string, offset: number, duration: number, onEnd?: () => void): { stop(): void; extend(duration: number): void; position(): number } | null`: plays `[offset, offset + duration)` of the decoded buffer; `position()` is the recording time now sounding; `extend` moves the end later without a restart; a 0.005 s gain ramp on start and stop. Null when the key is not decoded.
  - `setTakeAudioContextFactory(factory: (() => AudioContext) | null): void` test seam.

- [ ] **Step 1: Spike in this project's Electron.** A page that makes an oscillator click track (a 5 ms 1 kHz burst at context times 1.000, 30.000 and 60.000 s after `start`), records it through `startTakeRecorder`'s graph for 62 s, decodes the blob with `decodeAudioData`, and finds each burst's position in the decoded buffer. Print the three errors `position − scheduledTime` and the decoded length minus `now()` at stop.
- [ ] **Step 2: Acceptance.** Every error within ±0.020 s and the spread between the three within 0.010 s. A constant error larger than that is allowed only as a named constant `TAKE_CLOCK_OFFSET_SECONDS` subtracted in `now()`, with the measured numbers in the commit message. If the spread fails, stop and report BLOCKED with the numbers: the design's replay route does not hold.
- [ ] **Step 3: Write failing tests** in `takeAudio.test.ts` with a fake `AudioContext` (fake `currentTime`, `createBufferSource`, `createGain`, `decodeAudioData`):
  - `now()` is 0 before the recorder's start event and `ctx.currentTime − t0` after it.
  - `playTakeRange('k', 2, 1.5)` starts a source with `start(when, 2)` and stops it 1.5 s later; `extend(4)` moves the stop to 4 s after the start with no second source; `position()` returns `2 + elapsed`.
  - `decodeTakeAudio` decodes once for two calls with the same key; a rejected decode returns null and a later call tries again.
  - `stop()` calls `onEnd` once; the source ending by itself calls `onEnd` once.
- [ ] **Step 4: Run** `npx vitest run src/voice/takeAudio.test.ts --no-file-parallelism`. Expected: FAIL (module missing).
- [ ] **Step 5: Implement** `src/voice/takeAudio.ts`. Decode to the buffer `decodeAudioData` gives; if it has more than one channel, mix down to mono to keep the design's memory figure.
- [ ] **Step 6: Run** the test again. Expected: PASS. Then typecheck and eslint.
- [ ] **Step 7: Commit** `feat: take audio clock and range playback (with spike proof)`.

### Task 2: Take pieces in the model, store and undo

**Files:**
- Modify: `src/types/voice.ts`, `src/utils/voiceClips.ts`, `src/utils/voiceClips.test.ts`, `src/voice/voiceAudio.ts`, `src/stores/voiceStore.ts`, `src/stores/voiceStore.test.ts`

**Interfaces:**
- Produces:
  - `VoiceClip` gains `take?: { id: string; offset: number; hold?: number }`. `id` is the take id and the key its recording is stored under. `offset` is seconds into the recording. `duration` stays the piece's audio length. `hold` is set on frozen pieces only: the frame's hold in seconds (≤ `duration`).
  - `voiceAudioKey(clip: VoiceClip): string` = `clip.take?.id ?? clip.id`; `voiceHoldSeconds(clip: VoiceClip): number` = `clip.take?.hold ?? clip.duration`. Both in `src/utils/voiceClips.ts`.
  - `MIN_TAKE_HOLD_SECONDS = 0.2`, `MAX_TAKE_SECONDS = 600` in `src/utils/voiceClips.ts`.
  - `useVoiceStore` gains `addTake(pieces: VoiceClip[], audio: Blob): void`, `removeTake(takeId: string): void`.
  - `takeRange(pieces: VoiceClip[]): { start: number; end: number }`: `start` = smallest `startTime`; `end` = largest of `startTime` for frozen pieces and `startTime + duration` for playing pieces.

- [ ] **Step 1: Write failing tests.**
  - `voiceClips.test.ts`: `sanitizeVoiceClips` keeps a take piece with `duration: 0.04` and one with `duration: 500`; drops a take piece whose `take.offset` is negative or not finite, whose `take.id` is empty, or whose `hold` is negative or greater than `duration + 1e-6`; still drops a release 1 clip of 0.2 s. `frameHoldSeconds` and `voiceFreezes` use `voiceHoldSeconds` (a frozen piece `{ duration: 3, take: { hold: 2.5 } }` gives 2.5).
  - `voiceStore.test.ts`: `addTake` with three pieces over source range 4–9 s removes a release 1 playing clip at 3–5 s (partial overlap), a frozen clip at 6 s and a clip of an older take at 8 s, keeps a clip at 1–2 s and one at 9.5 s, and one `undo()` restores exactly the previous list; `addTake` stores the blob once under the take id; `remove(pieceId)` leaves the other pieces and `getVoiceAudio(takeId)` still returns the blob; `removeTake` removes every piece in one undo step and clears `selectedId` when it was one of them; `addTake([])` does nothing and saves no undo state; `addTake` after `replaceAll` raced it (generation changed) adds nothing.
- [ ] **Step 2: Run** `npx vitest run src/utils/voiceClips.test.ts src/stores/voiceStore.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement.** Overlap rule for `addTake`: an older clip is removed when its own range (`startTime` for frozen, `[startTime, startTime + duration]` for playing) intersects `takeRange(pieces)`, ends included. The frozen one-per-frame rule in `add` uses `voiceAudioKey`-independent logic as today. Audio blobs are never freed except by `clearVoiceAudio` (that is what keeps a recording while undo history can bring a piece back). `voiceStore.add` keeps storing under `clip.id`.
- [ ] **Step 4: Run** the tests. Expected: PASS. Typecheck, eslint.
- [ ] **Step 5: Commit** `feat: take pieces in the voice model and store`.

### Task 3: Turn a take's log into pieces (pure)

**Files:**
- Create: `src/voice/takePieces.ts`, `src/voice/takePieces.test.ts`

**Interfaces:**
- Consumes: `VoiceClip`, `MIN_TAKE_HOLD_SECONDS`, `buildOutputTimeline`, `FreezeAnnotationLike`, `SpeedStep`, `frameIndexAt`.
- Produces:
  ```ts
  export interface TakeStop { time: number; arrivedAt: number; leftAt: number; leftByPlay: boolean }
  export interface TakeLog {
    startedPlayingAt: number | null   // source time when the take began while playing, else null
    stops: TakeStop[]                 // in order; times are seconds on the recording's clock
    endedAt: number                   // total audio seconds
  }
  export function playOutSeconds(from: number, to: number, annotations: FreezeAnnotationLike[], fps: number, speedSteps?: SpeedStep[]): number
  export function buildTakePieces(log: TakeLog, playOut: (from: number, to: number) => number, fps: number, make: { takeId: string; mime: string; newId: () => string }): VoiceClip[]
  ```
  A stop's `time` is the frozen start time for its frame (Task 4 supplies it). The last stop of a take that ended while paused has `leftAt === endedAt` and `leftByPlay: false`.

- [ ] **Step 1: Write failing tests** (fps 30, `playOut = (a, b) => b - a` unless stated; helper `tiles(pieces, total)` asserts offsets start at 0, each piece's `offset + duration` equals the next piece's `offset` within 1e-9, and the last ends at `total`):
  - Started paused on 2.0, left by play at 3.0, paused on 5.0 at wall 6.1, take stopped at 8.0 → frozen `{startTime 2.0, offset 0, duration 3, hold 3}`, playing `{startTime 2.0, offset 3, duration 3}`, frozen `{startTime 5.0, offset 6, duration 2, hold 2}`. The second stop's piece starts at 6, not 6.1.
  - Started playing at 1.0, stopped by the coach at audio 4.0 with no stops → one playing piece `{startTime 1.0, offset 0, duration 4}`.
  - Step forward: paused on frame time `t0` for 2 s, stepped to the next frame, stayed 1.5 s, ended → frozen `{offset 0, duration 2 + 1/30, hold 2}`, frozen `{offset 2 + 1/30, duration 1.5 - 1/30, hold 1.5 - 1/30}`; no playing piece.
  - Held step key: stops on four consecutive frames, the middle two each 0.05 s → two frozen pieces only; `tiles` holds; the second piece's `offset` is the first's leave moment plus `playOut` over three frames.
  - Pause, play, pause again on the same frame → one frozen piece, no zero-length playing piece.
  - A short pause (0.1 s) in the middle of playing → one playing piece runs across it.
  - `playOut` longer than the real gap (an existing 2 s freeze between two stepped stops, second stop held only 1 s) → the second stop is folded into the first piece, no negative `hold`, `tiles` holds.
  - `endedAt` 0.2 → `[]`.
  - Every case: `tiles(pieces, log.endedAt)`, every frozen piece has `0.2 <= hold <= duration`, every piece has `take.id === 'T'` and a distinct `id`.
  - `playOutSeconds(1, 2, [], 30)` is 1; with a 2 s freeze annotation at 1.5 it is 3; with a freeze exactly on the `from` frame or the `to` frame it is 1; with a 0.5x speed step over 1–2 it is 2.
- [ ] **Step 2: Run** `npx vitest run src/voice/takePieces.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement.** The algorithm the tests do not fully determine:
  1. Merge consecutive stops on the same frame (`frameIndexAt(time, fps)`): first `arrivedAt`, last `leftAt`, last `leftByPlay`; the stretch between them counts as not played.
  2. Walk the stops keeping `prev` (the last kept stop, or the playing start) and `leave` (audio moment the export leaves `prev`: 0 at a playing start, else `prev`'s offset + hold), and `played` (true if any stop since `prev`, kept or folded, was left by play, or the take started playing and `prev` is the start).
  3. For a stop `s`: `offset = leave + playOut(prev.time, s.time)`, `hold = s.leftAt - offset`. If `s.leftAt - s.arrivedAt < 0.2` or `hold < 0.2`, fold it: it is not kept, `played ||= s.leftByPlay`, go on.
  4. A kept stop closes the stretch before it: if `played`, emit a playing piece `{ startTime: prev.time, offset: leave, duration: offset - leave }` (skip when that duration is 0); otherwise add `offset - leave` to the previous frozen piece's `duration`. Then emit the frozen piece `{ startTime: s.time, frozen: true, duration: hold, take: { id, offset, hold } }`.
  5. After the last stop, the audio left (`endedAt - leave`) becomes a playing piece from `prev.time` when `played` or when the take ended while playing (no stops, or the last stop has `leftByPlay: true`); otherwise it is added to the last frozen piece's `duration`.
  6. `playOutSeconds` = `buildOutputTimeline({ start: from, end: to }, freezes strictly between the two frames, fps, speedSteps, fps).duration`.
- [ ] **Step 4: Run** the test. Expected: PASS. Typecheck, eslint.
- [ ] **Step 5: Commit** `feat: build take pieces from a take log`.

### Task 4: Take recording controller

**Files:**
- Create: `src/voice/takeRecording.ts`, `src/voice/takeRecording.test.ts`
- Modify: `src/voice/voiceRecording.ts`, `src/voice/voiceRecording.test.ts`, `src/stores/videoStore.ts` (only if a probe is needed), `src/App.tsx` (`cancelTake` on load), `src/components/VideoPlayer/VideoPlayer.tsx` (`interceptPlay` returns false and plays no existing voice while a take runs), export dialogs' start path (refuse while a take runs)

**Interfaces:**
- Consumes: `startTakeRecorder`, `TakeRecorder` (Task 1); `addTake`, `MAX_TAKE_SECONDS` (Task 2); `buildTakePieces`, `playOutSeconds`, `TakeLog` (Task 3); `frozenStartTime` and `inAutoHold` (export them from `voiceRecording.ts`).
- Produces:
  - `useTakeRecording`: Zustand store `{ take: { startedAt: number } | null }` (`startedAt` is `Date.now()`, for the indicator).
  - `toggleTake(): Promise<void>`, `endTake(reason?: TakeEndReason): Promise<void>`, `cancelTake(): void`, `takeRunning(): boolean` (true from the start of the microphone wait until the pieces are saved).
  - `type TakeEndReason = 'user' | 'seek' | 'reverse' | 'speed' | 'video-end' | 'limit' | 'microphone'`.
- Ruling (differs from the spec's wording): loading a video or project while a take runs discards the take, because the project it belonged to is being replaced. `App.tsx` calls `cancelTake()` where it calls `cancelVoiceRecording()`, and toasts `Take discarded: a new video or project was loaded`.
  - `setTakeRecorderFactory(factory: ((onEnded: () => void) => Promise<TakeRecorder>) | null): void` test seam.

- [ ] **Step 1: Write failing tests** with a fake video element (EventTarget with `paused`, `currentTime`), a fake `TakeRecorder` whose `now()` the test advances, and the real stores:
  - Start is refused (nothing recorded, no microphone asked) when: no video; `reverseRate > 0`; shuttling; slow recording running; `exportRunning`; a release 1 recording running; `playbackRate !== 1` (toast `Set the speed to 1x to record`).
  - `beginVoiceRecording()` is refused while `takeRunning()`, and when `playbackRate !== 1` with the same toast.
  - Started paused; `play` at 3 s; `pause` at 6 s on a later frame; `toggleTake()` at 8 s → `addTake` receives three pieces (frozen, playing, frozen) and the recorder's blob; no toast.
  - Paused, seek to the next frame (`seeking` with frame +1 while paused), then stop → two frozen pieces, take still ran through the seek.
  - Each of these ends the take, saves what was recorded and toasts the reason: `seeking` to an earlier frame; `seeking` two or more frames ahead; any `seeking` while playing that is not the player's own snap back onto the frame it is holding; `reverseRate` going above 0; shuttle beginning; `playbackRate` changing; `ended`; the 600 s timer; the recorder's `onEnded` (toast `The microphone stopped: the take was saved up to there`).
  - A `seeking` to the same frame (the draw-frame snap) does not end the take and adds no stop.
  - The player's own hold during play (`autoHold` set, video paused by it) adds no stop; a user `pause` during that hold adds a stop whose `arrivedAt` is the moment the hold began.
  - Drawing during the player's own hold (`autoHold` cleared while the video stays paused, no `pause` event) adds a stop from the moment the hold began.
  - The out point reached without looping (the player seeks to it and pauses) ends the take as `video-end`; looping at the out point ends it too.
  - `cancelTake()` saves nothing and clears the state; `videoElement` replaced or `voiceGeneration()` changed while the audio is collected → nothing saved.
  - The recorder resolves `null` → toast `The recording was lost: nothing saved`; state cleared.
  - Total audio under 0.3 s → toast `Take too short: nothing recorded`.
  - Microphone refused → release 1's message, nothing recorded, `takeRunning()` false.
- [ ] **Step 2: Run** `npx vitest run src/voice/takeRecording.test.ts src/voice/voiceRecording.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse the permission and timeout handling of `beginVoiceRecording` (extract what is shared; do not copy it). A frozen start calls `captureDrawFrame()` first, as release 1 does. Stops are logged with `recorder.now()`: `pause` (not the player's own) opens a stop at `frozenStartTime(video.currentTime, fps)`; `play` closes it with `leftByPlay: true`; a +1 frame seek while paused closes it with `leftByPlay: false` and opens the next. On end: close the open stop at `recorder.now()`, `await recorder.stop()`, `decodeTakeAudio(takeId, blob)` (do not wait on it to save), build pieces with `playOutSeconds` bound to the current annotations, fps and speed steps (`exportSpeedSteps(regions, { duration, fps })`), then `addTake`. Toast wording for the other reasons is the builder's; each names why the take stopped.
- [ ] **Step 4: Player and export guards.** While `takeRunning()`: `interceptPlay` returns false (Play resumes at once), the player starts no existing voice clip (hold voice or playing), and each export dialog's start is refused with a toast. Add one focused assertion per guard where a test file already covers that code; otherwise leave it to Task 9's in-app pass and say so in the report.
- [ ] **Step 5: Run** the tests. Expected: PASS. Typecheck, eslint.
- [ ] **Step 6: Commit** `feat: record a take (controller and guards)`.

### Task 5: Replay take pieces in the app

**Files:**
- Modify: `src/voice/voicePlayback.ts`, `src/voice/voicePlayback.test.ts`, `src/components/VideoPlayer/VideoPlayer.tsx`, `src/utils/holdPreview.ts`, `src/utils/holdPreview.test.ts`, `src/components/Timeline/VoiceLane.tsx` (preview click), `src/App.tsx` (decode on project load, `clearTakeAudio` beside `clearVoiceAudio`)

**Interfaces:**
- Consumes: `playTakeRange`, `decodeTakeAudio`, `clearTakeAudio` (Task 1); `voiceHoldSeconds`, `voiceAudioKey` (Task 2).
- Produces:
  - `playVoiceClip(clip: VoiceClip, onEnd?: () => void, channel?: VoiceChannel): () => void` replaces `playVoice(id, …)` at every call site. A clip without `take` plays exactly as `playVoice` does today.
  - `voicesToStart`, `voiceToStart`, `advanceVoice` take an optional trailing `fps?: number` used only for the hold rule below.

- [ ] **Step 1: Write failing tests** in `voicePlayback.test.ts` (fake `playTakeRange` via `setTakeAudioContextFactory` or a module mock):
  - `playVoiceClip` of a release 1 clip makes an `Audio` from `voiceAudioUrl(clip.id)` as before (existing `playVoice` tests, re-pointed).
  - A take piece `{ take: { id: 'T', offset: 6 }, duration: 2 }` calls `playTakeRange('T', 6, 2)`.
  - Seam: while piece A (`offset 0, duration 3`) of take T is sounding at `position()` 2.9, starting piece B (`offset 3, duration 3`) calls `extend` and starts no new source; with `position()` 2.0 (more than 0.25 s away) it stops A's source and starts a new one at 3.
  - Grace: a take piece followed in the store by a contiguous piece of the same take is played 0.25 s past its end, so a late start of the next piece meets a source still sounding; a piece with no contiguous successor stops at its end.
  - A piece of another take, or a release 1 clip, never extends a sounding source.
  - `effectiveHolds` gives a frozen take piece `seconds === take.hold`, not `duration`.
  - Hold rule: with a hold firing at time `T`, `voicesToStart` does not return a playing clip whose `startTime >= T` on the hold's frame; `advanceVoice` leaves the cursor so that the clip starts once playback resumes from the hold. A playing clip earlier on that frame than `T` still starts with the hold as today.
  - `voiceOnFrame` does not return a playing clip on a frame that has an untriggered hold at or before the clip's start (new optional parameters; existing calls unchanged in result when no hold is passed).
  - `createPlayingVoiceDuck` ducks while a take piece on the `play` or `hold` channel is sounding and restores the volume once when the run ends.
- [ ] **Step 2: Run** `npx vitest run src/voice/voicePlayback.test.ts src/utils/holdPreview.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement** in `voicePlayback.ts`, then wire `VideoPlayer.tsx`: holds use `voiceHoldSeconds`; a frozen take piece's voice starts with its hold and is not cut when the hold ends if the next piece continues it; after a hold's auto-resume, and after the user presses Play on a held frame, the playing pieces waiting on that frame start; pause, seek, reverse and shuttle stop take sources as they stop clips today. `holdPreview.ts` uses `voiceHoldSeconds`. `VoiceLane`'s click and key preview call `playVoiceClip(clip)`.
- [ ] **Step 4: Decode.** `addTake` callers and project load call `decodeTakeAudio` for each take recording; a take whose decode failed plays nothing and toasts once `This take's audio could not be read`.
- [ ] **Step 5: Run** the tests. Expected: PASS. Typecheck, eslint.
- [ ] **Step 6: Commit** `feat: replay take pieces by range with continuous seams`.

### Task 6: Project file 1.6

**Files:**
- Modify: `src/utils/projectSerializer.ts`, `src/utils/projectSerializer.test.ts`, `src/App.tsx` (save and load call sites)

**Interfaces:**
- Produces: `ProjectData.voiceRecordings?: { id: string; mime: string; data: string }[]` (added in 1.6); a serialized take piece is the `VoiceClip` with no `data`; release 1 clips keep `data` inline as in 1.5. `serializeVoice(clips, getAudio?): Promise<{ voiceClips: SerializedVoiceClip[]; voiceRecordings: SerializedRecording[] }>` replaces `serializeVoiceClips`; `restoreVoiceClips(entries: unknown, recordings?: unknown)` keeps its return shape, with take recordings in `audio` under the take id. `SerializedVoiceClip` becomes `VoiceClip & { data?: string }`.

- [ ] **Step 1: Write failing tests:**
  - A project with one release 1 clip and a three-piece take serializes with `version: '1.6'`, one `voiceRecordings` entry, three pieces without `data`, and the release 1 clip with `data`; round trip restores four clips and two audio blobs with the same bytes.
  - A project with no take pieces serializes with no `voiceRecordings` key and `version: '1.6'`.
  - A 1.5 file (clips with inline `data`, no `voiceRecordings`) loads unchanged.
  - A take piece whose recording is missing or has corrupt base64 is skipped; the other clips and the rest of the project load.
  - A recording no piece uses is not restored into `audio`. Two pieces of 0.04 s and 500 s load (no threshold).
  - Only recordings used by a current clip are written (a take whose pieces were all deleted is not saved).
- [ ] **Step 2: Run** `npx vitest run src/utils/projectSerializer.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement**, and update `App.tsx` to pass the recordings both ways.
- [ ] **Step 4: Run** the test. Expected: PASS. Typecheck, eslint.
- [ ] **Step 5: Commit** `feat: project file 1.6 stores a take's audio once`.

### Task 7: Export mix

**Files:**
- Modify: `src/export/voiceMix.ts`, `src/export/voiceMix.test.ts`, `src/types/clip.ts`, `electron/voiceMix.ts`, `electron/voiceMix.test.ts`, `electron/clipExport.ts`, `electron/clipExport.test.ts`, `electron/main.ts` only if its validation call needs the new shape; `src/export/clipRenderer.ts` and `src/export/reelRenderer.ts` only where a changed signature forces it

**Interfaces:**
- Produces:
  - `VoicePlacement` gains `key: string` (`voiceAudioKey`), `offset: number` (0 for release 1), `take: boolean`.
  - `VoiceMix` becomes `{ recordings: Uint8Array[]; tracks: VoiceTrack[]; duckWindows; duckGain }` with `VoiceTrack = { recording: number; offset: number; outStart: number; duration: number; exact: boolean }` (`exact` true for take runs).
  - Main: `MAX_VOICE_RECORDINGS = 40`, `MAX_VOICE_TRACKS = 400`; duck windows cap 400; `VoiceGraphInput.tracks` items gain `offset`, `exact`; `voiceFilterParts` takes one input index per recording.

- [ ] **Step 1: Write failing renderer tests** (`src/export/voiceMix.test.ts`):
  - `withVoiceFreezes` and `alignVoiceToCarriers` use `voiceHoldSeconds`: a frozen take piece `{ duration: 2.033, take: { hold: 2 } }` makes a 2 s hold.
  - `placeVoice` on an unedited take (frozen 0–3, playing 3–6, frozen 6–8 from Task 3's first case) gives `outStart` 0, 3, 6: the playing piece on the held frame is placed at the end of that frame's hold even when a carrier on the frame has a different `startTime`. All three have `duck: true`.
  - A take piece of 0.03 s is placed (no 0.05 s drop); a release 1 clip of 0.03 s placed length is still dropped.
  - `buildVoiceMix` joins the three placements into one track `{ recording: 0, offset: 0, outStart: 0, duration: 8, exact: true }` and one duck window 0–8; sends the recording once.
  - With a 1 s freeze added on a frame inside the playing piece, the take becomes two runs: `{ offset: 0, outStart: 0, duration: 6 }` and `{ offset: 6, outStart: 7, duration: 2 }`.
  - A take with its middle piece deleted gives two runs and never plays the deleted range.
  - A take whose first piece is before the clip's in point: that piece is left out, the run starts at the first piece inside; a run past the output's end is cut there.
  - `voiceLimitError`: 41 distinct recordings → `Too many voice clips in this clip (max 40)`; 401 pieces → `Too many voice pieces in this clip (max 400)`; 40 recordings and 400 pieces → null.
  - A mix of release 1 clips only gives one recording and one track per clip with `offset: 0, exact: false`, same `outStart`, `duration` and duck windows as before.
- [ ] **Step 2: Write failing main tests** (`electron/voiceMix.test.ts`, `electron/clipExport.test.ts`):
  - For a non-exact track the filter text is the release 1 chain, unchanged.
  - For an exact track: `aresample=48000,aformat=…,atrim=start_sample=<round(offset*48000)>:end_sample=<round((offset+duration)*48000)>,asetpts=PTS-STARTPTS,afade=t=in:d=0.005,afade=t=out:st=<duration-0.005>:d=0.005,adelay=delays=<round(outStart*48000)>S:all=1`.
  - A recording used by two tracks gets one `-i` and an `asplit=2`; a recording used once gets no `asplit`.
  - `validateVoiceMix` rejects: 41 recordings; 401 tracks; a track whose `recording` is not an index into `recordings`; negative or non-finite `offset`; 401 duck windows; more than 64 MB summed over `recordings`. Accepts 40 recordings with 400 tracks.
  - `clipExport` writes one temp file per recording and passes each path once.
- [ ] **Step 3: Run** `npx vitest run src/export/voiceMix.test.ts electron/voiceMix.test.ts electron/clipExport.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 4: Implement.** Join rule: consecutive placements (by `outStart`) with the same `key`, both `take`, where the next `offset` equals this `offset + duration` within 1e-6 and the next `outStart` equals this `outStart + duration` within 1e-5.
- [ ] **Step 5: Run** the tests. Expected: PASS. Typecheck, eslint.
- [ ] **Step 6: Commit** `feat: export takes as joined, sample-placed runs`.

### Task 8: Record take button, shortcut, Voice lane

**Files:**
- Modify: `src/stores/shortcutsStore.ts`, `src/stores/shortcutsStore.test.ts`, `src/hooks/useKeyboardShortcuts.ts`, `src/hooks/useKeyboardShortcuts.test.ts`, `src/components/VideoPlayer/VideoControls.tsx`, `src/components/Timeline/VoiceLane.tsx`, `src/components/Timeline/VoiceLane.test.ts`, `src/components/Timeline/AnnotationTimeline.tsx` only if the details panel needs it

**Interfaces:**
- Consumes: `toggleTake`, `takeRunning`, `useTakeRecording` (Task 4); `removeTake` (Task 2); `playVoiceClip` (Task 5).

- [ ] **Step 1: Write failing tests:**
  - `shortcutsStore`: action `video.voiceTake`, label `Voice: record a take`, category `Video Playback`, binding `{ key: 'n', shift: true }` (use the store's existing modifier field name); no conflict with `video.voice`.
  - `useKeyboardShortcuts`: `Shift+N` keydown calls `toggleTake` once and not on `e.repeat`; plain `N` keydown while `takeRunning()` does not call `beginVoiceRecording`; `N` keyup and window blur do not end a take.
  - `VoiceLane`: pieces of one take render inside one group element with `aria-label` `Take, 3 pieces, 8.0s`; each piece is still its own button; a frozen take piece's title reads `Voice, 2.0s, on a frozen frame, part of a take` (seconds = its hold); `VoiceClipDetails` for a take piece shows `Delete` (calls `remove(id)`) and `Delete take` (calls `removeTake(take.id)`); for a release 1 clip only `Delete`.
- [ ] **Step 2: Run** `npx vitest run src/stores/shortcutsStore.test.ts src/hooks/useKeyboardShortcuts.test.ts src/components/Timeline/VoiceLane.test.ts --no-file-parallelism`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `VideoControls.tsx` a Record take button beside the mic button: toggles the take, `aria-pressed` while running, shows elapsed time as `m:ss` while running, disabled with no video and while a release 1 recording runs; the mic button is disabled while a take runs. Title: `Record a take: talk while you play, pause and draw; click again to stop (<key label>)`. Look and icon are the builder's, from tokens.
- [ ] **Step 4: Run** the tests. Expected: PASS. Typecheck, eslint.
- [ ] **Step 5: Commit** `feat: record take button, Shift+N and joined take bars`.

### Task 9: Real ffmpeg check, docs, version

**Files:**
- Modify: `electron/voiceMix.test.ts` or `electron/clipExport.test.ts` (whichever already runs real ffmpeg for voice), `CHANGELOG.md`, `package.json`, `package-lock.json`, `CLAUDE.md` or `docs/` only where they list shortcuts or the project version

- [ ] **Step 1: Real ffmpeg test, written first.** Build a 10 s recording that is a continuous rising sine sweep (ffmpeg `lavfi`), a take of three pieces over it (frozen 0–3, playing 3–6, frozen 6–9) on a 10 s test source, and export through the real graph. Assert on the decoded output audio: no run of more than 2 consecutive zero samples and no sample-to-sample jump larger than 4× the sweep's largest normal step within ±50 ms of output times 3.0 and 6.0 (the seams); the sweep's frequency at output time 7.0 matches recording time 7.0 within 2%.
- [ ] **Step 2: Second case.** Same take with a 1 s freeze added at source time 4.0 (inside the playing piece): the last piece's audio starts at output time 7.0 (its hold), shown by the sweep frequency at output 7.5 matching recording time 6.5 within 2%.
- [ ] **Step 3: Run** that test file. Expected: PASS (Tasks 2–7 are done); if it fails, fix in the owning task's files.
- [ ] **Step 4: Docs and version.** `CHANGELOG.md` entry `1.11.0`: Added (record a take with `Shift+N`; pieces joined in the Voice lane; Delete take), Changed (project file version 1.6, not readable by 1.10.0; voice recording needs the speed control at 1x; up to 40 recordings and 400 pieces per exported clip), Fixed (a voice clip starting on a held frame now sounds after the hold in the app, as in the export). Bump `package.json` and `package-lock.json` to `1.11.0`.
- [ ] **Step 5: Commit** `chore: release 1.11.0`. Do not tag or push: releasing is the user's call.

## After the tasks (controller, not a subagent task)

One full suite run (`npx vitest run --no-file-parallelism`), then one in-app pass from a local copy with a generated tone as the microphone: record a take with a pause, a resume, two forward steps and a drawing; replay it; save, reload, replay; export MP4 and check the seams by ear and by waveform; confirm a timeline click ends the take and keeps it. Real-microphone trial is the user's, in the installed app.
