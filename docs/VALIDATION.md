# Full-game validation

Run the production Electron and renderer bundles from a local checkout with installed dependencies. The benchmark also needs `ffprobe` on `PATH` and a source video at least 10 minutes and 12 seconds long with audible game audio.

```sh
npx vite build
node scripts/validate-full-game.mjs /absolute/path/to/full-game.mp4
```

Use `--build /path/to/local/checkout` to test a build in a separate checkout. The script starts two Electron processes with an isolated profile and uses the real editor, preload, project storage and FFmpeg export paths. Native file pickers point to temporary fixtures, and microphone permission is denied. Outputs are deleted after the run unless `--keep` is supplied.

The test loads 40 three-second clips across the game, with eight distinct tags, 40 drawings, a saved three-clip reel, a nondefault audio mix and a 10-minute synthesized narration take. It filters the library to eight matching clips and jumps among 12 clips. It checks that the source waveform paints, then adds an arrow and marks a 41st clip. The editor creates a recovery draft, exits immediately, and launches again to recover the edits. The test saves that project, opens it again and verifies the source, tag assignments, drawings, audio mix, narration bytes and reel order.

The script exports a selected 480p clip and a three-clip 480p reel. FFprobe checks durations, codecs and reel chapter order. FFmpeg decodes each output, confirms magenta drawing pixels and checks for the synthetic narration tone in the clip.

The seek samples measure clip click to the video element’s `seeked` event. The waveform timing ends when the canvas first contains visible pixels. The recovery draft time includes the 1.5-second save delay. Memory estimates sum the sampled resident memory of Electron’s processes and exclude FFmpeg. They can count shared pages more than once.

## Studio controls

Run `npx electron scripts/validate-studio.cjs` from a local build. The script produces a small test video, substitutes a generated Web Audio stream for microphone input, and runs in an isolated profile. It exercises relinking, proxy switching, saving the original path, test playback, metering, recording a frozen take, replacing the middle of the recording, collecting the project, checking Recents and opening a previous save.

Before publishing, test a physical microphone with a five-to-ten-minute take on a full game. Include pauses, drawings, frame steps and slow motion. Compare audible cues at the start and end of the rendered MP4 against the preview. Test device selection, input gain, disconnection and recovery. Check the Windows and Linux builds on those platforms.

## December 11, 2026

The run used Electron 44.11.6 on an Apple M4 with 16 GiB of RAM. The source was a 70-minute, 2.24-second game recording at 3840 × 2160, approximately 30 fps, and 19.0 GiB. All editor, recovery and output assertions passed.

| Measurement | Observed |
| --- | ---: |
| Open project and show 40 clip rows | 291 ms |
| First thumbnail after the library was shown | 297 ms |
| Filter the library to eight clips | 4 ms |
| Paint the full-game source waveform | 5.55 s |
| Seek across 12 clip jumps, median / p95 | 108 / 112 ms |
| Write complete recovery draft | 1.92 s |
| Recovery draft size with 10-minute WAV | 24.4 MiB |
| Recover in a fresh Electron process | 228 ms |
| Save the recovered project / reopen it | 444 / 152 ms |
| Export the selected 3-second clip | 4.88 s |
| Export the 9-second, three-chapter reel | 7.65 s |
| Peak Electron RSS during the export session | 1,344 MiB |

These are measurements from one source on one machine, with the original HEVC video in use throughout. The synthetic WAV exercises narration hydration, serialization and export mixing. The three-clip reel exercises repeated clip encoding and assembly. Export time for larger selections depends on the cut lengths, drawings and source codec.

## Phase 12 graphics

After `npx vite build`, run `npx electron scripts/validate-graphics.cjs`. This uses an isolated profile, a temporary download folder and a generated four-second black video. The test imports a magenta PNG, saves a local kit, adds a lower third and logo, changes the project to Coaching and reopens the saved project. It decodes a frame of the annotated MP4 and checks for both magenta logo pixels and white text pixels.

For visual review, draw a corridor, a defensive triangle and a comparison pair. Confirm the first trace is solid and the second dashed. Undo and redo the pair, then compare their spacing and colors after reopening. Select a ring and a spotlight to check pulse, glow and dimming against a bright rink. Stagger several graphics on the same frame and check the exported freeze against playback. Repeat with a portrait crop and on Windows and Linux before release. At the lowest export detail level, dense projects can simplify pulse and draw-on effects.

## Coaching workflows

With dependencies installed and `ffprobe` on the path, build the production bundles and run the Electron checks in a desktop session.

```sh
npx vite build
for check in studio graphics profiles smart coaching feedback season presentation tactics recovery; do
  env -u ELECTRON_RUN_AS_NODE node_modules/.bin/electron "scripts/validate-$check.cjs" || exit 1
done
```

The checks exercise editing, rendered graphics, team switching, filtered clip review, workspace layouts, project recovery of coaching data, individual MP4 and PDF output, cancellation and retry. Use the full-game benchmark above to check long recordings separately.

The season check adds two saved games with identical clip IDs, restores a collection, plays synchronized clips, tracks a player objective and exports a reordered reel. The tactics check saves and reopens a comparison and measures a moving player’s position in three decoded MP4 frames.

The presentation check builds a six-slide, two-game storyboard and verifies branding, diagram edits, drag and keyboard order, 1080p preview and discussion pauses. The season check additionally decodes distinct drawing colors and narration frequencies from projects with matching recording IDs, downloads a JSON backup and cancels and retries a queued player video.


The recovery check runs at 800 × 600 in a fresh profile. It opens Find plays, loops a cut, switches views, saves a reel, downloads a backup, removes and moves a temporary project, cancels one restore, confirms another and reconnects the moved game. It pauses an active player export via the Reload menu, confirms no automatic restart, then resumes it and verifies a single output file and an empty recovery queue.

The tactics check also saves and reloads a sequence with a player pulse, passing lane and coverage zone. It samples both clip and season MP4s to verify that the arrow extends and the zone appears and fades at the same times.

## PreGame

After a production build, run `npx electron scripts/validate-pregame.cjs`. It creates a temporary recording and profile, imports a synthetic game from PreGame and checks manual alignment, matching a recording, preview, narrow controls, shifts, player assignments, notes, save and reopen. Set `REPLAY_PREGAME_SCREENSHOT` to a PNG path for a capture. This check does not require a live account.

For a live acceptance check, sign in with a test team and compare the chosen game, lineup and recorded plays against PreGame. Confirm that selecting a different team changes the list. Compare the same game downloaded from Review Studio to the direct import. Check a period with a stoppage, then reopen the saved project offline. Keep real team files and credentials out of test fixtures.
