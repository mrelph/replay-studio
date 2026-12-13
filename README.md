# Replay Studio

A desktop video markup app with telestrator-style drawing tools for annotating, highlighting and analysing video, built with sports coaching in mind.

## Overview

Replay Studio is an Electron app. Load a video, draw on it, cut clips, and export MP4 or GIF with the drawings burned in. It suits sports analysis, coaching feedback, tutorials and content creation. The default ice-hockey-friendly tools (player rings, zones, callouts) are aimed at game footage, but nothing limits it to that.

## Coaching workflow

1. Open **Library** to set up the team, roster, lines, coaching buttons and game details. Save the team to the local library for reuse.
2. In **Review**, mark plays and tag players. Save a smart collection to revisit matching clips as the game develops.
3. In **Teach**, add graphics and narration. Check any narration on shared plays before sending feedback.
4. In **Produce → Player feedback**, review each player’s tagged plays, add comments and objectives, then export individual MP4s with optional PDF summaries. The studio uses all matching roster tags in the project regardless of the current clip filters.

Save the project to keep its team snapshot and all players’ notes. Share only the relevant exported files with each player. See **Help → User Guide** for step-by-step instructions.

## PreGame import

From Home or Library, choose **PreGame**. Sign in to the hosted PreGame service, choose a team, then open a game. You can also choose **Import JSON** with a game downloaded from PreGame’s Film Room → Review Studio → Download for Replay Studio. This import reads game data. It never uploads the video or publishes edits.

Choose local footage. Select a matching recording only if the video starts at exactly the same time and has the same cuts. Otherwise, pause at a known clock reading and set a point for each period. Add more around stoppages. Preview the estimated plays, adjust the lead and tail, then add selected clips. The default is eight seconds before and four after. A shift requires a known end.

Save the project to keep the game, roster, lines, notes and alignment offline. **Library → PreGame** reopens the suggestions. Existing cuts keep their edits when the same plays are imported again. A full project includes private notes from the entire game. Share only intended rendered clips. Signing out removes local credentials, while linked projects keep their game data. Manage issued device keys in PreGame.

The full integration reads `GET /api/mcp/v1/games/{gameId}/replay`. If that route is unavailable (HTTP 404), the app checks the scoped Game Day endpoints for events, explicit shifts, score when available, roster and lines. This mode has no Review Studio moments, derived shifts or recording sync points. The version 1 handoff is illustrated by [the synthetic game](scripts/fixtures/pregame.json).

## Season library

The home screen opens common season tasks directly. With a game open, use **Cmd+K** on Mac or **Ctrl+K** on Windows and Linux to find season tools, tactical sequences, titles and motion controls.

Use **Season library → Add games** to index saved projects. Reuse the same team profile and roster tags across games. **Plays** searches across projects and saves filter collections. Choose a thumbnail to preview the source cut, loop it or move between plays with Up and Down. Switch to **Wide preview** for more room or **Grid** to compare thumbnails. **Players** groups film, objectives and progress by team, season and player. Reports download as printable HTML. Game details, season collections, reel order and development journals are local to this computer.

**Reel** exports up to 400 plays as a 1080p30 MP4. Select saved drawings or narration to include project timing, camera moves and the chosen overlays or audio. Disable both for clean source cuts. Save and load named selections in **Packages**.

**Presentation** combines game clips, comparisons, branded slides, tactical diagrams and discussion prompts. Drag slide grips or use Up and Down to reorder. Save the storyboard locally and choose **Present** for interactive playback. Space resumes a paused discussion. **Export MP4** creates a chaptered video with timed cards. Comparisons use the shorter clip and left audio.

**Packages** queues player videos and downloads optional printable reports. **Queue** tracks jobs while the library is closed and lets you cancel or retry them. Choose **Pause exports** before closing to leave unfinished MP4 jobs in the queue. After reopening, **Resume export** checks the saved cuts and sources, then restarts that job from the beginning. Check your destination for completed files after an unexpected shutdown. Temporary previews end with the session.

In **Packages**, download a season backup as JSON. Keep the original projects and media separately. **Restore season backup** previews the games, collections, reels, tactical sequences, presentations, profiles and journals before merging them. Local entries take precedence over conflicts. In **Games**, use **Reconnect project** to approve each missing file and retain its original reel and storyboard references. Use **Locate video** if the recording also moved.

Open **Graphics → Tactics** on a paused frame to animate a formation. Scrub and drag to set keyframes. Time a curved arrow, pressure arrow or passing lane, highlight a moving marker with a ring or pulse and label a coverage zone. **Load sequence** includes two starters. **Save sequence** keeps the cues, both scenes and the selected output mode. **Add play** applies it to a freeze frame.

## Broadcast graphics

Open **Graphics → Look** to choose Broadcast, Coaching or Minimal. Pick colors, add a team name and upload a logo. **Apply look** can style future drawings, restyle the project while preserving drawing colors, or recolor existing drawings. One Undo restores the previous look.

Use **Titles** to place player nameplates, lower thirds, teaching captions or an embedded logo. Kits and text templates are saved locally for reuse. Applied settings and placed graphics travel with the project. Select an existing logo and use **Replace logo** to change its image.

Draw a passing corridor or a defensive triangle to explain coverage. Use **Route comparison** to trace the actual path, then draw a dashed recommendation. **Motion** controls draw-on timing, pulse, spotlight lighting and staggered reveals. See **Help → User Guide → Broadcast graphics** for details.

## Installation

Download an installer from [GitHub Releases](https://github.com/mrelph/replay-studio/releases):

- **Linux**: AppImage. Updates itself.
- **Windows**: NSIS installer. Updates itself. The installer is unsigned, so SmartScreen may warn on first run.
- **macOS**: dmg for Apple silicon only (Intel Macs are not covered). It is unsigned: on first launch, open System Settings → Privacy & Security and choose **Open Anyway**. It does not auto-update; download the new dmg from the release page.

See [RELEASING.md](RELEASING.md) for how releases are cut and what auto-update looks like.

## Features

### Video Playback
- Use **Create proxy** for a temporary lower-resolution preview of a large game. When it finishes, choose **Use proxy**. All exports read the original source.
- The timeline shows the source waveform after background analysis. Clip thumbnails load on demand.
- Load local video files (MP4, AVI, MOV, MKV, WebM) by drag and drop, the Open button or the recent files list
- Frame-by-frame stepping, J/K/L shuttle and variable playback speed
- In/Out points, and a timeline with snapping to the playhead, freezes and whole frames
- Waveform display

### Drawing Tools
- **Select (V)** - select, move and restyle annotations
- **Freehand (P)**, **Line (Shift+L)**, **Arrow (A)**, **Arc Arrow (Shift+A)**
- **Rectangle (R)**, **Ellipse (C)**
- **Text (T)** - size, bold/italic/underline, font (Arial, Inter, Oswald, Roboto Slab, Marker) and an optional background plate
- **Spotlight (S)** and **Zoom Lens (Shift+M)**
- **Eraser (E)**
- **Player Ring (G)**, **Zone (Z)** and **Callout (Shift+T)**, in the toolbar's Field group

### Annotations
- Ten preset colors and stroke widths from the Size group
- Outline, Glow and Clean styles
- Solid / Dashed switch (`D`) for lines, arrows, arc arrows and freehand strokes
- Draw-on animation: drawings draw themselves along the stroke, with a per-annotation Draw-on time
- "Stays" chips (Freeze only, 1s, 1.5s, 2s, 4s, To end; 1.5s is the default) set how long drawings stay on screen
- Callouts: double-click one (Select or Callout tool) to edit its label; long labels wrap at about 40% of the picture width
- Undo / Redo and Clear all (drawings, slow-motion regions and voice clips share one history; opening a new video clears it)

### Freeze Frames and Slow Motion
- Drawing while the video plays pauses on that frame and adds a freeze automatically; drawings on a frozen frame appear one after another in the order you drew them
- Pressing Play after drawing previews the freeze before the video resumes
- `H` records a freeze by holding the current frame
- Hold `W` while the video plays to record a 50% slow-motion region; adjust regions on the timeline's Speed lane (25%, 50%, 75%, 2x); timeline bars that overlap in time are packed onto separate rows

### Narration
- Use **Narration settings** to choose and test the microphone, monitor levels, enable noise reduction and leveling, and balance narration against the game. The mix is saved with the project.
- Hold `N` (or the mic button beside Freeze and Slow) to record your voice; a tap under 0.3 s records nothing, and a clip stops by itself at 120 s
- Recorded on a paused frame, the frame freezes for as long as the voice lasts (or the frame's own freeze if that is longer); each frame holds one voice clip, and recording again replaces it
- Recorded while the video plays, the voice goes over the moving video and the game sound drops; "Game sound under voice" in the timeline header sets Low, Muted or Full
- `Shift+N` (or the Record take button) records a take: talk while you play, pause, step and draw, then press it again to stop. A take stops by itself at 10 minutes
- Clips show on the Voice lane: click one to select and hear it, then press Delete or Backspace (or the Delete button) to remove it. Undo and Redo cover them
- Set Start and End on a selected voice piece, then choose **Trim to range**, **Split at start** or **Re-record range**. Re-recording preserves audio on either side of the selected range.
- The microphone permission is asked on first use. Everything stays on your computer

### Clips and Highlight Reels
- Mark clips from In/Out (`Shift+C`) or around the playhead (`X`)
- Tag clips, add notes, set tags that auto-apply to new clips, and filter by tag
- Export selected clips to individual MP4s with a `clips.csv` manifest
- **Reel builder** saves named sequences, previews chapters and joins selected clips into an MP4 with optional title cards.
- Clips and reels save straight to the export folder (Downloads by default) with no folder prompt; the dialog shows "Save to: …" with a Change… button. Set it under File → Export Folder…, or use File → Reset Export Folder to Downloads

### Export
- MP4 or GIF with annotations burned in (drawings, timing and fades, zoom lenses, freezes, slow motion)
- Quality presets (High 1080p, Medium 720p, Low 480p) and frame rate (24, 30, 60 fps; GIFs are capped at 15 fps)
- Full video or In/Out range only; turn "Include annotations" off to export the plain video
- MP4 exports keep the source audio and include your narration (single export, clips and reel); GIFs are silent
- The single-export save dialog opens in the export folder

### Themes
- The theme picker in the header offers Dark, Light, System, Broadcast Night, Floodlit Pitch, Arena Ice and Courtside
- The drawing toolbar and video controls wrap onto extra lines in a narrow window

### Projects
- Save and load projects as `.rsproj` files with drawings, freezes, clips, speed changes, narration, camera moves and saved reels. Open recent projects from the start screen.
- **File → Collect Project and Video** copies the current edit and original recording into a new folder. Move them together. When media is missing, the editor checks beside the project before asking for its new location.
- A local recovery draft protects unsaved edits. **File → Open Previous Version** opens the previous save for a project path on this computer as an unsaved copy.
- Press **F1** for the searchable offline guide and captioned video tutorial.

## Keyboard Shortcuts

Press `?` in the app for the full list; most shortcuts can be rebound there. See [KEYBOARD_SHORTCUTS.md](KEYBOARD_SHORTCUTS.md) for the complete reference. The most used:

| Key | Action |
|-----|--------|
| `Space` | Play / Pause |
| `←` / `→` | Previous / next frame |
| `J` / `K` / `L` | Shuttle reverse / stop / shuttle forward |
| `I` / `O` | Set In / Out point |
| `Shift+C` / `X` | Add clip from In/Out / mark a moment around the playhead |
| `H` | Freeze the current frame |
| `W` (hold) | Slow motion while held |
| `N` (hold) | Record voice while held |
| `Shift+N` | Start / stop a take |
| `V` `P` `A` `R` `C` `T` `S` | Select, Freehand, Arrow, Rectangle, Ellipse, Text, Spotlight |
| `D` | Solid / Dashed |
| `1`-`9` | Color presets |
| `Ctrl+Z` / `Ctrl+Y` or `Ctrl+Shift+Z` | Undo / Redo (`Cmd` on macOS) |

## Usage

1. **Open a video**: drag it into the window, or use Open.
2. **Draw**: pick a tool (or press its key), choose a color, size, style and "Stays" length, then drag on the video. Drawing during playback freezes the frame for you.
3. **Mark clips** (optional): set In/Out and press `Shift+C`, or press `X` while watching.
4. **Export**: click Export, pick MP4 or GIF, quality and frame rate, then choose where to save. Use the Clips panel for clips and reels, and File → Save Project to keep an editable project.

## Development

Requires Node.js and npm.

```bash
git clone https://github.com/mrelph/replay-studio.git
cd replay-studio
npm install
npm run dev
```

| Script | What it does |
|--------|--------------|
| `npm run dev` | Vite dev server; builds and launches Electron with hot reload |
| `npm run typecheck` | `tsc --noEmit` for `src/` and for `electron/` |
| `npm run lint` | ESLint |
| `npm run test` | Vitest (jsdom) |
| `npm run build` | `vite build` then electron-builder; installers go to `release/` |
| `npm run electron:dev` | Build the renderer and run the production bundle locally |
| `npm run preview` | Vite preview of the renderer only |

### Stack

Electron, React, TypeScript, Vite, Fabric.js (drawing), Zustand (state), Tailwind CSS, and FFmpeg via `ffmpeg-static` for export.

### Architecture notes

- `electron/main.ts` is the main process (windows, dialogs, IPC, the `local-video://` protocol for local files); `electron/ffmpegExport.ts` runs exports; `src/` is the React renderer.
- **`electron/preload.cjs` is the preload script that actually loads.** `electron/preload.ts`, if present, is not built or used. The preload must stay CommonJS.
- Adding an IPC channel touches `electron/main.ts`, `electron/preload.cjs` and `src/types/electron.d.ts`.
- The player tracker / object detection, audience view and laser pointer exist in the code but are hidden from the interface.

More detail: [ARCHITECTURE.md](ARCHITECTURE.md), [TROUBLESHOOTING.md](TROUBLESHOOTING.md), [CONTRIBUTING.md](CONTRIBUTING.md), [CHANGELOG.md](CHANGELOG.md), [QUICK_START.md](QUICK_START.md).

## Known Limitations

- Video support depends on what Chromium/Electron can decode.
- Slow motion repeats frames rather than interpolating, so higher-frame-rate footage looks smoother.

## Contributing

Contributions are welcome. Fork the repository, create a feature branch, and open a pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

No license file is included in the repository yet.
